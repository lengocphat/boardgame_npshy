import type { SpyfallSettings } from './types';

export const MIN_PLAYERS = 4;
export const MAX_PLAYERS = 12;

/** Points, fixed rather than configurable: the board game's own table. */
export const POINTS = { civilian: 1, spyEscape: 2, spyGuess: 4 };

export function defaultSettings(): SpyfallSettings {
  return { discussionSeconds: 480, votingSeconds: 60, tieBreak: 'REVOTE' };
}

/**
 * `playerCount` is null while the host configures a half-empty lobby; only
 * `game:start` passes the real count. There are no role counts to check here —
 * Spyfall always deals exactly one spy.
 */
export function validateSettings(
  settings: SpyfallSettings,
  playerCount: number | null,
): string[] {
  const errors: string[] = [];

  if (playerCount !== null) {
    if (playerCount < MIN_PLAYERS) errors.push(`Cần ít nhất ${MIN_PLAYERS} người để bắt đầu.`);
    if (playerCount > MAX_PLAYERS) errors.push(`Mỗi phòng tối đa ${MAX_PLAYERS} người.`);
  }

  for (const [label, value] of [
    ['Thời gian hỏi đáp', settings.discussionSeconds],
    ['Thời gian bỏ phiếu', settings.votingSeconds],
  ] as const) {
    if (value !== 0 && (value < 10 || value > 600)) {
      errors.push(`${label} phải là 0 (tắt) hoặc từ 10 đến 600 giây.`);
    }
  }

  if (settings.tieBreak !== 'REVOTE' && settings.tieBreak !== 'NONE') {
    errors.push('Cách xử hoà phiếu không hợp lệ.');
  }

  return errors;
}
