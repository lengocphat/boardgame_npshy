import { createServer, type Server as HttpServer } from 'node:http';
import { type AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io as connect, type Socket } from 'socket.io-client';
import type { AckResult, MrWhiteState, RoomView, SecretView } from '@party/shared';
import { createHttpApp } from './http';
import { attachSocketServer } from './socket';
import { db } from './db';

/**
 * Plays complete games through real sockets against the real database.
 *
 * The leak assertions are the point: with no RLS backstop, the only thing
 * keeping a role or word off a room-wide broadcast is application code, so every
 * `room:state` any player receives is scanned for secret material.
 */

let httpServer: HttpServer;
let origin: string;
const sockets: Socket[] = [];
const playerIds: string[] = [];

interface Client {
  socket: Socket;
  playerId: string;
  nickname: string;
  secret?: SecretView;
  /** Every room:state this client received, for leak scanning. */
  broadcasts: RoomView[];
}

async function newClient(nickname: string): Promise<Client> {
  const response = await fetch(`${origin}/api/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nickname, avatar: '🦊' }),
  });
  const cookie = response.headers.get('set-cookie')!.split(';')[0];
  const { session } = (await response.json()) as { session: { playerId: string } };
  playerIds.push(session.playerId);

  const socket = connect(origin, { transports: ['websocket'], extraHeaders: { cookie } });
  sockets.push(socket);
  await new Promise<void>((resolve, reject) => {
    socket.on('connect', () => resolve());
    socket.on('connect_error', reject);
  });

  const client: Client = { socket, playerId: session.playerId, nickname, broadcasts: [] };
  socket.on('room:state', (view: RoomView) => client.broadcasts.push(view));
  socket.on('game:secret', (secret: SecretView) => {
    client.secret = secret;
  });
  return client;
}

function emit<T>(socket: Socket, event: string, payload: unknown = {}): Promise<AckResult<T>> {
  return new Promise((resolve) => socket.emit(event, payload, resolve));
}

async function expectOk<T>(socket: Socket, event: string, payload: unknown = {}): Promise<T> {
  const result = await emit<T>(socket, event, payload);
  if (!result.ok) throw new Error(`${event} failed: ${result.error}`);
  return result.data as T;
}

async function stateOf(roomId: string): Promise<MrWhiteState> {
  const session = await db.gameSession.findFirstOrThrow({
    where: { roomId, endedAt: null },
    select: { publicState: true },
  });
  return session.publicState as unknown as MrWhiteState;
}

/** Any state, ended or not — used after a game finishes. */
async function latestState(roomId: string): Promise<MrWhiteState> {
  const session = await db.gameSession.findFirstOrThrow({
    where: { roomId },
    orderBy: { startedAt: 'desc' },
    select: { publicState: true },
  });
  return session.publicState as unknown as MrWhiteState;
}

/** Creates a room with `count` players and starts a game. */
async function startTable(count: number, settings?: Record<string, unknown>) {
  const host = await newClient('Host');
  const created = await expectOk<{ roomId: string; code: string }>(host.socket, 'room:create', {
    gameId: 'mr-white',
  });

  const guests: Client[] = [];
  for (let i = 1; i < count; i += 1) {
    const guest = await newClient(`P${i}`);
    await expectOk(guest.socket, 'room:join', { code: created.code });
    guests.push(guest);
  }

  if (settings) {
    await expectOk(host.socket, 'room:settings', { settings });
  }

  await expectOk<{ sessionId: string }>(host.socket, 'game:start');
  // Secrets arrive as separate emits; let them land.
  await new Promise((resolve) => setTimeout(resolve, 150));

  const all = [host, ...guests];
  return { host, guests, all, roomId: created.roomId };
}

/** Everyone acknowledges their role, which moves the table into DESCRIPTION. */
async function confirmAllRoles(all: Client[], roomId: string): Promise<void> {
  if ((await stateOf(roomId)).phase !== 'ROLE_REVEAL') return;
  for (const client of all) await expectOk(client.socket, 'game:reveal-confirm');
}

/** Walks the description phase by having whoever is on turn submit a clue. */
async function playDescriptions(all: Client[], roomId: string): Promise<void> {
  await confirmAllRoles(all, roomId);
  for (let guard = 0; guard < 40; guard += 1) {
    const state = await stateOf(roomId);
    if (state.phase !== 'DESCRIPTION') return;
    const onTurn = all.find((c) => c.playerId === state.order[state.turn]);
    if (!onTurn) throw new Error('player on turn is not at the table');
    await expectOk(onTurn.socket, 'game:clue', { text: 'gợi ý' });
  }
  throw new Error('description phase did not end');
}

/**
 * Everyone still alive votes for `targetId`.
 *
 * The target votes too — for someone else, since self-votes are refused. The
 * ballot only closes when every living player has voted, so skipping them
 * would leave it open forever.
 */
async function voteOut(all: Client[], roomId: string, targetId: string): Promise<void> {
  const state = await stateOf(roomId);
  const other = state.alive.find((id) => id !== targetId)!;

  for (const id of state.alive) {
    const voter = all.find((c) => c.playerId === id)!;
    await expectOk(voter.socket, 'game:vote', { targetId: id === targetId ? other : targetId });
  }
}

beforeAll(async () => {
  httpServer = createServer(createHttpApp());
  attachSocketServer(httpServer);
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
});

afterAll(async () => {
  for (const socket of sockets) socket.disconnect();
  if (playerIds.length > 0) {
    await db.room.deleteMany({ where: { hostId: { in: playerIds } } });
    await db.playerStatistics.deleteMany({ where: { playerId: { in: playerIds } } });
    await db.player.deleteMany({ where: { id: { in: playerIds } } });
  }
  await db.$disconnect();
  await new Promise<void>((resolve) => httpServer.close(() => resolve()));
});

describe('role and word delivery', () => {
  it('gives every player exactly their own secret', async () => {
    const { all } = await startTable(5, { undercovers: 1, mrWhites: 1 });

    for (const client of all) {
      expect(client.secret, `${client.nickname} got no secret`).toBeDefined();
    }

    const roles = all.map((c) => c.secret!.role);
    expect(roles.filter((r) => r === 'UNDERCOVER')).toHaveLength(1);
    expect(roles.filter((r) => r === 'MR_WHITE')).toHaveLength(1);
    expect(roles.filter((r) => r === 'CIVILIAN')).toHaveLength(3);

    const civilianWords = new Set(
      all.filter((c) => c.secret!.role === 'CIVILIAN').map((c) => c.secret!.word),
    );
    expect(civilianWords.size, 'civilians must share one word').toBe(1);
    expect(all.find((c) => c.secret!.role === 'MR_WHITE')!.secret!.word).toBeNull();

    const undercoverWord = all.find((c) => c.secret!.role === 'UNDERCOVER')!.secret!.word;
    expect(undercoverWord).not.toBe([...civilianWords][0]);
  });

  it('never puts a role or word into a room broadcast', async () => {
    const { all, roomId } = await startTable(5);
    const words = all.map((c) => c.secret!.word).filter((w): w is string => Boolean(w));

    await playDescriptions(all, roomId);

    for (const client of all) {
      expect(client.broadcasts.length).toBeGreaterThan(0);
      for (const view of client.broadcasts) {
        const json = JSON.stringify(view);
        for (const word of words) {
          expect(json, `"${word}" leaked into a broadcast`).not.toContain(word);
        }
        expect(json).not.toMatch(/"role"/);
        expect(json).not.toMatch(/UNDERCOVER|MR_WHITE/);
      }
    }
  });

  it('resends a player their own secret after a reconnect', async () => {
    const { host } = await startTable(5);
    const original = host.secret!;
    host.secret = undefined;

    await expectOk(host.socket, 'game:resend-secret');
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(host.secret).toEqual(original);
  });
});

describe('turn and phase enforcement', () => {
  it('refuses a clue from a player who is not on turn', async () => {
    const { all, roomId } = await startTable(5);
    const state = await stateOf(roomId);

    // Reveal confirmations are not required to reach DESCRIPTION in setup,
    // so move there explicitly if needed.
    if (state.phase === 'ROLE_REVEAL') {
      for (const client of all) await expectOk(client.socket, 'game:reveal-confirm');
    }

    const live = await stateOf(roomId);
    const offTurn = all.find((c) => c.playerId !== live.order[live.turn])!;
    const result = await emit(offTurn.socket, 'game:clue', { text: 'cướp lượt' });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/lượt/i);
  });

  it('refuses a vote before the voting phase', async () => {
    const { host, guests } = await startTable(5);
    const result = await emit(host.socket, 'game:vote', { targetId: guests[0].playerId });
    expect(result.ok).toBe(false);
  });

  it('refuses a guess from someone who is not the eliminated Mr. White', async () => {
    const { host } = await startTable(5);
    const result = await emit(host.socket, 'game:guess', { guess: 'bừa' });
    expect(result.ok).toBe(false);
  });

  it('refuses to let a non-host start or advance', async () => {
    const { guests } = await startTable(5);
    const advance = await emit(guests[0].socket, 'game:next');
    expect(advance.ok).toBe(false);
    if (advance.ok) return;
    expect(advance.error).toMatch(/chủ phòng/i);
  });
});

describe('voting', () => {
  it('rejects a duplicate vote from the same player', async () => {
    const { host, all, roomId } = await startTable(5);
    await playDescriptions(all, roomId);
    await expectOk(host.socket, 'game:next'); // end discussion

    const state = await stateOf(roomId);
    const target = state.alive.find((id) => id !== host.playerId)!;

    expect((await emit(host.socket, 'game:vote', { targetId: target })).ok).toBe(true);
    const second = await emit(host.socket, 'game:vote', { targetId: target });

    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.error).toMatch(/đã bỏ phiếu/i);
  });

  it('rejects a self-vote', async () => {
    const { host, all, roomId } = await startTable(5);
    await playDescriptions(all, roomId);
    await expectOk(host.socket, 'game:next');

    const result = await emit(host.socket, 'game:vote', { targetId: host.playerId });
    expect(result.ok).toBe(false);
  });

  it('keeps individual votes out of public state until the ballot closes', async () => {
    const { host, all, roomId } = await startTable(5);
    await playDescriptions(all, roomId);
    await expectOk(host.socket, 'game:next');

    const state = await stateOf(roomId);
    const target = state.alive.find((id) => id !== host.playerId)!;
    await expectOk(host.socket, 'game:vote', { targetId: target });

    const during = await stateOf(roomId);
    expect(during.phase).toBe('VOTING');
    expect(during.voteProgress.cast).toBe(1);
    // Nothing identifying who voted for whom may be visible yet.
    expect(JSON.stringify(during)).not.toContain(target.slice(0, 8) + '":"');
    expect(during.voteHistory).toHaveLength(0);
  });

  it('eliminates the most-voted player and records the audit log', async () => {
    const { host, all, roomId } = await startTable(5);
    await playDescriptions(all, roomId);
    await expectOk(host.socket, 'game:next');

    const before = await stateOf(roomId);
    const target = before.alive.find((id) => id !== host.playerId)!;
    await voteOut(all, roomId, target);

    const after = await stateOf(roomId);
    expect(after.phase).toBe('ELIMINATION');
    expect(after.alive).not.toContain(target);
    expect(after.voteHistory.at(-1)?.eliminatedId).toBe(target);

    const actions = await db.gameAction.count({
      where: { session: { roomId }, type: 'CLOSE_BALLOT' },
    });
    expect(actions).toBeGreaterThan(0);
  });

  it('lets the host force a ballot closed with only the votes cast', async () => {
    // Timers off: the ballot can never close on its own, so without a host
    // override one silent player would stall the round forever.
    const { host, all, roomId } = await startTable(5, {
      undercovers: 1,
      mrWhites: 0,
      votingSeconds: 0,
      discussionSeconds: 0,
      descriptionSeconds: 0,
    });

    await playDescriptions(all, roomId);
    await expectOk(host.socket, 'game:next');

    const before = await stateOf(roomId);
    expect(before.phase).toBe('VOTING');
    expect(before.deadline).toBeNull();

    // Only two of five vote, then the host forces it.
    const target = before.alive.find((id) => id !== host.playerId)!;
    await expectOk(host.socket, 'game:vote', { targetId: target });
    const second = all.find((c) => c.playerId !== host.playerId && c.playerId !== target)!;
    await expectOk(second.socket, 'game:vote', { targetId: target });

    expect((await stateOf(roomId)).phase).toBe('VOTING');

    await expectOk(host.socket, 'game:next');

    const after = await stateOf(roomId);
    expect(after.phase).toBe('ELIMINATION');
    expect(after.voteHistory.at(-1)?.eliminatedId).toBe(target);
    expect(after.alive).not.toContain(target);
  });

  it('stops an eliminated player from voting in the next round', async () => {
    const { host, all, roomId } = await startTable(7, { undercovers: 1, mrWhites: 0 });
    await playDescriptions(all, roomId);
    await expectOk(host.socket, 'game:next');

    // Must be a civilian: voting out the lone undercover would end the game
    // before there is a second round to test.
    const victim = all.find((c) => c.secret!.role === 'CIVILIAN' && c.playerId !== host.playerId)!
      .playerId;
    await voteOut(all, roomId, victim);
    await expectOk(host.socket, 'game:next'); // past ELIMINATION

    await playDescriptions(all, roomId);
    await expectOk(host.socket, 'game:next');

    const victimClient = all.find((c) => c.playerId === victim)!;
    const stillAlive = (await stateOf(roomId)).alive.find((id) => id !== victim)!;
    const result = await emit(victimClient.socket, 'game:vote', { targetId: stillAlive });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/bị loại/i);
  });
});

describe('a complete game', () => {
  it('plays to a civilian win and persists the result and statistics', async () => {
    // One undercover, no Mr. White: voting them out ends the game immediately.
    const { host, all, roomId } = await startTable(5, { undercovers: 1, mrWhites: 0 });

    const undercover = all.find((c) => c.secret!.role === 'UNDERCOVER')!;
    const civilianWord = all.find((c) => c.secret!.role === 'CIVILIAN')!.secret!.word;

    await playDescriptions(all, roomId);
    await expectOk(host.socket, 'game:next');
    await voteOut(all, roomId, undercover.playerId);
    await expectOk(host.socket, 'game:next');

    const final = await latestState(roomId);
    expect(final.phase).toBe('GAME_OVER');
    expect(final.winner).toBe('CIVILIAN');

    const result = await db.gameResult.findFirstOrThrow({
      where: { roomId },
      select: { payload: true },
    });
    const payload = result.payload as {
      winner: string;
      words: { civilian: string };
      roles: Record<string, string>;
    };
    expect(payload.winner).toBe('CIVILIAN');
    // Words are safe to persist now the game is over.
    expect(payload.words.civilian).toBe(civilianWord);
    expect(Object.keys(payload.roles)).toHaveLength(5);

    const stats = await db.playerStatistics.findUnique({
      where: { playerId: undercover.playerId },
    });
    expect(stats?.gamesPlayed).toBe(1);
    expect(stats?.losses).toBe(1);

    // The room must be reusable for another game.
    const room = await db.room.findUniqueOrThrow({ where: { id: roomId } });
    expect(room.status).toBe('LOBBY');
  });

  it('gives Mr. White a golden guess and lets a correct one win outright', async () => {
    const { host, all, roomId } = await startTable(5, { undercovers: 0, mrWhites: 1 });

    const mrWhite = all.find((c) => c.secret!.role === 'MR_WHITE')!;
    const civilianWord = all.find((c) => c.secret!.role === 'CIVILIAN')!.secret!.word!;

    await playDescriptions(all, roomId);
    await expectOk(host.socket, 'game:next');
    await voteOut(all, roomId, mrWhite.playerId);
    await expectOk(host.socket, 'game:next'); // ELIMINATION -> GOLDEN_GUESS

    expect((await stateOf(roomId)).phase).toBe('GOLDEN_GUESS');

    await expectOk(mrWhite.socket, 'game:guess', { guess: civilianWord.toUpperCase() });

    const final = await latestState(roomId);
    expect(final.winner).toBe('MR_WHITE');
    expect(final.goldenGuess?.correct).toBe(true);

    const stats = await db.playerStatistics.findUnique({ where: { playerId: mrWhite.playerId } });
    expect(stats?.wins).toBe(1);
    expect(stats?.mrWhiteGuessWins).toBe(1);
  });
});
