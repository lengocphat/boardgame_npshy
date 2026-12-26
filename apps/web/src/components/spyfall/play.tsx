'use client';

import { useState } from 'react';
import { motion } from 'motion/react';
import { MapPin } from 'lucide-react';
import { SPYFALL_LOCATIONS, type RoomView, type SecretView, type SpyfallState } from '@party/shared';
import { Elimination, PeekWord, Timer, Voting, nameOf, type Send } from '../game/play';

const PHASE_TITLE: Record<string, string> = {
  DISCUSSION: 'Hỏi đáp',
  VOTING: 'Bỏ phiếu',
  ELIMINATION: 'Kết quả',
  GOLDEN_GUESS: 'Điệp viên đoán',
};

/**
 * The deck of locations, face up for everyone.
 *
 * That is the whole game: the spy can see the list too, so the questions have to
 * be specific enough to prove you know the place and vague enough not to name
 * it. `onPick` is set only while the unmasked spy is guessing.
 */
function LocationBoard({ onPick }: { onPick?: (location: string) => void }) {
  return (
    <ul className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
      {SPYFALL_LOCATIONS.map((location) => (
        <li key={location}>
          <button
            type="button"
            disabled={!onPick}
            onClick={() => onPick?.(location)}
            // The player's own location is never highlighted here: a phone
            // glanced at from across the table would give it away. Use the peek
            // toggle instead.
            aria-label={onPick ? `Đoán ${location}` : location}
            className={`w-full rounded-xl px-2 py-2 text-center text-xs font-semibold transition ${
              onPick ? 'glass hover:bg-white/15 active:scale-95' : 'bg-white/5 text-white/55'
            } disabled:cursor-default`}
          >
            {location}
          </button>
        </li>
      ))}
    </ul>
  );
}

export function SpyfallPlay({
  room,
  state,
  secret,
  youId,
  onSend,
}: {
  room: RoomView;
  state: SpyfallState;
  secret: SecretView | null;
  youId: string;
  onSend: Send;
}) {
  const isHost = room.hostId === youId;
  const alive = state.alive.includes(youId);
  const [guessed, setGuessed] = useState(false);
  const isGuesser = state.goldenGuess?.playerId === youId;

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-5 px-5 py-8">
      <header className="text-center">
        <h2 className="text-2xl font-black">{PHASE_TITLE[state.phase] ?? state.phase}</h2>
        <Timer deadline={state.deadline} onExpire={() => onSend('game:advance')} />
      </header>

      <PeekWord secret={secret} noun="địa điểm" blank="Bạn là Điệp viên — không ai cho bạn địa điểm" />

      {state.phase === 'DISCUSSION' && (
        <>
          <div className="glass rounded-3xl p-5 text-center">
            <p className="flex items-center justify-center gap-2 font-bold">
              <MapPin size={18} aria-hidden />
              Hỏi nhau về địa điểm
            </p>
            <p className="mt-1 text-sm text-white/55">
              Hỏi một người bất kỳ, họ trả lời rồi hỏi tiếp người khác. Đừng nói thẳng tên địa điểm —
              Điệp viên đang nghe.
            </p>
          </div>
          <LocationBoard />
        </>
      )}

      {state.phase === 'VOTING' && (
        <Voting room={room} state={state} youId={youId} alive={alive} onSend={onSend} />
      )}

      {state.phase === 'ELIMINATION' && (
        <Elimination room={room} state={state} isHost={isHost} onSend={onSend} />
      )}

      {state.phase === 'GOLDEN_GUESS' && (
        <>
          <motion.div
            initial={{ scale: 0.85, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            className="glass rounded-3xl p-6 text-center"
          >
            <p className="text-5xl" aria-hidden>
              🎯
            </p>
            <p className="mt-3 text-xl font-black">
              {isGuesser
                ? 'Bị lộ rồi — địa điểm là ở đâu?'
                : `${nameOf(room, state.goldenGuess!.playerId)} đang đoán địa điểm`}
            </p>
            <p className="mt-1 text-sm text-white/60">Đoán đúng là Điệp viên lật ngược cả ván.</p>
          </motion.div>

          {isGuesser && (
            <LocationBoard
              onPick={
                guessed
                  ? undefined
                  : (location) => {
                      setGuessed(true);
                      onSend('game:guess', { guess: location });
                    }
              }
            />
          )}
        </>
      )}

      {/* Escape hatch for a phase waiting on someone who will not answer — a
          closed tab, or a table that has stopped asking questions. */}
      {isHost && (state.phase === 'DISCUSSION' || state.phase === 'VOTING') && (
        <button
          type="button"
          onClick={() => onSend('game:next')}
          className="rounded-2xl bg-white/5 py-3 text-sm font-semibold text-white/55 transition hover:bg-white/10 hover:text-white/80"
        >
          {state.phase === 'VOTING' ? 'Chốt phiếu ngay' : 'Bỏ phiếu ngay'}
        </button>
      )}
    </div>
  );
}
