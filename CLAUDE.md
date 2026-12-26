# Architecture and conventions

A self-hosted real-time multiplayer party game platform. Four playable games:
Mr. White (Undercover), Werewolf, Spyfall and Cờ Tỉ Phú. See "Adding a game" for
what is genuinely shared and what is not.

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
- A game whose running state holds secrets (Werewolf's night) implements
  `publicView` to strip them before the broadcast and `privateView` to hand each
  player only their own slice. `public_state` is stored whole and published
  filtered — never the other way round.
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

## Adding a game

Adding Werewolf forced the seams open. What is generic now is generic because
two games use it, not because it was designed ahead of a second example.

Cờ Tỉ Phú was the first game with **no secrets at all** — no roles, no words,
nothing in `game_private_data`. That broke two loops in `games.ts` that walked
`Object.keys(secrets)` to find the table; both now walk `state.order`, which is
every seated player in every game. A game that deals nothing still has to get
its `game_players` rows and its statistics written.

**Generic — reuse as is:**

- Rooms, seats, join codes, presence, host migration, kick (`repositories/rooms.ts`)
- Returning to the lobby after a game. `room:to-lobby` (host only) sets
  `game_sessions.archived_at`; the row stays for statistics, audit and the
  word-repeat check, it just stops being the room's current session, so
  `getRoomView` reports none and every client renders the lobby again.
- Guest identity and the socket handshake; voice chat and its signalling
- Room chat (`chat:send` / `chat:history` / `chat:message`). Author and time are
  stamped from the socket, and the recent-lines buffer lives in memory in
  `socket.ts` — no table, so a restart drops it. While a game is running,
  `canSpeak()` refuses a send from anyone outside `state.alive`: reading stays
  open to the dead, speaking does not. It reads `BaseState`, so it covers any
  game without knowing which one is playing.
- `GameModule`, `registry.ts`, the game library UI
- `repositories/games.ts` end to end: it is typed to `BaseState` — the fields
  the platform itself reads — and dispatches everything else through the module.
  Ballots, the session row lock, the action log, deadlines and statistics are
  shared.
- Which phases may be skipped is **not** a list in the server. `advance()` asks
  the reducer and treats an unchanged state as "nothing to advance".
- `game:vote`, `game:reveal-confirm`, `game:advance`, `game:next` are shared
  events. `game:clue` is Mr. White's and `game:night-action` is Werewolf's;
  `game:guess` is shared by Mr. White and Spyfall, which both park the unmasked
  infiltrator's last guess in a `goldenGuess` field and a `GOLDEN_GUESS` phase,
  so one handler and one guard cover both. `game:move` is Cờ Tỉ Phú's, and
  carries an `act` enum for all six turn moves rather than six near-identical
  events — the same shape as `game:night-action`, for the same reason. It is
  also the one place `ADVANCE` is sent by a player rather than the clock or the
  host: ending your own turn. The handler reads whose turn it is from the
  snapshot, never from the payload.

**Still per game — a third game writes its own:**

- Its screens. `room-view.tsx` branches on `room.gameId`, and `lobby.tsx`
  branches for the settings panel. There is no screen registry; four branches
  still did not justify one, but a fifth should force the question. Cờ Tỉ Phú
  also keys its phase transition on a constant rather than `phase`: it flips
  ROLL/RESOLVE twice a turn, and a phase-keyed `AnimatePresence` would re-mount
  the whole board every time. Its pieces are a layer above the tile grid, not
  children of it, positioned in percentages so a token can walk tile by tile:
  the walk is driven by motion values inside an effect, because the previous
  tile lives in a ref and React 19 forbids reading one during render. The dice
  tumble and then settle on the face the *server* already rolled — physics would
  have to be a seeded replay and would still disagree between devices. Spyfall
  reuses the pieces of `game/play.tsx` and
  `game/results.tsx` that are typed to a slice rather than to `MrWhiteState` —
  `Voting`, `Elimination`, `PeekWord`, `Timer`, `Results` — and adds only its
  location board. Widening one of those props is cheaper than a fourth copy.
- The two leftover Mr. White specifics in `games.ts`, both commented as
  shortcuts: `resolveSettings()` picks a word pair, and `finalise()` writes the
  `as_civilian` / `as_undercover` counters. Move them into `GameModule` when a
  third game needs the same shape, not before.

**Secrets that live while the game runs** are the one thing worth reading
`games/werewolf/` for. `publicView` and `privateView` are optional `GameModule`
hooks: the snapshot keeps the whole state (so the reducer stays pure and the
session stays one row), `getRoomView` strips it before broadcasting, and
`publish()` hands each player their own slice on `game:private`. Mr. White
implements neither, because everything it hides was dealt at setup.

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
- An `AnimatePresence` child must be a `motion` component itself, not a plain
  element wrapping one. With an unanimated wrapper it never learns the exit
  finished, so the child stays mounted and every close button stops working —
  the tree still renders, which is what makes it look like a dead handler rather
  than a stuck animation.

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

## Sound

`lib/sfx.ts` synthesises short cues with Web Audio — no asset to ship or decode.
Cờ Tỉ Phú is the only caller. Two things it must keep doing:

- The `AudioContext` is built on the first cue, never on import. Browsers refuse
  audio before a user gesture, and by the first cue the player has tapped
  something.
- Mute is persisted in localStorage and read with `useSyncExternalStore`, not
  `useState` plus an effect. The server cannot see localStorage, so the server
  snapshot is "unmuted" and React reconciles — which is what keeps this out of
  the setState-in-effect rule and out of a hydration mismatch.

## Deliberately not built

Moderator mode, Pass & Play, leaderboard screen and individual scoring mode.
`player_statistics` is written but has no UI. The module boundaries leave room
for each; none is built. Do not half-build them.
