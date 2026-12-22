# Running and deploying

Three setups, in increasing order of exposure. Every environment-specific value
lives in the single root `.env` — no hostname, port or credential is written in
source, so moving between them is a config change.

## 1. Local development

Requires Node 20+ and a PostgreSQL 14 database.

```bash
cp .env.example .env     # then set DATABASE_URL
npm install
npm run db:migrate       # creates the schema
npm run db:seed          # 117 word pairs
npm run dev              # web :3000, server :4000
```

Open <http://localhost:3000>.

> On the machine this was built on, PostgreSQL 12 listens on **5432** and
> PostgreSQL 14 on **5433**. The project targets 14, so `DATABASE_URL` must say
> `5433` — the default port is the wrong server.

To test multiplayer locally, use one normal window and one private window: each
gets its own guest cookie. Two tabs in the same window share one identity and
count as the same player.

### Checks

```bash
npm run typecheck
npm run lint
npm test          # 41 engine unit tests + 34 socket integration tests
```

The integration tests run against the database in `DATABASE_URL` and clean up
after themselves. Point them at a throwaway database if you would rather they
never touch your real one.

## 2. Letting friends in, from this machine

Cloudflare Tunnel publishes a hostname without opening a port on your router.

```bash
winget install Cloudflare.cloudflared     # or brew/apt
cloudflared tunnel login
cloudflared tunnel create party-boardgame
cloudflared tunnel route dns party-boardgame game.example.com
```

Copy `infra/cloudflared/config.example.yml` to `~/.cloudflared/config.yml` and
fill in your tunnel id. It routes by path, so **no Nginx is needed** —
cloudflared handles the WebSocket upgrade itself.

Then update `.env`:

```bash
CORS_ORIGINS=https://game.example.com
COOKIE_SECURE=true
NEXT_PUBLIC_SITE_URL=https://game.example.com
# Empty: the tunnel serves /socket.io and /api on the same hostname, so the
# browser should connect to its own origin.
NEXT_PUBLIC_SERVER_URL=
```

Restart both apps — `NEXT_PUBLIC_*` values are compiled into the browser bundle,
so the web app needs a rebuild, not just a restart. Then:

```bash
cloudflared tunnel run party-boardgame
```

**One hostname, on purpose.** The session cookie is httpOnly and
`SameSite=Lax`, so serving the app and the socket server from the same origin
means the browser attaches it to the WebSocket handshake with no cross-site
cookie handling. Splitting them across two hostnames breaks authentication.

Nginx is optional here — cloudflared's own path routing replaces it. Use Nginx
on a VPS, where it also terminates TLS for non-tunnel traffic and gives you one
place for rate limits.

**A quick tunnel (`cloudflared tunnel --url ...`, no account or domain) will not
work.** It exposes a single port, and this app needs two routed by path. Use a
named tunnel with a domain, or put Nginx in front.

**Do not try to proxy the game server with Next.js `rewrites()`.** HTTP routes
forward fine, but a WebSocket upgrade through a Next rewrite never completes —
the socket stays in CONNECTING with no error. Verified on Next 16.5.3.

`COOKIE_SECURE=true` is not cosmetic — without it the session cookie is sent in
the clear and browsers may refuse it over HTTPS.

## 3. VPS

```bash
git clone <repo> && cd party-boardgame
cp .env.example .env
```

Set in `.env`:

```bash
POSTGRES_PASSWORD=<strong password>
PUBLIC_URL=https://game.example.com
```

Then:

```bash
docker compose up -d --build
```

Compose runs PostgreSQL, the server, the web app and Nginx. Nginx binds to
`127.0.0.1:8080` only, so nothing is reachable except through the tunnel.
PostgreSQL is `expose`d to the compose network and never published to the host.

The server container applies `prisma migrate deploy` on boot, so a fresh VPS
needs no manual migration step. With more than one server instance, run the
migration once out of band instead so two containers do not race the lock.

### Moving the database from local to the VPS

```bash
# On this machine
pg_dump -h localhost -p 5433 -U odoo -d boardgame -Fc -f boardgame.dump

# On the VPS
docker compose cp boardgame.dump postgres:/tmp/
docker compose exec postgres pg_restore -U party -d boardgame --clean /tmp/boardgame.dump
```

## Backup and restore

Rooms are ephemeral; what is worth keeping is `game_results`,
`player_statistics` and your `word_pairs`.

```bash
# Nightly, keeping 14 days
docker compose exec -T postgres pg_dump -U party -d boardgame -Fc \
  > "backups/boardgame-$(date +%F).dump"
find backups -name 'boardgame-*.dump' -mtime +14 -delete
```

Restore:

```bash
docker compose exec -T postgres pg_restore -U party -d boardgame --clean < backups/boardgame-2026-01-01.dump
```

Verify a backup by restoring it into a scratch database — an untested backup is
not a backup.

## Environment variables

| Variable | Used by | Notes |
| --- | --- | --- |
| `DATABASE_URL` | server | Postgres connection string. Port 5433 locally. |
| `PORT` | server | Default 4000. |
| `NODE_ENV` | server | `development` / `production`. |
| `CORS_ORIGINS` | server | Comma-separated origins allowed to open a socket. |
| `COOKIE_SECURE` | server | **Must be `true` behind HTTPS.** |
| `ROOM_TTL_HOURS` | server | How long a room stays joinable. |
| `SESSION_RATE_LIMIT` | server | Session creations per IP per minute (default 60). Keep generous: friends on one WiFi share an IP. |
| `NEXT_PUBLIC_SERVER_URL` | web | Socket server origin. Inlined at build time. |
| `NEXT_PUBLIC_SITE_URL` | web | Used to build invite links. Inlined at build time. |
| `NEXT_PUBLIC_ICE_SERVERS` | web | JSON array of ICE servers for voice chat. Defaults to public STUN. Inlined at build time. |
| `POSTGRES_PASSWORD` | compose | Required on the VPS. |
| `PUBLIC_URL` | compose | Your public hostname. |

Never commit `.env`. `.env.example` is the committed template and must only ever
contain placeholders.

## Voice chat

Voice is peer-to-peer over WebRTC in a full mesh: audio never passes through
the server, which only relays offers, answers and ICE candidates between two
players in the same room.

Two consequences worth knowing before your friends complain:

**Microphones need a secure context.** Browsers refuse `getUserMedia` over plain
HTTP, except on localhost. Over the tunnel you have HTTPS, so this is fine — but
exposing the app any other way without TLS silently kills voice.

**STUN alone does not connect everyone.** The default public STUN servers work
on most home networks, but a player behind carrier-grade NAT — common on
Vietnamese mobile networks — cannot be reached without a TURN relay. The voice
bar shows how many peers actually connected, so a persistent "0/3 kết nối" with
everyone's mic on means TURN, not a bug.

To add one, set `NEXT_PUBLIC_ICE_SERVERS` and rebuild the web app:

```bash
NEXT_PUBLIC_ICE_SERVERS=[{"urls":"turn:turn.example.com:3478","username":"u","credential":"p"}]
```

Note those credentials ship to the browser, so they are public. For anything
beyond friends, serve short-lived HMAC credentials from the server instead.

**Mesh does not scale past a handful.** Each player uploads one stream per other
player, so 8 players is ~7 upstreams each. Fine for a party game; an SFU would
be the answer for larger rooms.

## Operational notes

- `GET /health` returns 503 until PostgreSQL answers, so a proxy can hold
  traffic back rather than serving errors during startup.
- The server shuts down gracefully on SIGINT/SIGTERM: it stops accepting
  connections, closes live sockets, releases the pool, and force-exits after
  10 seconds if something hangs.
- Game state is persisted in PostgreSQL after every action, so a server restart
  does not lose a game in progress — clients resubscribe and resume.
- A player cannot be deleted while they host a room (`Room.host` has no cascade
  delete). Any room-expiry cleanup must delete rooms before players.
