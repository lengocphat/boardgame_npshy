import { describe, expect, it } from 'vitest';
import { defaultSettings, validateSettings } from '../config';
import type { MrWhiteAction, MrWhiteSecret, MrWhiteSettings, MrWhiteState } from '../types';
import { reduce, seededRng, setup } from './engine';
import { checkWinner, guessMatches, scoreGame } from './rules';

const PAIR = { civilian: 'Mèo', undercover: 'Chó' };
const NOW = new Date('2026-01-01T00:00:00.000Z');

function makeSettings(over: Partial<MrWhiteSettings> = {}): MrWhiteSettings {
  return { ...defaultSettings(6), customPair: PAIR, ...over };
}

function start(playerCount: number, over: Partial<MrWhiteSettings> = {}, seed = 7) {
  const playerIds = Array.from({ length: playerCount }, (_, i) => `p${i + 1}`);
  const settings = makeSettings(over);
  const { state, secrets } = setup({ playerIds, settings, rng: seededRng(seed), now: NOW });
  const ctx = { secrets, now: NOW, rng: seededRng(seed + 1) };
  const run = (s: MrWhiteState, action: MrWhiteAction) => reduce(s, action, settings, ctx);
  return { state, secrets, settings, ctx, run, playerIds };
}

function idsWithRole(secrets: Record<string, MrWhiteSecret>, role: MrWhiteSecret['role']) {
  return Object.keys(secrets).filter((id) => secrets[id].role === role);
}

/** Walk ROLE_REVEAL -> DESCRIPTION -> DISCUSSION -> VOTING. */
function toVoting(ctxBundle: ReturnType<typeof start>): MrWhiteState {
  let s = ctxBundle.state;
  for (const id of s.order) s = ctxBundle.run(s, { type: 'CONFIRM_REVEAL', playerId: id });
  expect(s.phase).toBe('DESCRIPTION');
  while (s.phase === 'DESCRIPTION') {
    s = ctxBundle.run(s, { type: 'SUBMIT_CLUE', playerId: s.order[s.turn], text: 'meow' });
  }
  expect(s.phase).toBe('DISCUSSION');
  return ctxBundle.run(s, { type: 'END_DISCUSSION' });
}

/** Everyone alive votes for `target`. */
function unanimous(state: MrWhiteState, target: string): Record<string, string> {
  const votes: Record<string, string> = {};
  for (const id of state.alive) if (id !== target) votes[id] = target;
  return votes;
}

describe('setup', () => {
  it('assigns exactly the configured number of each role', () => {
    const { secrets } = start(8, { undercovers: 2, mrWhites: 1 });
    expect(idsWithRole(secrets, 'UNDERCOVER')).toHaveLength(2);
    expect(idsWithRole(secrets, 'MR_WHITE')).toHaveLength(1);
    expect(idsWithRole(secrets, 'CIVILIAN')).toHaveLength(5);
  });

  it('gives civilians one word, undercovers the other, and Mr. White none', () => {
    const { secrets } = start(8, { undercovers: 2, mrWhites: 1 });
    for (const id of idsWithRole(secrets, 'CIVILIAN')) expect(secrets[id].word).toBe(PAIR.civilian);
    for (const id of idsWithRole(secrets, 'UNDERCOVER')) expect(secrets[id].word).toBe(PAIR.undercover);
    for (const id of idsWithRole(secrets, 'MR_WHITE')) expect(secrets[id].word).toBeNull();
  });

  it('seats every player exactly once', () => {
    const { state, playerIds } = start(6);
    expect([...state.order].sort()).toEqual([...playerIds].sort());
    expect(state.alive).toEqual(state.order);
  });

  it('refuses to run without a resolved word pair', () => {
    const settings = { ...defaultSettings(5), customPair: undefined };
    expect(() =>
      setup({ playerIds: ['a', 'b', 'c', 'd', 'e'], settings, rng: seededRng(1), now: NOW }),
    ).toThrow(/word pair/);
  });
});

describe('phase transitions', () => {
  it('leaves ROLE_REVEAL only once every player has confirmed', () => {
    const bundle = start(5);
    let s = bundle.state;
    for (const id of s.order.slice(0, -1)) {
      s = bundle.run(s, { type: 'CONFIRM_REVEAL', playerId: id });
      expect(s.phase).toBe('ROLE_REVEAL');
    }
    s = bundle.run(s, { type: 'CONFIRM_REVEAL', playerId: s.order.at(-1)! });
    expect(s.phase).toBe('DESCRIPTION');
  });

  it('ignores a duplicate confirmation', () => {
    const bundle = start(5);
    let s = bundle.run(bundle.state, { type: 'CONFIRM_REVEAL', playerId: 'p1' });
    s = bundle.run(s, { type: 'CONFIRM_REVEAL', playerId: 'p1' });
    expect(s.revealConfirmed).toEqual(['p1']);
  });

  it('rejects a clue from anyone but the player on turn', () => {
    const bundle = start(5);
    let s = bundle.state;
    for (const id of s.order) s = bundle.run(s, { type: 'CONFIRM_REVEAL', playerId: id });
    const outOfTurn = s.order[s.turn + 1];
    const after = bundle.run(s, { type: 'SUBMIT_CLUE', playerId: outOfTurn, text: 'cheat' });
    expect(after.clues).toHaveLength(0);
  });

  it('rejects a second clue from the same player in one round', () => {
    const bundle = start(5);
    let s = bundle.state;
    for (const id of s.order) s = bundle.run(s, { type: 'CONFIRM_REVEAL', playerId: id });
    const first = s.order[s.turn];
    s = bundle.run(s, { type: 'SUBMIT_CLUE', playerId: first, text: 'one' });
    s = bundle.run(s, { type: 'SUBMIT_CLUE', playerId: first, text: 'two' });
    expect(s.clues.filter((c) => c.playerId === first)).toHaveLength(1);
  });

  it('records an empty clue when the description timer runs out', () => {
    const bundle = start(5);
    let s = bundle.state;
    for (const id of s.order) s = bundle.run(s, { type: 'CONFIRM_REVEAL', playerId: id });
    const onTurn = s.order[s.turn];
    s = bundle.run(s, { type: 'ADVANCE' });
    expect(s.clues.at(-1)).toMatchObject({ playerId: onTurn, text: '' });
  });

  it('ignores actions sent during the wrong phase', () => {
    const bundle = start(5);
    const s = bundle.run(bundle.state, { type: 'END_DISCUSSION' });
    expect(s.phase).toBe('ROLE_REVEAL');
  });
});

describe('voting and elimination', () => {
  it('eliminates the player with the most votes and reveals their role', () => {
    const bundle = start(6, { undercovers: 1, mrWhites: 0 });
    const voting = toVoting(bundle);
    const target = voting.alive[0];
    const s = bundle.run(voting, { type: 'CLOSE_BALLOT', votes: unanimous(voting, target) });

    expect(s.phase).toBe('ELIMINATION');
    expect(s.alive).not.toContain(target);
    expect(s.eliminations.at(-1)).toMatchObject({
      playerId: target,
      role: bundle.secrets[target].role,
      by: 'VOTE',
    });
  });

  it('never exposes votes before the ballot closes', () => {
    const bundle = start(6);
    const voting = toVoting(bundle);
    const s = bundle.run(voting, { type: 'VOTE_PROGRESS', cast: 3 });
    expect(s.voteProgress).toEqual({ cast: 3, total: voting.alive.length });
    expect(s.voteHistory).toHaveLength(0);
  });

  it('opens one revote among the tied players, then eliminates nobody', () => {
    const bundle = start(6, { undercovers: 1, mrWhites: 0, tieBreak: 'REVOTE' });
    const voting = toVoting(bundle);
    const [a, b, c, d] = voting.alive;
    const tie = { [c]: a, [d]: a, [a]: b, [b]: b };

    const revote = bundle.run(voting, { type: 'CLOSE_BALLOT', votes: tie });
    expect(revote.phase).toBe('VOTING');
    expect(revote.ballot).toEqual({ revote: true, candidates: [a, b] });
    expect(revote.alive).toEqual(voting.alive);

    const stillTied = bundle.run(revote, { type: 'CLOSE_BALLOT', votes: tie });
    expect(stillTied.phase).toBe('ELIMINATION');
    expect(stillTied.alive).toEqual(voting.alive);
    expect(stillTied.voteHistory.at(-1)?.eliminatedId).toBeNull();
  });

  it('eliminates nobody on a tie when tie-breaking is off', () => {
    const bundle = start(6, { undercovers: 1, mrWhites: 0, tieBreak: 'NONE' });
    const voting = toVoting(bundle);
    const [a, b, c, d] = voting.alive;
    const s = bundle.run(voting, {
      type: 'CLOSE_BALLOT',
      votes: { [c]: a, [d]: a, [a]: b, [b]: b },
    });
    expect(s.phase).toBe('ELIMINATION');
    expect(s.alive).toEqual(voting.alive);
  });
});

describe('Mr. White golden guess', () => {
  function eliminateMrWhite(playerCount = 6) {
    const bundle = start(playerCount, { undercovers: 1, mrWhites: 1 });
    const mrWhite = idsWithRole(bundle.secrets, 'MR_WHITE')[0];
    const voting = toVoting(bundle);
    let s = bundle.run(voting, { type: 'CLOSE_BALLOT', votes: unanimous(voting, mrWhite) });
    s = bundle.run(s, { type: 'ADVANCE' });
    return { bundle, mrWhite, state: s };
  }

  it('opens the guess phase as soon as Mr. White is voted out', () => {
    const { mrWhite, state } = eliminateMrWhite();
    expect(state.phase).toBe('GOLDEN_GUESS');
    expect(state.goldenGuess).toEqual({ playerId: mrWhite, guess: null, correct: null });
  });

  it('hands Mr. White the win on a correct guess', () => {
    const { bundle, mrWhite, state } = eliminateMrWhite();
    const s = bundle.run(state, { type: 'GOLDEN_GUESS', playerId: mrWhite, guess: ' mèo ' });
    expect(s.phase).toBe('GAME_OVER');
    expect(s.winner).toBe('MR_WHITE');
    expect(s.scores[mrWhite]).toBe(bundle.settings.points.mrWhiteGuess);
  });

  it('continues the game after a wrong guess', () => {
    const { bundle, mrWhite, state } = eliminateMrWhite();
    const s = bundle.run(state, { type: 'GOLDEN_GUESS', playerId: mrWhite, guess: 'Cá voi' });
    expect(s.winner).toBeNull();
    expect(s.phase).toBe('DESCRIPTION');
    expect(s.round).toBe(2);
    expect(s.eliminations.find((e) => e.playerId === mrWhite)?.by).toBe('GUESS_FAILED');
  });

  it('treats a missed deadline as a wrong guess', () => {
    const { bundle, state } = eliminateMrWhite();
    const s = bundle.run(state, { type: 'ADVANCE' });
    expect(s.goldenGuess?.correct).toBe(false);
    expect(s.winner).toBeNull();
  });

  it('refuses a guess from anyone other than the eliminated Mr. White', () => {
    const { bundle, state } = eliminateMrWhite();
    const other = state.alive[0];
    const s = bundle.run(state, { type: 'GOLDEN_GUESS', playerId: other, guess: 'Mèo' });
    expect(s.phase).toBe('GOLDEN_GUESS');
    expect(s.winner).toBeNull();
  });

  it('allows only one guess', () => {
    const { bundle, mrWhite, state } = eliminateMrWhite();
    const first = bundle.run(state, { type: 'GOLDEN_GUESS', playerId: mrWhite, guess: 'Chó' });
    const second = bundle.run(first, { type: 'GOLDEN_GUESS', playerId: mrWhite, guess: 'Mèo' });
    expect(second.winner).toBeNull();
  });
});

describe('win conditions', () => {
  const secrets: Record<string, MrWhiteSecret> = {
    c1: { role: 'CIVILIAN', word: PAIR.civilian },
    c2: { role: 'CIVILIAN', word: PAIR.civilian },
    c3: { role: 'CIVILIAN', word: PAIR.civilian },
    u1: { role: 'UNDERCOVER', word: PAIR.undercover },
    w1: { role: 'MR_WHITE', word: null },
  };

  it('gives civilians the win when every infiltrator is out', () => {
    expect(checkWinner(['c1', 'c2', 'c3'], secrets)).toBe('CIVILIAN');
  });

  it('gives infiltrators the win once they equal the civilians', () => {
    expect(checkWinner(['c1', 'u1'], secrets)).toBe('INFILTRATOR');
    expect(checkWinner(['c1', 'u1', 'w1'], secrets)).toBe('INFILTRATOR');
  });

  it('keeps playing while civilians still outnumber infiltrators', () => {
    expect(checkWinner(['c1', 'c2', 'u1'], secrets)).toBeNull();
  });

  it('ends the session when the last infiltrator is voted out', () => {
    const bundle = start(5, { undercovers: 1, mrWhites: 0 });
    const undercover = idsWithRole(bundle.secrets, 'UNDERCOVER')[0];
    const voting = toVoting(bundle);
    let s = bundle.run(voting, { type: 'CLOSE_BALLOT', votes: unanimous(voting, undercover) });
    s = bundle.run(s, { type: 'ADVANCE' });
    expect(s.phase).toBe('GAME_OVER');
    expect(s.winner).toBe('CIVILIAN');
  });
});

describe('scoring', () => {
  const secrets: Record<string, MrWhiteSecret> = {
    c1: { role: 'CIVILIAN', word: PAIR.civilian },
    c2: { role: 'CIVILIAN', word: PAIR.civilian },
    u1: { role: 'UNDERCOVER', word: PAIR.undercover },
    w1: { role: 'MR_WHITE', word: null },
  };
  const settings = makeSettings();

  it('pays surviving civilians when the civilians win', () => {
    const scores = scoreGame('CIVILIAN', ['c1'], secrets, settings, null);
    expect(scores).toEqual({ c1: 2, c2: 0, u1: 0, w1: 0 });
  });

  it('pays surviving infiltrators when the infiltrators win', () => {
    const scores = scoreGame('INFILTRATOR', ['c1', 'u1', 'w1'], secrets, settings, null);
    expect(scores).toEqual({ c1: 0, c2: 0, u1: 10, w1: 10 });
  });

  it('pays only the guesser on a golden-guess win', () => {
    const scores = scoreGame('MR_WHITE', ['c1', 'c2'], secrets, settings, 'w1');
    expect(scores).toEqual({ c1: 0, c2: 0, u1: 0, w1: 6 });
  });

  it('honours host-configured point values', () => {
    const custom = makeSettings({
      points: { civilianSurvivor: 5, undercoverSurvivor: 1, mrWhiteGuess: 99 },
    });
    expect(scoreGame('CIVILIAN', ['c1'], secrets, custom, null).c1).toBe(5);
  });
});

describe('guess matching', () => {
  it('ignores case and surrounding whitespace', () => {
    expect(guessMatches('  MÈO ', 'Mèo')).toBe(true);
  });
  it('does not fold diacritics', () => {
    expect(guessMatches('meo', 'Mèo')).toBe(false);
  });
  it('rejects an empty guess', () => {
    expect(guessMatches('', 'Mèo')).toBe(false);
  });
});

describe('settings validation', () => {
  it('accepts the recommended defaults for every supported player count', () => {
    for (let n = 3; n <= 20; n += 1) {
      expect(validateSettings(defaultSettings(n), n)).toEqual([]);
    }
  });

  it('rejects a config with no infiltrators', () => {
    const errors = validateSettings(makeSettings({ undercovers: 0, mrWhites: 0 }), 6);
    expect(errors.join(' ')).toMatch(/một Undercover hoặc Mr\. White/i);
  });

  it('rejects a config with no civilians', () => {
    const errors = validateSettings(makeSettings({ undercovers: 6, mrWhites: 0 }), 6);
    expect(errors.join(' ')).toMatch(/ít nhất một dân thường/i);
  });

  it('rejects a config that would end instantly', () => {
    const errors = validateSettings(makeSettings({ undercovers: 3, mrWhites: 0 }), 6);
    expect(errors.join(' ')).toMatch(/nhiều hơn tổng số/i);
  });

  it('rejects too few players', () => {
    expect(validateSettings(makeSettings(), 2).join(' ')).toMatch(/ít nhất 3 người/i);
  });

  it('rejects a custom pair with two identical words', () => {
    const errors = validateSettings(
      makeSettings({ customPair: { civilian: 'Mèo', undercover: ' mèo ' } }),
      6,
    );
    expect(errors.join(' ')).toMatch(/hai từ khác nhau/i);
  });

  it('skips roster-dependent rules when there is no player count yet', () => {
    // A host configuring an almost-empty lobby must still be able to save:
    // three undercovers is illegal for 6 players but fine as a stored config.
    expect(validateSettings(makeSettings({ undercovers: 3, mrWhites: 0 }), null)).toEqual([]);
    // Shape rules still apply with no roster.
    expect(validateSettings(makeSettings({ undercovers: 0, mrWhites: 0 }), null).join(' ')).toMatch(
      /một Undercover hoặc Mr\. White/i,
    );
    expect(validateSettings(makeSettings({ votingSeconds: 5 }), null).join(' ')).toMatch(
      /Thời gian bỏ phiếu/,
    );
  });

  it('rejects out-of-range timers', () => {
    expect(validateSettings(makeSettings({ votingSeconds: 5 }), 6).join(' ')).toMatch(/Thời gian bỏ phiếu/);
    expect(validateSettings(makeSettings({ votingSeconds: 0 }), 6)).toEqual([]);
  });
});

describe('full game integration', () => {
  it('plays a 6-player game to a civilian victory', () => {
    const bundle = start(6, { undercovers: 1, mrWhites: 1 });
    const infiltrators = [
      ...idsWithRole(bundle.secrets, 'UNDERCOVER'),
      ...idsWithRole(bundle.secrets, 'MR_WHITE'),
    ];

    let s = bundle.state;
    for (const id of s.order) s = bundle.run(s, { type: 'CONFIRM_REVEAL', playerId: id });

    for (const target of infiltrators) {
      while (s.phase === 'DESCRIPTION') {
        s = bundle.run(s, { type: 'SUBMIT_CLUE', playerId: s.order[s.turn], text: 'clue' });
      }
      expect(s.phase).toBe('DISCUSSION');
      s = bundle.run(s, { type: 'END_DISCUSSION' });
      s = bundle.run(s, { type: 'CLOSE_BALLOT', votes: unanimous(s, target) });
      expect(s.phase).toBe('ELIMINATION');
      s = bundle.run(s, { type: 'ADVANCE' });

      if (s.phase === 'GOLDEN_GUESS') {
        s = bundle.run(s, { type: 'GOLDEN_GUESS', playerId: target, guess: 'wrong' });
      }
    }

    expect(s.phase).toBe('GAME_OVER');
    expect(s.winner).toBe('CIVILIAN');
    expect(s.alive).toHaveLength(4);
    expect(Object.values(s.scores).filter((v) => v > 0)).toHaveLength(4);
  });

  it('plays a 5-player game to an infiltrator victory', () => {
    const bundle = start(5, { undercovers: 1, mrWhites: 0 });
    const civilians = idsWithRole(bundle.secrets, 'CIVILIAN');

    let s = bundle.state;
    for (const id of s.order) s = bundle.run(s, { type: 'CONFIRM_REVEAL', playerId: id });

    for (const target of civilians) {
      if (s.phase === 'GAME_OVER') break;
      while (s.phase === 'DESCRIPTION') {
        s = bundle.run(s, { type: 'SUBMIT_CLUE', playerId: s.order[s.turn], text: 'clue' });
      }
      s = bundle.run(s, { type: 'END_DISCUSSION' });
      s = bundle.run(s, { type: 'CLOSE_BALLOT', votes: unanimous(s, target) });
      s = bundle.run(s, { type: 'ADVANCE' });
    }

    expect(s.phase).toBe('GAME_OVER');
    expect(s.winner).toBe('INFILTRATOR');
    expect(idsWithRole(bundle.secrets, 'UNDERCOVER').every((id) => s.alive.includes(id))).toBe(true);
  });
});
