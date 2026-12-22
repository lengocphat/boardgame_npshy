import { createHmac } from 'node:crypto';
import { config } from './config';

export interface IceServer {
  urls: string[];
  username?: string;
  credential?: string;
}

/** Cloudflare accepts a TTL between these bounds; anything else is a 400. */
const CF_TTL_MIN = 60;
const CF_TTL_MAX = 172_800;

const CF_ENDPOINT = 'https://rtc.live.cloudflare.com/v1/turn/keys';

export type TurnProvider = 'cloudflare' | 'self-hosted' | 'none';

export function turnProvider(): TurnProvider {
  if (config.CLOUDFLARE_TURN_KEY_ID && config.CLOUDFLARE_TURN_API_TOKEN) return 'cloudflare';
  if (config.TURN_URLS.length > 0 && config.TURN_SECRET) return 'self-hosted';
  return 'none';
}

export function turnConfigured(): boolean {
  return turnProvider() !== 'none';
}

function stunOnly(): IceServer[] {
  return config.STUN_URLS.length > 0 ? [{ urls: config.STUN_URLS }] : [];
}

/**
 * Mints credentials from Cloudflare Realtime.
 *
 * Returns null rather than throwing: losing the relay should degrade voice to
 * "works on most networks", not break it for everyone. The failure is logged
 * because a silently absent relay is exactly the thing that would otherwise be
 * misdiagnosed as a NAT problem.
 */
async function cloudflareIceServers(): Promise<IceServer[] | null> {
  const ttl = Math.min(CF_TTL_MAX, Math.max(CF_TTL_MIN, config.TURN_TTL_SECONDS));

  try {
    const response = await fetch(
      `${CF_ENDPOINT}/${config.CLOUDFLARE_TURN_KEY_ID}/credentials/generate-ice-servers`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.CLOUDFLARE_TURN_API_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ttl }),
        signal: AbortSignal.timeout(5000),
      },
    );

    if (!response.ok) {
      console.error(`[ice] Cloudflare TURN returned ${response.status}; falling back to STUN`);
      return null;
    }

    const body = (await response.json()) as { iceServers?: IceServer | IceServer[] };
    if (!body.iceServers) return null;
    // The API has returned both a bare object and an array across versions.
    return Array.isArray(body.iceServers) ? body.iceServers : [body.iceServers];
  } catch (error) {
    console.error('[ice] Cloudflare TURN request failed; falling back to STUN', error);
    return null;
  }
}

/**
 * Credentials for a self-hosted coturn, using its REST API convention: the
 * username is an expiry timestamp and the password is its HMAC under a shared
 * secret. coturn verifies that without storing anything, so there are no
 * accounts and a captured credential dies on its own.
 */
function selfHostedIceServers(playerId: string): IceServer[] {
  const expiry = Math.floor(Date.now() / 1000) + config.TURN_TTL_SECONDS;
  // coturn requires the timestamp first; the suffix only helps when reading logs.
  const username = `${expiry}:${playerId}`;
  const credential = createHmac('sha1', config.TURN_SECRET).update(username).digest('base64');

  return [...stunOnly(), { urls: config.TURN_URLS, username, credential }];
}

/**
 * The ICE server list a browser should use for voice chat.
 *
 * Fetched by the client rather than compiled in: TURN credentials expire, and a
 * `NEXT_PUBLIC_*` value would be public forever — letting anyone relay their
 * own traffic through the quota.
 */
export async function iceServersFor(playerId: string): Promise<IceServer[]> {
  switch (turnProvider()) {
    case 'cloudflare': {
      // Cloudflare returns its own STUN alongside the relay, so its list
      // replaces the configured one entirely.
      const servers = await cloudflareIceServers();
      return servers ?? stunOnly();
    }
    case 'self-hosted':
      return selfHostedIceServers(playerId);
    default:
      return stunOnly();
  }
}
