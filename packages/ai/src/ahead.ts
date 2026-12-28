// Looking ahead: with the ball ours, a few ways of playing the turn are each played on with fresh dice, through their
// reply and our next turn, and the one that leaves us best off on average is what the coach does. What a position is worth
// (position.ts) sees one turn of theirs; this sees the ball walled in the turn after, which is how the elves lost it (the
// user's game, 28 Dec 2026: straight up to the Humans' line on turn 1, "they get him 13%", smothered two turns later).
//
// Off for now (BB_ON=ahead). With 14 trials of the best ways it changes a quarter of the turns, each worth 0.12 touchdowns
// as judged after our next turn (standard error 0.03) and 0.08 (0.05) by the half's end (test/ahead-true.ts, 72 positions).
// But that takes about 8 s a turn; stopped at 4.5 s it had 4 trials of each, chose by luck, and full games came out level or
// a shade worse (-0.06 wins less losses, standard error 0.06, 198 pairs, Elven Union). It needs faster trials, or several
// at once. General ways of playing (careful, bold, hitting more, keeping clear) were worth nothing: they came down to the
// same moves; where the ball goes is what matters.

import { apply, awaiting, type Coach, type MatchState } from '@bb/rules';
import type { Bot, Mode } from './bot.js';

export interface Trial { mode: Mode; got: number[]; mean: number }

/** How hard to look: so many ways, each tried `first` times, then the best `keep` of them `more` times again. */
export interface Effort { ways: number; first: number; keep: number; more: number; ms: number }
export const EFFORT: Effort = { ways: 6, first: 4, keep: 2, more: 10, ms: 4500 };
/**
 * What a way has to be better by to be played instead of the usual turn: so much, in touchdowns, and so many standard errors
 * of the difference (the best of several is partly the luckiest: what looked like 0.30 turned out to be 0.06).
 */
export const SURE = { margin: 0.05, errors: 1.5 };

/** The turn played on from here once: ours in this way, theirs, ours again; what it leaves, in touchdowns. */
export function playOn(s0: MatchState, me: Coach, mode: Mode, seed: number, make: (side: Coach, seed: number) => Bot): number {
    const spin = (n: number) => Math.imul(seed + 1, n) >>> 0;
    let s: MatchState = { ...s0, rng: [spin(2654435761), spin(3266489917), spin(668265263), 1] };
    const b = { home: make('home', seed * 2 + 1), away: make('away', seed * 2 + 8) }, mine = b[me];
    const st = mine.stakesAt(s0), turn = s0.turn[me];
    mine.mode = { ...mode, trial: true };          // this turn as he'd play it, the ones after it quicker
    b[me === 'home' ? 'away' : 'home'].mode = { quick: true };
    for (let i = 0, ours = 0; i < 3000; i++) {
        const w = awaiting(s);
        if (!w) return 0;
        const a = b[w.coach].decide(s);
        if (ours === 1 && w.coach === me && a.t === 'endTurn') return mine.judge(s).v;
        const r = apply(s, w.coach, a);
        for (const e of r.events) {
            if (e.e === 'touchdown') return e.coach === me ? st.td(Math.max(0, r.state.turn[me] - turn)) : -st.theirTd;
            if (e.e === 'turnEnd' && e.coach === me) { mine.mode = { quick: true }; if (ours++ === 1) return mine.judge(s).v; }
        }
        if (r.state.half !== s0.half || r.state.status !== 'play') return 0;
        s = r.state;
    }
    return 0;
}

/** The best way to play this turn, or null for the usual one. Every way meets the same dice, so luck counts for less. */
export function lookAhead(s: MatchState, me: Coach, ways: Mode[], seed: number, make: (side: Coach, seed: number) => Bot, effort: Effort = EFFORT): { best: Mode | null; trials: Trial[] } {
    const now = () => performance.now(), t0 = now();
    const trials: Trial[] = [{}, ...ways.slice(0, effort.ways)].map(mode => ({ mode, got: [], mean: 0 }));
    let n = 0;
    const round = (of: Trial[], times: number) => {
        for (let i = 0; i < times && now() - t0 < effort.ms; i++, n++) for (const t of of) {
            t.got.push(playOn(s, me, t.mode, seed + n * 7919, make));
            t.mean = t.got.reduce((a, b) => a + b, 0) / t.got.length;
        }
    };
    round(trials, effort.first);
    const [usual, ...rest] = trials, top = [...rest].sort((a, b) => b.mean - a.mean).slice(0, effort.keep);
    round([usual!, ...top], effort.more);
    const best = [...top].sort((a, b) => b.mean - a.mean)[0];
    // (stopped by the clock before it could tell: play as usual)
    if (!best || best.got.length < effort.first + effort.more / 2) return { best: null, trials };
    const d = best.got.map((v, i) => v - usual!.got[i]!), mean = d.reduce((a, v) => a + v, 0) / d.length;
    const error = Math.sqrt(d.reduce((a, v) => a + (v - mean) ** 2, 0) / Math.max(1, d.length - 1) / d.length);
    return { best: mean > SURE.margin + SURE.errors * error ? best.mode : null, trials };
}
