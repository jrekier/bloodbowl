// The demo rosters (v1 team files) and their conversion to the rules kernel's TeamDef.
// Shared by the web client (sprites, colours) and the server (creating matches).

import type { RulesetId, TeamDef } from '@bb/rules';
import { journeymanPosition, position, RACES } from './races.js';
import extraSprites from './sprites-extra.json' with { type: 'json' };

/**
 * Sprites for races the app has no roster for yet (league teams), cut from their sheets: race → position → sprites.
 * Includes positions no team uses yet (Ghoul Runner, Flesh Golem, Minotaur, Stilty Runna…), ready for when one does.
 */
export const EXTRA_SPRITES = extraSprites as unknown as Record<string, Record<string, SpriteRef[]>>;
import cDwarfs from './teams/classic/team-dwarfs.json' with { type: 'json' };
import cHumans from './teams/classic/team-humans.json' with { type: 'json' };
import cNobility from './teams/classic/team-imperialnobility.json' with { type: 'json' };
import cOrcs from './teams/classic/team-orcs.json' with { type: 'json' };
import cSkaven from './teams/classic/team-skaven.json' with { type: 'json' };
import dwarfs from './teams/team-dwarfs.json' with { type: 'json' };
import elves from './teams/team-elvenunion.json' with { type: 'json' };
import humans from './teams/team-humans.json' with { type: 'json' };
import nobility from './teams/team-imperialnobility.json' with { type: 'json' };
import orcs from './teams/team-orcs.json' with { type: 'json' };
import skaven from './teams/team-skaven.json' with { type: 'json' };
import { LEAGUE_TEAMS } from './teams/league/index.js';

export type RGB = [number, number, number];
export interface SpriteRef {
    sheet: string;
    base: { x: number; y: number; w: number; h: number };
    armour: { x: number; y: number; w: number; h: number };
    armourTrimLeft?: number;
}
export interface RosterPlayer {
    name: string; pos: string; ma: number; st: number; ag: number; pa: number | null; av: number; skills: string[]; sprite: SpriteRef;
    /** Sevens: the team's Veteran (his MA −1 already in `ma`). */
    veteran?: boolean;
    /** Team Captain: plays with Pro. */
    captain?: boolean;
    /** Loner (N+), when not 4+. */
    loner?: number;
}
export interface Roster {
    key: string; name: string; race: string; colour: RGB; awayColour: RGB; rerolls: number; apothecary?: boolean; players: RosterPlayer[];
    /** The format the team is drafted for: 'bb7' Sevens (default) or 'bb11' Classic. */
    ruleset?: RulesetId;
    cheerleaders?: number; assistantCoaches?: number; fanFactor?: number;
    /** Team value and treasury as the team's own sheet gives them (for the inducement budget). */
    tv?: number; treasury?: number;
    /** League teams: the team's special rules as its sheet lists them (else the race's). */
    specialRules?: string[];
    /** League teams of a race the app has no roster for: its name, and its positions' normal profiles. */
    raceName?: string;
    profiles?: Record<string, Profile>;
}
/** A position's normal characteristics, skills and cost. */
export interface Profile { ma: number; st: number; ag: number; pa: number | null; av: number; skills: string[]; cost?: number; lineman?: boolean }

const load = (key: string, j: unknown): Roster => {
    const t = j as Omit<Roster, 'key' | 'players'> & { homeColour?: RGB; players: (Omit<RosterPlayer, 'sprite'> & { sprite?: SpriteRef; look?: string })[] };
    // a player without a sprite gets his position's look, or the one he borrows ("race/Position");
    // team-mates of the same position take turns
    const seen: Record<string, number> = {};
    const players = t.players.map(({ look, ...p }) => {
        if (p.sprite) return p as RosterPlayer;
        const [lr, lp] = (look ?? '').split('/');
        const sprites = position(t.race, p.pos)?.sprites ?? EXTRA_SPRITES[t.race]?.[p.pos]
            ?? (lr && lp ? position(lr, lp)?.sprites ?? EXTRA_SPRITES[lr]?.[lp] : undefined) ?? RACES.humans!.positions[1]!.sprites;
        const i = (seen[p.pos] = (seen[p.pos] ?? -1) + 1);
        return { ...p, sprite: sprites[i % sprites.length]! };
    });
    return { ...t, key, colour: t.homeColour ?? t.colour, players };
};

export const ROSTERS: Roster[] = [
    load('humans', humans), load('orcs', orcs), load('dwarfs', dwarfs),
    load('skaven', skaven), load('imperialnobility', nobility), load('elvenunion', elves),
];

/** League teams (Sevens), experienced and kept apart from the stock practice teams: see teams/league/index.ts. */
export const LEAGUE_ROSTERS: Roster[] = LEAGUE_TEAMS.map(([key, team]) => load(key, team));

/** Classic (11-a-side) practice teams: the same franchises with full squads. Keys end in "-11". */
export const CLASSIC_ROSTERS: Roster[] = [
    load('humans-11', cHumans), load('orcs-11', cOrcs), load('dwarfs-11', cDwarfs),
    load('skaven-11', cSkaven), load('imperialnobility-11', cNobility),
];

export const rosterByKey = (key: string) =>
    ROSTERS.find(r => r.key === key) ?? LEAGUE_ROSTERS.find(r => r.key === key) ?? CLASSIC_ROSTERS.find(r => r.key === key);
/** The practice teams for a format. */
export const rostersFor = (ruleset: RulesetId) => (ruleset === 'bb11' ? CLASSIC_ROSTERS : ROSTERS);
/** The league teams for a format (the league plays Sevens). */
export const leagueRostersFor = (ruleset: RulesetId) => (ruleset === 'bb11' ? [] : LEAGUE_ROSTERS);

/** The Lineman a short team hires journeymen from: the race's 0-16 position, or a league team's Lineman profile. */
export function journeymanDef(race: string, profiles?: Record<string, Profile>): TeamDef['journeyman'] {
    const pd = journeymanPosition(race);
    if (pd) return { name: 'Journeyman', position: pd.pos, ma: pd.ma, st: pd.st, ag: pd.ag, pa: pd.pa, av: pd.av, skills: [...pd.skills] };
    const [pos, pr] = Object.entries(profiles ?? {}).find(([, x]) => x.lineman) ?? [];
    return pos && pr ? { name: 'Journeyman', position: pos, ma: pr.ma, st: pr.st, ag: pr.ag, pa: pr.pa, av: pr.av, skills: [...pr.skills] } : undefined;
}

export function toTeamDef(r: Roster): TeamDef {
    const journeyman = journeymanDef(r.race, r.profiles);
    return {
        name: r.name, rerolls: r.rerolls, apothecary: !!r.apothecary,
        cheerleaders: r.cheerleaders ?? 0, assistantCoaches: r.assistantCoaches ?? 0, fanFactor: r.fanFactor ?? 1,
        specialRules: [...(r.specialRules ?? RACES[r.race]?.specialRules ?? [])],
        players: r.players.map(p => ({
            name: p.name, position: p.pos, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa ?? null, av: p.av, skills: p.skills,
            ...(p.veteran ? { veteran: true } : {}), ...(p.loner ? { loner: p.loner } : {}), ...(p.captain ? { captain: true } : {}),
        })),
        ...(journeyman ? { journeyman } : {}),
    };
}
