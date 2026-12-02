# Blood Bowl v2

Browser Blood Bowl for friends: BB7 first, BB2025 later; live or turn-by-turn
over days; leagues. Design: [docs/design.md](docs/design.md).

## Layout

```
packages/
  rules/   the rules kernel — pure TypeScript, no I/O, no dependencies
  server/  (next) HTTP + WebSocket, auth, lobby, leagues, match runner, push
  web/     (next) PWA client
```

## Rules kernel in one paragraph

A match is its **setup** (teams + seed) plus the **ordered list of actions**
the coaches sent. `newMatch` builds the state; `legalActions(state, coach)`
says what a coach may do now; `apply(state, coach, action)` validates and
returns the next state plus the **events** it produced (for the log,
animations and stats). The state is plain JSON — including the *procedure
stack* of pending decisions — so a game can stop and resume anywhere. Dice
come from a seeded PRNG whose state never leaves the server (`viewFor`
strips it). Tests can force dice.

```sh
pnpm install
pnpm test        # vitest, includes full random games replayed bit-for-bit
pnpm typecheck
```

## Milestone 1 status

Done: procedure stack, seeded dice, action log + replay, BB7 pitch, turns and
halves, move / rush / dodge / stand up, pick-up, bounce, throw-in, catch,
block dice (assists, who chooses, rerolls), push incl. chain pushes and the
crowd, follow-up, armour / injury, turnovers, touchdowns. Skills: Block,
Dodge, Tackle, Sure Hands, Sure Feet, Catch, Mighty Blow, Thick Skull, Stunty.

Placeholders: coin toss, set-up and kick-off (players return to a fixed
formation and the ball is placed in the receiver's half).

Not yet: passing, hand-off, foul, kick-off table, KO recovery, apothecary,
the rest of the skills, inducements, BB2025.
