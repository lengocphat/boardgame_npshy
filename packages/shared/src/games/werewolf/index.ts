import type { GameModule } from '../../game';
import { MAX_PLAYERS, MIN_PLAYERS, defaultSettings, validateSettings } from './config';
import { reduce, setup } from './logic/engine';
import type {
  WerewolfAction,
  WerewolfPrivateView,
  WerewolfPublicState,
  WerewolfSecret,
  WerewolfSettings,
  WerewolfState,
} from './types';

/**
 * Strips the night off the snapshot.
 *
 * Unlike Mr. White, this game keeps secrets *while it runs*: who the wolves
 * bit, what the seer saw, whether the guard is standing in front of you. The
 * snapshot holds them so the reducer stays pure and the session stays one row —
 * and this is the gate that keeps them off the room broadcast. `deaths` does
 * carry a role, but only for players who are already dead and face up.
 */
function publicView(state: WerewolfState): WerewolfPublicState {
  const { night: _night, ...rest } = state;
  return rest;
}

/** What one player may know beyond that, delivered to their own channel. */
function privateView(
  state: WerewolfState,
  playerId: string,
  secrets: Record<string, WerewolfSecret>,
): WerewolfPrivateView | null {
  const secret = secrets[playerId];
  if (!secret) return null;
  const { night } = state;

  switch (secret.role) {
    case 'WEREWOLF':
      return {
        role: secret.role,
        allies: Object.keys(secrets).filter(
          (id) => id !== playerId && secrets[id].role === 'WEREWOLF',
        ),
        wolfPicks: night.wolfPicks,
        victimId: night.victimId,
      };
    case 'SEER':
      return { role: secret.role, peeks: night.seerPeeks };
    case 'WITCH':
      return {
        role: secret.role,
        // She is shown tonight's victim only while it is her turn to act on it.
        victimId: state.phase === 'NIGHT_WITCH' ? night.victimId : null,
        witch: { saveUsed: night.witchSaveUsed, poisonUsed: night.witchPoisonUsed },
      };
    case 'GUARD':
      return {
        role: secret.role,
        guard: { lastGuardedId: night.lastGuardedId, guardedId: night.guardedId },
      };
    default:
      return null;
  }
}

export const werewolf: GameModule<
  WerewolfSettings,
  WerewolfState,
  WerewolfAction,
  WerewolfSecret
> = {
  meta: {
    id: 'werewolf',
    name: 'Werewolf',
    tagline: 'The village sleeps.',
    description: 'Night falls, someone does not wake up, and the accusations begin.',
    minPlayers: MIN_PLAYERS,
    maxPlayers: MAX_PLAYERS,
    estimatedMinutes: [20, 40],
    status: 'AVAILABLE',
    gradient: 'from-slate-500 via-slate-700 to-zinc-900',
    emoji: '🐺',
  },
  defaultSettings,
  validateSettings,
  rosterSettingKeys: ['roles'],
  setup,
  reduce,
  isFinished: (state) => state.phase === 'GAME_OVER',
  publicView,
  privateView,
};

export type {
  WerewolfAction,
  WerewolfPrivateView,
  WerewolfPublicState,
  WerewolfRole,
  WerewolfSecret,
  WerewolfSettings,
  WerewolfState,
} from './types';
export { SPECIAL_ROLES } from './types';
export { MIN_PLAYERS as WEREWOLF_MIN_PLAYERS, MAX_PLAYERS as WEREWOLF_MAX_PLAYERS } from './config';
