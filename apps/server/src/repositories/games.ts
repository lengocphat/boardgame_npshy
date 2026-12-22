import {
  mrWhite,
  requireGame,
  type MrWhiteAction,
  type MrWhiteSecret,
  type MrWhiteSettings,
  type MrWhiteState,
  type SessionView,
} from '@party/shared';
import { db } from '../db';
import { AppError } from '../errors';
import { pickWordPair } from './words';

type Tx = Parameters<Parameters<typeof db.$transaction>[0]>[0];

const rng = () => Math.random();

/**
 * Loads every player's secret for a session.
 *
 * The engine needs all of them to evaluate win conditions, which is why this
 * exists — but its result must never be serialised to a client. Only
 * `secretFor()` leaves this module.
 */
async function loadSecrets(tx: Tx, sessionId: string): Promise<Record<string, MrWhiteSecret>> {
  const rows = await tx.gamePrivateData.findMany({
    where: { sessionId },
    select: { playerId: true, role: true, word: true },
  });

  const secrets: Record<string, MrWhiteSecret> = {};
  for (const row of rows) {
    secrets[row.playerId] = { role: row.role as MrWhiteSecret['role'], word: row.word };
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
  return { sessionId, role: row.role as MrWhiteSecret['role'], word: row.word };
}

export interface StartedGame {
  sessionId: string;
  /** Per-player secrets, for delivery to each private channel. */
  secrets: Record<string, MrWhiteSecret>;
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
  const settings = room.settings as unknown as MrWhiteSettings;

  const errors = game.validateSettings(settings, playerIds.length);
  if (errors.length > 0) throw new AppError(errors.join(' '));

  const pair = settings.customPair ?? (await pickWordPair(roomId, settings.lang, settings.categories));

  // The engine takes its word pair through settings; resolve it here so the
  // generic GameModule contract stays free of Mr. White specifics.
  const effectiveSettings: MrWhiteSettings = { ...settings, customPair: pair };
  const { state, secrets } = game.setup({
    playerIds,
    settings: effectiveSettings,
    rng,
    now: new Date(),
  });

  const typedState = state as MrWhiteState;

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
          create: Object.entries(secrets as Record<string, MrWhiteSecret>).map(
            ([playerId, secret]) => ({
              playerId,
              role: secret.role,
              word: secret.word,
            }),
          ),
        },
      },
      select: { id: true },
    });

    await tx.room.update({ where: { id: roomId }, data: { status: 'IN_GAME' } });
    await tx.roomPlayer.updateMany({ where: { roomId }, data: { isReady: false } });

    return session.id;
  });

  return { sessionId, secrets: secrets as Record<string, MrWhiteSecret> };
}

interface LiveSession {
  id: string;
  gameId: string;
  state: MrWhiteState;
  settings: MrWhiteSettings;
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
      state: row.publicState as unknown as MrWhiteState,
      settings: row.settings as unknown as MrWhiteSettings,
    });
  });
}

/** Persists a reduced state, its audit row, and any end-of-game bookkeeping. */
async function commitState(
  tx: Tx,
  session: LiveSession,
  next: MrWhiteState,
  action: MrWhiteAction,
  actorId: string | null,
  secrets: Record<string, MrWhiteSecret>,
  roomId: string,
): Promise<void> {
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
      ...(next.phase === 'GAME_OVER' ? { endedAt: new Date() } : {}),
    },
  });

  // Keep the public per-player rows in step with the snapshot.
  for (const playerId of Object.keys(secrets)) {
    await tx.gamePlayer.updateMany({
      where: { sessionId: session.id, playerId },
      data: { isAlive: next.alive.includes(playerId), score: next.scores[playerId] ?? 0 },
    });
  }

  if (next.phase === 'GAME_OVER') {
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
  state: MrWhiteState,
  secrets: Record<string, MrWhiteSecret>,
  roomId: string,
): Promise<void> {
  const civilianWord = Object.values(secrets).find((s) => s.role === 'CIVILIAN')?.word ?? null;
  const undercoverWord = Object.values(secrets).find((s) => s.role === 'UNDERCOVER')?.word ?? null;

  const winners = new Set(
    Object.keys(secrets).filter((id) => {
      const role = secrets[id].role;
      if (state.winner === 'CIVILIAN') return role === 'CIVILIAN';
      if (state.winner === 'INFILTRATOR') return role !== 'CIVILIAN';
      return state.goldenGuess?.playerId === id;
    }),
  );

  await tx.gameResult.create({
    data: {
      sessionId: session.id,
      roomId,
      payload: {
        winner: state.winner,
        words: { civilian: civilianWord, undercover: undercoverWord },
        roles: Object.fromEntries(
          Object.entries(secrets).map(([id, secret]) => [id, secret.role]),
        ),
        scores: state.scores,
        eliminations: state.eliminations,
        voteHistory: state.voteHistory,
        clues: state.clues,
        goldenGuess: state.goldenGuess,
        startedAt: state.startedAt,
        endedAt: state.endedAt,
      } as object,
    },
  });

  for (const [playerId, secret] of Object.entries(secrets)) {
    const won = winners.has(playerId);
    await tx.playerStatistics.upsert({
      where: { playerId },
      create: {
        playerId,
        gamesPlayed: 1,
        wins: won ? 1 : 0,
        losses: won ? 0 : 1,
        totalPoints: state.scores[playerId] ?? 0,
        asCivilian: secret.role === 'CIVILIAN' ? 1 : 0,
        asUndercover: secret.role === 'UNDERCOVER' ? 1 : 0,
        asMrWhite: secret.role === 'MR_WHITE' ? 1 : 0,
        mrWhiteGuessWins: state.winner === 'MR_WHITE' && won ? 1 : 0,
      },
      update: {
        gamesPlayed: { increment: 1 },
        wins: { increment: won ? 1 : 0 },
        losses: { increment: won ? 0 : 1 },
        totalPoints: { increment: state.scores[playerId] ?? 0 },
        asCivilian: { increment: secret.role === 'CIVILIAN' ? 1 : 0 },
        asUndercover: { increment: secret.role === 'UNDERCOVER' ? 1 : 0 },
        asMrWhite: { increment: secret.role === 'MR_WHITE' ? 1 : 0 },
        mrWhiteGuessWins: { increment: state.winner === 'MR_WHITE' && won ? 1 : 0 },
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
  build: (session: LiveSession, secrets: Record<string, MrWhiteSecret>) => MrWhiteAction,
): Promise<MrWhiteState> {
  return withLiveSession(roomId, async (tx, session) => {
    const secrets = await loadSecrets(tx, session.id);
    const action = build(session, secrets);
    const game = requireGame(session.gameId);

    const next = game.reduce(session.state, action, session.settings, {
      secrets,
      now: new Date(),
      rng,
    }) as MrWhiteState;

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
): Promise<{ closed: boolean; state: MrWhiteState }> {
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
    const action: MrWhiteAction = everyoneVoted
      ? {
          type: 'CLOSE_BALLOT',
          votes: Object.fromEntries(ballots.map((b) => [b.voterId, b.targetId])),
        }
      : { type: 'VOTE_PROGRESS', cast: ballots.length };

    const next = game.reduce(state, action, settings, ctx) as MrWhiteState;
    await commitState(tx, session, next, action, voterId, secrets, roomId);

    return { closed: everyoneVoted, state: next };
  });
}

/** Phases whose deadline a client may report as expired. */
const TIMED_PHASES = new Set(['DESCRIPTION', 'DISCUSSION', 'VOTING', 'GOLDEN_GUESS']);

/**
 * Advances a phase whose timer has run out.
 *
 * The client only *reports* expiry; the server re-checks the deadline against
 * its own clock, so a device with a fast clock cannot skip a phase early.
 * Votes already cast are counted rather than discarded.
 */
export async function advanceOnDeadline(roomId: string): Promise<MrWhiteState | null> {
  return withLiveSession(roomId, async (tx, session) => {
    const { state, settings } = session;
    if (!TIMED_PHASES.has(state.phase)) return null;
    if (!state.deadline || new Date(state.deadline).getTime() > Date.now()) return null;

    const secrets = await loadSecrets(tx, session.id);
    const game = requireGame(session.gameId);

    let action: MrWhiteAction = { type: 'ADVANCE' };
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

    const next = game.reduce(state, action, settings, { secrets, now: new Date(), rng }) as MrWhiteState;
    await commitState(tx, session, next, action, null, secrets, roomId);
    return next;
  });
}

/** Phases the host may move on from without waiting for a timer. */
const HOST_ADVANCEABLE = new Set(['ROLE_REVEAL', 'DISCUSSION', 'ELIMINATION', 'GOLDEN_GUESS']);

/**
 * Host-driven advance: ending discussion early, or moving past a phase that
 * has no timer at all (the elimination reveal, and role reveal if someone is
 * slow to confirm). Timed phases expiring on their own go through
 * `advanceOnDeadline` instead, which any player may trigger.
 */
export async function hostAdvance(hostId: string, roomId: string): Promise<MrWhiteState> {
  const room = await db.room.findUnique({ where: { id: roomId }, select: { hostId: true } });
  if (!room) throw new AppError('Phòng không tồn tại.', 404);
  if (room.hostId !== hostId) throw new AppError('Chỉ chủ phòng làm được việc này.', 403);

  return applyAction(hostId, roomId, (session) => {
    if (!HOST_ADVANCEABLE.has(session.state.phase)) {
      throw new AppError('Giai đoạn này phải chờ người chơi hoặc hết giờ.', 409);
    }
    return { type: 'ADVANCE' };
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
