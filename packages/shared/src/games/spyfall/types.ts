import type { BaseState } from '../../game';

export type SpyfallRole = 'CIVILIAN' | 'SPY';

/**
 * Phase names are shared with Mr. White on purpose — `GOLDEN_GUESS` is the same
 * concept in both games (the unmasked infiltrator's last chance), so the server's
 * guess handler and the client's voting screens work here unchanged.
 */
export type SpyfallPhase =
  | 'ROLE_REVEAL'
  | 'DISCUSSION'
  | 'VOTING'
  | 'ELIMINATION'
  | 'GOLDEN_GUESS'
  | 'GAME_OVER';

export type SpyfallWinner = 'CIVILIAN' | 'SPY';

export interface SpyfallSettings {
  /** Seconds of questioning before the vote opens. 0 disables the timer. */
  discussionSeconds: number;
  votingSeconds: number;
  /** On a tie: one revote among the tied players, else nobody is accused. */
  tieBreak: 'REVOTE' | 'NONE';
}

/** Per-player secret. The location is the spy's whole problem, so they get none. */
export interface SpyfallSecret {
  role: SpyfallRole;
  /** The location, or null for the spy. */
  word: string | null;
}

export interface VoteResult {
  round: number;
  revote: boolean;
  tally: Record<string, number>;
  votes: Record<string, string>;
  eliminatedId: string | null;
  tied: string[];
}

export interface Elimination {
  round: number;
  playerId: string;
  /** Public the moment it is written: the accusation ends the game either way. */
  role: SpyfallRole;
  by: 'VOTE';
}

export interface SpyfallState extends BaseState {
  phase: SpyfallPhase;
  winner: SpyfallWinner | null;
  revealConfirmed: string[];
  voteProgress: { cast: number; total: number };
  voteHistory: VoteResult[];
  eliminations: Elimination[];
  /** The spy's guess at the location, once they have been unmasked. */
  goldenGuess: { playerId: string; guess: string | null; correct: boolean | null } | null;
  /** Written only when the game ends — nothing here is secret by then. */
  revealed: { spyId: string; location: string } | null;
}

export type SpyfallAction =
  | { type: 'CONFIRM_REVEAL'; playerId: string }
  | { type: 'VOTE_PROGRESS'; cast: number }
  | { type: 'CLOSE_BALLOT'; votes: Record<string, string> }
  | { type: 'GOLDEN_GUESS'; playerId: string; guess: string }
  | { type: 'ADVANCE' };
