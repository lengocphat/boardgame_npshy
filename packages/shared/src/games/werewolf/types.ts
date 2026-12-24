import type { BaseState } from '../../game';

export type WerewolfRole = 'VILLAGER' | 'WEREWOLF' | 'SEER' | 'HUNTER' | 'WITCH' | 'GUARD';

/** Roles the host configures a count for. Villagers are whoever is left over. */
export const SPECIAL_ROLES = ['WEREWOLF', 'SEER', 'GUARD', 'WITCH', 'HUNTER'] as const;

export type SpecialRole = (typeof SPECIAL_ROLES)[number];

export type WerewolfPhase =
  | 'ROLE_REVEAL'
  | 'NIGHT_GUARD'
  | 'NIGHT_WOLF'
  | 'NIGHT_SEER'
  | 'NIGHT_WITCH'
  | 'DAY_ANNOUNCE'
  | 'DISCUSSION'
  | 'VOTING'
  | 'ELIMINATION'
  | 'HUNTER_SHOT'
  | 'GAME_OVER';

export type WerewolfWinner = 'VILLAGE' | 'WEREWOLF';

export interface WerewolfSettings {
  roles: Record<SpecialRole, number>;
  /** Seconds each night role has to act. 0 disables the timer. */
  nightSeconds: number;
  discussionSeconds: number;
  votingSeconds: number;
  /** On a tie: one revote among the tied players, else nobody is hanged. */
  tieBreak: 'REVOTE' | 'NONE';
}

/** Per-player secret, stored in `game_private_data`. No word in this game. */
export interface WerewolfSecret {
  role: WerewolfRole;
  word: null;
}

export interface Death {
  round: number;
  playerId: string;
  /** Public once they are dead, which is the moment it is written. */
  role: WerewolfRole;
  cause: 'WOLF' | 'POISON' | 'VOTE' | 'HUNTER';
}

export interface VoteResult {
  round: number;
  revote: boolean;
  tally: Record<string, number>;
  votes: Record<string, string>;
  eliminatedId: string | null;
  tied: string[];
}

export interface SeerPeek {
  round: number;
  targetId: string;
  isWolf: boolean;
}

/**
 * Everything the village must not see while the game is running.
 *
 * `publicView` strips this field off the snapshot before it is broadcast, and
 * `privateView` hands each role back only its own slice. It lives in state
 * rather than a side table so the reducer stays pure and the session is still
 * one row.
 */
export interface NightState {
  guardedId: string | null;
  /** The guard may not protect the same player two nights running. */
  lastGuardedId: string | null;
  /** One entry per wolf who has chosen; the kill is the majority of these. */
  wolfPicks: Record<string, string>;
  /** Majority of `wolfPicks`, resolved once every living wolf has chosen. */
  victimId: string | null;
  witchSavedId: string | null;
  poisonedId: string | null;
  witchSaveUsed: boolean;
  witchPoisonUsed: boolean;
  /** Set once the witch has acted tonight, so she cannot act twice. */
  witchActed: boolean;
  seerPeeks: SeerPeek[];
  seerActed: boolean;
}

export interface WerewolfState extends BaseState {
  phase: WerewolfPhase;
  winner: WerewolfWinner | null;
  revealConfirmed: string[];
  deaths: Death[];
  /** Who died last night, for the morning announcement. */
  lastNight: string[];
  voteProgress: { cast: number; total: number };
  /** How many wolves have chosen tonight. A count, never the choices. */
  nightProgress: { cast: number; total: number };
  voteHistory: VoteResult[];
  /** Hunter who is dead and still owes the table a shot. */
  pendingShooterId: string | null;
  /** Where to go once the shot resolves — the hunter can die by night or day. */
  resume: 'DISCUSSION' | 'NIGHT' | null;
  shooters: string[];
  /** Every role, written only when the game ends — nothing is secret then. */
  revealedRoles: Record<string, WerewolfRole>;
  night: NightState;
}

/** What the room actually receives: the snapshot minus the night's secrets. */
export type WerewolfPublicState = Omit<WerewolfState, 'night'>;

export type WitchAct = 'WITCH_SAVE' | 'WITCH_POISON' | 'WITCH_PASS';
export type NightAct = 'GUARD' | 'WOLF' | 'SEER' | 'SHOOT' | WitchAct;

export type WerewolfAction =
  | { type: 'CONFIRM_REVEAL'; playerId: string }
  | { type: 'NIGHT_ACT'; playerId: string; act: NightAct; targetId: string | null }
  | { type: 'VOTE_PROGRESS'; cast: number }
  | { type: 'CLOSE_BALLOT'; votes: Record<string, string> }
  | { type: 'ADVANCE' };

/** What a player is told beyond the public state, on their own channel. */
export interface WerewolfPrivateView {
  role: WerewolfRole;
  /** Fellow wolves, for a wolf. */
  allies?: string[];
  /** Who each wolf has picked tonight — wolves only. */
  wolfPicks?: Record<string, string>;
  /** The wolves' victim: shown to the wolves, and to the witch so she can save. */
  victimId?: string | null;
  peeks?: SeerPeek[];
  witch?: { saveUsed: boolean; poisonUsed: boolean };
  guard?: { lastGuardedId: string | null; guardedId: string | null };
}
