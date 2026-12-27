// How a team likes to play: small tilts of the one formula every team shares (position.ts), so that a close call goes the
// way its coach would have it. They settle close calls and no more: the formula sits near its best where it is, so a
// small tilt costs next to nothing, and a large one was measured to cost games (27 Dec 2026: a tenth of a touchdown per
// marked man, −0.23 wins less losses a game). As set, against the same coach without it: 0.00 (standard error 0.06) over
// 216 pairs of fresh games with Orcs and Elven Union, −0.05 (0.08) over 120 with ten other teams. BB_OFF=character for none.

import { type Coach, type MatchState } from '@bb/rules';
import { RACE_GUIDE, RACES, type RaceStyle } from '@bb/shared';

export interface Character {
    /** Added to what our blocks next turn count for (their weight is 0.6). */
    hit: number;
    /** What a man of ours who starts their turn marked is held to lose, in touchdowns: they'd rather keep clear. */
    clear: number;
    /** What a man of theirs tied up by one of ours is held to be worth: they like it toe to toe. */
    grapple: number;
    /** For a pass that is caught. */
    air: number;
    /** For each row the ball goes forward now. */
    hurry: number;
}

export const PLAIN: Character = { hit: 0, clear: 0, grapple: 0, air: 0, hurry: 0 };
const BY_STYLE: Record<RaceStyle, Character> = {
    Balanced: PLAIN,
    'Mixed bag': PLAIN,
    Bash: { hit: 0.3, clear: 0, grapple: 0.005, air: -0.03, hurry: 0 },
    Agile: { hit: 0, clear: 0.01, grapple: 0, air: 0.06, hurry: 0.02 },
    Stunty: { hit: -0.2, clear: 0.02, grapple: 0, air: 0, hurry: 0.01 },
};

/** The race most of a team's players belong to, by their positions. */
export function raceOf(s: MatchState, team: Coach): string | null {
    const ps = Object.values(s.players).filter(p => p.team === team);
    let best: { race: string; n: number } | null = null;
    for (const [race, r] of Object.entries(RACES)) {
        const n = ps.filter(p => r.positions.some(q => q.pos === p.position)).length;
        if (n && (!best || n > best.n)) best = { race, n };
    }
    return best?.race ?? null;
}

export function characterOf(s: MatchState, team: Coach): Character {
    const race = raceOf(s, team);
    return (race && RACE_GUIDE[race] && BY_STYLE[RACE_GUIDE[race]!.style]) || PLAIN;
}
