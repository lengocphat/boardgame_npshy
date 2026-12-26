import {
  mrWhite,
  requireGame,
  type BaseState,
  type MrWhiteSettings,
  type SessionView,
} from '@party/shared';
import { db } from '../db';
import { AppError } from '../errors';
import { pickWordPair } from './words';

type Tx = Parameters<Parameters<typeof db.$transaction>[0]>[0];

const rng = () => Math.random();

/**
 * The shape `game_private_data` stores, for every game. `word` is a Mr. White
 * concept the column already carried; other games leave it null.
 */
export interface GameSecret {
  role: string;
  word: string | null;
}

/** Settings are a game's own business; the platform only passes them through. */
type AnySettings = Record<string, unknown>;

/**
 * Loads every player's secret for a session.
 *
 * The engine needs all of them to evaluate win conditions, which is why this
 * exists — but its result must never be serialised to a client. Only
 * `secretFor()` leaves this module.
 */
async function loadSecrets(tx: Tx, sessionId: string): Promise<Record<string, GameSecret>> {
  const rows = await tx.gamePrivateData.findMany({
    where: { sessionId },
    select: { playerId: true, role: true, word: true },
  });

  const secrets: Record<string, GameSecret> = {};
  for (const row of rows) {
    secrets[row.playerId] = { role: row.role, word: row.word };
  }
  return secrets;
}

/** One player's own secret, keyed by the authenticated caller's id. */
export async function secretFor(sessionId: string, playerId: string) {
  const row = await db.gamePrivateData.findUnique({
    where: { sessionId_playerId: { sessionId, playerId } },
    select: { role: true, word: true },
  });
  if (!row) return null;
  return { sessionId, role: row.role, word: row.word };
}

/**
 * Each player's own view of a running game, beyond their role: a wolf's allies,
 * a seer's readings. Empty for games that keep no running secrets.
 *
 * Built for the whole table in one pass because the caller sends one view per
 * player after every action — but each entry leaves the server on its owner's
 * private channel and nowhere else.
 */
export async function privateViews(sessionId: string): Promise<Record<string, unknown>> {
  const session = await db.gameSession.findUnique({
    where: { id: sessionId },
    select: { gameId: true, publicState: true },
  });
  if (!session) return {};

  const game = requireGame(session.gameId);
  if (!game.privateView) return {};

  const secrets = await loadSecrets(db, sessionId);
  const state = session.publicState as unknown as BaseState;

  const views: Record<string, unknown> = {};
  for (const playerId of Object.keys(secrets)) {
    const view = game.privateView(state, playerId, secrets);
    if (view) views[playerId] = view;
  }
  return views;
}

export interface StartedGame {
  sessionId: string;
  /** Per-player secrets, for delivery to each private channel. */
  secrets: Record<string, GameSecret>;
}

/**
 * Last stop before setup, for a game that needs a secret prepared from the
 * database.
 *
 * shortcut: only Mr. White needs one, so the step is a branch rather than a
 * `GameModule` hook — the engine takes its pair through `settings.customPair`.
 * Move it into the module interface the day a third game needs the same thing.
 */
async function resolveSettings(
  gameId: string,
  roomId: string,
  settings: AnySettings,
): Promise<AnySettings> {
  if (gameId !== mrWhite.meta.id) return settings;
  const mr = settings as unknown as MrWhiteSettings;
  const customPair = mr.customPair ?? (await pickWordPair(roomId, mr.lang, mr.categories));
  return { ...settings, customPair };
}

export async function startGame(hostId: string, roomId: string): Promise<StartedGame> {
  const room = await db.room.findUnique({
    where: { id: roomId },
    select: { id: true, hostId: true, gameId: true, status: true, settings: true },
  });

  if (!room) throw new AppError('Phòng không tồn tại.', 404);
  if (room.hostId !== hostId) throw new AppError('Chỉ chủ phòng bắt đầu được ván đấu.', 403);
  if (room.status === 'IN_GAME') throw new AppError('Ván đấu đang diễn ra.', 409);

  const game = requireGame(room.gameId);
  const seats = await db.roomPlayer.findMany({
    where: { roomId, leftAt: null },
    orderBy: { joinedAt: 'asc' },
    select: { playerId: true },
  });

  const playerIds = seats.map((seat) => seat.playerId);
  const settings = room.settings as AnySettings;

  const errors = game.validateSettings(settings, playerIds.length);
  if (errors.length > 0) throw new AppError(errors.join(' '));

  const effectiveSettings = await resolveSettings(game.meta.id, roomId, settings);
  const { state, secrets } = game.setup({
    playerIds,
    settings: effectiveSettings,
    rng,
    now: new Date(),
  });

  const typedState = state as BaseState;
  const typedSecrets = secrets as Record<string, GameSecret>;

  const sessionId = await db.$transaction(async (tx) => {
    const session = await tx.gameSession.create({
      data: {
        roomId,
        gameId: room.gameId,
        phase: typedState.phase,
        round: typedState.round,
        publicState: typedState as object,
        settings: effectiveSettings as object,
        players: {
          create: playerIds.map((playerId, index) => ({
            playerId,
            seatOrder: typedState.order.indexOf(playerId) >= 0 ? typedState.order.indexOf(playerId) : index,
          })),
        },
        privateData: {
          create: Object.entries(typedSecrets).map(([playerId, secret]) => ({
            playerId,
            role: secret.role,
            word: secret.word,
          })),
        },
      },
      select: { id: true },
    });

    await tx.room.update({ where: { id: roomId }, data: { status: 'IN_GAME' } });
    await tx.roomPlayer.updateMany({ where: { roomId }, data: { isReady: false } });

    return session.id;
  });

  return { sessionId, secrets: typedSecrets };
}

interface LiveSession {
  id: string;
  gameId: string;
  /** Only the fields the platform itself reads; the rest is the game's own. */
  state: BaseState;
  settings: AnySettings;
}

/**
 * Runs `fn` against the room's live session while holding a row lock on it.
 *
 * `FOR UPDATE` is the whole point: two players acting at the same instant —
 * the last clue and a timeout, say — would otherwise both read the same state
 * and write conflicting successors. Serialising per session keeps the reducer's
 * assumption that it sees one action at a time.
 */
async function withLiveSession<T>(roomId: string, fn: (tx: Tx, session: LiveSession) => Promise<T>): Promise<T> {
  return db.$transaction(async (tx) => {
    const [locked] = await tx.$queryRaw<{ id: string }[]>`
      select s.id
        from game_sessions s
       where s.room_id = ${roomId}::uuid
         and s.ended_at is null
       for update
    `;
    if (!locked) throw new AppError('Chưa có ván đấu nào đang diễn ra.', 409);

    const row = await tx.gameSession.findUniqueOrThrow({
      where: { id: locked.id },
      select: { id: true, gameId: true, publicState: true, settings: true },
    });

    return fn(tx, {
      id: row.id,
      gameId: row.gameId,
      state: row.publicState as unknown as BaseState,
      settings: row.settings as AnySettings,
    });
  });
}

/** Persists a reduced state, its audit row, and any end-of-game bookkeeping. */
async function commitState(
  tx: Tx,
  session: LiveSession,
  next: BaseState,
  action: { type: string },
  actorId: string | null,
  secrets: Record<string, GameSecret>,
  roomId: string,
): Promise<void> {
  const finished = requireGame(session.gameId).isFinished(next);

  await tx.gameAction.create({
    data: {
      sessionId: session.id,
      playerId: actorId,
      round: session.state.round,
      type: action.type,
      payload: action as object,
    },
  });

  await tx.gameSession.update({
    where: { id: session.id },
    data: {
      phase: next.phase,
      round: next.round,
      publicState: next as object,
      ...(finished ? { endedAt: new Date() } : {}),
    },
  });

  // Keep the public per-player rows in step with the snapshot. Driven by
  // `order` rather than the secrets map, because a game may deal no secrets at
  // all — Cờ Tỉ Phú hides nothing, and these rows must still be written.
  for (const playerId of next.order) {
    await tx.gamePlayer.updateMany({
      where: { sessionId: session.id, playerId },
      data: { isAlive: next.alive.includes(playerId), score: next.scores[playerId] ?? 0 },
    });
  }

  if (finished) {
    await finalise(tx, session, next, secrets, roomId);
  }
}

/**
 * Writes the result and updates cumulative statistics. Only runs once the
 * session has ended, at which point roles and words are no longer secret.
 */
async function finalise(
  tx: Tx,
  session: LiveSession,
  state: BaseState,
  secrets: Record<string, GameSecret>,
  roomId: string,
): Promise<void> {
  const game = requireGame(session.gameId);
  const winners = new Set(
    game.winners?.(state, secrets) ?? state.order.filter((id) => (state.scores[id] ?? 0) > 0),
  );

  await tx.gameResult.create({
    data: {
      sessionId: session.id,
      roomId,
      payload: {
        winner: state.winner,
        roles: Object.fromEntries(
          Object.entries(secrets).map(([id, secret]) => [id, secret.role]),
        ),
        scores: state.scores,
        // The whole final state, rather than a hand-picked list of fields no
        // second game would share. None of it is secret once the game is over.
        state: state as object,
        // Mr. White's pair, read back by `pickWordPair` to avoid repeats.
        words: (session.settings.customPair as object | undefined) ?? null,
      } as object,
    },
  });

  // The per-role counters are Mr. White's own columns. `player_statistics` has
  // no UI yet, so a second game gets the generic rows and nothing more.
  const isMrWhite = session.gameId === mrWhite.meta.id;
  for (const playerId of state.order) {
    const role = secrets[playerId]?.role;
    const won = winners.has(playerId);
    const roleCounters = {
      asCivilian: isMrWhite && role === 'CIVILIAN' ? 1 : 0,
      asUndercover: isMrWhite && role === 'UNDERCOVER' ? 1 : 0,
      asMrWhite: isMrWhite && role === 'MR_WHITE' ? 1 : 0,
      mrWhiteGuessWins: isMrWhite && state.winner === 'MR_WHITE' && won ? 1 : 0,
    };
    await tx.playerStatistics.upsert({
      where: { playerId },
      create: {
        playerId,
        gamesPlayed: 1,
        wins: won ? 1 : 0,
        losses: won ? 0 : 1,
        totalPoints: state.scores[playerId] ?? 0,
        ...roleCounters,
      },
      update: {
        gamesPlayed: { increment: 1 },
        wins: { increment: won ? 1 : 0 },
        losses: { increment: won ? 0 : 1 },
        totalPoints: { increment: state.scores[playerId] ?? 0 },
        asCivilian: { increment: roleCounters.asCivilian },
        asUndercover: { increment: roleCounters.asUndercover },
        asMrWhite: { increment: roleCounters.asMrWhite },
        mrWhiteGuessWins: { increment: roleCounters.mrWhiteGuessWins },
      },
    });
  }

  // Back to the lobby so the room can host another game.
  await tx.room.update({ where: { id: roomId }, data: { status: 'LOBBY' } });
}

/**
 * Applies one engine action.
 *
 * Mapping socket events onto `MrWhiteAction` happens in the socket layer; this
 * function is the single place state is reduced and written. A second game
 * would supply its own mapper and reuse everything below.
 */
export async function applyAction(
  actorId: string | null,
  roomId: string,
  build: (session: LiveSession, secrets: Record<string, GameSecret>) => { type: string },
): Promise<BaseState> {
  return withLiveSession(roomId, async (tx, session) => {
    const secrets = await loadSecrets(tx, session.id);
    const action = build(session, secrets);
    const game = requireGame(session.gameId);

    const next = game.reduce(session.state, action, session.settings, {
      secrets,
      now: new Date(),
      rng,
    }) as BaseState;

    await commitState(tx, session, next, action, actorId, secrets, roomId);
    return next;
  });
}

/**
 * Records a ballot and closes it once everyone still alive has voted.
 *
 * The vote itself is a plain insert: the composite primary key on
 * `game_votes` makes a double submit a conflict, so no read-then-write race is
 * possible even without the session lock.
 */
export async function castVote(
  voterId: string,
  roomId: string,
  targetId: string,
): Promise<{ closed: boolean; state: BaseState }> {
  return withLiveSession(roomId, async (tx, session) => {
    const { state, settings } = session;

    if (state.phase !== 'VOTING') throw new AppError('Chưa tới lượt bỏ phiếu.', 409);
    if (!state.alive.includes(voterId)) throw new AppError('Người bị loại không được bỏ phiếu.', 403);
    if (voterId === targetId) throw new AppError('Không thể tự bỏ phiếu cho mình.');
    if (!state.alive.includes(targetId)) throw new AppError('Người này đã bị loại.');

    const candidates = state.ballot.candidates;
    if (candidates && !candidates.includes(targetId)) {
      throw new AppError('Vòng bỏ phiếu lại chỉ chọn trong những người hoà phiếu.');
    }

    const existing = await tx.gameVote.findUnique({
      where: {
        sessionId_round_revote_voterId: {
          sessionId: session.id,
          round: state.round,
          revote: state.ballot.revote,
          voterId,
        },
      },
      select: { voterId: true },
    });
    if (existing) throw new AppError('Bạn đã bỏ phiếu rồi.', 409);

    await tx.gameVote.create({
      data: {
        sessionId: session.id,
        round: state.round,
        revote: state.ballot.revote,
        voterId,
        targetId,
      },
    });

    const ballots = await tx.gameVote.findMany({
      where: { sessionId: session.id, round: state.round, revote: state.ballot.revote },
      select: { voterId: true, targetId: true },
    });

    const secrets = await loadSecrets(tx, session.id);
    const game = requireGame(session.gameId);
    const ctx = { secrets, now: new Date(), rng };

    // Everyone alive has voted: count them. Otherwise just publish progress,
    // which deliberately carries a count and not the votes themselves.
    const everyoneVoted = ballots.length >= state.alive.length;
    const action = everyoneVoted
      ? {
          type: 'CLOSE_BALLOT',
          votes: Object.fromEntries(ballots.map((b) => [b.voterId, b.targetId])),
        }
      : { type: 'VOTE_PROGRESS', cast: ballots.length };

    const next = game.reduce(state, action, settings, ctx) as BaseState;
    await commitState(tx, session, next, action, voterId, secrets, roomId);

    return { closed: everyoneVoted, state: next };
  });
}

/**
 * Advances a phase whose timer has run out.
 *
 * The client only *reports* expiry; the server re-checks the deadline against
 * its own clock, so a device with a fast clock cannot skip a phase early.
 * Votes already cast are counted rather than discarded.
 */
export async function advanceOnDeadline(roomId: string): Promise<BaseState | null> {
  return advance(roomId, { actorId: null, requireExpiredDeadline: true });
}

/**
 * Host-driven advance: ending discussion early, or unsticking a phase that is
 * waiting on someone who will never answer.
 *
 * Voting is advanceable deliberately. A ballot otherwise closes only when every
 * living player has voted, so one disconnected player stalls the round until
 * the timer rescues it — and with the voting timer set to 0 there is no timer,
 * so it would stall forever. Forcing it counts the votes already cast.
 */
export async function hostAdvance(hostId: string, roomId: string): Promise<BaseState> {
  const room = await db.room.findUnique({ where: { id: roomId }, select: { hostId: true } });
  if (!room) throw new AppError('Phòng không tồn tại.', 404);
  if (room.hostId !== hostId) throw new AppError('Chỉ chủ phòng làm được việc này.', 403);

  const next = await advance(roomId, { actorId: hostId, requireExpiredDeadline: false });
  if (!next) throw new AppError('Giai đoạn này không thể bỏ qua.', 409);
  return next;
}

/**
 * Moves a phase on, either because its deadline passed or because the host
 * forced it. Shared so both paths close a ballot the same way: with the votes
 * actually cast, rather than discarding them.
 *
 * Which phases may be skipped is the reducer's business, not a list kept here:
 * a game returns its state unchanged for an ADVANCE it does not handle, and
 * that identity is what "nothing to advance" means.
 */
async function advance(
  roomId: string,
  opts: { actorId: string | null; requireExpiredDeadline: boolean },
): Promise<BaseState | null> {
  return withLiveSession(roomId, async (tx, session) => {
    const { state, settings } = session;
    const game = requireGame(session.gameId);
    if (game.isFinished(state)) return null;

    if (opts.requireExpiredDeadline) {
      // The client only *reports* expiry; this re-check against the server's
      // own clock is what stops a fast device skipping a phase early.
      if (!state.deadline || new Date(state.deadline).getTime() > Date.now()) return null;
    }

    const secrets = await loadSecrets(tx, session.id);

    let action: { type: string; votes?: Record<string, string> } = { type: 'ADVANCE' };
    if (state.phase === 'VOTING') {
      const ballots = await tx.gameVote.findMany({
        where: { sessionId: session.id, round: state.round, revote: state.ballot.revote },
        select: { voterId: true, targetId: true },
      });
      action = {
        type: 'CLOSE_BALLOT',
        votes: Object.fromEntries(ballots.map((b) => [b.voterId, b.targetId])),
      };
    }

    const next = game.reduce(state, action, settings, {
      secrets,
      now: new Date(),
      rng,
    }) as BaseState;
    // Nothing moved: this phase waits on a player, not on the clock or the host.
    if (next === state) return null;

    await commitState(tx, session, next, action, opts.actorId, secrets, roomId);
    return next;
  });
}

/**
 * Whether a player may still speak in the room.
 *
 * True whenever no game is running: the lobby and the results screen belong to
 * everyone. While one is running, a dead player who could still type would hand
 * the table everything they learned on the way out — in Werewolf that is the
 * whole game, and in Mr. White it is the word.
 */
export async function canSpeak(roomId: string, playerId: string): Promise<boolean> {
  const session = await db.gameSession.findFirst({
    where: { roomId, endedAt: null },
    select: { publicState: true },
  });
  if (!session) return true;
  return (session.publicState as unknown as BaseState).alive.includes(playerId);
}

/**
 * Sends the room back to its lobby after a game has finished.
 *
 * The session row is kept — statistics, the action log and `pickWordPair`'s
 * repeat check all read it. Archiving only stops it being the room's *current*
 * session, which is what makes `getRoomView` report no session and every
 * client render the lobby again.
 *
 * Refuses while a game is still running: leaving the table mid-game is
 * `room:leave`, not this.
 */
export async function returnToLobby(hostId: string, roomId: string): Promise<void> {
  const room = await db.room.findUnique({ where: { id: roomId }, select: { hostId: true } });
  if (!room) throw new AppError('Phòng không tồn tại.', 404);
  if (room.hostId !== hostId) throw new AppError('Chỉ chủ phòng làm được việc này.', 403);

  const session = await db.gameSession.findFirst({
    where: { roomId, archivedAt: null },
    orderBy: { startedAt: 'desc' },
    select: { id: true, endedAt: true },
  });
  if (!session) throw new AppError('Phòng đang ở sảnh chờ rồi.', 409);
  if (!session.endedAt) throw new AppError('Ván đấu chưa kết thúc.', 409);

  await db.gameSession.update({
    where: { id: session.id },
    data: { archivedAt: new Date() },
  });
}

export async function liveSessionId(roomId: string): Promise<string | null> {
  const session = await db.gameSession.findFirst({
    where: { roomId, endedAt: null },
    select: { id: true },
  });
  return session?.id ?? null;
}

/**
 * Most recent session, finished or not.
 *
 * Used when re-sending a player their own secret: after a reload on the results
 * screen there is no live session, and their role is public there anyway.
 */
export async function latestSessionId(roomId: string): Promise<string | null> {
  const session = await db.gameSession.findFirst({
    where: { roomId },
    orderBy: { startedAt: 'desc' },
    select: { id: true },
  });
  return session?.id ?? null;
}

export { mrWhite };
