// What a position is worth as our turn ends: what they can do with their next turn, and what that leaves us with after it.
// Everything is counted from routes, dice and prices, in touchdowns, for whoever is on the pitch. Nothing in here knows
// about cages, screens or playing styles: a man on a corner is worth what he takes off their chance of reaching the ball,
// a man up the pitch what a pass to him could bring, a man in contact what the blocks either way would cost.

import {
    adjacent, blockDice, blockOdds, endZoneRow, has, markers, other, reachOf, rollChance, zonesFor,
    type Coach, type MatchState, type Player,
} from '@bb/rules';
import { passOdds } from './ev.js';
import { ballExposure, freshFor, theirRoutes, type Routes } from './exposure.js';
import { downCost, type Worth } from './strategy.js';
import { throwNext } from './throwmate.js';

/** What the coach knows about the match (score, clock, what players are worth), in touchdowns. */
export interface Stakes {
    me: Coach;
    /** Our turns left in this half after this one. */
    turnsAfter: number;
    /** Share of the match still to play. */
    gameShare: number;
    /** A touchdown of ours k turns from now. */
    td: (k: number) => number;
    /** A touchdown of theirs. */
    theirTd: number;
    worth: (p: Player) => Worth;
    /** The judgement in the formula: numbers nobody can work out from the rules, set by playing (see Weights). */
    weights: Weights;
}

export interface Weights {
    /** Our blocks next turn, against theirs which come first. */
    hit: number;
    /** What a marked man of average worth loses, times his chance of not getting away. */
    marked: number;
    /** The same for their men, tied up by ours. */
    tie: number;
    /** Whether the ball can still get there in time counts. */
    clock: boolean;
    /** More (or less) than its worth off for the chance that they get at our carrier; without the ball, that they walk it in. */
    fear: number;
    /** A team-mate thrown next turn counts as a way in. */
    throws: boolean;
}
export const NEUTRAL: Weights = { hit: 0.6, marked: 0, tie: 0, clock: true, fear: 0, throws: true };

const odds = (z: number) => 1 / (1 + Math.exp(-z));
/**
 * Who scores next before the half ends, from where the ball is as our turn ends: `rows` the ball has to go, `k` turns left
 * after this one. Fitted on about 10,000 turns of 1,000 Sevens games between Humans, Orcs and Elven Union (27 Dec 2026,
 * test/forecast.ts --frozen; on turns left out of the fit, a chance called 85% came off 80% of the time, 33% → 33%,
 * 19% → 15%). Fit them again when the coach plays much better than it did then.
 */
const SCORE = {
    /**
     * We still have the ball after their turn: `next` is our chance of walking it in on the one after, `ready` who is up the
     * pitch for later, `need` the turns it takes at a walk and `can` whether it can get there at all (clock). Fitted on 3,500
     * turns of all 32 teams: from needing two turns fewer than are left to needing one more, they scored 45% to 1% of the
     * time, and 3 times in 173 when it could no longer be done.
     */
    kept: (rows: number, k: number, next: number, ready: number, need: number, can: boolean) => (can ? 1 : 0.05)
        * odds(0.33 - 0.031 * rows - 1.11 * Math.min(4, need / k) + 2.81 * next + 0.06 * ready - 2.07 * Math.max(0, need - k)),
    /** The same without the clock (BB_OFF=clock, for measuring it). */
    before: (rows: number, k: number, next: number, ready: number) => odds(0.7 - 0.084 * rows - 0.162 * (rows / k) + 2.51 * next + 0.46 * ready),
    keptTheirs: (rows: number, k: number) => odds(-4.33 + 0.098 * rows + 0.48 * k),
    /** They knocked it loose on their turn. */
    lost: (rows: number, k: number) => odds(-2.23 - 0.193 * rows + 0.77 * k),
    lostTheirs: (rows: number, k: number) => odds(-3.29 + 0.121 * rows + 0.505 * k),
    /** The ball is theirs, or loose and theirs with chance `get`: rows they have to go, what they can gain, whether they can walk it in, our reach of him. */
    theirBall: (rows: number, gain: number, td: number, get: number, reach: number, k: number) => odds(-2.53 - 0.162 * rows + 0.12 * gain + 2.4 * td + 1.84 * get - 0.57 * reach + 0.373 * k),
    theirBallUs: (rows: number, gain: number, td: number, get: number, reach: number, k: number) => odds(-5.59 + 0.133 * rows - 0.168 * gain - 0.78 * td - 0.16 * get + 1.57 * reach + 0.757 * k),
};

export interface Value {
    v: number;
    why: string;
    /** What it expects of the next turn, for checking against what happens (test/forecast.ts). */
    expect?: { lost: number; run: number; relay: number; next: number; hits: number; ready: number; need: number; can: boolean } | { theirTd: number; run: number; relay: number; gain: number; get: number; reach: number; hits: number };
}

/**
 * What we could do now is only there after their turn if they can't come and stop it. Someone they can't get next to keeps
 * his chance; someone they can, mostly not (checked against what happened in 72 games, test/forecast.ts: with their
 * reach left out, passes to score it called 90% came off 8% of the time).
 */
const COVERED = { run: 0.6, relay: 0.85 };

/** How surely one of theirs can be next to this player at the end of their turn (1: someone already is). */
function reachable(s: MatchState, routes: Routes, p: Player): number {
    let best = 0;
    for (const [id, r] of routes) {
        const e = s.players[id]!;
        if (e.state === 'standing' && !e.distracted && adjacent(e.at!, p.at!)) return 1;
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
            const x = p.at!.x + dx, y = p.at!.y + dy;
            if (x >= 0 && y >= 0 && x < r.W && y < r.H) best = Math.max(best, r.pReroll[y * r.W + x]!);
        }
    }
    return best;
}

/**
 * The chances `team` has of walking the ball in on its next turn, one for each way of doing it: the carrier himself, and
 * each team-mate he could hand it or throw it to who could then run in.
 */
export function waysIn(s: MatchState, carrierId: string, team: Coach): { run: number; relay: { id: string; p: number }[]; gain: number } {
    const f = freshFor(s, team), c = f.players[carrierId]!, goal = endZoneRow(s, team);
    const rows = Math.abs(c.at!.y - goal);
    const z = zonesFor(f, team), mine = reachOf(f, carrierId, z);
    let run = 0, gain = 0;
    for (let y = 0; y < z.H; y++) {
        let best = 0;
        for (let x = 0; x < z.W; x++) best = Math.max(best, mine.pReroll[y * z.W + x]!);
        if (y === goal) run = best;
        gain = Math.max(gain, (rows - Math.abs(y - goal)) * best);
    }
    const relay: { id: string; p: number }[] = [];
    for (const m of Object.values(f.players)) {
        if (m.team !== team || m.id === c.id || !m.at || m.state !== 'standing' || m.distracted || has(m, 'No Ball') || has(m, 'No Hands')) continue;
        const left = Math.abs(m.at.y - goal);
        if (left > m.ma + 2) continue;                              // he couldn't get in from there anyway
        let get = c.pa !== null && c.state === 'standing' && !adjacent(m.at, c.at!) ? passOdds(f, c.id, m.at)?.complete ?? 0 : 0;
        let beside = adjacent(m.at, c.at!) ? 1 : 0;
        if (!beside) for (let x = Math.max(0, m.at.x - 1); x <= Math.min(z.W - 1, m.at.x + 1); x++) for (let y = Math.max(0, m.at.y - 1); y <= Math.min(z.H - 1, m.at.y + 1); y++) beside = Math.max(beside, mine.p[y * z.W + x]!);
        if (beside > 0) {
            const take = rollChance(m.ag, -markers(f, m.at, other(team)).length);
            get = Math.max(get, beside * (has(m, 'Catch') ? take + (1 - take) * take : take));
        }
        if (get < 0.1) continue;
        let on = left === 0 ? 1 : 0;
        if (left) { const his = reachOf(f, m.id, z); for (let x = 0; x < z.W; x++) on = Math.max(on, his.p[goal * z.W + x]!); }
        if (on * get > 0.02) relay.push({ id: m.id, p: on * get });
    }
    return { run, relay, gain };
}

/** The chance he gets out of one man's tackle zone into the open: what being marked costs him. */
export function escape(p: Player): number {
    const d = rollChance(p.ag, has(p, 'Titchy') ? 1 : 0);
    return has(p, 'Dodge') ? d + (1 - d) * d : d;
}

/**
 * Who we have up the pitch for the turns after next: each man nearer the line than the carrier, by his hands, his legs (a
 * turn away from scoring range counts half) and his escape. The user's Orc game, 27 Dec: his Goblins would have gone up as
 * runners on the first turn; the coach's stayed home, because nobody counted who couldn't score next turn.
 */
function runners(s: MatchState, c: Player, me: Coach): number {
    const goal = endZoneRow(s, me), rows = Math.abs(c.at!.y - goal);
    let none = 1;
    for (const m of Object.values(s.players)) {
        if (m.team !== me || m.id === c.id || !m.at || m.state !== 'standing' || has(m, 'No Ball') || has(m, 'No Hands')) continue;
        const left = Math.abs(m.at.y - goal);
        if (left >= rows) continue;
        const take = rollChance(m.ag, 0), hands = has(m, 'Catch') ? take + (1 - take) * take : take;
        none *= 1 - hands * escape(m) * 0.5 ** Math.max(0, Math.ceil((left - m.ma - 1) / m.ma));
    }
    return 1 - none;
}

/**
 * A throw next turn: the carrier, or someone beside him to hand it to, with a standing thrower who can walk up to that man.
 * He is thrown with his own move to come, so it covers rows nobody could walk.
 */
function thrown(s: MatchState, c: Player, me: Coach): { id: string; p: number } | null {
    const goal = endZoneRow(s, me);
    let best: { id: string; p: number } | null = null;
    for (const t of Object.values(s.players)) {
        if (t.team !== me || !t.at || t.id === c.id || t.state !== 'standing' || !has(t, 'Throw Team-Mate')) continue;
        for (const m of Object.values(s.players)) {
            if (m.team !== me || !m.at || m.id === t.id || m.state !== 'standing' || !has(m, 'Right Stuff') || has(m, 'No Ball')) continue;
            if (m.id !== c.id && !adjacent(m.at, c.at!)) continue;
            // a step or two to him is no trouble, unless the thrower is marked
            if (Math.max(Math.abs(t.at.x - m.at.x), Math.abs(t.at.y - m.at.y)) - 1 > (markers(s, t.at, other(me)).length ? 0 : Math.max(0, t.ma - 1))) continue;
            const p = throwNext(s, t, m, Math.abs(t.at.y - goal)) * (m.id === c.id ? 1 : rollChance(m.ag, 0));
            if (p > (best?.p ?? 0.03)) best = { id: m.id, p };
        }
    }
    return best;
}

/**
 * The clock: how many turns the ball needs to get in at a walk (`need`), and whether it can get there at all in the `k`
 * turns left, rushing all the way (`can`). By the carrier, or by a team-mate he can walk up to next turn and hand it to, who
 * runs on in the same turn. The user's Orc game, 27 Dec: a goal down, the ball crept along with a man who moves 4 until
 * no one could make it.
 */
export function clock(s: MatchState, c: Player, me: Coach, k: number): { need: number; can: boolean } {
    const goal = endZoneRow(s, me);
    let need = Infinity, can = false;
    for (const m of Object.values(s.players)) {
        if (m.team !== me || !m.at || m.state !== 'standing' || m.ma < 1 || has(m, 'No Ball') || has(m, 'No Hands')) continue;
        if (m.id !== c.id && Math.max(Math.abs(m.at.x - c.at!.x), Math.abs(m.at.y - c.at!.y)) - 1 > c.ma) continue;
        const left = Math.abs(m.at.y - goal);
        need = Math.min(need, left / m.ma);
        can ||= left <= k * (m.ma + 2);
    }
    return { need, can };
}

/** What the blocks between players standing toe to toe are worth to `att`'s side: each hits once, where it pays best. */
function trades(s: MatchState, att: Coach, st: Stakes, skip: string | null): number {
    let sum = 0;
    for (const a of Object.values(s.players)) {
        if (a.team !== att || a.state !== 'standing' || !a.at || a.distracted) continue;
        let best = 0;
        for (const d of Object.values(s.players)) {
            if (d.team === att || d.state !== 'standing' || !d.at || d.id === skip || !adjacent(a.at, d.at)) continue;
            const { n, chooser } = blockDice(s, a.id, d.id);
            const o = blockOdds(a, d, n, chooser, s.ball.carrier);
            // his own fall ends his side's turn as well
            const v = o.pDefDown * downCost(d, st.worth(d), st.gameShare, a) - o.pAttDown * (downCost(a, st.worth(a), st.gameShare, d) + 0.1);
            best = Math.max(best, v);
        }
        sum += best;
    }
    return sum;
}

/** Our men who start their next turn marked: each his worth times the chance that he doesn't get away (his best dodge). */
function tiedUp(s: MatchState, team: Coach, st: Stakes): number {
    const z = zonesFor(s, team);
    let sum = 0;
    for (const p of Object.values(s.players)) {
        if (p.team !== team || !p.at || p.state !== 'standing' || p.id === s.ball.carrier) continue;
        const from = p.at.y * z.W + p.at.x;
        if (!z.marks[from]) continue;
        let away = 0;
        for (let x = Math.max(0, p.at.x - 1); x <= Math.min(z.W - 1, p.at.x + 1); x++) for (let y = Math.max(0, p.at.y - 1); y <= Math.min(z.H - 1, p.at.y + 1); y++) {
            const c = y * z.W + x;
            if (!z.taken[c]) away = Math.max(away, rollChance(p.ag, (has(p, 'Titchy') ? 1 : 0) - (has(p, 'Stunty') ? 0 : z.crowding[c]!) - z.tails[from]!));
        }
        if (has(p, 'Dodge') && !z.tackle[from]) away += (1 - away) * away;
        sum += st.worth(p).rel * (1 - away);
    }
    return sum;
}

/** Someone of `team` who'd have a loose ball at `at` on their next turn, and how likely. */
function picker(s: MatchState, team: Coach): { id: string; p: number } | null {
    const f = freshFor(s, team), at = s.ball.at!, z = zonesFor(f, team);
    let best: { id: string; p: number } | null = null;
    for (const p of Object.values(f.players)) {
        if (p.team !== team || !p.at || (p.state !== 'standing' && p.state !== 'prone') || has(p, 'No Ball') || has(p, 'No Hands')) continue;
        const get = reachOf(f, p.id, z).pReroll[at.y * z.W + at.x]!;
        if (get > (best?.p ?? 0)) best = { id: p.id, p: get };
    }
    return best;
}

/** The position as our turn ends, in touchdowns (for us; theirs count against). */
export function positionValue(s: MatchState, st: Stakes): Value {
    const me = st.me, them = other(me), c = s.ball.carrier ? s.players[s.ball.carrier]! : null;
    // blocks: they go first, then we do (some of ours are gone by then)
    const hits = st.weights.hit * trades(s, me, st, null) - trades(freshFor(s, them), them, st, c?.team === me ? c.id : null) - (st.weights.marked ? st.weights.marked * tiedUp(s, me, st) : 0) + (st.weights.tie ? st.weights.tie * tiedUp(s, them, st) : 0);
    if (c?.team === me && c.at) {
        const routes = theirRoutes(s, them), x = ballExposure(s, c.id, routes).p;
        const w = waysIn(s, c.id, me), k = st.turnsAfter;
        const run = w.run && w.run * (1 - COVERED.run * reachable(s, routes, c));
        const fly = st.weights.throws ? thrown(s, c, me) : null;
        if (fly) w.relay.push(fly);
        const relay = w.relay.map(o => o.p * (1 - COVERED.relay * reachable(s, routes, s.players[o.id]!)));
        // in next turn by any of the ways open to us; or a few rows a turn behind whatever protection he has now
        const next = 1 - relay.reduce((a, p) => a * (1 - p), 1 - run);
        const ready = runners(s, c, me);
        if (k <= 0) return { v: hits, why: `the half ends; blocks ${hits.toFixed(2)}` };
        const rows = Math.abs(c.at.y - endZoneRow(s, me));
        const t = clock(s, c, me, k);
        // (out of reach on foot, but not through the air)
        if (fly) { const left = Math.abs(s.players[fly.id]!.at!.y - endZoneRow(s, me)), ma = s.players[fly.id]!.ma; t.can ||= left <= k * (ma + 2) + 7; t.need = Math.min(t.need, Math.max(1, (left - 6) / ma)); }
        const kept = st.td(k) * (st.weights.clock ? SCORE.kept(rows, k, next, ready, t.need, t.can) : SCORE.before(rows, k, next, ready)) - st.theirTd * SCORE.keptTheirs(rows, k);
        const lost = st.td(k) * SCORE.lost(rows, k) - st.theirTd * SCORE.lostTheirs(rows, k);
        const v = (1 - x) * kept + x * lost + hits - st.weights.fear * x;
        return { v, expect: { lost: x, run, relay: Math.max(0, ...relay), next, hits, ready, ...t }, why: `they get him ${pct(x)}; in next turn ${pct(next)} (run ${pct(run)}${relay.length ? `, by ${relay.map(pct).join(' / ')}` : ''}); blocks ${hits.toFixed(2)}` };
    }
    // the ball is theirs, or loose and theirs to pick up
    let b = s, holder = c, get = 1;
    if (!holder && s.ball.at) {
        const p = picker(s, them);
        if (!p) return { v: hits, why: `they can't reach the ball; blocks ${hits.toFixed(2)}` };
        holder = { ...s.players[p.id]!, at: { ...s.ball.at }, state: 'standing' };
        get = p.p;
        b = { ...s, ball: { ...s.ball, carrier: p.id }, players: { ...s.players, [p.id]: holder } };
    }
    if (!holder?.at) return { v: hits, why: 'no ball' };
    const w = waysIn(b, holder.id, them);
    const td = Math.max(w.run, ...w.relay.map(o => o.p), 0);
    // our chance of hitting him after it, as he stands now: he will move, so only part of it counts
    const hitHim = ballExposure(b, holder.id, theirRoutes(b, me)).p;
    const rows = Math.abs(holder.at.y - endZoneRow(s, them)), k = st.turnsAfter;
    const v = st.td(k) * SCORE.theirBallUs(rows, w.gain, td * get, get, hitHim, k) - st.theirTd * SCORE.theirBall(rows, w.gain, td * get, get, hitHim, k) + hits - st.weights.fear * td * get;
    return { v, expect: { theirTd: td * get, run: w.run, relay: Math.max(0, ...w.relay.map(o => o.p)), gain: w.gain, get, reach: hitHim, hits }, why: `they walk it in ${pct(td * get)}, or gain ${w.gain.toFixed(1)} rows; we reach him ${pct(hitHim)}; blocks ${hits.toFixed(2)}` };
}
const pct = (p: number) => `${Math.round(p * 100)}%`;
