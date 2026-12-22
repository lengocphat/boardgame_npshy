'use client';

import { useCallback, useEffect, useState } from 'react';
import type { MrWhiteState, RoomView, SecretView, SessionView } from '@party/shared';
import { ask, getSocket } from '@/lib/socket';

export interface RoomConnection {
  room: RoomView | null;
  /** This socket's authenticated identity, as reported by the server. */
  you: SessionView | null;
  /** This player's own role and word. Never present for anyone else. */
  secret: SecretView | null;
  state: MrWhiteState | null;
  connected: boolean;
  error: string | null;
  kicked: boolean;
  clearError: () => void;
  send: (event: Parameters<typeof ask>[0], payload?: unknown) => Promise<boolean>;
}

/**
 * Subscribes to one room and keeps its public state in sync.
 *
 * The server is the single source of truth: every mutation is an ack'd emit and
 * the resulting state arrives as a broadcast, so this hook never computes game
 * state locally. A dropped socket costs a resubscribe, not a desync.
 */
export function useRoom(roomId: string): RoomConnection {
  const [room, setRoom] = useState<RoomView | null>(null);
  const [you, setYou] = useState<SessionView | null>(null);
  const [secret, setSecret] = useState<SecretView | null>(null);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [kicked, setKicked] = useState(false);

  useEffect(() => {
    const socket = getSocket();

    const onState = (view: RoomView) => setRoom(view);
    const onSecret = (next: SecretView) => setSecret(next);
    const onKicked = () => setKicked(true);

    // Resubscribing on every connect also covers reconnects, so a dropped
    // connection recovers without the player doing anything.
    const subscribe = () => {
      setConnected(true);
      // Identity is requested, not awaited as an event, so mounting after the
      // handshake still resolves it.
      ask<SessionView>('session:whoami')
        .then(setYou)
        .catch((cause: Error) => setError(cause.message));

      ask<RoomView>('room:watch', { roomId })
        .then((view) => {
          setRoom(view);
          // A game may already be running; ask for our own secret again.
          if (view.session) void ask('game:resend-secret').catch(() => {});
        })
        .catch((cause: Error) => setError(cause.message));
    };

    socket.on('connect', subscribe);
    socket.on('disconnect', () => setConnected(false));
    socket.on('connect_error', (cause: Error) => setError(cause.message));
    socket.on('room:state', onState);
    socket.on('game:secret', onSecret);
    socket.on('room:kicked', onKicked);

    // The socket does not auto-connect, so a direct load of /room/<id> (a
    // refresh, or following an invite link in a new tab) has to open it here.
    if (socket.connected) subscribe();
    else socket.connect();

    return () => {
      socket.off('connect', subscribe);
      socket.off('room:state', onState);
      socket.off('game:secret', onSecret);
      socket.off('room:kicked', onKicked);
    };
  }, [roomId]);

  /** Resolves true when the server accepted the action. */
  const send = useCallback(async (event: Parameters<typeof ask>[0], payload: unknown = {}) => {
    try {
      await ask(event, payload);
      setError(null);
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Có lỗi xảy ra.');
      return false;
    }
  }, []);

  const state = (room?.session?.publicState as MrWhiteState | undefined) ?? null;

  return {
    room,
    you,
    secret,
    state,
    connected,
    error,
    kicked,
    clearError: useCallback(() => setError(null), []),
    send,
  };
}

/**
 * Seconds left on a phase deadline, or null when the phase is untimed or the
 * first tick has not landed yet.
 *
 * The clock is read only inside the interval callback — never during render,
 * which would both trip the React lint and make the component unprerenderable.
 * Polling at 250ms keeps the displayed second honest without a visible delay
 * when a new phase starts.
 */
export function useCountdown(deadline: string | null): number | null {
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    if (!deadline) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [deadline]);

  if (!deadline || now === null) return null;
  return Math.max(0, Math.ceil((new Date(deadline).getTime() - now) / 1000));
}
