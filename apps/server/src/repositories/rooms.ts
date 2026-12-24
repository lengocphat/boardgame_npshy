import { randomBytes } from 'node:crypto';
import {
  OFFLINE_AFTER_MS,
  requireGame,
  type RoomStatus,
  type RoomView,
  type SessionView,
} from '@party/shared';
import { db } from '../db';
import { config } from '../config';
import { AppError } from '../errors';

/** No I, O, 0 or 1 — codes get read aloud and typed on phones. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 5;
const PRISMA_UNIQUE_VIOLATION = 'P2002';

/**
 * The code is the only thing protecting a private room, so it comes from a
 * CSPRNG rather than Math.random. The alphabet is 32 characters and a byte has
 * 256 values, so `% 32` divides evenly and introduces no modulo bias.
 */
function newCode(): string {
  return Array.from(randomBytes(CODE_LENGTH), (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join(
    '',
  );
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code: unknown }).code === PRISMA_UNIQUE_VIOLATION
  );
}

/**
 * Builds the broadcast view of a room.
 *
 * Everything here is public by construction: it reads `room_players` and the
 * session's `publicState`, and never touches `game_private_data` or
 * `game_votes`. Keep it that way — this payload goes to every member.
 */
export async function getRoomView(roomId: string): Promise<RoomView> {
  const room = await db.room.findUnique({
    where: { id: roomId },
    include: {
      players: {
        where: { leftAt: null },
        orderBy: { joinedAt: 'asc' },
      },
      // The most recent session, finished or not. A finished one is what the
      // results screen renders from — filtering on `endedAt: null` made
      // GAME_OVER vanish the moment it was written, dropping players straight
      // back to the lobby. The room's own status still governs joining.
      sessions: {
        // Archived means the host has already sent the room back to the lobby.
        where: { archivedAt: null },
        orderBy: { startedAt: 'desc' },
        take: 1,
        select: { id: true, phase: true, round: true, publicState: true },
      },
    },
  });

  if (!room) throw new AppError('Phòng không tồn tại.', 404);

  const game = requireGame(room.gameId);
  const now = Date.now();
  const row = room.sessions[0] ?? null;
  // A game whose *running* state holds secrets gets to strip them here. This
  // is the last gate before the payload goes to every member of the room.
  const session = row
    ? { ...row, publicState: game.publicView?.(row.publicState) ?? row.publicState }
    : null;

  return {
    id: room.id,
    code: room.code,
    gameId: room.gameId,
    hostId: room.hostId,
    status: room.status as RoomStatus,
    settings: room.settings as Record<string, unknown>,
    maxPlayers: game.meta.maxPlayers,
    players: room.players.map((seat) => ({
      playerId: seat.playerId,
      nickname: seat.nickname,
      avatar: seat.avatar,
      isReady: seat.isReady,
      isOnline: now - seat.lastSeen.getTime() < OFFLINE_AFTER_MS,
      joinedAt: seat.joinedAt.toISOString(),
    })),
    session,
  };
}

export async function createRoom(player: SessionView, gameId: string): Promise<{ roomId: string; code: string }> {
  const game = requireGame(gameId);
  if (game.meta.status !== 'AVAILABLE') {
    throw new AppError(`${game.meta.name} chưa chơi được.`);
  }

  const expiresAt = new Date(Date.now() + config.ROOM_TTL_HOURS * 3600_000);
  const settings = game.defaultSettings(game.meta.minPlayers) as object;

  // Five characters from a 32-letter alphabet collide rarely but not never;
  // retry on conflict rather than widening the code players have to type.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const room = await db.room.create({
        data: {
          code: newCode(),
          gameId,
          hostId: player.playerId,
          settings,
          expiresAt,
          players: {
            create: {
              playerId: player.playerId,
              nickname: player.nickname,
              avatar: player.avatar,
            },
          },
        },
        select: { id: true, code: true },
      });
      return { roomId: room.id, code: room.code };
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
  }

  throw new AppError('Không tạo được mã phòng. Thử lại.', 503);
}

export async function joinRoom(player: SessionView, code: string): Promise<{ roomId: string }> {
  const room = await db.room.findUnique({
    where: { code },
    select: { id: true, gameId: true, status: true, settings: true },
  });

  if (!room) throw new AppError('Không tìm thấy phòng với mã này.', 404);
  if (room.status === 'CLOSED') throw new AppError('Phòng đã đóng.', 410);

  const game = requireGame(room.gameId);

  const seat = await db.roomPlayer.findUnique({
    where: { roomId_playerId: { roomId: room.id, playerId: player.playerId } },
    select: { kicked: true, leftAt: true },
  });

  if (seat?.kicked) throw new AppError('Bạn đã bị mời khỏi phòng này.', 403);

  // Someone returning to a seat they still hold is reconnecting, not joining,
  // so they bypass both the capacity check and the mid-game lock.
  const isReconnect = seat !== null && seat.leftAt === null;

  if (!isReconnect) {
    const settings = room.settings as { allowJoinAfterStart?: boolean };
    if (room.status === 'IN_GAME' && !settings.allowJoinAfterStart) {
      throw new AppError('Ván đấu đã bắt đầu.', 409);
    }

    const seated = await db.roomPlayer.count({ where: { roomId: room.id, leftAt: null } });
    if (seated >= game.meta.maxPlayers) {
      throw new AppError(`Phòng đã đủ ${game.meta.maxPlayers} người.`, 409);
    }

    const nameTaken = await db.roomPlayer.findFirst({
      where: {
        roomId: room.id,
        leftAt: null,
        nickname: { equals: player.nickname, mode: 'insensitive' },
        playerId: { not: player.playerId },
      },
      select: { playerId: true },
    });
    if (nameTaken) throw new AppError('Trong phòng đã có người dùng tên này.', 409);
  }

  await db.roomPlayer.upsert({
    where: { roomId_playerId: { roomId: room.id, playerId: player.playerId } },
    update: {
      nickname: player.nickname,
      avatar: player.avatar,
      leftAt: null,
      lastSeen: new Date(),
    },
    create: {
      roomId: room.id,
      playerId: player.playerId,
      nickname: player.nickname,
      avatar: player.avatar,
    },
  });

  await refreshRoleRecommendation(room.id);
  return { roomId: room.id };
}

/**
 * Re-derives the recommended role split for the current headcount.
 *
 * Without this a room created for 3 keeps the 3-player split as friends arrive,
 * so a table of 5 would start with no Mr. White at all. Skipped once the host
 * has set the counts themselves — `rolesPinned` is their explicit override.
 */
async function refreshRoleRecommendation(roomId: string): Promise<void> {
  const room = await db.room.findUnique({
    where: { id: roomId },
    select: { gameId: true, status: true, settings: true },
  });
  if (!room || room.status !== 'LOBBY') return;

  const settings = room.settings as Record<string, unknown>;
  if (settings.rolesPinned === true) return;

  const seated = await db.roomPlayer.count({ where: { roomId, leftAt: null } });
  if (seated === 0) return;

  const game = requireGame(room.gameId);
  const keys = game.rosterSettingKeys ?? [];
  if (keys.length === 0) return;

  const recommended = game.defaultSettings(seated) as Record<string, unknown>;
  const next = { ...settings };
  for (const key of keys) next[key] = recommended[key];

  // Compared as JSON because a role split can be a nested object.
  if (JSON.stringify(next) === JSON.stringify(settings)) return;

  await db.room.update({ where: { id: roomId }, data: { settings: next as object } });
}

/** Throws unless the player currently holds a seat in the room. */
export async function requireMembership(roomId: string, playerId: string): Promise<void> {
  const seat = await db.roomPlayer.findFirst({
    where: { roomId, playerId, leftAt: null },
    select: { playerId: true },
  });
  if (!seat) throw new AppError('Bạn không ở trong phòng này.', 403);
}

async function requireHost(roomId: string, playerId: string) {
  const room = await db.room.findUnique({
    where: { id: roomId },
    select: { id: true, hostId: true, gameId: true, status: true },
  });
  if (!room) throw new AppError('Phòng không tồn tại.', 404);
  if (room.hostId !== playerId) throw new AppError('Chỉ chủ phòng làm được việc này.', 403);
  return room;
}

export async function setReady(playerId: string, roomId: string, ready: boolean): Promise<void> {
  await requireMembership(roomId, playerId);
  await db.roomPlayer.update({
    where: { roomId_playerId: { roomId, playerId } },
    data: { isReady: ready, lastSeen: new Date() },
  });
}

export async function heartbeat(playerId: string, roomId: string): Promise<void> {
  await db.roomPlayer.updateMany({
    where: { roomId, playerId, leftAt: null },
    data: { lastSeen: new Date() },
  });
}

export async function kickPlayer(hostId: string, roomId: string, targetId: string): Promise<void> {
  const room = await requireHost(roomId, hostId);
  if (targetId === hostId) throw new AppError('Không thể tự mời mình ra.');
  if (room.status === 'IN_GAME') throw new AppError('Không thể mời ra khi đang chơi.', 409);

  await db.roomPlayer.updateMany({
    where: { roomId, playerId: targetId, leftAt: null },
    data: { kicked: true, leftAt: new Date(), isReady: false },
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function updateSettings(
  hostId: string,
  roomId: string,
  settings: Record<string, unknown>,
): Promise<void> {
  const room = await requireHost(roomId, hostId);
  if (room.status === 'IN_GAME') throw new AppError('Không đổi cài đặt khi đang chơi.', 409);

  const game = requireGame(room.gameId);

  // Merged, not replaced: a settings form sends only the fields it edits, and
  // replacing wholesale would silently drop scoring values and language.
  //
  // One level deep, because a nested block is edited a key at a time too. Two
  // taps on different role counters inside one round trip would otherwise race,
  // and the second would clobber the first with the counts it had read before.
  const current = (await db.room.findUniqueOrThrow({
    where: { id: roomId },
    select: { settings: true },
  })).settings as Record<string, unknown>;

  const merged = { ...current };
  for (const [key, value] of Object.entries(settings)) {
    const before = current[key];
    merged[key] = isPlainObject(before) && isPlainObject(value) ? { ...before, ...value } : value;
  }
  // Touching a role count is the host's explicit override; stop re-deriving it.
  if ((game.rosterSettingKeys ?? []).some((key) => key in settings)) merged.rolesPinned = true;

  // null, not the current headcount: a host configures the room while friends
  // are still arriving, and checking roles against a roster of one would reject
  // every edit. `game:start` validates against the real count.
  const errors = game.validateSettings(merged, null);
  if (errors.length > 0) throw new AppError(errors.join(' '));

  await db.room.update({ where: { id: roomId }, data: { settings: merged as object } });
}

/**
 * Marks the seat as left rather than deleting it, so a player who returns keeps
 * their place in a running game. If the host leaves, the longest-present
 * remaining player takes over; an empty room closes.
 *
 * Runs in a transaction because the vacate and the host handover must not be
 * observable separately — otherwise a room can briefly have a host who is gone.
 */
export async function leaveRoom(playerId: string, roomId: string): Promise<void> {
  await db.$transaction(async (tx) => {
    await tx.roomPlayer.updateMany({
      where: { roomId, playerId, leftAt: null },
      data: { leftAt: new Date(), isReady: false },
    });

    const room = await tx.room.findUnique({ where: { id: roomId }, select: { hostId: true } });
    if (!room || room.hostId !== playerId) return;

    const successor = await tx.roomPlayer.findFirst({
      where: { roomId, leftAt: null },
      orderBy: { joinedAt: 'asc' },
      select: { playerId: true },
    });

    await tx.room.update({
      where: { id: roomId },
      data: successor ? { hostId: successor.playerId } : { status: 'CLOSED' },
    });
  });

  await refreshRoleRecommendation(roomId);
}

/** Rooms a player still holds a seat in — used to resubscribe on reconnect. */
export async function roomsForPlayer(playerId: string): Promise<string[]> {
  const seats = await db.roomPlayer.findMany({
    where: { playerId, leftAt: null, room: { status: { not: 'CLOSED' } } },
    select: { roomId: true },
  });
  return seats.map((seat) => seat.roomId);
}
