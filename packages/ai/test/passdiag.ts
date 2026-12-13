// npx tsx test/passdiag.ts <games>: each pass the new coach decides on, its predicted completion against what happened.
import { apply, awaiting, newMatch, viewFor, type Coach, type MatchState } from '@bb/rules';
import { Bot } from '../src/index.js';
import { Bot as Base } from './baseline/index.js';
import { def, TEAMS } from './harness.js';
const N = Number(process.argv[2] ?? 10);
const rows: string[] = [];
let pending = null as { p: number; ev: number; alt: number; why: string } | null;
Bot.onPass = i => { pending = i; };
for (let g = 0; g < N; g++) {
    const i = g % TEAMS.length, j = (g + 1 + (g >> 2)) % TEAMS.length === i ? (i + 2) % TEAMS.length : (g + 1 + (g >> 2)) % TEAMS.length;
    let { state } = newMatch({ seed: `pd${g}`, home: def(TEAMS[i]!), away: def(TEAMS[j]!), ruleset: 'bb7' });
    const bots: Record<Coach, { decide(s: MatchState): any }> = { home: new Bot('home', g), away: new Base('away', g + 7) };
    let open: { p: number; ev: number; alt: number; why: string; team: string; res: string[] } | null = null;
    for (let n = 0; n < 60000 && state.status === 'play'; n++) {
        const w = awaiting(state)!;
        const r = apply(state, w.coach, bots[w.coach].decide(viewFor(state, w.coach) as MatchState));
        for (const e of r.events as any[]) {
            if (e.e === 'pass' && pending) { open = { ...(pending as { p: number; ev: number; alt: number; why: string }), team: TEAMS[i]!.name, res: [] }; pending = null; }
            if (open && ['pass', 'catch', 'intercept', 'turnover', 'bounce', 'fumble'].includes(e.e)) open.res.push(e.e + (e.e === 'pass' ? ':' + (e.result ?? '') : e.e === 'catch' ? ':' + (e.ok ?? '') : ''));
            if (open && (e.e === 'turnEnd')) { const held = !e.turnover && !!r.state.ball.carrier && r.state.players[r.state.ball.carrier]!.team === (TEAMS[i]!.name === open.team ? 'home' : 'away'); rows.push((held ? 'OK   ' : 'LOST ') + `${open.team.padEnd(14)} ${open.why.padEnd(8)} p=${open.p.toFixed(2)} ev=${open.ev.toFixed(2)} alt=${open.alt.toFixed(2)}  ${open.res.join(' ')}`); open = null; }
        }
        state = r.state;
    }
}
console.log(rows.join('\n'));
