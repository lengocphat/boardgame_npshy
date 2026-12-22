import { z } from 'zod';

/**
 * Every environment-specific value enters the process here and nowhere else.
 * That is what makes the local -> VPS move a config change rather than a code
 * change: no hostname, port, URL or credential is written in source.
 */
/** Comma-separated env lists all parse the same way. */
function splitList(value: string): string[] {
  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required (see .env.example)'),
  /**
   * Comma-separated origins allowed to open a Socket.IO connection. Behind the
   * single-hostname tunnel this is just the public URL; in local development it
   * is also http://localhost:3000.
   */
  CORS_ORIGINS: z.string().default('http://localhost:3000').transform(splitList),
  /** Marks the session cookie Secure. Must be true behind HTTPS. */
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /** Rooms stop accepting traffic and become eligible for cleanup after this. */
  ROOM_TTL_HOURS: z.coerce.number().int().positive().default(12),
  /**
   * Session creations allowed per IP per minute. Deliberately generous: a group
   * of friends on one home or mobile network shares a single source IP, so a
   * tight limit locks out everyone after the first few join.
   */
  SESSION_RATE_LIMIT: z.coerce.number().int().positive().default(60),

  /** STUN is enough for most home networks and costs nothing. */
  STUN_URLS: z
    .string()
    .default('stun:stun.cloudflare.com:3478,stun:stun.l.google.com:19302')
    .transform(splitList),
  /**
   * TURN relay, for players whose NAT refuses a direct connection — common on
   * mobile carriers. Empty disables it, leaving STUN only.
   */
  TURN_URLS: z.string().default('').transform(splitList),
  /**
   * Shared secret matching coturn's `static-auth-secret`. Credentials are
   * derived from it per request and expire, so nothing long-lived is ever
   * handed to a browser.
   */
  TURN_SECRET: z.string().default(''),
  TURN_TTL_SECONDS: z.coerce.number().int().positive().default(3600),

  /**
   * Cloudflare Realtime TURN. Takes priority over a self-hosted relay when set.
   *
   * The API token is used server-side to mint short-lived credentials and is
   * never sent to a browser — only the minted username and password are.
   */
  CLOUDFLARE_TURN_KEY_ID: z.string().default(''),
  CLOUDFLARE_TURN_API_TOKEN: z.string().default(''),
});

export type Config = z.infer<typeof schema>;

/**
 * Whether an Origin header may talk to this server.
 *
 * In development any localhost port is accepted, because Next silently falls
 * back to :3001 when :3000 is taken — and a strict list turns that into an
 * opaque "Failed to fetch" in the browser. Production honours CORS_ORIGINS
 * exactly.
 */
export function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return false;
  if (config.CORS_ORIGINS.includes(origin)) return true;
  if (config.NODE_ENV === 'production') return false;

  try {
    const { hostname } = new URL(origin);
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
  } catch {
    return false;
  }
}

function load(): Config {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    // Fail at boot rather than on the first request that needs the value.
    throw new Error(`Invalid server environment:\n${issues}`);
  }
  return parsed.data;
}

export const config = load();
