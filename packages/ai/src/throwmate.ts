// Throw Team-mate, by the numbers: where a thrown man comes down, whether he keeps his feet, and what that is worth with the
// ball in his hands. A man who has yet to act still has his own move after he lands, so a Goblin thrown by a Troll covers a
// good dozen rows in a turn. The odds follow the engine's rules (rules/procedures.ts, Ttm) and are checked against it by
// playing throws out (test/throwmate.test.ts).

import { endZoneRow, has, markers, MAX_TTM, onPitch, other, passDistance, playerAt, reachOf, rollChance, rulesOf, ttmPreview, zonesFor, type MatchState, type Player, type Sq } from '@bb/rules';

const DIRS = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]] as const;

export interface Landing { at: Sq; /** he stands there */ up: number; /** he comes down there and falls */ down: number }
export interface Flight { lands: Landing[]; /** into the crowd, or eaten */ gone: number }

/** Three squares any way from the target, each of the 512 as likely; off the pitch at any step is off the pitch. */
function scatter(s: MatchState, from: Sq, steps: number): { at: Map<string, { q: Sq; p: number }>; out: number } {
    let now = new Map([[`${from.x},${from.y}`, { q: from, p: 1 }]]), out = 0;
    if (!onPitch(s, from)) return { at: new Map(), out: 1 };
    for (let i = 0; i < steps; i++) {
        const next: typeof now = new Map();
        for (const { q, p } of now.values()) for (const [x, y] of DIRS) {
            const to = { x: q.x + x, y: q.y + y };
            if (!onPitch(s, to)) { out += p / 8; continue; }
            const k = `${to.x},${to.y}`, had = next.get(k);
            if (had) had.p += p / 8; else next.set(k, { q: to, p: p / 8 });
        }
        now = next;
    }
    return { at: now, out };
}

/** Swoop: from over the target, one to six squares ahead or slantwise. */
function glides(s: MatchState, from: Sq, face: Sq): { at: Map<string, { q: Sq; p: number }>; out: number } {
    const at = new Map<string, { q: Sq; p: number }>(), side = face.x === 0 ? { x: 1, y: 0 } : { x: 0, y: 1 };
    let out = 0;
    for (const k of [-1, 0, 1]) for (let n = 1; n <= 6; n++) {
        let q = { ...from }, ok = true;
        for (let i = 0; i < n && ok; i++) { q = { x: q.x + face.x + side.x * k, y: q.y + face.y + side.y * k }; ok = onPitch(s, q); }
        if (!ok) { out += 1 / 18; continue; }
        const key = `${q.x},${q.y}`, had = at.get(key);
        if (had) had.p += 1 / 18; else at.set(key, { q, p: 1 / 18 });
    }
    return { at, out };
}

/** Where a man thrown at `to` comes down, before he tries to land. */
export const comeDown = (s: MatchState, to: Sq, face: Sq | null) => (face ? glides(s, to, face) : scatter(s, to, 3));

/** Where `m` may come down when `t` throws him at `to` from where `t` stands. `face`: he swoops that way (Doom Diver). */
export function flight(s: MatchState, t: Player, m: Player, to: Sq, face: Sq | null = null): Flight {
    const pre = ttmPreview(s, t.id, to), hungry = has(t, 'Always Hungry');
    const eaten = hungry ? 1 / 36 : 0, slips = hungry ? 5 / 36 : 0, thrown = 1 - eaten - slips;
    const superb = thrown * pre.pSuperb, fumble = slips + thrown * pre.pFumble, wide = thrown - thrown * pre.pSuperb - thrown * pre.pFumble;
    const b: MatchState = { ...s, players: { ...s.players, [m.id]: { ...m, at: null } } }, foe = other(m.team);
    const lands = new Map<string, Landing>();
    let gone = eaten;
    // (one more try at landing with a team re-roll in hand)
    const again = s.rerolls[m.team] > 0 && !s.rerollUsed?.[m.team] && !has(m, 'Loner') ? 1 : 0;
    const come = (d: ReturnType<typeof scatter>, p: number, mod: number) => {
        if (p <= 0) return;
        gone += p * d.out;
        for (const [k, { q, p: w }] of d.at) {
            const l = lands.get(k) ?? { at: q, up: 0, down: 0 };
            const stand = playerAt(b, q) ? 0 : rollChance(m.ag, mod - markers(b, q, foe).length), up = stand + again * (1 - stand) * stand;
            l.up += p * w * up; l.down += p * w * (1 - up);
            lands.set(k, l);
        }
    };
    const air = comeDown(s, to, face);
    come(air, superb, 0); come(air, wide, -1);
    // (a kick fumbled never leaves the ground, and he is hurt: Kick Team-mate)
    if (has(t, 'Kick Team-Mate')) gone += fumble; else come(scatter(s, t.at!, 1), fumble, -1);
    return { lands: [...lands.values()], gone };
}

/** His chance of running it in from each square he might land on: all of his move if he has yet to act, else only over the line. */
export function runsIn(s: MatchState, m: Player, fresh: boolean): (q: Sq) => number {
    const goal = endZoneRow(s, m.team), memo = new Map<number, number>();
    const b: MatchState = { ...s, players: { ...s.players, [m.id]: { ...m, at: null } } }, z = zonesFor(b, m.team);
    return q => {
        if (q.y === goal) return 1;
        const rows = Math.abs(q.y - goal);
        if (!fresh || rows > m.ma + 2) return 0;
        const k = q.y * z.W + q.x;
        let v = memo.get(k);
        if (v === undefined) {
            const r = reachOf({ ...b, players: { ...b.players, [m.id]: { ...m, at: q, moveUsed: 0, state: 'standing' } } }, m.id, z);
            v = 0;
            for (let x = 0; x < z.W; x++) v = Math.max(v, r.p[goal * z.W + x]!);
            memo.set(k, v);
        }
        return v;
    };
}

/** The chance that a throw at `to` ends in a touchdown this turn. */
export const scores = (f: Flight, run: (q: Sq) => number) => f.lands.reduce((a, l) => a + l.up * run(l.at), 0);

/** The ways he may face to swoop (null: he comes down like anyone else). */
export const FACES = (m: Player): (Sq | null)[] => (has(m, 'Swoop') ? [null, { x: 0, y: -1 }, { x: 0, y: 1 }, { x: -1, y: 0 }, { x: 1, y: 0 }] : [null]);

/** The best square to throw `m` at from where `t` stands, by the chance of a touchdown this turn. */
export function bestThrow(s: MatchState, t: Player, m: Player, run: (q: Sq) => number): { to: Sq; face: Sq | null; p: number; f: Flight }[] {
    const goal = endZoneRow(s, m.team), out: { to: Sq; face: Sq | null; p: number; f: Flight }[] = [];
    for (let x = t.at!.x - MAX_TTM - 1; x <= t.at!.x + MAX_TTM + 1; x++) for (let y = t.at!.y - MAX_TTM - 1; y <= t.at!.y + MAX_TTM + 1; y++) {
        const to = { x, y }, d = passDistance(t.at!, to);
        if (!onPitch(s, to) || d < 1 || d > MAX_TTM || Math.abs(y - goal) >= Math.abs(t.at!.y - goal)) continue;      // forward only
        for (const face of FACES(m)) { const f = flight(s, t, m, to, face); out.push({ to, face, p: scores(f, run), f }); }
    }
    return out.sort((a, b) => b.p - a.p);
}

/** The chance the thrower does as he's told (Bone Head, Really Stupid): failing it costs only his turn. */
export function obeys(s: MatchState, t: Player, at: Sq): number {
    if (has(t, 'Really Stupid')) {
        const minded = Object.values(s.players).some(p => p.team === t.team && p.id !== t.id && p.at && p.state === 'standing' && !has(p, 'Really Stupid') && Math.max(Math.abs(p.at.x - at.x), Math.abs(p.at.y - at.y)) === 1);
        return minded ? 5 / 6 : 1 / 2;
    }
    return has(t, 'Bone Head') ? 5 / 6 : 1;
}

const known = new Map<string, number>();
/**
 * Roughly how likely a throw next turn ends in a touchdown, on a pitch with nobody in the way: by the thrower, the thrown man
 * and the rows to go (worked out once for each). For seeing the chance coming (position.ts), not for taking it.
 */
export function throwNext(s: MatchState, t: Player, m: Player, rows: number): number {
    const H = rulesOf(s).rows, goal = endZoneRow(s, m.team), y = goal === 0 ? rows : goal - rows;
    if (y < 1 || y > H - 2) return 0;
    const key = [rows, t.pa, t.skills.join(), m.ma, m.ag, m.skills.join(), s.rerolls[m.team] > 0].join('|');
    let p = known.get(key);
    if (p === undefined) {
        const T: Player = { ...t, at: { x: 5, y }, state: 'standing' }, M: Player = { ...m, at: { x: 4, y }, state: 'standing', acted: false, moveUsed: 0, usedThisTurn: [] };
        const b: MatchState = { ...s, players: { [T.id]: T, [M.id]: M }, ball: { ...s.ball, carrier: M.id, at: { ...M.at! } } };
        p = (bestThrow(b, T, M, runsIn(b, M, true))[0]?.p ?? 0) * (has(t, 'Really Stupid') || has(t, 'Bone Head') ? 5 / 6 : 1);
        known.set(key, p);
    }
    return p;
}
