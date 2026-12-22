'use client';

import { io, type Socket } from 'socket.io-client';
import type { AckResult, ClientToServerEvents, ServerToClientEvents } from '@party/shared';

export type GameSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

let socket: GameSocket | null = null;

/**
 * One socket for the whole tab.
 *
 * `withCredentials` is what makes this work: the session cookie is httpOnly, so
 * the browser attaches it to the handshake and the server authenticates from
 * it. The client never sees or sends a player id.
 */
export function getSocket(): GameSocket {
  if (socket) return socket;

  const url = process.env.NEXT_PUBLIC_SERVER_URL;
  if (!url) throw new Error('NEXT_PUBLIC_SERVER_URL is not set. See .env.example.');

  socket = io(url, {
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

export async function createSession(nickname: string, avatar: string): Promise<void> {
  const url = process.env.NEXT_PUBLIC_SERVER_URL;
  const response = await fetch(`${url}/api/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // Required for the server to set the httpOnly session cookie cross-origin.
    credentials: 'include',
    body: JSON.stringify({ nickname, avatar }),
  });

  const data = (await response.json()) as { error?: string };
  if (!response.ok) throw new Error(data.error ?? 'Không tạo được phiên chơi.');
}
