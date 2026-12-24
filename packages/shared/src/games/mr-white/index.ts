import type { GameModule } from '../../game';
import { MAX_PLAYERS, MIN_PLAYERS, defaultSettings, validateSettings } from './config';
import { reduce, setup } from './logic/engine';
import type { MrWhiteAction, MrWhiteSecret, MrWhiteSettings, MrWhiteState } from './types';

export const mrWhite: GameModule<MrWhiteSettings, MrWhiteState, MrWhiteAction, MrWhiteSecret> = {
  meta: {
    id: 'mr-white',
    name: 'Mr. White',
    tagline: 'One of you is faking it.',
    description:
      'Everyone gets a secret word — except the impostors. Describe without revealing, vote out the odd one, and hope you guessed right.',
    minPlayers: MIN_PLAYERS,
    maxPlayers: MAX_PLAYERS,
    estimatedMinutes: [10, 25],
    status: 'AVAILABLE',
    gradient: 'from-fuchsia-500 via-purple-600 to-indigo-700',
    emoji: '🕵️',
  },
  defaultSettings,
  validateSettings,
  rosterSettingKeys: ['undercovers', 'mrWhites'],
  setup,
  reduce,
  isFinished: (state) => state.phase === 'GAME_OVER',
  // A whole side wins together, dead or alive — scores only pay the survivors.
  winners: (state, secrets) =>
    Object.keys(secrets).filter((id) => {
      const { role } = secrets[id];
      if (state.winner === 'CIVILIAN') return role === 'CIVILIAN';
      if (state.winner === 'INFILTRATOR') return role !== 'CIVILIAN';
      return state.goldenGuess?.playerId === id;
    }),
};

export type { MrWhiteAction, MrWhiteSecret, MrWhiteSettings, MrWhiteState };
