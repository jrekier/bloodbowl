// The demo rosters (v1 team files) and their conversion to the rules kernel's TeamDef.
// Shared by the web client (sprites, colours) and the server (creating matches).

import type { RulesetId, TeamDef } from '@bb/rules';
import { RACES } from './races.js';
import cDwarfs from './teams/classic/team-dwarfs.json' with { type: 'json' };
import cHumans from './teams/classic/team-humans.json' with { type: 'json' };
import cNobility from './teams/classic/team-imperialnobility.json' with { type: 'json' };
import cOrcs from './teams/classic/team-orcs.json' with { type: 'json' };
import cSkaven from './teams/classic/team-skaven.json' with { type: 'json' };
import dwarfs from './teams/team-dwarfs.json' with { type: 'json' };
import humans from './teams/team-humans.json' with { type: 'json' };
import nobility from './teams/team-imperialnobility.json' with { type: 'json' };
import orcs from './teams/team-orcs.json' with { type: 'json' };
import skaven from './teams/team-skaven.json' with { type: 'json' };
import kneecap from './teams/team-kneecap-smashers.json' with { type: 'json' };
import trashPandas from './teams/team-trash-pandas.json' with { type: 'json' };

export type RGB = [number, number, number];
export interface SpriteRef {
    sheet: string;
    base: { x: number; y: number; w: number; h: number };
    armour: { x: number; y: number; w: number; h: number };
    armourTrimLeft?: number;
}
export interface RosterPlayer { name: string; pos: string; ma: number; st: number; ag: number; pa: number | null; av: number; skills: string[]; sprite: SpriteRef }
export interface Roster {
    key: string; name: string; race: string; colour: RGB; awayColour: RGB; rerolls: number; apothecary?: boolean; players: RosterPlayer[];
    /** The format the team is drafted for: 'bb7' Sevens (default) or 'bb11' Classic. */
    ruleset?: RulesetId;
    cheerleaders?: number; assistantCoaches?: number; fanFactor?: number;
    /** Team value and treasury as the team's own sheet gives them (for the inducement budget). */
    tv?: number; treasury?: number;
}

const load = (key: string, j: unknown): Roster => {
    const t = j as Omit<Roster, 'key'> & { homeColour?: RGB };
    return { ...t, key, colour: t.homeColour ?? t.colour };
};

export const ROSTERS: Roster[] = [
    load('humans', humans), load('orcs', orcs), load('dwarfs', dwarfs),
    load('skaven', skaven), load('imperialnobility', nobility),
    // league teams brought in from Tourplay to train against (8 Dec 2026)
    load('kneecap-smashers', kneecap), load('trash-pandas', trashPandas),
];

/** Classic (11-a-side) practice teams: the same franchises with full squads. Keys end in "-11". */
export const CLASSIC_ROSTERS: Roster[] = [
    load('humans-11', cHumans), load('orcs-11', cOrcs), load('dwarfs-11', cDwarfs),
    load('skaven-11', cSkaven), load('imperialnobility-11', cNobility),
];

export const rosterByKey = (key: string) => ROSTERS.find(r => r.key === key) ?? CLASSIC_ROSTERS.find(r => r.key === key);
/** The practice teams for a format. */
export const rostersFor = (ruleset: RulesetId) => (ruleset === 'bb11' ? CLASSIC_ROSTERS : ROSTERS);

export function toTeamDef(r: Roster): TeamDef {
    return {
        name: r.name, rerolls: r.rerolls, apothecary: !!r.apothecary,
        cheerleaders: r.cheerleaders ?? 0, assistantCoaches: r.assistantCoaches ?? 0, fanFactor: r.fanFactor ?? 1,
        specialRules: [...(RACES[r.race]?.specialRules ?? [])],
        players: r.players.map(p => ({
            name: p.name, position: p.pos, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa ?? null, av: p.av, skills: p.skills,
        })),
    };
}
