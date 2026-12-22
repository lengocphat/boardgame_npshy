import type { GameMeta, GameModule } from './game';
import { mrWhite } from './games/mr-white';

// The registry is heterogeneous by design: it dispatches state loaded as JSON
// into whichever module owns it, so the type parameters are erased here and
// re-applied by each game's own typed entry point.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyGameModule = GameModule<any, any, any, any>;

const modules: Record<string, AnyGameModule> = {
  [mrWhite.meta.id]: mrWhite,
};

/** Shown in the library but not playable. No module, so they cannot be started. */
const comingSoon: GameMeta[] = [
  {
    id: 'spyfall',
    name: 'Spyfall',
    tagline: 'Find the spy before they find the location.',
    description: 'Everyone knows where you are. One of you is guessing.',
    minPlayers: 4,
    maxPlayers: 12,
    estimatedMinutes: [10, 20],
    status: 'COMING_SOON',
    gradient: 'from-amber-400 via-orange-500 to-rose-600',
    emoji: '🗺️',
  },
  {
    id: 'wavelength',
    name: 'Wavelength',
    tagline: 'Read your team’s mind.',
    description: 'Give a clue on a hidden spectrum and hope your team dials it in.',
    minPlayers: 4,
    maxPlayers: 16,
    estimatedMinutes: [15, 30],
    status: 'COMING_SOON',
    gradient: 'from-cyan-400 via-sky-500 to-blue-700',
    emoji: '🎯',
  },
  {
    id: 'werewolf',
    name: 'Werewolf',
    tagline: 'The village sleeps.',
    description: 'Night falls, someone does not wake up, and the accusations begin.',
    minPlayers: 6,
    maxPlayers: 20,
    estimatedMinutes: [20, 40],
    status: 'COMING_SOON',
    gradient: 'from-slate-500 via-slate-700 to-zinc-900',
    emoji: '🐺',
  },
];

export function getGame(id: string): AnyGameModule | null {
  return modules[id] ?? null;
}

/** Throws rather than returning null — used on write paths that must not guess. */
export function requireGame(id: string): AnyGameModule {
  const game = getGame(id);
  if (!game) throw new Error(`Unknown game: ${id}`);
  return game;
}

export function listGames(): GameMeta[] {
  return [...Object.values(modules).map((m) => m.meta), ...comingSoon];
}
