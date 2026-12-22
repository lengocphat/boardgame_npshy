'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { AnimatePresence, motion } from 'motion/react';
import { useRoom } from '@/hooks/use-room';
import { useVoice } from '@/hooks/use-voice';
import { VoiceBar } from './voice-bar';
import { Lobby } from './lobby';
import { RoleReveal } from './game/role-reveal';
import { Play } from './game/play';
import { Results } from './game/results';

/**
 * Routes the room to the right screen for its current phase.
 *
 * Which screen shows is driven entirely by server state — the client never
 * advances a phase on its own, it only renders what the last broadcast said.
 */
export function RoomView({ roomId }: { roomId: string }) {
  const router = useRouter();
  const { room, you, secret, state, connected, error, kicked, send } = useRoom(roomId);
  const youId = you?.playerId ?? '';
  const voice = useVoice(you?.playerId ?? null);

  useEffect(() => {
    if (kicked) router.push('/');
  }, [kicked, router]);

  // Leaving the room must also drop the microphone, not merely navigate away.
  useEffect(() => {
    if (kicked) voice.stop();
  }, [kicked, voice]);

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

  const phase = state?.phase;

  return (
    <main className="w-full flex-1">
      <VoiceBar voice={voice} peerCount={room.players.length} />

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
          key={phase ?? 'LOBBY'}
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -12 }}
          transition={{ duration: 0.22 }}
        >
          {!state && <Lobby room={room} youId={youId} onSend={send} />}

          {state && phase === 'ROLE_REVEAL' && (
            <RoleReveal
              secret={secret}
              state={state}
              youId={youId}
              onConfirm={() => send('game:reveal-confirm')}
            />
          )}

          {state && phase === 'GAME_OVER' && (
            <Results
              room={room}
              state={state}
              secret={secret}
              youId={youId}
              onPlayAgain={() => send('game:start')}
              onLeave={() => send('room:leave')}
            />
          )}

          {state && phase && !['ROLE_REVEAL', 'GAME_OVER'].includes(phase) && (
            <Play room={room} state={state} youId={youId} onSend={send} />
          )}
        </motion.div>
      </AnimatePresence>
    </main>
  );
}
