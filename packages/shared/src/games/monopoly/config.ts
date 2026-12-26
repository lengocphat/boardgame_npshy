import type { MonopolySettings } from './types';

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 6;

export function defaultSettings(): MonopolySettings {
  return { startingCash: 1500, salary: 200, maxRounds: 20, turnSeconds: 90 };
}

/**
 * `playerCount` is null while the host configures a half-empty lobby; only
 * `game:start` passes the real count. There are no roles to deal here, so the
 * roster only has to be the right size.
 */
export function validateSettings(
  settings: MonopolySettings,
  playerCount: number | null,
): string[] {
  const errors: string[] = [];

  if (playerCount !== null) {
    if (playerCount < MIN_PLAYERS) errors.push(`Cần ít nhất ${MIN_PLAYERS} người để bắt đầu.`);
    if (playerCount > MAX_PLAYERS) errors.push(`Mỗi ván tối đa ${MAX_PLAYERS} người.`);
  }

  if (settings.startingCash < 500 || settings.startingCash > 5000) {
    errors.push('Tiền khởi điểm phải từ $500 đến $5000.');
  }
  if (settings.salary < 0 || settings.salary > 1000) {
    errors.push('Tiền lương qua Ô Xuất Phát phải từ $0 đến $1000.');
  }
  if (settings.maxRounds < 0 || settings.maxRounds > 200) {
    errors.push('Giới hạn vòng phải là 0 (chơi đến khi còn một người) hoặc từ 1 đến 200.');
  }
  if (settings.turnSeconds !== 0 && (settings.turnSeconds < 15 || settings.turnSeconds > 300)) {
    errors.push('Thời gian mỗi lượt phải là 0 (tắt) hoặc từ 15 đến 300 giây.');
  }

  return errors;
}
