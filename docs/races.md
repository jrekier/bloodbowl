# Races: official list and import status

Goal: every officially supported BB2025 team can be created by a signed-up user.
Team creation is driven by `packages/shared/src/races.json` (`RACES`) and the display names in `races.ts` (`RACE_NAMES`).

> The list below was written from memory of the BB2025 rulebook, not copied from it.
> **Check it against the rulebook before importing**: names, and which teams are in the current season, may differ.

## Status legend

- **In app**: in `races.json`, selectable in the team builder.
- **Partial**: a sprite sheet, logo and some position profiles exist (`sprites-extra.json`), but no race entry (full position list, limits, special rules).
- **Missing**: no data, sprites or logos in the repo.

| Team | Status |
|---|---|
| Human | In app (`humans`) |
| Orc | In app (`orcs`) |
| Skaven | In app (`skaven`) |
| Dwarf | In app (`dwarfs`) |
| Imperial Nobility | In app (`imperialnobility`) |
| Chaos Dwarf | Partial (sheet, logo, 6 profiles; Flamesmith, Minotaur and Sneaky Stabba lack full stats) |
| Necromantic Horror | Partial (sheet, logo, 6 profiles) |
| Snotling | Partial (sheet, logo, 6 profiles) |
| Khorne | Partial (sheet, logo, 4 profiles) |
| Amazon | Missing |
| Black Orc | Missing |
| Chaos Chosen | Missing |
| Chaos Renegade | Missing |
| Dark Elf | Missing |
| Elven Union | Missing |
| Gnome | Missing |
| Goblin | Missing |
| Halfling | Missing |
| High Elf | Missing |
| Lizardmen | Missing |
| Norse | Missing |
| Nurgle | Missing |
| Ogre | Missing |
| Old World Alliance | Missing |
| Shambling Undead | Missing |
| Tomb Kings | Missing |
| Underworld Denizens | Missing |
| Vampire | Missing |
| Wood Elf | Missing |

## What each race entry needs

Per race: `specialRules`, default `colour`, `min`/`max` players, and `positions`.
Per position: `pos`, `ma st ag pa av`, `skills`, `cost`, `limit`, `sprites`, and `lineman: true` on the Lineman position (journeymen come from the 0-16 one).
Also: a `RACE_NAMES` entry, a logo in `packages/web/public/assets/logos`, new special rules in `specialRules` and the skills list in `skills`.

## Import plan

1. Confirm the list above against the rulebook.
2. Source the data: v1 `roster-defs.js` (bbauth) or the rulebook rosters. The v1 repos are not in this checkout.
3. Convert to `races.json` in batches, with a test that every race has one `lineman` position, a valid cost and limit, and only known skills.
4. Sprites: races without a sheet get a placeholder until real ones exist.
5. Skills a new race brings that the engine doesn't act on yet stay inert (see `SKILLS_IN_PLAY`).
