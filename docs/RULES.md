# Mr. White — game rules

3–20 players. One device each. 10–25 minutes.

## Roles

| Role | Gets | Wants |
| --- | --- | --- |
| **Civilian** | The civilian word. Every civilian has the same one. | Vote out every infiltrator. |
| **Undercover** | A different but closely related word. | Survive without being spotted. |
| **Mr. White** | Nothing. No word at all. | Blend in — or guess the civilian word after being caught. |

Undercovers and Mr. Whites together are the **infiltrators**.

## Setup

The host picks how many Undercovers and Mr. Whites are in play. Civilians must
strictly outnumber the infiltrators, otherwise the infiltrator win condition is
already met before the first clue. Recommended splits:

| Players | Civilians | Undercover | Mr. White |
| --- | --- | --- | --- |
| 3–4 | 2–3 | 1 | 0 |
| 5–6 | 3–4 | 1 | 1 |
| 7–8 | 4–5 | 2 | 1 |
| 9–10 | 5–6 | 3 | 1 |
| 11+ | rest | 3 | 2 |

## A round

1. **Role reveal** — each player privately views their role and word, then
   confirms. The game waits for everyone.
2. **Description** — in seating order, starting from a random player, each
   living player gives one short clue about their word. One clue per player per
   round. Clues are public once submitted. Never say the word itself.
3. **Discussion** — everyone argues out loud. The host can cut it short.
4. **Voting** — every living player votes for someone else. Votes stay hidden
   until the last vote is in or the timer expires; only a progress count is
   shown.
5. **Elimination** — the player with the most votes is out and their role is
   revealed. Their word is not.

On a tie, the tied players get one revote. If they tie again, nobody goes out
and play continues. (The host can switch tie-breaking off, in which case a tie
eliminates nobody immediately.)

## Golden Guess

When Mr. White is voted out, they get one immediate chance to name the civilian
word.

- **Correct** — Mr. White wins the whole game on the spot.
- **Wrong, or no answer before the timer** — Mr. White is out for good and play
  continues.

Matching ignores capitalisation and surrounding spaces, but not Vietnamese
diacritics: `" MÈO "` matches `Mèo`, `meo` does not.

## Winning

- **Civilians win** when every Undercover and Mr. White has been eliminated.
- **Infiltrators win** as soon as the number of living infiltrators is equal to
  or greater than the number of living civilians.
- **Mr. White wins alone** with a correct Golden Guess, regardless of anything
  else.

Civilians are checked first, but the two can never both be true: no infiltrators
left means at least one civilian is alive, so the infiltrator test fails.

## Scoring (team mode)

Default values, all configurable by the host:

| Outcome | Points |
| --- | --- |
| Civilians win | +2 to each surviving civilian |
| Infiltrators win | +10 to each surviving infiltrator |
| Mr. White's Golden Guess | +6 to Mr. White |

Players eliminated before the end score nothing. The MVP is the top scorer,
breaking ties in favour of whoever survived.
