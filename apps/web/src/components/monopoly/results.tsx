'use client';

import { motion } from 'motion/react';
import { Crown, LogOut, RotateCcw } from 'lucide-react';
import { BOARD, type MonopolyState, type RoomView } from '@party/shared';
import { avatarOf, nameOf } from '../game/play';

/**
 * End of a game of Cờ Tỉ Phú.
 *
 * Its own screen rather than the shared `Results`: that one is built around a
 * winning *side* and an elimination log, and this game has neither. What it has
 * is a net worth table, which `scores` already holds — the engine writes it at
 * GAME_OVER, so nothing is recomputed here.
 */
export function MonopolyResults({
  room,
  state,
  youId,
  onPlayAgain,
  onLeave,
}: {
  room: RoomView;
  state: MonopolyState;
  youId: string;
  onPlayAgain: () => void;
  onLeave: () => void;
}) {
  const isHost = room.hostId === youId;
  const ranked = [...state.order].sort(
    (a, b) => (state.scores[b] ?? 0) - (state.scores[a] ?? 0),
  );

  const deedsOf = (id: string) =>
    Object.keys(state.owned).filter((tile) => state.owned[Number(tile)].ownerId === id);

  const winnerDeeds = state.winner ? deedsOf(state.winner) : [];
  // The priciest deed the winner ended up holding — the one worth naming.
  const crown = winnerDeeds
    .map(Number)
    .sort((a, b) => (BOARD[b].price ?? 0) - (BOARD[a].price ?? 0))[0];

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-5 px-5 py-8">
      <motion.header
        initial={{ scale: 0.8, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 200, damping: 16 }}
        className="rounded-3xl bg-linear-to-br from-amber-300 via-amber-500 to-orange-700 p-7 text-center"
      >
        <p className="text-6xl" aria-hidden>
          {state.winner ? avatarOf(room, state.winner) : '🎲'}
        </p>
        <h2 className="mt-2 text-2xl font-black text-slate-900 drop-shadow">
          {state.winner
            ? `${nameOf(room, state.winner)} là tỉ phú!`
            : 'Không ai trụ lại được'}
        </h2>
        {state.winner && (
          <p className="mt-1 font-semibold text-slate-900/70">
            ${state.scores[state.winner] ?? 0} tài sản
            {crown !== undefined && ` · ${BOARD[crown].name}`}
          </p>
        )}
      </motion.header>

      <section className="glass rounded-3xl p-5">
        <h3 className="mb-3 font-bold">Tổng tài sản</h3>
        <ul className="flex flex-col gap-2">
          {ranked.map((id) => {
            const out = !state.alive.includes(id);
            return (
              <li
                key={id}
                className={`flex items-center gap-3 rounded-2xl px-4 py-2.5 ${
                  id === state.winner ? 'bg-amber-400/15' : 'bg-white/5'
                } ${out ? 'opacity-50' : ''}`}
              >
                <span className="text-xl" aria-hidden>
                  {avatarOf(room, id)}
                </span>
                <span className="flex flex-1 items-center gap-1.5 truncate font-semibold">
                  {nameOf(room, id)}
                  {id === state.winner && (
                    <Crown size={14} className="shrink-0 text-amber-300" aria-label="Thắng" />
                  )}
                </span>
                <span className="text-xs text-white/45">
                  {out ? 'phá sản' : `${deedsOf(id).length} ô`}
                </span>
                <span className="w-20 text-right font-mono font-bold">
                  ${state.scores[id] ?? 0}
                </span>
              </li>
            );
          })}
        </ul>
      </section>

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
