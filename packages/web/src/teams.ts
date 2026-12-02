// Demo rosters (the v1 team files) and their conversion to the rules kernel's TeamDef.
// The kernel never sees sprites or colours; the UI looks them up by player index
// (player id "h3" → home roster index 2).

import type { Coach, TeamDef } from '@bb/rules';
import dwarfs from './teams/team-dwarfs.json';
import humans from './teams/team-humans.json';
import nobility from './teams/team-imperialnobility.json';
import orcs from './teams/team-orcs.json';
import skaven from './teams/team-skaven.json';

export type RGB = [number, number, number];
export interface SpriteRef {
    sheet: string;
    base: { x: number; y: number; w: number; h: number };
    armour: { x: number; y: number; w: number; h: number };
    armourTrimLeft?: number;
}
interface RosterPlayer { name: string; pos: string; ma: number; st: number; ag: number; pa: number | null; av: number; skills: string[]; sprite: SpriteRef }
export interface Roster { key: string; name: string; race: string; colour: RGB; awayColour: RGB; rerolls: number; players: RosterPlayer[] }

const load = (key: string, j: unknown): Roster => {
    const t = j as Omit<Roster, 'key'> & { homeColour?: RGB };
    return { ...t, key, colour: t.homeColour ?? t.colour };
};

export const ROSTERS: Roster[] = [
    load('humans', humans), load('orcs', orcs), load('dwarfs', dwarfs),
    load('skaven', skaven), load('imperialnobility', nobility),
];

export const LOGOS: Record<string, string> = {
    humans: '/assets/logos/Human_BB2025.svg', orcs: '/assets/logos/Orc_BB2025.svg',
    dwarfs: '/assets/logos/Dwarf_BB2025.svg', skaven: '/assets/logos/Skaven_BB2025.svg',
    imperialnobility: '/assets/logos/ImperialNobility_BB2025.svg',
};

export function toTeamDef(r: Roster): TeamDef {
    return {
        name: r.name, rerolls: r.rerolls,
        players: r.players.map(p => ({
            name: p.name, position: p.pos, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa ?? null, av: p.av, skills: p.skills,
        })),
    };
}

/** Colours for a fixture: home keeps its colour; away switches to its away kit on a clash. */
export function kitColours(home: Roster, away: Roster): Record<Coach, RGB> {
    const close = (a: RGB, b: RGB) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) < 120;
    return { home: home.colour, away: close(home.colour, away.colour) ? away.awayColour : away.colour };
}

export const rosterIndex = (playerId: string) => Number(playerId.slice(1)) - 1;
/** The roster entry for a match player: by name first (a setup may reorder players), else by position in the list. */
export const rosterPlayer = (r: Roster, p: { id: string; name: string }) =>
    r.players.find(x => x.name === p.name) ?? r.players[rosterIndex(p.id)];
export const css = ([r, g, b]: RGB, a = 1) => `rgba(${r},${g},${b},${a})`;
