'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { AnimatePresence } from 'motion/react';
import { Dices, Hotel, Landmark, Volume2, VolumeX } from 'lucide-react';
import {
  BOARD,
  GROUP_TILES,
  MAX_HOUSES,
  type ColorGroup,
  type MonopolyEvent,
  type MonopolyState,
  type RoomView,
} from '@party/shared';
import {
  getMuted,
  getMutedOnServer,
  play,
  setMuted,
  subscribeMuted,
  type Cue,
} from '@/lib/sfx';
import { Timer, avatarOf, nameOf, type Send } from '../game/play';
import { Board, GROUP_COLOR } from './board';
import { TileSheet } from './tile-sheet';

/** Events worth a sound. The rest — a drawn card, a roll — are already noisy. */
const EVENT_CUE: Partial<Record<MonopolyEvent['kind'], Cue>> = {
  BUY: 'buy',
  SALARY: 'buy',
  BUILD: 'buy',
  RENT: 'rent',
  TAX: 'rent',
  JAIL: 'jail',
  BAIL: 'jail',
  BANKRUPT: 'bust',
};

function eventText(room: RoomView, event: MonopolyEvent): string {
  const who = (id: string) => nameOf(room, id);

  switch (event.kind) {
    case 'ROLL':
      return `${who(event.playerId)} đổ ${event.dice[0]} + ${event.dice[1]}`;
    case 'SALARY':
      return `${who(event.playerId)} qua Ô Xuất Phát, nhận $${event.amount}`;
    case 'BUY':
      return `${who(event.playerId)} mua ${BOARD[event.tile].name} — $${event.price}`;
    case 'RENT':
      return `${who(event.fromId)} trả ${who(event.toId)} $${event.amount} tiền thuê`;
    case 'TAX':
      return `${who(event.playerId)} nộp $${event.amount}`;
    case 'CARD':
      return `${who(event.playerId)}: ${event.text}`;
    case 'JAIL':
      return `${who(event.playerId)} vào tù`;
    case 'BAIL':
      return `${who(event.playerId)} nộp tiền bảo lãnh, ra tù`;
    case 'BUILD':
      return `${who(event.playerId)} — ${BOARD[event.tile].name}: ${
        event.houses === MAX_HOUSES ? 'khách sạn' : `${event.houses} nhà`
      }`;
    case 'BANKRUPT':
      return event.toId
        ? `${who(event.playerId)} phá sản, sổ đỏ về tay ${who(event.toId)}`
        : `${who(event.playerId)} phá sản`;
  }
}

/** Tiles the player may still build on: a whole colour group, under a hotel. */
function buildableGroups(state: MonopolyState, playerId: string): ColorGroup[] {
  return (Object.keys(GROUP_TILES) as ColorGroup[]).filter((group) =>
    GROUP_TILES[group].every((tile) => state.owned[tile]?.ownerId === playerId),
  );
}

export function MonopolyPlay({
  room,
  state,
  youId,
  onSend,
}: {
  room: RoomView;
  state: MonopolyState;
  youId: string;
  onSend: Send;
}) {
  const currentId = state.order[state.turnIndex];
  const yourTurn = currentId === youId;
  const inJail = state.jail[youId] !== null && state.jail[youId] !== undefined;
  const groups = buildableGroups(state, youId);
  const standingOn = BOARD[state.position[currentId]];

  const muted = useSyncExternalStore(subscribeMuted, getMuted, getMutedOnServer);
  const [inspecting, setInspecting] = useState<number | null>(null);

  const rollSeq = state.lastRoll?.seq ?? 0;
  useEffect(() => {
    if (rollSeq) play('roll');
  }, [rollSeq]);

  // Keyed on a serialised event rather than the array, so the effect depends on
  // a primitive and does not re-fire when an unrelated field of state changes.
  const latest = JSON.stringify(state.log.at(-1) ?? null);
  useEffect(() => {
    const event = JSON.parse(latest) as MonopolyEvent | null;
    const cue = event && EVENT_CUE[event.kind];
    if (cue) play(cue);
  }, [latest]);

  const move = (act: string, tile: number | null = null) => onSend('game:move', { act, tile });

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-4 px-5 py-6">
      <header className="relative text-center">
        <p className="text-sm text-white/55">Vòng {state.round}</p>
        <h2 className="text-xl font-black">
          {yourTurn ? 'Lượt của bạn' : `Lượt của ${nameOf(room, currentId)}`}
        </h2>
        <p className="text-sm text-white/55">
          {standingOn.name}
          {standingOn.price ? ` · $${standingOn.price}` : ''}
        </p>
        <Timer deadline={state.deadline} onExpire={() => onSend('game:advance')} />

        <button
          type="button"
          aria-label={muted ? 'Bật âm thanh' : 'Tắt âm thanh'}
          aria-pressed={muted}
          onClick={() => {
            setMuted(!muted);
            // Unmuting with no sound gives no feedback that it worked.
            if (muted) play('buy');
          }}
          className="absolute top-0 right-0 rounded-xl bg-white/5 p-2 text-white/50 transition hover:bg-white/10 hover:text-white/80"
        >
          {muted ? <VolumeX size={16} aria-hidden /> : <Volume2 size={16} aria-hidden />}
        </button>
      </header>

      <Board room={room} state={state} onSelect={setInspecting} />

      <AnimatePresence>
        {inspecting !== null && (
          <TileSheet
            room={room}
            state={state}
            index={inspecting}
            onClose={() => setInspecting(null)}
          />
        )}
      </AnimatePresence>

      <section className="glass rounded-2xl p-3">
        <ul className="flex flex-col gap-1.5">
          {state.order.map((id) => {
            const out = !state.alive.includes(id);
            return (
              <li
                key={id}
                className={`flex items-center gap-2 text-sm ${
                  out ? 'opacity-40' : id === currentId ? 'font-bold' : ''
                }`}
              >
                <span aria-hidden>{avatarOf(room, id)}</span>
                <span className="flex-1 truncate">{nameOf(room, id)}</span>
                {state.jail[id] !== null && !out && (
                  <span className="text-white/50" aria-label="Đang ở tù">
                    🚓
                  </span>
                )}
                <span className="font-mono">{out ? 'phá sản' : `$${state.cash[id]}`}</span>
              </li>
            );
          })}
        </ul>
      </section>

      {yourTurn && (
        <section className="flex flex-col gap-2">
          {state.phase === 'ROLL' && (
            <>
              <button
                type="button"
                onClick={() => move('ROLL')}
                className="from-neon-purple to-neon-pink flex items-center justify-center gap-2 rounded-2xl bg-linear-to-r py-4 text-lg font-black transition hover:brightness-115 active:scale-[0.98]"
              >
                <Dices size={20} aria-hidden />
                {inJail ? 'Đổ để ra tù' : 'Đổ xúc xắc'}
              </button>
              {inJail && (
                <button
                  type="button"
                  onClick={() => move('PAY_BAIL')}
                  className="glass rounded-2xl py-3 text-sm font-semibold text-white/75 transition hover:bg-white/10"
                >
                  Nộp $50 ra tù ngay
                </button>
              )}
            </>
          )}

          {state.phase === 'RESOLVE' && (
            <>
              {state.offer && (
                <button
                  type="button"
                  disabled={state.cash[youId] < state.offer.price}
                  onClick={() => move('BUY')}
                  className="from-neon-cyan to-neon-blue flex items-center justify-center gap-2 rounded-2xl bg-linear-to-r py-4 font-black transition enabled:hover:brightness-115 disabled:bg-none disabled:bg-white/5 disabled:text-white/35"
                >
                  <Landmark size={18} aria-hidden />
                  Mua {BOARD[state.offer.tile].name} — ${state.offer.price}
                </button>
              )}
              <button
                type="button"
                onClick={() => move('END_TURN')}
                className="glass rounded-2xl py-3.5 font-semibold transition hover:bg-white/10"
              >
                {state.offer ? 'Bỏ qua, kết thúc lượt' : 'Kết thúc lượt'}
              </button>
            </>
          )}
        </section>
      )}

      {yourTurn && groups.length > 0 && (
        <section className="glass rounded-2xl p-4">
          <h3 className="mb-2 flex items-center gap-2 text-sm font-bold">
            <Hotel size={16} aria-hidden />
            Xây nhà
          </h3>
          <ul className="flex flex-col gap-1.5">
            {groups.flatMap((group) =>
              GROUP_TILES[group].map((tile) => {
                const houses = state.owned[tile].houses;
                return (
                  <li key={tile} className="flex items-center gap-2 text-sm">
                    <span className={`size-3 shrink-0 rounded-sm ${GROUP_COLOR[group]}`} aria-hidden />
                    <span className="flex-1 truncate">{BOARD[tile].name}</span>
                    <span className="w-14 text-right font-mono text-xs text-white/55">
                      {houses === MAX_HOUSES ? 'Hotel' : `${houses} nhà`}
                    </span>
                    <button
                      type="button"
                      aria-label={`Bán nhà ở ${BOARD[tile].name}`}
                      disabled={houses === 0}
                      onClick={() => move('SELL', tile)}
                      className="size-7 rounded-lg bg-white/5 transition enabled:hover:bg-white/10 disabled:opacity-25"
                    >
                      −
                    </button>
                    <button
                      type="button"
                      aria-label={`Xây nhà ở ${BOARD[tile].name}`}
                      disabled={houses >= MAX_HOUSES || state.cash[youId] < BOARD[tile].houseCost!}
                      onClick={() => move('BUILD', tile)}
                      className="size-7 rounded-lg bg-white/5 transition enabled:hover:bg-white/10 disabled:opacity-25"
                    >
                      +
                    </button>
                  </li>
                );
              }),
            )}
          </ul>
          <p className="mt-2 text-xs text-white/40">
            Phải xây đều trong nhóm: mỗi ô chỉ được hơn ô thấp nhất đúng một nhà.
          </p>
        </section>
      )}

      {state.log.length > 0 && (
        <section className="glass rounded-2xl p-4">
          <h3 className="mb-2 text-sm font-bold">Diễn biến</h3>
          <ul className="flex flex-col gap-1 text-xs text-white/65">
            {state.log
              .slice(-8)
              .reverse()
              .map((event, i) => (
                <li key={`${state.log.length - i}`}>{eventText(room, event)}</li>
              ))}
          </ul>
        </section>
      )}
    </div>
  );
}
