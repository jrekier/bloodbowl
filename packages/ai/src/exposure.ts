// What they can do to our ball carrier on their next turn: the chance he's knocked down (and the ball lost), from the
// blocks of those already next to him and their one blitz, with the team-mates who can walk in to assist it. Routes are
// the planner's own (dodges through our tackle zones, rushes, standing up), on the board as it will be when their turn
// starts: their players fresh, their team re-roll in hand.

import { adjacent, blockDice, blockOdds, has, maxRush, onPitch, other, playerAt, reachOf, zonesFor, type Coach, type MatchState, type Player, type Reach, type Sq } from '@bb/rules';

/** Squares of movement it costs him to stand up (Jump Up: none). */
const standCost = (p: Player) => (has(p, 'Jump Up') ? 0 : Math.min(3, p.ma));

const AROUND = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]] as const;

/** The board as it will be when `them` start their turn. */
export function freshFor(s: MatchState, them: Coach): MatchState {
    const players: MatchState['players'] = {};
    for (const p of Object.values(s.players)) players[p.id] = p.team === them ? { ...p, acted: false, moveUsed: 0, usedThisTurn: [] } : p;
    return { ...s, active: them, rerollUsed: { ...s.rerollUsed, [them]: false }, players };
}

export interface Exposure {
    /** Chance he's knocked down on their turn. */
    p: number;
    /** Their players already next to him (each blocks without a blitz). */
    blockers: number;
    /** Their best blitz: who, and its chance of knocking him down. */
    blitz: { id: string; p: number } | null;
}

/** Their players' routes on a board, worked out once and reused for boards that differ only a little. */
export type Routes = Map<string, Reach>;

export function theirRoutes(s: MatchState, them: Coach): Routes {
    const f = freshFor(s, them);
    const out: Routes = new Map(), z = zonesFor(f, them);
    for (const e of Object.values(f.players)) if (e.team === them && e.at && (e.state === 'standing' || e.state === 'prone')) out.set(e.id, reachOf(f, e.id, z));
    return out;
}

export function ballExposure(s: MatchState, carrierId: string, routes?: Routes): Exposure {
    const c = s.players[carrierId];
    if (!c?.at) return { p: 0, blockers: 0, blitz: null };
    const them = other(c.team);
    const f = freshFor(s, them);
    const R = routes ?? theirRoutes(s, them);
    const theirs = Object.values(f.players).filter(e => e.team === them && e.at && (e.state === 'standing' || e.state === 'prone'));
    // those already next to him: a block each
    const next = theirs.filter(e => e.state === 'standing' && !e.distracted && adjacent(e.at!, c.at!));
    let survive = 1;
    for (const e of next) {
        const d = blockDice(f, e.id, c.id);
        survive *= 1 - blockOdds(e, c, d.n, d.chooser, c.id).pDefDown;
    }
    // the blitz: anyone else who can reach a free square next to him with a square to spare for the hit
    const free: Sq[] = AROUND.map(([dx, dy]) => ({ x: c.at!.x + dx, y: c.at!.y + dy })).filter(q => onPitch(f, q) && !playerAt(f, q));
    let best: { id: string; p: number } | null = null;
    for (const e of theirs) {
        if (next.includes(e)) continue;
        const routes = R.get(e.id);
        if (!routes) continue;
        const stand = e.state === 'prone' ? standCost(e) : 0;
        for (const q of free) {
            const cell = q.y * routes.W + q.x, pGet = routes.pReroll[cell]!;
            if (!pGet) continue;
            const steps = routes.len[cell]! + 1;                        // the block costs a square on a blitz
            if (steps > e.ma + maxRush(e) - stand) continue;
            const extra = steps > e.ma - stand && !routes.rush[cell] ? 5 / 6 : 1;
            if (pGet * extra <= (best?.p ?? 0)) continue;
            // the others who can walk to another free square next to him first, for assists (up to two)
            const hyp: MatchState = { ...f, players: { ...f.players, [e.id]: { ...e, at: q } } };
            const helpers = theirs
                .filter(h => h !== e && !next.includes(h) && h.state === 'standing')
                .map(h => ({ h, sq: free.filter(k => !(k.x === q.x && k.y === q.y)).find(k => (R.get(h.id)?.pReroll[k.y * routes.W + k.x] ?? 0) >= 0.8) }))
                .filter(x => x.sq).slice(0, 2);
            for (const { h, sq } of helpers) hyp.players[h.id] = { ...h, at: sq! };
            const d = blockDice(hyp, e.id, c.id);
            const p = pGet * extra * blockOdds(hyp.players[e.id]!, c, d.n, d.chooser, c.id).pDefDown;
            if (!best || p > best.p) best = { id: e.id, p };
        }
    }
    return { p: 1 - survive * (1 - (best?.p ?? 0)), blockers: next.length, blitz: best };
}
