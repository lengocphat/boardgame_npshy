'use client';

import { motion } from 'motion/react';
import { Crown, LogOut, RotateCcw } from 'lucide-react';
import type { MrWhiteState, RoomView, SecretView } from '@party/shared';

const WINNER_COPY: Record<string, { title: string; emoji: string; glow: string }> = {
  CIVILIAN: { title: 'Dân thường thắng!', emoji: '🎉', glow: 'from-emerald-400 to-cyan-500' },
  INFILTRATOR: { title: 'Kẻ giả mạo thắng!', emoji: '🕵️', glow: 'from-amber-400 to-orange-600' },
  MR_WHITE: { title: 'Mr. White thắng!', emoji: '🎯', glow: 'from-fuchsia-400 to-purple-600' },
  SPY: { title: 'Điệp viên thắng!', emoji: '🗺️', glow: 'from-amber-400 to-rose-600' },
};

/**
 * End-of-game summary.
 *
 * Roles and words are not in `publicState`, so what is shown here is what the
 * state legitimately carries: the winner, the elimination log with revealed
 * roles, and scores. The viewer's own word comes from their private secret.
 */
export function Results({
  room,
  state,
  secret,
  youId,
  reveal,
  onPlayAgain,
  onLeave,
}: {
  room: RoomView;
  /** The slice both games' results share; Spyfall has no clues to show. */
  state: Pick<MrWhiteState, 'scores' | 'alive'> & {
    winner: string | null;
    eliminations: { round: number; playerId: string; role: string }[];
  };
  secret: SecretView | null;
  youId: string;
  /** One extra line the game wants on the podium — Spyfall's location. */
  reveal?: { label: string; value: string } | null;
  onPlayAgain: () => void;
  onLeave: () => void;
}) {
  const copy = state.winner ? WINNER_COPY[state.winner] : null;
  const isHost = room.hostId === youId;

  const ranked = [...Object.entries(state.scores)].sort(([, a], [, b]) => b - a);
  const mvp = ranked[0]?.[1] > 0 ? ranked[0][0] : null;

  const nameOf = (id: string) => room.players.find((p) => p.playerId === id)?.nickname ?? 'Ai đó';
  const avatarOf = (id: string) => room.players.find((p) => p.playerId === id)?.avatar ?? '👤';

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-5 px-5 py-8">
      <motion.header
        initial={{ scale: 0.8, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 200, damping: 16 }}
        className={`rounded-3xl bg-linear-to-br p-7 text-center ${copy?.glow ?? 'from-slate-600 to-slate-800'}`}
      >
        <p className="text-6xl" aria-hidden>
          {copy?.emoji}
        </p>
        <h2 className="mt-2 text-2xl font-black drop-shadow">{copy?.title ?? 'Kết thúc'}</h2>
      </motion.header>

      {secret && (
        <section className="glass rounded-3xl p-5 text-center">
          <p className="text-sm text-white/55">Vai của bạn</p>
          <p className="text-xl font-bold">{ROLE_LABEL[secret.role]}</p>
          {secret.word && <p className="text-gradient text-2xl font-black">{secret.word}</p>}
        </section>
      )}

      {reveal && (
        <section className="glass rounded-3xl p-5 text-center">
          <p className="text-sm text-white/55">{reveal.label}</p>
          <p className="text-gradient text-2xl font-black">{reveal.value}</p>
        </section>
      )}

      <section className="glass rounded-3xl p-5">
        <h3 className="mb-3 font-bold">Điểm</h3>
        <ul className="flex flex-col gap-2">
          {ranked.map(([playerId, score]) => (
            <li
              key={playerId}
              className="flex items-center gap-3 rounded-2xl bg-white/5 px-4 py-2.5"
            >
              <span className="text-xl" aria-hidden>
                {avatarOf(playerId)}
              </span>
              <span className="flex flex-1 items-center gap-1.5 truncate font-semibold">
                {nameOf(playerId)}
                {playerId === mvp && (
                  <Crown size={14} className="shrink-0 text-amber-300" aria-label="MVP" />
                )}
              </span>
              <span className="font-mono font-bold">+{score}</span>
            </li>
          ))}
        </ul>
      </section>

      {state.eliminations.length > 0 && (
        <section className="glass rounded-3xl p-5">
          <h3 className="mb-3 font-bold">Diễn biến</h3>
          <ul className="flex flex-col gap-1.5 text-sm">
            {state.eliminations.map((out) => (
              <li key={`${out.round}-${out.playerId}`} className="flex items-center gap-2">
                <span className="text-white/40">V{out.round}</span>
                <span aria-hidden>{avatarOf(out.playerId)}</span>
                <span className="flex-1 truncate">{nameOf(out.playerId)}</span>
                <span className="text-white/60">{ROLE_LABEL[out.role]}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {isHost ? (
        <button
          type="button"
          onClick={onPlayAgain}
          className="from-neon-purple to-neon-pink flex items-center justify-center gap-2 rounded-2xl bg-linear-to-r py-4 text-lg font-black transition hover:brightness-115 active:scale-[0.98]"
        >
          <RotateCcw size={20} aria-hidden />
          Chơi lại
        </button>
      ) : (
        <p className="text-center text-sm text-white/50">Đang chờ chủ phòng bắt đầu ván mới…</p>
      )}

      {/* Without this, anyone who is not the host is stuck on this screen until
          the host starts another game. */}
      <button
        type="button"
        onClick={onLeave}
        className="glass flex items-center justify-center gap-2 rounded-2xl py-3.5 font-semibold text-white/70 transition hover:bg-red-500/20 hover:text-red-200"
      >
        <LogOut size={18} aria-hidden />
        Rời phòng
      </button>
    </div>
  );
}

const ROLE_LABEL: Record<string, string> = {
  CIVILIAN: 'Dân thường',
  UNDERCOVER: 'Undercover',
  MR_WHITE: 'Mr. White',
  SPY: 'Điệp viên',
};
