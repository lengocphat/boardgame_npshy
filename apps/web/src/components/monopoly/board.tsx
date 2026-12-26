'use client';

import { useEffect, useRef } from 'react';
import { animate, motion, useMotionValue, useReducedMotion } from 'motion/react';
import { BOARD, MAX_HOUSES, type ColorGroup, type MonopolyState, type RoomView } from '@party/shared';
import { avatarOf } from '../game/play';
import { Dice } from './dice';

/** Literal classes so Tailwind emits them; a computed name would be stripped. */
export const GROUP_COLOR: Record<ColorGroup, string> = {
  BROWN: 'bg-amber-800',
  LIGHT_BLUE: 'bg-sky-400',
  PINK: 'bg-pink-500',
  ORANGE: 'bg-orange-500',
  RED: 'bg-red-600',
  YELLOW: 'bg-yellow-400',
  GREEN: 'bg-green-600',
  DARK_BLUE: 'bg-blue-700',
};

/**
 * One colour per seat, so a deed on the board and the token standing on it read
 * as the same person without a legend. Indexed by seat, not by player id, so it
 * is stable for a whole game.
 */
const SEAT = [
  { ring: 'ring-rose-400', bg: 'bg-rose-400' },
  { ring: 'ring-sky-400', bg: 'bg-sky-400' },
  { ring: 'ring-amber-300', bg: 'bg-amber-300' },
  { ring: 'ring-emerald-400', bg: 'bg-emerald-400' },
  { ring: 'ring-fuchsia-400', bg: 'bg-fuchsia-400' },
  { ring: 'ring-orange-400', bg: 'bg-orange-400' },
];

const SPECIAL_EMOJI: Record<string, string> = {
  GO: '🏁',
  JAIL: '🚓',
  GO_TO_JAIL: '👮',
  FREE_PARKING: '🅿️',
  TAX: '💸',
  CHANCE: '❓',
  CHEST: '🎁',
  RAILROAD: '🚂',
  UTILITY: '💡',
};

const SIDE = 11;

/**
 * Where tile `index` sits on an 11x11 grid: GO at the bottom right, then
 * anticlockwise. One formula rather than 40 hand-placed cells.
 */
function cellAt(index: number): { gridRow: number; gridColumn: number } {
  if (index <= 10) return { gridRow: SIDE, gridColumn: SIDE - index };
  if (index <= 20) return { gridRow: 2 * SIDE - 1 - index, gridColumn: 1 };
  if (index <= 30) return { gridRow: 1, gridColumn: index - 19 };
  return { gridRow: index - 29, gridColumn: SIDE };
}

/** The same cell as a percentage of the board, for the token layer above it. */
function centreOf(index: number): { left: string; top: string } {
  const { gridRow, gridColumn } = cellAt(index);
  return {
    left: `${((gridColumn - 0.5) / SIDE) * 100}%`,
    top: `${((gridRow - 0.5) / SIDE) * 100}%`,
  };
}

/**
 * One player's piece, walking tile by tile when it moves a dice-sized distance.
 *
 * The hop path is derived from where the token was on the previous render
 * rather than from `lastRoll`, because a Chance card can move a player who did
 * not roll that distance. Anything longer than two dice — a trip to jail — is a
 * teleport, and springs straight there instead of pretending to walk past GO.
 */
function Token({
  index,
  emoji,
  ring,
  offset,
  dimmed,
}: {
  index: number;
  emoji: string;
  ring: string;
  /** Pixels sideways, so several pieces on one tile do not stack exactly. */
  offset: number;
  dimmed: boolean;
}) {
  const reduced = useReducedMotion();
  const start = centreOf(index);
  const left = useMotionValue(start.left);
  const top = useMotionValue(start.top);

  // The previous tile is read inside the effect, never during render: motion
  // values live outside React's render cycle, which is exactly what lets the
  // walk be driven from a ref without the component reading one to draw itself.
  const previous = useRef(index);
  useEffect(() => {
    const from = previous.current;
    previous.current = index;
    if (from === index) return;

    const steps = (index - from + BOARD.length) % BOARD.length;
    const walk = !reduced && steps <= 12;

    if (walk) {
      const frames = Array.from({ length: steps + 1 }, (_, i) =>
        centreOf((from + i) % BOARD.length),
      );
      const options = { duration: Math.min(1, steps * 0.11), ease: 'linear' } as const;
      animate(left, frames.map((f) => f.left), options);
      animate(top, frames.map((f) => f.top), options);
      return;
    }

    // Jail, or a card that threw the piece across the board: springing there
    // beats walking it past GO it never passed.
    const to = centreOf(index);
    const options = reduced
      ? { duration: 0 }
      : ({ type: 'spring', stiffness: 220, damping: 22 } as const);
    animate(left, to.left, options);
    animate(top, to.top, options);
  }, [index, left, top, reduced]);

  return (
    <motion.div
      style={{ left, top }}
      className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-1/2"
    >
      <span
        style={{ transform: `translateX(${offset}px)` }}
        className={`flex size-[18px] items-center justify-center rounded-full bg-slate-900/90 text-[11px] ring-2 ${ring} ${
          dimmed ? 'opacity-35 grayscale' : 'shadow-lg'
        }`}
      >
        {emoji}
      </span>
    </motion.div>
  );
}

export function Board({
  room,
  state,
  onSelect,
}: {
  room: RoomView;
  state: MonopolyState;
  onSelect: (index: number) => void;
}) {
  const seatOf = (id: string) => SEAT[state.order.indexOf(id) % SEAT.length];

  return (
    <div className="relative aspect-square w-full">
      <div className="grid size-full grid-cols-11 grid-rows-11 gap-px rounded-2xl bg-white/5 p-1">
        {BOARD.map((tile, index) => {
          const holding = state.owned[index];

          return (
            <button
              key={index}
              type="button"
              style={cellAt(index)}
              // The tile is far too small for a label, so its name, price and
              // rent table live one tap away rather than in a hover title no
              // phone can show.
              aria-label={tile.price ? `${tile.name} — $${tile.price}` : tile.name}
              onClick={() => onSelect(index)}
              className={`relative flex items-center justify-center overflow-hidden rounded-[3px] text-[9px] leading-none transition hover:brightness-125 focus-visible:ring-2 focus-visible:ring-white ${
                tile.group ? GROUP_COLOR[tile.group] : 'bg-white/10'
              }`}
            >
              {!tile.group && <span aria-hidden>{SPECIAL_EMOJI[tile.kind]}</span>}

              {/* The owner's seat colour, as a stripe rather than a full ring:
                  a ring would be hidden under whoever is standing on the tile. */}
              {holding && (
                <span
                  className={`absolute inset-x-0 top-0 h-[3px] ${seatOf(holding.ownerId).bg}`}
                />
              )}
              {holding && holding.houses > 0 && (
                <span className="absolute right-0.5 bottom-0 font-bold text-white drop-shadow">
                  {holding.houses === MAX_HOUSES ? 'H' : holding.houses}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {state.order.map((id) => {
        const sharing = state.order.filter((other) => state.position[other] === state.position[id]);
        const slot = sharing.indexOf(id);

        return (
          <Token
            key={id}
            index={state.position[id]}
            emoji={avatarOf(room, id)}
            ring={seatOf(id).ring}
            offset={(slot - (sharing.length - 1) / 2) * 9}
            dimmed={!state.alive.includes(id)}
          />
        );
      })}

      {/* The middle of the board is the only place the dice can live without
          pushing the grid around as they change. */}
      <div className="pointer-events-none absolute inset-[27%] flex items-center justify-center">
        <Dice roll={state.lastRoll} />
      </div>
    </div>
  );
}
