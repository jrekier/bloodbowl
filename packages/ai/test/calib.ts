// npx tsx test/calib.ts [from] [games] [bb7|bb11] > samples.json — does ballExposure predict anything? At the end of each turn a side ends holding the ball, record the predicted chance
// of losing it on their turn, then whether it was gone when that side's next turn began. Prints one JSON line of samples.
import { apply, awaiting, markers, newMatch, other, viewFor, type Coach, type MatchState } from '@bb/rules';
import { Bot } from '../src/index.js';
import { ballExposure } from '../src/exposure.js';
import { CLASSIC_TEAMS, def, TEAMS } from './harness.js';
const g0 = Number(process.argv[2] ?? 0), N = Number(process.argv[3] ?? 10), rs = (process.argv[4] ?? 'bb7') as 'bb7' | 'bb11';
const teams = rs === 'bb7' ? TEAMS : CLASSIC_TEAMS;
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const samples: [number, number, number, number][] = [];     // [predicted, near (proxy), open corners (proxy), lost 0/1]
for (let g = g0; g < g0 + N; g++) {
    const i = g % teams.length, j = (g + 1 + (g >> 2)) % teams.length === i ? (i + 1) % teams.length : (g + 1 + (g >> 2)) % teams.length;
    let { state } = newMatch({ seed: `cal${g}`, home: def(teams[i]!), away: def(teams[j]!), ruleset: rs });
    const bots: Record<Coach, Bot> = { home: new Bot('home', g), away: new Bot('away', g + 7) };
    const pending: Partial<Record<Coach, { s: [number, number, number]; half: number }>> = {};
    for (let n = 0; n < 60000 && state.status === 'play'; n++) {
        const w = awaiting(state)!;
        const r = apply(state, w.coach, bots[w.coach].decide(viewFor(state, w.coach) as MatchState));
        for (const e of r.events) {
            if (e.e === 'turnEnd' && !e.turnover) {
                const s = r.state, c = s.ball.carrier ? s.players[s.ball.carrier] : null;
                if (c?.at && c.team === e.coach && c.state === 'standing') {
                    const x = ballExposure(s, c.id);
                    const them = other(c.team);
                    const near = Object.values(s.players).filter(p => p.team === them && p.at && p.state === 'standing' && dist(p.at, c.at!) <= p.ma + 3 && !markers(s, p.at, c.team).length).length;
                    const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]].filter(([dx, dy]) => !Object.values(s.players).some(p => p.at && p.team === c.team && p.state === 'standing' && p.at.x === c.at!.x + dx! && p.at.y === c.at!.y + dy!)).length;
                    pending[e.coach] = { s: [x.p, near, corners], half: s.half };
                }
            }
            if (e.e === 'turnStart' && pending[e.coach]) {
                const p = pending[e.coach]!; delete pending[e.coach];
                if (e.half !== p.half) continue;
                const c = r.state.ball.carrier ? r.state.players[r.state.ball.carrier] : null;
                samples.push([...p.s, c?.team === e.coach ? 0 : 1]);
            }
            if (e.e === 'touchdown') { delete pending.home; delete pending.away; }
        }
        state = r.state;
    }
}
console.log(JSON.stringify(samples));
