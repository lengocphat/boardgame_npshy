'use client';

import { AnimatePresence, motion } from 'motion/react';
import { useState } from 'react';
import { ChevronDown, Mic, MicOff, PhoneOff, Volume2 } from 'lucide-react';
import type { VoiceConnection } from '@/hooks/use-voice';
import { VERDICT_TEXT, summarise, verdictFor } from '@/lib/ice-diagnosis';

/**
 * Voice controls, pinned above the game.
 *
 * Opt-in rather than automatic: the browser needs a gesture to grant
 * microphone access, and turning someone's mic on without them asking is not
 * something to do by default.
 */
export function VoiceBar({
  voice,
  peerCount,
  nameOf,
}: {
  voice: VoiceConnection;
  peerCount: number;
  /** Resolves a player id to a nickname for the diagnostics list. */
  nameOf: (playerId: string) => string;
}) {
  const [showDetail, setShowDetail] = useState(false);

  const entries = Object.entries(voice.peers);
  const connected = entries.filter(([, info]) => info.state === 'connected').length;
  // Says what to actually do about it, rather than guessing at TURN.
  const summary = summarise(entries.map(([, info]) => info), voice.provider);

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

            {entries.length > 0 && (
              <button
                type="button"
                onClick={() => setShowDetail((open) => !open)}
                aria-expanded={showDetail}
                className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-white/50 transition hover:bg-white/10 hover:text-white/80"
              >
                Chi tiết
                <ChevronDown
                  size={12}
                  aria-hidden
                  className={showDetail ? 'rotate-180 transition' : 'transition'}
                />
              </button>
            )}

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
        {(voice.error || summary) && (
          <motion.p
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            role="alert"
            className="overflow-hidden bg-amber-500/15 px-5 py-2 text-center text-xs text-amber-100"
          >
            {voice.error ?? summary}
          </motion.p>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showDetail && (
          <motion.ul
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="bg-ink-900/60 mx-auto w-full max-w-2xl overflow-hidden px-5 py-2 text-xs"
          >
            {entries.map(([playerId, info]) => (
              <li key={playerId} className="flex flex-wrap items-baseline gap-x-2 py-0.5">
                <span className="font-semibold text-white/80">{nameOf(playerId)}</span>
                <span className="text-white/55">{VERDICT_TEXT[verdictFor(info)]}</span>
                <span className="font-mono text-[10px] text-white/35">
                  {info.selected
                    ? info.selected
                    : `của tôi: ${info.localTypes.join('/') || '—'} · của họ: ${
                        info.remoteTypes.join('/') || '—'
                      }`}
                </span>
              </li>
            ))}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}
