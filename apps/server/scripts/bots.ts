/**
 * Development helper: joins N real socket clients to a room so a single person
 * can watch a full game.
 *
 * These are not fakes or stubs — each bot signs up over the real HTTP session
 * endpoint and plays through the real socket contract, exactly as a phone
 * would. It exists because Mr. White needs three players and you may not have
 * three friends awake. It is a script, never imported by the app.
 *
 *   npm run bots -- ABC12        # two bots
 *   npm run bots -- ABC12 4      # four bots
 */

import { io, type Socket } from 'socket.io-client';
import type {
  AckResult,
  BaseState,
  MonopolyState,
  MrWhiteState,
  RoomView,
  SecretView,
  WerewolfPrivateView,
  WerewolfPublicState,
} from '@party/shared';

const ORIGIN = process.env['BOTS_ORIGIN'] ?? `http://localhost:${process.env['PORT'] ?? 4000}`;
const CODE = process.argv[2]?.toUpperCase();
const COUNT = Number(process.argv[3] ?? 2);

if (!CODE) {
  console.error('Usage: npm run bots -- <ROOM_CODE> [count]');
  process.exit(1);
}

const NAMES = ['Minh', 'Lan', 'Huy', 'Trang', 'Nam', 'Mai', 'Khoa', 'Thu'];
const AVATARS = ['🐼', '🦊', '🐸', '🦁', '🐨', '🐵', '🦄', '🐙'];
const CLUES = ['quen thuộc', 'hay gặp', 'thích lắm', 'bình thường', 'khó tả', 'ai cũng biết'];
const LINES = ['chào cả nhà 👋', 'ai bị loại thì im nhé', 'tôi nghi ông Host', 'căng đấy'];

interface Bot {
  name: string;
  socket: Socket;
  playerId: string;
  secret?: SecretView;
  /** Ballot already voted in, so a bot votes once per round. */
  votedOn?: string;
  /** Rounds this bot has chatted in, so it does not spam past the throttle. */
  chattedIn?: number;
  /** Whether it has already proved it cannot chat after being eliminated. */
  testedDead?: boolean;
  /** Werewolf: this bot's own slice of the night, off its private channel. */
  priv?: WerewolfPrivateView;
  /** Night phases already acted in, so one action per phase per round. */
  actedIn?: string;
  /** Deadline already reported, so a bot reports each expiry once. */
  reportedDeadline?: string;
}

function pick<T>(items: T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

function emit<T>(socket: Socket, event: string, payload: unknown = {}): Promise<AckResult<T>> {
  return new Promise((resolve) => socket.emit(event, payload, resolve));
}

async function spawn(name: string, avatar: string): Promise<Bot> {
  const response = await fetch(`${ORIGIN}/api/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nickname: name, avatar }),
  });
  const body = (await response.json()) as {
    error?: string;
    session?: { playerId: string };
  };
  if (!response.ok || !body.session) throw new Error(`${name}: ${body.error ?? 'session failed'}`);

  const cookie = response.headers.get('set-cookie')!.split(';')[0];
  const session = body.session;

  const socket = io(ORIGIN, { transports: ['websocket'], extraHeaders: { cookie } });
  await new Promise<void>((resolve, reject) => {
    socket.on('connect', () => resolve());
    socket.on('connect_error', reject);
  });

  const joined = await emit<{ roomId: string }>(socket, 'room:join', { code: CODE });
  if (!joined.ok) throw new Error(`${name}: ${joined.error}`);
  await emit(socket, 'room:ready', { ready: true });

  // Resubscribe on every reconnect, exactly as the web client does. A server
  // restart drops the room channel but not the socket: without this a bot keeps
  // receiving its own secrets and never hears another broadcast again.
  const { roomId } = joined.data;
  socket.on('connect', () => void emit(socket, 'room:watch', { roomId }));

  const bot: Bot = { name, socket, playerId: session.playerId };
  socket.on('game:secret', (secret: SecretView) => {
    bot.secret = secret;
    console.log(`[${name}] role: ${secret.role}${secret.word ? ` (${secret.word})` : ''}`);
  });
  socket.on('game:private', (payload: { state: WerewolfPrivateView }) => {
    bot.priv = payload.state;
  });
  socket.on('room:state', (view: RoomView) => void react(bot, view));
  socket.on('chat:message', (m: { nickname: string; text: string }) => {
    if (m.nickname !== name) console.log(`  💬 ${m.nickname}: ${m.text}`);
  });

  await emit(socket, 'chat:send', { text: LINES[0] });

  console.log(`[${name}] joined ${CODE}`);
  return bot;
}

/**
 * Werewolf's night moves.
 *
 * A wolf bot needs `game:private` to know who its allies are — the public
 * snapshot deliberately does not say, so without that channel it would try to
 * eat a teammate and be refused. Watching that work is half the point of
 * running these against a real server.
 */
async function night(bot: Bot, state: WerewolfPublicState): Promise<void> {
  const role = bot.secret?.role;
  if (!role) return;

  const key = `${state.phase}:${state.round}`;
  const others = state.alive.filter((id) => id !== bot.playerId);

  const act = async (action: string, targetId: string | null) => {
    bot.actedIn = key;
    // A beat of delay so a human can follow what is happening.
    await new Promise((r) => setTimeout(r, 900 + Math.random() * 900));
    const result = await emit(bot.socket, 'game:night-action', { act: action, targetId });
    console.log(
      result.ok
        ? `  🌙 [${bot.name}] ${role} → ${action}`
        : `  ⚠️  [${bot.name}] ${action} bị từ chối: ${result.error}`,
    );
  };

  if (state.phase === 'HUNTER_SHOT' && state.pendingShooterId === bot.playerId) {
    if (bot.actedIn === key) return;
    await act('SHOOT', pick(others));
    return;
  }

  if (bot.actedIn === key || !state.alive.includes(bot.playerId)) return;

  switch (state.phase) {
    case 'NIGHT_GUARD':
      if (role !== 'GUARD') return;
      return act('GUARD', pick(state.alive.filter((id) => id !== bot.priv?.guard?.lastGuardedId)));

    case 'NIGHT_WOLF': {
      if (role !== 'WEREWOLF') return;
      const allies = bot.priv?.allies ?? [];
      const prey = others.filter((id) => !allies.includes(id));
      if (prey.length === 0) return;
      return act('WOLF', pick(prey));
    }

    case 'NIGHT_SEER':
      if (role !== 'SEER') return;
      return act('SEER', pick(others));

    case 'NIGHT_WITCH': {
      if (role !== 'WITCH') return;
      // Saves once if there is anyone to save, then passes for the rest of the
      // game — enough to show the potion working without ending it early.
      const canSave = Boolean(bot.priv?.victimId) && !bot.priv?.witch?.saveUsed;
      return act(canSave ? 'WITCH_SAVE' : 'WITCH_PASS', null);
    }

    default:
      return;
  }
}

/**
 * Cờ Tỉ Phú: roll, buy whatever it lands on, end the turn.
 *
 * Keyed on the log length rather than the phase, because buying and ending a
 * turn both happen in RESOLVE — a phase-keyed guard would act once and stall the
 * table. It never builds: a bot hoarding hotels ends the game before a human has
 * seen the board.
 */
async function turn(bot: Bot, state: MonopolyState): Promise<void> {
  if (state.order[state.turnIndex] !== bot.playerId) return;
  if (!state.alive.includes(bot.playerId)) return;

  const key = `${state.phase}:${state.log.length}`;
  if (bot.actedIn === key) return;
  bot.actedIn = key;

  const affordable = state.offer ? state.cash[bot.playerId] >= state.offer.price : false;
  const act = state.phase === 'ROLL' ? 'ROLL' : affordable ? 'BUY' : 'END_TURN';

  // A beat of delay so a human can follow what is happening.
  await new Promise((r) => setTimeout(r, 900 + Math.random() * 600));
  const result = await emit(bot.socket, 'game:move', { act, tile: null });
  console.log(
    result.ok
      ? `  🎲 [${bot.name}] ${act} · $${state.cash[bot.playerId]}`
      : `  ⚠️  [${bot.name}] ${act} bị từ chối: ${result.error}`,
  );
}

/** Responds to whatever phase the room is now in. */
async function react(bot: Bot, view: RoomView): Promise<void> {
  const state = view.session?.publicState as BaseState | undefined;
  if (!state) return;

  // Phases nobody has to act in still have to end. The human's browser reports
  // expiry too; one bot doing it as well keeps a demo moving when the tab is
  // backgrounded. The server re-checks its own clock, so a double report is
  // harmless.
  if (bot === bots[0] && state.deadline && bot.reportedDeadline !== state.deadline) {
    bot.reportedDeadline = state.deadline;
    const due = new Date(state.deadline).getTime() - Date.now();
    setTimeout(() => void emit(bot.socket, 'game:advance'), Math.max(0, due) + 250);
  }

  if (process.env['BOTS_DEBUG']) console.log(`  · [${bot.name}] sees ${state.phase}`);

  if (view.gameId === 'werewolf') {
    await night(bot, state as WerewolfPublicState);
  }

  if (view.gameId === 'monopoly') {
    await turn(bot, state as MonopolyState);
    return;
  }

  // One line per round, while people are talking, where a human is watching.
  const talking = state.phase === 'DESCRIPTION' || state.phase === 'DISCUSSION';
  if (talking && bot.chattedIn !== state.round && state.alive.includes(bot.playerId)) {
    bot.chattedIn = state.round;
    await new Promise((r) => setTimeout(r, 400 + Math.random() * 2000));
    await emit(bot.socket, 'chat:send', { text: LINES[1 + Math.floor(Math.random() * (LINES.length - 1))] });
  }

  // A dead bot tries once, so the server's refusal is visible in this console
  // rather than only in a test.
  if (!state.alive.includes(bot.playerId) && !bot.testedDead && !state.winner) {
    bot.testedDead = true;
    const refused = await emit(bot.socket, 'chat:send', { text: 'tôi chết rồi nhưng vẫn hóng' });
    console.log(
      refused.ok
        ? `  ⚠️  [${bot.name}] đã bị loại mà vẫn chat được — đây là bug`
        : `  🔇 [${bot.name}] bị loại, chat bị chặn: ${refused.error}`,
    );
  }

  const mrWhite = state as MrWhiteState;
  switch (state.phase) {
    case 'ROLE_REVEAL':
      if (!mrWhite.revealConfirmed.includes(bot.playerId)) {
        await emit(bot.socket, 'game:reveal-confirm');
      }
      return;

    case 'DESCRIPTION':
      if (mrWhite.order[mrWhite.turn] === bot.playerId) {
        // A beat of delay so a human can follow what is happening.
        await new Promise((r) => setTimeout(r, 900));
        const clue = CLUES[Math.floor(Math.random() * CLUES.length)];
        await emit(bot.socket, 'game:clue', { text: clue });
      }
      return;

    case 'VOTING': {
      const ballot = `${state.round}:${state.ballot.revote}`;
      if (bot.votedOn === ballot) return;
      if (!state.alive.includes(bot.playerId)) return;

      const choices = (state.ballot.candidates ?? state.alive).filter((id) => id !== bot.playerId);
      if (choices.length === 0) return;

      bot.votedOn = ballot;
      await new Promise((r) => setTimeout(r, 1200));
      await emit(bot.socket, 'game:vote', {
        targetId: choices[Math.floor(Math.random() * choices.length)],
      });
      return;
    }

    case 'GOLDEN_GUESS':
      if (mrWhite.goldenGuess?.playerId === bot.playerId && mrWhite.goldenGuess.correct === null) {
        await new Promise((r) => setTimeout(r, 1500));
        // Bots guess badly on purpose, so the game continues rather than ending
        // on a lucky hit.
        await emit(bot.socket, 'game:guess', { guess: 'không biết' });
      }
      return;

    default:
      return;
  }
}

const bots: Bot[] = [];
for (let i = 0; i < Math.min(COUNT, NAMES.length); i += 1) {
  bots.push(await spawn(NAMES[i], AVATARS[i]));
}

console.log(`\n${bots.length} bots in room ${CODE}. They confirm roles, give clues and vote.`);
console.log('Ctrl+C to remove them.\n');

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    for (const bot of bots) {
      void emit(bot.socket, 'room:leave');
      bot.socket.disconnect();
    }
    process.exit(0);
  });
}
