// Demo rosters (the v1 team files) and their conversion to the rules kernel's TeamDef.
// The kernel never sees sprites or colours; the UI looks them up by player index
// (player id "h3" → home roster index 2).

import type { Coach } from '@bb/rules';
import { ROSTERS, toTeamDef, type RGB, type Roster, type RosterPlayer, type SpriteRef } from '@bb/shared';

export { ROSTERS, toTeamDef };
export type { RGB, Roster, RosterPlayer, SpriteRef };

export const LOGOS: Record<string, string> = {
    humans: '/assets/logos/Human_BB2025.svg', orcs: '/assets/logos/Orc_BB2025.svg',
    dwarfs: '/assets/logos/Dwarf_BB2025.svg', skaven: '/assets/logos/Skaven_BB2025.svg',
    imperialnobility: '/assets/logos/ImperialNobility_BB2025.svg',
    // races met only in league teams so far (no roster in races.json)
    chaosdwarf: '/assets/logos/ChaosDwarf_BB2025.svg', snotling: '/assets/logos/Snotling_BB2025.svg',
    necromantic: '/assets/logos/Necromantic_BB2025.svg', khorne: '/assets/logos/Khorne_BB2025.svg',
};


/** Colours for a fixture: home keeps its colour; away switches to its away kit on a clash. */
export function kitColours(home: Roster, away: Roster): Record<Coach, RGB> {
    const close = (a: RGB, b: RGB) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) < 120;
    return { home: home.colour, away: close(home.colour, away.colour) ? away.awayColour : away.colour };
}

export const rosterIndex = (playerId: string) => Number(playerId.slice(1)) - 1;
/** The roster entry for a match player: by name first (a setup may reorder players), else by position in the list. */
/** A player's sheet entry (sprite…); a journeyman, not on the sheet, looks like a team-mate of his position. */
export const rosterPlayer = (r: Roster, p: { id: string; name: string; position?: string; journeyman?: boolean }) =>
    (p.journeyman ? r.players.find(x => x.pos === p.position) : undefined)
    ?? r.players.find(x => x.name === p.name) ?? r.players[rosterIndex(p.id)];
export const css = ([r, g, b]: RGB, a = 1) => `rgba(${r},${g},${b},${a})`;
