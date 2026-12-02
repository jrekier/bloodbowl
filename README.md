# Blood Bowl v2

Browser Blood Bowl for friends: BB7 first, BB2025 later; live or turn-by-turn
over days; leagues. Design: [docs/design.md](docs/design.md).

## Layout

```
packages/
  rules/   the rules kernel — pure TypeScript, no I/O, no dependencies
  server/  (next) HTTP + WebSocket, auth, lobby, leagues, match runner, push
  web/     the client — hot-seat for now (Vite + React)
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
pnpm dev         # hot-seat game at http://localhost:5173 (phone: vertical pitch; desktop: sideways + side panel)
pnpm test        # vitest, includes full random games replayed bit-for-bit
pnpm typecheck
```

The hot-seat game saves itself in the browser as setup + action log; reload and it carries on.

## Milestone 1 status

Done: procedure stack, seeded dice, action log + replay, BB7 pitch, turns and
halves, move / rush / dodge / stand up, pick-up, bounce, throw-in, catch,
block dice (assists, who chooses, rerolls), push incl. chain pushes and the
crowd, follow-up, armour / injury, turnovers, touchdowns, **pass** (range
bands, accurate / inaccurate / fumble, Pass skill and team rerolls, scatter,
interception corridor and the defender's choice, catch at −1 after an
inaccurate throw), **hand-off**, **foul** (assists, Dirty Player, sent off on
doubles), **Throw Team-Mate** (Always Hungry, superb / subpar / fumble,
scatter, landing roll, crash landings, the crowd). One Blitz, Pass, Hand-off,
Foul and Throw Team-Mate per turn. Skills: Block, Dodge, Tackle, Sure Hands,
Sure Feet, Catch, Pass, Mighty Blow, Dirty Player, Thick Skull, Stunty,
Right Stuff, Throw Team-Mate, Always Hungry.

UI: tap/click a player to see where he can go (red outline = marked, dashed = rush), plan a route with its odds, tap an opponent to block (badge shows the dice), tap again / long-press / right-click for your wheel, prompts for rerolls, block dice, pushes and follow-ups. Pass / Throw Team-Mate: aim mode with range bands, odds, interceptors and catch chance. Desktop keys: Enter, Esc, E, B, Z, P, H, F, T, 1–3, R, A.

Placeholders: coin toss, set-up and kick-off (players return to a fixed
formation and the ball is placed in the receiver's half).

Skills in the rosters that aren't wired yet (Bone Head, Really Stupid, Loner, Pro, …) are shown but have no effect.

Not yet: arguing the call and bribes after a foul, kick-off table, KO recovery, apothecary,
the rest of the skills, inducements, BB2025.
