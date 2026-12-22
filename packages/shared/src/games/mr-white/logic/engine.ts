import { shuffle, type ReduceContext, type Rng, type SetupInput, type SetupResult } from '../../../game';
import type {
  MrWhiteAction,
  MrWhiteSecret,
  MrWhiteSettings,
  MrWhiteState,
  Phase,
  Role,
  Winner,
} from '../types';
import { checkWinner, guessMatches, scoreGame } from './rules';

/**
 * The word pair reaches setup through `settings.customPair`: the server resolves
 * it (host-supplied pair, or a random row from `word_pairs`) and overwrites that
 * field before calling us. Keeps the generic GameModule contract free of
 * Mr. White specifics.
 */
function requirePair(settings: MrWhiteSettings): { civilian: string; undercover: string } {
  if (!settings.customPair) throw new Error('mr-white: setup called without a resolved word pair');
  return settings.customPair;
}

function deadlineFor(phase: Phase, settings: MrWhiteSettings, now: Date): string | null {
  const seconds = {
    DESCRIPTION: settings.descriptionSeconds,
    DISCUSSION: settings.discussionSeconds,
    VOTING: settings.votingSeconds,
    GOLDEN_GUESS: 60,
    ROLE_REVEAL: 0,
    ELIMINATION: 0,
    GAME_OVER: 0,
  }[phase];
  if (!seconds) return null;
  return new Date(now.getTime() + seconds * 1000).toISOString();
}

export function setup(
  input: SetupInput<MrWhiteSettings>,
): SetupResult<MrWhiteState, MrWhiteSecret> {
  const { playerIds, settings, rng, now } = input;
  const pair = requirePair(settings);

  const civilians = playerIds.length - settings.undercovers - settings.mrWhites;
  const roles: Role[] = [
    ...Array<Role>(civilians).fill('CIVILIAN'),
    ...Array<Role>(settings.undercovers).fill('UNDERCOVER'),
    ...Array<Role>(settings.mrWhites).fill('MR_WHITE'),
  ];

  const secrets: Record<string, MrWhiteSecret> = {};
  shuffle(playerIds, rng).forEach((id, i) => {
    const role = roles[i];
    secrets[id] = {
      role,
      word: role === 'CIVILIAN' ? pair.civilian : role === 'UNDERCOVER' ? pair.undercover : null,
    };
  });

  // The first speaker is random either way; JOIN_ORDER keeps the seating
  // sequence and just rotates its starting point.
  const base = settings.descriptionOrder === 'RANDOM' ? shuffle(playerIds, rng) : playerIds.slice();
  const offset = Math.floor(rng() * base.length);
  const order = [...base.slice(offset), ...base.slice(0, offset)];

  return {
    state: {
      phase: 'ROLE_REVEAL',
      round: 1,
      deadline: null,
      order,
      alive: order.slice(),
      turn: 0,
      revealConfirmed: [],
      clues: [],
      voteProgress: { cast: 0, total: order.length },
      ballot: { revote: false, candidates: null },
      voteHistory: [],
      eliminations: [],
      goldenGuess: null,
      winner: null,
      scores: {},
      startedAt: now.toISOString(),
      endedAt: null,
    },
    secrets,
  };
}

/** Next player in speaking order who is alive and has not clued this round. */
function nextSpeaker(state: MrWhiteState, from: number): number | null {
  const clued = new Set(
    state.clues.filter((c) => c.round === state.round).map((c) => c.playerId),
  );
  for (let i = from; i < state.order.length; i += 1) {
    const id = state.order[i];
    if (state.alive.includes(id) && !clued.has(id)) return i;
  }
  return null;
}

function enterDescription(state: MrWhiteState, settings: MrWhiteSettings, now: Date): MrWhiteState {
  const turn = nextSpeaker(state, 0) ?? 0;
  return {
    ...state,
    phase: 'DESCRIPTION',
    turn,
    deadline: deadlineFor('DESCRIPTION', settings, now),
  };
}

function enterVoting(
  state: MrWhiteState,
  settings: MrWhiteSettings,
  now: Date,
  ballot: MrWhiteState['ballot'],
): MrWhiteState {
  return {
    ...state,
    phase: 'VOTING',
    ballot,
    voteProgress: { cast: 0, total: state.alive.length },
    deadline: deadlineFor('VOTING', settings, now),
  };
}

function finish(
  state: MrWhiteState,
  winner: Winner,
  settings: MrWhiteSettings,
  ctx: ReduceContext<MrWhiteSecret>,
): MrWhiteState {
  const guesser = winner === 'MR_WHITE' ? state.goldenGuess?.playerId ?? null : null;
  return {
    ...state,
    phase: 'GAME_OVER',
    winner,
    deadline: null,
    endedAt: ctx.now.toISOString(),
    scores: scoreGame(winner, state.alive, ctx.secrets, settings, guesser),
  };
}

/** After any elimination resolves: end the game, or open the next round. */
function resolve(
  state: MrWhiteState,
  settings: MrWhiteSettings,
  ctx: ReduceContext<MrWhiteSecret>,
): MrWhiteState {
  const winner = checkWinner(state.alive, ctx.secrets);
  if (winner) return finish(state, winner, settings, ctx);
  return enterDescription(
    { ...state, round: state.round + 1, ballot: { revote: false, candidates: null } },
    settings,
    ctx.now,
  );
}

export function reduce(
  state: MrWhiteState,
  action: MrWhiteAction,
  settings: MrWhiteSettings,
  ctx: ReduceContext<MrWhiteSecret>,
): MrWhiteState {
  const { now } = ctx;

  switch (action.type) {
    case 'CONFIRM_REVEAL': {
      if (state.phase !== 'ROLE_REVEAL') return state;
      if (state.revealConfirmed.includes(action.playerId)) return state;
      const revealConfirmed = [...state.revealConfirmed, action.playerId];
      const next = { ...state, revealConfirmed };
      return revealConfirmed.length >= state.order.length
        ? enterDescription(next, settings, now)
        : next;
    }

    case 'SUBMIT_CLUE': {
      if (state.phase !== 'DESCRIPTION') return state;
      // Only the player whose turn it is, and only once per round.
      if (state.order[state.turn] !== action.playerId) return state;
      const clues = [
        ...state.clues,
        { round: state.round, playerId: action.playerId, text: action.text, at: now.toISOString() },
      ];
      const turn = nextSpeaker({ ...state, clues }, state.turn + 1);
      if (turn === null) {
        return {
          ...state,
          clues,
          phase: 'DISCUSSION',
          deadline: deadlineFor('DISCUSSION', settings, now),
        };
      }
      return { ...state, clues, turn, deadline: deadlineFor('DESCRIPTION', settings, now) };
    }

    case 'END_DISCUSSION': {
      if (state.phase !== 'DISCUSSION') return state;
      return enterVoting(state, settings, now, { revote: false, candidates: null });
    }

    case 'VOTE_PROGRESS': {
      if (state.phase !== 'VOTING') return state;
      return { ...state, voteProgress: { ...state.voteProgress, cast: action.cast } };
    }

    case 'CLOSE_BALLOT': {
      if (state.phase !== 'VOTING') return state;
      const tally: Record<string, number> = {};
      for (const target of Object.values(action.votes)) {
        tally[target] = (tally[target] ?? 0) + 1;
      }
      const top = Math.max(0, ...Object.values(tally));
      const tied = Object.keys(tally).filter((id) => tally[id] === top);

      const needsRevote =
        tied.length > 1 && settings.tieBreak === 'REVOTE' && !state.ballot.revote;
      const eliminatedId = tied.length === 1 ? tied[0] : null;

      const voteHistory = [
        ...state.voteHistory,
        {
          round: state.round,
          revote: state.ballot.revote,
          tally,
          votes: action.votes,
          eliminatedId: needsRevote ? null : eliminatedId,
          tied: tied.length > 1 ? tied : [],
        },
      ];

      if (needsRevote) {
        return enterVoting({ ...state, voteHistory }, settings, now, {
          revote: true,
          candidates: tied,
        });
      }

      if (!eliminatedId) {
        // Tie stands: nobody goes out, but the table still sees the result.
        return { ...state, voteHistory, phase: 'ELIMINATION', deadline: null };
      }

      return {
        ...state,
        voteHistory,
        alive: state.alive.filter((id) => id !== eliminatedId),
        eliminations: [
          ...state.eliminations,
          { round: state.round, playerId: eliminatedId, role: ctx.secrets[eliminatedId].role, by: 'VOTE' },
        ],
        phase: 'ELIMINATION',
        deadline: null,
      };
    }

    case 'GOLDEN_GUESS': {
      if (state.phase !== 'GOLDEN_GUESS') return state;
      if (state.goldenGuess?.playerId !== action.playerId) return state;
      if (state.goldenGuess.correct !== null) return state;

      const civilianWord = Object.values(ctx.secrets).find((s) => s.role === 'CIVILIAN')?.word ?? '';
      const correct = guessMatches(action.guess, civilianWord);
      const next: MrWhiteState = {
        ...state,
        goldenGuess: { playerId: action.playerId, guess: action.guess, correct },
      };
      if (correct) return finish(next, 'MR_WHITE', settings, ctx);
      return resolve(
        {
          ...next,
          eliminations: next.eliminations.map((e) =>
            e.playerId === action.playerId && e.round === state.round
              ? { ...e, by: 'GUESS_FAILED' }
              : e,
          ),
        },
        settings,
        ctx,
      );
    }

    case 'ADVANCE': {
      switch (state.phase) {
        case 'ROLE_REVEAL':
          return enterDescription(state, settings, now);

        case 'DESCRIPTION': {
          // Timed out: record an empty clue so the turn can move on.
          const playerId = state.order[state.turn];
          return reduce(state, { type: 'SUBMIT_CLUE', playerId, text: '' }, settings, ctx);
        }

        case 'DISCUSSION':
          return enterVoting(state, settings, now, { revote: false, candidates: null });

        case 'ELIMINATION': {
          const last = state.eliminations.at(-1);
          const justOut = last?.round === state.round ? last : null;
          // Compared per player so a second Mr. White also gets a guess; the
          // previous guess text is superseded (its outcome lives in `eliminations`).
          if (justOut?.role === 'MR_WHITE' && state.goldenGuess?.playerId !== justOut.playerId) {
            return {
              ...state,
              phase: 'GOLDEN_GUESS',
              goldenGuess: { playerId: justOut.playerId, guess: null, correct: null },
              deadline: deadlineFor('GOLDEN_GUESS', settings, now),
            };
          }
          return resolve(state, settings, ctx);
        }

        case 'GOLDEN_GUESS': {
          // No guess before the deadline counts as a wrong guess.
          if (!state.goldenGuess) return resolve(state, settings, ctx);
          return reduce(
            state,
            { type: 'GOLDEN_GUESS', playerId: state.goldenGuess.playerId, guess: '' },
            settings,
            ctx,
          );
        }

        default:
          return state;
      }
    }

    default:
      return state;
  }
}

/** Used by tests and by the server when it needs a reproducible shuffle. */
export function seededRng(seed: number): Rng {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}
