import { describe, expect, it } from 'vitest';
import { resolveServerOrigin } from './socket';

/**
 * The rule that decides whether to call the game server directly or go
 * same-origin. Getting this wrong is not a cosmetic bug: pointing a tunnelled
 * page at http://localhost:4000 is a mixed-content request the browser blocks,
 * which surfaces only as "Failed to fetch".
 */
describe('resolveServerOrigin', () => {
  it('uses same-origin when nothing is configured', () => {
    expect(resolveServerOrigin(undefined, 'localhost')).toBeUndefined();
    expect(resolveServerOrigin('', 'localhost')).toBeUndefined();
  });

  it('honours a loopback server URL while the page is also on loopback', () => {
    // Plain `npm run dev`: nothing routes /api on :3000, so the direct URL is
    // the only thing that works.
    expect(resolveServerOrigin('http://localhost:4000', 'localhost')).toBe('http://localhost:4000');
    expect(resolveServerOrigin('http://127.0.0.1:4000', '127.0.0.1')).toBe('http://127.0.0.1:4000');
    expect(resolveServerOrigin('http://localhost:4000', '127.0.0.1')).toBe('http://localhost:4000');
  });

  it('ignores a loopback server URL once the page is served elsewhere', () => {
    // The tunnel case, and the "friend opens my LAN IP" case.
    expect(resolveServerOrigin('http://localhost:4000', 'abc.trycloudflare.com')).toBeUndefined();
    expect(resolveServerOrigin('http://localhost:4000', '192.168.1.6')).toBeUndefined();
    expect(resolveServerOrigin('http://127.0.0.1:4000', 'game.example.com')).toBeUndefined();
  });

  it('keeps a real remote server URL regardless of the page hostname', () => {
    expect(resolveServerOrigin('https://api.example.com', 'game.example.com')).toBe(
      'https://api.example.com',
    );
    expect(resolveServerOrigin('https://api.example.com', 'localhost')).toBe(
      'https://api.example.com',
    );
  });

  it('falls back to same-origin for an unparseable value', () => {
    expect(resolveServerOrigin('not a url', 'game.example.com')).toBeUndefined();
  });

  it('takes the configured value during server-side rendering', () => {
    // No window: there is no page hostname to compare against yet.
    expect(resolveServerOrigin('http://localhost:4000', undefined)).toBe('http://localhost:4000');
  });
});
