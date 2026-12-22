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

## Commands

| | |
| --- | --- |
| `npm run dev` | web + server together (what you want day to day) |
| `npm run dev:online` | web + server + proxy, for tunnelling |
| `npm run build && npm run start:online` | same, production mode — faster for guests |
| `npm run dev:web` / `dev:server` / `proxy` | one at a time |
| `npm run db:migrate` | create/apply migrations |
| `npm run db:seed` | load word pairs (idempotent) |
| `npm run db:studio` | browse the database |
| `npm run bots -- CODE n` | add n socket clients to a room, to test solo |
| `npm run typecheck` | all workspaces |
| `npm run lint` | all workspaces |
| `npm test` | 41 engine tests + 34 socket integration tests |

`npm test` talks to the database in `DATABASE_URL` and cleans up after itself.

## Status

Working and verified end to end: room creation, joining by code or invite link,
live roster and presence, host settings (roles and phase timers) and kick, host
migration, game start, private role delivery, clues, voting, elimination,
Golden Guess, win conditions, scoring, results, and statistics.

Voice chat is peer-to-peer over WebRTC — audio never touches the server. It is
opt-in per player and needs HTTPS; see the voice section of
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for the TURN caveat.

Not built: sound effects, moderator mode, Pass & Play, leaderboard UI, and
individual scoring mode. See the end of [CLAUDE.md](CLAUDE.md).

## Documentation

- [CLAUDE.md](CLAUDE.md) — architecture, invariants, conventions
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — local, tunnel, VPS, backups
- [docs/RULES.md](docs/RULES.md) — how to play Mr. White
