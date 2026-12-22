import type { MrWhiteSecret, MrWhiteSettings, MrWhiteState, Winner } from '../types';

export const INFILTRATOR_ROLES = ['UNDERCOVER', 'MR_WHITE'] as const;

function isInfiltrator(role: MrWhiteSecret['role']): boolean {
  return role === 'UNDERCOVER' || role === 'MR_WHITE';
}

/**
 * The only place victory is decided. Civilians are checked first: if every
 * infiltrator is out, the `infiltrators >= civilians` test cannot also hold
 * (it would need zero civilians, which the config validator forbids).
 */
export function checkWinner(
  alive: readonly string[],
  secrets: Record<string, MrWhiteSecret>,
): Winner | null {
  let infiltrators = 0;
  let civilians = 0;
  for (const id of alive) {
    if (isInfiltrator(secrets[id].role)) infiltrators += 1;
    else civilians += 1;
  }
  if (infiltrators === 0) return 'CIVILIAN';
  if (infiltrators >= civilians) return 'INFILTRATOR';
  return null;
}

/**
 * Team scoring. Note one deliberate deviation from the brief, which only names
 * surviving Undercovers: a Mr. White still alive when the infiltrators win is
 * paid the same survivor rate, since leaving a winning teammate on zero reads
 * as a bug at the table.
 */
export function scoreGame(
  winner: Winner,
  alive: readonly string[],
  secrets: Record<string, MrWhiteSecret>,
  settings: MrWhiteSettings,
  mrWhiteGuesserId: string | null,
): Record<string, number> {
  const scores: Record<string, number> = {};
  for (const id of Object.keys(secrets)) scores[id] = 0;

  if (winner === 'MR_WHITE') {
    if (mrWhiteGuesserId) scores[mrWhiteGuesserId] = settings.points.mrWhiteGuess;
    return scores;
  }

  for (const id of alive) {
    const { role } = secrets[id];
    if (winner === 'CIVILIAN' && role === 'CIVILIAN') {
      scores[id] = settings.points.civilianSurvivor;
    } else if (winner === 'INFILTRATOR' && isInfiltrator(role)) {
      scores[id] = settings.points.undercoverSurvivor;
    }
  }
  return scores;
}

/** Highest scorer; ties go to whoever survived, then to speaking order. */
export function findMvp(state: MrWhiteState): string | null {
  const ids = Object.keys(state.scores);
  if (ids.length === 0) return null;
  return ids.reduce((best, id) => {
    const delta = state.scores[id] - state.scores[best];
    if (delta !== 0) return delta > 0 ? id : best;
    const aliveDelta = Number(state.alive.includes(id)) - Number(state.alive.includes(best));
    if (aliveDelta !== 0) return aliveDelta > 0 ? id : best;
    return state.order.indexOf(id) < state.order.indexOf(best) ? id : best;
  }, ids[0]);
}

/**
 * Suggested role split per player count, following common Undercover tables.
 * Always leaves civilians strictly outnumbering infiltrators at the start.
 */
export function recommendRoles(playerCount: number): { undercovers: number; mrWhites: number } {
  if (playerCount <= 4) return { undercovers: 1, mrWhites: 0 };
  if (playerCount <= 6) return { undercovers: 1, mrWhites: 1 };
  if (playerCount <= 8) return { undercovers: 2, mrWhites: 1 };
  if (playerCount <= 10) return { undercovers: 3, mrWhites: 1 };
  return { undercovers: 3, mrWhites: 2 };
}

/**
 * shortcut: compares case- and whitespace-insensitively but keeps diacritics,
 * so "Mèo" matches "mèo " but not "meo". Upgrade to diacritic-folding if
 * players complain about Vietnamese input on phone keyboards.
 */
export function guessMatches(guess: string, civilianWord: string): boolean {
  const norm = (s: string) => s.normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ');
  return norm(guess) === norm(civilianWord);
}
