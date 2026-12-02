// Geometry and board queries for the BB7 pitch.
// Coordinates: x = column 0..10, y = row 0..19.
// Home attacks towards y = 0 (scores in row 0); away towards y = 19.

import type { Coach, MatchState, Player, Sq } from './types.js';

export const BB7 = {
    cols: 11,
    rows: 20,
    turnsPerHalf: 6,
    maxRush: 2,
    onPitch: 7,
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
/** Standing players of `team` next to square s. Distracted players exert no tackle zone unless includeDistracted. */
export function markers(state: MatchState, s: Sq, team: Coach, exceptId?: string, includeDistracted = false): Player[] {
    return Object.values(state.players).filter(p =>
        p.team === team && p.id !== exceptId && isStanding(p) && (includeDistracted || !p.distracted) && adjacent(p.at!, s));
}

// ── Set-up geometry (v1 BB7): each team sets up in its own 7 rows; the line
// of scrimmage is the row nearest the middle; wide zones are the two outer columns each side.
export const setupRows = (team: Coach): [number, number] => (team === 'home' ? [13, 19] : [0, 6]);
export const losRow = (team: Coach) => (team === 'home' ? 13 : 6);
export const inSetupZone = (team: Coach, q: Sq) => onPitch(q) && q.y >= setupRows(team)[0] && q.y <= setupRows(team)[1];
export const inWideZone = (q: Sq) => q.x <= 1 || q.x >= BB7.cols - 2;
/** A kick must land outside the kicking team's set-up zone. */
export const kickTargetOk = (kicker: Coach, q: Sq) => onPitch(q) && !inSetupZone(kicker, q);

export const endZoneRow = (team: Coach) => (team === 'home' ? 0 : BB7.rows - 1);

/** Assists for `forTeam` on a block against `target` (excluding the two blockers). */
export function assists(state: MatchState, forTeam: Coach, target: Player, att: Player, def: Player): number {
    const enemy: Coach = forTeam === 'home' ? 'away' : 'home';
    return Object.values(state.players).filter(h => {
        if (h.team !== forTeam || h.id === att.id || h.id === def.id || !isStanding(h) || h.distracted) return false;
        if (!adjacent(h.at!, target.at!)) return false;
        // Marked by any enemy other than the player being blocked → no assist.
        const markedBy = markers(state, h.at!, enemy).filter(e => e.id !== target.id);
        return markedBy.length === 0;
    }).length;
}

export const maxRush = (p: Player) => BB7.maxRush + (has(p, 'Sprint') ? 1 : 0);

/** Dodge modifier into `to` from `from`: −1 per marker at `to` (Stunty ignores these), −1 per Prehensile Tail marking `from`. */
export function dodgeMod(s: MatchState, p: Player, from: Sq, to: Sq): number {
    const enemy: Coach = p.team === 'home' ? 'away' : 'home';
    const tz = has(p, 'Stunty') ? 0 : markers(s, to, enemy).length;
    const tails = markers(s, from, enemy).filter(e => has(e, 'Prehensile Tail')).length;
    return 0 - tz - tails;
}
