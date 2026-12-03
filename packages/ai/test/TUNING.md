# Self-play tuning log

Each tuning pass (`npx tsx test/tune.ts <style> <rounds> <seeds>`) nudges two
numbers at a time and keeps a change only if it beats the current playbook on the
same seeds (points: win 3, draw 1; touchdown difference as a tie-break).
Anything kept is then re-checked on fresh seeds (`test/validate.ts`) before it is
adopted. Games are bot against the standard bots, the tuned side home and away,
against every other demo team.

## 3 Dec 2026 (short passes: 6–7 rounds, 16 games per evaluation)

- **Bash** (Orcs, Dwarfs): nothing beat the hand-set numbers in 7 rounds.
  Blitzing less hurt (1.31 → 0.88 pts/game); blitzing more didn't help on fresh
  seeds (1.06 → 1.00). Eager fouling hurt on fresh seeds (1.19 without → 0.94
  with), so foul appetites were lowered for every playbook. Bash teams score
  about 1 point a game against the others: their weakness is behaviour (no real
  grinding cage up the middle), not numbers.
- **Agile** (Skaven): one change kept (blitz less, 2.38 → 2.44) that did **not**
  hold on fresh seeds (2.44 → 2.19 pts/game). Not adopted.
- **Balanced** (Humans, Imperial Nobility): kept support players on risk-free
  routes, scoring only on 80%+, no fouls (0.88 → 1.19); confirmed on fresh seeds
  (1.25 → 1.44 pts/game, TD diff 0.00 → +0.13). **Adopted.**

Longer passes (e.g. 40 rounds, 2 seeds per opponent) would take a few hours on
this kind of machine and are the obvious next step.
