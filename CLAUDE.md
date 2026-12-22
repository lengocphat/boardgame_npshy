# Architecture and conventions

A self-hosted real-time multiplayer party game platform. First playable game:
Mr. White (Undercover). See "Adding a second game" for what is genuinely shared
and what is not.

## Stack

Next.js 16 (App Router) · React 19 · TypeScript (strict) · Tailwind 4 ·
Framer Motion (`motion`) · Lucide · Express 5 · Socket.IO 4 · Zod 4 ·
Prisma 7 · PostgreSQL 14 · npm workspaces.

No Supabase, Firebase or other BaaS. Everything is self-hosted.

## Layout

```
apps/
  web/        Next.js client. No database access, ever.
  server/     Express + Socket.IO. The only thing that talks to Postgres.
    prisma/   schema, migrations, word-pair seed
    src/
      repositories/   all database access lives here
packages/
  shared/     types, Zod schemas, socket contract, and the Mr. White engine
infra/        nginx.conf, cloudflared config, Dockerfiles
docs/
```

Prisma lives in `apps/server/` rather than a root `database/` because only the
server touches Postgres — migrations sit next to the code that depends on them.

## Non-negotiables

**The server decides everything.** Role assignment, phase transitions, vote
counting, elimination and victory are computed server-side from the database.
The client renders state and sends intents. Never trust a phase, a role, or a
tally that arrived from a browser.

**No handler takes a player id from a payload.** Identity is resolved once, at
the socket handshake, from the httpOnly session cookie, and stored on
`socket.data.player`. Likewise, which room an action applies to comes from the
socket's own subscription (`currentRoom`), not from the payload — a client
cannot act on a room it never joined by naming its id.

**Secrecy is enforced in application code.** There is no RLS backstop: Prisma
connects as one privileged role. Therefore:

- `game_private_data` and `game_votes` are reachable only through
  `repositories/games.ts`. Nothing else may import those models.
- A player's role and word go to `playerChannel(playerId)` — never to a room
  channel. `getRoomView` reads only `room_players` and `publicState`.
- `word_pairs` is never sent to a client: the pairing lets an Undercover derive
  the civilian word from their own.
- `game.integration.test.ts` scans every broadcast every player receives for
  secret words and role strings. Keep that test passing.

**Game logic is pure.** `packages/shared/src/games/*/logic/**` takes state and
an action and returns new state. Clock reads and randomness arrive through
`ReduceContext`, which is what makes the engine unit-testable. No `Date.now()`,
no `Math.random()`, no I/O, no React in those files.

**The core never imports a game.** Platform code goes through `registry.ts`. If
it needs game behaviour, add it to the `GameModule` interface.

The engine lives in `shared` rather than server-only deliberately: the *rules*
are not secret, only the *data* is. Sharing it lets the client validate settings
and render phases with the same code the server decides with.

## Adding a second game

Read this before believing the registry makes games pluggable. It does, at the
metadata and engine level. Three layers are still written for Mr. White.

**Already generic — reuse as is:**

- Rooms, seats, join codes, presence, host migration, kick (`repositories/rooms.ts`)
- Guest identity and the socket handshake
- Voice chat and its signalling
- `GameModule`, `registry.ts`, the game library UI
- The action-log + snapshot persistence shape, and `withLiveSession`'s row lock

**Written for Mr. White — a second game must extend, not inherit:**

- `socket.ts` registers `game:clue`, `game:vote`, `game:guess`,
  `game:reveal-confirm`. Those are Mr. White moves, not platform events. Another
  game needs its own, or the contract needs a generic `game:action` carrying a
  game-specific payload the module validates.
- `repositories/games.ts` is typed to `MrWhiteState` / `MrWhiteAction`
  throughout, and `startGame` resolves a word pair — a Mr. White concept — by
  writing it into `settings.customPair`. Generalising means moving the
  "prepare a secret" step into `GameModule`.
- `room-view.tsx` switches on Mr. White phase names (`ROLE_REVEAL`,
  `GAME_OVER`) to pick a screen. A second game needs its own screen map.
- `finalise()` writes a Mr. White-shaped result payload and the role counters in
  `player_statistics`.

**The cheapest honest path** is to add the second game alongside, let the
duplication show where the real seam is, and extract only what both games
actually share. Generalising the dispatch layer from a single example tends to
produce an abstraction that fits neither.

## State and persistence

A hybrid, by design:

- `game_sessions.public_state` — jsonb snapshot of the current state, safe to
  broadcast verbatim. One phase transition is one atomic row update.
- `game_actions` — append-only audit log of every accepted action.

The engine is a pure reducer, so the snapshot is what it produces and the log is
how we audit. Restart recovery is one row read rather than a replay.

`game_votes` is normalized with primary key
`(session_id, round, revote, voter_id)`. **That constraint is load-bearing** —
it makes a double submit a database conflict rather than two counted votes. Do
not replace it with an application-level check.

## Concurrency

Every game action runs inside `withLiveSession`, which opens with
`SELECT … FOR UPDATE` on the session row. Two players acting at the same instant
would otherwise both read the same state and write conflicting successors.

## Timers

Phases carry a `deadline` ISO timestamp in state. Clients render a countdown and
report expiry via `game:advance`; the server re-checks the deadline against its
own clock before acting, so a device with a fast clock cannot skip a phase. A
room with no clients simply pauses until someone returns.

## Client conventions

- The socket does **not** auto-connect: the server rejects a handshake without a
  session cookie, and an eager attempt would be refused and then sit in
  reconnect backoff. Connect after the cookie exists.
- State a late subscriber needs is a *request* (`session:whoami`), not a
  fire-once event. A component mounting after the handshake must still be able
  to get it.
- Never read `Date.now()` or `Math.random()` during render: Cache Components
  rejects unstable values at prerender, and React 19's lint rejects `setState`
  in an effect body.
- Hiding a secret with CSS alone is not hiding it. The role card mounts its
  face-up contents only while flipped, because `backface-visibility` leaves the
  word in the DOM for a screen reader to read aloud.

## Checks

```
npm run typecheck && npm run lint && npm test
```

Run all three before calling a phase done. `npm test` needs a database.

## Known shortcuts

- The server runs from TypeScript via `tsx` rather than a `tsc` build. Prisma 7
  generates its client as `.ts`, so compiling would mean building the generated
  client too plus `.js` extensions on every relative import. Upgrade if startup
  latency matters or you need to ship without devDependencies.
- The rate limiter is in-memory, so its window resets on restart. Fine for one
  instance; needs shared state if you ever run two.
- Integration tests use the development database.

## Deliberately not built

Moderator mode, Pass & Play, leaderboard screen, individual scoring mode, and
sound effects. `player_statistics` is written but has no UI. The module
boundaries leave room for each; none is built. Do not half-build them.
