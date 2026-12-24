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
npm run db:seed          # 848 word pairs across 8 categories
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

## 2. Online in ten minutes, no domain

A Cloudflare **quick tunnel** needs no account and no domain. It forwards one
random `*.trycloudflare.com` hostname to one local port — so first put the whole
app behind one port:

```bash
npm run dev:online   # web :3000, server :4000, proxy :8080
```

`npm run proxy` routes `/socket.io`, `/api` and `/health` to the game server and
everything else to Next. It is ~80 lines of `node:http` + `node:net`, so there is
nothing to install — and unlike a Next.js rewrite it forwards the WebSocket
upgrade, which is the whole reason it exists.

Set `.env`, then restart the web app:

```bash
COOKIE_SECURE=true             # the tunnel is HTTPS
```

`NEXT_PUBLIC_SERVER_URL` can stay pointed at `http://localhost:4000` for local
development. The client ignores a loopback value once the page is served from
anywhere else, falling back to same-origin — otherwise a tunnelled page would
make an `http://` request from an `https://` page, which the browser blocks as
a bare "Failed to fetch", and every other player would be pointed at their own
machine.

Then:

```bash
winget install Cloudflare.cloudflared
cloudflared tunnel --url http://localhost:8080
```

cloudflared prints a URL like `https://tasty-pink-horse.trycloudflare.com`. Send
that to your friends. Invite links follow whatever hostname the page is on, so
nothing needs reconfiguring when the URL changes.

### Faster: serve a production build instead

`next dev` over a tunnel is slow and recompiles on every request. For an evening
of play, build once:

```bash
npm run build
npm run start:online     # server + web + proxy, production mode
```

This also sidesteps the dev-origin check described below.

### "malformed HTTP response \"Unauthorized\""

If cloudflared floods with this on `/_next/hmr`:

```
ERR Unable to reach the origin service ... malformed HTTP response "Unauthorized"
dest=https://....trycloudflare.com/_next/hmr?id=... type=ws
```

that is `next dev` refusing a cross-origin request to a dev-only endpoint. It
rejects the HMR WebSocket with a bare `Unauthorized` string that is not valid
HTTP, which is why the tunnel calls the response malformed.

`*.trycloudflare.com` is already allowed in `next.config.ts`. For your own
domain, add it:

```bash
ALLOWED_DEV_ORIGINS=game.example.com,*.example.com
```

Or use `npm run start:online`, where the check does not exist at all. Note the
game itself still works while this error repeats — only hot reload is broken.

What you give up versus a named tunnel:

- **The URL changes every run.** Quick tunnels are ephemeral, so last night's
  link is dead this morning.
- **No TURN**, so players behind carrier-grade NAT may hear nothing. See the
  voice section.
- Cloudflare rate-limits quick tunnels and offers no uptime promise.

Good enough for "play tonight". For anything regular, register a domain on
Cloudflare and use the named tunnel below.

## 3. Named tunnel, with a domain

Cloudflare Tunnel publishes a stable hostname without opening a port on your
router.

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
# Empty: the tunnel serves /socket.io and /api on the same hostname, so the
# browser connects to its own origin. Invite links follow the live hostname.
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

With a named tunnel, cloudflared's own path routing replaces both Nginx and
`npm run proxy`. Use Nginx on a VPS, where it also terminates TLS for non-tunnel
traffic and gives you one place for rate limits.

**Do not try to proxy the game server with Next.js `rewrites()`.** HTTP routes
forward fine, but a WebSocket upgrade through a Next rewrite never completes —
the socket stays in CONNECTING with no error. Verified on Next 16.5.3. Use
`npm run proxy`, cloudflared path routing, or Nginx; all three handle Upgrade.

`COOKIE_SECURE=true` is not cosmetic — without it the session cookie is sent in
the clear and browsers may refuse it over HTTPS.

## 4. VPS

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

Seeding the word pairs is the one manual step:

```bash
docker compose exec server sh -c "cd apps/server && npx tsx prisma/seed.ts"
```

Not `npm run db:seed` — that script passes `--env-file=../../.env`, and the root
`.env` is never copied into the image, so Node exits with `.env: not found`.
Compose supplies `DATABASE_URL` as a real environment variable instead.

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
| `STUN_URLS` | server | Comma-separated STUN URLs for voice. Has a public default. |
| `CLOUDFLARE_TURN_KEY_ID` | server | Cloudflare TURN key id. Takes priority when set. |
| `CLOUDFLARE_TURN_API_TOKEN` | server | Cloudflare API token. Server-side only. |
| `TURN_URLS` | server | Self-hosted coturn URLs. Used only without Cloudflare. |
| `TURN_SECRET` | server | Shared secret matching coturn's `static-auth-secret`. |
| `TURN_TTL_SECONDS` | server | Lifetime of a minted TURN credential (default 3600). |
| `TURN_PUBLIC_IP` | compose | Public IP of the coturn host. Required with the `turn` profile. |
| `TURN_REALM` | compose | coturn realm. Defaults to `party-boardgame`. |
| `POSTGRES_PASSWORD` | compose | Required on the VPS. |
| `PUBLIC_URL` | compose | Your public hostname. |
| `PROXY_PORT` | proxy | Port `npm run proxy` listens on (default 8080). |
| `WEB_PORT` / `GAME_SERVER_PORT` | proxy | Upstreams the proxy forwards to (3000 / 4000). The proxy deliberately ignores the app's `.env`, so `PORT` there does not affect it. |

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

**Mesh does not scale past a handful.** Each player uploads one stream per other
player, so 8 players is ~7 upstreams each. Fine for a party game; an SFU would
be the answer for larger rooms.

### TURN

Clients fetch `GET /api/ice` for their ICE servers. It requires a session and
returns credentials that expire, so nothing long-lived is handed out and a
captured credential dies on its own. Credentials are never compiled into the
bundle.

Two providers, picked in this order:

**Cloudflare Realtime TURN (recommended).** Create a TURN key at
**dash.cloudflare.com → Realtime → TURN**, then set:

```bash
CLOUDFLARE_TURN_KEY_ID=<Turn Token ID>
CLOUDFLARE_TURN_API_TOKEN=<API token>
```

The server calls Cloudflare per request to mint credentials; the API token
never leaves the server. Free up to 1,000 GB/month — roughly 3,500 hours of
five-player voice, so a group of friends will not reach it.

Cloudflare's relay offers `turn:...:443?transport=udp` and
`turns:...:443?transport=tcp`, which get through firewalls that block the usual
3478. **It needs no VPS and works behind the tunnel**, because the browser
connects out to Cloudflare rather than anything connecting in to you.

If the Cloudflare call fails the server logs it and falls back to STUN, so
voice degrades rather than breaking. Check the server log before blaming the
network.

**Self-hosted coturn.** Used only when the Cloudflare values are empty.

> **TURN cannot run behind Cloudflare Tunnel.** The tunnel carries HTTP(S) only;
> TURN needs its own public UDP and TCP ports. Running the app from home via the
> tunnel therefore gives you STUN only, unless you either forward ports 3478 and
> 49160–49200 on your router to this machine, or run TURN on a host with a
> public IP. This is the main reason to move to a VPS.

On a VPS, `docker-compose.yml` carries coturn behind an opt-in profile:

```bash
# .env
TURN_SECRET=$(openssl rand -hex 32)
TURN_PUBLIC_IP=203.0.113.10          # this host's public IP
TURN_URLS=turn:game.example.com:3478,turns:game.example.com:5349

docker compose --profile turn up -d
```

`TURN_SECRET` is shared between the app and coturn: the app signs credentials
with it, coturn verifies them. Keep the two in step or every relay attempt
fails authentication.

coturn runs with `network_mode: host` because a relay must see real client
addresses. Open these on the firewall, and nothing else:

| Port | Protocol | Why |
| --- | --- | --- |
| 3478 | UDP + TCP | TURN/STUN |
| 5349 | TCP | TURN over TLS, for networks that block UDP |
| 49160–49200 | UDP | Relay range, matching `infra/coturn.conf` |

`infra/coturn.conf` denies relaying to private address ranges, so a leaked
credential cannot be used to reach machines inside the host network, and caps
quotas so it cannot become someone's free proxy.

To check it works, use the
[Trickle ICE tool](https://webrtc.github.io/samples/src/content/peerconnection/trickle-ice/):
paste a TURN URL with a username and credential from `/api/ice` and look for a
candidate of type `relay`. No relay candidate means TURN is not reachable —
almost always a firewall or a wrong `external-ip`.

### Managed TURN instead

If you would rather not run coturn, any provider speaking the TURN REST API
(Metered, Twilio, Xirsys) works by setting `TURN_URLS` and `TURN_SECRET` to
theirs. Cloudflare's own TURN service uses a different credential API and would
need a small change to `src/ice.ts`.

## When something will not start

**`EADDRINUSE` on 3000, 4000 or 8080.** A previous run is still alive. The dev
scripts use `--kill-others-on-fail`, so one clash now stops the whole set rather
than leaving a half-running stack — which used to show up in the browser as an
unexplained "Failed to fetch". Find and stop the stragglers:

```powershell
# Windows
foreach ($p in 3000,4000,8080) {
  Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue |
    ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
}
```

```bash
# macOS / Linux
lsof -ti :3000,:4000,:8080 | xargs -r kill
```

**"Failed to fetch" when creating a room.** The browser could not reach the game
server. Usually the server is not running, or the page is on a port the server
does not allow. In development any localhost port is accepted, so this normally
means the server itself is down — check `curl http://localhost:4000/health`.

**A hydration warning mentioning `cz-shortcut-listen` or similar.** That
attribute comes from a browser extension (ColorZilla, a password manager,
Grammarly) editing `<body>` before React hydrates. It is not an application bug;
`<body>` carries `suppressHydrationWarning` for exactly this.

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
