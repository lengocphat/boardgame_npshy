import { shuffle, type ReduceContext, type SetupInput, type SetupResult } from '../../../game';
import {
  BAIL,
  BOARD,
  GROUP_TILES,
  JAIL_TILE,
  MAX_HOUSES,
  RAILROAD_RENT,
  UTILITY_MULTIPLIER,
  type ColorGroup,
} from '../board';
import { CHANCE, CHEST, type Card } from '../cards';
import type {
  MonopolyAction,
  MonopolyEvent,
  MonopolyPhase,
  MonopolySecret,
  MonopolySettings,
  MonopolyState,
} from '../types';

const DOUBLES_TO_JAIL = 3;
const JAIL_TURNS = 3;
/** The feed is for the last few beats, not an audit — `game_actions` is that. */
const LOG_LIMIT = 40;

function deadlineFor(phase: MonopolyPhase, settings: MonopolySettings, now: Date): string | null {
  if (phase === 'GAME_OVER' || !settings.turnSeconds) return null;
  return new Date(now.getTime() + settings.turnSeconds * 1000).toISOString();
}

export function setup(
  input: SetupInput<MonopolySettings>,
): SetupResult<MonopolyState, MonopolySecret> {
  const { playerIds, settings, rng, now } = input;
  const order = shuffle(playerIds, rng);

  const cash: Record<string, number> = {};
  const position: Record<string, number> = {};
  const jail: Record<string, number | null> = {};
  for (const id of order) {
    cash[id] = settings.startingCash;
    position[id] = 0;
    jail[id] = null;
  }

  return {
    state: {
      phase: 'ROLL',
      round: 1,
      deadline: deadlineFor('ROLL', settings, now),
      order,
      alive: order.slice(),
      turnIndex: 0,
      doublesStreak: 0,
      cash,
      position,
      jail,
      owned: {},
      lastRoll: null,
      offer: null,
      log: [],
      ballot: { revote: false, candidates: null },
      scores: {},
      winner: null,
      startedAt: now.toISOString(),
      endedAt: null,
    },
    secrets: {},
  };
}

function currentId(state: MonopolyState): string {
  return state.order[state.turnIndex];
}

function note(state: MonopolyState, event: MonopolyEvent): MonopolyState {
  return { ...state, log: [...state.log, event].slice(-LOG_LIMIT) };
}

function credit(state: MonopolyState, id: string, amount: number): MonopolyState {
  return { ...state, cash: { ...state.cash, [id]: (state.cash[id] ?? 0) + amount } };
}

function tilesOwnedBy(state: MonopolyState, ownerId: string): number[] {
  return Object.keys(state.owned)
    .map(Number)
    .filter((t) => state.owned[t].ownerId === ownerId);
}

function countKind(state: MonopolyState, ownerId: string, kind: 'RAILROAD' | 'UTILITY'): number {
  return tilesOwnedBy(state, ownerId).filter((t) => BOARD[t].kind === kind).length;
}

function ownsGroup(state: MonopolyState, ownerId: string, group: ColorGroup): boolean {
  return GROUP_TILES[group].every((t) => state.owned[t]?.ownerId === ownerId);
}

/**
 * Hands over cash, or everything the payer has plus every deed when they cannot
 * cover it. A player who cannot pay is out: there is no mortgaging or forced
 * sale to raise the difference in this ruleset.
 */
function pay(
  state: MonopolyState,
  fromId: string,
  amount: number,
  toId: string | null,
): MonopolyState {
  const have = state.cash[fromId] ?? 0;
  const cash = { ...state.cash };

  if (have >= amount) {
    cash[fromId] = have - amount;
    if (toId) cash[toId] = (cash[toId] ?? 0) + amount;
    return { ...state, cash };
  }

  cash[fromId] = 0;
  if (toId) cash[toId] = (cash[toId] ?? 0) + have;

  const owned = { ...state.owned };
  for (const tile of tilesOwnedBy(state, fromId)) {
    if (toId) owned[tile] = { ...owned[tile], ownerId: toId };
    else delete owned[tile];
  }

  return note(
    { ...state, cash, owned, alive: state.alive.filter((id) => id !== fromId) },
    { kind: 'BANKRUPT', playerId: fromId, toId },
  );
}

function rentFor(state: MonopolyState, tileIndex: number, diceTotal: number): number {
  const tile = BOARD[tileIndex];
  const holding = state.owned[tileIndex];

  if (tile.kind === 'RAILROAD') {
    return RAILROAD_RENT[countKind(state, holding.ownerId, 'RAILROAD') - 1];
  }
  if (tile.kind === 'UTILITY') {
    return diceTotal * UTILITY_MULTIPLIER[countKind(state, holding.ownerId, 'UTILITY') - 1];
  }

  const rent = tile.rent![holding.houses];
  // An undeveloped monopoly pays double; once it is built on, the table applies.
  return holding.houses === 0 && ownsGroup(state, holding.ownerId, tile.group!) ? rent * 2 : rent;
}

/** Jail also clears the doubles streak, which is what denies the extra roll. */
function sendToJail(state: MonopolyState, id: string): MonopolyState {
  return note(
    {
      ...state,
      position: { ...state.position, [id]: JAIL_TILE },
      jail: { ...state.jail, [id]: 0 },
      doublesStreak: 0,
    },
    { kind: 'JAIL', playerId: id },
  );
}

function payBail(state: MonopolyState, id: string): MonopolyState {
  const paid = pay(state, id, BAIL, null);
  if (!paid.alive.includes(id)) return paid;
  return note({ ...paid, jail: { ...paid.jail, [id]: null } }, { kind: 'BAIL', playerId: id });
}

function drawCard(
  state: MonopolyState,
  settings: MonopolySettings,
  ctx: ReduceContext<MonopolySecret>,
  id: string,
  deck: 'CHANCE' | 'CHEST',
): MonopolyState {
  const cards: readonly Card[] = deck === 'CHANCE' ? CHANCE : CHEST;
  const card = cards[Math.floor(ctx.rng() * cards.length)];
  const { effect } = card;
  let next = note(state, { kind: 'CARD', playerId: id, deck, text: card.text });

  switch (effect.kind) {
    case 'CASH':
      return effect.amount >= 0
        ? credit(next, id, effect.amount)
        : pay(next, id, -effect.amount, null);
    case 'MOVE':
      return moveTo(next, settings, ctx, id, effect.tile);
    case 'JAIL':
      return sendToJail(next, id);
    case 'EACH':
      for (const other of next.alive.filter((o) => o !== id)) {
        next =
          effect.amount > 0
            ? pay(next, other, effect.amount, id)
            : pay(next, id, -effect.amount, other);
        // Paying the table dry stops the collection mid-way.
        if (!next.alive.includes(id)) break;
      }
      return next;
  }
}

function resolveTile(
  state: MonopolyState,
  settings: MonopolySettings,
  ctx: ReduceContext<MonopolySecret>,
  id: string,
  diceTotal: number,
): MonopolyState {
  const index = state.position[id];
  const tile = BOARD[index];

  switch (tile.kind) {
    case 'PROPERTY':
    case 'RAILROAD':
    case 'UTILITY': {
      const holding = state.owned[index];
      if (!holding) return { ...state, offer: { tile: index, price: tile.price! } };
      if (holding.ownerId === id) return state;
      const amount = rentFor(state, index, diceTotal);
      return pay(
        note(state, { kind: 'RENT', fromId: id, toId: holding.ownerId, tile: index, amount }),
        id,
        amount,
        holding.ownerId,
      );
    }

    case 'TAX':
      return pay(
        note(state, { kind: 'TAX', playerId: id, amount: tile.tax! }),
        id,
        tile.tax!,
        null,
      );

    case 'CHANCE':
    case 'CHEST':
      return drawCard(state, settings, ctx, id, tile.kind);

    case 'GO_TO_JAIL':
      return sendToJail(state, id);

    default:
      return state;
  }
}

/**
 * Moves a token forward and resolves where it lands. Forward-only, so landing on
 * or before the tile you left means GO was passed.
 */
function moveTo(
  state: MonopolyState,
  settings: MonopolySettings,
  ctx: ReduceContext<MonopolySecret>,
  id: string,
  to: number,
  diceTotal = 0,
): MonopolyState {
  const from = state.position[id];
  let next: MonopolyState = { ...state, position: { ...state.position, [id]: to } };

  if (to < from && settings.salary > 0) {
    next = note(credit(next, id, settings.salary), {
      kind: 'SALARY',
      playerId: id,
      amount: settings.salary,
    });
  }

  return resolveTile(next, settings, ctx, id, diceTotal);
}

function netWorth(state: MonopolyState, id: string): number {
  let total = state.cash[id] ?? 0;
  for (const tile of tilesOwnedBy(state, id)) {
    total += (BOARD[tile].price ?? 0) + state.owned[tile].houses * (BOARD[tile].houseCost ?? 0);
  }
  return total;
}

function finish(state: MonopolyState, ctx: ReduceContext<MonopolySecret>): MonopolyState {
  const scores: Record<string, number> = {};
  for (const id of state.order) scores[id] = netWorth(state, id);

  const standing = [...state.alive].sort((a, b) => scores[b] - scores[a]);

  return {
    ...state,
    phase: 'GAME_OVER',
    deadline: null,
    endedAt: ctx.now.toISOString(),
    offer: null,
    scores,
    winner: standing[0] ?? null,
  };
}

/** Next seat still in the game. `round` counts a pass through the whole table. */
function nextTurn(state: MonopolyState): { turnIndex: number; round: number } {
  let index = state.turnIndex;
  let round = state.round;

  for (let step = 0; step < state.order.length; step += 1) {
    index = (index + 1) % state.order.length;
    if (index === 0) round += 1;
    if (state.alive.includes(state.order[index])) return { turnIndex: index, round };
  }
  return { turnIndex: state.turnIndex, round };
}

function endTurn(
  state: MonopolyState,
  settings: MonopolySettings,
  ctx: ReduceContext<MonopolySecret>,
): MonopolyState {
  if (state.alive.length <= 1) return finish(state, ctx);

  const id = currentId(state);
  // Doubles earn another roll, unless they were the third or landed you in jail.
  if (state.doublesStreak > 0 && state.alive.includes(id) && state.jail[id] === null) {
    return { ...state, phase: 'ROLL', offer: null, deadline: deadlineFor('ROLL', settings, ctx.now) };
  }

  const { turnIndex, round } = nextTurn(state);
  if (settings.maxRounds > 0 && round > settings.maxRounds) return finish(state, ctx);

  return {
    ...state,
    phase: 'ROLL',
    offer: null,
    turnIndex,
    round,
    doublesStreak: 0,
    deadline: deadlineFor('ROLL', settings, ctx.now),
  };
}

function roll(
  state: MonopolyState,
  settings: MonopolySettings,
  ctx: ReduceContext<MonopolySecret>,
  id: string,
): MonopolyState {
  const dice: [number, number] = [
    Math.floor(ctx.rng() * 6) + 1,
    Math.floor(ctx.rng() * 6) + 1,
  ];
  const total = dice[0] + dice[1];
  const doubles = dice[0] === dice[1];

  const rolled = note(
    {
      ...state,
      phase: 'RESOLVE' as const,
      deadline: deadlineFor('RESOLVE', settings, ctx.now),
      lastRoll: { playerId: id, dice, seq: (state.lastRoll?.seq ?? 0) + 1 },
    },
    { kind: 'ROLL', playerId: id, dice },
  );

  const served = state.jail[id];
  if (served !== null) {
    if (doubles) {
      // Out on doubles, but the roll is used to move — it does not earn another.
      const freed = { ...rolled, jail: { ...rolled.jail, [id]: null }, doublesStreak: 0 };
      return moveTo(freed, settings, ctx, id, (JAIL_TILE + total) % BOARD.length, total);
    }
    if (served + 1 >= JAIL_TURNS) {
      const paid = payBail(rolled, id);
      if (!paid.alive.includes(id)) return paid;
      return moveTo(paid, settings, ctx, id, (JAIL_TILE + total) % BOARD.length, total);
    }
    return { ...rolled, jail: { ...rolled.jail, [id]: served + 1 } };
  }

  const doublesStreak = doubles ? state.doublesStreak + 1 : 0;
  if (doublesStreak >= DOUBLES_TO_JAIL) return sendToJail(rolled, id);

  return moveTo(
    { ...rolled, doublesStreak },
    settings,
    ctx,
    id,
    (state.position[id] + total) % BOARD.length,
    total,
  );
}

export function reduce(
  state: MonopolyState,
  action: MonopolyAction,
  settings: MonopolySettings,
  ctx: ReduceContext<MonopolySecret>,
): MonopolyState {
  if (state.phase === 'GAME_OVER') return state;

  switch (action.type) {
    case 'ROLL': {
      if (state.phase !== 'ROLL') return state;
      if (currentId(state) !== action.playerId) return state;
      return roll(state, settings, ctx, action.playerId);
    }

    case 'PAY_BAIL': {
      if (state.phase !== 'ROLL') return state;
      const id = action.playerId;
      if (currentId(state) !== id || state.jail[id] === null) return state;
      if ((state.cash[id] ?? 0) < BAIL) return state;
      return payBail(state, id);
    }

    case 'BUY': {
      if (state.phase !== 'RESOLVE' || !state.offer) return state;
      const id = action.playerId;
      if (currentId(state) !== id) return state;
      const { tile, price } = state.offer;
      if ((state.cash[id] ?? 0) < price) return state;
      return note(
        {
          ...state,
          offer: null,
          cash: { ...state.cash, [id]: state.cash[id] - price },
          owned: { ...state.owned, [tile]: { ownerId: id, houses: 0 } },
        },
        { kind: 'BUY', playerId: id, tile, price },
      );
    }

    // Allowed in either phase: building is a turn-long option, not a step.
    case 'BUILD': {
      const id = action.playerId;
      if (currentId(state) !== id) return state;

      const tile = BOARD[action.tile];
      const holding = state.owned[action.tile];
      if (!tile || tile.kind !== 'PROPERTY' || holding?.ownerId !== id) return state;
      if (!ownsGroup(state, id, tile.group!)) return state;

      const groupHouses = GROUP_TILES[tile.group!].map((t) => state.owned[t]?.houses ?? 0);
      const houses = action.sell ? holding.houses - 1 : holding.houses + 1;

      if (action.sell) {
        // Even build, in reverse: sell from the tallest first.
        if (holding.houses === 0 || holding.houses < Math.max(...groupHouses)) return state;
      } else {
        if (holding.houses >= MAX_HOUSES) return state;
        if (holding.houses > Math.min(...groupHouses)) return state;
        if ((state.cash[id] ?? 0) < tile.houseCost!) return state;
      }

      const delta = action.sell ? Math.floor(tile.houseCost! / 2) : -tile.houseCost!;
      return note(
        {
          ...state,
          cash: { ...state.cash, [id]: state.cash[id] + delta },
          owned: { ...state.owned, [action.tile]: { ...holding, houses } },
        },
        { kind: 'BUILD', playerId: id, tile: action.tile, houses },
      );
    }

    case 'ADVANCE': {
      // A deadline that passes in ROLL rolls for the player rather than stalling.
      if (state.phase === 'ROLL') {
        return roll(state, settings, ctx, currentId(state));
      }
      return endTurn(state, settings, ctx);
    }

    default:
      return state;
  }
}
