# Working on this repo

- npm workspaces monorepo, TypeScript strict. Run `npm test` and `npm run typecheck` before committing.
- `packages/rules` stays pure: no I/O, no dependencies, no `Math.random`, no `Date`. All dice go through `roll()` in `rng.ts`.
- Match state must stay plain JSON: no functions, classes or object references in it (players by id). A frame on the stack must be resumable after a JSON round-trip.
- New rule → a frame or a branch in `procedures.ts`, plus a test that forces the dice. Skills are checked with `has(player, 'Skill Name')`; the hook-based skill registry is planned once more skills land.
- The v1 app (repos webbb / bbauth / bbstatic) is the behavioural reference for rules; check the rulebook where they disagree.
- League play must stay flexible: team changes go through the append-only ledger (`team_entries`), results can be amended or entered by hand, live-match fixes are logged `adjust` actions. Never add a path that edits a team or result in place without an entry and an author. See docs/design.md.
- `packages/web` is UI only: it never decides rules. Highlights and odds come from `legalActions`, `moveOptions` and `blockDice`.
