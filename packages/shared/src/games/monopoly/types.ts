import type { BaseState } from '../../game';

/**
 * Every roll lands in RESOLVE, even a failed attempt to leave jail, so the
 * client always gets one beat to play the dice animation before the turn moves
 * on. Buying, building and ending the turn all happen from there.
 */
export type MonopolyPhase = 'ROLL' | 'RESOLVE' | 'GAME_OVER';

export interface MonopolySettings {
  startingCash: number;
  /** Paid for passing GO. */
  salary: number;
  /** 0 plays until one player is left; otherwise the richest after N rounds wins. */
  maxRounds: number;
  /** Seconds per phase before the turn auto-advances. 0 disables the timer. */
  turnSeconds: number;
}

/** Nothing in this game is hidden, so no player is dealt anything at setup. */
export type MonopolySecret = never;

export interface Holding {
  ownerId: string;
  /** 0-4 houses, 5 meaning a hotel. Always 0 on railroads and utilities. */
  houses: number;
}

/**
 * Structured rather than prose: the reducer knows player ids, not nicknames, so
 * the sentence is the client's to assemble with `nameOf`.
 */
export type MonopolyEvent =
  | { kind: 'ROLL'; playerId: string; dice: [number, number] }
  | { kind: 'SALARY'; playerId: string; amount: number }
  | { kind: 'BUY'; playerId: string; tile: number; price: number }
  | { kind: 'RENT'; fromId: string; toId: string; tile: number; amount: number }
  | { kind: 'TAX'; playerId: string; amount: number }
  | { kind: 'CARD'; playerId: string; deck: 'CHANCE' | 'CHEST'; text: string }
  | { kind: 'JAIL'; playerId: string }
  | { kind: 'BAIL'; playerId: string }
  | { kind: 'BUILD'; playerId: string; tile: number; houses: number }
  | { kind: 'BANKRUPT'; playerId: string; toId: string | null };

export interface MonopolyState extends BaseState {
  phase: MonopolyPhase;
  /** Index into `order`. Bankrupt seats are skipped, not removed. */
  turnIndex: number;
  /** Consecutive doubles in the current turn; three sends the roller to jail. */
  doublesStreak: number;
  cash: Record<string, number>;
  position: Record<string, number>;
  /** Turns served so far, or null when not in jail. */
  jail: Record<string, number | null>;
  /** Tile index to its holding. Absent means the bank still owns it. */
  owned: Record<number, Holding>;
  /** `seq` increments per roll so the client re-animates two identical rolls. */
  lastRoll: { playerId: string; dice: [number, number]; seq: number } | null;
  /** The unowned tile the current player may buy, open until they end the turn. */
  offer: { tile: number; price: number } | null;
  /** Recent events for the activity feed, oldest first. Capped. */
  log: MonopolyEvent[];
  /** The winning player's id, once the game ends. */
  winner: string | null;
}

export type MonopolyAction =
  | { type: 'ROLL'; playerId: string }
  | { type: 'PAY_BAIL'; playerId: string }
  | { type: 'BUY'; playerId: string }
  | { type: 'BUILD'; playerId: string; tile: number; sell?: boolean }
  | { type: 'ADVANCE' };
