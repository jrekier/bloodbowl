// How a team likes to play: small tilts of the one formula every team shares (position.ts), so that a close call goes the
// way its coach would have it. They settle close calls and no more: the formula sits near its best where it is, so a
// small tilt costs next to nothing, and a large one was measured to cost games (27 Dec 2026: a tenth of a touchdown per
// marked man, −0.23 wins less losses a game). As set, against the same coach without it: 0.00 (standard error 0.06) over
// 216 pairs of fresh games with Orcs and Elven Union, −0.05 (0.08) over 120 with ten other teams. BB_OFF=character for none.
// Since 28 Dec the way each lines up (BB_OFF=shape) and its taste for fouls (BB_OFF=dirty) as well: level or a touch better,
// 432 pairs with bash teams, 360 with agile ones, 192 with stunty ones, 180 for the fouls.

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
    /** The boot: the least taste for fouls it has (playbook.ts, foulAppetite). From 0.35 on a man is kept back for it. */
    dirty: number;
    /** How it lines up (none: the default set-up). */
    shape?: Shape;
}

/** A square of the set-up, `d` rows behind the line of scrimmage. */
type Spot = readonly [x: number, d: number];
/** Where whoever the default set-up puts on a square goes instead (rules/kickoff.ts, RECEIVING and KICKING). */
export interface Shape { receive: readonly (readonly [Spot, Spot])[]; kick: readonly (readonly [Spot, Spot])[] }

/** Bash: shoulder to shoulder in the middle, the ball close behind, ready to be caged. Kicking, a wall two deep. */
const WEDGE: Shape = {
    receive: [[[2, 3], [3, 1]], [[8, 3], [7, 1]], [[5, 2], [5, 1]], [[5, 5], [5, 4]]],
    kick: [[[3, 0], [4, 0]], [[7, 0], [6, 0]], [[2, 2], [3, 1]], [[8, 2], [7, 1]], [[5, 2], [5, 1]], [[5, 5], [5, 4]]],
};
/** Agile: three on the line because they must be, everyone else out of reach, a runner on each wing. */
const WINGS: Shape = {
    receive: [[[2, 3], [1, 4]], [[8, 3], [9, 4]], [[5, 2], [5, 3]], [[5, 5], [5, 6]]],
    kick: [[[2, 2], [1, 3]], [[8, 2], [9, 3]], [[5, 2], [5, 3]], [[5, 5], [5, 6]]],
};
/** Stunty: all round the big fellow, who may have to throw one of them. */
const HUDDLE: Shape = {
    receive: [[[2, 3], [4, 2]], [[8, 3], [6, 2]], [[5, 5], [5, 4]]],
    kick: [[[2, 2], [2, 1]], [[8, 2], [8, 1]], [[5, 5], [5, 4]]],
};

export const PLAIN: Character = { hit: 0, clear: 0, grapple: 0, air: 0, hurry: 0, dirty: 0 };
const BY_STYLE: Record<RaceStyle, Character> = {
    Balanced: PLAIN,
    'Mixed bag': PLAIN,
    Bash: { hit: 0.3, clear: 0, grapple: 0.005, air: -0.03, hurry: 0, dirty: 0, shape: WEDGE },
    Agile: { hit: 0, clear: 0.01, grapple: 0, air: 0.06, hurry: 0.02, dirty: 0, shape: WINGS },
    Stunty: { hit: -0.2, clear: 0.02, grapple: 0, air: 0, hurry: 0.01, dirty: 0.4, shape: HUDDLE },
};
/** Teams known for the boot, whatever their style. */
const DIRTY: Record<string, number> = { goblin: 0.8, nightgoblin: 0.6, snotling: 0.6, blackorc: 0.6, underworld: 0.6, nurgle: 0.5, chaosrenegade: 0.5, chaosdwarf: 0.4, dwarfs: 0.4, halflings: 0, gnome: 0.2 };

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
    const c = (race && RACE_GUIDE[race] && BY_STYLE[RACE_GUIDE[race]!.style]) || PLAIN;
    return race && race in DIRTY ? { ...c, dirty: DIRTY[race]! } : c;
}
