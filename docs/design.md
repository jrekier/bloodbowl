# Blood Bowl v2 — design
*Draft, 2 Dec 2026.*

## Goals
- Play **BB7 (Sevens)** and **BB2025 (11-a-side)** in the browser, against friends.
- **Matches persist** and can be played live or **turn by turn over days**.
- **Web push**: "Your turn vs *Grimtooth's Ladz*".
- **Leagues**: teams that evolve between matches (SPP, advancements, injuries, treasury), fixtures, standings, history.
- Phone-first for BB7; BB2025 targets tablet/desktop (26×15 pitch is too dense for a phone — phone gets a read/notify view and pinch-zoom as a fallback).

## Look: "Floodlit"
Dark stadium ground (#0B0F0D / #151B18 / #1E2622), crisp turf (#2D6A39), team colours carry the screen, one accent — referee gold #F5C518 — for "your move". Barlow Condensed for scores and names, Inter for everything read. v1 pixel sprites kept, drawn at whole-pixel scale. Mockups: https://claude.ai/artifact/X6X8v45u5NjkkjQdctuMYS

## Interaction
- **The board is the menu.** Tap/click a player: reachable squares light up (plain = free, red tint = marked so leaving needs a dodge, dashed = rush), adjacent enemies show a block-dice badge ("1D", "2D them"). Tap a square to plan a move; tap an adjacent enemy to block.
- **Your v1 wheel declares actions**, restyled: only legal actions, Special layer, colour coding kept (red block/blitz, purple special, orange Desperate Measures, teal prayers). Opens on long-press / right-click, plus a tap on the already-selected player. Hint for the first games. Desktop: keyboard shortcuts per slice (B, Z, F, S…).
- **Plan, then go.** A planned route shows every roll and the odds with and without a team reroll; nothing moves until Go (Enter on desktop). Hovering previews on desktop.
- **Prompts stay out of the pitch.** Reroll offers, block dice, push and follow-up appear in a bottom sheet on phones and in the side panel on desktop; the die that failed is shown on the pitch.
- **Desktop** lays the pitch horizontally (BB7 20×11, BB2025 26×15) with a side panel for the player card, prompts and match log.

## Stack
- **TypeScript monorepo** (pnpm workspaces):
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

## Leagues & team management
- `users`, `teams`, `team_players`, `team_snapshots` (frozen at kickoff — the match plays from this), `player_history`.
- `leagues` (ruleset; clock, inducement and prize rules), `seasons`, `league_members`, `fixtures`, standings from results.
- **Post-game sequence** driven by match events: winnings, dedicated fans, SPP + MVP, advancements, lasting injuries/deaths, firing, hiring, treasury. Writes a new team version.
- Friendlies use the same pipeline with an optional "don't update team" switch. Pre-match: CTV, petty cash, inducements.

## Milestones
1. **Kernel skeleton** — done except the browser hot-seat: see README for what is in.
2. Online: server match runner, WebSocket, views per coach, resumable matches.
3. Async + turn clock + reaction policies + web push / PWA.
4. Remaining skills, toss/set-up/kick-off table, passing, hand-off, foul, special actions, inducements — v1 engine as the reference, each with forced-dice tests.
5. Teams, snapshots, post-game sequence.
6. Leagues, fixtures, standings.
7. BB2025 ruleset + desktop/tablet layout.

v1 keeps running until v2 reaches parity for BB7.

## Rules to double-check against the rulebook
- Thick Skull: v1 turns injury 8 **and 9** into Stunned; v2 turns only 8 into Stunned (9 stays KO). Confirm which matches BB2020/2025.
- Placeholder scoring/turn accounting after a touchdown and at half time.
