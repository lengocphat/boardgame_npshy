import { z } from 'zod';

/**
 * The wire contract between web and server. Both sides import these types and
 * schemas so a payload cannot drift out of sync, and the server re-validates
 * every inbound payload with the same schema the client used to build it.
 *
 * Nothing in the server -> client payloads here may carry a role or a secret
 * word. Those travel only on `game:secret`, which is emitted to a single
 * player's private socket room — never to a game room.
 */

// --------------------------------------------------------------- primitives

export const nicknameSchema = z
  .string()
  .trim()
  .min(2, 'Tên phải có ít nhất 2 ký tự.')
  .max(20, 'Tên tối đa 20 ký tự.');

export const avatarSchema = z.string().min(1).max(16);

/** Join codes are 5 characters from an unambiguous alphabet (no I, O, 0, 1). */
export const roomCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-HJ-NP-Z2-9]{5}$/, 'Mã phòng gồm 5 ký tự.');

export const uuidSchema = z.uuid();

// ------------------------------------------------------------- public views

export type RoomStatus = 'LOBBY' | 'IN_GAME' | 'CLOSED';

export interface RoomPlayerView {
  playerId: string;
  nickname: string;
  avatar: string;
  isReady: boolean;
  /** Derived from the heartbeat, so clients do not each pick their own cutoff. */
  isOnline: boolean;
  joinedAt: string;
}

export interface RoomView {
  id: string;
  code: string;
  gameId: string;
  hostId: string;
  status: RoomStatus;
  settings: Record<string, unknown>;
  players: RoomPlayerView[];
  maxPlayers: number;
  /** Null until a game starts; carries only public state. */
  session: { id: string; phase: string; round: number; publicState: unknown } | null;
}

export interface SessionView {
  playerId: string;
  nickname: string;
  avatar: string;
}

// ------------------------------------------------------- client -> server

export const createRoomSchema = z.object({ gameId: z.string().min(1).max(32) });
export const joinRoomSchema = z.object({ code: roomCodeSchema });
export const readySchema = z.object({ ready: z.boolean() });
export const kickSchema = z.object({ targetId: uuidSchema });
export const settingsSchema = z.object({ settings: z.record(z.string(), z.unknown()) });

export type CreateRoomPayload = z.infer<typeof createRoomSchema>;
export type JoinRoomPayload = z.infer<typeof joinRoomSchema>;
export type ReadyPayload = z.infer<typeof readySchema>;
export type KickPayload = z.infer<typeof kickSchema>;
export type SettingsPayload = z.infer<typeof settingsSchema>;

/**
 * Every client->server event answers through a callback rather than a reply
 * event, so the caller can show an error next to the control that caused it.
 */
export type Ack<T = void> = (result: AckResult<T>) => void;

export type AckResult<T = void> =
  | ({ ok: true } & (T extends void ? { data?: undefined } : { data: T }))
  | { ok: false; error: string };

export const clueSchema = z.object({
  text: z.string().trim().min(1, 'Hãy nhập gợi ý.').max(60, 'Gợi ý tối đa 60 ký tự.'),
});
export const voteSchema = z.object({ targetId: uuidSchema });
export const guessSchema = z.object({
  guess: z.string().trim().min(1, 'Hãy nhập từ bạn đoán.').max(64),
});

export type CluePayload = z.infer<typeof clueSchema>;
export type VotePayload = z.infer<typeof voteSchema>;
export type GuessPayload = z.infer<typeof guessSchema>;

/**
 * A player's own role and word. Emitted only to `playerChannel(playerId)`.
 * If this shape ever appears in a room-wide broadcast, that is a bug.
 */
export interface SecretView {
  sessionId: string;
  /** A role name from whichever game is running. */
  role: string;
  /** Null for roles that are given no word — every role outside Mr. White. */
  word: string | null;
}

/**
 * Anything else one player may know that the room may not: a wolf's allies, a
 * seer's reading, the witch's victim. Emitted to `playerChannel(playerId)` only,
 * and shaped by the running game's `privateView`.
 */
export interface PrivateStateView {
  sessionId: string;
  state: unknown;
}

export const nightActionSchema = z.object({
  act: z.enum(['GUARD', 'WOLF', 'SEER', 'WITCH_SAVE', 'WITCH_POISON', 'WITCH_PASS', 'SHOOT']),
  /** Null for the acts that take no target, such as the witch passing. */
  targetId: uuidSchema.nullable().default(null),
});

export type NightActionPayload = z.infer<typeof nightActionSchema>;

/**
 * Every move a Cờ Tỉ Phú player makes on their own turn, as one event — the
 * same shape as `game:night-action`, for the same reason: six near-identical
 * handlers differing only in a verb are worse than one enum the server switches
 * on. Whose turn it is comes from the snapshot, never from the payload.
 */
export const monopolyMoveSchema = z.object({
  act: z.enum(['ROLL', 'PAY_BAIL', 'BUY', 'BUILD', 'SELL', 'END_TURN']),
  /** Board index, required by BUILD and SELL and ignored by the rest. */
  tile: z.number().int().min(0).max(39).nullable().default(null),
});

export type MonopolyMovePayload = z.infer<typeof monopolyMoveSchema>;

// --------------------------------------------------------------- voice chat

/**
 * WebRTC signalling payload. Opaque to the server, which only relays it to one
 * named peer — audio never passes through the backend.
 *
 * The SDP is not validated server-side on purpose: it is meaningful only to the
 * two browsers, and the receiving `RTCPeerConnection` rejects anything
 * malformed. What the server does enforce is *who* may be sent one.
 */
export const voiceSignalSchema = z.object({
  to: uuidSchema,
  signal: z.looseObject({ kind: z.enum(['offer', 'answer', 'ice']) }),
});

export type VoiceSignalPayload = z.infer<typeof voiceSignalSchema>;

export type VoiceSignal =
  | { kind: 'offer'; sdp: string }
  | { kind: 'answer'; sdp: string }
  | { kind: 'ice'; candidate: unknown };

export const chatSendSchema = z.object({
  text: z.string().trim().min(1, 'Tin nhắn trống.').max(300, 'Tin nhắn tối đa 300 ký tự.'),
});

export type ChatSendPayload = z.infer<typeof chatSendSchema>;

/**
 * A chat line. Author and timestamp are stamped by the server from the
 * authenticated socket — never taken from the payload, which carries only text.
 */
export interface ChatMessage {
  id: string;
  playerId: string;
  nickname: string;
  avatar: string;
  text: string;
  at: string;
}

/** How many recent lines a room keeps for someone who reloads. */
export const CHAT_HISTORY = 50;

export interface ClientToServerEvents {
  'chat:send': (payload: ChatSendPayload, ack: Ack) => void;
  /** Recent lines, for a client that just joined or reloaded. */
  'chat:history': (payload: Record<string, never>, ack: Ack<ChatMessage[]>) => void;
  /** Opt in to voice. Returns the peers already connected, to dial. */
  'voice:join': (payload: Record<string, never>, ack: Ack<{ peers: string[] }>) => void;
  'voice:leave': (payload: Record<string, never>, ack: Ack) => void;
  'voice:signal': (payload: VoiceSignalPayload, ack: Ack) => void;
  /**
   * Who the server authenticated this socket as.
   *
   * A request rather than a fire-once event on connect: a component that mounts
   * after the handshake would never see the event, and would wait forever for
   * an identity it already had.
   */
  'session:whoami': (payload: Record<string, never>, ack: Ack<SessionView>) => void;
  'game:start': (payload: Record<string, never>, ack: Ack<{ sessionId: string }>) => void;
  /** Acknowledges having seen your own role; the game waits for everyone. */
  'game:reveal-confirm': (payload: Record<string, never>, ack: Ack) => void;
  'game:clue': (payload: CluePayload, ack: Ack) => void;
  'game:vote': (payload: VotePayload, ack: Ack) => void;
  'game:guess': (payload: GuessPayload, ack: Ack) => void;
  /** A night move in Werewolf. The server resolves your role from your seat. */
  'game:night-action': (payload: NightActionPayload, ack: Ack) => void;
  /** A turn move in Cờ Tỉ Phú. Refused unless the snapshot says it is your turn. */
  'game:move': (payload: MonopolyMovePayload, ack: Ack) => void;
  /** Reports an expired deadline. The server re-checks against its own clock. */
  'game:advance': (payload: Record<string, never>, ack: Ack) => void;
  /** Host ends discussion early, or moves past an untimed phase. */
  'game:next': (payload: Record<string, never>, ack: Ack) => void;
  /** Re-requests your own secret, e.g. after a reconnect. */
  'game:resend-secret': (payload: Record<string, never>, ack: Ack) => void;
  'room:create': (payload: CreateRoomPayload, ack: Ack<{ roomId: string; code: string }>) => void;
  'room:join': (payload: JoinRoomPayload, ack: Ack<{ roomId: string }>) => void;
  /** Subscribes this socket to a room it is already a member of. */
  'room:watch': (payload: { roomId: string }, ack: Ack<RoomView>) => void;
  'room:ready': (payload: ReadyPayload, ack: Ack) => void;
  'room:kick': (payload: KickPayload, ack: Ack) => void;
  'room:settings': (payload: SettingsPayload, ack: Ack) => void;
  /** Host closes the results screen; everyone lands back in the lobby. */
  'room:to-lobby': (payload: Record<string, never>, ack: Ack) => void;
  'room:leave': (payload: Record<string, never>, ack: Ack) => void;
}

export interface ServerToClientEvents {
  /** Full public room state. Broadcast after every accepted mutation. */
  'room:state': (room: RoomView) => void;
  /** Your own role and word. Sent to one player, never to a room. */
  'game:secret': (secret: SecretView) => void;
  /** Your own view of the running game. Sent to one player, never to a room. */
  'game:private': (payload: PrivateStateView) => void;
  /** The room is gone (host closed it, or it expired). */
  'room:closed': (payload: { reason: string }) => void;
  /** You were removed; the client should navigate away. */
  'room:kicked': () => void;
  'chat:message': (message: ChatMessage) => void;
  'voice:peer-joined': (payload: { playerId: string }) => void;
  'voice:peer-left': (payload: { playerId: string }) => void;
  'voice:signal': (payload: { from: string; signal: VoiceSignal }) => void;
}

/** Socket.IO room holding everyone currently in voice for a game room. */
export function voiceChannel(roomId: string): string {
  return `voice:${roomId}`;
}

/** Private socket room a player's own secrets are delivered to. */
export function playerChannel(playerId: string): string {
  return `player:${playerId}`;
}

export function roomChannel(roomId: string): string {
  return `room:${roomId}`;
}

/** A player is treated as disconnected once their heartbeat is this stale. */
export const OFFLINE_AFTER_MS = 45_000;
