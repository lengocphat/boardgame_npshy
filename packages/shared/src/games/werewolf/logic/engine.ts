import { shuffle, type ReduceContext, type SetupInput, type SetupResult } from '../../../game';
import { SPECIAL_ROLES } from '../types';
import type {
  Death,
  NightState,
  WerewolfAction,
  WerewolfPhase,
  WerewolfRole,
  WerewolfSecret,
  WerewolfSettings,
  WerewolfState,
  WerewolfWinner,
} from '../types';

/** Night roles act in this order, every night. */
const NIGHT_ORDER: WerewolfPhase[] = ['NIGHT_GUARD', 'NIGHT_WOLF', 'NIGHT_SEER', 'NIGHT_WITCH'];

/** Long enough to read the morning's bad news, short enough not to stall. */
const ANNOUNCE_SECONDS = 10;
const HUNTER_SECONDS = 30;

function deadlineFor(phase: WerewolfPhase, settings: WerewolfSettings, now: Date): string | null {
  const seconds = NIGHT_ORDER.includes(phase)
    ? settings.nightSeconds
    : phase === 'DISCUSSION'
      ? settings.discussionSeconds
      : phase === 'VOTING'
        ? settings.votingSeconds
        : phase === 'DAY_ANNOUNCE' || phase === 'ELIMINATION'
          ? ANNOUNCE_SECONDS
          : phase === 'HUNTER_SHOT'
            ? HUNTER_SECONDS
            : 0;
  if (!seconds) return null;
  return new Date(now.getTime() + seconds * 1000).toISOString();
}

function living(state: WerewolfState, secrets: Record<string, WerewolfSecret>, role: WerewolfRole) {
  return state.alive.filter((id) => secrets[id]?.role === role);
}

/** The only place victory is decided. */
export function checkWinner(
  alive: readonly string[],
  secrets: Record<string, WerewolfSecret>,
): WerewolfWinner | null {
  const wolves = alive.filter((id) => secrets[id]?.role === 'WEREWOLF').length;
  if (wolves === 0) return 'VILLAGE';
  if (wolves >= alive.length - wolves) return 'WEREWOLF';
  return null;
}

const EMPTY_NIGHT: NightState = {
  guardedId: null,
  lastGuardedId: null,
  wolfPicks: {},
  victimId: null,
  witchSavedId: null,
  poisonedId: null,
  witchSaveUsed: false,
  witchPoisonUsed: false,
  witchActed: false,
  seerPeeks: [],
  seerActed: false,
};

export function setup(
  input: SetupInput<WerewolfSettings>,
): SetupResult<WerewolfState, WerewolfSecret> {
  const { playerIds, settings, rng, now } = input;

  const roles: WerewolfRole[] = [];
  for (const role of SPECIAL_ROLES) {
    for (let i = 0; i < settings.roles[role]; i += 1) roles.push(role);
  }
  while (roles.length < playerIds.length) roles.push('VILLAGER');

  const secrets: Record<string, WerewolfSecret> = {};
  shuffle(playerIds, rng).forEach((id, i) => {
    secrets[id] = { role: roles[i], word: null };
  });

  // Seating order doubles as the display order; it is not secret.
  const order = shuffle(playerIds, rng);

  return {
    state: {
      phase: 'ROLE_REVEAL',
      round: 1,
      deadline: null,
      order,
      alive: order.slice(),
      ballot: { revote: false, candidates: null },
      scores: {},
      winner: null,
      revealConfirmed: [],
      deaths: [],
      lastNight: [],
      voteProgress: { cast: 0, total: order.length },
      nightProgress: { cast: 0, total: 0 },
      voteHistory: [],
      pendingShooterId: null,
      resume: null,
      shooters: [],
      revealedRoles: {},
      night: EMPTY_NIGHT,
      startedAt: now.toISOString(),
      endedAt: null,
    },
    secrets,
  };
}

/** Whether a night phase has anyone left who can act in it. */
function phaseHasActor(
  phase: WerewolfPhase,
  state: WerewolfState,
  secrets: Record<string, WerewolfSecret>,
): boolean {
  switch (phase) {
    case 'NIGHT_GUARD':
      return living(state, secrets, 'GUARD').length > 0;
    case 'NIGHT_WOLF':
      return living(state, secrets, 'WEREWOLF').length > 0;
    case 'NIGHT_SEER':
      return living(state, secrets, 'SEER').length > 0;
    case 'NIGHT_WITCH':
      return (
        living(state, secrets, 'WITCH').length > 0 &&
        !(state.night.witchSaveUsed && state.night.witchPoisonUsed)
      );
    default:
      return false;
  }
}

/**
 * Moves to the next night phase that still has a living actor, or to dawn.
 *
 * Skipping empty phases matters for secrecy as much as for pace: pausing on
 * NIGHT_SEER in a game whose seer is dead would tell the table she is dead.
 */
function enterNight(
  state: WerewolfState,
  settings: WerewolfSettings,
  ctx: ReduceContext<WerewolfSecret>,
  from: number,
): WerewolfState {
  for (let i = from; i < NIGHT_ORDER.length; i += 1) {
    const phase = NIGHT_ORDER[i];
    if (phaseHasActor(phase, state, ctx.secrets)) {
      const nightProgress =
        phase === 'NIGHT_WOLF'
          ? {
              cast: Object.keys(state.night.wolfPicks).length,
              total: living(state, ctx.secrets, 'WEREWOLF').length,
            }
          : state.nightProgress;
      return { ...state, phase, nightProgress, deadline: deadlineFor(phase, settings, ctx.now) };
    }
  }
  return dawn(state, settings, ctx);
}

/** Starts a fresh night, clearing everything that only lasts until morning. */
function beginNight(
  state: WerewolfState,
  settings: WerewolfSettings,
  ctx: ReduceContext<WerewolfSecret>,
): WerewolfState {
  const night: NightState = {
    ...state.night,
    guardedId: null,
    wolfPicks: {},
    victimId: null,
    witchSavedId: null,
    poisonedId: null,
    witchActed: false,
    seerActed: false,
  };
  return enterNight(
    { ...state, night, lastNight: [], ballot: { revote: false, candidates: null } },
    settings,
    ctx,
    0,
  );
}

/** Majority of the wolves' picks; a tie is broken by the context's rng. */
function resolveVictim(
  picks: Record<string, string>,
  rng: ReduceContext<WerewolfSecret>['rng'],
): string | null {
  const targets = Object.values(picks);
  if (targets.length === 0) return null;

  const tally: Record<string, number> = {};
  for (const target of targets) tally[target] = (tally[target] ?? 0) + 1;
  const top = Math.max(...Object.values(tally));
  const tied = Object.keys(tally).filter((id) => tally[id] === top);
  return tied[Math.floor(rng() * tied.length)];
}

function finish(
  state: WerewolfState,
  winner: WerewolfWinner,
  ctx: ReduceContext<WerewolfSecret>,
): WerewolfState {
  const scores: Record<string, number> = {};
  const revealedRoles: Record<string, WerewolfRole> = {};
  for (const [id, secret] of Object.entries(ctx.secrets)) {
    const onWinningSide = (secret.role === 'WEREWOLF') === (winner === 'WEREWOLF');
    scores[id] = onWinningSide ? 1 : 0;
    // The game is over: every card goes face up, survivors included.
    revealedRoles[id] = secret.role;
  }
  return {
    ...state,
    phase: 'GAME_OVER',
    winner,
    deadline: null,
    scores,
    revealedRoles,
    endedAt: ctx.now.toISOString(),
  };
}

/**
 * The single exit from any death: a hunter still owes a shot, or the game is
 * over, or play resumes where it left off.
 *
 * `resume` says which side of the clock we came from — a hunter can die at
 * night or on the gallows, and the table must carry on accordingly.
 */
function afterDeaths(
  state: WerewolfState,
  settings: WerewolfSettings,
  ctx: ReduceContext<WerewolfSecret>,
  resume: 'DISCUSSION' | 'NIGHT',
): WerewolfState {
  const winner = checkWinner(state.alive, ctx.secrets);
  // The hunter fires even when the wolves have already won — his shot can take
  // the last wolf with him. With no wolves left there is nothing left to
  // change, so the village simply wins.
  if (winner === 'VILLAGE') return finish(state, winner, ctx);

  // A hunter felled by the witch's poison dies too fast to raise the gun.
  const shooter = state.deaths.find(
    (death) =>
      death.role === 'HUNTER' &&
      death.cause !== 'POISON' &&
      !state.shooters.includes(death.playerId),
  );
  if (shooter) {
    return {
      ...state,
      phase: 'HUNTER_SHOT',
      pendingShooterId: shooter.playerId,
      resume,
      deadline: deadlineFor('HUNTER_SHOT', settings, ctx.now),
    };
  }

  if (winner) return finish(state, winner, ctx);

  if (resume === 'DISCUSSION') {
    return {
      ...state,
      phase: 'DISCUSSION',
      pendingShooterId: null,
      resume: null,
      deadline: deadlineFor('DISCUSSION', settings, ctx.now),
    };
  }
  return beginNight(
    { ...state, round: state.round + 1, pendingShooterId: null, resume: null },
    settings,
    ctx,
  );
}

function kill(
  state: WerewolfState,
  ids: string[],
  cause: Death['cause'],
  ctx: ReduceContext<WerewolfSecret>,
): WerewolfState {
  const dying = ids.filter((id) => state.alive.includes(id));
  if (dying.length === 0) return state;
  return {
    ...state,
    alive: state.alive.filter((id) => !dying.includes(id)),
    deaths: [
      ...state.deaths,
      ...dying.map((playerId) => ({
        round: state.round,
        playerId,
        role: ctx.secrets[playerId].role,
        cause,
      })),
    ],
  };
}

/** Resolves the night's attacks and opens the morning announcement. */
function dawn(
  state: WerewolfState,
  settings: WerewolfSettings,
  ctx: ReduceContext<WerewolfSecret>,
): WerewolfState {
  const { victimId, guardedId, witchSavedId, poisonedId } = state.night;
  const bitten = victimId && guardedId !== victimId && witchSavedId !== victimId ? victimId : null;

  let next = state;
  if (bitten) next = kill(next, [bitten], 'WOLF', ctx);
  // Applied after the bite so a poisoned-and-bitten player is recorded once.
  if (poisonedId) next = kill(next, [poisonedId], 'POISON', ctx);

  const lastNight = state.alive.filter((id) => !next.alive.includes(id));

  return {
    ...next,
    phase: 'DAY_ANNOUNCE',
    lastNight,
    // Carried into the next night so the guard cannot repeat a protection.
    night: { ...next.night, lastGuardedId: guardedId },
    deadline: deadlineFor('DAY_ANNOUNCE', settings, ctx.now),
  };
}

function enterVoting(
  state: WerewolfState,
  settings: WerewolfSettings,
  ctx: ReduceContext<WerewolfSecret>,
  ballot: WerewolfState['ballot'],
): WerewolfState {
  return {
    ...state,
    phase: 'VOTING',
    ballot,
    voteProgress: { cast: 0, total: state.alive.length },
    deadline: deadlineFor('VOTING', settings, ctx.now),
  };
}

/** Index of a night phase in the running order, or -1. */
function nightIndex(phase: WerewolfPhase): number {
  return NIGHT_ORDER.indexOf(phase);
}

export function reduce(
  state: WerewolfState,
  action: WerewolfAction,
  settings: WerewolfSettings,
  ctx: ReduceContext<WerewolfSecret>,
): WerewolfState {
  const { secrets, now } = ctx;

  switch (action.type) {
    case 'CONFIRM_REVEAL': {
      if (state.phase !== 'ROLE_REVEAL') return state;
      if (state.revealConfirmed.includes(action.playerId)) return state;
      const revealConfirmed = [...state.revealConfirmed, action.playerId];
      const next = { ...state, revealConfirmed };
      return revealConfirmed.length >= state.order.length ? beginNight(next, settings, ctx) : next;
    }

    case 'NIGHT_ACT': {
      const { playerId, act, targetId } = action;
      const role = secrets[playerId]?.role;
      const targetAlive = targetId !== null && state.alive.includes(targetId);
      if (act !== 'SHOOT' && !state.alive.includes(playerId)) return state;

      switch (act) {
        case 'GUARD': {
          if (state.phase !== 'NIGHT_GUARD' || role !== 'GUARD') return state;
          if (!targetAlive || targetId === state.night.lastGuardedId) return state;
          return enterNight(
            { ...state, night: { ...state.night, guardedId: targetId } },
            settings,
            ctx,
            nightIndex('NIGHT_GUARD') + 1,
          );
        }

        case 'WOLF': {
          if (state.phase !== 'NIGHT_WOLF' || role !== 'WEREWOLF') return state;
          // Wolves know each other, so eating one is never a mistake — only a
          // way to hand the village a free kill.
          if (!targetAlive || secrets[targetId].role === 'WEREWOLF') return state;

          const wolfPicks = { ...state.night.wolfPicks, [playerId]: targetId };
          const wolves = living(state, secrets, 'WEREWOLF');
          if (Object.keys(wolfPicks).length < wolves.length) {
            return {
              ...state,
              night: { ...state.night, wolfPicks },
              nightProgress: { cast: Object.keys(wolfPicks).length, total: wolves.length },
            };
          }
          return enterNight(
            {
              ...state,
              night: { ...state.night, wolfPicks, victimId: resolveVictim(wolfPicks, ctx.rng) },
              nightProgress: { cast: wolves.length, total: wolves.length },
            },
            settings,
            ctx,
            nightIndex('NIGHT_WOLF') + 1,
          );
        }

        case 'SEER': {
          if (state.phase !== 'NIGHT_SEER' || role !== 'SEER') return state;
          if (!targetAlive || targetId === playerId || state.night.seerActed) return state;
          return enterNight(
            {
              ...state,
              night: {
                ...state.night,
                seerActed: true,
                seerPeeks: [
                  ...state.night.seerPeeks,
                  {
                    round: state.round,
                    targetId,
                    isWolf: secrets[targetId].role === 'WEREWOLF',
                  },
                ],
              },
            },
            settings,
            ctx,
            nightIndex('NIGHT_SEER') + 1,
          );
        }

        case 'WITCH_SAVE':
        case 'WITCH_POISON':
        case 'WITCH_PASS': {
          if (state.phase !== 'NIGHT_WITCH' || role !== 'WITCH') return state;
          if (state.night.witchActed) return state;

          let night = { ...state.night, witchActed: true };
          if (act === 'WITCH_SAVE') {
            if (state.night.witchSaveUsed || !state.night.victimId) return state;
            night = { ...night, witchSavedId: state.night.victimId, witchSaveUsed: true };
          } else if (act === 'WITCH_POISON') {
            if (state.night.witchPoisonUsed || !targetAlive) return state;
            night = { ...night, poisonedId: targetId, witchPoisonUsed: true };
          }
          // One potion a night, so either choice ends her turn.
          return enterNight({ ...state, night }, settings, ctx, nightIndex('NIGHT_WITCH') + 1);
        }

        case 'SHOOT': {
          if (state.phase !== 'HUNTER_SHOT' || state.pendingShooterId !== playerId) return state;
          if (!targetAlive || targetId === playerId) return state;
          const shot = kill(state, [targetId], 'HUNTER', ctx);
          return afterDeaths(
            { ...shot, shooters: [...state.shooters, playerId] },
            settings,
            ctx,
            state.resume ?? 'DISCUSSION',
          );
        }

        default:
          return state;
      }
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
        return enterVoting({ ...state, voteHistory }, settings, ctx, {
          revote: true,
          candidates: tied,
        });
      }

      const hanged = eliminatedId ? kill({ ...state, voteHistory }, [eliminatedId], 'VOTE', ctx) : { ...state, voteHistory };
      return {
        ...hanged,
        phase: 'ELIMINATION',
        deadline: deadlineFor('ELIMINATION', settings, now),
      };
    }

    case 'ADVANCE': {
      switch (state.phase) {
        case 'ROLE_REVEAL':
          return beginNight(state, settings, ctx);

        case 'NIGHT_GUARD':
        case 'NIGHT_SEER':
        case 'NIGHT_WITCH':
          // Nobody acted in time; the night simply moves on.
          return enterNight(state, settings, ctx, nightIndex(state.phase) + 1);

        case 'NIGHT_WOLF':
          return enterNight(
            {
              ...state,
              night: { ...state.night, victimId: resolveVictim(state.night.wolfPicks, ctx.rng) },
            },
            settings,
            ctx,
            nightIndex('NIGHT_WOLF') + 1,
          );

        case 'DAY_ANNOUNCE':
          return afterDeaths(state, settings, ctx, 'DISCUSSION');

        case 'DISCUSSION':
          return enterVoting(state, settings, ctx, { revote: false, candidates: null });

        case 'ELIMINATION':
          return afterDeaths(state, settings, ctx, 'NIGHT');

        case 'HUNTER_SHOT': {
          // Out of time: the shot is forfeited rather than aimed for him.
          const shooterId = state.pendingShooterId;
          if (!shooterId) return afterDeaths(state, settings, ctx, state.resume ?? 'DISCUSSION');
          return afterDeaths(
            { ...state, shooters: [...state.shooters, shooterId] },
            settings,
            ctx,
            state.resume ?? 'DISCUSSION',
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
