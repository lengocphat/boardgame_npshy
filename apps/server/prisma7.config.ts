import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';
import { defineConfig } from 'prisma/config';

// The monorepo keeps one .env at the root. Resolve it from this file rather
// than the cwd, so `prisma` behaves the same whether it is invoked from here
// or from the repository root via `npm run db:migrate`.
loadEnv({ path: resolve(dirname(fileURLToPath(import.meta.url)), '../../.env') });

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx --env-file=../../.env prisma/seed.ts',
  },
  datasource: {
    url: process.env['DATABASE_URL'],
  },
});
