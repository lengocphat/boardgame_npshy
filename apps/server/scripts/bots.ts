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
import type { AckResult, MrWhiteState, RoomView, SecretView } from '@party/shared';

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

interface Bot {
  name: string;
  socket: Socket;
  playerId: string;
  secret?: SecretView;
  /** Ballot already voted in, so a bot votes once per round. */
  votedOn?: string;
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

  const joined = await emit(socket, 'room:join', { code: CODE });
  if (!joined.ok) throw new Error(`${name}: ${joined.error}`);
  await emit(socket, 'room:ready', { ready: true });

  const bot: Bot = { name, socket, playerId: session.playerId };
  socket.on('game:secret', (secret: SecretView) => {
    bot.secret = secret;
    console.log(`[${name}] role: ${secret.role}${secret.word ? ` (${secret.word})` : ''}`);
  });
  socket.on('room:state', (view: RoomView) => void react(bot, view));

  console.log(`[${name}] joined ${CODE}`);
  return bot;
}

/** Responds to whatever phase the room is now in. */
async function react(bot: Bot, view: RoomView): Promise<void> {
  const state = view.session?.publicState as MrWhiteState | undefined;
  if (!state) return;

  switch (state.phase) {
    case 'ROLE_REVEAL':
      if (!state.revealConfirmed.includes(bot.playerId)) {
        await emit(bot.socket, 'game:reveal-confirm');
      }
      return;

    case 'DESCRIPTION':
      if (state.order[state.turn] === bot.playerId) {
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
      if (state.goldenGuess?.playerId === bot.playerId && state.goldenGuess.correct === null) {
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
