/**
 * The 40 tiles, as public data — nothing here is secret, so the board ships to
 * the client with the engine and the UI reads prices and rents straight from it.
 *
 * Names are the classic Hasbro board as a placeholder. Swapping in a Vietnamese
 * set means editing this file only: the engine indexes tiles, never names them.
 */

export type TileKind =
  | 'GO'
  | 'PROPERTY'
  | 'RAILROAD'
  | 'UTILITY'
  | 'TAX'
  | 'CHANCE'
  | 'CHEST'
  | 'JAIL'
  | 'GO_TO_JAIL'
  | 'FREE_PARKING';

export type ColorGroup =
  | 'BROWN'
  | 'LIGHT_BLUE'
  | 'PINK'
  | 'ORANGE'
  | 'RED'
  | 'YELLOW'
  | 'GREEN'
  | 'DARK_BLUE';

export interface Tile {
  name: string;
  kind: TileKind;
  group?: ColorGroup;
  /** Purchase price, for the three buyable kinds. */
  price?: number;
  /** Rent with 0, 1, 2, 3, 4 houses, then a hotel. Properties only. */
  rent?: readonly number[];
  houseCost?: number;
  tax?: number;
}

const prop = (
  name: string,
  group: ColorGroup,
  price: number,
  rent: readonly number[],
  houseCost: number,
): Tile => ({ name, kind: 'PROPERTY', group, price, rent, houseCost });

const rail = (name: string): Tile => ({ name, kind: 'RAILROAD', price: 200 });
const util = (name: string): Tile => ({ name, kind: 'UTILITY', price: 150 });

export const BOARD: readonly Tile[] = [
  { name: 'Ô Xuất Phát', kind: 'GO' },
  prop('Mediterranean Avenue', 'BROWN', 60, [2, 10, 30, 90, 160, 250], 50),
  { name: 'Khí Vận', kind: 'CHEST' },
  prop('Baltic Avenue', 'BROWN', 60, [4, 20, 60, 180, 320, 450], 50),
  { name: 'Thuế thu nhập', kind: 'TAX', tax: 200 },
  rail('Reading Railroad'),
  prop('Oriental Avenue', 'LIGHT_BLUE', 100, [6, 30, 90, 270, 400, 550], 50),
  { name: 'Cơ Hội', kind: 'CHANCE' },
  prop('Vermont Avenue', 'LIGHT_BLUE', 100, [6, 30, 90, 270, 400, 550], 50),
  prop('Connecticut Avenue', 'LIGHT_BLUE', 120, [8, 40, 100, 300, 450, 600], 50),
  { name: 'Nhà tù', kind: 'JAIL' },
  prop('St. Charles Place', 'PINK', 140, [10, 50, 150, 450, 625, 750], 100),
  util('Electric Company'),
  prop('States Avenue', 'PINK', 140, [10, 50, 150, 450, 625, 750], 100),
  prop('Virginia Avenue', 'PINK', 160, [12, 60, 180, 500, 700, 900], 100),
  rail('Pennsylvania Railroad'),
  prop('St. James Place', 'ORANGE', 180, [14, 70, 200, 550, 750, 950], 100),
  { name: 'Khí Vận', kind: 'CHEST' },
  prop('Tennessee Avenue', 'ORANGE', 180, [14, 70, 200, 550, 750, 950], 100),
  prop('New York Avenue', 'ORANGE', 200, [16, 80, 220, 600, 800, 1000], 100),
  { name: 'Bãi đỗ xe', kind: 'FREE_PARKING' },
  prop('Kentucky Avenue', 'RED', 220, [18, 90, 250, 700, 875, 1050], 150),
  { name: 'Cơ Hội', kind: 'CHANCE' },
  prop('Indiana Avenue', 'RED', 220, [18, 90, 250, 700, 875, 1050], 150),
  prop('Illinois Avenue', 'RED', 240, [20, 100, 300, 750, 925, 1100], 150),
  rail('B&O Railroad'),
  prop('Atlantic Avenue', 'YELLOW', 260, [22, 110, 330, 800, 975, 1150], 150),
  prop('Ventnor Avenue', 'YELLOW', 260, [22, 110, 330, 800, 975, 1150], 150),
  util('Water Works'),
  prop('Marvin Gardens', 'YELLOW', 280, [24, 120, 360, 850, 1025, 1200], 150),
  { name: 'Vào tù', kind: 'GO_TO_JAIL' },
  prop('Pacific Avenue', 'GREEN', 300, [26, 130, 390, 900, 1100, 1275], 200),
  prop('North Carolina Avenue', 'GREEN', 300, [26, 130, 390, 900, 1100, 1275], 200),
  { name: 'Khí Vận', kind: 'CHEST' },
  prop('Pennsylvania Avenue', 'GREEN', 320, [28, 150, 450, 1000, 1200, 1400], 200),
  rail('Short Line'),
  { name: 'Cơ Hội', kind: 'CHANCE' },
  prop('Park Place', 'DARK_BLUE', 350, [35, 175, 500, 1100, 1300, 1500], 200),
  { name: 'Thuế xa xỉ', kind: 'TAX', tax: 100 },
  prop('Boardwalk', 'DARK_BLUE', 400, [50, 200, 600, 1400, 1700, 2000], 200),
];

export const JAIL_TILE = 10;
export const BAIL = 50;
/** Railroad rent by how many of the four the owner holds. */
export const RAILROAD_RENT = [25, 50, 100, 200];
/** Utility rent is the dice total times this, by how many the owner holds. */
export const UTILITY_MULTIPLIER = [4, 10];
export const MAX_HOUSES = 5;

/** Which tiles make up each colour group, for the monopoly and even-build checks. */
export const GROUP_TILES = BOARD.reduce<Record<string, number[]>>((acc, tile, i) => {
  if (tile.group) (acc[tile.group] ??= []).push(i);
  return acc;
}, {}) as Record<ColorGroup, readonly number[]>;
