import { describe, expect, it } from 'vitest';
import type { ReduceContext } from '../../../game';
import { seededRng } from '../../mr-white/logic/engine';
import { defaultSettings } from '../config';
import type {
  MonopolyAction,
  MonopolySecret,
  MonopolySettings,
  MonopolyState,
} from '../types';
import { reduce, setup } from './engine';

const NOW = new Date('2026-01-01T00:00:00.000Z');
const SETTINGS = defaultSettings();
const PLAYERS = ['a', 'b', 'c'];

function fresh(settings: MonopolySettings = SETTINGS, players = PLAYERS): MonopolyState {
  return setup({ playerIds: players, settings, rng: seededRng(7), now: NOW }).state;
}

/** Scripted rng so a test can name the dice. Exhausted, it returns the low end. */
function ctxWith(values: number[]): ReduceContext<MonopolySecret> {
  let i = 0;
  return { secrets: {}, now: NOW, rng: () => values[i++] ?? 0 };
}

/** The rng value that `Math.floor(rng() * 6) + 1` turns into face `v`. */
const face = (v: number) => (v - 1) / 6;

function rollWith(
  state: MonopolyState,
  dice: [number, number],
  settings: MonopolySettings = SETTINGS,
): MonopolyState {
  return reduce(
    state,
    { type: 'ROLL', playerId: state.order[state.turnIndex] },
    settings,
    ctxWith([face(dice[0]), face(dice[1])]),
  );
}

function act(
  state: MonopolyState,
  action: MonopolyAction,
  settings: MonopolySettings = SETTINGS,
): MonopolyState {
  return reduce(state, action, settings, ctxWith([]));
}

describe('monopoly setup', () => {
  it('seats everyone on GO with the starting cash', () => {
    const state = fresh();
    expect(state.phase).toBe('ROLL');
    expect(state.alive).toHaveLength(3);
    for (const id of PLAYERS) {
      expect(state.cash[id]).toBe(SETTINGS.startingCash);
      expect(state.position[id]).toBe(0);
      expect(state.jail[id]).toBeNull();
    }
  });
});

describe('monopoly turns', () => {
  it('offers an unowned tile to whoever lands on it', () => {
    const state = rollWith(fresh(), [1, 2]);
    expect(state.phase).toBe('RESOLVE');
    expect(state.offer).toEqual({ tile: 3, price: 60 });
    expect(state.lastRoll).toMatchObject({ dice: [1, 2], seq: 1 });
  });

  it('pays salary for passing GO', () => {
    const base = fresh();
    const a = base.order[0];
    const state = rollWith({ ...base, position: { ...base.position, [a]: 38 } }, [1, 2]);

    expect(state.position[a]).toBe(1);
    expect(state.cash[a]).toBe(SETTINGS.startingCash + SETTINGS.salary);
    expect(state.log).toContainEqual({ kind: 'SALARY', playerId: a, amount: SETTINGS.salary });
  });

  it('charges double rent on an undeveloped monopoly', () => {
    const base = fresh();
    const [a, b] = base.order;
    const state = rollWith(
      {
        ...base,
        turnIndex: 1,
        owned: { 1: { ownerId: a, houses: 0 }, 3: { ownerId: a, houses: 0 } },
      },
      [1, 2],
    );

    // Baltic Avenue's base rent is 4; owning both browns doubles it.
    expect(state.cash[b]).toBe(SETTINGS.startingCash - 8);
    expect(state.cash[a]).toBe(SETTINGS.startingCash + 8);
  });

  it('jails a player on the third doubles and skips their extra roll', () => {
    let state = fresh();
    const a = state.order[0];

    for (let i = 0; i < 2; i += 1) {
      state = rollWith(state, [2, 2]);
      state = act(state, { type: 'ADVANCE' });
      expect(state.turnIndex).toBe(0);
      expect(state.phase).toBe('ROLL');
    }

    state = rollWith(state, [2, 2]);
    expect(state.jail[a]).toBe(0);
    expect(state.position[a]).toBe(10);
    expect(state.doublesStreak).toBe(0);

    state = act(state, { type: 'ADVANCE' });
    expect(state.turnIndex).toBe(1);
  });
});

describe('monopoly jail', () => {
  it('serves the sentence, then bails out on the third attempt', () => {
    const base = fresh();
    const a = base.order[0];
    const jailed = { ...base, position: { ...base.position, [a]: 10 } };

    const stuck = rollWith({ ...jailed, jail: { ...jailed.jail, [a]: 0 } }, [1, 2]);
    expect(stuck.jail[a]).toBe(1);
    expect(stuck.position[a]).toBe(10);

    const bailed = rollWith({ ...jailed, jail: { ...jailed.jail, [a]: 2 } }, [1, 2]);
    expect(bailed.jail[a]).toBeNull();
    expect(bailed.cash[a]).toBe(SETTINGS.startingCash - 50);
    expect(bailed.position[a]).toBe(13);
  });

  it('frees a player on doubles without granting another roll', () => {
    const base = fresh();
    const a = base.order[0];
    const state = rollWith(
      { ...base, position: { ...base.position, [a]: 10 }, jail: { ...base.jail, [a]: 0 } },
      [3, 3],
    );

    expect(state.jail[a]).toBeNull();
    expect(state.position[a]).toBe(16);
    expect(state.doublesStreak).toBe(0);
  });
});

describe('monopoly building', () => {
  it('refuses a second house until the rest of the group has one', () => {
    const base = fresh();
    const a = base.order[0];
    const owned = { 1: { ownerId: a, houses: 0 }, 3: { ownerId: a, houses: 0 } };

    const built = act({ ...base, owned }, { type: 'BUILD', playerId: a, tile: 1 });
    expect(built.owned[1].houses).toBe(1);
    expect(built.cash[a]).toBe(SETTINGS.startingCash - 50);

    const blocked = act(built, { type: 'BUILD', playerId: a, tile: 1 });
    expect(blocked.owned[1].houses).toBe(1);
  });

  it('refuses to build on a group the player does not own outright', () => {
    const base = fresh();
    const [a, b] = base.order;
    const owned = { 1: { ownerId: a, houses: 0 }, 3: { ownerId: b, houses: 0 } };

    const state = act({ ...base, owned }, { type: 'BUILD', playerId: a, tile: 1 });
    expect(state.owned[1].houses).toBe(0);
    expect(state.cash[a]).toBe(SETTINGS.startingCash);
  });
});

describe('monopoly endings', () => {
  it('hands every deed to the creditor when a player cannot pay', () => {
    const base = fresh();
    const [a, b] = base.order;
    const state = rollWith(
      {
        ...base,
        turnIndex: 1,
        owned: { 37: { ownerId: a, houses: 0 }, 39: { ownerId: a, houses: 0 } },
        cash: { ...base.cash, [b]: 10 },
        position: { ...base.position, [b]: 36 },
      },
      [1, 2],
    );

    expect(state.alive).not.toContain(b);
    expect(state.cash[b]).toBe(0);
    expect(state.cash[a]).toBe(SETTINGS.startingCash + 10);
    expect(state.owned[39].ownerId).toBe(a);
    expect(state.log.at(-1)).toMatchObject({ kind: 'BANKRUPT', playerId: b, toId: a });
  });

  it('crowns the richest once the round limit passes', () => {
    const settings = { ...SETTINGS, maxRounds: 1 };
    const base = fresh(settings, ['a', 'b']);
    const [first, second] = base.order;

    let state: MonopolyState = { ...base, cash: { ...base.cash, [second]: 9000 } };
    state = act({ ...state, phase: 'RESOLVE' }, { type: 'ADVANCE' }, settings);
    expect(state.phase).toBe('ROLL');
    expect(state.turnIndex).toBe(1);

    state = act({ ...state, phase: 'RESOLVE' }, { type: 'ADVANCE' }, settings);
    expect(state.phase).toBe('GAME_OVER');
    expect(state.winner).toBe(second);
    expect(state.scores[first]).toBe(SETTINGS.startingCash);
    expect(state.endedAt).toBe(NOW.toISOString());
  });

  it('ends the game when only one player is left standing', () => {
    const base = fresh();
    const [a] = base.order;
    const state = act({ ...base, phase: 'RESOLVE', alive: [a] }, { type: 'ADVANCE' });

    expect(state.phase).toBe('GAME_OVER');
    expect(state.winner).toBe(a);
  });
});
