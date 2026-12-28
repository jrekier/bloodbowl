// npx tsx test/ahead-true.ts <from> <games> <samples> <out> [race]: what looking ahead chooses, against the usual turn, played to the half's end.
import { appendFileSync } from 'node:fs';
import { apply, awaiting, newMatch, other, RULES_VERSION, viewFor, type MatchState, type Coach } from '@bb/rules';
import { Bot } from '../src/index.js';
import { Bot as Frozen } from './frozen/index.js';
const FULL = process.env.FULL === '1', FOE = process.env.FOE === 'frozen';
import { EFFORT, lookAhead } from '../src/ahead.js';
import type { Mode } from '../src/bot.js';
import { team, TRIO } from './trio.js';
const [from, games, N, out, race = 'elvenunion'] = [Number(process.argv[2]), Number(process.argv[3]), Number(process.argv[4]), process.argv[5]!, process.argv[6]];
const make = (c: Coach, n: number) => new Bot(c, n);
/** Values at the end of our turns 1.. as the coach judges them, and the touchdowns there were till the half ended. */
function long(s0: MatchState, me: Coach, mode: Mode, seed: number, quick: boolean) {
    const spin = (n: number) => Math.imul(seed + 1, n) >>> 0;
    let s: MatchState = { ...s0, rng: [spin(2654435761), spin(3266489917), spin(668265263), 1] };
    const b = { home: make('home', seed * 2 + 1), away: make('away', seed * 2 + 8) }, judge = make(me, 1), st = judge.stakesAt(s0);
    if (FOE) (b as any)[other(me)] = new Frozen(other(me), seed * 2 + 8); else b[other(me)].mode = { quick };
    b[me].mode = { ...mode, quick };
    const vals: number[] = []; let net = 0, goals = 0;
    for (let i = 0; i < 9000; i++) {
        const w = awaiting(s); if (!w) break;
        const a = b[w.coach].decide(s), r = apply(s, w.coach, a);
        for (const e of r.events) {
            if (e.e === 'touchdown') { net += e.coach === me ? 1 : -1; if (!goals++) while (vals.length < 6) vals.push(e.coach === me ? st.td(Math.max(0, r.state.turn[me] - s0.turn[me])) : -st.theirTd); }
            if (e.e === 'turnEnd' && e.coach === me) { b[me].mode = { quick }; if (!goals) vals.push(judge.judge(s).v); }
        }
        if (r.state.half !== s0.half || r.state.status !== 'play') break;
        s = r.state;
    }
    while (vals.length < 6) vals.push(0);
    return { v1: vals[0]!, v2: vals[1]!, v3: vals[2]!, net };
}
for (let g = from; g < from + games; g++) {
    const opp = TRIO[g % 3]!, me: Coach = g % 2 ? 'home' : 'away', t = { [me]: team(race), [other(me)]: team(opp) } as any;
    let s = newMatch({ seed: `true-${race}-${g}`, home: t.home, away: t.away, ruleset: 'bb7', rules: RULES_VERSION }).state;
    const b = { home: new Bot('home', g * 2 + 1), away: new Bot('away', g * 2 + 8) }; let turn = '', n = 0; const at = 1 + (g * 7) % 7;
    while (s.status === 'play' && n < at) {
        const w = awaiting(s)!, key = `${s.half}:${s.turn[me]}`, top = s.stack[s.stack.length - 1] as any;
        const a = b[w.coach].decide(viewFor(s, w.coach) as MatchState), c = s.ball.carrier;
        if (w.coach === me && s.active === me && key !== turn && top.kind !== 'setup' && a.t === 'activate' && s.turn[me] < 6) {
            turn = key;
            if (c && s.players[c]!.team === me && ++n === at) {
                const { best, trials } = lookAhead(s, me, new Bot(me, 1).ways(s), g * 131 + 5, make, { ...EFFORT, ms: 1e9 });
                const line: any = { trials: trials.map(t => t.got.map(v => +v.toFixed(3))), g, key, opp, k: 6 - s.turn[me], best, seen: best ? trials.find(t => t.mode === best)!.mean - trials[0]!.mean : 0 };
                if (best) { const m = (mode: Mode) => { const l = Array.from({ length: N }, (_, i) => long(s, me, mode, 9e6 + g * 977 + i * 31, !FULL)); const av = (k: 'v1' | 'v2' | 'v3' | 'net') => +(l.reduce((a, x) => a + x[k], 0) / N).toFixed(3); return { v1: av('v1'), v2: av('v2'), v3: av('v3'), net: av('net') }; };
                    line.usual = m({}); line.chosen = m(best); }
                appendFileSync(out, JSON.stringify(line) + '\n');
            }
        }
        s = apply(s, w.coach, a).state;
    }
}
