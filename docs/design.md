# Blood Bowl v2 — design
*Draft, 2 Dec 2026.*

## Goals
- Play **BB7 (Sevens)** and **BB2025 (11-a-side)** in the browser, against friends.
- **Matches persist** and can be played live or **turn by turn over days**.
- **Web push**: "Your turn vs *Grimtooth's Ladz*".
- **Leagues**: teams that evolve between matches (SPP, advancements, injuries, treasury), fixtures, standings, history.
- Phone-first for BB7; BB2025 targets tablet/desktop (26×15 pitch is too dense for a phone — phone gets a read/notify view and pinch-zoom as a fallback).

## Look: "Ye Olde Sevens" (replaced "Floodlit")
Tongue-in-cheek medieval fantasy, and messy. Pompous heraldry and gothic lettering that get muddied and bloodied.
- Ground: a dark tavern table, oak planks baked to tile without a seam (tools/textures/table.py). Everything you read sits on parchment (#EAD9B0, ink #2A1A0D), with stains and the odd tankard ring.
- Accents: rubric red #A3201A for primary actions (wax buttons) and the first letter of headings; gold #E0AC3A for "your move", selection and the score.
- Type: Germania One (display: headings, names, score), IM Fell English SC (labels, chronicle turn lines), Alegreya Sans (everything read). Self-hosted via @fontsource.
- Score bug: team-colour swallowtail banners with gold trim and an iron score plaque.
- Pitch: a baked turf texture (tools/textures/gen.py: mown stripes, worn grass and bare earth at the scrimmage lines and midfield, straight painted lines that fade in the mud), team colours blended onto the end zones, a spiked ball. The match leaves its mark: a divot (torn turf, clod, crumbs) wherever a player goes down, blood soaked into the grass where one is KO'd or hurt, the odd puddle of vomit (sprites from the same generator, placed from the `at` on knockedDown/injury events).
- The herald: a wax-sealed proclamation (a straight, centred notice with a printer's double rule, the seal over its top edge) with a cheeky quip for kick-offs, touchdowns, casualties, KOs, turnovers, fumbles, interceptions, send-offs, players eaten and full time.
- Copy plays along ("make thy move", "Shove Ugroth", "The Chronicle of this Match") but instructions stay plain.
- v1 pixel sprites kept, drawn at whole-pixel scale.

## Interaction
- **The board is the menu.** Tap/click a player: reachable squares light up (plain = free, red tint = marked so leaving needs a dodge, dashed = rush), adjacent enemies show a block-dice badge ("1D", "2D them"). Tap a square to plan a move; tap an adjacent enemy to block.
- **Your v1 wheel declares actions**, restyled: only legal actions, Special layer, colour coding kept (red block/blitz, purple special, orange Desperate Measures, teal prayers). Opens on long-press / right-click, plus a tap on the already-selected player. Hint for the first games. Desktop: keyboard shortcuts per slice (B, Z, F, S…).
- **Plan, then go.** A planned route shows every roll and the odds with and without a team reroll; nothing moves until Go (Enter on desktop). Hovering previews on desktop.
- **Any player's card, at any moment** (set-up, kick-off, prompts, the other side's move, the dugouts): desktop, hover him (the card floats under the pitch, away from the pointer) or click him in the dugouts; phone, long-press him (on thy own players at thy turn a long press is still the wheel), tap him while it isn't thy move, or tap him in the Bench sheet. In set-up the picked player's card sits in the set-up panel. Improved / injured characteristics and gained skills are marked.
- **Changed thy mind?** A declared action (Blitz, Pass, Foul…) can be taken back while nothing has happened in it — no square moved, not stood up, no trait roll, no block / pass / hand-off / foul / throw: the Cancel button beside End action, Cancel on the wheel, Esc on desktop, or simply picking another of thy players (an untouched declaration is cancelled rather than wasted). The once-a-turn action is free again. It is a `cancelActivation` action in the kernel, so the server checks it like any other.
- **Prompts stay out of the pitch.** Reroll offers, block dice, push and follow-up appear in a bottom sheet on phones and in the side panel on desktop; the die that failed is shown on the pitch.
- **Desktop** lays the pitch horizontally (BB7 20×11, BB2025 26×15) with a side panel for the player card, prompts and match log.

## Stack
- **TypeScript monorepo** (npm workspaces):
  - `packages/rules` — the rules kernel. Pure TS, zero dependencies, no I/O. Runs on server, in tests, and in a Web Worker for hot-seat.
  - `packages/server` — HTTP + WebSocket, auth, lobby, leagues, match runner, push sender. One process.
  - `packages/web` — Vite + React UI, Canvas 2D board (reuse sprite pipeline), installable PWA with service worker.
  - `packages/shared` — API/message types shared by server and web.
- **Postgres** (leagues are relational; also fine on Railway). Drizzle ORM + migrations.
- Auth: email/password + Google, cookie sessions stored in Postgres.
- Tests: Vitest; forced-dice scenario tests; random full games replayed bit-for-bit.

## Rules kernel (as built)
```ts
newMatch(setup /* teams + seed */)            → { state, events }
legalActions(state, coach)                     → Action[]   // what this coach may do right now
apply(state, coach, action)                    → { state, events }   // validates; pure
awaiting(state)                                → { coach, prompt } | null   // drives notifications
viewFor(state, coach | 'spectator')            → MatchView  // no PRNG state
replay(setup, log)                             → MatchState
```
- **The action log is the source of truth.** Setup (teams + seed) + the ordered `{coach, action}` list reproduces the match exactly. Events are the derived record that feeds the play-by-play, animations, replays and match statistics (completions, TDs, casualties, interceptions…) for SPP.
- **Procedure stack** is the core structure: turn → activation → step → roll → reroll offer, block → push → follow-up → knock-down → bounce… Each frame is a small JSON record; `step / legal / handle` per kind. No closures, no object references — ids only. A match can stop and resume at *any* point, including mid-reroll.
- **Dice are drawn when needed**, from a seeded PRNG whose state lives in the match but is stripped from every client view. A reroll decision is asked *before* the reroll die exists.
- **Server validation for free**: `apply` rejects anything not in `legalActions` for that coach.
- **Skills**: checked with `has(player, skill)` for now; move to hook modules (`modifiers.dodge`, `blockDice`, `armour`, `injury`, `onPushed`, `reactions`…) once the skill count grows. Ruleset data (pitch, turns, rosters, skill list) separates BB7 from BB2025.

## Matches: live and asynchronous are the same thing
- Tables: `matches` (ruleset, setup, status, snapshot ids, clock settings), `match_actions` (seq, coach, action JSON, ts). Hot cache in the server; cold matches rebuild from the log.
- Clients subscribe over WebSocket; whoever is "awaited" gets prompts. If they aren't connected, a push goes out.
- **Turn clock** per match/league: live (e.g. 4 min/turn) or correspondence (e.g. 48 h per turn) with reminders and forfeit rules.
- **Reaction policies**: decisions that belong to the defending coach during the opponent's turn (defender picks block dice, Stand Firm, Wrestle, Diving Tackle, interceptor, apothecary…) get per-coach defaults. Live: prompt with a short timer, falling back to the policy. Async: the policy answers immediately, logged as such.
- Undo: none in competitive matches; optional "agreed takeback" in friendlies.

## Notifications (web push)
- PWA manifest + service worker, VAPID keys, `push_subscriptions` table (several devices per user).
- Triggers: your turn; a prompt needs you; opponent sent a message; match finished; new fixture / deadline approaching.
- iOS: only once the app is **added to the Home Screen** from Safari (iOS 16.4+), EU included. Onboarding walks people through it.

## Leagues & team management — flexible by design
Principle: **the app proposes, people decide.** Anything the app works out (SPP, injuries, winnings, standings, even a match result) can be corrected by hand, quickly, and every correction is visible.

- **One ledger per team.** A team's current state is not edited in place: it is the fold of an append-only list of `team_entries` — `{ kind, payload, source, author, reason, at }`. Kinds: hire, fire, retire, spp, advancement, injury, recovery, treasury, rerolls, staff, rename, *adjust* (any field). `source` is `match:<id>`, `league:<id>` or `manual`.
  - A manual edit in the UI ("Jorgen actually has Guard", "+20k treasury, prize from the cup") is one entry with a reason. Nothing is lost: undoing an edit is another entry, and the team page shows the history.
  - The post-game sequence writes **proposed** entries; both coaches can edit them before confirming, and a commissioner can reopen a confirmed post-game.
- **Results are separate from games.** `results` hold what the league counts (score, casualties, MVP, SPP awards, concession). A digital match fills one in automatically; a commissioner can amend it without touching the game log; and a **game played on the tabletop** can be entered by hand — same pipeline, same post-game sequence.
- **League rules are data with house-rule overrides**: turn clock, inducement list and prices, petty cash, SPP values, prize money, star players allowed, roster limits on/off. v1's "the coaches' business" stance stays available as a setting.
- **Standings are computed**, never stored as truth: results + ledger adjustments (points penalties, bonuses, forfeits) → table. Changing a result re-computes everything.
- **Roles**: commissioner(s) can edit anything in their league; coaches edit their own team freely in a *relaxed* league or propose changes for approval in a *strict* one. Every change carries an author.
- **Fixing a live match**: corrections are explicit `adjust` actions in the match log (place a player, set a status, give back a reroll, move the ball) — allowed when both coaches agree or the commissioner applies them, and shown in the play-by-play. This replaces v1's hidden debug messages: same power, but logged and honest.
- Tables: `users`, `teams`, `team_entries`, `team_snapshots` (frozen at kickoff — the match plays from this), `leagues`, `league_rules`, `seasons`, `league_members` (role), `fixtures`, `matches`, `match_actions`, `results`, `result_amendments`.

## League play (as built, 21 Dec 2026)
- **Leagues** (`/leagues`): found one (Sevens or Classic, optional join code; the founder is commissioner), join with the code, register one of your teams (one league at a time; the commissioner approves new teams if the league asks). Settings: points for W/D/L, SPP values, approval; commissioners can promote members.
- **Directed challenges**: a team challenges another coach's team, *in the app* or *on the table*, with a note. Accepting creates a **game** from snapshots of both teams (the challenger is home); an app game also creates a lobby match.
- **Games** (`/games/:id`): an append-only log of `TableEvent`s (`shared/src/league.ts`), struck out with `void`, never edited. On the table the page is a **companion**: fans, weather, journeymen/inducements/prayers reminders, the toss, each kick-off (2D6 → the event and what it asks), turns and drives (receiving team first, a TD ends the drive and the scorer kicks, the other team kicks the second half), half time, then the post-game (fan factor, MVP, winnings, dedicated fans). Dice are typed in or rolled by the app. Quick buttons log TDs, casualties (how, by whom), completions, interceptions, deflections, superb throws, KOs, send-offs and notable rolls. In the app the match events become the same highlights (`highlightsFromMatch`) and the coaches only do the post-game.
- **The table companion** (`web/src/Companion.tsx`, 21 Dec 2026): both coaches' phones are equal remotes. Among friends (the default; `settings.strict` off) anyone logs anything in any order, and "we agree" confirms the result at once (either coach may still dispute it, and a re-confirmation writes only the difference to the ledgers). The screen: the turn marker (one big "Next turn"; it also starts a drive when no kick-off was logged; back one turn; full time any time), cards to glance at (before kick-off: fans as D3 buttons, weather keypad, reminders; the kick-off: a 2–12 keypad, then what the result asks, with +1 re-roll buttons for Brilliant Coaching and the new weather for Changing Weather), both rosters as tiles (tap a player, then what he did or what happened to him, optionally by whom), and the tokens: re-rolls (refilled at half time; a drive's extra re-roll is spent first and lost at the drive's end), Bribes (+1 each on Get the Ref), apothecary, the Sevens Veteran's re-roll (`use` / `gain` events, folded in `tableState`). Every entry gets an Undo toast; the herald proclaims touchdowns, casualties and the like on both phones; the screen stays awake; entries made without the wifi wait on the phone and go when it's back (each carries a `cid`, so a retry is never logged twice). `#demo-table` plays a made-up game with no server.
- **Undo everything** (21 Dec 2026): in a game's log a `void` can be struck too (restoring what it struck) and a `fix` corrects an entry in place (same kind, or a KO ↔ casualty; it keeps the entry's turn and time): `standing()` / `struckBy()` read the log from the end, a later word winning. The chronicle shows ✎ (correct: another player, result, dice) and × on each entry, struck entries crossed out with Restore, and every change gets an Undo toast. Among friends either coach can reopen a confirmed game to fix it (confirming again writes only the difference to the ledgers) and call off his own unfinished game. Team ledgers: a `revoke` entry takes back any change made on the team page (revoking a revoke puts it back); the History tab has Undo / Put back; changes from league games are corrected on the game instead.
- **Who rolls** (strict leagues only) (`mayLog` in `shared/league.ts`, checked by the server): each roll belongs to one coach and can be made once, when it is due. A team's own rolls (fans, post-game fans, its new skill, offers, MVP, conceding) are its coach's; the weather is the home coach's (after Changing Weather, the kicking coach's); the kick-off is the kicking coach's; the end of a turn is the acting coach's. What happened on the pitch either coach logs. "Roll for me" sends `roll: true` and the **server** rolls (crypto); typed-in real dice are taken as typed. The app's rolls are marked in the chronicle, and the coach a roll was made for can't strike it (his opponent or a commissioner can). The server also fills in what it knows (dedicated fans, a player's new-skill count, the Sevens skill from the options and the D3, or from its own `randomPlayer` + `skillRoll`). A commissioner who plays in the game is only a coach for it.
- **Results**: one coach submits, the other confirms or disputes; a commissioner may confirm or reopen. Confirming writes winnings (`treasury`), dedicated fans (`staff`) and SPP (new `spp` entry) to both ledgers, authored by the confirmer, source `league:<league>:<game>`; a re-confirmed game writes only the difference. Standings are computed from confirmed results (points, TD difference, CAS difference).
- **Sevens leagues** (Spike! Journal 22; the default for a Sevens league, `settings.advancement = 'sevens'`): no SPP and no MVP. After each game one player per team gains a skill: a Primary (the coach picks the player and three skills, two his own and one his opponent's, then a D3) or a Secondary (random player, random skill from the rulebook table); never Leader or Pro, never a player hurt that game. Value +10k/+20k (Primary, first/later), +20k/+30k (Secondary). Then a D6 for each player with new skills: at or under his count he has an offer; keep him by paying his value from the treasury (+15k value) or he leaves. Dedicated fans 1–5. Sevens kick-off table and injury table (badly hurt, seriously hurt, dead) in the companion. On confirmation the skills, values, payments and departures go into the ledgers too.
- **Skill categories** (`shared/src/skillAccess.ts`, `skills.ts`): every position's Primary and Secondary categories (BB2025 rosters with the November 2026 commentary), the Skill Table in rulebook order (`skillFromRoll`), Elite skills (+10k). The Sevens skill step uses them: a Primary choice offers only the player's Primary categories and their skills he doesn't have; a Secondary rolls two skills on one of his Secondary categories (re-rolling any he can't take) and he keeps one. The server refuses an advancement outside the categories (`advanceError`). Team pages show each position's categories, and the skill picker lists Primary skills first.
- Not yet: injuries (MNG, dead) as ledger entries, SPP advancements for Classic, seasons/rounds, notifications for challenges.

## Lobby, accounts and teams (as built)
- Accounts: coach name + password (scrypt), cookie sessions. Google sign-in later.
- Lobby (one WebSocket with the matches): my matches with "Thy move" first, open challenges (throw one down with a team, accept with one of yours), who's in the tavern (in a match or not), chat, games in progress to watch.
- A challenge accepted creates the match from snapshots of both teams; each seat is tied to its coach's account, so a match opens from any device once signed in.
- Teams live on the ledger (`team_entries`): create, rename, colours, hire, fire, renamePlayer, skill (add/remove), staff, treasury (± with a reason), retire/restore. Every entry has an author; the team page shows the history. The builder shows the Sevens budget (600k), team value and limits as notes, never blocks (v1's stance). Race data ported from v1 `roster-defs.js`.
- Experienced players: a `stat` entry (`{ pid, stat, delta }`, delta on the stored number, so AG/PA −1 is better) records an advancement or an injury; a `value` entry (`{ pid, delta }`) changes the player's value, which counts in team value but not in the draft spend. Neither is priced by the app: the coach enters what the advancement cost (the app proposes, people decide). `changes(race, position, player)` in shared compares a player with his position: the team page and the match card mark characteristics ▲ (better) or ▼ (worse) and skills gained on top of the position in gold. The match engine plays with whatever the team carries.
- Not yet: SPP, niggling injuries, Miss Next Game, the post-game sequence; assistant coaches, cheerleaders and fans don't feed the kick-off table; Guard, Leap, Side Step and the other unmarked skills have no effect in play (the builder says so).

## Computer coach (as built)
- `packages/ai`: pure TS, depends only on the rules; runs in the browser (Practice) and could run on the server for lobby matches later.
- Decides from `viewFor` (no hidden dice) and `legalActions`; keeps a small per-player plan for the current turn only.
- Priority list per activation: carrier scores / hand-off or pass to someone who can score / safe blocks / pick-up / blitz (their carrier weighted) / receivers into space, pass forward or walk the ball up safely / support: cage corners, screen ahead, mark their carrier, swarm the ball / risky blocks / foul / stand up / end turn.
- **Playbooks** (`playbook.ts`): Bash, Agile, Balanced. Each is a set of numbers (score/hand-off/pass thresholds, what counts as a safe block, pick-up and blitz appetite, risky-block margin, route safety, contact avoidance, receivers, cage weight, foul appetite) plus attack and defence formations (slots with roles: line, wide, receiver, mid, handler, safety; players assigned by how well they suit the role).
- The playbook is chosen from the team's make-up (ST, MA, AG, Block, Dodge, Mighty Blow, big guys), so it works for custom teams too: Dwarfs and Orcs play Bash, Skaven Agile, Humans and Imperial Nobility Balanced.
- **Matchups**: against a harder-hitting team, fewer coin-flip blocks and more contact avoidance; against a softer one, more blitzing and fouling; against a quicker one, fewer of our own receivers.
- **Fouls**: on a man down, when the chance of taking him off beats the chance of the referee seeing it; stars only foul if they have Dirty Player.
- **Tuning** (`test/tune.ts`): hill-climbs a playbook's numbers by self-play on fixed seeds; candidates are re-checked on fresh seeds before being adopted.

## Milestones
1. **Kernel skeleton + hot-seat** — done: see README for what is in.
2. Online: server match runner, WebSocket, views per coach, resumable matches.
3. Async + turn clock + reaction policies + web push / PWA.
4. Remaining skills, toss/set-up/kick-off table, passing, hand-off, foul, special actions, inducements — v1 engine as the reference, each with forced-dice tests.
5. Teams on the ledger, snapshots, post-game sequence with editable proposals, manual results, match `adjust` actions.
6. Leagues, fixtures, standings.
7. BB2025 ruleset + desktop/tablet layout.

v1 keeps running until v2 reaches parity for BB7.

## Rules to double-check against the rulebook
- Passing follows v1: range by whole-square straight-line distance (≤3 Quick, ≤6 Short, ≤9 Long, beyond Long Bomb); v2 caps the Long Bomb at 13 squares (v1 had no cap). Outcomes: natural 1 fumble, 6 or ≥ target accurate, else inaccurate — no "wildly inaccurate" result.
- Interception: AG + 3 (accurate) / + 2 (inaccurate) + markers + 1 for Stunty, corridor two squares wide (v1 geometry). No reroll.
- Foul: doubles on armour or injury → the referee: Argue the Call (Sevens 5+, Classic 6, a 1 bans arguing in Classic), then a Bribe (2+: he stays, no turnover). **Bribery and Corruption** re-rolls a 1 when arguing, once a game. **Sneaky Git**: armour doubles that don't break armour are ignored. **Lone Fouler**: no assists either side → re-roll a failed armour roll; re-rolled doubles don't count (FAQ May 2026). Both are applied automatically.
- Secret Weapon: at the end of each drive he played in, a team with a Bribe is asked (`sentOff` frame, `secretWeapon: true`) before KO recovery; a `drive` frame holds the rest of the drive's start until it's settled. No turnover either way.
- Inducements: `TeamDef.bribes` (bought) and `TeamDef.specialRules` (from the race). Practice has a Bribes picker (100k, up to 3; Bribery and Corruption 50k, up to 6) and shows the petty cash (difference in team value + the underdog's treasury) as a note, never enforced. Online challenges don't offer inducements yet.
- Throw Team-Mate follows v1 (quick ≤3 / short ≤6, modified ≤1 fumbles, landing −1 unless superb, crowd always a turnover). v2 change: after a crash landing the thrown player keeps bouncing until he finds an empty square, then is placed prone (v1 could leave two players on one square).
- Thick Skull: v1 turns injury 8 **and 9** into Stunned; v2 turns only 8 into Stunned (9 stays KO). Confirm which matches BB2020/2025.
- Placeholder scoring/turn accounting after a touchdown and at half time.

## Play-offs and the end of a league (22 Dec 2026)

From the BB2025 rulebook, "Running a League" (Spike! Journal 22 leaves these to the core rules for Sevens):
- A league is `regular`, then `playoffs`, then `finished` (`leagues.phase`). Challenges are only made in the regular season.
- **Play-offs**: the commissioner takes the top 2, 4, 8 or 16 of the table (every game settled first; open challenges are cancelled), seeded (1 v N; 1 and 2 meet only in the final) or drawn at random. The bracket is `leagues.playoffs` (`shared/src/playoffs.ts`: `makeBracket`, `recordWinner`, `undoWinner`, `podium`). Either coach (or a commissioner) starts a fixture, in the app or on the table; the better seed is at home. Play-off games don't count in the table. The semi-final losers play for third place. Cancelling is possible until a play-off game has been started.
- **Extra time and penalties** (p.83): a play-off game level after two halves gets one more period (turns per half), the coaches roll off for the kick, team re-rolls aren't replenished; still level, five D6 roll-offs (ties rolled again, no re-rolls), the most won wins. In the engine (`MatchSetup.mustWin`, `half: 3`, events `extraTime`, `penalties`, `gameOver.winner`) and on the table companion (`tableState(..., { mustWin })`: steps `extraTime`, `penalties`; event `penalties`). A confirmed play-off result sends its winner on; reopening it takes him back out while the next round hasn't started. A finished league can't be changed.
- **Finish**: the podium (play-offs, or the table without them), the Glittering Prizes (100k, 60k, 30k) into the treasuries as ledger entries, the champion holds the League Trophy, the league goes to "Finished leagues". A commissioner can reopen it: the prizes are taken back.
- Not built: divisions, the League Trophy's extra re-roll next season, re-drafting.
