import { createServer, type Server as HttpServer } from 'node:http';
import { type AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io as connect, type Socket } from 'socket.io-client';
import type { AckResult, RoomView } from '@party/shared';
import { createHttpApp } from './http';
import { attachSocketServer } from './socket';
import { db } from './db';

/**
 * Exercises the real socket server against the real database — no mocks. This
 * is the only way to prove authorisation actually holds, because every check
 * lives in application code now that there is no RLS backstop.
 *
 * Requires DATABASE_URL. Run with: npm run test --workspace=@party/server
 */

let httpServer: HttpServer;
let origin: string;
const sockets: Socket[] = [];
const createdPlayerIds: string[] = [];

/** Signs up a guest over HTTP, then opens a socket carrying its cookie. */
async function newPlayer(nickname: string): Promise<{ socket: Socket; playerId: string }> {
  const response = await fetch(`${origin}/api/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nickname, avatar: '🦊' }),
  });
  expect(response.status).toBe(200);

  const cookie = response.headers.get('set-cookie');
  expect(cookie, 'session endpoint must set a cookie').toBeTruthy();
  const { session } = (await response.json()) as { session: { playerId: string } };
  createdPlayerIds.push(session.playerId);

  const socket = connect(origin, {
    transports: ['websocket'],
    extraHeaders: { cookie: cookie!.split(';')[0] },
  });
  sockets.push(socket);

  await new Promise<void>((resolve, reject) => {
    socket.on('connect', () => resolve());
    socket.on('connect_error', (error) => reject(error));
  });

  return { socket, playerId: session.playerId };
}

function emit<T>(socket: Socket, event: string, payload: unknown = {}): Promise<AckResult<T>> {
  return new Promise((resolve) => socket.emit(event, payload, resolve));
}

/** Resolves on the next room:state this socket receives. */
function nextState(socket: Socket): Promise<RoomView> {
  return new Promise((resolve) => socket.once('room:state', resolve));
}

beforeAll(async () => {
  httpServer = createServer(createHttpApp());
  attachSocketServer(httpServer);
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
});

afterAll(async () => {
  for (const socket of sockets) socket.disconnect();
  // Players cascade to their seats, rooms and sessions.
  if (createdPlayerIds.length > 0) {
    await db.room.deleteMany({ where: { hostId: { in: createdPlayerIds } } });
    await db.player.deleteMany({ where: { id: { in: createdPlayerIds } } });
  }
  await db.$disconnect();
  await new Promise<void>((resolve) => httpServer.close(() => resolve()));
});

describe('guest sessions', () => {
  it('rejects a socket with no session cookie', async () => {
    const socket = connect(origin, { transports: ['websocket'] });
    sockets.push(socket);

    const error = await new Promise<Error>((resolve) => {
      socket.on('connect_error', resolve);
      socket.on('connect', () => resolve(new Error('connected without a session')));
    });
    expect(error.message).toMatch(/phiên chơi/i);
  });

  it('rejects a nickname that is too short', async () => {
    const response = await fetch(`${origin}/api/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'a', avatar: '🦊' }),
    });
    expect(response.status).toBe(400);
  });

  it('stores only a hash of the session token', async () => {
    const response = await fetch(`${origin}/api/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'HashCheck', avatar: '🐼' }),
    });
    const rawToken = response.headers.get('set-cookie')!.split('=')[1].split(';')[0];
    const { session } = (await response.json()) as { session: { playerId: string } };
    createdPlayerIds.push(session.playerId);

    const row = await db.player.findUnique({
      where: { id: session.playerId },
      select: { tokenHash: true },
    });
    expect(row!.tokenHash).not.toBe(rawToken);
    expect(row!.tokenHash).toHaveLength(64);
  });
});

describe('room lifecycle', () => {
  it('creates a room and seats the host', async () => {
    const host = await newPlayer('Host1');
    const result = await emit<{ roomId: string; code: string }>(host.socket, 'room:create', {
      gameId: 'mr-white',
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.code).toMatch(/^[A-HJ-NP-Z2-9]{5}$/);

    const view = await emit<RoomView>(host.socket, 'room:watch', { roomId: result.data.roomId });
    expect(view.ok).toBe(true);
    if (!view.ok) return;
    expect(view.data.hostId).toBe(host.playerId);
    expect(view.data.players).toHaveLength(1);
  });

  it('broadcasts the roster to both devices when a second player joins', async () => {
    const host = await newPlayer('Host2');
    const created = await emit<{ roomId: string; code: string }>(host.socket, 'room:create', {
      gameId: 'mr-white',
    });
    if (!created.ok) throw new Error('setup failed');

    const guest = await newPlayer('Guest2');
    const hostSees = nextState(host.socket);

    const joined = await emit<{ roomId: string }>(guest.socket, 'room:join', {
      code: created.data.code,
    });
    expect(joined.ok).toBe(true);

    // The host's screen must update without asking for it.
    const view = await hostSees;
    expect(view.players.map((p) => p.nickname).sort()).toEqual(['Guest2', 'Host2']);
  });

  it('rejects a wrong room code', async () => {
    const player = await newPlayer('Lost');
    const result = await emit(player.socket, 'room:join', { code: 'ZZZZZ' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/không tìm thấy/i);
  });

  it('rejects a malformed room code before touching the database', async () => {
    const player = await newPlayer('Malformed');
    const result = await emit(player.socket, 'room:join', { code: 'abc' });
    expect(result.ok).toBe(false);
  });

  it('propagates ready state to the other device', async () => {
    const host = await newPlayer('Host3');
    const created = await emit<{ roomId: string; code: string }>(host.socket, 'room:create', {
      gameId: 'mr-white',
    });
    if (!created.ok) throw new Error('setup failed');

    const guest = await newPlayer('Guest3');
    await emit(guest.socket, 'room:join', { code: created.data.code });

    const hostSees = nextState(host.socket);
    await emit(guest.socket, 'room:ready', { ready: true });
    const view = await hostSees;

    expect(view.players.find((p) => p.nickname === 'Guest3')?.isReady).toBe(true);
  });
});

describe('authorisation', () => {
  it('refuses to let a non-host kick anyone', async () => {
    const host = await newPlayer('Host4');
    const created = await emit<{ roomId: string; code: string }>(host.socket, 'room:create', {
      gameId: 'mr-white',
    });
    if (!created.ok) throw new Error('setup failed');

    const guest = await newPlayer('Guest4');
    await emit(guest.socket, 'room:join', { code: created.data.code });

    const result = await emit(guest.socket, 'room:kick', { targetId: host.playerId });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/chủ phòng/i);
  });

  it('refuses to let a stranger watch a room they never joined', async () => {
    const host = await newPlayer('Host5');
    const created = await emit<{ roomId: string; code: string }>(host.socket, 'room:create', {
      gameId: 'mr-white',
    });
    if (!created.ok) throw new Error('setup failed');

    const stranger = await newPlayer('Stranger');
    const result = await emit(stranger.socket, 'room:watch', { roomId: created.data.roomId });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/không ở trong phòng/i);
  });

  it('lets the host kick, and tells the kicked player', async () => {
    const host = await newPlayer('Host6');
    const created = await emit<{ roomId: string; code: string }>(host.socket, 'room:create', {
      gameId: 'mr-white',
    });
    if (!created.ok) throw new Error('setup failed');

    const guest = await newPlayer('Guest6');
    await emit(guest.socket, 'room:join', { code: created.data.code });

    const kickedNotice = new Promise<void>((resolve) => guest.socket.once('room:kicked', () => resolve()));
    const result = await emit(host.socket, 'room:kick', { targetId: guest.playerId });
    expect(result.ok).toBe(true);
    await kickedNotice;

    const view = await emit<RoomView>(host.socket, 'room:watch', { roomId: created.data.roomId });
    if (!view.ok) return;
    expect(view.data.players).toHaveLength(1);

    // A kicked player must not be able to walk back in.
    const rejoin = await emit(guest.socket, 'room:join', { code: created.data.code });
    expect(rejoin.ok).toBe(false);
  });

  it('rejects settings that would make the game unplayable', async () => {
    const host = await newPlayer('Host7');
    const created = await emit<{ roomId: string }>(host.socket, 'room:create', {
      gameId: 'mr-white',
    });
    if (!created.ok) throw new Error('setup failed');

    const result = await emit(host.socket, 'room:settings', {
      settings: { undercovers: 0, mrWhites: 0 },
    });
    expect(result.ok).toBe(false);
  });
});

describe('ICE servers', () => {
  it('refuses to hand credentials to a caller with no session', async () => {
    const response = await fetch(`${origin}/api/ice`);
    expect(response.status).toBe(401);
  });

  it('serves STUN when no TURN relay is configured', async () => {
    const session = await fetch(`${origin}/api/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'IceOne', avatar: '🧊' }),
    });
    const cookie = session.headers.get('set-cookie')!.split(';')[0];
    createdPlayerIds.push(((await session.json()) as { session: { playerId: string } }).session.playerId);

    const response = await fetch(`${origin}/api/ice`, { headers: { cookie } });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { iceServers: { urls: string[] }[]; turn: boolean };

    // The default config has no TURN, so nothing here may carry a credential.
    expect(body.turn).toBe(false);
    expect(body.iceServers.length).toBeGreaterThan(0);
    expect(body.iceServers.every((s) => s.urls.every((u) => u.startsWith('stun:')))).toBe(true);
    expect(JSON.stringify(body)).not.toContain('credential');
  });

});

describe('voice signalling', () => {
  /** Resolves on the next event of this name, or rejects after `ms`. */
  function waitFor<T>(socket: Socket, event: string, ms = 2000): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout waiting for ${event}`)), ms);
      socket.once(event, (payload: T) => {
        clearTimeout(timer);
        resolve(payload);
      });
    });
  }

  async function roomWithTwo(label: string) {
    const host = await newPlayer(`VH${label}`);
    const created = await emit<{ roomId: string; code: string }>(host.socket, 'room:create', {
      gameId: 'mr-white',
    });
    if (!created.ok) throw new Error('setup failed');
    const guest = await newPlayer(`VG${label}`);
    await emit(guest.socket, 'room:join', { code: created.data.code });
    return { host, guest, code: created.data.code, roomId: created.data.roomId };
  }

  it('reports existing voice peers to a joiner', async () => {
    const { host, guest } = await roomWithTwo('1');

    const first = await emit<{ peers: string[] }>(host.socket, 'voice:join');
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.data.peers).toEqual([]);

    const announced = waitFor<{ playerId: string }>(host.socket, 'voice:peer-joined');
    const second = await emit<{ peers: string[] }>(guest.socket, 'voice:join');
    if (!second.ok) return;

    // The joiner learns who to dial; the existing peer is told someone arrived.
    expect(second.data.peers).toEqual([host.playerId]);
    expect((await announced).playerId).toBe(guest.playerId);
  });

  it('relays a signal to the named peer only', async () => {
    const { host, guest } = await roomWithTwo('2');
    await emit(host.socket, 'voice:join');
    await emit(guest.socket, 'voice:join');

    const incoming = waitFor<{ from: string; signal: { kind: string; sdp: string } }>(
      guest.socket,
      'voice:signal',
    );
    const sent = await emit(host.socket, 'voice:signal', {
      to: guest.playerId,
      signal: { kind: 'offer', sdp: 'v=0 fake-sdp' },
    });
    expect(sent.ok).toBe(true);

    const received = await incoming;
    expect(received.from).toBe(host.playerId);
    expect(received.signal.kind).toBe('offer');
    expect(received.signal.sdp).toBe('v=0 fake-sdp');
  });

  it('refuses to relay a signal to someone outside the room', async () => {
    const { host } = await roomWithTwo('3');
    await emit(host.socket, 'voice:join');

    const outsider = await newPlayer('VOutsider');
    const result = await emit(host.socket, 'voice:signal', {
      to: outsider.playerId,
      signal: { kind: 'offer', sdp: 'v=0' },
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/không ở trong phòng/i);
  });

  it('rejects a malformed signal', async () => {
    const { host } = await roomWithTwo('4');
    await emit(host.socket, 'voice:join');

    const badKind = await emit(host.socket, 'voice:signal', {
      to: host.playerId,
      signal: { kind: 'nonsense' },
    });
    expect(badKind.ok).toBe(false);

    const badTarget = await emit(host.socket, 'voice:signal', {
      to: 'not-a-uuid',
      signal: { kind: 'offer', sdp: '' },
    });
    expect(badTarget.ok).toBe(false);
  });

  it('tells the room when someone drops out of voice', async () => {
    const { host, guest } = await roomWithTwo('5');
    await emit(host.socket, 'voice:join');
    await emit(guest.socket, 'voice:join');

    const left = waitFor<{ playerId: string }>(host.socket, 'voice:peer-left');
    await emit(guest.socket, 'voice:leave');
    expect((await left).playerId).toBe(guest.playerId);
  });
});

describe('host migration', () => {
  it('hands the room to the longest-present player when the host leaves', async () => {
    const host = await newPlayer('Host8');
    const created = await emit<{ roomId: string; code: string }>(host.socket, 'room:create', {
      gameId: 'mr-white',
    });
    if (!created.ok) throw new Error('setup failed');

    const guest = await newPlayer('Guest8');
    await emit(guest.socket, 'room:join', { code: created.data.code });

    await emit(host.socket, 'room:leave', {});

    const view = await emit<RoomView>(guest.socket, 'room:watch', { roomId: created.data.roomId });
    expect(view.ok).toBe(true);
    if (!view.ok) return;
    expect(view.data.hostId).toBe(guest.playerId);
    expect(view.data.players).toHaveLength(1);
  });

  it('closes a room once the last player leaves', async () => {
    const host = await newPlayer('Host9');
    const created = await emit<{ roomId: string }>(host.socket, 'room:create', {
      gameId: 'mr-white',
    });
    if (!created.ok) throw new Error('setup failed');

    await emit(host.socket, 'room:leave', {});

    const room = await db.room.findUnique({
      where: { id: created.data.roomId },
      select: { status: true },
    });
    expect(room?.status).toBe('CLOSED');
  });
});
