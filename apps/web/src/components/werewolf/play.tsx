'use client';

import { useState } from 'react';
import { motion } from 'motion/react';
import { Eye, Moon, Shield, Skull, Sun, Target, Vote } from 'lucide-react';
import type {
  RoomView,
  SecretView,
  WerewolfPrivateView,
  WerewolfPublicState,
} from '@party/shared';
import { Timer, avatarOf, nameOf } from '../game/play';

type Send = (
  event: 'game:vote' | 'game:night-action' | 'game:advance' | 'game:next',
  payload?: unknown,
) => void;

interface Props {
  room: RoomView;
  state: WerewolfPublicState;
  /** This player's own slice of the night; null for a plain villager. */
  priv: WerewolfPrivateView | null;
  secret: SecretView | null;
  youId: string;
  onSend: Send;
}

const PHASE_TITLE: Record<string, string> = {
  NIGHT_GUARD: 'Bảo vệ thức giấc',
  NIGHT_WOLF: 'Sói đi săn',
  NIGHT_SEER: 'Tiên tri soi',
  NIGHT_WITCH: 'Phù thuỷ ra tay',
  DAY_ANNOUNCE: 'Trời sáng',
  DISCUSSION: 'Thảo luận',
  VOTING: 'Bỏ phiếu treo cổ',
  ELIMINATION: 'Kết quả',
  HUNTER_SHOT: 'Phát súng cuối',
};

const ROLE_LABEL: Record<string, string> = {
  VILLAGER: 'Dân làng',
  WEREWOLF: 'Sói',
  SEER: 'Tiên tri',
  HUNTER: 'Thợ săn',
  WITCH: 'Phù thuỷ',
  GUARD: 'Bảo vệ',
};

const CAUSE_LABEL: Record<string, string> = {
  WOLF: 'bị Sói cắn',
  POISON: 'trúng độc',
  VOTE: 'bị treo cổ',
  HUNTER: 'trúng đạn thợ săn',
};

const NIGHT_PHASES = ['NIGHT_GUARD', 'NIGHT_WOLF', 'NIGHT_SEER', 'NIGHT_WITCH'];

/** Which role acts in each night phase, and what act its tap sends. */
const ACTOR: Record<string, { role: string; act: string }> = {
  NIGHT_GUARD: { role: 'GUARD', act: 'GUARD' },
  NIGHT_WOLF: { role: 'WEREWOLF', act: 'WOLF' },
  NIGHT_SEER: { role: 'SEER', act: 'SEER' },
  NIGHT_WITCH: { role: 'WITCH', act: 'WITCH_POISON' },
};

/** A grid of living players to tap. */
function Targets({
  room,
  ids,
  disabled,
  onPick,
  picked,
}: {
  room: RoomView;
  ids: string[];
  disabled?: (id: string) => boolean;
  onPick: (id: string) => void;
  picked?: string | null;
}) {
  return (
    <ul className="grid grid-cols-2 gap-2">
      {ids.map((playerId) => (
        <li key={playerId}>
          <button
            type="button"
            disabled={disabled?.(playerId) ?? false}
            onClick={() => onPick(playerId)}
            className={`flex w-full flex-col items-center gap-1 rounded-2xl px-3 py-4 transition ${
              picked === playerId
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
  );
}

function Card({ children }: { children: React.ReactNode }) {
  return <div className="glass rounded-3xl p-5 text-center">{children}</div>;
}

export function WerewolfPlay({ room, state, priv, secret, youId, onSend }: Props) {
  const isHost = room.hostId === youId;
  const alive = state.alive.includes(youId);
  const night = NIGHT_PHASES.includes(state.phase);
  const actor = ACTOR[state.phase];
  const yourTurn = alive && actor !== undefined && secret?.role === actor.role;

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-5 px-5 py-8">
      <header className="text-center">
        <p className="flex items-center justify-center gap-1.5 text-xs tracking-widest text-white/45 uppercase">
          {night ? <Moon size={12} aria-hidden /> : <Sun size={12} aria-hidden />}
          Đêm {state.round}
        </p>
        <h2 className="text-2xl font-black">{PHASE_TITLE[state.phase] ?? state.phase}</h2>
        <Timer deadline={state.deadline} onExpire={() => onSend('game:advance')} />
      </header>

      {!alive && state.phase !== 'GAME_OVER' && (
        <p className="rounded-2xl bg-white/5 px-4 py-3 text-center text-sm text-white/55">
          Bạn đã chết. Hãy xem phần còn lại trong im lặng.
        </p>
      )}

      {night && !yourTurn && (
        <Card>
          <p className="text-5xl" aria-hidden>
            🌙
          </p>
          <p className="mt-3 font-bold">Cả làng đang ngủ</p>
          <p className="text-sm text-white/55">
            {state.phase === 'NIGHT_WOLF'
              ? `${state.nightProgress.cast}/${state.nightProgress.total} Sói đã chọn`
              : 'Nhắm mắt lại và chờ trời sáng.'}
          </p>
        </Card>
      )}

      {yourTurn && state.phase === 'NIGHT_GUARD' && (
        <>
          <Card>
            <p className="flex items-center justify-center gap-2 font-bold">
              <Shield size={18} aria-hidden />
              Che chở một người đêm nay
            </p>
            <p className="text-sm text-white/55">
              Không được chọn lại người bạn đã che đêm trước.
            </p>
          </Card>
          <Targets
            room={room}
            ids={state.alive}
            disabled={(id) => id === priv?.guard?.lastGuardedId}
            picked={priv?.guard?.guardedId ?? null}
            onPick={(targetId) => onSend('game:night-action', { act: 'GUARD', targetId })}
          />
        </>
      )}

      {yourTurn && state.phase === 'NIGHT_WOLF' && (
        <>
          <Card>
            <p className="font-bold">Bầy sói chọn con mồi</p>
            <p className="text-sm text-white/55">
              {(priv?.allies?.length ?? 0) > 0
                ? `Đồng đội: ${priv!.allies!.map((id) => nameOf(room, id)).join(', ')}`
                : 'Bạn là con sói duy nhất.'}
            </p>
            <p className="mt-1 text-sm text-white/55">
              {state.nightProgress.cast}/{state.nightProgress.total} đã chọn — nhiều phiếu nhất
              thì bị cắn.
            </p>
          </Card>
          <Targets
            room={room}
            ids={state.alive}
            disabled={(id) => id === youId || (priv?.allies ?? []).includes(id)}
            picked={priv?.wolfPicks?.[youId] ?? null}
            onPick={(targetId) => onSend('game:night-action', { act: 'WOLF', targetId })}
          />
        </>
      )}

      {yourTurn && state.phase === 'NIGHT_SEER' && (
        <>
          <Card>
            <p className="flex items-center justify-center gap-2 font-bold">
              <Eye size={18} aria-hidden />
              Soi một người
            </p>
            <p className="text-sm text-white/55">Bạn sẽ biết họ có phải Sói hay không.</p>
          </Card>
          <Targets
            room={room}
            ids={state.alive}
            disabled={(id) => id === youId}
            onPick={(targetId) => onSend('game:night-action', { act: 'SEER', targetId })}
          />
        </>
      )}

      {yourTurn && state.phase === 'NIGHT_WITCH' && (
        <Witch room={room} state={state} priv={priv} onSend={onSend} />
      )}

      {/* The seer's own notebook, readable on any phase. */}
      {secret?.role === 'SEER' && (priv?.peeks?.length ?? 0) > 0 && (
        <section>
          <p className="mb-2 text-xs font-semibold tracking-widest text-white/40 uppercase">
            Bạn đã soi
          </p>
          <ul className="flex flex-col gap-2">
            {priv!.peeks!.map((peek) => (
              <li
                key={`${peek.round}-${peek.targetId}`}
                className="flex items-center gap-3 rounded-2xl bg-white/5 px-4 py-2.5 text-sm"
              >
                <span className="text-xl" aria-hidden>
                  {avatarOf(room, peek.targetId)}
                </span>
                <span className="text-white/60">{nameOf(room, peek.targetId)}</span>
                <span
                  className={`ml-auto font-bold ${peek.isWolf ? 'text-red-300' : 'text-emerald-300'}`}
                >
                  {peek.isWolf ? 'là Sói' : 'không phải Sói'}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {state.phase === 'DAY_ANNOUNCE' && (
        <Card>
          {state.lastNight.length === 0 ? (
            <>
              <p className="text-5xl" aria-hidden>
                🌅
              </p>
              <p className="mt-3 text-xl font-black">Đêm qua bình yên</p>
              <p className="text-sm text-white/60">Không ai chết.</p>
            </>
          ) : (
            <>
              <p className="text-5xl" aria-hidden>
                ⚰️
              </p>
              <ul className="mt-3 flex flex-col gap-1">
                {state.lastNight.map((id) => {
                  const death = state.deaths.find((d) => d.playerId === id);
                  return (
                    <li key={id} className="text-xl font-black">
                      {nameOf(room, id)}{' '}
                      <span className="text-sm font-semibold text-white/55">
                        {CAUSE_LABEL[death?.cause ?? ''] ?? 'đã chết'} — {ROLE_LABEL[death?.role ?? '']}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </Card>
      )}

      {state.phase === 'DISCUSSION' && (
        <>
          <Card>
            <p className="font-bold">Thảo luận tự do</p>
            <p className="text-sm text-white/55">Ai đáng ngờ nhất? Nói chuyện trực tiếp với nhau.</p>
          </Card>
          <Deaths room={room} state={state} />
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
      )}

      {state.phase === 'VOTING' && (
        <Voting room={room} state={state} youId={youId} alive={alive} onSend={onSend} />
      )}

      {state.phase === 'ELIMINATION' && <Elimination room={room} state={state} />}

      {state.phase === 'HUNTER_SHOT' && (
        <>
          <Card>
            <p className="flex items-center justify-center gap-2 text-xl font-black">
              <Target size={20} aria-hidden />
              {state.pendingShooterId === youId
                ? 'Bắn theo một người'
                : `${nameOf(room, state.pendingShooterId ?? '')} là Thợ săn`}
            </p>
            <p className="mt-1 text-sm text-white/60">Thợ săn chết, và kéo theo một người.</p>
          </Card>
          {state.pendingShooterId === youId && (
            <Targets
              room={room}
              ids={state.alive}
              disabled={(id) => id === youId}
              onPick={(targetId) => onSend('game:night-action', { act: 'SHOOT', targetId })}
            />
          )}
        </>
      )}

      {/*
        Escape hatch for a phase waiting on someone who will not answer — a
        closed tab, or a disconnect. Without it a night with the timer turned
        off never ends.
      */}
      {isHost && (night || state.phase === 'VOTING' || state.phase === 'HUNTER_SHOT') && (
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

function Witch({
  room,
  state,
  priv,
  onSend,
}: {
  room: RoomView;
  state: WerewolfPublicState;
  priv: WerewolfPrivateView | null;
  onSend: Send;
}) {
  const [poisoning, setPoisoning] = useState(false);
  const victimId = priv?.victimId ?? null;
  const saveUsed = priv?.witch?.saveUsed ?? false;
  const poisonUsed = priv?.witch?.poisonUsed ?? false;

  if (poisoning) {
    return (
      <>
        <Card>
          <p className="font-bold">Đầu độc ai?</p>
          <p className="text-sm text-white/55">Bình độc chỉ dùng được một lần cả ván.</p>
        </Card>
        <Targets
          room={room}
          ids={state.alive}
          onPick={(targetId) => onSend('game:night-action', { act: 'WITCH_POISON', targetId })}
        />
        <button
          type="button"
          onClick={() => setPoisoning(false)}
          className="rounded-2xl bg-white/5 py-3 text-sm font-semibold text-white/55 hover:bg-white/10"
        >
          Quay lại
        </button>
      </>
    );
  }

  return (
    <>
      <Card>
        <p className="text-4xl" aria-hidden>
          🧪
        </p>
        <p className="mt-2 font-bold">
          {victimId ? `Sói đã cắn ${nameOf(room, victimId)}` : 'Đêm nay Sói không cắn ai'}
        </p>
        <p className="text-sm text-white/55">Mỗi đêm chỉ dùng được một bình.</p>
      </Card>

      <div className="flex flex-col gap-2">
        <button
          type="button"
          disabled={saveUsed || !victimId}
          onClick={() => onSend('game:night-action', { act: 'WITCH_SAVE', targetId: null })}
          className="rounded-2xl bg-linear-to-r from-emerald-500 to-teal-600 py-3.5 font-bold transition enabled:hover:brightness-115 disabled:bg-none disabled:bg-white/5 disabled:text-white/35"
        >
          {saveUsed ? 'Đã dùng bình cứu' : 'Cứu người bị cắn'}
        </button>
        <button
          type="button"
          disabled={poisonUsed}
          onClick={() => setPoisoning(true)}
          className="rounded-2xl bg-linear-to-r from-fuchsia-600 to-purple-700 py-3.5 font-bold transition enabled:hover:brightness-115 disabled:bg-none disabled:bg-white/5 disabled:text-white/35"
        >
          {poisonUsed ? 'Đã dùng bình độc' : 'Dùng bình độc'}
        </button>
        <button
          type="button"
          onClick={() => onSend('game:night-action', { act: 'WITCH_PASS', targetId: null })}
          className="glass rounded-2xl py-3 text-sm font-semibold text-white/70 hover:bg-white/10"
        >
          Không làm gì
        </button>
      </div>
    </>
  );
}

function Voting({
  room,
  state,
  youId,
  alive,
  onSend,
}: {
  room: RoomView;
  state: WerewolfPublicState;
  youId: string;
  alive: boolean;
  onSend: Send;
}) {
  // Keyed to the ballot, not the target: a revote keeps the phase at VOTING, so
  // this component is never remounted between the two.
  const ballotKey = `${state.round}:${state.ballot.revote}`;
  const [voted, setVoted] = useState<{ ballot: string; target: string } | null>(null);
  const hasVoted = voted?.ballot === ballotKey;
  const candidates = state.ballot.candidates ?? state.alive;

  return (
    <>
      <Card>
        <p className="flex items-center justify-center gap-2 font-bold">
          <Vote size={18} aria-hidden />
          {state.ballot.revote ? 'Bỏ phiếu lại' : 'Treo cổ ai?'}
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
      </Card>

      <Targets
        room={room}
        ids={candidates}
        disabled={(id) => !alive || id === youId || hasVoted}
        picked={hasVoted ? voted!.target : null}
        onPick={(targetId) => {
          setVoted({ ballot: ballotKey, target: targetId });
          onSend('game:vote', { targetId });
        }}
      />
      <Deaths room={room} state={state} />
    </>
  );
}

function Elimination({ room, state }: { room: RoomView; state: WerewolfPublicState }) {
  const last = state.voteHistory.at(-1);
  if (!last) return null;

  if (!last.eliminatedId) {
    return (
      <Card>
        <p className="text-5xl" aria-hidden>
          🤝
        </p>
        <p className="mt-3 text-xl font-black">Hoà phiếu</p>
        <p className="text-sm text-white/60">Không ai bị treo cổ vòng này.</p>
      </Card>
    );
  }

  const death = state.deaths.find((d) => d.playerId === last.eliminatedId);
  return (
    <Card>
      <span className="text-5xl" aria-hidden>
        {avatarOf(room, last.eliminatedId)}
      </span>
      <p className="mt-3 flex items-center justify-center gap-2 text-xl font-black">
        <Skull size={18} aria-hidden />
        {nameOf(room, last.eliminatedId)}
      </p>
      <p className="mt-1 text-sm text-white/60">bị treo cổ và là</p>
      <p className="text-gradient mt-1 text-2xl font-black">{ROLE_LABEL[death?.role ?? '']}</p>
    </Card>
  );
}

/** The graveyard, which is public: a dead player's role is turned face up. */
function Deaths({ room, state }: { room: RoomView; state: WerewolfPublicState }) {
  if (state.deaths.length === 0) return null;

  return (
    <section>
      <p className="mb-2 text-xs font-semibold tracking-widest text-white/40 uppercase">
        Đã chết
      </p>
      <ul className="flex flex-col gap-2">
        {state.deaths.map((death) => (
          <li
            key={death.playerId}
            className="flex items-center gap-3 rounded-2xl bg-white/5 px-4 py-2.5 text-sm"
          >
            <span className="text-xl grayscale" aria-hidden>
              {avatarOf(room, death.playerId)}
            </span>
            <span className="text-white/45 line-through">{nameOf(room, death.playerId)}</span>
            <span className="ml-auto text-white/60">
              {ROLE_LABEL[death.role]} · {CAUSE_LABEL[death.cause]}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function WerewolfResults({
  room,
  state,
  youId,
  onPlayAgain,
  onLeave,
}: {
  room: RoomView;
  state: WerewolfPublicState;
  youId: string;
  onPlayAgain: () => void;
  onLeave: () => void;
}) {
  const wolvesWon = state.winner === 'WEREWOLF';
  const isHost = room.hostId === youId;

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-5 px-5 py-10">
      <motion.div
        initial={{ scale: 0.85, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 200, damping: 18 }}
        className="glass rounded-3xl p-6 text-center"
      >
        <p className="text-6xl" aria-hidden>
          {wolvesWon ? '🐺' : '🏡'}
        </p>
        <h2 className="text-gradient mt-3 text-3xl font-black">
          {wolvesWon ? 'Phe Sói thắng' : 'Phe Dân thắng'}
        </h2>
      </motion.div>

      <section className="glass rounded-3xl p-5">
        <h3 className="mb-3 font-bold">Vai của cả làng</h3>
        <ul className="flex flex-col gap-2 text-sm">
          {state.order.map((id) => {
            const role = state.revealedRoles[id];
            const dead = !state.alive.includes(id);
            return (
              <li key={id} className="flex items-center gap-3 rounded-2xl bg-white/5 px-4 py-2.5">
                <span className={`text-xl ${dead ? 'grayscale' : ''}`} aria-hidden>
                  {avatarOf(room, id)}
                </span>
                <span className={`flex-1 truncate ${dead ? 'text-white/45 line-through' : ''}`}>
                  {nameOf(room, id)}
                </span>
                <span className={role === 'WEREWOLF' ? 'font-bold text-red-300' : 'text-white/65'}>
                  {ROLE_LABEL[role] ?? '—'}
                </span>
              </li>
            );
          })}
        </ul>
      </section>

      <div className="flex gap-3">
        {isHost && (
          <button
            type="button"
            onClick={onPlayAgain}
            className="from-neon-purple to-neon-pink flex-1 rounded-2xl bg-linear-to-r py-4 font-bold transition hover:brightness-115 active:scale-[0.98]"
          >
            Chơi ván mới
          </button>
        )}
        <button
          type="button"
          onClick={onLeave}
          className="glass rounded-2xl px-6 py-4 font-semibold text-white/75 transition hover:bg-white/10"
        >
          Rời phòng
        </button>
      </div>
    </div>
  );
}
