/**
 * Cơ Hội and Khí Vận. Drawn at random rather than from a shuffled deck that
 * persists across the game — the odds are close enough and it keeps the
 * snapshot free of deck state.
 *
 * shortcut: no "go back 3 spaces" or "nearest railroad" cards, because a
 * backwards move is the one case where `to < from` stops meaning "passed GO".
 * Add them with an explicit `passGo: false` if the deck ever needs them.
 */

export type CardEffect =
  /** Positive collects from the bank, negative pays it. */
  | { kind: 'CASH'; amount: number }
  /** Advance to a tile, collecting salary if GO is passed on the way. */
  | { kind: 'MOVE'; tile: number }
  | { kind: 'JAIL' }
  /** Positive collects from every other player, negative pays each of them. */
  | { kind: 'EACH'; amount: number };

export interface Card {
  text: string;
  effect: CardEffect;
}

export const CHANCE: readonly Card[] = [
  { text: 'Tiến thẳng về Ô Xuất Phát.', effect: { kind: 'MOVE', tile: 0 } },
  { text: 'Vào tù. Không qua Ô Xuất Phát.', effect: { kind: 'JAIL' } },
  { text: 'Tiến tới Illinois Avenue.', effect: { kind: 'MOVE', tile: 24 } },
  { text: 'Tiến tới Boardwalk.', effect: { kind: 'MOVE', tile: 39 } },
  { text: 'Ngân hàng trả cổ tức: nhận $50.', effect: { kind: 'CASH', amount: 50 } },
  { text: 'Phí sửa đường: trả $100.', effect: { kind: 'CASH', amount: -100 } },
  { text: 'Trúng giải ô chữ: nhận $100.', effect: { kind: 'CASH', amount: 100 } },
  {
    text: 'Bạn được bầu làm chủ tịch hội đồng: trả mỗi người chơi $50.',
    effect: { kind: 'EACH', amount: -50 },
  },
];

export const CHEST: readonly Card[] = [
  { text: 'Về Ô Xuất Phát, nhận lương.', effect: { kind: 'MOVE', tile: 0 } },
  { text: 'Vào tù. Không qua Ô Xuất Phát.', effect: { kind: 'JAIL' } },
  { text: 'Lỗi ngân hàng có lợi cho bạn: nhận $200.', effect: { kind: 'CASH', amount: 200 } },
  { text: 'Viện phí: trả $100.', effect: { kind: 'CASH', amount: -100 } },
  { text: 'Học phí: trả $150.', effect: { kind: 'CASH', amount: -150 } },
  { text: 'Hoàn thuế thu nhập: nhận $20.', effect: { kind: 'CASH', amount: 20 } },
  { text: 'Bảo hiểm nhân thọ đáo hạn: nhận $100.', effect: { kind: 'CASH', amount: 100 } },
  {
    text: 'Sinh nhật bạn: mỗi người chơi tặng bạn $10.',
    effect: { kind: 'EACH', amount: 10 },
  },
];
