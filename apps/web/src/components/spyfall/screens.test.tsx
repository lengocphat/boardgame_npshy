import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  requireGame,
  type RoomView,
  type SecretView,
  type SpyfallSecret,
  type SpyfallSettings,
  type SpyfallState,
} from '@party/shared';
import { Results } from '../game/results';
import { RoleReveal } from '../game/role-reveal';
import { SpyfallPlay } from './play';

/**
 * Renders every Spyfall screen against states the real engine produced.
 *
 * Server-rendered to a string rather than driven in a browser: what this is
 * guarding is that each phase has a screen that renders — a missing branch or a
 * null dereference on `goldenGuess` is a blank page for the whole table, and
 * nothing else in the suite would catch it.
 */

const IDS = ['p1', 'p2', 'p3', 'p4'];
const NOW = new Date('2026-01-01T00:00:00.000Z');
const game_ = requireGame('spyfall');
/** Same LCG the engine tests use, so the deal is reproducible. */
const seededRng = (seed: number) => {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
};
const SETTINGS = game_.defaultSettings(IDS.length) as SpyfallSettings;

const room: RoomView = {
  id: 'room-1',
  code: 'ABC12',
  gameId: 'spyfall',
  hostId: 'p1',
  status: 'IN_GAME',
  settings: SETTINGS as unknown as Record<string, unknown>,
  maxPlayers: 12,
  players: IDS.map((playerId, i) => ({
    playerId,
    nickname: `Người ${i + 1}`,
    avatar: '🦊',
    isReady: true,
    isOnline: true,
    joinedAt: NOW.toISOString(),
  })),
  session: null,
};

/** One whole game, kept phase by phase so each screen gets a real state. */
function playThrough() {
  const { state, secrets } = game_.setup({
    playerIds: IDS,
    settings: SETTINGS,
    rng: seededRng(11),
    now: NOW,
  }) as { state: SpyfallState; secrets: Record<string, SpyfallSecret> };
  const ctx = { secrets, now: NOW, rng: seededRng(11) };
  const step = (s: SpyfallState, action: unknown) =>
    game_.reduce(s, action, SETTINGS, ctx) as SpyfallState;

  const spyId = IDS.find((id) => secrets[id].role === 'SPY')!;
  const location = Object.values(secrets).find((s: SpyfallSecret) => s.word)!.word!;

  const reveal = state;
  const discussion = IDS.reduce(
    (s, playerId) => step(s, { type: 'CONFIRM_REVEAL', playerId }),
    state,
  );
  const voting = step(discussion, { type: 'ADVANCE' });
  const elimination = step(voting, {
    type: 'CLOSE_BALLOT',
    votes: Object.fromEntries(
      IDS.filter((id) => id !== spyId).map((id) => [id, spyId]),
    ),
  });
  const guessing = step(elimination, { type: 'ADVANCE' });
  const over = step(guessing, { type: 'GOLDEN_GUESS', playerId: spyId, guess: 'Mặt Trăng' });

  return { reveal, discussion, voting, elimination, guessing, over, spyId, location };
}

const secretOf = (role: string, word: string | null): SecretView => ({
  sessionId: 's1',
  role,
  word,
});

function play(state: SpyfallState, youId: string, secret: SecretView | null) {
  return renderToStaticMarkup(
    <SpyfallPlay room={room} state={state} secret={secret} youId={youId} onSend={() => {}} />,
  );
}

describe('spyfall screens', () => {
  const game = playThrough();
  const civilianId = IDS.find((id) => id !== game.spyId)!;

  it('shows a civilian their location on the role card, and the spy none', () => {
    const civilian = renderToStaticMarkup(
      <RoleReveal
        secret={secretOf('CIVILIAN', game.location)}
        state={game.reveal}
        youId={civilianId}
        onConfirm={() => {}}
      />,
    );
    expect(civilian).toContain('Vai của bạn');

    const spy = renderToStaticMarkup(
      <RoleReveal
        secret={secretOf('SPY', null)}
        state={game.reveal}
        youId={game.spyId}
        onConfirm={() => {}}
      />,
    );
    // Face-down card: neither role nor location may be in the markup until the
    // player flips it, which is what keeps it off a screen reader.
    expect(spy).not.toContain('Điệp viên');
    expect(civilian).not.toContain(game.location);
  });

  it('renders the questioning board without naming the location', () => {
    const markup = play(game.discussion, civilianId, secretOf('CIVILIAN', game.location));
    expect(markup).toContain('Hỏi đáp');
    expect(markup).toContain('Sân bay');
    expect(markup).toContain('Bệnh viện tâm thần');
    // The board lists every location by design; the player's own one is behind
    // the peek toggle, which starts collapsed.
    expect(markup).toContain('Xem lại địa điểm của tôi');
    expect(markup).not.toContain('Ẩn địa điểm của tôi');
  });

  it('renders the ballot and the elimination result', () => {
    const ballot = play(game.voting, civilianId, secretOf('CIVILIAN', game.location));
    expect(ballot).toContain('Chọn người bị loại');
    expect(ballot).toContain('Người 1');

    const out = play(game.elimination, civilianId, secretOf('CIVILIAN', game.location));
    expect(out).toContain('bị loại và là');
    expect(out).toContain('Điệp viên');
  });

  it('gives the unmasked spy a board to guess from, and the table a wait', () => {
    const spy = play(game.guessing, game.spyId, secretOf('SPY', null));
    expect(spy).toContain('Bị lộ rồi');
    expect(spy).toContain('Sân bay');

    const watcher = play(game.guessing, civilianId, secretOf('CIVILIAN', game.location));
    expect(watcher).toContain('đang đoán địa điểm');
  });

  it('shows the winner, the scores and the location on the results screen', () => {
    expect(game.over.phase).toBe('GAME_OVER');
    const markup = renderToStaticMarkup(
      <Results
        room={room}
        state={game.over}
        secret={secretOf('SPY', null)}
        youId={game.spyId}
        reveal={{ label: 'Địa điểm', value: game.over.revealed!.location }}
        onPlayAgain={() => {}}
        onLeave={() => {}}
      />,
    );
    expect(markup).toContain('Dân thường thắng!');
    expect(markup).toContain('Địa điểm');
    expect(markup).toContain(game.location);
    expect(markup).toContain('Điệp viên');
    // The spy is not the host here, so the rematch button belongs to someone else.
    expect(markup).toContain('Đang chờ chủ phòng');

    const asHost = renderToStaticMarkup(
      <Results
        room={room}
        state={game.over}
        secret={secretOf('CIVILIAN', game.location)}
        youId={room.hostId}
        reveal={{ label: 'Địa điểm', value: game.over.revealed!.location }}
        onPlayAgain={() => {}}
        onLeave={() => {}}
      />,
    );
    expect(asHost).toContain('Chơi lại');
  });
});
