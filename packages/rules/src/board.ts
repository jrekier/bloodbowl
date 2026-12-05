// Geometry and board queries. The pitch comes from the match's ruleset:
// Sevens (BB7) 11 × 20, Classic (BB11) 15 × 26.
// Coordinates: x = column 0..cols-1, y = row 0..rows-1.
// Home attacks towards y = 0 (scores in row 0); away towards y = rows-1.

import type { Coach, MatchState, Player, RulesetId, Sq } from './types.js';

export interface Ruleset {
    id: RulesetId;
    name: string;
    cols: number;
    rows: number;
    turnsPerHalf: number;
    maxRush: number;
    /** Players on the pitch per drive. */
    onPitch: number;
    /** Columns in each wide zone, and how many players each may hold at set-up. */
    wide: number;
    wideMax: number;
    /** Line of scrimmage row for each team; each sets up from it back to its end zone. */
    los: Record<Coach, number>;
    /** Only line-of-scrimmage players in the centre field (between the wide zones) count towards the three. */
    losCentreOnly: boolean;
}

export const RULESETS: Record<RulesetId, Ruleset> = {
    // v1 BB7: each team sets up in its own 7 rows, with a gap of 6 rows between the lines.
    bb7: { id: 'bb7', name: 'Sevens', cols: 11, rows: 20, turnsPerHalf: 6, maxRush: 2, onPitch: 7, wide: 2, wideMax: 2, los: { home: 13, away: 6 }, losCentreOnly: false },
    // BB2025: each half is 13 rows, the lines meet at the halfway line; wide zones 4 squares, at most 2 players each.
    bb11: { id: 'bb11', name: 'Classic', cols: 15, rows: 26, turnsPerHalf: 8, maxRush: 2, onPitch: 11, wide: 4, wideMax: 2, los: { home: 13, away: 12 }, losCentreOnly: true },
};
/** The Sevens ruleset (kept for callers that only ever play Sevens). */
export const BB7 = RULESETS.bb7;

/** Anything that knows its ruleset: a match state, a view, a setup. Old matches carry 'bb7'. */
export type HasRules = { ruleset?: RulesetId };
export const rulesOf = (s: HasRules): Ruleset => RULESETS[s.ruleset ?? 'bb7'] ?? BB7;

export const sqEq = (a: Sq | null, b: Sq | null) => !!a && !!b && a.x === b.x && a.y === b.y;
export const onPitch = (s: HasRules, q: Sq) => { const r = rulesOf(s); return q.x >= 0 && q.x < r.cols && q.y >= 0 && q.y < r.rows; };
export const adjacent = (a: Sq, b: Sq) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) === 1;

export const DIRS: Sq[] = [
    { x: -1, y: -1 }, { x: 0, y: -1 }, { x: 1, y: -1 },
    { x: -1, y: 0 },                   { x: 1, y: 0 },
    { x: -1, y: 1 },  { x: 0, y: 1 },  { x: 1, y: 1 },
];

export const neighbours = (s: HasRules, q: Sq) => DIRS.map(d => ({ x: q.x + d.x, y: q.y + d.y })).filter(n => onPitch(s, n));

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

// ── Set-up geometry: each team sets up from its line of scrimmage back to its end zone;
// wide zones are the outer `wide` columns each side.
export const losRow = (s: HasRules, team: Coach) => rulesOf(s).los[team];
export const setupRows = (s: HasRules, team: Coach): [number, number] =>
    (team === 'home' ? [rulesOf(s).los.home, rulesOf(s).rows - 1] : [0, rulesOf(s).los.away]);
export const inSetupZone = (s: HasRules, team: Coach, q: Sq) => onPitch(s, q) && q.y >= setupRows(s, team)[0] && q.y <= setupRows(s, team)[1];
export const wideSide = (s: HasRules, q: Sq): 'left' | 'right' | null => { const r = rulesOf(s); return q.x < r.wide ? 'left' : q.x >= r.cols - r.wide ? 'right' : null; };
export const inWideZone = (s: HasRules, q: Sq) => wideSide(s, q) !== null;
/** A kick must land outside the kicking team's set-up zone. */
export const kickTargetOk = (s: HasRules, kicker: Coach, q: Sq) => onPitch(s, q) && !inSetupZone(s, kicker, q);

export const endZoneRow = (s: HasRules, team: Coach) => (team === 'home' ? 0 : rulesOf(s).rows - 1);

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

export const maxRush = (p: Player) => 2 + (has(p, 'Sprint') ? 1 : 0);

/** Dodge modifier into `to` from `from`: −1 per marker at `to` (Stunty ignores these), −1 per Prehensile Tail marking `from`. */
export function dodgeMod(s: MatchState, p: Player, from: Sq, to: Sq): number {
    const enemy: Coach = p.team === 'home' ? 'away' : 'home';
    const tz = has(p, 'Stunty') ? 0 : markers(s, to, enemy).length;
    const tails = markers(s, from, enemy).filter(e => has(e, 'Prehensile Tail')).length;
    return 0 - tz - tails;
}
