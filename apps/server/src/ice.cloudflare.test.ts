import { afterEach, describe, expect, it, vi } from 'vitest';

/** config is parsed at import, so the provider must be chosen before it loads. */
process.env['CLOUDFLARE_TURN_KEY_ID'] = 'test-key-id';
process.env['CLOUDFLARE_TURN_API_TOKEN'] = 'test-api-token';
process.env['STUN_URLS'] = 'stun:fallback.example.com:3478';
process.env['TURN_TTL_SECONDS'] = '3600';

const { iceServersFor, turnProvider } = await import('./ice');

const CF_RESPONSE = {
  iceServers: [
    { urls: ['stun:stun.cloudflare.com:3478'] },
    {
      urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'turns:turn.cloudflare.com:443?transport=tcp'],
      username: 'cf-user',
      credential: 'cf-pass',
    },
  ],
};

afterEach(() => vi.unstubAllGlobals());

describe('Cloudflare TURN', () => {
  it('takes priority over a self-hosted relay', () => {
    expect(turnProvider()).toBe('cloudflare');
  });

  it('calls the documented endpoint with the API token and a valid ttl', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => CF_RESPONSE });
    vi.stubGlobal('fetch', fetchMock);

    const servers = await iceServersFor('player-1');

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'https://rtc.live.cloudflare.com/v1/turn/keys/test-key-id/credentials/generate-ice-servers',
    );
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['Authorization']).toBe('Bearer test-api-token');

    const body = JSON.parse(init.body as string) as { ttl: number };
    // Cloudflare rejects anything outside 60..172800.
    expect(body.ttl).toBeGreaterThanOrEqual(60);
    expect(body.ttl).toBeLessThanOrEqual(172_800);

    expect(servers).toEqual(CF_RESPONSE.iceServers);
  });

  it('never sends the API token to the client', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => CF_RESPONSE }));
    const servers = await iceServersFor('player-1');
    expect(JSON.stringify(servers)).not.toContain('test-api-token');
  });

  it('falls back to STUN when Cloudflare rejects the request', async () => {
    // Losing the relay must degrade voice, not disable it.
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 401 }));
    const servers = await iceServersFor('player-1');
    expect(servers).toEqual([{ urls: ['stun:fallback.example.com:3478'] }]);
  });

  it('falls back to STUN when the request throws', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));
    const servers = await iceServersFor('player-1');
    expect(servers).toEqual([{ urls: ['stun:fallback.example.com:3478'] }]);
  });

  it('accepts a bare object as well as an array', async () => {
    const single = { iceServers: { urls: ['turn:x'], username: 'u', credential: 'c' } };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => single }));
    expect(await iceServersFor('player-1')).toEqual([single.iceServers]);
  });
});
