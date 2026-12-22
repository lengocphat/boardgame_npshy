import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import { z } from 'zod';
import {
  clueSchema,
  createRoomSchema,
  guessSchema,
  joinRoomSchema,
  kickSchema,
  playerChannel,
  readySchema,
  roomChannel,
  settingsSchema,
  voiceChannel,
  voiceSignalSchema,
  voteSchema,
  type Ack,
  type ClientToServerEvents,
  type ServerToClientEvents,
  type SessionView,
} from '@party/shared';
import { config, isAllowedOrigin } from './config';
import { AppError, toClientMessage } from './errors';
import { playerFromToken, tokenFromCookieHeader } from './auth';
import {
  createRoom,
  getRoomView,
  heartbeat,
  joinRoom,
  kickPlayer,
  leaveRoom,
  requireMembership,
  roomsForPlayer,
  setReady,
  updateSettings,
} from './repositories/rooms';
import {
  advanceOnDeadline,
  applyAction,
  castVote,
  hostAdvance,
  latestSessionId,
  secretFor,
  startGame,
} from './repositories/games';

interface SocketData {
  player: SessionView;
}

type GameSocket = Socket<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;

/**
 * Payload schema for events that carry no data.
 *
 * Accepts null and undefined as well as an object: Socket.IO serialises a
 * missing argument to null, so a strict object schema rejects a caller that
 * simply had nothing to send.
 */
const NO_PAYLOAD = z.object({}).loose().nullish();

/** Heartbeats arrive on a timer; only refresh the row this often. */
const PRESENCE_REFRESH_MS = 15_000;

export function attachSocketServer(httpServer: HttpServer): Server {
  const io = new Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>(
    httpServer,
    {
      // Behind the tunnel both apps share one hostname, so this is only doing
      // work in local development where ports differ.
      cors: {
        origin: (origin, callback) => callback(null, isAllowedOrigin(origin)),
        credentials: true,
      },
      // Socket.IO's own heartbeat; separate from room presence.
      pingInterval: 20_000,
      pingTimeout: 20_000,
    },
  );

  /**
   * Authentication happens once, here. The socket carries the resolved player
   * for its whole lifetime and handlers read `socket.data.player` — no handler
   * may take a playerId from a payload.
   */
  io.use(async (socket, next) => {
    try {
      const token = tokenFromCookieHeader(socket.request.headers.cookie);
      const player = await playerFromToken(token);
      if (!player) {
        next(new Error('Chưa có phiên chơi. Hãy đặt tên trước.'));
        return;
      }
      (socket.data as SocketData).player = player;
      next();
    } catch (error) {
      next(new Error(toClientMessage(error, 'socket-auth')));
    }
  });

  io.on('connection', (socket) => {
    const { player } = socket.data;

    // Private channel for this player's own secrets. Role and word are only
    // ever emitted here, never to a room channel.
    void socket.join(playerChannel(player.playerId));

    registerRoomHandlers(io, socket);
  });

  return io;
}

/** Broadcasts the public room view to everyone watching that room. */
async function publish(io: Server, roomId: string): Promise<void> {
  const view = await getRoomView(roomId);
  io.to(roomChannel(roomId)).emit('room:state', view);
}

/**
 * Wraps a handler so every event validates its payload, resolves errors into
 * the ack, and never leaks an internal message.
 */
function handler<TSchema extends z.ZodType, TResult>(
  schema: TSchema,
  context: string,
  run: (payload: z.infer<TSchema>, socket: GameSocket) => Promise<TResult>,
) {
  return async (raw: unknown, ack: Ack<TResult>, socket: GameSocket): Promise<void> => {
    const reply = typeof ack === 'function' ? ack : () => {};
    try {
      const parsed = schema.safeParse(raw);
      if (!parsed.success) {
        reply({ ok: false, error: parsed.error.issues[0]?.message ?? 'Dữ liệu không hợp lệ.' });
        return;
      }
      const data = await run(parsed.data, socket);
      reply({ ok: true, data } as never);
    } catch (error) {
      reply({ ok: false, error: toClientMessage(error, context) });
    }
  };
}

function registerRoomHandlers(io: Server, socket: GameSocket): void {
  const { player } = socket.data;
  let lastPresence = 0;

  /** Refreshes presence at most every PRESENCE_REFRESH_MS, from real traffic. */
  const touch = async (roomId: string) => {
    const now = Date.now();
    if (now - lastPresence < PRESENCE_REFRESH_MS) return;
    lastPresence = now;
    await heartbeat(player.playerId, roomId);
  };

  const whoami = handler(NO_PAYLOAD, 'session:whoami', async () => player);
  socket.on('session:whoami', (payload, ack) => void whoami(payload, ack, socket));

  const create = handler(createRoomSchema, 'room:create', async ({ gameId }) => {
    const room = await createRoom(player, gameId);
    await socket.join(roomChannel(room.roomId));
    await publish(io, room.roomId);
    return room;
  });
  socket.on('room:create', (payload, ack) => void create(payload, ack, socket));

  const join = handler(joinRoomSchema, 'room:join', async ({ code }) => {
    const result = await joinRoom(player, code);
    await socket.join(roomChannel(result.roomId));
    await publish(io, result.roomId);
    return result;
  });
  socket.on('room:join', (payload, ack) => void join(payload, ack, socket));

  // Subscribes an already-joined player, e.g. after a reload or reconnect.
  const watch = handler(z.object({ roomId: z.uuid() }), 'room:watch', async ({ roomId }) => {
    await requireMembership(roomId, player.playerId);
    await socket.join(roomChannel(roomId));
    await heartbeat(player.playerId, roomId);
    const view = await getRoomView(roomId);
    io.to(roomChannel(roomId)).emit('room:state', view);
    return view;
  });
  socket.on('room:watch', (payload, ack) => void watch(payload, ack, socket));

  const ready = handler(readySchema, 'room:ready', async ({ ready: value }) => {
    const roomId = await currentRoom(socket);
    await setReady(player.playerId, roomId, value);
    await publish(io, roomId);
  });
  socket.on('room:ready', (payload, ack) => void ready(payload, ack, socket));

  const kick = handler(kickSchema, 'room:kick', async ({ targetId }) => {
    const roomId = await currentRoom(socket);
    await kickPlayer(player.playerId, roomId, targetId);
    io.to(playerChannel(targetId)).emit('room:kicked');
    await publish(io, roomId);
  });
  socket.on('room:kick', (payload, ack) => void kick(payload, ack, socket));

  const settings = handler(settingsSchema, 'room:settings', async ({ settings: value }) => {
    const roomId = await currentRoom(socket);
    await updateSettings(player.playerId, roomId, value);
    await publish(io, roomId);
  });
  socket.on('room:settings', (payload, ack) => void settings(payload, ack, socket));

  const leave = handler(NO_PAYLOAD, 'room:leave', async () => {
    const roomId = await currentRoom(socket);
    await leaveRoom(player.playerId, roomId);
    await socket.leave(roomChannel(roomId));
    await publish(io, roomId);
  });
  socket.on('room:leave', (payload, ack) => void leave(payload, ack, socket));

  registerGameHandlers(io, socket);
  registerVoiceHandlers(io, socket);

  socket.onAny(() => {
    const roomId = subscribedRoom(socket);
    if (roomId) void touch(roomId);
  });
}

/** Sends a player their own role and word, on their private channel only. */
async function deliverSecret(io: Server, sessionId: string, playerId: string): Promise<void> {
  const secret = await secretFor(sessionId, playerId);
  if (secret) io.to(playerChannel(playerId)).emit('game:secret', secret);
}

function registerGameHandlers(io: Server, socket: GameSocket): void {
  const { player } = socket.data;

  const start = handler(NO_PAYLOAD, 'game:start', async () => {
    const roomId = await currentRoom(socket);
    const { sessionId, secrets } = await startGame(player.playerId, roomId);

    // Each player's role goes to their own channel. Nothing role-shaped is
    // ever put on the room channel.
    for (const playerId of Object.keys(secrets)) {
      await deliverSecret(io, sessionId, playerId);
    }
    await publish(io, roomId);
    return { sessionId };
  });
  socket.on('game:start', (payload, ack) => void start(payload, ack, socket));

  const resend = handler(NO_PAYLOAD, 'game:resend-secret', async () => {
    const roomId = await currentRoom(socket);
    await requireMembership(roomId, player.playerId);
    const sessionId = await latestSessionId(roomId);
    if (!sessionId) throw new AppError('Chưa có ván đấu nào đang diễn ra.', 409);
    await deliverSecret(io, sessionId, player.playerId);
  });
  socket.on('game:resend-secret', (payload, ack) => void resend(payload, ack, socket));

  const confirm = handler(NO_PAYLOAD, 'game:reveal-confirm', async () => {
    const roomId = await currentRoom(socket);
    await applyAction(player.playerId, roomId, () => ({
      type: 'CONFIRM_REVEAL',
      playerId: player.playerId,
    }));
    await publish(io, roomId);
  });
  socket.on('game:reveal-confirm', (payload, ack) => void confirm(payload, ack, socket));

  const clue = handler(clueSchema, 'game:clue', async ({ text }) => {
    const roomId = await currentRoom(socket);
    await applyAction(player.playerId, roomId, (session) => {
      // Guarded here so an out-of-turn submit gets a message rather than being
      // silently dropped by the reducer.
      if (session.state.phase !== 'DESCRIPTION') throw new AppError('Chưa tới lượt mô tả.', 409);
      if (session.state.order[session.state.turn] !== player.playerId) {
        throw new AppError('Chưa tới lượt bạn.', 409);
      }
      return { type: 'SUBMIT_CLUE', playerId: player.playerId, text };
    });
    await publish(io, roomId);
  });
  socket.on('game:clue', (payload, ack) => void clue(payload, ack, socket));

  const vote = handler(voteSchema, 'game:vote', async ({ targetId }) => {
    const roomId = await currentRoom(socket);
    await castVote(player.playerId, roomId, targetId);
    await publish(io, roomId);
  });
  socket.on('game:vote', (payload, ack) => void vote(payload, ack, socket));

  const guess = handler(guessSchema, 'game:guess', async ({ guess: word }) => {
    const roomId = await currentRoom(socket);
    await applyAction(player.playerId, roomId, (session) => {
      if (session.state.phase !== 'GOLDEN_GUESS') throw new AppError('Chưa tới lượt đoán.', 409);
      if (session.state.goldenGuess?.playerId !== player.playerId) {
        throw new AppError('Chỉ Mr. White vừa bị loại mới được đoán.', 403);
      }
      return { type: 'GOLDEN_GUESS', playerId: player.playerId, guess: word };
    });
    await publish(io, roomId);
  });
  socket.on('game:guess', (payload, ack) => void guess(payload, ack, socket));

  // Host may also end discussion early; otherwise this is a timer report.
  const advance = handler(NO_PAYLOAD, 'game:advance', async () => {
    const roomId = await currentRoom(socket);
    const next = await advanceOnDeadline(roomId);
    if (next) await publish(io, roomId);
  });
  socket.on('game:advance', (payload, ack) => void advance(payload, ack, socket));

  const next = handler(NO_PAYLOAD, 'game:next', async () => {
    const roomId = await currentRoom(socket);
    await hostAdvance(player.playerId, roomId);
    await publish(io, roomId);
  });
  socket.on('game:next', (payload, ack) => void next(payload, ack, socket));
}

/**
 * Voice signalling relay.
 *
 * The server never sees or forwards audio — peers connect directly over
 * WebRTC. All it does is pass offers, answers and ICE candidates between two
 * players who are both in the same room, and track who is currently in voice.
 */
function registerVoiceHandlers(io: Server, socket: GameSocket): void {
  const { player } = socket.data;

  /** Player ids currently in voice for a room, excluding this socket. */
  async function peersIn(roomId: string): Promise<string[]> {
    const sockets = await io.in(voiceChannel(roomId)).fetchSockets();
    return sockets
      .map((s) => (s.data as SocketData).player?.playerId)
      .filter((id): id is string => Boolean(id) && id !== player.playerId);
  }

  const join = handler(NO_PAYLOAD, 'voice:join', async () => {
    const roomId = await currentRoom(socket);
    await requireMembership(roomId, player.playerId);

    const peers = await peersIn(roomId);
    await socket.join(voiceChannel(roomId));
    socket.to(voiceChannel(roomId)).emit('voice:peer-joined', { playerId: player.playerId });
    return { peers };
  });
  socket.on('voice:join', (payload, ack) => void join(payload, ack, socket));

  const leave = handler(NO_PAYLOAD, 'voice:leave', async () => {
    const roomId = subscribedRoom(socket);
    if (!roomId) return;
    await socket.leave(voiceChannel(roomId));
    io.to(voiceChannel(roomId)).emit('voice:peer-left', { playerId: player.playerId });
  });
  socket.on('voice:leave', (payload, ack) => void leave(payload, ack, socket));

  const signal = handler(voiceSignalSchema, 'voice:signal', async ({ to, signal: data }) => {
    const roomId = await currentRoom(socket);
    // Both ends must hold a seat in this room, so a signal cannot be aimed at
    // an arbitrary player elsewhere on the platform.
    await requireMembership(roomId, player.playerId);
    await requireMembership(roomId, to);

    io.to(playerChannel(to)).emit('voice:signal', {
      from: player.playerId,
      signal: data as never,
    });
  });
  socket.on('voice:signal', (payload, ack) => void signal(payload, ack, socket));

  // A closed tab must not leave a ghost in the peer list.
  socket.on('disconnect', () => {
    const roomId = subscribedRoom(socket);
    if (roomId) {
      io.to(voiceChannel(roomId)).emit('voice:peer-left', { playerId: player.playerId });
    }
  });
}

/** The room channel this socket is currently subscribed to, if any. */
function subscribedRoom(socket: GameSocket): string | null {
  for (const room of socket.rooms) {
    if (room.startsWith('room:')) return room.slice('room:'.length);
  }
  return null;
}

/**
 * Resolves which room an action applies to from the socket's subscription
 * rather than from the payload, so a client cannot act on a room it never
 * joined by naming its id.
 */
async function currentRoom(socket: GameSocket): Promise<string> {
  const fromSocket = subscribedRoom(socket);
  if (fromSocket) return fromSocket;

  // A reconnected socket may not have resubscribed yet; fall back to the seat
  // the database says it holds, but only if that is unambiguous.
  const rooms = await roomsForPlayer(socket.data.player.playerId);
  if (rooms.length === 1) {
    await socket.join(roomChannel(rooms[0]));
    return rooms[0];
  }
  throw new AppError('Chưa vào phòng nào.', 409);
}
