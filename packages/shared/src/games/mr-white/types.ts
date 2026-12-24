import type { BaseState } from '../../game';

export type Role = 'CIVILIAN' | 'UNDERCOVER' | 'MR_WHITE';

export type Phase =
  | 'ROLE_REVEAL'
  | 'DESCRIPTION'
  | 'DISCUSSION'
  | 'VOTING'
  | 'ELIMINATION'
  | 'GOLDEN_GUESS'
  | 'GAME_OVER';

export type Winner = 'CIVILIAN' | 'INFILTRATOR' | 'MR_WHITE';

export type ScoringMode = 'TEAM';

export interface MrWhiteSettings {
  undercovers: number;
  mrWhites: number;
  /** Seconds a player has to submit their clue. 0 disables the timer. */
  descriptionSeconds: number;
  discussionSeconds: number;
  votingSeconds: number;
  descriptionOrder: 'RANDOM' | 'JOIN_ORDER';
  /** On a tie: one revote among the tied players, else nobody is eliminated. */
  tieBreak: 'REVOTE' | 'NONE';
  categories: string[];
  lang: 'vi' | 'en';
  scoringMode: ScoringMode;
  points: { civilianSurvivor: number; undercoverSurvivor: number; mrWhiteGuess: number };
  allowJoinAfterStart: boolean;
  customPair?: { civilian: string; undercover: string };
}

/** Per-player secret, stored in `game_secrets`. */
export interface MrWhiteSecret {
  role: Role;
  /** null for Mr. White, who gets no word. */
  word: string | null;
}

export interface Clue {
  round: number;
  playerId: string;
  text: string;
  at: string;
}

export interface VoteResult {
  round: number;
  revote: boolean;
  /** Published only once the ballot has closed. */
  tally: Record<string, number>;
  votes: Record<string, string>;
  eliminatedId: string | null;
  tied: string[];
}

export interface Elimination {
  round: number;
  playerId: string;
  role: Role;
  /** How they went out — Mr. White who fails the guess is 'GUESS_FAILED'. */
  by: 'VOTE' | 'GUESS_FAILED';
}

export interface GoldenGuess {
  playerId: string;
  guess: string | null;
  correct: boolean | null;
}

export interface MrWhiteState extends BaseState {
  phase: Phase;
  round: number;
  /** ISO timestamp the current phase auto-advances at, or null for untimed. */
  deadline: string | null;
  order: string[];
  alive: string[];
  /** Index into `order` of the player whose clue is expected. */
  turn: number;
  revealConfirmed: string[];
  clues: Clue[];
  voteProgress: { cast: number; total: number };
  ballot: { revote: boolean; candidates: string[] | null };
  voteHistory: VoteResult[];
  eliminations: Elimination[];
  goldenGuess: GoldenGuess | null;
  winner: Winner | null;
  scores: Record<string, number>;
  startedAt: string;
  endedAt: string | null;
}

export type MrWhiteAction =
  | { type: 'CONFIRM_REVEAL'; playerId: string }
  | { type: 'SUBMIT_CLUE'; playerId: string; text: string }
  | { type: 'END_DISCUSSION' }
  | { type: 'VOTE_PROGRESS'; cast: number }
  /** Emitted by the server once the ballot closes, with the tally it counted. */
  | { type: 'CLOSE_BALLOT'; votes: Record<string, string> }
  | { type: 'GOLDEN_GUESS'; playerId: string; guess: string }
  /** Deadline passed, or a phase with no player input is done. */
  | { type: 'ADVANCE' };
