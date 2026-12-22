import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Pure client logic only — no DOM needed, so no jsdom dependency.
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
