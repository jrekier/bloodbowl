// Play-offs and the end of a league (BB2025 rulebook, "Running a League"): when the regular season is over the
// commissioner takes the best teams into knockout rounds (4, 8 or 16 recommended; 2 is just a final). A play-off game
// must have a winner: extra time, then penalties. The semi-final losers play for third place. When the final is
// played the league is finished: the Glittering Prizes go to the top three, the champion holds the League Trophy.
// A league with no play-offs finishes on its table.
//
// Pure: the server stores a league's bracket as these fixtures and asks here what follows a result.

export type LeaguePhase = 'regular' | 'playoffs' | 'finished';
export const QUALIFIERS = [2, 4, 8, 16] as const;
/** The Glittering Prizes: gold for 1st, 2nd and 3rd. The champion also holds the League Trophy. */
export const PRIZES = [100_000, 60_000, 30_000] as const;

export interface Fixture {
    id: string;
    /** 1 for the first round … `rounds` for the final (and the third-place play-off, `third`). */
    round: number;
    /** Its place in the round, top to bottom: the winners of slots 2k and 2k+1 meet next. */
    slot: number;
    third?: true;
    /** Teams (null: not known yet). The better seed is at home. */
    home: string | null; away: string | null;
    gameId: string | null;
    winner: string | null;
}
export interface Playoffs {
    /** Team ids by seed: [0] is the first seed. */
    seeds: string[];
    rounds: number;
    fixtures: Fixture[];
    draw: 'seeded' | 'random';
    started: number;
}
export interface Finish {
    at: number; by: string;
    /** First, second and third, when known. */
    places: (string | null)[];
    prizes: Record<string, number>;
}

/** The seeds in bracket order: 1 v N, and so on, so that the top seeds can only meet late (1 and 2 in the final). */
export function bracketOrder(n: number): number[] {
    let order = [1];
    while (order.length < n) {
        const m = order.length * 2 + 1;
        order = order.flatMap(s => [s, m - s]);
    }
    return order;
}

export const roundName = (round: number, rounds: number, third = false) =>
    third ? 'Third place' : round === rounds ? 'Final' : round === rounds - 1 ? 'Semi-finals' : round === rounds - 2 ? 'Quarter-finals' : `Round of ${2 ** (rounds - round + 1)}`;
/** One game's name: "Semi-final", "Quarter-final". */
export const fixtureName = (f: Pick<Fixture, 'round' | 'third'>, rounds: number) =>
    roundName(f.round, rounds, !!f.third).replace(/-finals$/, '-final').replace(/^Round of (\d+)$/, 'Round of $1');

/**
 * The bracket for these teams, best seed first. `shuffle` (a random draw, as the rules allow) gives the order
 * the teams are drawn in; seeded, the better seed always plays at home.
 */
export function makeBracket(seeds: string[], id: () => string, shuffle?: (n: number) => number[]): Fixture[] {
    const n = seeds.length;
    if (!(QUALIFIERS as readonly number[]).includes(n)) throw new Error('2, 4, 8 or 16 teams');
    const rounds = Math.log2(n);
    const order = shuffle ? shuffle(n).map(i => i + 1) : bracketOrder(n);
    const out: Fixture[] = [];
    for (let i = 0; i < n / 2; i++) {
        const a = order[2 * i]!, b = order[2 * i + 1]!;
        const [hi, lo] = a < b ? [a, b] : [b, a];
        out.push({ id: id(), round: 1, slot: i, home: seeds[hi - 1]!, away: seeds[lo - 1]!, gameId: null, winner: null });
    }
    for (let r = 2; r <= rounds; r++)
        for (let i = 0; i < n / 2 ** r; i++) out.push({ id: id(), round: r, slot: i, home: null, away: null, gameId: null, winner: null });
    if (rounds >= 2) out.push({ id: id(), round: rounds, slot: 1, third: true, home: null, away: null, gameId: null, winner: null });
    return out;
}

const seedOf = (p: Playoffs, team: string) => p.seeds.indexOf(team);
/** Put a team into a fixture of a later round: the better seed at home. */
function place(p: Playoffs, f: Fixture, team: string) {
    const others = [f.home, f.away].filter((t): t is string => !!t && t !== team);
    const both = [...others, team].sort((a, b) => seedOf(p, a) - seedOf(p, b));
    f.home = both[0] ?? null; f.away = both[1] ?? null;
}
function unplace(f: Fixture, team: string) {
    const left = [f.home, f.away].filter((t): t is string => !!t && t !== team);
    f.home = left[0] ?? null; f.away = null;
}
const next = (p: Playoffs, f: Fixture) => p.fixtures.find(x => x.round === f.round + 1 && !x.third && x.slot === Math.floor(f.slot / 2));
const thirdOf = (p: Playoffs) => p.fixtures.find(x => x.third);

/** The fixture's result is in: the winner goes on (and, from a semi-final, the loser to the third-place play-off). */
export function recordWinner(p: Playoffs, fixtureId: string, winner: string): Playoffs {
    const q: Playoffs = structuredClone(p);
    const f = q.fixtures.find(x => x.id === fixtureId);
    if (!f || (winner !== f.home && winner !== f.away)) throw new Error('Not in that fixture.');
    f.winner = winner;
    if (f.third) return q;
    const n = next(q, f);
    if (n) place(q, n, winner);
    if (f.round === q.rounds - 1) { const t = thirdOf(q); if (t) place(q, t, winner === f.home ? f.away! : f.home!); }
    return q;
}

/**
 * Why a fixture's result can't be taken back now (null: it can): the games that follow from it have started. Taking
 * it back removes its teams from the fixtures they went on to.
 */
export function undoBlocked(p: Playoffs, fixtureId: string): string | null {
    const f = p.fixtures.find(x => x.id === fixtureId);
    if (!f || !f.winner || f.third) return null;
    const n = next(p, f);
    if (n?.gameId) return 'The next round’s game has started.';
    if (f.round === p.rounds - 1 && thirdOf(p)?.gameId) return 'The third-place play-off has started.';
    return null;
}
export function undoWinner(p: Playoffs, fixtureId: string): Playoffs {
    const q: Playoffs = structuredClone(p);
    const f = q.fixtures.find(x => x.id === fixtureId);
    if (!f || !f.winner) return q;
    const won = f.winner, lost = won === f.home ? f.away! : f.home!;
    f.winner = null;
    if (f.third) return q;
    const n = next(q, f);
    if (n) unplace(n, won);
    if (f.round === q.rounds - 1) { const t = thirdOf(q); if (t) unplace(t, lost); }
    return q;
}

/** First, second and third once the games that decide them are played (null where not yet). */
export function podium(p: Playoffs): (string | null)[] {
    const final = p.fixtures.find(x => x.round === p.rounds && !x.third);
    const third = thirdOf(p);
    const loser = (f?: Fixture) => (f?.winner ? (f.winner === f.home ? f.away : f.home) : null);
    return [final?.winner ?? null, loser(final), third?.winner ?? null];
}
