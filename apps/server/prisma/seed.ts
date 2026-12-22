import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';
import { CATEGORIES, PAIRS } from './word-pairs';

/**
 * Loads word categories and pairs. The data itself lives in `word-pairs.ts`;
 * this file only writes it.
 *
 * Idempotent: re-running updates category names and inserts only pairs that are
 * missing, so it is safe against a database that already has games in it.
 */

const connectionString = process.env['DATABASE_URL'];
if (!connectionString) throw new Error('DATABASE_URL is not set (see .env.example)');

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

async function main(): Promise<void> {
  for (const category of CATEGORIES) {
    await db.wordCategory.upsert({
      where: { id: category.id },
      update: { nameEn: category.nameEn, nameVi: category.nameVi },
      create: { id: category.id, nameEn: category.nameEn, nameVi: category.nameVi },
    });
  }

  // A pair repeated in the source would be silently dropped by skipDuplicates,
  // quietly shrinking a category. Fail loudly instead.
  const seen = new Set<string>();
  const duplicates: string[] = [];
  for (const [, lang, civilian, undercover] of PAIRS) {
    const key = `${lang}|${civilian}|${undercover}`;
    if (seen.has(key)) duplicates.push(key);
    seen.add(key);
  }
  if (duplicates.length > 0) {
    throw new Error(`Duplicate word pairs in word-pairs.ts:\n  ${duplicates.join('\n  ')}`);
  }

  const { count } = await db.wordPair.createMany({
    data: PAIRS.map(([categoryId, lang, civilian, undercover]) => ({
      categoryId,
      lang,
      civilian,
      undercover,
    })),
    // Relies on the @@unique([lang, civilian, undercover]) index.
    skipDuplicates: true,
  });

  const perCategory = await db.wordPair.groupBy({
    by: ['categoryId', 'lang'],
    _count: { _all: true },
    orderBy: { categoryId: 'asc' },
  });

  console.log(`[seed] ${CATEGORIES.length} categories, ${count} new pairs, ${seen.size} in source.`);
  for (const row of perCategory.filter((r) => r.lang === 'vi')) {
    console.log(`[seed]   ${row.categoryId.padEnd(10)} vi ${row._count._all}`);
  }
}

main()
  .catch((error: unknown) => {
    console.error('[seed] failed', error);
    process.exitCode = 1;
  })
  .finally(() => void db.$disconnect());
