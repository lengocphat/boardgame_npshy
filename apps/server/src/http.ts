import express, { type Request, type Response, type NextFunction } from 'express';
import { serialize as serializeCookie } from 'cookie';
import { avatarSchema, nicknameSchema } from '@party/shared';
import { z } from 'zod';
import { config, isAllowedOrigin } from './config';
import { toClientMessage } from './errors';
import {
  SESSION_COOKIE,
  SESSION_MAX_AGE_SECONDS,
  createOrUpdateSession,
  playerFromToken,
  tokenFromCookieHeader,
} from './auth';
import { db, pingDatabase } from './db';
import { iceServersFor, turnProvider } from './ice';

const sessionSchema = z.object({ nickname: nicknameSchema, avatar: avatarSchema });

/**
 * Minimal fixed-window limiter, per IP per route.
 *
 * In-memory on purpose: a single backend instance is the stated deployment, and
 * the brief says not to add Redis without a demonstrated need. The cost is that
 * the window resets on restart, which is acceptable for abuse this shape.
 */
function rateLimit(limit: number, windowMs: number) {
  const hits = new Map<string, { count: number; resetAt: number }>();

  return (request: Request, response: Response, next: NextFunction): void => {
    const key = `${request.ip ?? 'unknown'}:${request.path}`;
    const now = Date.now();
    const entry = hits.get(key);

    if (!entry || now > entry.resetAt) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }

    if (entry.count >= limit) {
      response.status(429).json({ error: 'Thao tác quá nhanh. Thử lại sau giây lát.' });
      return;
    }

    entry.count += 1;
    next();

    // Opportunistic cleanup so the map cannot grow without bound.
    if (hits.size > 5_000) {
      for (const [k, v] of hits) if (now > v.resetAt) hits.delete(k);
    }
  };
}

/** Allows the web app's origin to send the session cookie in development. */
function cors(request: Request, response: Response, next: NextFunction): void {
  const origin = request.headers.origin;
  if (origin && isAllowedOrigin(origin)) {
    response.setHeader('Access-Control-Allow-Origin', origin);
    response.setHeader('Access-Control-Allow-Credentials', 'true');
    response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    response.setHeader('Vary', 'Origin');
  }
  if (request.method === 'OPTIONS') {
    response.status(204).end();
    return;
  }
  next();
}

export function createHttpApp() {
  const app = express();
  app.set('trust proxy', 1); // Behind Nginx / Cloudflare Tunnel.
  app.use(cors);
  app.use(express.json({ limit: '32kb' }));

  app.get('/health', async (_request, response) => {
    const database = await pingDatabase();
    response.status(database ? 200 : 503).json({
      ok: database,
      database,
      uptime: process.uptime(),
    });
  });

  app.get('/api/session', async (request, response) => {
    const token = tokenFromCookieHeader(request.headers.cookie);
    response.json({ session: await playerFromToken(token) });
  });

  /**
   * ICE servers for voice chat, with freshly minted TURN credentials.
   *
   * Behind a session check: the credentials are short-lived but they are still
   * credentials, and an open endpoint would hand anyone a relay.
   */
  app.get('/api/ice', async (request, response) => {
    const player = await playerFromToken(tokenFromCookieHeader(request.headers.cookie));
    if (!player) {
      response.status(401).json({ error: 'Chưa có phiên chơi.' });
      return;
    }
    response.setHeader('Cache-Control', 'no-store');
    const provider = turnProvider();
    response.json({
      iceServers: await iceServersFor(player.playerId),
      turn: provider !== 'none',
      // Named so a failing player can be told which relay was even in play.
      provider,
    });
  });

  /**
   * Word categories the host can pick from, with how many pairs each holds.
   *
   * Only names and counts — never the pairs themselves, since the civilian and
   * undercover words are stored together and knowing the pairing would let an
   * Undercover derive the other word.
   */
  app.get('/api/categories', async (request, response) => {
    const player = await playerFromToken(tokenFromCookieHeader(request.headers.cookie));
    if (!player) {
      response.status(401).json({ error: 'Chưa có phiên chơi.' });
      return;
    }

    const [categories, counts] = await Promise.all([
      db.wordCategory.findMany({ orderBy: { id: 'asc' } }),
      db.wordPair.groupBy({ by: ['categoryId', 'lang'], _count: { _all: true } }),
    ]);

    response.json({
      categories: categories.map((category) => ({
        id: category.id,
        nameVi: category.nameVi,
        nameEn: category.nameEn,
        counts: Object.fromEntries(
          counts
            .filter((row) => row.categoryId === category.id)
            .map((row) => [row.lang, row._count._all]),
        ) as Record<string, number>,
      })),
    });
  });

  /**
   * Mints or renames a guest identity. This exists over HTTP rather than on the
   * socket because only an HTTP response can set an httpOnly cookie, and the
   * socket handshake then authenticates from that cookie.
   */
  app.post('/api/session', rateLimit(config.SESSION_RATE_LIMIT, 60_000), async (request, response) => {
    const parsed = sessionSchema.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu không hợp lệ.' });
      return;
    }

    try {
      const token = tokenFromCookieHeader(request.headers.cookie);
      const result = await createOrUpdateSession(token, parsed.data.nickname, parsed.data.avatar);

      if (result.token) {
        response.setHeader(
          'Set-Cookie',
          serializeCookie(SESSION_COOKIE, result.token, {
            httpOnly: true,
            sameSite: 'lax',
            secure: config.COOKIE_SECURE,
            path: '/',
            maxAge: SESSION_MAX_AGE_SECONDS,
          }),
        );
      }

      response.json({ session: result.session });
    } catch (error) {
      response.status(500).json({ error: toClientMessage(error, 'session') });
    }
  });

  return app;
}
