import { describe, expect, it } from 'vitest';
import { seededRng } from '../../mr-white/logic/engine';
import { defaultSettings, POINTS } from '../config';
import { SPYFALL_LOCATIONS } from '../locations';
import type { SpyfallAction, SpyfallSecret, SpyfallSettings, SpyfallState } from '../types';
import { reduce, setup } from './engine';

const PLAYERS = ['a', 'b', 'c', 'd'];
const SETTINGS: SpyfallSettings = defaultSettings();
const NOW = new Date('2026-01-01T00:00:00.000Z');

function start(settings: SpyfallSettings = SETTINGS) {
  const { state, secrets } = setup({
    playerIds: PLAYERS,
    settings,
    rng: seededRng(7),
    now: NOW,
  });
  const ctx = { secrets, now: NOW, rng: seededRng(7) };
  const run = (s: SpyfallState, action: SpyfallAction) => reduce(s, action, settings, ctx);

  // Straight to the vote.
  const voting = run(run(state, { type: 'ADVANCE' }), { type: 'ADVANCE' });
  const spyId = Object.keys(secrets).find((id) => secrets[id].role === 'SPY')!;
  return { state, secrets, run, voting, spyId };
}

/** Everyone votes for one target. */
function ballot(targetId: string): Record<string, string> {
  return Object.fromEntries(PLAYERS.filter((id) => id !== targetId).map((id) => [id, targetId]));
}

describe('spyfall setup', () => {
  it('deals exactly one spy and the same location to everyone else', () => {
    const { secrets } = start();
    const roles = Object.values(secrets).map((s: SpyfallSecret) => s.role);
    expect(roles.filter((r) => r === 'SPY')).toHaveLength(1);

    const words = Object.values(secrets).filter((s) => s.role === 'CIVILIAN').map((s) => s.word);
    expect(new Set(words).size).toBe(1);
    expect(SPYFALL_LOCATIONS).toContain(words[0]);
    expect(Object.values(secrets).find((s) => s.role === 'SPY')!.word).toBeNull();
  });

  it('keeps the location out of the broadcast state', () => {
    const { state, secrets } = start();
    const location = Object.values(secrets).find((s) => s.word)!.word!;
    expect(JSON.stringify(state)).not.toContain(location);
  });
});

describe('spyfall rounds', () => {
  it('lets a caught spy win by naming the location', () => {
    const { run, voting, spyId, secrets } = start();
    const location = Object.values(secrets).find((s) => s.word)!.word!;

    const elimination = run(voting, { type: 'CLOSE_BALLOT', votes: ballot(spyId) });
    expect(elimination.phase).toBe('ELIMINATION');
    expect(elimination.eliminations.at(-1)).toMatchObject({ playerId: spyId, role: 'SPY' });

    const guessing = run(elimination, { type: 'ADVANCE' });
    expect(guessing.phase).toBe('GOLDEN_GUESS');

    const over = run(guessing, { type: 'GOLDEN_GUESS', playerId: spyId, guess: ` ${location} ` });
    expect(over.phase).toBe('GAME_OVER');
    expect(over.winner).toBe('SPY');
    expect(over.scores[spyId]).toBe(POINTS.spyGuess);
    expect(over.revealed).toEqual({ spyId, location });
  });

  it('gives the civilians the win when the caught spy guesses wrong', () => {
    const { run, voting, spyId } = start();
    const guessing = run(run(voting, { type: 'CLOSE_BALLOT', votes: ballot(spyId) }), {
      type: 'ADVANCE',
    });
    const over = run(guessing, { type: 'GOLDEN_GUESS', playerId: spyId, guess: 'Mặt Trăng' });

    expect(over.winner).toBe('CIVILIAN');
    expect(over.scores[spyId]).toBe(0);
    expect(PLAYERS.filter((id) => id !== spyId).every((id) => over.scores[id] === POINTS.civilian))
      .toBe(true);
  });

  it('hands the spy the game when the table accuses a civilian', () => {
    const { run, voting, spyId } = start();
    const innocent = PLAYERS.find((id) => id !== spyId)!;
    const over = run(run(voting, { type: 'CLOSE_BALLOT', votes: ballot(innocent) }), {
      type: 'ADVANCE',
    });

    expect(over.phase).toBe('GAME_OVER');
    expect(over.winner).toBe('SPY');
    expect(over.scores[spyId]).toBe(POINTS.spyEscape);
  });

  it('revotes once on a tie, then lets the spy escape if it stands', () => {
    const { run, voting, spyId } = start();
    const tie = { a: 'b', b: 'a', c: 'd', d: 'c' };

    const revote = run(voting, { type: 'CLOSE_BALLOT', votes: tie });
    expect(revote.phase).toBe('VOTING');
    expect(revote.ballot.revote).toBe(true);

    const over = run(run(revote, { type: 'CLOSE_BALLOT', votes: tie }), { type: 'ADVANCE' });
    expect(over.winner).toBe('SPY');
    expect(over.scores[spyId]).toBe(POINTS.spyEscape);
  });

  it('treats an expired guess deadline as a wrong guess', () => {
    const { run, voting, spyId } = start();
    const guessing = run(run(voting, { type: 'CLOSE_BALLOT', votes: ballot(spyId) }), {
      type: 'ADVANCE',
    });
    expect(run(guessing, { type: 'ADVANCE' }).winner).toBe('CIVILIAN');
  });

  it('waits for every card to be seen before the questioning starts', () => {
    const { state, run } = start();
    let next = state;
    for (const id of PLAYERS.slice(0, 3)) {
      next = run(next, { type: 'CONFIRM_REVEAL', playerId: id });
      expect(next.phase).toBe('ROLE_REVEAL');
    }
    // A repeat tap must not count as the last player.
    next = run(next, { type: 'CONFIRM_REVEAL', playerId: PLAYERS[0] });
    expect(next.phase).toBe('ROLE_REVEAL');

    next = run(next, { type: 'CONFIRM_REVEAL', playerId: PLAYERS[3] });
    expect(next.phase).toBe('DISCUSSION');
    expect(next.deadline).not.toBeNull();
  });
});
