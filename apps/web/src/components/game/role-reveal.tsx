'use client';

import { useState } from 'react';
import { motion } from 'motion/react';
import { Check, Eye, EyeOff } from 'lucide-react';
import type { SecretView } from '@party/shared';

/** Every game's roles share one card, so they share one copy table. */
const ROLE_COPY: Record<string, { title: string; hint: string }> = {
  CIVILIAN: { title: 'Dân thường', hint: 'Tìm ra kẻ giả mạo.' },
  UNDERCOVER: { title: 'Undercover', hint: 'Từ của bạn hơi khác. Đừng để lộ.' },
  MR_WHITE: { title: 'Mr. White', hint: 'Bạn không có từ nào. Hãy nghe và ứng biến.' },
  SPY: { title: 'Điệp viên', hint: 'Bạn không biết địa điểm. Hỏi khéo, đừng để lộ.' },
  VILLAGER: { title: 'Dân làng', hint: 'Không có phép gì. Chỉ có lý lẽ và một lá phiếu.' },
  WEREWOLF: { title: 'Sói', hint: 'Mỗi đêm cùng bầy chọn một người. Ban ngày giả làm dân.' },
  SEER: { title: 'Tiên tri', hint: 'Mỗi đêm soi một người để biết họ có phải Sói không.' },
  HUNTER: { title: 'Thợ săn', hint: 'Khi chết, bạn được bắn theo một người.' },
  WITCH: { title: 'Phù thuỷ', hint: 'Một bình cứu và một bình độc, mỗi loại một lần cả ván.' },
  GUARD: { title: 'Bảo vệ', hint: 'Mỗi đêm che chở một người — không được lặp lại hai đêm liền.' },
};

/**
 * One face-up colour for every role, deliberately.
 *
 * Colour-coding the roles leaks them to anyone sitting nearby: they never need
 * to read the card, only to notice that one phone glowed orange. Players are
 * usually around the same table, so the card must look identical from across it
 * and only differ in text you have to be looking at to read.
 */
const CARD_FACE = 'from-neon-purple to-neon-pink';

/**
 * Shows the player their own role.
 *
 * The card starts face down and flips back down on demand: phones get passed
 * around and glanced at, so the word must never be the default state of the
 * screen.
 */
export function RoleReveal({
  secret,
  state,
  youId,
  onConfirm,
}: {
  secret: SecretView | null;
  /** Any game's state: all this screen needs is who has looked at their card. */
  state: { revealConfirmed: string[]; order: string[] };
  youId: string;
  onConfirm: () => void;
}) {
  const [revealed, setRevealed] = useState(false);
  const confirmed = state.revealConfirmed.includes(youId);
  const copy = secret ? ROLE_COPY[secret.role] : null;

  return (
    <div className="mx-auto flex w-full max-w-md flex-col items-center gap-6 px-5 py-10">
      <div className="text-center">
        <h2 className="text-2xl font-black">Vai của bạn</h2>
        <p className="text-sm text-white/60">
          {state.revealConfirmed.length}/{state.order.length} người đã xem xong
        </p>
      </div>

      <div className="[perspective:1600px]">
        <motion.button
          type="button"
          onClick={() => setRevealed((open) => !open)}
          animate={{ rotateY: revealed ? 180 : 0 }}
          transition={{ type: 'spring', stiffness: 160, damping: 20 }}
          className="relative h-80 w-56 [transform-style:preserve-3d]"
          aria-label={revealed ? 'Úp thẻ xuống' : 'Lật thẻ để xem vai'}
        >
          {/* Face down */}
          <span
            aria-hidden={revealed}
            className="glass absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-3xl [backface-visibility:hidden]"
          >
            <Eye size={40} className="text-white/50" aria-hidden />
            <span className="text-sm font-semibold text-white/70">Chạm để lật</span>
            <span className="px-6 text-center text-xs text-white/40">
              Đảm bảo không ai nhìn trộm màn hình
            </span>
          </span>

          {/*
            Face up. The contents are mounted only while flipped: CSS
            backface-visibility hides the word visually but leaves it in the
            DOM, where a screen reader would happily read a secret word out to
            the whole room.
          */}
          <span
            aria-hidden={!revealed}
            className={`absolute inset-0 flex flex-col items-center justify-center gap-4 rounded-3xl bg-linear-to-br p-5 [backface-visibility:hidden] [transform:rotateY(180deg)] ${CARD_FACE}`}
          >
            {revealed && (
              <>
                <span className="text-xs font-bold tracking-widest uppercase opacity-80">
                  {copy?.title ?? '...'}
                </span>
                {secret?.word ? (
                  <span className="text-center text-3xl font-black break-words drop-shadow">
                    {secret.word}
                  </span>
                ) : (
                  <span className="text-center text-xl font-bold opacity-90">Không có từ</span>
                )}
                <span className="text-center text-xs leading-relaxed opacity-85">{copy?.hint}</span>
                <span className="mt-1 flex items-center gap-1 text-[11px] opacity-70">
                  <EyeOff size={12} aria-hidden />
                  Chạm để úp lại
                </span>
              </>
            )}
          </span>
        </motion.button>
      </div>

      <button
        type="button"
        disabled={confirmed}
        onClick={() => {
          setRevealed(false);
          onConfirm();
        }}
        className="from-neon-purple to-neon-pink flex w-full items-center justify-center gap-2 rounded-2xl bg-linear-to-r py-4 font-bold transition enabled:hover:brightness-115 enabled:active:scale-[0.98] disabled:bg-none disabled:bg-white/5 disabled:text-white/40"
      >
        {confirmed ? (
          <>
            <Check size={18} aria-hidden />
            Đang chờ người khác
          </>
        ) : (
          'Tôi đã xem xong'
        )}
      </button>
    </div>
  );
}
