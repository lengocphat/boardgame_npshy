import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';
import { config } from './config';

/**
 * Prisma 7 talks to Postgres through a driver adapter rather than a bundled
 * Rust engine, so the connection string is handed to `PrismaPg` here. Its
 * client is also generated as TypeScript, which is why this app runs under tsx
 * rather than a tsc build.
 *
 * This client holds full privileges on every table. Nothing enforces secrecy
 * below this line — `game_private_data` and `game_votes` are readable by any
 * code that imports this module, which is exactly why only the repository
 * functions in `repositories/` are allowed to.
 */
const adapter = new PrismaPg({ connectionString: config.DATABASE_URL });

export const db = new PrismaClient({
  adapter,
  log: config.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
});

/** Used by the health check so the tunnel can hold traffic until Postgres answers. */
export async function pingDatabase(): Promise<boolean> {
  try {
    await db.$queryRaw`select 1`;
    return true;
  } catch {
    return false;
  }
}
