# Blood Bowl v2

Browser Blood Bowl for friends: Sevens (BB7) and Classic 11-a-side (BB11);
live or turn-by-turn over days; leagues. Design: [docs/design.md](docs/design.md).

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
npm install
npm run dev         # hot-seat game at http://localhost:5173 (phone: vertical pitch; desktop: sideways + side panel)
npm test            # vitest, includes full random games replayed bit-for-bit
npm run typecheck
```

The hot-seat game saves itself in the browser as setup + action log; reload and it carries on.

## Run it

Needs Node.js 22.13 or newer (the server uses Node's built-in SQLite). Nothing else to install.

```sh
npm install
npm start           # builds the web app, then runs the match server on http://localhost:8787
```

Node may print "SQLite is an experimental feature": harmless.

After `git pull`, run `npm install` (in case dependencies changed), then restart `npm start`; it rebuilds the app each time.

Open http://localhost:8787 and join the league (a coach name and a password).
Raise a team in **Teams**, then in the **Lobby** throw down a challenge or accept
someone else's: the match starts for both of you and waits in "Thy move" for
whoever has to play. **Practice** plays both sides on one device, with your own
teams or the demo ones, no account needed: against the computer, or passing the
device between two people. (Old match links still work: a match
and gives you a link for your opponent and one for yourself). Online matches
are stored in `packages/server/data/bloodbowl.db` as setup + action log and
can be resumed from either link at any time, on any device.

To watch two bot coaches play a whole lobby match against a running server
(registering, building teams, challenging, every decision over the WebSocket):
`cd packages/server && npx tsx scripts/bot-match.ts http://localhost:8787`.
It uses the names Jorgen and Grim, so run it on a fresh database.

For development: `npm run dev:server` and `npm run dev` (Vite on :5173 proxies
`/api` and `/ws` to the server). For a friend outside your network, put the
server behind any HTTPS host or tunnel; the app uses `wss://` automatically.

## Deploy on Railway

One service, built and started from the root of the repo. Railway's monorepo import
offers one service per package: keep `@bb/server`, delete the others. In its Settings:

- Root Directory: empty
- Build command: `npm run build`
- Start command: `node --import tsx packages/server/src/main.ts` (Node runs the server directly, so a redeploy stops it cleanly)
- Watch paths: none (every package goes into the one server)
- Health check path: `/api/health`

Then:

1. New Project → Deploy from GitHub repo → `jrekier/bloodbowl`, then the settings above.
2. Add a volume (⌘K or right-click the canvas → volume, connect it to the service), mount path `/data`. Everything is stored there in one SQLite file (the server finds the volume through `RAILWAY_VOLUME_MOUNT_PATH`); without a volume, accounts, teams and matches are lost on every deploy.
3. Variables: set `INVITE_CODE` to a secret word, so only friends you give it to can join the league (leave it unset and anyone with the address can sign up). Railway sets `PORT` itself.
4. Settings → Networking → Generate Domain.
5. Keep it to one replica: live matches are held by the one server process.

Every push to `main` redeploys. Matches in progress survive it: they are rebuilt from
their stored moves, and players' browsers reconnect on their own.

Built-in protection: sign-in and sign-up are rate-limited per address, chat is
throttled, a team cap per coach, small WebSocket messages only, and a page on
another site cannot use a coach's session.

## The computer coach

`packages/ai` is a scripted bot (after botbowl's scripted-bot tutorials). At the
start of each activation it works down a priority list (score, or hand off or
pass to someone who can; safe blocks; pick up a loose ball; blitz, their ball
carrier first; send receivers into space and pass forward when boxed in; walk
the ball up safely; cage the carrier, mark theirs, swarm a loose ball; risky
blocks; stand up the fallen; end the turn), using the same planner the screens
show (safest routes with odds, block dice, pass odds). It decides only from what
a coach can see. `npx tsx packages/ai/test/measure.ts 1` plays the bot against a
random coach and against itself across all pairings and prints the numbers.

## Prototype status

A full BB7 match: coin toss, set-up (with errors shown live and a default
formation), kick with scatter, all 11 kick-off events (Get the Ref, Riot,
Perfect Defence, High Kick, Cheering Fans, Brilliant Coaching, Changing
Weather, Quick Snap, Blitz/Charge!, Officious Ref, Pitch Invasion),
touchbacks, two halves of 6 turns, KO recovery, apothecary, Regeneration,
touchdowns and new drives, final whistle.

Actions: move / rush / dodge / stand up, block and blitz (assists, who
chooses, pushes incl. chain pushes and the crowd, follow-up), pass with range
bands and interception, hand-off, foul (sent off on doubles), Throw
Team-Mate. Team rerolls, Loner, Pro.

Skills on the five rosters that work: Always Hungry, Animal Savagery, Block,
Bone Head, Break Tackle, Catch, Dauntless, Dirty Player, Diving Tackle, Dodge,
Fend, Frenzy, Give and Go, Juggernaut, Loner, Mighty Blow, No Ball, Pass,
Prehensile Tail, Pro, Projectile Vomit, Really Stupid, Regeneration, Right
Stuff, Secret Weapon, Sprint, Stab, Stand Firm, Strip Ball, Stunty, Sure
Feet, Sure Hands, Tackle, Thick Skull, Throw Team-Mate, Wrestle.

Simplified for now: weather is shown but has no effect; the apothecary sends
the player to the reserves; Bodyguard, Taunt, Unsteady and Defensive do
nothing yet. Not yet: team special rules, arguing the call, bribes, inducements,
Pro on block dice, leagues, push notifications.

### Classic (11-a-side)

Every match carries a ruleset (`state.ruleset`: `'bb7'` Sevens, `'bb11'`
Classic; old matches are Sevens). The kernel reads the pitch from it
(`rulesOf(state)` in `rules/src/board.ts`):

| | Sevens | Classic |
|---|---|---|
| Pitch | 11 × 20 | 15 × 26 |
| Turns a half | 6 | 8 |
| Players on the pitch | 7 | 11 |
| Wide zones | 2 columns, ≤ 2 players each | 4 columns, ≤ 2 players each |
| Line of scrimmage | rows 13 / 6 (6 rows apart), any 3 | rows 13 / 12 (the halfway line), 3 between the wide zones |

Practice offers Sevens or Classic with five 11-a-side practice teams
(`shared/src/teams/classic/`, 11–12 players, about 1,000,000 gp; the re-roll
prices there are the BB2020 ones, check them against the Third Season book).
Challenges in the lobby name their format. The team builder is still Sevens
only. Passing ranges, the kick-off table and every other rule are the same in
both. Phones show the Classic pitch upright to the full width; pinch or +/−
to zoom. The turf comes from `tools/textures/gen.py` (`turf-*-11.webp`).
