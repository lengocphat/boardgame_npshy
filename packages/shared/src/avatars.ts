/** Emoji avatars — no asset pipeline, and they render identically everywhere. */
export const AVATARS = [
  '🦊', '🐼', '🐸', '🦁', '🐨', '🐵', '🦄', '🐙',
  '🦉', '🐺', '🦝', '🐯', '🐳', '🦖', '🐢', '🦜',
  '🍕', '🌮', '🍜', '🧋', '🍉', '🌵', '🔥', '👻',
] as const;

export function randomAvatar(): string {
  return AVATARS[Math.floor(Math.random() * AVATARS.length)];
}

export function isValidAvatar(value: unknown): value is string {
  return typeof value === 'string' && (AVATARS as readonly string[]).includes(value);
}
