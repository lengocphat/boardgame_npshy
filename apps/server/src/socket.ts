import type { Server as HttpServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { Server, type Socket } from 'socket.io';
import { z } from 'zod';
import {
  CHAT_HISTORY,
  chatSendSchema,
  clueSchema,
  createRoomSchema,
  guessSchema,
  joinRoomSchema,
  kickSchema,
  monopolyMoveSchema,
  nightActionSchema,
  playerChannel,
  readySchema,
  roomChannel,
  settingsSchema,
  voiceChannel,
  voiceSignalSchema,
  voteSchema,
  type Ack,
  type ChatMessage,
  type ClientToServerEvents,
  type MonopolyState,
  type MrWhiteState,
  type NightActionPayload,
  type ServerToClientEvents,
  type SessionView,
  type WerewolfState,
} from '@party/shared';
import { config, isAllowedOrigin } from './config';
import { AppError, toClientMessage } from './errors';
import { playerFromToken, tokenFromCookieHeader } from './auth';
import {
  createRoom,
  getRoomView,
  heartbeat,
  joinRoom,
  kickPlayer,
  leaveRoom,
  requireMembership,
  roomsForPlayer,
  setReady,
  updateSettings,
} from './repositories/rooms';
import {
  advanceOnDeadline,
  applyAction,
  canSpeak,
  castVote,
  hostAdvance,
  latestSessionId,
  privateViews,
  returnToLobby,
  secretFor,
  startGame,
} from './repositories/games';

interface SocketData {
  player: SessionView;
}

type GameSocket = Socket<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;

/**
 * Payload schema for events that carry no data.
 *
 * Accepts null and undefined as well as an object: Socket.IO serialises a
 * missing argument to null, so a strict object schema rejects a caller that
 * simply had nothing to send.
 */
const NO_PAYLOAD = z.object({}).loose().nullish();

/**
 * Recent chat per room, so a reload does not land in an empty box.
 *
 * In memory rather than a table: chat is worth nothing once the evening ends,
 * and a migration plus a write per message is a lot of machinery for that. The
 * buffer is dropped when a room closes.
 *
 * shortcut: history dies with the process, when a restart mid-game losing chat
 * starts to matter, move it into a table alongside game_actions.
 */
const chatLog = new Map<string, ChatMessage[]>();

/** Slowest a single socket may send chat, to blunt the obvious spam vector. */
const CHAT_MIN_INTERVAL_MS = 400;

/** Heartbeats arrive on a timer; only refresh the row this often. */
const PRESENCE_REFRESH_MS = 15_000;

export function attachSocketServer(httpServer: HttpServer): Server {
  const io = new Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>(
    httpServer,
    {
      // Behind the tunnel both apps share one hostname, so this is only doing
      // work in local development where ports differ.
      cors: {
        origin: (origin, callback) => callback(null, isAllowedOrigin(origin)),
        credentials: true,
      },
      // Socket.IO's own heartbeat; separate from room presence.
      pingInterval: 20_000,
      pingTimeout: 20_000,
    },
  );

  /**
   * Authentication happens once, here. The socket carries the resolved player
   * for its whole lifetime and handlers read `socket.data.player` — no handler
   * may take a playerId from a payload.
   */
  io.use(async (socket, next) => {
    try {
      const token = tokenFromCookieHeader(socket.request.headers.cookie);
      const player = await playerFromToken(token);
      if (!player) {
        next(new Error('Chưa có phiên chơi. Hãy đặt tên trước.'));
        return;
      }
      (socket.data as SocketData).player = player;
      next();
    } catch (error) {
      next(new Error(toClientMessage(error, 'socket-auth')));
    }
  });

  io.on('connection', (socket) => {
    const { player } = socket.data;

    // Private channel for this player's own secrets. Role and word are only
    // ever emitted here, never to a room channel.
    void socket.join(playerChannel(player.playerId));

    registerRoomHandlers(io, socket);
  });

  return io;
}

/**
 * Broadcasts the public room view to everyone watching that room, then hands
 * each player whatever only they may see.
 *
 * The two are separate emits on purpose: `room:state` goes to a room channel
 * and must therefore be safe for every member, while a private view goes to one
 * player's own channel.
 */
async function publish(io: Server, roomId: string): Promise<void> {
  const view = await getRoomView(roomId);
  io.to(roomChannel(roomId)).emit('room:state', view);

  if (!view.session) return;
  const views = await privateViews(view.session.id);
  for (const [playerId, state] of Object.entries(views)) {
    io.to(playerChannel(playerId)).emit('game:private', { sessionId: view.session.id, state });
  }
}

/**
 * Wraps a handler so every event validates its payload, resolves errors into
 * the ack, and never leaks an internal message.
 */
function handler<TSchema extends z.ZodType, TResult>(
  schema: TSchema,
  context: string,
  run: (payload: z.infer<TSchema>, socket: GameSocket) => Promise<TResult>,
) {
  return async (raw: unknown, ack: Ack<TResult>, socket: GameSocket): Promise<void> => {
    const reply = typeof ack === 'function' ? ack : () => {};
    try {
      const parsed = schema.safeParse(raw);
      if (!parsed.success) {
        reply({ ok: false, error: parsed.error.issues[0]?.message ?? 'Dữ liệu không hợp lệ.' });
        return;
      }
      const data = await run(parsed.data, socket);
      reply({ ok: true, data } as never);
    } catch (error) {
      reply({ ok: false, error: toClientMessage(error, context) });
    }
  };
}

function registerRoomHandlers(io: Server, socket: GameSocket): void {
  const { player } = socket.data;
  let lastPresence = 0;

  /** Refreshes presence at most every PRESENCE_REFRESH_MS, from real traffic. */
  const touch = async (roomId: string) => {
    const now = Date.now();
    if (now - lastPresence < PRESENCE_REFRESH_MS) return;
    lastPresence = now;
    await heartbeat(player.playerId, roomId);
  };

  const whoami = handler(NO_PAYLOAD, 'session:whoami', async () => player);
  socket.on('session:whoami', (payload, ack) => void whoami(payload, ack, socket));

  let lastChatAt = 0;

  const chatSend = handler(chatSendSchema, 'chat:send', async ({ text }) => {
    const roomId = await currentRoom(socket);
    await requireMembership(roomId, player.playerId);
    // Reading stays open to the dead; only speaking is cut off.
    if (!(await canSpeak(roomId, player.playerId))) {
      throw new AppError('Người đã bị loại không nhắn được khi ván đang diễn ra.', 403);
    }

    const now = Date.now();
    if (now - lastChatAt < CHAT_MIN_INTERVAL_MS) {
      throw new AppError('Gửi chậm lại một chút.', 429);
    }
    lastChatAt = now;

    // Author and time come from the authenticated socket and the server clock;
    // the payload carries nothing but text.
    const message: ChatMessage = {
      id: randomUUID(),
      playerId: player.playerId,
      nickname: player.nickname,
      avatar: player.avatar,
      text,
      at: new Date().toISOString(),
    };

    const log = chatLog.get(roomId) ?? [];
    log.push(message);
    chatLog.set(roomId, log.slice(-CHAT_HISTORY));

    io.to(roomChannel(roomId)).emit('chat:message', message);
  });
  socket.on('chat:send', (payload, ack) => void chatSend(payload, ack, socket));

  // A request, not a replayed stream: a client that mounts after the handshake
  // still needs to be able to ask for what it missed.
  const chatHistory = handler(NO_PAYLOAD, 'chat:history', async () => {
    const roomId = await currentRoom(socket);
    await requireMembership(roomId, player.playerId);
    return chatLog.get(roomId) ?? [];
  });
  socket.on('chat:history', (payload, ack) => void chatHistory(payload, ack, socket));

  const create = handler(createRoomSchema, 'room:create', async ({ gameId }) => {
    const room = await createRoom(player, gameId);
    await socket.join(roomChannel(room.roomId));
    await publish(io, room.roomId);
    return room;
  });
  socket.on('room:create', (payload, ack) => void create(payload, ack, socket));

  const join = handler(joinRoomSchema, 'room:join', async ({ code }) => {
    const result = await joinRoom(player, code);
    await socket.join(roomChannel(result.roomId));
    await publish(io, result.roomId);
    return result;
  });
  socket.on('room:join', (payload, ack) => void join(payload, ack, socket));

  // Subscribes an already-joined player, e.g. after a reload or reconnect.
  const watch = handler(z.object({ roomId: z.uuid() }), 'room:watch', async ({ roomId }) => {
    await requireMembership(roomId, player.playerId);
    await socket.join(roomChannel(roomId));
    await heartbeat(player.playerId, roomId);
    const view = await getRoomView(roomId);
    io.to(roomChannel(roomId)).emit('room:state', view);
    return view;
  });
  socket.on('room:watch', (payload, ack) => void watch(payload, ack, socket));

  const ready = handler(readySchema, 'room:ready', async ({ ready: value }) => {
    const roomId = await currentRoom(socket);
    await setReady(player.playerId, roomId, value);
    await publish(io, roomId);
  });
  socket.on('room:ready', (payload, ack) => void ready(payload, ack, socket));

  const kick = handler(kickSchema, 'room:kick', async ({ targetId }) => {
    const roomId = await currentRoom(socket);
    await kickPlayer(player.playerId, roomId, targetId);
    io.to(playerChannel(targetId)).emit('room:kicked');
    await publish(io, roomId);
  });
  socket.on('room:kick', (payload, ack) => void kick(payload, ack, socket));

  const settings = handler(settingsSchema, 'room:settings', async ({ settings: value }) => {
    const roomId = await currentRoom(socket);
    await updateSettings(player.playerId, roomId, value);
    await publish(io, roomId);
  });
  socket.on('room:settings', (payload, ack) => void settings(payload, ack, socket));

  const toLobby = handler(NO_PAYLOAD, 'room:to-lobby', async () => {
    const roomId = await currentRoom(socket);
    await returnToLobby(player.playerId, roomId);
    await publish(io, roomId);
  });
  socket.on('room:to-lobby', (payload, ack) => void toLobby(payload, ack, socket));

  const leave = handler(NO_PAYLOAD, 'room:leave', async () => {
    const roomId = await currentRoom(socket);
    await leaveRoom(player.playerId, roomId);
    await socket.leave(roomChannel(roomId));
    // leaveRoom closes a room once the last player goes; its chat dies with it.
    if ((await getRoomView(roomId).catch(() => null))?.status === 'CLOSED') {
      chatLog.delete(roomId);
    }
    await publish(io, roomId);
  });
  socket.on('room:leave', (payload, ack) => void leave(payload, ack, socket));

  registerGameHandlers(io, socket);
  registerVoiceHandlers(io, socket);

  socket.onAny(() => {
    const roomId = subscribedRoom(socket);
    if (roomId) void touch(roomId);
  });
}

/**
 * Which phase and role each Werewolf night move belongs to.
 *
 * The rules themselves live in the engine; this table exists so a misdirected
 * tap gets an explanation rather than silence.
 */
const NIGHT_ACT_RULES: Record<
  NightActionPayload['act'],
  { phase: string; role: string; needsTarget: boolean }
> = {
  GUARD: { phase: 'NIGHT_GUARD', role: 'GUARD', needsTarget: true },
  WOLF: { phase: 'NIGHT_WOLF', role: 'WEREWOLF', needsTarget: true },
  SEER: { phase: 'NIGHT_SEER', role: 'SEER', needsTarget: true },
  WITCH_SAVE: { phase: 'NIGHT_WITCH', role: 'WITCH', needsTarget: false },
  WITCH_POISON: { phase: 'NIGHT_WITCH', role: 'WITCH', needsTarget: true },
  WITCH_PASS: { phase: 'NIGHT_WITCH', role: 'WITCH', needsTarget: false },
  SHOOT: { phase: 'HUNTER_SHOT', role: 'HUNTER', needsTarget: true },
};

/** Sends a player their own role, and their own view, on their channel only. */
async function deliverSecret(io: Server, sessionId: string, playerId: string): Promise<void> {
  const secret = await secretFor(sessionId, playerId);
  if (secret) io.to(playerChannel(playerId)).emit('game:secret', secret);

  const state = (await privateViews(sessionId))[playerId];
  if (state) io.to(playerChannel(playerId)).emit('game:private', { sessionId, state });
}

function registerGameHandlers(io: Server, socket: GameSocket): void {
  const { player } = socket.data;

  const start = handler(NO_PAYLOAD, 'game:start', async () => {
    const roomId = await currentRoom(socket);
    const { sessionId, secrets } = await startGame(player.playerId, roomId);

    // Each player's role goes to their own channel. Nothing role-shaped is
    // ever put on the room channel.
    for (const playerId of Object.keys(secrets)) {
      await deliverSecret(io, sessionId, playerId);
    }
    await publish(io, roomId);
    return { sessionId };
  });
  socket.on('game:start', (payload, ack) => void start(payload, ack, socket));

  const resend = handler(NO_PAYLOAD, 'game:resend-secret', async () => {
    const roomId = await currentRoom(socket);
    await requireMembership(roomId, player.playerId);
    const sessionId = await latestSessionId(roomId);
    if (!sessionId) throw new AppError('Chưa có ván đấu nào đang diễn ra.', 409);
    await deliverSecret(io, sessionId, player.playerId);
  });
  socket.on('game:resend-secret', (payload, ack) => void resend(payload, ack, socket));

  const confirm = handler(NO_PAYLOAD, 'game:reveal-confirm', async () => {
    const roomId = await currentRoom(socket);
    await applyAction(player.playerId, roomId, () => ({
      type: 'CONFIRM_REVEAL',
      playerId: player.playerId,
    }));
    await publish(io, roomId);
  });
  socket.on('game:reveal-confirm', (payload, ack) => void confirm(payload, ack, socket));

  const clue = handler(clueSchema, 'game:clue', async ({ text }) => {
    const roomId = await currentRoom(socket);
    await applyAction(player.playerId, roomId, (session) => {
      // Guarded here so an out-of-turn submit gets a message rather than being
      // silently dropped by the reducer.
      if (session.state.phase !== 'DESCRIPTION') throw new AppError('Chưa tới lượt mô tả.', 409);
      const state = session.state as MrWhiteState;
      if (state.order[state.turn] !== player.playerId) {
        throw new AppError('Chưa tới lượt bạn.', 409);
      }
      return { type: 'SUBMIT_CLUE', playerId: player.playerId, text };
    });
    await publish(io, roomId);
  });
  socket.on('game:clue', (payload, ack) => void clue(payload, ack, socket));

  const vote = handler(voteSchema, 'game:vote', async ({ targetId }) => {
    const roomId = await currentRoom(socket);
    await castVote(player.playerId, roomId, targetId);
    await publish(io, roomId);
  });
  socket.on('game:vote', (payload, ack) => void vote(payload, ack, socket));

  const guess = handler(guessSchema, 'game:guess', async ({ guess: word }) => {
    const roomId = await currentRoom(socket);
    await applyAction(player.playerId, roomId, (session) => {
      if (session.state.phase !== 'GOLDEN_GUESS') throw new AppError('Chưa tới lượt đoán.', 409);
      // Shared with Spyfall: both games park the unmasked infiltrator's last
      // guess in `goldenGuess`, so one guard covers them.
      if ((session.state as MrWhiteState).goldenGuess?.playerId !== player.playerId) {
        throw new AppError('Chỉ người vừa bị loại mới được đoán.', 403);
      }
      return { type: 'GOLDEN_GUESS', playerId: player.playerId, guess: word };
    });
    await publish(io, roomId);
  });
  socket.on('game:guess', (payload, ack) => void guess(payload, ack, socket));

  const night = handler(nightActionSchema, 'game:night-action', async ({ act, targetId }) => {
    const roomId = await currentRoom(socket);
    await applyAction(player.playerId, roomId, (session, secrets) => {
      const role = secrets[player.playerId]?.role;
      if (!role) throw new AppError('Bạn không ở trong ván này.', 403);

      const expected = NIGHT_ACT_RULES[act];
      if (session.state.phase !== expected.phase) throw new AppError('Chưa tới lượt bạn.', 409);
      if (role !== expected.role) throw new AppError('Vai của bạn không làm được việc này.', 403);

      // The reducer rejects these too, but silently — it is pure and cannot
      // explain itself. Checked here so the player sees why.
      if (expected.needsTarget) {
        if (!targetId || !session.state.alive.includes(targetId)) {
          throw new AppError('Người này không còn trong ván.');
        }
        const state = session.state as unknown as WerewolfState;
        if (act === 'GUARD' && targetId === state.night.lastGuardedId) {
          throw new AppError('Không được bảo vệ cùng một người hai đêm liên tiếp.');
        }
        if (act === 'SEER' && targetId === player.playerId) {
          throw new AppError('Không thể tự soi chính mình.');
        }
        if (act === 'WOLF' && secrets[targetId]?.role === 'WEREWOLF') {
          throw new AppError('Sói không cắn đồng đội.');
        }
        if (act === 'SHOOT' && targetId === player.playerId) {
          throw new AppError('Không thể tự bắn mình.');
        }
      }

      return { type: 'NIGHT_ACT', playerId: player.playerId, act, targetId };
    });
    await publish(io, roomId);
  });
  socket.on('game:night-action', (payload, ack) => void night(payload, ack, socket));

  /**
   * Every Cờ Tỉ Phú move, on one event.
   *
   * The turn guard lives here rather than only in the reducer so an out-of-turn
   * tap gets a message instead of being silently dropped — and it reads whose
   * turn it is from the snapshot, never from the payload.
   */
  const move = handler(monopolyMoveSchema, 'game:move', async ({ act, tile }) => {
    const roomId = await currentRoom(socket);
    await applyAction(player.playerId, roomId, (session) => {
      const state = session.state as unknown as MonopolyState;
      if (state.order[state.turnIndex] !== player.playerId) {
        throw new AppError('Chưa tới lượt bạn.', 403);
      }
      if ((act === 'BUILD' || act === 'SELL') && tile === null) {
        throw new AppError('Chưa chọn ô để xây.');
      }

      switch (act) {
        case 'ROLL':
          return { type: 'ROLL', playerId: player.playerId };
        case 'PAY_BAIL':
          return { type: 'PAY_BAIL', playerId: player.playerId };
        case 'BUY':
          return { type: 'BUY', playerId: player.playerId };
        case 'BUILD':
          return { type: 'BUILD', playerId: player.playerId, tile };
        case 'SELL':
          return { type: 'BUILD', playerId: player.playerId, tile, sell: true };
        case 'END_TURN':
          // ADVANCE belongs to the clock and the host everywhere else; here it
          // is the one player whose turn it is closing their own.
          return { type: 'ADVANCE' };
      }
    });
    await publish(io, roomId);
  });
  socket.on('game:move', (payload, ack) => void move(payload, ack, socket));

  // Host may also end discussion early; otherwise this is a timer report.
  const advance = handler(NO_PAYLOAD, 'game:advance', async () => {
    const roomId = await currentRoom(socket);
    const next = await advanceOnDeadline(roomId);
    if (next) await publish(io, roomId);
  });
  socket.on('game:advance', (payload, ack) => void advance(payload, ack, socket));

  const next = handler(NO_PAYLOAD, 'game:next', async () => {
    const roomId = await currentRoom(socket);
    await hostAdvance(player.playerId, roomId);
    await publish(io, roomId);
  });
  socket.on('game:next', (payload, ack) => void next(payload, ack, socket));
}

/**
 * Voice signalling relay.
 *
 * The server never sees or forwards audio — peers connect directly over
 * WebRTC. All it does is pass offers, answers and ICE candidates between two
 * players who are both in the same room, and track who is currently in voice.
 */
function registerVoiceHandlers(io: Server, socket: GameSocket): void {
  const { player } = socket.data;

  /** Player ids currently in voice for a room, excluding this socket. */
  async function peersIn(roomId: string): Promise<string[]> {
    const sockets = await io.in(voiceChannel(roomId)).fetchSockets();
    return sockets
      .map((s) => (s.data as SocketData).player?.playerId)
      .filter((id): id is string => Boolean(id) && id !== player.playerId);
  }

  const join = handler(NO_PAYLOAD, 'voice:join', async () => {
    const roomId = await currentRoom(socket);
    await requireMembership(roomId, player.playerId);

    const peers = await peersIn(roomId);
    await socket.join(voiceChannel(roomId));
    socket.to(voiceChannel(roomId)).emit('voice:peer-joined', { playerId: player.playerId });
    return { peers };
  });
  socket.on('voice:join', (payload, ack) => void join(payload, ack, socket));

  const leave = handler(NO_PAYLOAD, 'voice:leave', async () => {
    const roomId = subscribedRoom(socket);
    if (!roomId) return;
    await socket.leave(voiceChannel(roomId));
    io.to(voiceChannel(roomId)).emit('voice:peer-left', { playerId: player.playerId });
  });
  socket.on('voice:leave', (payload, ack) => void leave(payload, ack, socket));

  const signal = handler(voiceSignalSchema, 'voice:signal', async ({ to, signal: data }) => {
    const roomId = await currentRoom(socket);
    // Both ends must hold a seat in this room, so a signal cannot be aimed at
    // an arbitrary player elsewhere on the platform.
    await requireMembership(roomId, player.playerId);
    await requireMembership(roomId, to);

    io.to(playerChannel(to)).emit('voice:signal', {
      from: player.playerId,
      signal: data as never,
    });
  });
  socket.on('voice:signal', (payload, ack) => void signal(payload, ack, socket));

  // A closed tab must not leave a ghost in the peer list.
  socket.on('disconnect', () => {
    const roomId = subscribedRoom(socket);
    if (roomId) {
      io.to(voiceChannel(roomId)).emit('voice:peer-left', { playerId: player.playerId });
    }
  });
}

/** The room channel this socket is currently subscribed to, if any. */
function subscribedRoom(socket: GameSocket): string | null {
  for (const room of socket.rooms) {
    if (room.startsWith('room:')) return room.slice('room:'.length);
  }
  return null;
}

/**
 * Resolves which room an action applies to from the socket's subscription
 * rather than from the payload, so a client cannot act on a room it never
 * joined by naming its id.
 */
async function currentRoom(socket: GameSocket): Promise<string> {
  const fromSocket = subscribedRoom(socket);
  if (fromSocket) return fromSocket;

  // A reconnected socket may not have resubscribed yet; fall back to the seat
  // the database says it holds, but only if that is unambiguous.
  const rooms = await roomsForPlayer(socket.data.player.playerId);
  if (rooms.length === 1) {
    await socket.join(roomChannel(rooms[0]));
    return rooms[0];
  }
  throw new AppError('Chưa vào phòng nào.', 409);
}
