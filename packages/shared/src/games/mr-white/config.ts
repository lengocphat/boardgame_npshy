import type { MrWhiteSettings } from './types';
import { recommendRoles } from './logic/rules';

export const MIN_PLAYERS = 3;
export const MAX_PLAYERS = 20;

export function defaultSettings(playerCount: number): MrWhiteSettings {
  const { undercovers, mrWhites } = recommendRoles(Math.max(playerCount, MIN_PLAYERS));
  return {
    undercovers,
    mrWhites,
    descriptionSeconds: 45,
    discussionSeconds: 120,
    votingSeconds: 45,
    descriptionOrder: 'RANDOM',
    tieBreak: 'REVOTE',
    categories: [],
    lang: 'vi',
    scoringMode: 'TEAM',
    points: { civilianSurvivor: 2, undercoverSurvivor: 10, mrWhiteGuess: 6 },
    allowJoinAfterStart: false,
  };
}

/**
 * Every rule that could produce an unplayable game. Run on the server before a
 * session is created — the client form uses it only to show the same messages.
 */
export function validateSettings(settings: MrWhiteSettings, playerCount: number): string[] {
  const errors: string[] = [];

  if (playerCount < MIN_PLAYERS) errors.push(`Need at least ${MIN_PLAYERS} players to start.`);
  if (playerCount > MAX_PLAYERS) errors.push(`At most ${MAX_PLAYERS} players per room.`);

  const { undercovers, mrWhites } = settings;
  if (!Number.isInteger(undercovers) || undercovers < 0) errors.push('Undercover count must be 0 or more.');
  if (!Number.isInteger(mrWhites) || mrWhites < 0) errors.push('Mr. White count must be 0 or more.');

  const infiltrators = undercovers + mrWhites;
  const civilians = playerCount - infiltrators;
  if (infiltrators < 1) errors.push('Enable at least one Undercover or Mr. White.');
  if (civilians < 1) errors.push('There must be at least one Civilian.');
  // Equal counts would satisfy the infiltrator win condition before the first
  // clue is even given.
  else if (civilians <= infiltrators) {
    errors.push('Civilians must outnumber Undercovers and Mr. Whites, or the game ends instantly.');
  }

  // A lone Mr. White with no word and no Undercover has nothing to blend into.
  if (undercovers === 0 && mrWhites > 0 && civilians < 3) {
    errors.push('Mr. White without Undercovers needs at least 3 Civilians.');
  }

  for (const [label, value] of [
    ['Description timer', settings.descriptionSeconds],
    ['Discussion timer', settings.discussionSeconds],
    ['Voting timer', settings.votingSeconds],
  ] as const) {
    if (value !== 0 && (value < 10 || value > 600)) {
      errors.push(`${label} must be 0 (off) or between 10 and 600 seconds.`);
    }
  }

  // Validation runs on whatever a client sent, so a missing block must produce
  // an error, never a crash.
  if (!settings.points || typeof settings.points !== 'object') {
    errors.push('Missing scoring values.');
  } else
  for (const [label, value] of Object.entries(settings.points)) {
    if (!Number.isInteger(value) || value < 0 || value > 100) {
      errors.push(`Score value "${label}" must be a whole number from 0 to 100.`);
    }
  }

  if (settings.customPair) {
    const { civilian, undercover } = settings.customPair;
    if (!civilian.trim() || !undercover.trim()) errors.push('Custom word pair needs both words.');
    else if (civilian.trim().toLowerCase() === undercover.trim().toLowerCase()) {
      errors.push('Custom word pair must use two different words.');
    }
  }

  return errors;
}
