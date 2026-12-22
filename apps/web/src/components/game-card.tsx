'use client';

import { motion } from 'motion/react';
import { Clock, Users } from 'lucide-react';
import type { GameMeta } from '@party/shared';

export function GameCard({
  game,
  onPlay,
  index,
}: {
  game: GameMeta;
  onPlay: (gameId: string) => void;
  index: number;
}) {
  const available = game.status === 'AVAILABLE';

  return (
    <motion.article
      initial={{ opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.07, duration: 0.45, ease: 'easeOut' }}
      whileHover={available ? { y: -6 } : undefined}
      className="glass group relative flex flex-col overflow-hidden rounded-3xl"
    >
      <div
        className={`relative flex h-36 items-center justify-center bg-linear-to-br ${game.gradient}`}
      >
        <span className="text-6xl drop-shadow-lg" aria-hidden>
          {game.emoji}
        </span>
        {!available && (
          <span className="absolute top-3 right-3 rounded-full bg-black/50 px-3 py-1 text-xs font-semibold tracking-wide uppercase backdrop-blur-sm">
            Sắp ra mắt
          </span>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-3 p-5">
        <div>
          <h3 className="text-xl font-bold">{game.name}</h3>
          <p className="text-sm text-white/60">{game.tagline}</p>
        </div>

        <p className="flex-1 text-sm leading-relaxed text-white/70">{game.description}</p>

        <div className="flex items-center gap-4 text-xs text-white/50">
          <span className="flex items-center gap-1.5">
            <Users size={14} aria-hidden />
            {game.minPlayers}–{game.maxPlayers} người
          </span>
          <span className="flex items-center gap-1.5">
            <Clock size={14} aria-hidden />
            {game.estimatedMinutes[0]}–{game.estimatedMinutes[1]} phút
          </span>
        </div>

        <button
          type="button"
          disabled={!available}
          onClick={() => onPlay(game.id)}
          className="mt-1 w-full rounded-xl bg-linear-to-r from-neon-purple to-neon-pink py-3 font-semibold transition enabled:hover:brightness-115 enabled:active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-none disabled:bg-white/5 disabled:text-white/35"
        >
          {available ? 'Chơi ngay' : 'Sắp ra mắt'}
        </button>
      </div>
    </motion.article>
  );
}
