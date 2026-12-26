import type { GameModule } from '../../game';
import { MAX_PLAYERS, MIN_PLAYERS, defaultSettings, validateSettings } from './config';
import { reduce, setup } from './logic/engine';
import type {
  MonopolyAction,
  MonopolySecret,
  MonopolySettings,
  MonopolyState,
} from './types';

/**
 * The first game in the library with no secrets at all: the board, every deed
 * and every balance are public by the rules, so there is no `publicView`,
 * no `privateView` and nothing written to `game_private_data`.
 *
 * `alive` means "not yet bankrupt", which also gets the chat gate for free — a
 * player who is out may read the room but not speak.
 */
export const monopoly: GameModule<
  MonopolySettings,
  MonopolyState,
  MonopolyAction,
  MonopolySecret
> = {
  meta: {
    id: 'monopoly',
    name: 'Cờ Tỉ Phú',
    tagline: 'Mua, xây, và đợi người khác đáp xuống.',
    description:
      'Đổ xúc xắc, gom đủ một nhóm màu rồi xây khách sạn. Người cuối cùng chưa phá sản thắng.',
    minPlayers: MIN_PLAYERS,
    maxPlayers: MAX_PLAYERS,
    estimatedMinutes: [30, 60],
    status: 'AVAILABLE',
    gradient: 'from-emerald-400 via-teal-500 to-cyan-700',
    emoji: '🎲',
  },
  defaultSettings,
  validateSettings,
  setup,
  reduce,
  isFinished: (state) => state.phase === 'GAME_OVER',
  winners: (state) => (state.winner ? [state.winner] : []),
};

export { BOARD, GROUP_TILES, JAIL_TILE, BAIL, MAX_HOUSES } from './board';
export { CHANCE, CHEST } from './cards';
export { MIN_PLAYERS as MONOPOLY_MIN_PLAYERS, MAX_PLAYERS as MONOPOLY_MAX_PLAYERS } from './config';
export type { ColorGroup, Tile, TileKind } from './board';
export type {
  Holding,
  MonopolyAction,
  MonopolyEvent,
  MonopolyPhase,
  MonopolySecret,
  MonopolySettings,
  MonopolyState,
} from './types';
