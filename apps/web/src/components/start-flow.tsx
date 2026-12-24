'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'motion/react';
import { DoorOpen, Loader2, Plus, X } from 'lucide-react';
import { AVATARS, randomAvatar } from '@party/shared';
import type { GameMeta } from '@party/shared';
import { ask, createSession, getSocket } from '@/lib/socket';
import { GameCard } from './game-card';

type Intent = { kind: 'CREATE'; gameId: string } | { kind: 'JOIN' };

/** Waits for the socket to finish its handshake with the new session cookie. */
function awaitConnection(): Promise<void> {
  const socket = getSocket();
  if (socket.connected) return Promise.resolve();
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('connect_error', (cause: Error) => reject(cause));
  });
}

export function StartFlow({
  games,
  initialCode,
}: {
  games: GameMeta[];
  /** Set when arriving from an invitation link, so the sheet opens prefilled. */
  initialCode?: string;
}) {
  const router = useRouter();
  // An invitation link opens the sheet straight away, prefilled.
  const [intent, setIntent] = useState<Intent | null>(initialCode ? { kind: 'JOIN' } : null);
  const [nickname, setNickname] = useState('');
  const [avatar, setAvatar] = useState<string>(AVATARS[0]);
  const [code, setCode] = useState(initialCode ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const playable = games.filter((g) => g.status === 'AVAILABLE');

  /**
   * The random avatar is picked here rather than in `useState`: a random value
   * read during render is evaluated once at prerender time and then baked into
   * the static HTML for every visitor.
   */
  function openSheet(next: Intent) {
    setAvatar(randomAvatar());
    setError(null);
    setIntent(next);
  }

  async function submit() {
    if (!intent) return;
    setBusy(true);
    setError(null);
    try {
      // The identity cookie must exist before the socket handshake: the server
      // authenticates from that cookie and refuses an anonymous connection.
      await createSession(nickname.trim(), avatar);
      getSocket().connect();
      await awaitConnection();

      const room =
        intent.kind === 'CREATE'
          ? await ask<{ roomId: string }>('room:create', { gameId: intent.gameId })
          : await ask<{ roomId: string }>('room:join', { code });
      router.push(`/room/${room.roomId}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Something went wrong.');
      setBusy(false);
    }
  }

  const canSubmit =
    nickname.trim().length >= 2 && (intent?.kind !== 'JOIN' || code.trim().length >= 4);

  return (
    <>
      <div className="flex flex-wrap justify-center gap-3">
        <button
          type="button"
          disabled={playable.length === 0}
          // With more than one game there is no sensible default, so this sends
          // the host to the library rather than silently picking the first.
          onClick={() =>
            playable.length === 1
              ? openSheet({ kind: 'CREATE', gameId: playable[0].id })
              : document.getElementById('games')?.scrollIntoView({ behavior: 'smooth' })
          }
          className="flex items-center gap-2 rounded-2xl bg-linear-to-r from-neon-purple to-neon-pink px-7 py-4 text-lg font-bold shadow-lg shadow-neon-purple/25 transition hover:brightness-115 active:scale-[0.98]"
        >
          <Plus size={20} aria-hidden />
          Tạo phòng
        </button>
        <button
          type="button"
          onClick={() => openSheet({ kind: 'JOIN' })}
          className="glass flex items-center gap-2 rounded-2xl px-7 py-4 text-lg font-bold transition hover:bg-white/10 active:scale-[0.98]"
        >
          <DoorOpen size={20} aria-hidden />
          Vào phòng
        </button>
      </div>

      <section id="games" className="mx-auto w-full max-w-6xl px-5 py-20">
        <h2 className="mb-2 text-3xl font-black">Thư viện trò chơi</h2>
        <p className="mb-8 text-white/60">Chọn một trò để bắt đầu. Thêm trò mới sẽ xuất hiện ở đây.</p>
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {games.map((game, i) => (
            <GameCard
              key={game.id}
              game={game}
              index={i}
              onPlay={(gameId) => openSheet({ kind: 'CREATE', gameId })}
            />
          ))}
        </div>
      </section>

      <AnimatePresence>
        {intent && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 backdrop-blur-sm sm:items-center"
            onClick={() => !busy && setIntent(null)}
          >
            <motion.div
              initial={{ y: 40, opacity: 0, scale: 0.97 }}
              animate={{ y: 0, opacity: 1, scale: 1 }}
              exit={{ y: 40, opacity: 0, scale: 0.97 }}
              transition={{ type: 'spring', stiffness: 320, damping: 28 }}
              onClick={(event) => event.stopPropagation()}
              className="glass w-full max-w-md rounded-3xl p-6"
            >
              <div className="mb-5 flex items-start justify-between">
                <div>
                  <h3 className="text-2xl font-bold">
                    {intent.kind === 'CREATE' ? 'Tạo phòng mới' : 'Vào phòng'}
                  </h3>
                  <p className="text-sm text-white/60">Chọn tên và ảnh đại diện của bạn.</p>
                </div>
                <button
                  type="button"
                  aria-label="Đóng"
                  disabled={busy}
                  onClick={() => setIntent(null)}
                  className="rounded-full p-2 text-white/60 transition hover:bg-white/10 hover:text-white"
                >
                  <X size={18} aria-hidden />
                </button>
              </div>

              <label className="mb-1.5 block text-sm font-medium text-white/70" htmlFor="nickname">
                Tên hiển thị
              </label>
              <input
                id="nickname"
                value={nickname}
                onChange={(event) => setNickname(event.target.value)}
                maxLength={20}
                autoComplete="off"
                placeholder="Tên của bạn"
                className="mb-4 w-full rounded-xl border border-white/10 bg-ink-900/70 px-4 py-3 outline-none placeholder:text-white/30 focus:border-neon-purple"
              />

              {intent.kind === 'JOIN' && (
                <>
                  <label className="mb-1.5 block text-sm font-medium text-white/70" htmlFor="code">
                    Mã phòng
                  </label>
                  <input
                    id="code"
                    value={code}
                    onChange={(event) => setCode(event.target.value.toUpperCase())}
                    maxLength={5}
                    autoComplete="off"
                    placeholder="ABC12"
                    className="mb-4 w-full rounded-xl border border-white/10 bg-ink-900/70 px-4 py-3 text-center font-mono text-2xl tracking-[0.4em] uppercase outline-none placeholder:tracking-normal placeholder:text-white/30 focus:border-neon-purple"
                  />
                </>
              )}

              <p className="mb-2 text-sm font-medium text-white/70">Ảnh đại diện</p>
              <div className="mb-5 grid grid-cols-8 gap-1.5">
                {AVATARS.map((option) => (
                  <button
                    key={option}
                    type="button"
                    aria-label={`Chọn ${option}`}
                    aria-pressed={avatar === option}
                    onClick={() => setAvatar(option)}
                    className={`aspect-square rounded-lg text-xl transition ${
                      avatar === option
                        ? 'bg-neon-purple/30 ring-2 ring-neon-purple'
                        : 'bg-white/5 hover:bg-white/10'
                    }`}
                  >
                    {option}
                  </button>
                ))}
              </div>

              {error && (
                <p role="alert" className="mb-3 rounded-xl bg-red-500/15 px-4 py-3 text-sm text-red-200">
                  {error}
                </p>
              )}

              <button
                type="button"
                disabled={!canSubmit || busy}
                onClick={submit}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-linear-to-r from-neon-purple to-neon-pink py-3.5 font-bold transition enabled:hover:brightness-115 enabled:active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-none disabled:bg-white/5 disabled:text-white/35"
              >
                {busy && <Loader2 size={18} className="animate-spin" aria-hidden />}
                {intent.kind === 'CREATE' ? 'Tạo phòng' : 'Vào phòng'}
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
