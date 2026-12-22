import { db } from '../db';
import { AppError } from '../errors';

export interface WordPair {
  civilian: string;
  undercover: string;
}

/** How many of a room's recent games to avoid reusing a pair from. */
const AVOID_LAST = 10;

/**
 * Picks a random pair matching the host's language and category filter,
 * preferring one this room has not seen in its last few games.
 *
 * The exclusion is best-effort: if every candidate has been used recently the
 * pick falls back to the unfiltered set rather than refusing to start a game.
 */
export async function pickWordPair(
  roomId: string,
  lang: string,
  categories: string[],
): Promise<WordPair> {
  const recent = await db.gameResult.findMany({
    where: { roomId },
    orderBy: { createdAt: 'desc' },
    take: AVOID_LAST,
    select: { payload: true },
  });

  const used = new Set(
    recent
      .map((row) => (row.payload as { words?: WordPair }).words)
      .filter((pair): pair is WordPair => Boolean(pair))
      .map((pair) => `${pair.civilian}|${pair.undercover}`),
  );

  const where = {
    lang,
    ...(categories.length > 0 ? { categoryId: { in: categories } } : {}),
  };

  const total = await db.wordPair.count({ where });
  if (total === 0) {
    throw new AppError('Không có cặp từ nào cho ngôn ngữ/chủ đề đã chọn.', 409);
  }

  // Sampling by random offset keeps this to two cheap queries rather than
  // pulling the whole table into memory to shuffle it.
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const [pair] = await db.wordPair.findMany({
      where,
      skip: Math.floor(Math.random() * total),
      take: 1,
      select: { civilian: true, undercover: true },
    });
    if (!pair) continue;
    if (!used.has(`${pair.civilian}|${pair.undercover}`)) return pair;
  }

  const [fallback] = await db.wordPair.findMany({
    where,
    skip: Math.floor(Math.random() * total),
    take: 1,
    select: { civilian: true, undercover: true },
  });
  if (!fallback) throw new AppError('Không chọn được cặp từ.', 500);
  return fallback;
}
