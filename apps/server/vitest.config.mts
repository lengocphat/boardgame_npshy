import { config as loadEnv } from 'dotenv';
import { defineConfig } from 'vitest/config';

// vitest has no --env-file, so the single root .env is loaded here.
loadEnv({ path: '../../.env' });

// Every simulated player signs up from 127.0.0.1, so the per-IP session limit
// would throttle the suite itself. Production keeps the configured value.
process.env['SESSION_RATE_LIMIT'] = '10000';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // Integration tests share one database; running files in parallel would
    // let them collide on rooms and players.
    fileParallelism: false,
    hookTimeout: 30_000,
    testTimeout: 30_000,
  },
});
