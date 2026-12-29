// What they can do to our ball carrier on their next turn: the chance he's knocked down (and the ball lost), from the
// blocks of those already next to him and their one blitz, with the team-mates who can walk in to assist it. Routes are
// the planner's own (dodges through our tackle zones, rushes, standing up), on the board as it will be when their turn
// starts: their players fresh, their team re-roll in hand.

import { clash } from './clash.js';
import { adjacent, blockDice, has, maxRush, onPitch, other, playerAt, reachOf, zonesFor, type Coach, type MatchState, type Player, type Reach, type Sq } from '@bb/rules';

/** Squares of movement it costs him to stand up (Jump Up: none). */
const standCost = (p: Player) => (has(p, 'Jump Up') ? 0 : Math.min(3, p.ma));

/** Counting a push off the pitch as a hit that worked (BB_OFF=crowd to measure without). */
export const crowd = { on: true };

/**
 * Whether a push from `by` sends him off the pitch: of the three squares behind him none on the pitch is free, and one is
 * off it (as the engine pushes). Side Step takes him elsewhere when he has a free square; Stand Firm keeps him where he is.
 */
export function intoCrowd(s: MatchState, by: Sq, def: Player): boolean {
    if (!crowd.on || !def.at || has(def, 'Stand Firm')) return false;
    const t = def.at, dx = Math.sign(t.x - by.x), dy = Math.sign(t.y - by.y);
    const back: Sq[] = dx && dy ? [{ x: t.x + dx, y: t.y + dy }, { x: t.x + dx, y: t.y }, { x: t.x, y: t.y + dy }]
        : [-1, 0, 1].map(o => (dx ? { x: t.x + dx, y: t.y + o } : { x: t.x + o, y: t.y + dy }));
    const free = (q: Sq) => { const p = playerAt(s, q); return !p || p.id === def.id; };
    if (back.every(q => onPitch(s, q)) || back.some(q => onPitch(s, q) && free(q))) return false;
    return !(has(def, 'Side Step') && AROUND.some(([x, y]) => { const q = { x: t.x + x, y: t.y + y }; return onPitch(s, q) && !playerAt(s, q); }));
}

/** Breathe Fire's odds against this man. */
export const fire = (def: Player) => (def.st >= 5 ? { pDefDown: 2 / 6, pAttDown: 2 / 6 } : { pDefDown: 3 / 6, pAttDown: 1 / 6 });
/** Breathe Fire counted (BB_OFF=breath to measure without). */
export const breath = { on: true };

/** A prone man may get up and blitz from where he lies (BB_OFF=getup to measure without). */
export const getUp = { on: true };

/** The block's odds from where he stands, a push into the crowd counted as putting the other man down. */
export function hitOdds(s: MatchState, att: Player, def: Player, n: number, chooser: Coach, carrier: string | null, blitz = false) {
    let o = clash(s, att, def, n, chooser, carrier, blitz, intoCrowd);
    // Breathe Fire in place of the block: on a 1 he goes down himself; on a 4 or more (5 against ST 5) the other man does
    if (has(att, 'Breathe Fire') && breath.on) { const f = fire(def); if (f.pDefDown - f.pAttDown > o.pDefDown - o.pAttDown) o = { ...o, ...f, pBoth: 0, ev: f.pDefDown - f.pAttDown }; }
    return o;
}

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
        survive *= 1 - hitOdds(f, e, c, d.n, d.chooser, c.id).pDefDown;
    }
    // the blitz: anyone else who can reach a free square next to him with a square to spare for the hit
    const free: Sq[] = AROUND.map(([dx, dy]) => ({ x: c.at!.x + dx, y: c.at!.y + dy })).filter(q => onPitch(f, q) && !playerAt(f, q));
    let best: { id: string; p: number } | null = null;
    for (const e of theirs) {
        if (next.includes(e)) continue;
        const routes = R.get(e.id);
        if (!routes) continue;
        const stand = e.state === 'prone' ? standCost(e) : 0;
        // (on the ground beside him: he gets up and hits from there)
        const lies = getUp.on && e.state === 'prone' && adjacent(e.at!, c.at!);
        for (const q of lies ? [e.at!, ...free] : free) {
            const cell = q.y * routes.W + q.x, pGet = q === e.at ? 1 : routes.pReroll[cell]!;
            if (!pGet) continue;
            const steps = routes.len[cell]! + 1;                        // the block costs a square on a blitz
            if (steps > e.ma + maxRush(e) - stand) continue;
            const extra = steps > e.ma - stand && !routes.rush[cell] ? 5 / 6 : 1;
            if (pGet * extra <= (best?.p ?? 0)) continue;
            // the others who can walk to another free square next to him first, for assists (up to two)
            const hyp: MatchState = { ...f, players: { ...f.players, [e.id]: { ...e, at: q, state: 'standing' } } };
            const helpers = theirs
                .filter(h => h !== e && !next.includes(h) && h.state === 'standing')
                .map(h => ({ h, sq: free.filter(k => !(k.x === q.x && k.y === q.y)).find(k => (R.get(h.id)?.pReroll[k.y * routes.W + k.x] ?? 0) >= 0.8) }))
                .filter(x => x.sq).slice(0, 2);
            for (const { h, sq } of helpers) hyp.players[h.id] = { ...h, at: sq! };
            const d = blockDice(hyp, e.id, c.id);
            const p = pGet * extra * hitOdds(hyp, hyp.players[e.id]!, c, d.n, d.chooser, c.id, true).pDefDown;
            if (!best || p > best.p) best = { id: e.id, p };
        }
    }
    return { p: 1 - survive * (1 - (best?.p ?? 0)), blockers: next.length, blitz: best };
}
