'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  CHAT_HISTORY,
  type ChatMessage,
  type PrivateStateView,
  type RoomView,
  type SecretView,
  type SessionView,
} from '@party/shared';
import { ask, getSocket } from '@/lib/socket';

export interface RoomConnection {
  room: RoomView | null;
  /** This socket's authenticated identity, as reported by the server. */
  you: SessionView | null;
  /** This player's own role and word. Never present for anyone else. */
  secret: SecretView | null;
  /**
   * The public snapshot. Cast to the running game's own state by the screen
   * that renders it — this hook is shared by every game.
   */
  state: unknown;
  /** What only this player may see of the running game, if anything. */
  privateState: unknown;
  /** Room chat, oldest first. */
  messages: ChatMessage[];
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
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [privateState, setPrivateState] = useState<unknown>(null);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [kicked, setKicked] = useState(false);

  useEffect(() => {
    const socket = getSocket();

    const onState = (view: RoomView) => setRoom(view);
    const onSecret = (next: SecretView) => setSecret(next);
    // Capped client-side too: the server only keeps the tail, but a long
    // session would otherwise accumulate every line ever sent.
    const onChat = (message: ChatMessage) =>
      setMessages((current) => [...current, message].slice(-CHAT_HISTORY * 4));
    const onPrivate = (next: PrivateStateView) => setPrivateState(next.state);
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
          // Only after watching: the server resolves which room an action is
          // for from this socket's subscription, which `room:watch` is what
          // establishes. Asking in parallel races it and comes back refused.
          ask<ChatMessage[]>('chat:history').then(setMessages).catch(() => {});
        })
        .catch((cause: Error) => setError(cause.message));
    };

    socket.on('connect', subscribe);
    socket.on('disconnect', () => setConnected(false));
    socket.on('connect_error', (cause: Error) => setError(cause.message));
    socket.on('room:state', onState);
    socket.on('game:secret', onSecret);
    socket.on('chat:message', onChat);
    socket.on('game:private', onPrivate);
    socket.on('room:kicked', onKicked);

    // The socket does not auto-connect, so a direct load of /room/<id> (a
    // refresh, or following an invite link in a new tab) has to open it here.
    if (socket.connected) subscribe();
    else socket.connect();

    return () => {
      socket.off('connect', subscribe);
      socket.off('room:state', onState);
      socket.off('game:secret', onSecret);
      socket.off('chat:message', onChat);
      socket.off('game:private', onPrivate);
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

  const state = room?.session?.publicState ?? null;

  return {
    room,
    you,
    secret,
    state,
    messages,
    privateState,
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
