# Party Boardgame Platform

Self-hosted real-time multiplayer party games. Create a private room, share the
code, everyone plays from their own phone.

**Playable now:** Mr. White (Undercover) — 3–20 players, 10–25 minutes.
[Rules](docs/RULES.md)

Next.js 16 · React 19 · Express · Socket.IO · Prisma 7 · PostgreSQL 14.
No hosted backend — it runs on your own machine or your own VPS.

## Quick start

Requires **Node 20+** and **PostgreSQL 14**.

```bash
cp .env.example .env     # set DATABASE_URL
npm install
npm run db:migrate
npm run db:seed
npm run dev
```

Open <http://localhost:3000>. The web app runs on :3000, the game server on
:4000.

> This machine has PostgreSQL 12 on port **5432** and PostgreSQL 14 on **5433**.
> The project targets 14, so `DATABASE_URL` must use `5433`.

Want friends to join from outside your network? A Cloudflare quick tunnel needs
no domain and takes about ten minutes — see
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md), which also covers named tunnels and
the VPS setup.

## How it works

The game server owns the rules. Clients render state and send intents; every
action is validated, authorised and persisted before anything is broadcast.

- **Identity** — guest only. A random token in an httpOnly cookie; the database
  stores its SHA-256. No sign-up, no email.
- **Realtime** — Socket.IO. Public room state is broadcast to a room channel; a
  player's own role and word are sent to their private channel and nowhere else.
- **State** — a jsonb snapshot of current public state plus an append-only
  action log. A server restart does not lose a game in progress.
- **Races** — `SELECT … FOR UPDATE` per session serialises actions, and a
  composite primary key on `game_votes` makes a double-tap a conflict rather
  than two votes.

Architecture and the rules that keep it honest: [CLAUDE.md](CLAUDE.md).
Schema: `apps/server/prisma/schema.prisma`.
Word pairs: `apps/server/prisma/word-pairs.ts` — 100 Vietnamese pairs per
category across 8 categories, plus a smaller English set. The host picks which
categories are in play from the lobby settings.

## Commands

| | |
| --- | --- |
| `npm run dev` | web + server together (what you want day to day) |
| `npm run dev:online` | web + server + proxy, for tunnelling |
| `npm run build && npm run start:online` | same, production mode — faster for guests |
| `npm run dev:web` / `dev:server` / `proxy` | one at a time |
| `npm run db:migrate` | create/apply migrations |
| `npm run db:seed` | load word pairs (idempotent, fails on duplicates) |
| `npm run db:studio` | browse the database |
| `npm run bots -- CODE n` | add n socket clients to a room, to test solo |
| `npm run typecheck` | all workspaces |
| `npm run lint` | all workspaces |
| `npm test` | 41 engine, 54 server, 19 web |

`npm test` talks to the database in `DATABASE_URL` and cleans up after itself.

## Status

Working and verified end to end: room creation, joining by code or invite link,
live roster and presence, host settings (roles and phase timers) and kick, host
migration, game start, private role delivery, clues, voting, elimination,
Golden Guess, win conditions, scoring, results, and statistics.

Voice chat is peer-to-peer over WebRTC — audio never touches the server. It is
opt-in per player and needs HTTPS.

**Voice does not work for everyone yet: no TURN relay is configured.** Players
on networks that allow a direct connection hear each other; players behind
symmetric NAT or carrier-grade NAT (common on Vietnamese mobile) do not. The
voice bar reports which case it is — see below.

### Turning TURN on later

The server side is already written and tested; it needs two values and a
restart. Cloudflare Realtime is free to 1,000 GB/month, roughly 3,500 hours of
five-player voice, so a group of friends will not reach the paid tier.

1. [dash.cloudflare.com](https://dash.cloudflare.com) → **Realtime** → **TURN**
   → create a TURN key.
2. Put the two values in `.env`:
   ```bash
   CLOUDFLARE_TURN_KEY_ID=<Turn Token ID>
   CLOUDFLARE_TURN_API_TOKEN=<API token>
   ```
3. Restart the server. `GET /api/ice` should then report
   `"provider":"cloudflare"` instead of `"none"`.

Cloudflare needs no VPS and works from behind the tunnel: the browser connects
*out* to Cloudflare rather than anything connecting *in* to your machine. Its
relay also offers port 443 over UDP and TLS, which gets through firewalls that
block the usual 3478.

Self-hosting coturn instead is documented in
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md), but it needs a public IP, so it cannot
sit behind the tunnel.

### Reading the voice diagnostics

Press **Chi tiết** on the voice bar during a game. It reports the cause rather
than guessing:

| Message | Meaning |
| --- | --- |
| *không nhận được tín hiệu từ máy kia* | Signalling failed — an app bug. TURN would not help. |
| *Mạng chặn STUN* | No public address could be found. TURN fixes it. |
| *NAT đối xứng* | Both sides have public addresses but cannot connect directly. TURN fixes it. |

The banner also says whether a relay is configured at all, so "switch TURN on"
and "TURN is on but failing" do not look alike.

Not built: sound effects, moderator mode, Pass & Play, leaderboard UI, and
individual scoring mode. See the end of [CLAUDE.md](CLAUDE.md).

## Documentation

- [CLAUDE.md](CLAUDE.md) — architecture, invariants, conventions
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — local, tunnel, VPS, backups
- [docs/RULES.md](docs/RULES.md) — how to play Mr. White
