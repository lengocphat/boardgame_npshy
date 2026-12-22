import { createHmac } from 'node:crypto';
import { config } from './config';

export interface IceServer {
  urls: string[];
  username?: string;
  credential?: string;
}

/**
 * Builds the ICE server list a browser should use for voice chat.
 *
 * TURN credentials are minted per request and expire, following coturn's REST
 * API convention (`use-auth-secret` / `static-auth-secret`): the username is an
 * expiry timestamp and the password is its HMAC under a shared secret the
 * server never reveals. coturn validates it without storing anything, so there
 * are no accounts to manage and a leaked credential dies on its own.
 *
 * This is why the list is fetched rather than compiled into the bundle: a
 * `NEXT_PUBLIC_*` value is public forever, and a permanent TURN credential lets
 * anyone relay their own traffic through your server.
 */
export function iceServersFor(playerId: string): IceServer[] {
  const servers: IceServer[] = [];

  if (config.STUN_URLS.length > 0) servers.push({ urls: config.STUN_URLS });

  if (config.TURN_URLS.length > 0 && config.TURN_SECRET) {
    const expiry = Math.floor(Date.now() / 1000) + config.TURN_TTL_SECONDS;
    // coturn requires the timestamp first; the suffix is free-form and only
    // helps when reading its logs.
    const username = `${expiry}:${playerId}`;
    const credential = createHmac('sha1', config.TURN_SECRET).update(username).digest('base64');

    servers.push({ urls: config.TURN_URLS, username, credential });
  }

  return servers;
}

/** True when a relay is configured, for the health check and diagnostics. */
export function turnConfigured(): boolean {
  return config.TURN_URLS.length > 0 && Boolean(config.TURN_SECRET);
}
