import { describe, expect, it } from 'vitest';

/**
 * `config` is parsed once at import, so NODE_ENV must be set before this module
 * pulls it in — hence the env write above a dynamic import.
 */
process.env['NODE_ENV'] = 'development';
process.env['CORS_ORIGINS'] = 'https://game.example.com';

const { isAllowedOrigin } = await import('./config');

describe('isAllowedOrigin in development', () => {
  it('accepts the configured origin', () => {
    expect(isAllowedOrigin('https://game.example.com')).toBe(true);
  });

  it('accepts any localhost port', () => {
    // Next silently falls back to :3001 when :3000 is taken; rejecting that
    // surfaces as an opaque "Failed to fetch" in the browser.
    expect(isAllowedOrigin('http://localhost:3000')).toBe(true);
    expect(isAllowedOrigin('http://localhost:3001')).toBe(true);
    expect(isAllowedOrigin('http://localhost:8080')).toBe(true);
    expect(isAllowedOrigin('http://127.0.0.1:3001')).toBe(true);
  });

  it('still rejects a remote origin', () => {
    expect(isAllowedOrigin('https://evil.example.com')).toBe(false);
    // Not a localhost subdomain trick.
    expect(isAllowedOrigin('http://localhost.evil.com')).toBe(false);
  });

  it('rejects a missing or malformed origin', () => {
    expect(isAllowedOrigin(undefined)).toBe(false);
    expect(isAllowedOrigin('')).toBe(false);
    expect(isAllowedOrigin('not a url')).toBe(false);
  });
});
