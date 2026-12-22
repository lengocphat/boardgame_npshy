import { describe, expect, it } from 'vitest';

process.env['NODE_ENV'] = 'production';
process.env['CORS_ORIGINS'] = 'https://game.example.com';

const { isAllowedOrigin } = await import('./config');

// config has captured the value; restore it so the setting cannot leak into
// whichever test file vitest loads next.
process.env['NODE_ENV'] = 'test';

describe('isAllowedOrigin in production', () => {
  it('accepts only the configured origins', () => {
    expect(isAllowedOrigin('https://game.example.com')).toBe(true);
  });

  it('does NOT relax for localhost', () => {
    // The development convenience must not weaken a deployed server.
    expect(isAllowedOrigin('http://localhost:3000')).toBe(false);
    expect(isAllowedOrigin('http://127.0.0.1:3001')).toBe(false);
  });

  it('rejects anything else', () => {
    expect(isAllowedOrigin('https://evil.example.com')).toBe(false);
  });
});
