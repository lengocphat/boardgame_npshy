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
 * Every rule that could produce an unplayable game.
 *
 * `playerCount` is null while the host is still configuring an empty-ish lobby:
 * the rules that compare roles against the roster are only meaningful at
 * kickoff, and applying them earlier means a host with one player in the room
 * cannot change any setting at all. Pass the real count from `game:start`,
 * which is the call that decides.
 */
export function validateSettings(
  settings: MrWhiteSettings,
  playerCount: number | null,
): string[] {
  const errors: string[] = [];

  const { undercovers, mrWhites } = settings;
  if (!Number.isInteger(undercovers) || undercovers < 0) {
    errors.push('Số Undercover phải từ 0 trở lên.');
  }
  if (!Number.isInteger(mrWhites) || mrWhites < 0) {
    errors.push('Số Mr. White phải từ 0 trở lên.');
  }

  const infiltrators = undercovers + mrWhites;
  if (infiltrators < 1) errors.push('Cần ít nhất một Undercover hoặc Mr. White.');

  if (playerCount !== null) {
    if (playerCount < MIN_PLAYERS) errors.push(`Cần ít nhất ${MIN_PLAYERS} người để bắt đầu.`);
    if (playerCount > MAX_PLAYERS) errors.push(`Mỗi phòng tối đa ${MAX_PLAYERS} người.`);

    const civilians = playerCount - infiltrators;
    if (civilians < 1) errors.push('Phải có ít nhất một dân thường.');
    // Equal counts would satisfy the infiltrator win condition before the first
    // clue is even given.
    else if (civilians <= infiltrators) {
      errors.push('Dân thường phải nhiều hơn tổng số Undercover và Mr. White.');
    }

    // A lone Mr. White with no word and no Undercover has nothing to blend into.
    if (undercovers === 0 && mrWhites > 0 && civilians < 3) {
      errors.push('Mr. White mà không có Undercover thì cần ít nhất 3 dân thường.');
    }
  }

  for (const [label, value] of [
    ['Thời gian mô tả', settings.descriptionSeconds],
    ['Thời gian thảo luận', settings.discussionSeconds],
    ['Thời gian bỏ phiếu', settings.votingSeconds],
  ] as const) {
    if (value !== 0 && (value < 10 || value > 600)) {
      errors.push(`${label} phải là 0 (tắt) hoặc từ 10 đến 600 giây.`);
    }
  }

  // Validation runs on whatever a client sent, so a missing block must produce
  // an error, never a crash.
  if (!settings.points || typeof settings.points !== 'object') {
    errors.push('Thiếu cấu hình điểm.');
  } else
  for (const [label, value] of Object.entries(settings.points)) {
    if (!Number.isInteger(value) || value < 0 || value > 100) {
      errors.push(`Điểm "${label}" phải là số nguyên từ 0 đến 100.`);
    }
  }

  if (settings.customPair) {
    const { civilian, undercover } = settings.customPair;
    if (!civilian.trim() || !undercover.trim()) errors.push('Cặp từ tự chọn cần đủ hai từ.');
    else if (civilian.trim().toLowerCase() === undercover.trim().toLowerCase()) {
      errors.push('Cặp từ tự chọn phải là hai từ khác nhau.');
    }
  }

  return errors;
}
