import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';

/**
 * `config` is parsed once at import, so TURN has to be configured before this
 * module pulls it in. Hence the env writes above a dynamic import rather than
 * the usual top-level one.
 */
process.env['TURN_URLS'] = 'turn:turn.example.com:3478,turns:turn.example.com:5349';
process.env['TURN_SECRET'] = 'test-secret';
process.env['TURN_TTL_SECONDS'] = '600';
process.env['STUN_URLS'] = 'stun:stun.example.com:3478';

const { iceServersFor, turnConfigured } = await import('./ice');

describe('ICE server generation', () => {
  it('reports TURN as configured', () => {
    expect(turnConfigured()).toBe(true);
  });

  it('returns STUN first, then TURN with a credential', async () => {
    const servers = await iceServersFor('player-1');
    expect(servers).toHaveLength(2);
    expect(servers[0]).toEqual({ urls: ['stun:stun.example.com:3478'] });
    expect(servers[1].urls).toEqual([
      'turn:turn.example.com:3478',
      'turns:turn.example.com:5349',
    ]);
  });

  it('builds a credential coturn can verify with the shared secret', async () => {
    const [, turn] = await iceServersFor('player-1');
    const username = turn.username!;

    // coturn splits the username on the first colon, checks the timestamp is in
    // the future, then recomputes this HMAC itself.
    const [timestamp, suffix] = username.split(':');
    expect(Number(timestamp)).toBeGreaterThan(Math.floor(Date.now() / 1000));
    expect(Number(timestamp)).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + 600);
    expect(suffix).toBe('player-1');

    const recomputed = createHmac('sha1', 'test-secret').update(username).digest('base64');
    expect(turn.credential).toBe(recomputed);
  });

  it('gives each player a distinct credential', async () => {
    const [, a] = await iceServersFor('player-a');
    const [, b] = await iceServersFor('player-b');
    expect(a.username).not.toBe(b.username);
    expect(a.credential).not.toBe(b.credential);
  });

  it('never returns the shared secret itself', async () => {
    expect(JSON.stringify(await iceServersFor('player-1'))).not.toContain('test-secret');
  });
});
