import { createHash, randomBytes } from 'node:crypto';
import { parse as parseCookie } from 'cookie';
import type { SessionView } from '@party/shared';
import { db } from './db';

export const SESSION_COOKIE = 'pbg_session';
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

/**
 * The cookie carries the raw token; only this digest is stored. A database
 * dump therefore does not hand over anyone's session.
 *
 * Plain SHA-256 with no salt is deliberate: the token is 256 bits of CSPRNG
 * output, not a password, so there is nothing to brute-force and nothing for a
 * rainbow table to precompute.
 */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function newToken(): string {
  return randomBytes(32).toString('hex');
}

/**
 * Resolves the caller from a raw token. Returns null rather than throwing so
 * callers decide whether an anonymous visitor is acceptable.
 *
 * This is the ONLY way a request becomes a player. Nothing downstream may
 * accept a playerId from a request body or socket payload.
 */
export async function playerFromToken(token: string | undefined): Promise<SessionView | null> {
  if (!token) return null;

  const player = await db.player.findUnique({
    where: { tokenHash: hashToken(token) },
    select: { id: true, nickname: true, avatar: true },
  });

  if (!player) return null;
  return { playerId: player.id, nickname: player.nickname, avatar: player.avatar };
}

/** Pulls the session token out of a raw Cookie header. */
export function tokenFromCookieHeader(header: string | undefined): string | undefined {
  if (!header) return undefined;
  return parseCookie(header)[SESSION_COOKIE];
}

export interface CreatedSession {
  session: SessionView;
  /** Present only when a new identity was minted and a cookie must be set. */
  token?: string;
}

/**
 * Creates a guest identity, or renames the existing one.
 *
 * Re-issuing for a caller who already has a token updates their profile rather
 * than minting a second identity, so a refresh cannot orphan their seat in a
 * room they already joined.
 */
export async function createOrUpdateSession(
  existingToken: string | undefined,
  nickname: string,
  avatar: string,
): Promise<CreatedSession> {
  const existing = await playerFromToken(existingToken);

  if (existing) {
    const updated = await db.player.update({
      where: { id: existing.playerId },
      data: { nickname, avatar },
      select: { id: true, nickname: true, avatar: true },
    });
    return {
      session: { playerId: updated.id, nickname: updated.nickname, avatar: updated.avatar },
      };
  }

  const token = newToken();
  const created = await db.player.create({
    data: { tokenHash: hashToken(token), nickname, avatar },
    select: { id: true, nickname: true, avatar: true },
  });

  return {
    session: { playerId: created.id, nickname: created.nickname, avatar: created.avatar },
    token,
  };
}
