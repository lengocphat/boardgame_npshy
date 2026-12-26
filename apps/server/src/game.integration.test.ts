import { createServer, type Server as HttpServer } from 'node:http';
import { type AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io as connect, type Socket } from 'socket.io-client';
import type { AckResult, ChatMessage, MrWhiteState, RoomView, SecretView } from '@party/shared';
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
  /** The latest private view, for games that keep secrets while they run. */
  privateState?: unknown;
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
  socket.on('game:private', (payload: { state: unknown }) => {
    client.privateState = payload.state;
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
async function startTable(
  count: number,
  settings?: Record<string, unknown>,
  gameId = 'mr-white',
) {
  const host = await newClient('Host');
  const created = await expectOk<{ roomId: string; code: string }>(host.socket, 'room:create', {
    gameId,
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

/**
 * Werewolf is the first game whose *running* state holds secrets, so the leak
 * scan here is stricter than Mr. White's: the night must survive the round trip
 * through the database and the broadcast without any of it reaching the room.
 */
describe('werewolf', () => {
  const WEREWOLF_SETTINGS = {
    roles: { WEREWOLF: 1, SEER: 1, GUARD: 1, WITCH: 1, HUNTER: 1 },
  };

  async function startVillage(count = 7) {
    const table = await startTable(count, WEREWOLF_SETTINGS, 'werewolf');
    for (const client of table.all) await expectOk(client.socket, 'game:reveal-confirm');
    return table;
  }

  function roleOf(all: Client[], role: string): Client {
    return all.find((c) => c.secret!.role === role)!;
  }

  function wwState(roomId: string) {
    return stateOf(roomId) as unknown as Promise<{
      phase: string;
      alive: string[];
      nightProgress: { cast: number; total: number };
      lastNight: string[];
      deaths: { playerId: string; role: string; cause: string }[];
    }>;
  }

  it('deals werewolf roles and no words', async () => {
    const { all } = await startVillage();

    const roles = all.map((c) => c.secret!.role);
    expect(roles.filter((r) => r === 'WEREWOLF')).toHaveLength(1);
    expect(roles.filter((r) => r === 'SEER')).toHaveLength(1);
    expect(roles.filter((r) => r === 'VILLAGER')).toHaveLength(2);
    for (const client of all) expect(client.secret!.word).toBeNull();
  });

  it('tells a wolf who its allies are, and tells a villager nothing', async () => {
    const { all } = await startTable(
      8,
      { roles: { WEREWOLF: 2, SEER: 1, GUARD: 0, WITCH: 0, HUNTER: 0 } },
      'werewolf',
    );
    for (const client of all) await expectOk(client.socket, 'game:reveal-confirm');
    await new Promise((resolve) => setTimeout(resolve, 150));

    const wolves = all.filter((c) => c.secret!.role === 'WEREWOLF');
    const wolfView = wolves[0].privateState as { allies: string[] };
    expect(wolfView.allies).toEqual([wolves[1].playerId]);

    const villager = all.find((c) => c.secret!.role === 'VILLAGER')!;
    expect(villager.privateState).toBeUndefined();
  });

  it('plays a night through to dawn without leaking it', async () => {
    const { all, roomId } = await startVillage();
    const wolf = roleOf(all, 'WEREWOLF');
    const seer = roleOf(all, 'SEER');
    const guard = roleOf(all, 'GUARD');
    const witch = roleOf(all, 'WITCH');
    const victim = all.find((c) => c.secret!.role === 'VILLAGER')!;

    expect((await wwState(roomId)).phase).toBe('NIGHT_GUARD');
    await expectOk(guard.socket, 'game:night-action', { act: 'GUARD', targetId: guard.playerId });
    await expectOk(wolf.socket, 'game:night-action', { act: 'WOLF', targetId: victim.playerId });
    await expectOk(seer.socket, 'game:night-action', { act: 'SEER', targetId: wolf.playerId });

    // The seer learns the answer on her own channel, nobody else's.
    const peeks = (seer.privateState as { peeks: { isWolf: boolean }[] }).peeks;
    expect(peeks.at(-1)!.isWolf).toBe(true);

    expect((await wwState(roomId)).phase).toBe('NIGHT_WITCH');
    await expectOk(witch.socket, 'game:night-action', { act: 'WITCH_PASS', targetId: null });

    const dawn = await wwState(roomId);
    expect(dawn.phase).toBe('DAY_ANNOUNCE');
    expect(dawn.lastNight).toEqual([victim.playerId]);

    // Nothing from the night may appear in a broadcast anyone received before
    // the deaths were announced.
    for (const client of all) {
      const nightViews = client.broadcasts.filter((view) => {
        const phase = (view.session?.publicState as { phase?: string } | undefined)?.phase;
        return phase !== undefined && phase.startsWith('NIGHT_');
      });
      expect(nightViews.length).toBeGreaterThan(0);

      for (const view of nightViews) {
        // The snapshot only. `settings.roles` names the roles in play on
        // purpose — the table's composition is public in this game.
        const json = JSON.stringify(view.session!.publicState);
        for (const leak of ['victimId', 'seerPeeks', 'wolfPicks', 'guardedId', 'poisonedId']) {
          expect(json, `${leak} leaked into a broadcast`).not.toContain(leak);
        }
        // Quoted, so this catches a role as a value without tripping over
        // phase names like "NIGHT_GUARD".
        expect(json).not.toMatch(/"(WEREWOLF|SEER|WITCH|HUNTER|GUARD|VILLAGER)"/);
      }
    }
  });

  it('merges one role counter without clobbering the others', async () => {
    const host = await newClient('Chủ làng');
    const created = await expectOk<{ roomId: string; code: string }>(host.socket, 'room:create', {
      gameId: 'werewolf',
    });

    // Two taps on different counters, as fast as a host can manage them. Each
    // carries only the role it moved, so neither may undo the other.
    await expectOk(host.socket, 'room:settings', { settings: { roles: { GUARD: 1 } } });
    await expectOk(host.socket, 'room:settings', { settings: { roles: { WITCH: 1 } } });

    const room = await db.room.findUniqueOrThrow({ where: { id: created.roomId } });
    const roles = (room.settings as { roles: Record<string, number> }).roles;
    expect(roles).toMatchObject({ GUARD: 1, WITCH: 1, WEREWOLF: 1, SEER: 1 });
  });

  it('cuts the dead out of chat while the game runs', async () => {
    const { all, roomId } = await startVillage();
    const wolf = roleOf(all, 'WEREWOLF');
    const seer = roleOf(all, 'SEER');
    const guard = roleOf(all, 'GUARD');
    const witch = roleOf(all, 'WITCH');
    const victim = all.find((c) => c.secret!.role === 'VILLAGER')!;

    await expectOk(guard.socket, 'game:night-action', { act: 'GUARD', targetId: guard.playerId });
    await expectOk(wolf.socket, 'game:night-action', { act: 'WOLF', targetId: victim.playerId });
    await expectOk(seer.socket, 'game:night-action', { act: 'SEER', targetId: wolf.playerId });
    await expectOk(witch.socket, 'game:night-action', { act: 'WITCH_PASS', targetId: null });
    expect((await wwState(roomId)).alive).not.toContain(victim.playerId);

    const refused = await emit(victim.socket, 'chat:send', { text: 'p3 là Sói đấy!' });
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.error).toMatch(/bị loại/i);

    // Reading is still theirs, and the living are unaffected.
    await expectOk(victim.socket, 'chat:history');
    await expectOk(wolf.socket, 'chat:send', { text: 'ai mà biết được' });
  });

  it('refuses a night move from the wrong role', async () => {
    const { all } = await startVillage();
    const villager = all.find((c) => c.secret!.role === 'VILLAGER')!;

    const result = await emit(villager.socket, 'game:night-action', {
      act: 'WOLF',
      targetId: all[0].playerId,
    });
    expect(result.ok).toBe(false);
  });

  it('refuses to guard the same player two nights running', async () => {
    const { all, roomId } = await startVillage();
    const guard = roleOf(all, 'GUARD');
    const wolf = roleOf(all, 'WEREWOLF');
    const seer = roleOf(all, 'SEER');
    const witch = roleOf(all, 'WITCH');
    const villagers = all.filter((c) => c.secret!.role === 'VILLAGER');

    await expectOk(guard.socket, 'game:night-action', {
      act: 'GUARD',
      targetId: villagers[0].playerId,
    });
    await expectOk(wolf.socket, 'game:night-action', { act: 'WOLF', targetId: seer.playerId });
    await expectOk(seer.socket, 'game:night-action', { act: 'SEER', targetId: wolf.playerId });
    await expectOk(witch.socket, 'game:night-action', { act: 'WITCH_PASS', targetId: null });

    // Morning, discussion, a tied ballot that hangs nobody, then night again.
    const host = all[0];
    await expectOk(host.socket, 'game:next'); // DAY_ANNOUNCE -> DISCUSSION
    await expectOk(host.socket, 'game:next'); // DISCUSSION -> VOTING
    await expectOk(host.socket, 'game:next'); // force an empty ballot
    await expectOk(host.socket, 'game:next'); // ELIMINATION -> next night
    expect((await wwState(roomId)).phase).toBe('NIGHT_GUARD');

    const repeat = await emit(guard.socket, 'game:night-action', {
      act: 'GUARD',
      targetId: villagers[0].playerId,
    });
    expect(repeat.ok).toBe(false);
    if (repeat.ok) return;
    expect(repeat.error).toMatch(/hai đêm/i);
  });
});

describe('returning to the lobby', () => {
  /** Plays a 5-player table to GAME_OVER the shortest way there is. */
  async function finishedTable() {
    const table = await startTable(5, { undercovers: 1, mrWhites: 0 });
    const undercover = table.all.find((c) => c.secret!.role === 'UNDERCOVER')!;
    await playDescriptions(table.all, table.roomId);
    await expectOk(table.host.socket, 'game:next');
    await voteOut(table.all, table.roomId, undercover.playerId);
    await expectOk(table.host.socket, 'game:next');
    expect((await latestState(table.roomId)).phase).toBe('GAME_OVER');
    return table;
  }

  it('clears the finished session so every client renders the lobby', async () => {
    const { host, guests, roomId } = await finishedTable();
    // Someone other than the host must see it too: this is a room-wide move.
    const seen = new Promise<RoomView>((resolve) =>
      guests[0].socket.once('room:state', resolve),
    );

    await expectOk(host.socket, 'room:to-lobby');

    expect((await seen).session).toBeNull();
    const view = await expectOk<RoomView>(host.socket, 'room:watch', { roomId });
    expect(view.session).toBeNull();
    expect(view.status).toBe('LOBBY');
  });

  it('keeps the session row for statistics and audit', async () => {
    const { host, roomId } = await finishedTable();
    await expectOk(host.socket, 'room:to-lobby');

    const session = await db.gameSession.findFirstOrThrow({ where: { roomId } });
    expect(session.archivedAt).not.toBeNull();
    expect(await db.gameResult.count({ where: { roomId } })).toBe(1);
  });

  it('lets the host start a fresh game from there', async () => {
    const { host, roomId } = await finishedTable();
    await expectOk(host.socket, 'room:to-lobby');

    await expectOk<{ sessionId: string }>(host.socket, 'game:start');
    const view = await expectOk<RoomView>(host.socket, 'room:watch', { roomId });
    expect(view.session).not.toBeNull();
    expect((view.session!.publicState as MrWhiteState).phase).toBe('ROLE_REVEAL');
  });

  it('refuses anyone who is not the host', async () => {
    const { guests } = await finishedTable();
    const result = await emit(guests[0].socket, 'room:to-lobby');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/chủ phòng/i);
  });

  it('refuses while the game is still running', async () => {
    const { host } = await startTable(5, { undercovers: 1, mrWhites: 0 });
    const result = await emit(host.socket, 'room:to-lobby');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/chưa kết thúc/i);
  });

  it('refuses a second time, when there is nothing left to clear', async () => {
    const { host } = await finishedTable();
    await expectOk(host.socket, 'room:to-lobby');
    expect((await emit(host.socket, 'room:to-lobby')).ok).toBe(false);
  });
});

describe('room chat', () => {
  /** Two players in a lobby; chat needs a room, not a running game. */
  async function table() {
    const host = await newClient('Chatter');
    const created = await expectOk<{ roomId: string; code: string }>(host.socket, 'room:create', {
      gameId: 'mr-white',
    });
    const guest = await newClient('Listener');
    await expectOk(guest.socket, 'room:join', { code: created.code });
    return { host, guest };
  }

  it('attributes a line to the sending socket, not to the payload', async () => {
    const { host, guest } = await table();
    const seen = new Promise<ChatMessage>((resolve) => guest.socket.once('chat:message', resolve));

    // The payload claims to be someone else; the server must ignore all of it
    // except the text.
    await expectOk(host.socket, 'chat:send', {
      text: 'xin chào',
      playerId: guest.playerId,
      nickname: 'Kẻ mạo danh',
    });

    const message = await seen;
    expect(message.text).toBe('xin chào');
    expect(message.playerId).toBe(host.playerId);
    expect(message.nickname).toBe('Chatter');
  });

  it('rejects an empty message and one over the length cap', async () => {
    const { host } = await table();
    expect((await emit(host.socket, 'chat:send', { text: '   ' })).ok).toBe(false);
    expect((await emit(host.socket, 'chat:send', { text: 'x'.repeat(301) })).ok).toBe(false);
  });

  it('refuses chat from a socket that is in no room', async () => {
    const stranger = await newClient('Người lạ');
    expect((await emit(stranger.socket, 'chat:send', { text: 'ai đó?' })).ok).toBe(false);
  });

  it('cuts a player off from chat the moment they leave the room', async () => {
    const { host, guest } = await table();
    const heard: ChatMessage[] = [];
    host.socket.on('chat:message', (message: ChatMessage) => heard.push(message));

    await expectOk(guest.socket, 'room:leave');

    expect((await emit(guest.socket, 'chat:send', { text: 'vẫn nghe tôi chứ?' })).ok).toBe(false);
    expect((await emit(guest.socket, 'chat:history')).ok).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(heard).toEqual([]);
  });

  it('replays recent lines to a member who asks', async () => {
    const { host, guest } = await table();
    await expectOk(host.socket, 'chat:send', { text: 'dòng một' });
    await expectOk(guest.socket, 'chat:send', { text: 'dòng hai' });

    const history = await expectOk<ChatMessage[]>(guest.socket, 'chat:history');
    expect(history.map((m) => m.text)).toEqual(['dòng một', 'dòng hai']);
  });

  it('silences an eliminated player but still lets them read', async () => {
    const { host, all, roomId } = await startTable(7, { undercovers: 1, mrWhites: 0 });
    await playDescriptions(all, roomId);
    await expectOk(host.socket, 'game:next');

    // A civilian: voting out the lone undercover would end the game, and the
    // results screen is open to everyone again.
    const victim = all.find((c) => c.secret!.role === 'CIVILIAN' && c.playerId !== host.playerId)!
      .playerId;
    await voteOut(all, roomId, victim);
    const dead = all.find((c) => c.playerId === victim)!;

    const result = await emit(dead.socket, 'chat:send', { text: 'từ là con mèo' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/bị loại/i);

    // Being dead removes the microphone, not the screen.
    expect((await emit(dead.socket, 'chat:history')).ok).toBe(true);
    expect((await emit(host.socket, 'chat:send', { text: 'tôi còn sống' })).ok).toBe(true);
  });

  it('throttles a socket that sends twice in a row', async () => {
    const { host } = await table();
    await expectOk(host.socket, 'chat:send', { text: 'nhanh' });
    expect((await emit(host.socket, 'chat:send', { text: 'nhanh nữa' })).ok).toBe(false);
  });
});

/**
 * Spyfall, played end to end through real sockets.
 *
 * It keeps no secret while it runs — the location is dealt at setup, like
 * Mr. White's word — so the scan here is for the location, which must not
 * surface in a broadcast until the game is over and `revealed` publishes it.
 */
describe('spyfall', () => {
  interface SpyfallView {
    phase: string;
    alive: string[];
    winner: string | null;
    eliminations: { playerId: string; role: string }[];
    goldenGuess: { playerId: string; guess: string | null; correct: boolean | null } | null;
    revealed: { spyId: string; location: string } | null;
    scores: Record<string, number>;
  }

  const sfState = (roomId: string) => stateOf(roomId) as unknown as Promise<SpyfallView>;
  const sfLatest = (roomId: string) => latestState(roomId) as unknown as Promise<SpyfallView>;

  /** Four players past the reveal and into the questioning phase. */
  async function startTable4() {
    const table = await startTable(4, undefined, 'spyfall');
    for (const client of table.all) await expectOk(client.socket, 'game:reveal-confirm');
    const spy = table.all.find((c) => c.secret!.role === 'SPY')!;
    const location = table.all.find((c) => c.secret!.role === 'CIVILIAN')!.secret!.word!;
    return { ...table, spy, location };
  }

  it('deals one spy who is told nothing, and one location to everyone else', async () => {
    const { all } = await startTable4();

    const roles = all.map((c) => c.secret!.role);
    expect(roles.filter((r) => r === 'SPY')).toHaveLength(1);
    expect(roles.filter((r) => r === 'CIVILIAN')).toHaveLength(3);

    expect(all.find((c) => c.secret!.role === 'SPY')!.secret!.word).toBeNull();
    const locations = new Set(
      all.filter((c) => c.secret!.role === 'CIVILIAN').map((c) => c.secret!.word),
    );
    expect(locations.size, 'civilians must share one location').toBe(1);

    // Nothing is owed to anyone on their private channel in this game.
    for (const client of all) expect(client.privateState).toBeUndefined();
  });

  it('plays a full game: the spy is caught, names the location and steals it', async () => {
    const { all, host, roomId, spy, location } = await startTable4();

    expect((await sfState(roomId)).phase).toBe('DISCUSSION');
    await expectOk(host.socket, 'game:next');
    expect((await sfState(roomId)).phase).toBe('VOTING');

    await voteOut(all, roomId, spy.playerId);
    const accused = await sfState(roomId);
    expect(accused.phase).toBe('ELIMINATION');
    expect(accused.eliminations.at(-1)).toMatchObject({ playerId: spy.playerId, role: 'SPY' });
    expect(accused.alive).not.toContain(spy.playerId);

    await expectOk(host.socket, 'game:next');
    const guessing = await sfState(roomId);
    expect(guessing.phase).toBe('GOLDEN_GUESS');
    expect(guessing.goldenGuess!.playerId).toBe(spy.playerId);

    await expectOk(spy.socket, 'game:guess', { guess: location });

    const over = await sfLatest(roomId);
    expect(over.phase).toBe('GAME_OVER');
    expect(over.winner).toBe('SPY');
    expect(over.goldenGuess!.correct).toBe(true);
    expect(over.revealed).toEqual({ spyId: spy.playerId, location });
    expect(over.scores[spy.playerId]).toBe(4);
    for (const client of all) {
      if (client.playerId !== spy.playerId) expect(over.scores[client.playerId]).toBe(0);
    }

    // The location was dealt at setup and must not have ridden along on any
    // broadcast before `revealed` published it at GAME_OVER.
    for (const client of all) {
      const running = client.broadcasts.filter(
        (view) => (view.session?.publicState as SpyfallView | undefined)?.phase !== 'GAME_OVER',
      );
      expect(running.length).toBeGreaterThan(0);
      for (const view of running) {
        expect(JSON.stringify(view), `"${location}" leaked`).not.toContain(location);
      }
    }
  });

  it('plays a full game: the caught spy guesses wrong and the table wins', async () => {
    const { all, host, roomId, spy } = await startTable4();

    await expectOk(host.socket, 'game:next');
    await voteOut(all, roomId, spy.playerId);
    await expectOk(host.socket, 'game:next');
    await expectOk(spy.socket, 'game:guess', { guess: 'Mặt Trăng' });

    const over = await sfLatest(roomId);
    expect(over.winner).toBe('CIVILIAN');
    expect(over.goldenGuess!.correct).toBe(false);
    expect(over.scores[spy.playerId]).toBe(0);
    for (const client of all) {
      if (client.playerId !== spy.playerId) expect(over.scores[client.playerId]).toBe(1);
    }
  });

  it('plays a full game: the table accuses a civilian and the spy walks', async () => {
    const { all, host, roomId, spy } = await startTable4();

    const innocent = all.find((c) => c.playerId !== spy.playerId)!;
    await expectOk(host.socket, 'game:next');
    await voteOut(all, roomId, innocent.playerId);

    const accused = await sfState(roomId);
    expect(accused.eliminations.at(-1)).toMatchObject({
      playerId: innocent.playerId,
      role: 'CIVILIAN',
    });

    // No guess is owed: the spy was never unmasked.
    await expectOk(host.socket, 'game:next');
    const over = await sfLatest(roomId);
    expect(over.phase).toBe('GAME_OVER');
    expect(over.winner).toBe('SPY');
    expect(over.goldenGuess).toBeNull();
    expect(over.scores[spy.playerId]).toBe(2);
  });

  it('refuses a guess from anyone but the unmasked spy', async () => {
    const { all, host, roomId, spy, location } = await startTable4();

    await expectOk(host.socket, 'game:next');
    await voteOut(all, roomId, spy.playerId);
    await expectOk(host.socket, 'game:next');

    const impostor = all.find((c) => c.playerId !== spy.playerId)!;
    const refused = await emit(impostor.socket, 'game:guess', { guess: location });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error).toMatch(/vừa bị loại/i);
  });
});
