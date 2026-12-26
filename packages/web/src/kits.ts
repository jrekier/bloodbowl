// Demo rosters (the v1 team files) and their conversion to the rules kernel's TeamDef.
// The kernel never sees sprites or colours; the UI looks them up by player index
// (player id "h3" → home roster index 2).

import type { Coach } from '@bb/rules';
import { EXTRA_SPRITES, position, ROSTERS, toTeamDef, type RGB, type Roster, type RosterPlayer, type SpriteRef } from '@bb/shared';

export { ROSTERS, toTeamDef };
export type { RGB, Roster, RosterPlayer, SpriteRef };

export const LOGOS: Record<string, string> = {
    humans: '/assets/logos/Human_BB2025.svg', orcs: '/assets/logos/Orc_BB2025.svg',
    dwarfs: '/assets/logos/Dwarf_BB2025.svg', skaven: '/assets/logos/Skaven_BB2025.svg',
    imperialnobility: '/assets/logos/ImperialNobility_BB2025.svg',
    // races met only in league teams so far (no roster in races.json)
    chaosdwarf: '/assets/logos/ChaosDwarf_BB2025.svg', snotling: '/assets/logos/Snotling_BB2025.svg',
    necromantic: '/assets/logos/Necromantic_BB2025.svg', khorne: '/assets/logos/Khorne_BB2025.svg',
    bretonnian: '/assets/logos/Bretonnian_BB2025.svg',
    undead: '/assets/logos/Undead_BB2025.svg', woodelf: '/assets/logos/WoodElf_BB2025.svg',
    halflings: '/assets/logos/Halfling_BB2025.svg', lizardmen: '/assets/logos/Lizardmen_BB2025.svg',
    amazon: '/assets/logos/Amazon_BB2025.svg', blackorc: '/assets/logos/BlackOrc_BB2025.svg',
    chaoschosen: '/assets/logos/ChaosChosen_BB2025.svg',
    chaosrenegade: '/assets/logos/ChaosRenegade_BB2025.svg',
    darkelf: '/assets/logos/DarkElf_BB2025.svg',
    oldworldalliance: '/assets/logos/OldWorldAlliance_BB2025.svg',
    ogre: '/assets/logos/Ogre_BB2025.svg',
    norse: '/assets/logos/Norse_BB2025.svg',
    vampire: '/assets/logos/Vampire_BB2025.svg',
    elvenunion: '/assets/logos/ElvenUnion_BB2025.svg',
    highelf: '/assets/logos/HighElf_BB2025.svg',
    gnome: '/assets/logos/Gnome_BB2025.svg',
    goblin: '/assets/logos/Goblin_BB2025.svg',
    nightgoblin: '/assets/logos/NightGoblin_BB2025.svg',
    nurgle: '/assets/logos/Nurgle_BB2025.svg',
    slann: '/assets/logos/Slann_BB2025.svg',
    tombkings: '/assets/logos/TombKings_BB2025.svg',
    underworld: '/assets/logos/Underworld_BB2025.svg',
};


/** A light kit (white, gold…): emblems and names on it are drawn in dark ink, not white. */
export const light = ([r, g, b]: RGB) => 0.299 * r + 0.587 * g + 0.114 * b > 165;

/** Colours for a fixture: home keeps its colour; away switches to its away kit on a clash. */
export function kitColours(home: Roster, away: Roster): Record<Coach, RGB> {
    const close = (a: RGB, b: RGB) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) < 120;
    return { home: home.colour, away: close(home.colour, away.colour) ? away.awayColour : away.colour };
}

export const rosterIndex = (playerId: string) => Number(playerId.slice(1)) - 1;
/** The roster entry for a match player: by name first (a setup may reorder players), else by position in the list. */
/** A player's sheet entry (sprite…); a journeyman, not on the sheet, looks like a team-mate of his position. */
/** A Mercenary or a rookie looks like one of his position, from the sheet or else the race's sprites. */
export const rosterPlayer = (r: Roster, p: { id: string; name: string; position?: string; journeyman?: boolean; mercenary?: boolean; raised?: string }): RosterPlayer | undefined => {
    if (p.journeyman || p.mercenary || p.raised) {
        const mate = r.players.find(x => x.pos === p.position);
        if (mate) return mate;
        const sprite = position(r.race, p.position ?? '')?.sprites[0] ?? EXTRA_SPRITES[r.race]?.[p.position ?? '']?.[0];
        if (sprite) return { name: p.name, pos: p.position ?? '', ma: 0, st: 0, ag: 0, pa: null, av: 0, skills: [], sprite };
        if (p.mercenary) return r.players[0];
    }
    return r.players.find(x => x.name === p.name) ?? r.players[rosterIndex(p.id)];
};
export const css = ([r, g, b]: RGB, a = 1) => `rgba(${r},${g},${b},${a})`;
