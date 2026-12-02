// Geometry and board queries for the BB7 pitch.
// Coordinates: x = column 0..10, y = row 0..19.
// Home attacks towards y = 0 (scores in row 0); away towards y = 19.

import type { Coach, MatchState, Player, Sq } from './types.js';

export const BB7 = {
    cols: 11,
    rows: 20,
    turnsPerHalf: 6,
    maxRush: 2,
} as const;

export const sqEq = (a: Sq | null, b: Sq | null) => !!a && !!b && a.x === b.x && a.y === b.y;
export const onPitch = (s: Sq) => s.x >= 0 && s.x < BB7.cols && s.y >= 0 && s.y < BB7.rows;
export const adjacent = (a: Sq, b: Sq) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) === 1;

export const DIRS: Sq[] = [
    { x: -1, y: -1 }, { x: 0, y: -1 }, { x: 1, y: -1 },
    { x: -1, y: 0 },                   { x: 1, y: 0 },
    { x: -1, y: 1 },  { x: 0, y: 1 },  { x: 1, y: 1 },
];

export const neighbours = (s: Sq) => DIRS.map(d => ({ x: s.x + d.x, y: s.y + d.y })).filter(onPitch);

export const has = (p: Player, skill: string) => p.skills.includes(skill);

export function playerAt(state: MatchState, s: Sq): Player | undefined {
    for (const p of Object.values(state.players)) if (sqEq(p.at, s)) return p;
    return undefined;
}

export const isStanding = (p: Player) => p.state === 'standing' && p.at !== null;
export const onField = (p: Player) => p.at !== null;

/** Standing players of `team` adjacent to square s (i.e. whose tackle zone covers it). */
export function markers(state: MatchState, s: Sq, team: Coach, exceptId?: string): Player[] {
    return Object.values(state.players).filter(p =>
        p.team === team && p.id !== exceptId && isStanding(p) && adjacent(p.at!, s));
}

export const endZoneRow = (team: Coach) => (team === 'home' ? 0 : BB7.rows - 1);

/** Assists for `forTeam` on a block against `target` (excluding the two blockers). */
export function assists(state: MatchState, forTeam: Coach, target: Player, att: Player, def: Player): number {
    const enemy: Coach = forTeam === 'home' ? 'away' : 'home';
    return Object.values(state.players).filter(h => {
        if (h.team !== forTeam || h.id === att.id || h.id === def.id || !isStanding(h)) return false;
        if (!adjacent(h.at!, target.at!)) return false;
        // Marked by any enemy other than the player being blocked → no assist.
        const markedBy = markers(state, h.at!, enemy).filter(e => e.id !== target.id);
        return markedBy.length === 0;
    }).length;
}
