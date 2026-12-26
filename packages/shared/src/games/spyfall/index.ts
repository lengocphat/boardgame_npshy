import type { GameModule } from '../../game';
import { MAX_PLAYERS, MIN_PLAYERS, defaultSettings, validateSettings } from './config';
import { reduce, setup } from './logic/engine';
import type { SpyfallAction, SpyfallSecret, SpyfallSettings, SpyfallState } from './types';

/**
 * Spyfall needs no `publicView`/`privateView`: everything hidden here was dealt
 * at setup and lives in `game_private_data`, exactly as in Mr. White. The
 * running state carries no secret — `revealed` is written only at GAME_OVER.
 */
export const spyfall: GameModule<SpyfallSettings, SpyfallState, SpyfallAction, SpyfallSecret> = {
  meta: {
    id: 'spyfall',
    name: 'Spyfall',
    tagline: 'Find the spy before they find the location.',
    description:
      'Everyone knows where you are — except one of you. Ask around without naming the place, then vote.',
    minPlayers: MIN_PLAYERS,
    maxPlayers: MAX_PLAYERS,
    estimatedMinutes: [10, 20],
    status: 'AVAILABLE',
    gradient: 'from-amber-400 via-orange-500 to-rose-600',
    emoji: '🗺️',
  },
  defaultSettings,
  validateSettings,
  setup,
  reduce,
  isFinished: (state) => state.phase === 'GAME_OVER',
};

export { SPYFALL_LOCATIONS } from './locations';
export { MIN_PLAYERS as SPYFALL_MIN_PLAYERS, MAX_PLAYERS as SPYFALL_MAX_PLAYERS } from './config';
export type { SpyfallAction, SpyfallSecret, SpyfallSettings, SpyfallState } from './types';
