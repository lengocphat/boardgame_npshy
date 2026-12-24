'use client';

import { io, type Socket } from 'socket.io-client';
import type { AckResult, ClientToServerEvents, ServerToClientEvents } from '@party/shared';

export type GameSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

let socket: GameSocket | null = null;

function isLoopback(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

/**
 * Where to reach the game server.
 *
 * Empty `NEXT_PUBLIC_SERVER_URL` means same-origin, which is correct whenever
 * something routes `/socket.io` and `/api` on the page's own hostname — a
 * tunnel, Nginx, or `npm run proxy`. Plain `npm run dev` has no such router, so
 * it points straight at the game server instead.
 *
 * A loopback value is ignored once the page itself is served from somewhere
 * else. Over a tunnel that would be an http:// request from an https:// page —
 * mixed content, which the browser blocks as "Failed to fetch" — and for any
 * other player it would point at *their* machine. Same-origin is the only thing
 * that can work there, and this saves editing .env every time hosting changes.
 */
export function resolveServerOrigin(
  configured: string | undefined,
  pageHostname: string | undefined,
): string | undefined {
  if (!configured) return undefined;
  // No page hostname means server-side rendering; take the value as given.
  if (!pageHostname) return configured;

  try {
    if (isLoopback(new URL(configured).hostname) && !isLoopback(pageHostname)) {
      return undefined;
    }
  } catch {
    // An unparseable value is worse than none: same-origin at least can work.
    return undefined;
  }
  return configured;
}

export function serverOrigin(): string | undefined {
  return resolveServerOrigin(
    process.env.NEXT_PUBLIC_SERVER_URL || undefined,
    typeof window === 'undefined' ? undefined : window.location.hostname,
  );
}

/**
 * One socket for the whole tab.
 *
 * `withCredentials` is what makes this work: the session cookie is httpOnly, so
 * the browser attaches it to the handshake and the server authenticates from
 * it. The client never sees or sends a player id.
 */
export function getSocket(): GameSocket {
  if (socket) return socket;

  const url = serverOrigin();

  socket = io(url ?? '/', {
    withCredentials: true,
    transports: ['websocket'],
    // Must NOT auto-connect: the server rejects a handshake without a session
    // cookie, and an eager attempt on page load would be refused and then sit
    // in reconnect backoff — so the first real connect after sign-in would be
    // delayed behind it. Callers connect once the cookie exists.
    autoConnect: false,
    reconnectionDelay: 500,
    reconnectionDelayMax: 4000,
  });
  return socket;
}

/**
 * Promisified emit. Rejects on a server-side refusal so callers can `catch`.
 *
 * The event name is constrained to the shared contract, but the emit itself
 * goes through an untyped socket: a generic helper cannot satisfy Socket.IO's
 * per-event overloads, and the alternative is a `never` cast at every call.
 */
export function ask<T = void>(
  event: keyof ClientToServerEvents,
  payload: unknown = {},
): Promise<T> {
  const socket = getSocket() as unknown as Socket;
  return new Promise((resolve, reject) => {
    socket.emit(event, payload, (result: AckResult<T>) => {
      if (result.ok) resolve(result.data as T);
      else reject(new Error(result.error));
    });
  });
}

/**
 * Reads a JSON body, or says what actually came back.
 *
 * Same-origin is right behind the proxy or a tunnel, but opening the Next dev
 * server directly from another device skips the proxy: `/api` then lands on
 * Next, which answers with an HTML 404, and `response.json()` fails with an
 * opaque `<!DOCTYPE` parse error that names neither the cause nor the cure.
 */
async function readJson<T>(response: Response, url: string): Promise<T> {
  if (!(response.headers.get('content-type') ?? '').includes('application/json')) {
    throw new Error(
      `${url} trả về HTML chứ không phải JSON (HTTP ${response.status}). ` +
        'Trang đang gọi thẳng Next thay vì máy chủ game — hãy mở qua cổng 8080 ' +
        '(npm run dev:online) thay vì cổng 3000.',
    );
  }
  return (await response.json()) as T;
}

/** GET against the game server with the session cookie attached. */
export async function apiGet<T>(path: string): Promise<T> {
  const url = `${serverOrigin() ?? ''}${path}`;
  const response = await fetch(url, { credentials: 'include' });
  const data = await readJson<T & { error?: string }>(response, url);
  if (!response.ok) throw new Error(data.error ?? `GET ${path} failed.`);
  return data;
}

export async function createSession(nickname: string, avatar: string): Promise<void> {
  const url = `${serverOrigin() ?? ''}/api/session`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // Required for the server to set the httpOnly session cookie cross-origin.
    credentials: 'include',
    body: JSON.stringify({ nickname, avatar }),
  });

  const data = await readJson<{ error?: string }>(response, url);
  if (!response.ok) throw new Error(data.error ?? 'Không tạo được phiên chơi.');
}
