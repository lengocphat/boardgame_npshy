'use client';

import { useCallback, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { AnimatePresence, motion } from 'motion/react';
import type {
  MonopolyState,
  MrWhiteState,
  SpyfallState,
  WerewolfPrivateView,
  WerewolfPublicState,
} from '@party/shared';
import { useRoom } from '@/hooks/use-room';
import { useVoice } from '@/hooks/use-voice';
import { VoiceBar } from './voice-bar';
import { ChatPanel } from './chat-panel';
import { Lobby } from './lobby';
import { RoleReveal } from './game/role-reveal';
import { Play, nameOf } from './game/play';
import { Results } from './game/results';
import { WerewolfPlay, WerewolfResults } from './werewolf/play';
import { SpyfallPlay } from './spyfall/play';
import { MonopolyPlay } from './monopoly/play';
import { MonopolyResults } from './monopoly/results';

/**
 * Routes the room to the right screen for its current phase.
 *
 * Which screen shows is driven entirely by server state — the client never
 * advances a phase on its own, it only renders what the last broadcast said.
 */
export function RoomView({ roomId }: { roomId: string }) {
  const router = useRouter();
  const { room, you, secret, state, privateState, messages, connected, error, kicked, send } =
    useRoom(roomId);
  const youId = you?.playerId ?? '';
  const voice = useVoice(you?.playerId ?? null);

  useEffect(() => {
    if (kicked) router.push('/');
  }, [kicked, router]);

  // Leaving the room must also drop the microphone, not merely navigate away.
  useEffect(() => {
    if (kicked) voice.stop();
  }, [kicked, voice]);

  /**
   * Acts, then navigates away on a successful leave.
   *
   * Leaving cannot wait for the room broadcast: the server removes the socket
   * from the room channel before publishing, so the person who left is the one
   * client that never receives the update. Acting on the ack is what makes the
   * button work at all.
   */
  const act = useCallback(
    async (event: Parameters<typeof send>[0], payload?: unknown) => {
      const ok = await send(event, payload);
      if (ok && event === 'room:leave') {
        voice.stop();
        router.push('/');
      }
      return ok;
    },
    [send, voice, router],
  );

  // Leaving is the only client-driven navigation; the server has already
  // vacated the seat by the time the room stops listing us.
  //
  // Guarded on `you` because identity arrives on its own event: without this,
  // a room that loads before `session:you` is compared against an empty id,
  // finds no match, and bounces the player straight back home.
  useEffect(() => {
    if (!room || !you) return;
    if (!room.players.some((p) => p.playerId === you.playerId)) router.push('/');
  }, [room, you, router]);

  if (error && !room) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-4 px-5 text-center">
        <p className="text-lg text-white/80">{error}</p>
        <Link href="/" className="glass rounded-xl px-5 py-3 font-semibold hover:bg-white/10">
          Về trang chủ
        </Link>
      </main>
    );
  }

  if (!room || !you) {
    return (
      <main className="flex flex-1 items-center justify-center">
        <div className="border-t-neon-purple size-10 animate-spin rounded-full border-2 border-white/15" />
      </main>
    );
  }

  // The snapshot is whatever the running game produced; only its phase is
  // common ground, and the screen map below is per game.
  const phase = (state as { phase?: string } | null)?.phase;
  const started = Boolean(state);
  const isWerewolf = room.gameId === 'werewolf';
  const isSpyfall = room.gameId === 'spyfall';
  const isMonopoly = room.gameId === 'monopoly';

  // Mirrors the server rule: the lobby and the results screen are open to
  // everyone, and while a game runs only the living may speak. The server is
  // what enforces it — this only keeps the composer from inviting a refusal.
  const canChat =
    !started ||
    phase === 'GAME_OVER' ||
    ((state as { alive?: string[] }).alive?.includes(youId) ?? true);

  return (
    <main className="w-full flex-1">
      <VoiceBar
        voice={voice}
        peerCount={room.players.length}
        nameOf={(id) => nameOf(room, id)}
      />

      {!connected && (
        <p className="bg-amber-500/20 py-2 text-center text-sm text-amber-100">
          Mất kết nối — đang thử lại…
        </p>
      )}

      {error && (
        <p role="alert" className="mx-5 mt-4 rounded-xl bg-red-500/15 px-4 py-3 text-sm text-red-200">
          {error}
        </p>
      )}

      <AnimatePresence mode="wait">
        <motion.div
          // Cờ Tỉ Phú flips phase on every single action, so keying the
          // transition on it would re-mount the whole board twice a turn.
          key={isMonopoly && phase && phase !== 'GAME_OVER' ? 'MONOPOLY' : (phase ?? 'LOBBY')}
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -12 }}
          transition={{ duration: 0.22 }}
        >
          {!started && <Lobby room={room} youId={youId} onSend={act} />}

          {started && phase === 'ROLE_REVEAL' && (
            <RoleReveal
              secret={secret}
              state={state as MrWhiteState}
              youId={youId}
              onConfirm={() => act('game:reveal-confirm')}
            />
          )}

          {started && phase === 'GAME_OVER' &&
            (isMonopoly ? (
              <MonopolyResults
                room={room}
                state={state as MonopolyState}
                youId={youId}
                onPlayAgain={() => act('room:to-lobby')}
                onLeave={() => act('room:leave')}
              />
            ) : isWerewolf ? (
              <WerewolfResults
                room={room}
                state={state as WerewolfPublicState}
                youId={youId}
                onPlayAgain={() => act('room:to-lobby')}
                onLeave={() => act('room:leave')}
              />
            ) : (
              <Results
                room={room}
                state={state as MrWhiteState}
                secret={secret}
                youId={youId}
                // The spy never held the location, so it reaches them only here.
                reveal={
                  isSpyfall && (state as SpyfallState).revealed
                    ? { label: 'Địa điểm', value: (state as SpyfallState).revealed!.location }
                    : null
                }
                onPlayAgain={() => act('room:to-lobby')}
                onLeave={() => act('room:leave')}
              />
            ))}

          {started && phase && !['ROLE_REVEAL', 'GAME_OVER'].includes(phase) &&
            (isMonopoly ? (
              <MonopolyPlay
                room={room}
                state={state as MonopolyState}
                youId={youId}
                onSend={act}
              />
            ) : isSpyfall ? (
              <SpyfallPlay
                room={room}
                state={state as SpyfallState}
                secret={secret}
                youId={youId}
                onSend={act}
              />
            ) : isWerewolf ? (
              <WerewolfPlay
                room={room}
                state={state as WerewolfPublicState}
                priv={privateState as WerewolfPrivateView | null}
                secret={secret}
                youId={youId}
                onSend={act}
              />
            ) : (
              <Play room={room} state={state as MrWhiteState} youId={youId} onSend={act} secret={secret} />
            ))}
        </motion.div>
      </AnimatePresence>

      {/* Outside the phase transition: remounting it per phase would wipe the
          open state and the unread count every time the game moves on. */}
      <ChatPanel
        messages={messages}
        youId={youId}
        canChat={canChat}
        onSend={(text) => send('chat:send', { text })}
      />
    </main>
  );
}
