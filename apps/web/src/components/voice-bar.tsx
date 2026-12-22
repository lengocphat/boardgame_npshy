'use client';

import { AnimatePresence, motion } from 'motion/react';
import { Mic, MicOff, PhoneOff, Volume2 } from 'lucide-react';
import type { VoiceConnection } from '@/hooks/use-voice';

/**
 * Voice controls, pinned above the game.
 *
 * Opt-in rather than automatic: the browser needs a gesture to grant
 * microphone access, and turning someone's mic on without them asking is not
 * something to do by default.
 */
export function VoiceBar({ voice, peerCount }: { voice: VoiceConnection; peerCount: number }) {
  const connected = Object.values(voice.peers).filter((state) => state === 'connected').length;
  const failed = Object.values(voice.peers).filter((state) => state === 'failed').length;

  return (
    <div className="sticky top-0 z-30 w-full border-b border-white/5 bg-ink-950/80 backdrop-blur-md">
      <div className="mx-auto flex w-full max-w-2xl items-center gap-3 px-5 py-2.5">
        {!voice.active ? (
          <button
            type="button"
            onClick={() => void voice.start()}
            className="flex items-center gap-2 rounded-xl bg-white/5 px-4 py-2 text-sm font-semibold transition hover:bg-white/10"
          >
            <Mic size={16} aria-hidden />
            Bật thoại
          </button>
        ) : (
          <>
            <button
              type="button"
              aria-pressed={voice.muted}
              onClick={voice.toggleMute}
              className={`flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition ${
                voice.muted
                  ? 'bg-red-500/20 text-red-200 hover:bg-red-500/30'
                  : 'bg-emerald-400/15 text-emerald-200 hover:bg-emerald-400/25'
              }`}
            >
              {voice.muted ? <MicOff size={16} aria-hidden /> : <Mic size={16} aria-hidden />}
              {voice.muted ? 'Đang tắt mic' : 'Mic đang bật'}
            </button>

            <span className="flex items-center gap-1.5 text-xs text-white/50">
              <Volume2 size={14} aria-hidden />
              {connected}/{Math.max(0, peerCount - 1)} kết nối
            </span>

            <button
              type="button"
              aria-label="Tắt thoại"
              onClick={voice.stop}
              className="ml-auto rounded-xl p-2 text-white/50 transition hover:bg-red-500/20 hover:text-red-200"
            >
              <PhoneOff size={16} aria-hidden />
            </button>
          </>
        )}
      </div>

      <AnimatePresence>
        {(voice.error || failed > 0) && (
          <motion.p
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            role="alert"
            className="overflow-hidden bg-amber-500/15 px-5 py-2 text-center text-xs text-amber-100"
          >
            {voice.error ??
              `Không kết nối được tới ${failed} người. Mạng của họ có thể cần TURN server.`}
          </motion.p>
        )}
      </AnimatePresence>
    </div>
  );
}
