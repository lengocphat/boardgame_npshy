'use client';

import { motion, useReducedMotion } from 'motion/react';
import type { MonopolyState } from '@party/shared';

const SIZE = 34;
const HALF = SIZE / 2;

/**
 * Which cells of a 3x3 grid carry a pip, per face value.
 */
const PIPS: Record<number, readonly number[]> = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};

/** Where each face sits on the cube. Face 1 is front, 2 right, 3 back, 4 left. */
const FACE_TRANSFORM: Record<number, string> = {
  1: `translateZ(${HALF}px)`,
  2: `rotateY(90deg) translateZ(${HALF}px)`,
  3: `rotateY(180deg) translateZ(${HALF}px)`,
  4: `rotateY(-90deg) translateZ(${HALF}px)`,
  5: `rotateX(90deg) translateZ(${HALF}px)`,
  6: `rotateX(-90deg) translateZ(${HALF}px)`,
};

/**
 * The cube rotation that turns a given face towards the camera: the inverse of
 * where that face was placed. This is the whole trick — the server has already
 * decided the number, so the die tumbles freely and then settles on the face it
 * was always going to show. Simulating physics and hoping it lands right would
 * have to be a seeded replay, and would still disagree between devices.
 */
const SETTLE: Record<number, { rotateX: number; rotateY: number }> = {
  1: { rotateX: 0, rotateY: 0 },
  2: { rotateX: 0, rotateY: -90 },
  3: { rotateX: 0, rotateY: -180 },
  4: { rotateX: 0, rotateY: 90 },
  5: { rotateX: -90, rotateY: 0 },
  6: { rotateX: 90, rotateY: 0 },
};

function Face({ value }: { value: number }) {
  return (
    <span
      style={{ transform: FACE_TRANSFORM[value] }}
      className="absolute grid size-full grid-cols-3 grid-rows-3 place-items-center rounded-[6px] bg-white p-[3px] shadow-inner"
    >
      {Array.from({ length: 9 }, (_, cell) => (
        <span
          key={cell}
          className={`size-[5px] rounded-full ${
            PIPS[value].includes(cell) ? 'bg-slate-900' : 'bg-transparent'
          }`}
        />
      ))}
    </span>
  );
}

/**
 * One die. `spin` adds whole extra turns before it settles, and differs per die
 * so a pair does not tumble in lockstep.
 */
function Die({ value, spin, seq }: { value: number; spin: number; seq: number }) {
  const reduced = useReducedMotion();
  const settle = SETTLE[value];

  return (
    <div style={{ width: SIZE, height: SIZE, perspective: 420 }}>
      <motion.div
        // Keyed on the roll so an identical pair of numbers still re-tumbles.
        key={seq}
        style={{ transformStyle: 'preserve-3d', width: SIZE, height: SIZE }}
        className="relative"
        initial={
          reduced
            ? settle
            : { rotateX: settle.rotateX - 360 * spin, rotateY: settle.rotateY - 360 * spin - 90 }
        }
        animate={settle}
        transition={reduced ? { duration: 0 } : { duration: 0.9 + spin * 0.12, ease: [0.2, 0.7, 0.3, 1] }}
      >
        {[1, 2, 3, 4, 5, 6].map((face) => (
          <Face key={face} value={face} />
        ))}
      </motion.div>
    </div>
  );
}

export function Dice({ roll }: { roll: MonopolyState['lastRoll'] }) {
  if (!roll) {
    return <p className="text-xs font-semibold text-white/35">Chưa ai đổ</p>;
  }

  return (
    <div className="flex gap-2.5" aria-label={`Xúc xắc ${roll.dice[0]} và ${roll.dice[1]}`}>
      {roll.dice.map((value, i) => (
        <Die key={i} value={value} spin={2 + i} seq={roll.seq} />
      ))}
    </div>
  );
}
