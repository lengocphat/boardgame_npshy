/**
 * The contract every game in the library implements. The core platform (rooms,
 * lobby, realtime, dispatch) knows only this file — it never imports a specific
 * game. Adding a game means writing a module and registering it in `registry.ts`.
 */

export type GameStatus = 'AVAILABLE' | 'COMING_SOON';

export interface GameMeta {
  id: string;
  name: string;
  tagline: string;
  description: string;
  minPlayers: number;
  maxPlayers: number;
  estimatedMinutes: [number, number];
  status: GameStatus;
  /** Tailwind gradient classes used for the card art. */
  gradient: string;
  emoji: string;
}

/** Deterministic randomness source, so setup can be unit-tested. */
export type Rng = () => number;

/**
 * The slice of a game's state the platform itself reads: persistence, the
 * session row, the vote repository and the deadline sweep. Everything else in a
 * state object belongs to its own game and the core never looks at it.
 */
export interface BaseState {
  phase: string;
  round: number;
  /** ISO timestamp the phase auto-advances at, or null when untimed. */
  deadline: string | null;
  order: string[];
  alive: string[];
  ballot: { revote: boolean; candidates: string[] | null };
  scores: Record<string, number>;
  winner: string | null;
  startedAt: string;
  endedAt: string | null;
}

export interface SetupInput<TSettings> {
  playerIds: string[];
  settings: TSettings;
  rng: Rng;
  now: Date;
}

export interface SetupResult<TState, TSecret> {
  state: TState;
  /** Written to `game_secrets`; never leaves the server except to its owner. */
  secrets: Record<string, TSecret>;
}

export interface ReduceContext<TSecret> {
  secrets: Record<string, TSecret>;
  now: Date;
  rng: Rng;
}

export interface GameModule<TSettings, TState, TAction, TSecret> {
  meta: GameMeta;
  defaultSettings(playerCount: number): TSettings;
  /**
   * Returns human-readable errors; an empty array means the config is valid.
   * `playerCount` is null when validating a config that is not being started
   * yet, which skips the rules that compare roles against the roster.
   */
  validateSettings(settings: TSettings, playerCount: number | null): string[];
  setup(input: SetupInput<TSettings>): SetupResult<TState, TSecret>;
  /** Must be pure: all randomness and clock reads come from the context. */
  reduce(
    state: TState,
    action: TAction,
    settings: TSettings,
    ctx: ReduceContext<TSecret>,
  ): TState;
  /** Phase the client should poll for when a deadline passes, if any. */
  isFinished(state: TState): boolean;
  /**
   * Settings the platform re-derives when the roster changes, unless the host
   * has pinned them. Role counts, in practice.
   */
  rosterSettingKeys?: readonly string[];
  /**
   * Strips state that must not be broadcast, for games whose *running* state
   * holds secrets — who the wolves bit tonight, what the seer saw. Omit it and
   * the snapshot is broadcast verbatim, which is right for a game whose only
   * secrets were dealt at setup.
   */
  publicView?(state: TState): unknown;
  /**
   * What one player is allowed to know beyond the public view, delivered to
   * their own channel. Return null when they are owed nothing.
   */
  privateView?(
    state: TState,
    playerId: string,
    secrets: Record<string, TSecret>,
  ): unknown | null;
  /**
   * Who the finished game counts as having won, for cumulative statistics.
   * Defaults to everyone who scored, which is wrong for any game that pays only
   * the survivors of a winning side.
   */
  winners?(state: TState, secrets: Record<string, TSecret>): string[];
}

/** Fisher-Yates, seeded by the supplied rng. */
export function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
