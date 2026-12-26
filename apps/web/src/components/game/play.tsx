'use client';

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Eye, EyeOff, Hourglass, Send, Skull, Vote } from 'lucide-react';
import type { MrWhiteState, RoomView, SecretView } from '@party/shared';
import { useCountdown } from '@/hooks/use-room';

/** Every in-game intent any game may send. Shared with the other games' screens. */
export type Send = (event: 'game:clue' | 'game:vote' | 'game:guess' | 'game:move' | 'game:advance' | 'game:next', payload?: unknown) => void;

interface PlayProps {
  room: RoomView;
  state: MrWhiteState;
  youId: string;
  onSend: Send;
}

/**
 * Lets a player check their own word mid-game without asking anyone.
 *
 * Collapsed by default and mounted only while open, for the same reason the
 * role card is: `backface-visibility` or `hidden` would leave the word in the
 * DOM for a screen reader, and a phone held at a table is glanced at.
 */
export function PeekWord({
  secret,
  noun = 'từ',
  blank = 'Bạn không có từ nào',
}: {
  secret: SecretView | null;
  /** What the hidden value is called in this game — a word, a location. */
  noun?: string;
  blank?: string;
}) {
  const [open, setOpen] = useState(false);
  if (!secret) return null;

  return (
    <div className="flex flex-col items-center gap-2">
      <button
        type="button"
        onClick={() => setOpen((shown) => !shown)}
        aria-expanded={open}
        className="flex items-center gap-1.5 rounded-xl bg-white/5 px-3 py-1.5 text-xs font-semibold text-white/60 transition hover:bg-white/10 hover:text-white/85"
      >
        {open ? <EyeOff size={13} aria-hidden /> : <Eye size={13} aria-hidden />}
        {open ? `Ẩn ${noun} của tôi` : `Xem lại ${noun} của tôi`}
      </button>

      <AnimatePresence>
        {open && (
          <motion.p
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="from-neon-purple to-neon-pink overflow-hidden rounded-xl bg-linear-to-r px-5 py-2 text-lg font-black"
          >
            {secret.word ?? blank}
          </motion.p>
        )}
      </AnimatePresence>
    </div>
  );
}

export function nameOf(room: RoomView, playerId: string): string {
  return room.players.find((p) => p.playerId === playerId)?.nickname ?? 'Ai đó';
}

export function avatarOf(room: RoomView, playerId: string): string {
  return room.players.find((p) => p.playerId === playerId)?.avatar ?? '👤';
}

/** Counts down the phase deadline and reports expiry once. */
export function Timer({ deadline, onExpire }: { deadline: string | null; onExpire: () => void }) {
  const remaining = useCountdown(deadline);
  // Held in a ref so an inline callback does not re-fire the report on every
  // render once the clock has hit zero. Assigned in an effect, not during
  // render, which React 19 forbids.
  const report = useRef(onExpire);
  useEffect(() => {
    report.current = onExpire;
  });

  useEffect(() => {
    // The server re-checks the deadline against its own clock, so reporting
    // early or from several devices at once is harmless.
    if (remaining === 0) report.current();
  }, [remaining]);

  if (remaining === null) return null;

  return (
    <div className="flex items-center justify-center gap-2 text-sm font-semibold text-white/70">
      <Hourglass size={14} aria-hidden />
      <span className={remaining <= 10 ? 'text-red-300' : undefined}>{remaining}s</span>
    </div>
  );
}

/**
 * Every clue given so far, newest round first.
 *
 * The whole game is comparing what people said across rounds, so earlier rounds
 * stay on screen rather than being replaced — including clues from players who
 * have since been eliminated, which are often the most telling.
 */
function Clues({ room, state }: { room: RoomView; state: MrWhiteState }) {
  if (state.clues.length === 0) return null;

  const rounds = [...new Set(state.clues.map((clue) => clue.round))].sort((a, b) => b - a);

  return (
    <section className="flex flex-col gap-3">
      {rounds.map((round) => (
        <div key={round} className={round === state.round ? undefined : 'opacity-65'}>
          {/* Only worth labelling once there is more than one round to compare. */}
          {rounds.length > 1 && (
            <p className="mb-1.5 text-xs font-semibold tracking-widest text-white/40 uppercase">
              Vòng {round}
            </p>
          )}
          <ul className="flex flex-col gap-2">
            {state.clues
              .filter((clue) => clue.round === round)
              .map((clue) => {
                const out = !state.alive.includes(clue.playerId);
                return (
                  <motion.li
                    key={`${clue.playerId}-${clue.at}`}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="flex items-center gap-3 rounded-2xl bg-white/5 px-4 py-2.5"
                  >
                    <span className={`text-xl ${out ? 'grayscale' : ''}`} aria-hidden>
                      {avatarOf(room, clue.playerId)}
                    </span>
                    <span className={`text-sm ${out ? 'text-white/35 line-through' : 'text-white/60'}`}>
                      {nameOf(room, clue.playerId)}
                    </span>
                    <span className={`ml-auto font-semibold ${out ? 'text-white/45' : ''}`}>
                      {clue.text || <span className="text-white/40 italic">hết giờ</span>}
                    </span>
                  </motion.li>
                );
              })}
          </ul>
        </div>
      ))}
    </section>
  );
}

export function Play({ room, state, youId, onSend, secret }: PlayProps & { secret: SecretView | null }) {
  const isHost = room.hostId === youId;
  const alive = state.alive.includes(youId);

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-5 px-5 py-8">
      <header className="text-center">
        <p className="text-xs tracking-widest text-white/45 uppercase">Vòng {state.round}</p>
        <h2 className="text-2xl font-black">{PHASE_TITLE[state.phase] ?? state.phase}</h2>
        <Timer deadline={state.deadline} onExpire={() => onSend('game:advance')} />
      </header>

      <PeekWord secret={secret} />

      {state.phase === 'DESCRIPTION' && (
        <Description room={room} state={state} youId={youId} onSend={onSend} />
      )}
      {state.phase === 'DISCUSSION' && (
        <Discussion room={room} state={state} isHost={isHost} onSend={onSend} />
      )}
      {state.phase === 'VOTING' && (
        <>
          <Voting room={room} state={state} youId={youId} alive={alive} onSend={onSend} />
          <Clues room={room} state={state} />
        </>
      )}
      {state.phase === 'ELIMINATION' && (
        <Elimination room={room} state={state} isHost={isHost} onSend={onSend} />
      )}
      {state.phase === 'GOLDEN_GUESS' && (
        <GoldenGuess room={room} state={state} youId={youId} onSend={onSend} />
      )}

      {/*
        Escape hatch for a phase waiting on someone who will not answer — a
        player who closed their tab, or a disconnect. Without it, a ballot with
        the timer turned off never closes.
      */}
      {isHost && (state.phase === 'DESCRIPTION' || state.phase === 'VOTING') && (
        <button
          type="button"
          onClick={() => onSend('game:next')}
          className="rounded-2xl bg-white/5 py-3 text-sm font-semibold text-white/55 transition hover:bg-white/10 hover:text-white/80"
        >
          {state.phase === 'VOTING' ? 'Chốt phiếu ngay' : 'Bỏ qua lượt này'}
        </button>
      )}
    </div>
  );
}

const PHASE_TITLE: Record<string, string> = {
  DESCRIPTION: 'Mô tả',
  DISCUSSION: 'Thảo luận',
  VOTING: 'Bỏ phiếu',
  ELIMINATION: 'Kết quả',
  GOLDEN_GUESS: 'Cú đoán vàng',
};

function Description({ room, state, youId, onSend }: PlayProps) {
  const [text, setText] = useState('');
  const onTurn = state.order[state.turn] === youId;
  const speaker = state.order[state.turn];

  return (
    <>
      <div className="glass rounded-3xl p-5 text-center">
        <span className="text-4xl" aria-hidden>
          {avatarOf(room, speaker)}
        </span>
        <p className="mt-2 font-bold">
          {onTurn ? 'Tới lượt bạn' : `Đang chờ ${nameOf(room, speaker)}`}
        </p>
        <p className="text-sm text-white/55">Mô tả từ của bạn mà không nói thẳng ra.</p>
      </div>

      {onTurn && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!text.trim()) return;
            onSend('game:clue', { text });
            setText('');
          }}
          className="flex gap-2"
        >
          <input
            value={text}
            onChange={(event) => setText(event.target.value)}
            maxLength={60}
            autoComplete="off"
            placeholder="Gợi ý của bạn"
            aria-label="Gợi ý của bạn"
            className="bg-ink-900/70 focus:border-neon-purple flex-1 rounded-xl border border-white/10 px-4 py-3 outline-none placeholder:text-white/30"
          />
          <button
            type="submit"
            aria-label="Gửi gợi ý"
            className="from-neon-purple to-neon-pink rounded-xl bg-linear-to-r px-5 font-bold transition hover:brightness-115 active:scale-95"
          >
            <Send size={18} aria-hidden />
          </button>
        </form>
      )}

      <Clues room={room} state={state} />
    </>
  );
}

function Discussion({
  room,
  state,
  isHost,
  onSend,
}: {
  room: RoomView;
  state: MrWhiteState;
  isHost: boolean;
  onSend: Send;
}) {
  return (
    <>
      <div className="glass rounded-3xl p-5 text-center">
        <p className="font-bold">Thảo luận tự do</p>
        <p className="text-sm text-white/55">Ai đáng ngờ nhất? Nói chuyện trực tiếp với nhau.</p>
      </div>
      <Clues room={room} state={state} />
      {isHost && (
        <button
          type="button"
          onClick={() => onSend('game:next')}
          className="glass rounded-2xl py-3.5 font-bold transition hover:bg-white/10"
        >
          Kết thúc thảo luận
        </button>
      )}
    </>
  );
}

/**
 * The ballot. Typed to the slice every game's ballot shares rather than to
 * Mr. White's state, so Spyfall renders the same screen.
 */
export function Voting({
  room,
  state,
  youId,
  alive,
  onSend,
}: {
  room: RoomView;
  state: Pick<MrWhiteState, 'round' | 'alive' | 'ballot' | 'voteProgress'>;
  youId: string;
  alive: boolean;
  onSend: Send;
}) {
  /**
   * Keyed to the ballot, not just the target.
   *
   * A revote keeps the phase at VOTING, so this component is never remounted —
   * storing a bare target left every candidate disabled for the second ballot
   * and deadlocked the round until the timer expired.
   */
  const ballotKey = `${state.round}:${state.ballot.revote}`;
  const [voted, setVoted] = useState<{ ballot: string; target: string } | null>(null);
  const hasVoted = voted?.ballot === ballotKey;

  const candidates = state.ballot.candidates ?? state.alive;

  return (
    <>
      <div className="glass rounded-3xl p-4 text-center">
        <p className="flex items-center justify-center gap-2 font-bold">
          <Vote size={18} aria-hidden />
          {state.ballot.revote ? 'Bỏ phiếu lại' : 'Chọn người bị loại'}
        </p>
        <p className="text-sm text-white/55">
          {state.voteProgress.cast}/{state.voteProgress.total} đã bỏ phiếu
        </p>
        {/* Only a count is public until the ballot closes. */}
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/10">
          <motion.div
            className="from-neon-purple to-neon-pink h-full bg-linear-to-r"
            animate={{
              width: `${(state.voteProgress.cast / Math.max(1, state.voteProgress.total)) * 100}%`,
            }}
          />
        </div>
      </div>

      {!alive && (
        <p className="rounded-2xl bg-white/5 px-4 py-3 text-center text-sm text-white/55">
          Bạn đã bị loại và không thể bỏ phiếu.
        </p>
      )}

      <ul className="grid grid-cols-2 gap-2">
        {candidates.map((playerId) => (
          <li key={playerId}>
            <button
              type="button"
              disabled={!alive || playerId === youId || hasVoted}
              onClick={() => {
                setVoted({ ballot: ballotKey, target: playerId });
                onSend('game:vote', { targetId: playerId });
              }}
              className={`flex w-full flex-col items-center gap-1 rounded-2xl px-3 py-4 transition ${
                hasVoted && voted?.target === playerId
                  ? 'bg-neon-purple/30 ring-neon-purple ring-2'
                  : 'glass enabled:hover:bg-white/10'
              } disabled:opacity-40`}
            >
              <span className="text-2xl" aria-hidden>
                {avatarOf(room, playerId)}
              </span>
              <span className="truncate text-sm font-semibold">{nameOf(room, playerId)}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Who the ballot took out, and what they were. Shared with Spyfall. */
export function Elimination({
  room,
  state,
  isHost,
  onSend,
}: {
  room: RoomView;
  state: Pick<MrWhiteState, 'voteHistory'> & {
    eliminations: { round: number; playerId: string; role: string }[];
  };
  isHost: boolean;
  onSend: Send;
}) {
  const last = state.voteHistory.at(-1);
  const out = state.eliminations.at(-1);
  const tied = last && !last.eliminatedId;

  return (
    <>
      <AnimatePresence>
        <motion.div
          initial={{ scale: 0.85, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 220, damping: 18 }}
          className="glass rounded-3xl p-6 text-center"
        >
          {tied ? (
            <>
              <p className="text-5xl" aria-hidden>
                🤝
              </p>
              <p className="mt-3 text-xl font-black">Hoà phiếu</p>
              <p className="text-sm text-white/60">Không ai bị loại vòng này.</p>
            </>
          ) : (
            out && (
              <>
                <span className="text-5xl" aria-hidden>
                  {avatarOf(room, out.playerId)}
                </span>
                <p className="mt-3 flex items-center justify-center gap-2 text-xl font-black">
                  <Skull size={18} aria-hidden />
                  {nameOf(room, out.playerId)}
                </p>
                <p className="mt-1 text-sm text-white/60">bị loại và là</p>
                <p className="text-gradient mt-1 text-2xl font-black">{ROLE_LABEL[out.role]}</p>
                {/* The eliminated player's word stays secret. */}
              </>
            )
          )}
        </motion.div>
      </AnimatePresence>

      {isHost ? (
        <button
          type="button"
          onClick={() => onSend('game:next')}
          className="from-neon-purple to-neon-pink rounded-2xl bg-linear-to-r py-4 font-bold transition hover:brightness-115 active:scale-[0.98]"
        >
          Tiếp tục
        </button>
      ) : (
        <p className="text-center text-sm text-white/50">Đang chờ chủ phòng tiếp tục…</p>
      )}
    </>
  );
}

const ROLE_LABEL: Record<string, string> = {
  CIVILIAN: 'Dân thường',
  UNDERCOVER: 'Undercover',
  MR_WHITE: 'Mr. White',
  SPY: 'Điệp viên',
};

function GoldenGuess({ room, state, youId, onSend }: PlayProps) {
  const [guess, setGuess] = useState('');
  const isGuesser = state.goldenGuess?.playerId === youId;

  return (
    <>
      <div className="glass rounded-3xl p-6 text-center">
        <p className="text-5xl" aria-hidden>
          🎯
        </p>
        <p className="mt-3 text-xl font-black">
          {isGuesser ? 'Đoán từ của dân thường' : `${nameOf(room, state.goldenGuess!.playerId)} đang đoán`}
        </p>
        <p className="mt-1 text-sm text-white/60">
          Đoán đúng là Mr. White thắng cả ván.
        </p>
      </div>

      {isGuesser && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!guess.trim()) return;
            onSend('game:guess', { guess });
          }}
          className="flex gap-2"
        >
          <input
            value={guess}
            onChange={(event) => setGuess(event.target.value)}
            maxLength={64}
            autoComplete="off"
            placeholder="Từ bạn đoán"
            aria-label="Từ bạn đoán"
            className="bg-ink-900/70 focus:border-neon-purple flex-1 rounded-xl border border-white/10 px-4 py-3 outline-none placeholder:text-white/30"
          />
          <button
            type="submit"
            className="rounded-xl bg-linear-to-r from-amber-400 to-orange-600 px-5 font-bold transition hover:brightness-115 active:scale-95"
          >
            Đoán
          </button>
        </form>
      )}
    </>
  );
}
