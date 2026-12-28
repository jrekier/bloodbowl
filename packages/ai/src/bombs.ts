// Throw Bomb, by the numbers: who is likely to be knocked down by a bomb aimed at each square, and what that is worth. It
// goes off where it lands (rules/procedures.ts, Bombs): whoever stands there goes down, everyone next to it on a 4+, ours as
// well as theirs. A man it lands on may catch it instead, and then he throws it on. Checked against the engine by playing
// bombs out (test/bombs.test.ts).

import { interceptChance, interceptors, markers, onPitch, other, passDistance, passPreview, playerAt, rollChance, type MatchState, type Player, type Sq } from '@bb/rules';

const ROUND = [[0, 0], [-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]] as const;
const DIRS = ROUND.slice(1);

export interface Blast { /** each standing man's chance of being knocked down */ hit: Map<string, number>; /** they catch it and throw it back */ caught: number; /** it goes off in the thrower's hands */ fumble: number }

/** How a throw at `to` turns out. A fumble is thrown again if there is a re-roll to spare. */
export function blast(s: MatchState, t: Player, to: Sq): Blast {
    const pre = passPreview(s, t.id, to), again = s.rerolls[t.team] > 0 && !s.rerollUsed[t.team] ? pre.pFumble : 0;
    const fumble = pre.pFumble * (again ? pre.pFumble : 1), good = pre.pAccurate * (1 + again), wide = 1 - fumble - good;
    const hit = new Map<string, number>(), off = new Map<string, number>();
    let caught = 0;
    const lands = (q: Sq, p: number, mod: number) => {
        const key = `${q.x},${q.y}`;
        // drifting, it may pass someone who plucks it out of the air
        if (mod < 0) { let snatch = 0; for (const id of interceptors(s, t.id, q)) snatch = Math.max(snatch, interceptChance(s, id, false).p); caught += p * snatch; p *= 1 - snatch; }
        const on = playerAt(s, q), grab = on && on.state === 'standing' && !on.distracted ? rollChance(on.ag, mod - markers(s, q, other(on.team)).length) : 0;
        if (on && on.team !== t.team) caught += p * grab;
        off.set(key, (off.get(key) ?? 0) + p * (1 - grab));
    };
    lands(to, good, 0);
    // three squares any way; off the pitch it harms no one
    let now = new Map([[`${to.x},${to.y}`, { q: to, p: wide }]]);
    for (let i = 0; i < 3; i++) {
        const next: typeof now = new Map();
        for (const { q, p } of now.values()) for (const [x, y] of DIRS) {
            const n = { x: q.x + x, y: q.y + y }, k = `${n.x},${n.y}`;
            if (onPitch(s, n)) { const had = next.get(k); if (had) had.p += p / 8; else next.set(k, { q: n, p: p / 8 }); }
        }
        now = next;
    }
    for (const { q, p } of now.values()) lands(q, p, -1);
    off.set(`${t.at!.x},${t.at!.y}`, (off.get(`${t.at!.x},${t.at!.y}`) ?? 0) + fumble);
    for (const p of Object.values(s.players)) {
        if (!p.at || p.state !== 'standing') continue;
        let h = 0;
        for (const [x, y] of ROUND) h += (off.get(`${p.at.x + x},${p.at.y + y}`) ?? 0) * (x || y ? 0.5 : 1);
        if (h > 0) hit.set(p.id, h);
    }
    return { hit, caught, fumble };
}

/**
 * The best square to aim at. `worth`: what each man going down is worth to us (ours count against); `back`: what it costs when
 * they catch it. Not over anyone who might pluck it out of the air.
 */
export function bestBomb(s: MatchState, t: Player, worth: (p: Player) => number, back: number): { to: Sq; v: number; b: Blast } | null {
    let best: { to: Sq; v: number; b: Blast } | null = null;
    const foes = Object.values(s.players).filter(p => p.team !== t.team && p.at && p.state === 'standing');
    const tried = new Set<string>();
    for (const e of foes) for (const [x, y] of ROUND) {
        const to = { x: e.at!.x + x, y: e.at!.y + y }, k = `${to.x},${to.y}`, d = passDistance(t.at!, to);
        if (tried.has(k) || !onPitch(s, to) || d < 1 || d > 6) continue;        // (further than a Short Pass it goes anywhere)
        tried.add(k);
        if (interceptors(s, t.id, to).length) continue;
        const b = blast(s, t, to);
        // never from the middle of a scrum, nor where our own are likelier than not to catch some of it
        const own = [...b.hit].reduce((n, [id, h]) => n + (id !== t.id && s.players[id]!.team === t.team ? h : 0), 0);
        if (b.fumble > 0.2 || own > 0.2) continue;
        let v = -b.caught * back;
        for (const [id, h] of b.hit) v += h * worth(s.players[id]!);
        if (!best || v > best.v) best = { to, v, b };
    }
    return best;
}
