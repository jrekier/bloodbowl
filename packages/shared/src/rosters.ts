// The demo rosters (v1 team files) and their conversion to the rules kernel's TeamDef.
// Shared by the web client (sprites, colours) and the server (creating matches).

import type { TeamDef } from '@bb/rules';
import dwarfs from './teams/team-dwarfs.json' with { type: 'json' };
import humans from './teams/team-humans.json' with { type: 'json' };
import nobility from './teams/team-imperialnobility.json' with { type: 'json' };
import orcs from './teams/team-orcs.json' with { type: 'json' };
import skaven from './teams/team-skaven.json' with { type: 'json' };

export type RGB = [number, number, number];
export interface SpriteRef {
    sheet: string;
    base: { x: number; y: number; w: number; h: number };
    armour: { x: number; y: number; w: number; h: number };
    armourTrimLeft?: number;
}
export interface RosterPlayer { name: string; pos: string; ma: number; st: number; ag: number; pa: number | null; av: number; skills: string[]; sprite: SpriteRef }
export interface Roster { key: string; name: string; race: string; colour: RGB; awayColour: RGB; rerolls: number; apothecary?: boolean; players: RosterPlayer[] }

const load = (key: string, j: unknown): Roster => {
    const t = j as Omit<Roster, 'key'> & { homeColour?: RGB };
    return { ...t, key, colour: t.homeColour ?? t.colour };
};

export const ROSTERS: Roster[] = [
    load('humans', humans), load('orcs', orcs), load('dwarfs', dwarfs),
    load('skaven', skaven), load('imperialnobility', nobility),
];

export const rosterByKey = (key: string) => ROSTERS.find(r => r.key === key);

export function toTeamDef(r: Roster): TeamDef {
    return {
        name: r.name, rerolls: r.rerolls, apothecary: !!r.apothecary,
        players: r.players.map(p => ({
            name: p.name, position: p.pos, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa ?? null, av: p.av, skills: p.skills,
        })),
    };
}
