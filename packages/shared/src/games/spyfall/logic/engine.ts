import { shuffle, type ReduceContext, type SetupInput, type SetupResult } from '../../../game';
import { POINTS } from '../config';
import { SPYFALL_LOCATIONS } from '../locations';
import type {
  SpyfallAction,
  SpyfallPhase,
  SpyfallSecret,
  SpyfallSettings,
  SpyfallState,
  SpyfallWinner,
} from '../types';

function deadlineFor(phase: SpyfallPhase, settings: SpyfallSettings, now: Date): string | null {
  const seconds = {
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

/**
 * The location is picked here rather than by the server: unlike Mr. White's word
 * pairs it comes from a public constant, so there is no database row to resolve
 * and nothing for `resolveSettings` to prepare.
 */
export function setup(
  input: SetupInput<SpyfallSettings>,
): SetupResult<SpyfallState, SpyfallSecret> {
  const { playerIds, settings, rng, now } = input;
  const location = SPYFALL_LOCATIONS[Math.floor(rng() * SPYFALL_LOCATIONS.length)];

  const order = shuffle(playerIds, rng);
  const secrets: Record<string, SpyfallSecret> = {};
  order.forEach((id, i) => {
    secrets[id] = i === 0 ? { role: 'SPY', word: null } : { role: 'CIVILIAN', word: location };
  });

  return {
    state: {
      phase: 'ROLE_REVEAL',
      round: 1,
      deadline: null,
      order,
      alive: order.slice(),
      revealConfirmed: [],
      voteProgress: { cast: 0, total: order.length },
      ballot: { revote: false, candidates: null },
      voteHistory: [],
      eliminations: [],
      goldenGuess: null,
      revealed: null,
      winner: null,
      scores: {},
      startedAt: now.toISOString(),
      endedAt: null,
    },
    secrets,
  };
}

function enterDiscussion(
  state: SpyfallState,
  settings: SpyfallSettings,
  now: Date,
): SpyfallState {
  return { ...state, phase: 'DISCUSSION', deadline: deadlineFor('DISCUSSION', settings, now) };
}

function enterVoting(
  state: SpyfallState,
  settings: SpyfallSettings,
  now: Date,
  ballot: SpyfallState['ballot'],
): SpyfallState {
  return {
    ...state,
    phase: 'VOTING',
    ballot,
    voteProgress: { cast: 0, total: state.alive.length },
    deadline: deadlineFor('VOTING', settings, now),
  };
}

function finish(
  state: SpyfallState,
  winner: SpyfallWinner,
  ctx: ReduceContext<SpyfallSecret>,
): SpyfallState {
  const ids = Object.keys(ctx.secrets);
  const spyId = ids.find((id) => ctx.secrets[id].role === 'SPY') ?? null;
  const location = ids.map((id) => ctx.secrets[id].word).find((word) => word) ?? '';

  const scores: Record<string, number> = {};
  for (const id of ids) {
    scores[id] =
      winner === 'CIVILIAN'
        ? ctx.secrets[id].role === 'CIVILIAN'
          ? POINTS.civilian
          : 0
        : id === spyId
          ? state.goldenGuess?.correct
            ? POINTS.spyGuess
            : POINTS.spyEscape
          : 0;
  }

  return {
    ...state,
    phase: 'GAME_OVER',
    winner,
    deadline: null,
    endedAt: ctx.now.toISOString(),
    scores,
    revealed: spyId ? { spyId, location } : null,
  };
}

/** Case- and whitespace-insensitive, diacritics kept — the list is tappable. */
function sameLocation(a: string, b: string): boolean {
  const norm = (s: string) => s.normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ');
  return norm(a) === norm(b);
}

export function reduce(
  state: SpyfallState,
  action: SpyfallAction,
  settings: SpyfallSettings,
  ctx: ReduceContext<SpyfallSecret>,
): SpyfallState {
  const { now } = ctx;

  switch (action.type) {
    case 'CONFIRM_REVEAL': {
      if (state.phase !== 'ROLE_REVEAL') return state;
      if (state.revealConfirmed.includes(action.playerId)) return state;
      const revealConfirmed = [...state.revealConfirmed, action.playerId];
      const next = { ...state, revealConfirmed };
      return revealConfirmed.length >= state.order.length
        ? enterDiscussion(next, settings, now)
        : next;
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

      const needsRevote = tied.length > 1 && settings.tieBreak === 'REVOTE' && !state.ballot.revote;
      const accusedId = tied.length === 1 ? tied[0] : null;

      const voteHistory = [
        ...state.voteHistory,
        {
          round: state.round,
          revote: state.ballot.revote,
          tally,
          votes: action.votes,
          eliminatedId: needsRevote ? null : accusedId,
          tied: tied.length > 1 ? tied : [],
        },
      ];

      if (needsRevote) {
        return enterVoting({ ...state, voteHistory }, settings, now, {
          revote: true,
          candidates: tied,
        });
      }

      // A table that cannot agree has let the spy sit through the whole game.
      if (!accusedId) return { ...state, voteHistory, phase: 'ELIMINATION', deadline: null };

      return {
        ...state,
        voteHistory,
        alive: state.alive.filter((id) => id !== accusedId),
        eliminations: [
          ...state.eliminations,
          {
            round: state.round,
            playerId: accusedId,
            role: ctx.secrets[accusedId].role,
            by: 'VOTE' as const,
          },
        ],
        phase: 'ELIMINATION',
        deadline: null,
      };
    }

    case 'GOLDEN_GUESS': {
      if (state.phase !== 'GOLDEN_GUESS') return state;
      if (state.goldenGuess?.playerId !== action.playerId) return state;
      if (state.goldenGuess.correct !== null) return state;

      const location = Object.values(ctx.secrets).find((s) => s.word)?.word ?? '';
      const correct = sameLocation(action.guess, location);
      return finish(
        { ...state, goldenGuess: { playerId: action.playerId, guess: action.guess, correct } },
        correct ? 'SPY' : 'CIVILIAN',
        ctx,
      );
    }

    case 'ADVANCE': {
      switch (state.phase) {
        case 'ROLE_REVEAL':
          return enterDiscussion(state, settings, now);

        case 'DISCUSSION':
          return enterVoting(state, settings, now, { revote: false, candidates: null });

        case 'ELIMINATION': {
          const out = state.eliminations.at(-1) ?? null;
          // Caught: the spy still gets one shot at naming the location.
          if (out?.role === 'SPY' && !state.goldenGuess) {
            return {
              ...state,
              phase: 'GOLDEN_GUESS',
              goldenGuess: { playerId: out.playerId, guess: null, correct: null },
              deadline: deadlineFor('GOLDEN_GUESS', settings, now),
            };
          }
          // Nobody accused, or the wrong person: the spy got away with it.
          return finish(state, out?.role === 'SPY' ? 'CIVILIAN' : 'SPY', ctx);
        }

        case 'GOLDEN_GUESS': {
          // No guess before the deadline counts as a wrong one.
          if (!state.goldenGuess) return finish(state, 'CIVILIAN', ctx);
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
