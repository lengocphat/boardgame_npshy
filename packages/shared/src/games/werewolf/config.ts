import { SPECIAL_ROLES, type SpecialRole, type WerewolfSettings } from './types';

export const MIN_PLAYERS = 6;
export const MAX_PLAYERS = 20;

/**
 * Suggested table per headcount, following common Vietnamese "Ma Sói" setups:
 * one wolf per four players, then special roles added as the table grows.
 */
export function recommendRoles(playerCount: number): Record<SpecialRole, number> {
  return {
    WEREWOLF: Math.max(1, Math.floor(playerCount / 4)),
    SEER: 1,
    GUARD: playerCount >= 7 ? 1 : 0,
    WITCH: playerCount >= 8 ? 1 : 0,
    HUNTER: playerCount >= 9 ? 1 : 0,
  };
}

export function defaultSettings(playerCount: number): WerewolfSettings {
  return {
    roles: recommendRoles(Math.max(playerCount, MIN_PLAYERS)),
    nightSeconds: 40,
    discussionSeconds: 180,
    votingSeconds: 45,
    tieBreak: 'REVOTE',
  };
}

const ROLE_LABELS: Record<SpecialRole, string> = {
  WEREWOLF: 'Sói',
  SEER: 'Tiên tri',
  GUARD: 'Bảo vệ',
  WITCH: 'Phù thuỷ',
  HUNTER: 'Thợ săn',
};

/**
 * `playerCount` is null while the host configures a half-empty lobby: the rules
 * comparing roles against the roster only mean anything at kickoff. `game:start`
 * passes the real count.
 */
export function validateSettings(
  settings: WerewolfSettings,
  playerCount: number | null,
): string[] {
  const errors: string[] = [];

  // Validation runs on whatever a client sent, so a missing block must produce
  // an error, never a crash.
  if (!settings.roles || typeof settings.roles !== 'object') return ['Thiếu cấu hình vai.'];

  let total = 0;
  for (const role of SPECIAL_ROLES) {
    const value = settings.roles[role];
    if (!Number.isInteger(value) || value < 0) {
      errors.push(`Số ${ROLE_LABELS[role]} phải là số nguyên từ 0 trở lên.`);
    } else {
      total += value;
    }
  }
  if (errors.length > 0) return errors;

  const wolves = settings.roles.WEREWOLF;
  if (wolves < 1) errors.push('Cần ít nhất một Sói.');

  if (playerCount !== null) {
    if (playerCount < MIN_PLAYERS) errors.push(`Cần ít nhất ${MIN_PLAYERS} người để bắt đầu.`);
    if (playerCount > MAX_PLAYERS) errors.push(`Mỗi phòng tối đa ${MAX_PLAYERS} người.`);
    if (total > playerCount) errors.push('Tổng số vai nhiều hơn số người trong phòng.');
    // Equal counts would satisfy the wolves' win condition before the first
    // night is over.
    else if (wolves >= playerCount - wolves) {
      errors.push('Phe dân phải đông hơn phe Sói.');
    }
  }

  for (const [label, value] of [
    ['Thời gian ban đêm', settings.nightSeconds],
    ['Thời gian thảo luận', settings.discussionSeconds],
    ['Thời gian bỏ phiếu', settings.votingSeconds],
  ] as const) {
    if (value !== 0 && (value < 10 || value > 600)) {
      errors.push(`${label} phải là 0 (tắt) hoặc từ 10 đến 600 giây.`);
    }
  }

  return errors;
}
