'use client';

import { useEffect } from 'react';
import { motion } from 'motion/react';
import { X } from 'lucide-react';
import {
  BOARD,
  MAX_HOUSES,
  type MonopolyState,
  type RoomView,
  type Tile,
} from '@party/shared';
import { avatarOf, nameOf } from '../game/play';
import { GROUP_COLOR } from './board';

/**
 * Rent is read straight off the board constant rather than recomputed, so this
 * panel cannot drift from what the engine charges. The two rules the table does
 * not show — a doubled rent on an undeveloped monopoly, and railroad rent by how
 * many the owner holds — are stated in words for the same reason.
 */
const SPECIAL_COPY: Record<string, string> = {
  GO: 'Qua đây được nhận lương.',
  JAIL: 'Chỉ ghé thăm, trừ khi bạn bị đưa vào.',
  GO_TO_JAIL: 'Vào thẳng nhà tù, không qua Ô Xuất Phát.',
  FREE_PARKING: 'Không có gì xảy ra ở đây.',
  CHANCE: 'Rút một lá Cơ Hội.',
  CHEST: 'Rút một lá Khí Vận.',
};

function RentTable({ tile }: { tile: Tile }) {
  const labels = ['Không nhà', '1 nhà', '2 nhà', '3 nhà', '4 nhà', 'Khách sạn'];

  return (
    <ul className="flex flex-col gap-1 text-sm">
      {tile.rent!.map((rent, houses) => (
        <li key={houses} className="flex justify-between gap-3">
          <span className="text-white/60">{labels[houses]}</span>
          <span className="font-mono font-semibold">${rent}</span>
        </li>
      ))}
    </ul>
  );
}

export function TileSheet({
  room,
  state,
  index,
  onClose,
}: {
  room: RoomView;
  state: MonopolyState;
  index: number;
  onClose: () => void;
}) {
  const tile = BOARD[index];
  const holding = state.owned[index];

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    // A motion component, not a plain div: `AnimatePresence` tracks its direct
    // child, and with an unanimated wrapper it never learns the exit finished —
    // which leaves the sheet mounted and unclosable.
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      className="fixed inset-0 z-50 flex items-end justify-center"
    >
      <button
        type="button"
        aria-label="Đóng"
        onClick={onClose}
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
      />

      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label={tile.name}
        initial={{ y: '100%' }}
        animate={{ y: 0 }}
        exit={{ y: '100%' }}
        transition={{ type: 'spring', stiffness: 320, damping: 32 }}
        className="glass relative w-full max-w-md rounded-t-3xl p-5 pb-8"
      >
        <div className="mb-4 flex items-start gap-3">
          <span
            aria-hidden
            className={`mt-1 size-4 shrink-0 rounded ${tile.group ? GROUP_COLOR[tile.group] : 'bg-white/20'}`}
          />
          <div className="flex-1">
            <h3 className="text-lg font-black">{tile.name}</h3>
            {tile.price ? (
              <p className="text-sm text-white/55">Giá mua ${tile.price}</p>
            ) : tile.tax ? (
              <p className="text-sm text-white/55">Nộp ${tile.tax}</p>
            ) : null}
          </div>
          <button
            type="button"
            aria-label="Đóng"
            onClick={onClose}
            className="rounded-xl bg-white/5 p-2 text-white/50 transition hover:bg-white/10"
          >
            <X size={16} aria-hidden />
          </button>
        </div>

        <p className="mb-4 text-sm text-white/70">
          {holding ? (
            <span className="flex items-center gap-2">
              <span aria-hidden>{avatarOf(room, holding.ownerId)}</span>
              {nameOf(room, holding.ownerId)} đang sở hữu
              {holding.houses > 0 &&
                ` · ${holding.houses === MAX_HOUSES ? 'khách sạn' : `${holding.houses} nhà`}`}
            </span>
          ) : tile.price ? (
            'Chưa ai mua.'
          ) : (
            SPECIAL_COPY[tile.kind]
          )}
        </p>

        {tile.kind === 'PROPERTY' && (
          <>
            <RentTable tile={tile} />
            <p className="mt-3 text-xs text-white/45">
              Gom đủ cả nhóm màu thì tiền thuê khi chưa xây được nhân đôi. Mỗi nhà giá $
              {tile.houseCost}.
            </p>
          </>
        )}

        {tile.kind === 'RAILROAD' && (
          <p className="text-sm text-white/70">
            Tiền thuê $25 / $50 / $100 / $200 — tuỳ chủ sở hữu đang giữ 1, 2, 3 hay cả 4 nhà ga.
          </p>
        )}

        {tile.kind === 'UTILITY' && (
          <p className="text-sm text-white/70">
            Tiền thuê bằng tổng hai xúc xắc nhân 4, hoặc nhân 10 nếu chủ sở hữu giữ cả hai ô tiện
            ích.
          </p>
        )}
      </motion.div>
    </motion.div>
  );
}
