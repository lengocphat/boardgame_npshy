import { describe, expect, it } from 'vitest';
import type { Rng } from '../../../game';
import { werewolf } from '../index';
import { defaultSettings, validateSettings } from '../config';
import type {
  NightAct,
  WerewolfAction,
  WerewolfPublicState,
  WerewolfRole,
  WerewolfSecret,
  WerewolfSettings,
  WerewolfState,
} from '../types';
import { checkWinner, reduce, setup } from './engine';

const NOW = new Date('2026-01-01T00:00:00.000Z');

/** Deterministic, so a tie among wolves resolves the same way every run. */
function seeded(seed: number): Rng {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

/** A full table with one of every role, plus however many villagers are left. */
function start(playerCount = 6, over: Partial<WerewolfSettings> = {}, seed = 7) {
  const playerIds = Array.from({ length: playerCount }, (_, i) => `p${i + 1}`);
  const settings: WerewolfSettings = {
    ...defaultSettings(playerCount),
    roles: { WEREWOLF: 1, SEER: 1, GUARD: 1, WITCH: 1, HUNTER: 1 },
    ...over,
  };
  const { state, secrets } = setup({ playerIds, settings, rng: seeded(seed), now: NOW });
  const ctx = { secrets, now: NOW, rng: seeded(seed + 1) };

  const run = (s: WerewolfState, action: WerewolfAction) => reduce(s, action, settings, ctx);
  const who = (role: WerewolfRole) => Object.keys(secrets).filter((id) => secrets[id].role === role);
  const one = (role: WerewolfRole) => who(role)[0];

  /** Everyone acknowledges their card, which opens the first night. */
  const begin = () => {
    let s = state;
    for (const id of s.order) s = run(s, { type: 'CONFIRM_REVEAL', playerId: id });
    return s;
  };

  return { state, secrets, settings, ctx, run, who, one, begin, playerIds };
}

function act(
  table: ReturnType<typeof start>,
  s: WerewolfState,
  playerId: string,
  act: NightAct,
  targetId: string | null = null,
): WerewolfState {
  return table.run(s, { type: 'NIGHT_ACT', playerId, act, targetId });
}

/** Everyone alive votes for `target`. */
function unanimous(state: WerewolfState, target: string): Record<string, string> {
  const votes: Record<string, string> = {};
  for (const id of state.alive) if (id !== target) votes[id] = target;
  return votes;
}

describe('setup', () => {
  it('deals exactly the configured roles and fills the rest with villagers', () => {
    const table = start(8);
    expect(table.who('WEREWOLF')).toHaveLength(1);
    expect(table.who('SEER')).toHaveLength(1);
    expect(table.who('VILLAGER')).toHaveLength(3);
    expect(table.state.phase).toBe('ROLE_REVEAL');
  });

  it('opens the night once everyone has seen their card', () => {
    const table = start();
    expect(table.begin().phase).toBe('NIGHT_GUARD');
  });
});

describe('the night', () => {
  it('kills the wolves’ victim at dawn', () => {
    const table = start();
    const victim = table.who('VILLAGER')[0];

    let s = table.begin();
    s = act(table, s, table.one('GUARD'), 'GUARD', table.one('SEER'));
    expect(s.phase).toBe('NIGHT_WOLF');
    s = act(table, s, table.one('WEREWOLF'), 'WOLF', victim);
    s = act(table, s, table.one('SEER'), 'SEER', table.one('WEREWOLF'));
    s = act(table, s, table.one('WITCH'), 'WITCH_PASS');

    expect(s.phase).toBe('DAY_ANNOUNCE');
    expect(s.alive).not.toContain(victim);
    expect(s.lastNight).toEqual([victim]);
    expect(s.deaths.at(-1)).toMatchObject({ playerId: victim, cause: 'WOLF' });
  });

  it('lets the guard block the bite', () => {
    const table = start();
    const victim = table.who('VILLAGER')[0];

    let s = table.begin();
    s = act(table, s, table.one('GUARD'), 'GUARD', victim);
    s = act(table, s, table.one('WEREWOLF'), 'WOLF', victim);
    s = act(table, s, table.one('SEER'), 'SEER', table.one('WEREWOLF'));
    s = act(table, s, table.one('WITCH'), 'WITCH_PASS');

    expect(s.alive).toContain(victim);
    expect(s.lastNight).toEqual([]);
  });

  it('refuses to guard the same player two nights running', () => {
    const table = start(9);
    const villagers = table.who('VILLAGER');
    const guard = table.one('GUARD');

    let s = table.begin();
    s = act(table, s, guard, 'GUARD', villagers[0]);
    s = act(table, s, table.one('WEREWOLF'), 'WOLF', table.one('SEER'));
    s = act(table, s, table.one('SEER'), 'SEER', table.one('WEREWOLF'));
    s = act(table, s, table.one('WITCH'), 'WITCH_PASS');
    // Through the day without hanging anyone, back to the next night.
    s = table.run(s, { type: 'ADVANCE' });
    s = table.run(s, { type: 'ADVANCE' });
    s = table.run(s, { type: 'CLOSE_BALLOT', votes: {} });
    s = table.run(s, { type: 'ADVANCE' });
    expect(s.phase).toBe('NIGHT_GUARD');

    const repeated = act(table, s, guard, 'GUARD', villagers[0]);
    expect(repeated).toBe(s);
    expect(act(table, s, guard, 'GUARD', villagers[1]).phase).toBe('NIGHT_WOLF');
  });

  it('lets the witch save the victim, once', () => {
    const table = start();
    const victim = table.who('VILLAGER')[0];

    let s = table.begin();
    s = act(table, s, table.one('GUARD'), 'GUARD', table.one('GUARD'));
    s = act(table, s, table.one('WEREWOLF'), 'WOLF', victim);
    s = act(table, s, table.one('SEER'), 'SEER', table.one('WEREWOLF'));
    expect(s.phase).toBe('NIGHT_WITCH');
    s = act(table, s, table.one('WITCH'), 'WITCH_SAVE');

    expect(s.alive).toContain(victim);
    expect(s.night.witchSaveUsed).toBe(true);
  });

  it('lets the witch poison someone, who dies alongside the bite', () => {
    const table = start(9);
    const [bitten, poisoned] = table.who('VILLAGER');

    let s = table.begin();
    s = act(table, s, table.one('GUARD'), 'GUARD', table.one('GUARD'));
    s = act(table, s, table.one('WEREWOLF'), 'WOLF', bitten);
    s = act(table, s, table.one('SEER'), 'SEER', table.one('WEREWOLF'));
    s = act(table, s, table.one('WITCH'), 'WITCH_POISON', poisoned);

    expect(s.alive).not.toContain(bitten);
    expect(s.alive).not.toContain(poisoned);
    expect(s.deaths.find((d) => d.playerId === poisoned)?.cause).toBe('POISON');
  });

  it('records what the seer saw, and only that', () => {
    const table = start();

    let s = table.begin();
    s = act(table, s, table.one('GUARD'), 'GUARD', table.one('GUARD'));
    s = act(table, s, table.one('WEREWOLF'), 'WOLF', table.who('VILLAGER')[0]);
    s = act(table, s, table.one('SEER'), 'SEER', table.one('WEREWOLF'));

    expect(s.night.seerPeeks).toEqual([
      { round: 1, targetId: table.one('WEREWOLF'), isWolf: true },
    ]);
  });

  it('skips a night phase whose role is not in the game', () => {
    const table = start(6, { roles: { WEREWOLF: 1, SEER: 1, GUARD: 0, WITCH: 0, HUNTER: 0 } });
    expect(table.begin().phase).toBe('NIGHT_WOLF');
  });

  it('counts a tied wolf vote down to one victim', () => {
    const table = start(8, { roles: { WEREWOLF: 2, SEER: 1, GUARD: 0, WITCH: 0, HUNTER: 0 } });
    const [a, b] = table.who('WEREWOLF');
    const targets = table.who('VILLAGER');

    let s = table.begin();
    s = act(table, s, a, 'WOLF', targets[0]);
    expect(s.phase).toBe('NIGHT_WOLF');
    expect(s.nightProgress).toEqual({ cast: 1, total: 2 });
    s = act(table, s, b, 'WOLF', targets[1]);

    expect(s.phase).toBe('NIGHT_SEER');
    expect([targets[0], targets[1]]).toContain(s.night.victimId);
  });
});

describe('the day', () => {
  it('hangs the player with the most votes and turns their card face up', () => {
    const table = start();
    const wolf = table.one('WEREWOLF');

    let s = table.begin();
    s = table.run(s, { type: 'ADVANCE' }); // nobody guards
    s = table.run(s, { type: 'ADVANCE' }); // nobody is bitten
    s = table.run(s, { type: 'ADVANCE' }); // seer sleeps through it
    s = table.run(s, { type: 'ADVANCE' }); // witch too
    expect(s.phase).toBe('DAY_ANNOUNCE');

    s = table.run(s, { type: 'ADVANCE' });
    expect(s.phase).toBe('DISCUSSION');
    s = table.run(s, { type: 'ADVANCE' });
    expect(s.phase).toBe('VOTING');

    s = table.run(s, { type: 'CLOSE_BALLOT', votes: unanimous(s, wolf) });
    expect(s.phase).toBe('ELIMINATION');
    expect(s.deaths.at(-1)).toMatchObject({ playerId: wolf, cause: 'VOTE', role: 'WEREWOLF' });
  });

  it('gives the hunter a shot when he is hanged', () => {
    const table = start();
    const hunter = table.one('HUNTER');

    let s = table.begin();
    for (let i = 0; i < 6; i += 1) s = table.run(s, { type: 'ADVANCE' });
    expect(s.phase).toBe('VOTING');

    s = table.run(s, { type: 'CLOSE_BALLOT', votes: unanimous(s, hunter) });
    s = table.run(s, { type: 'ADVANCE' });
    expect(s.phase).toBe('HUNTER_SHOT');
    expect(s.pendingShooterId).toBe(hunter);

    const victim = table.who('VILLAGER')[0];
    s = act(table, s, hunter, 'SHOOT', victim);
    expect(s.alive).not.toContain(victim);
    expect(s.deaths.find((d) => d.playerId === victim)?.cause).toBe('HUNTER');
  });

  it('denies the shot to a hunter killed by poison', () => {
    const table = start();
    const hunter = table.one('HUNTER');

    let s = table.begin();
    s = act(table, s, table.one('GUARD'), 'GUARD', table.one('GUARD'));
    s = act(table, s, table.one('WEREWOLF'), 'WOLF', table.who('VILLAGER')[0]);
    s = act(table, s, table.one('SEER'), 'SEER', table.one('WEREWOLF'));
    s = act(table, s, table.one('WITCH'), 'WITCH_POISON', hunter);

    expect(s.alive).not.toContain(hunter);
    s = table.run(s, { type: 'ADVANCE' });
    expect(s.phase).not.toBe('HUNTER_SHOT');
  });
});

describe('victory', () => {
  const secretsOf = (roles: WerewolfRole[]): Record<string, WerewolfSecret> =>
    Object.fromEntries(roles.map((role, i) => [`p${i + 1}`, { role, word: null }]));

  it('gives it to the village once the last wolf is out', () => {
    const secrets = secretsOf(['WEREWOLF', 'VILLAGER', 'SEER']);
    expect(checkWinner(['p2', 'p3'], secrets)).toBe('VILLAGE');
  });

  it('gives it to the wolves once they match the village', () => {
    const secrets = secretsOf(['WEREWOLF', 'WEREWOLF', 'VILLAGER', 'SEER', 'HUNTER']);
    expect(checkWinner(['p1', 'p2', 'p3', 'p4', 'p5'], secrets)).toBeNull();
    expect(checkWinner(['p1', 'p2', 'p3', 'p4'], secrets)).toBe('WEREWOLF');
  });

  it('ends the game and reveals every role', () => {
    const table = start(6, { roles: { WEREWOLF: 1, SEER: 1, GUARD: 0, WITCH: 0, HUNTER: 0 } });
    const wolf = table.one('WEREWOLF');

    let s = table.begin();
    s = act(table, s, wolf, 'WOLF', table.who('VILLAGER')[0]);
    s = table.run(s, { type: 'ADVANCE' }); // seer sleeps
    s = table.run(s, { type: 'ADVANCE' }); // morning
    s = table.run(s, { type: 'ADVANCE' }); // discussion
    s = table.run(s, { type: 'CLOSE_BALLOT', votes: unanimous(s, wolf) });
    s = table.run(s, { type: 'ADVANCE' });

    expect(s.phase).toBe('GAME_OVER');
    expect(s.winner).toBe('VILLAGE');
    expect(Object.keys(s.revealedRoles)).toHaveLength(6);
    expect(s.scores[wolf]).toBe(0);
  });
});

describe('what leaves the server', () => {
  it('strips the night from the broadcast snapshot', () => {
    const table = start();

    let s = table.begin();
    s = act(table, s, table.one('GUARD'), 'GUARD', table.one('SEER'));
    s = act(table, s, table.one('WEREWOLF'), 'WOLF', table.who('VILLAGER')[0]);

    const published = werewolf.publicView!(s) as WerewolfPublicState;
    const wire = JSON.stringify(published);
    for (const leak of ['victimId', 'seerPeeks', 'wolfPicks', 'guardedId', 'poisonedId']) {
      expect(wire).not.toContain(leak);
    }
    expect('night' in published).toBe(false);
    expect(published.nightProgress).toEqual({ cast: 1, total: 1 });
  });

  it('tells a wolf its allies and a plain villager nothing', () => {
    const table = start(8, { roles: { WEREWOLF: 2, SEER: 1, GUARD: 0, WITCH: 0, HUNTER: 0 } });
    const [a, b] = table.who('WEREWOLF');

    const view = werewolf.privateView!(table.state, a, table.secrets) as { allies: string[] };
    expect(view.allies).toEqual([b]);
    expect(werewolf.privateView!(table.state, table.who('VILLAGER')[0], table.secrets)).toBeNull();
  });

  it('shows the witch the victim only while she is awake', () => {
    const table = start();
    let s = table.begin();
    s = act(table, s, table.one('GUARD'), 'GUARD', table.one('GUARD'));
    s = act(table, s, table.one('WEREWOLF'), 'WOLF', table.who('VILLAGER')[0]);

    const asleep = werewolf.privateView!(s, table.one('WITCH'), table.secrets) as {
      victimId: string | null;
    };
    expect(asleep.victimId).toBeNull();

    s = act(table, s, table.one('SEER'), 'SEER', table.one('WEREWOLF'));
    const awake = werewolf.privateView!(s, table.one('WITCH'), table.secrets) as {
      victimId: string | null;
    };
    expect(awake.victimId).toBe(table.who('VILLAGER')[0]);
  });
});

describe('settings', () => {
  it('recommends a table the village can win', () => {
    for (const count of [6, 9, 12, 20]) {
      expect(validateSettings(defaultSettings(count), count)).toEqual([]);
    }
  });

  it('rejects a table with no wolves, or with too many', () => {
    const base = defaultSettings(8);
    expect(
      validateSettings({ ...base, roles: { ...base.roles, WEREWOLF: 0 } }, 8),
    ).toContain('Cần ít nhất một Sói.');
    expect(
      validateSettings({ ...base, roles: { ...base.roles, WEREWOLF: 4 } }, 8),
    ).toContain('Phe dân phải đông hơn phe Sói.');
  });

  it('leaves a half-empty lobby alone', () => {
    expect(validateSettings(defaultSettings(12), null)).toEqual([]);
  });
});
