import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSession, resolveServerOrigin } from './socket';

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

/**
 * Opening the Next dev server directly from another device skips the proxy, so
 * `/api/session` lands on Next and comes back as an HTML 404. The old code fed
 * that straight to `response.json()`, and the only thing the player saw was a
 * `<!DOCTYPE` parse error naming neither the cause nor the cure.
 */
describe('createSession against the wrong origin', () => {
  function reply(body: string, type: string, status = 200) {
    vi.stubGlobal('fetch', async () =>
      new Response(body, { status, headers: { 'content-type': type } }),
    );
  }

  afterEach(() => vi.unstubAllGlobals());

  it('explains an HTML response instead of failing to parse it', async () => {
    reply('<!DOCTYPE html><p>404</p>', 'text/html; charset=utf-8', 404);
    await expect(createSession('Phát', '🦖')).rejects.toThrow(/HTML chứ không phải JSON[^]*8080/);
  });

  it('still surfaces a real error from the game server', async () => {
    reply(JSON.stringify({ error: 'Tên phải có ít nhất 2 ký tự.' }), 'application/json', 400);
    await expect(createSession('a', '🦖')).rejects.toThrow('Tên phải có ít nhất 2 ký tự.');
  });

  it('accepts a good response', async () => {
    reply(JSON.stringify({ session: { playerId: 'x' } }), 'application/json');
    await expect(createSession('Phát', '🦖')).resolves.toBeUndefined();
  });
});
