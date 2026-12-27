// npx tsx test/forecast.ts <from> <seeds> [--frozen] — does the coach see the next turn right? As each turn ends it is asked what it
// expects (position.ts), and the answer is set against what then happens: is the ball gone, do they score, do we score on
// our next turn. One JSON line per turn; --sum <files> prints expected against actual, in bands.
import { readFileSync } from 'node:fs';
import { apply, awaiting, endZoneRow, newMatch, other, RULES_VERSION, viewFor, type Coach, type MatchState } from '@bb/rules';
import { Bot } from '../src/index.js';
import { Bot as Frozen } from './frozen/index.js';
import { EVERYONE, team, TRIO } from './trio.js';

if (process.argv[2] === '--sum') {
    const rows = process.argv.slice(3).flatMap(f => readFileSync(f, 'utf8').trim().split('\n').map(l => JSON.parse(l)));
    const table = (name: string, l: { p: number; hit: boolean }[]) => {
        console.log(`\n${name} (${l.length} turns): expected → happened`);
        for (const [a, b] of [[0, 0.05], [0.05, 0.2], [0.2, 0.4], [0.4, 0.6], [0.6, 0.8], [0.8, 1.01]] as const) {
            const z = l.filter(x => x.p >= a && x.p < b);
            if (z.length) console.log(`  ${String(Math.round((100 * z.reduce((n, x) => n + x.p, 0)) / z.length)).padStart(3)}% → ${String(Math.round((100 * z.filter(x => x.hit).length) / z.length)).padStart(3)}%   (${z.length})`);
        }
    };
    const ours = rows.filter(r => r.e?.next !== undefined), kept = ours.filter(r => !r.lost);
    table('ball lost on their turn', ours.map(r => ({ p: r.e.lost, hit: r.lost })));
    table('we score next turn, ball kept, own run only', kept.filter(r => r.e.relay < 0.05).map(r => ({ p: r.e.run, hit: r.scored })));
    table('we score next turn, ball kept, by a team-mate only', kept.filter(r => r.e.run < 0.05).map(r => ({ p: r.e.relay, hit: r.scored })));
    table('we score next turn, ball kept, any way', kept.map(r => ({ p: r.e.next, hit: r.scored })));
    const theirs = rows.filter(r => r.e?.theirTd !== undefined);
    table('they score next turn, own run only', theirs.filter(r => r.e.relay < 0.05).map(r => ({ p: r.e.theirTd, hit: r.conceded })));
    table('they score next turn, by a team-mate only', theirs.filter(r => r.e.run < 0.05).map(r => ({ p: r.e.theirTd, hit: r.conceded })));
    // the value itself against the next score of the half
    const v = rows.filter(r => r.v !== undefined).sort((a, b) => a.v - b.v), n = Math.ceil(v.length / 8);
    console.log('\nvalue in touchdowns → next score of the half (+1 ours, −1 theirs)');
    for (let i = 0; i < v.length; i += n) { const z = v.slice(i, i + n), m = (f: (r: any) => number) => (z.reduce((a, r) => a + f(r), 0) / z.length).toFixed(2); console.log(`  ${m(r => r.v).padStart(5)} → ${m(r => r.out).padStart(5)}`); }
    const mean = (f: (r: any) => number) => v.reduce((a, r) => a + f(r), 0) / v.length, a = mean(r => r.v), b = mean(r => r.out);
    console.log(`  correlation ${(mean(r => (r.v - a) * (r.out - b)) / Math.sqrt(mean(r => (r.v - a) ** 2) * mean(r => (r.out - b) ** 2))).toFixed(3)}`);
} else for (let g = Number(process.argv[2]); g < Number(process.argv[2]) + Number(process.argv[3]); g++) {
    const pool = process.argv.includes('--all') ? EVERYONE : TRIO, x = pool[g % pool.length]!, y = pool[Math.floor(g / pool.length + g * 7) % pool.length]!;
    let s = newMatch({ seed: `forecast-${g}`, home: team(x), away: team(y), ruleset: 'bb7', rules: RULES_VERSION }).state;
    const ask = { home: new Bot('home'), away: new Bot('away') };
    // (--frozen: the old coach plays, ten times as fast; the forecasts are still the new one's)
    const P = process.argv.includes('--frozen') ? Frozen : Bot, brains = { home: new P('home', g * 2 + 1), away: new P('away', g * 2 + 8) };
    type T = { me: Coach; team: string; half: number; v: number; e: unknown; lost: boolean; scored: boolean; conceded: boolean; out: number; age: number; had: boolean; rows: number; k: number; ma: number };
    let open: T[] = [];
    const close = () => { for (const t of open) console.log(JSON.stringify(t)); open = []; };
    while (s.status === 'play') {
        const w = awaiting(s)!;
        const r = apply(s, w.coach, brains[w.coach].decide(viewFor(s, w.coach) as MatchState));
        for (const e of r.events) {
            if (e.e === 'turnEnd') {
                const holder = r.state.ball.carrier ? r.state.players[r.state.ball.carrier]!.team : null;
                for (const t of open) if (t.age === 0 && e.coach === other(t.me)) { t.lost = t.had && holder !== t.me; }
                for (const t of open) if (t.half === s.half) t.age++;
                if (r.events.some(z => z.e === 'touchdown') || !(s.ball.carrier || s.ball.at)) continue;
                const j = ask[e.coach].judge(s), had = !!s.ball.carrier && s.players[s.ball.carrier]!.team === e.coach;
                open.push({ me: e.coach, team: e.coach === 'home' ? x : y, half: s.half, v: j.v, e: j.expect, lost: false, scored: false, conceded: false, out: 0, age: 0, had,
                    rows: Math.abs((s.ball.carrier ? s.players[s.ball.carrier]!.at! : s.ball.at!).y - endZoneRow(s, e.coach)), k: 6 - s.turn[e.coach], ma: s.ball.carrier ? s.players[s.ball.carrier]!.ma : 0 });
            } else if (e.e === 'touchdown') {
                for (const t of open) { t.out = t.me === e.coach ? 1 : -1; if (t.age <= 1 && t.me === e.coach) t.scored = true; if (t.age === 0 && t.me !== e.coach) { t.conceded = true; t.lost = t.had; } }
                close();
            } else if (e.e === 'halfTime' || e.e === 'gameOver') close();
        }
        s = r.state;
    }
    close();
}
