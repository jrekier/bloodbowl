// npx tsx test/ab.ts <from> <count> [bb7|bb11] [base] — the new coach (src) against the frozen one (test/baseline) on paired seeds:
// every seed is played twice, the new coach home in one game and away in the other. With "base" as the 4th argument
// the frozen coach plays itself on the same seeds instead (the noise floor). Prints one JSON line.
import { type Coach, type MatchState, type Action } from '@bb/rules';
import { Bot } from '../src/index.js';
import { Bot as Base } from './baseline/index.js';
import { CLASSIC_TEAMS, def, playGame, TEAMS } from './harness.js';
const from = Number(process.argv[2] ?? 0), N = Number(process.argv[3] ?? 4), rs = (process.argv[4] ?? 'bb7') as 'bb7' | 'bb11';
const selfOnly = process.argv[5] === 'base';
const teams = rs === 'bb7' ? TEAMS : CLASSIC_TEAMS;
const pairs: [number, number][] = [];
for (let i = 0; i < teams.length; i++) for (let j = 0; j < teams.length; j++) if (i !== j) pairs.push([i, j]);
const out = { w: 0, d: 0, l: 0, tdFor: 0, tdAg: 0, passes: 0, completions: 0, handoffs: 0, cas: 0, casAg: 0, lostBall: 0, turnsWithBall: 0, games: 0, ms: 0 };
type Brain = { decide(s: MatchState): Action };
for (let g = from; g < from + N; g++) {
    const [i, j] = pairs[g % pairs.length]!;
    for (const newHome of [true, false]) {
        const mk = (side: Coach, isNew: boolean, seed: number): Brain => (isNew && !selfOnly ? new Bot(side, seed) : new Base(side, seed));
        const brains = { home: mk('home', newHome, g * 2 + 1), away: mk('away', !newHome, g * 2 + 8) };
        const r = playGame(`ab${g}`, def(teams[i]!), def(teams[j]!), brains, 60000, rs);
        const me: Coach = newHome ? 'home' : 'away', them: Coach = newHome ? 'away' : 'home';
        const a = r.score[me], b = r.score[them];
        if (a > b) out.w++; else if (a < b) out.l++; else out.d++;
        out.tdFor += a; out.tdAg += b; out.games++; out.ms += r.ms;
        out.passes += r.stats[me].passes; out.completions += r.stats[me].completions; out.handoffs += r.stats[me].handoffs;
        out.cas += r.stats[me].cas; out.casAg += r.stats[them].cas; out.lostBall += r.stats[me].lostBall; out.turnsWithBall += r.stats[me].turnsWithBall;
    }
}
console.log(JSON.stringify(out));
