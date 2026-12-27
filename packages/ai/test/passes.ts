// BB_ON=feel npx tsx test/passes.ts <from> <seeds> — every pass the coach throws: the odds it saw against what became of it.
import { apply, awaiting, newMatch, RULES_VERSION, viewFor, type MatchState } from '@bb/rules';
import { passOdds } from '../src/ev.js';
import { Bot } from '../src/index.js';
import { team, TRIO } from './trio.js';
for (let g = Number(process.argv[2]); g < Number(process.argv[2]) + Number(process.argv[3]); g++) {
    const x = TRIO[g % 3]!, y = TRIO[Math.floor(g / 3) % 3]!;
    let s = newMatch({ seed: `passes-${g}`, home: team(x), away: team(y), ruleset: 'bb7', rules: RULES_VERSION }).state;
    const brains = { home: new Bot('home', g * 2 + 1), away: new Bot('away', g * 2 + 8) };
    let open: Record<string, unknown> | null = null;
    while (s.status === 'play') {
        const w = awaiting(s)!, a = brains[w.coach].decide(viewFor(s, w.coach) as MatchState);
        if (a.t === 'throw' && s.ball.carrier) {
            const o = passOdds(s, s.ball.carrier, a.to), p = s.players[s.ball.carrier]!;
            if (o) open = { team: w.coach === 'home' ? x : y, by: p.position, dist: o.dist, complete: o.complete, int: o.intercepted, last: s.turn[w.coach] === 6, out: 'loose' };
        }
        const r = apply(s, w.coach, a);
        for (const e of r.events) if (open) {
            if (e.e === 'intercept' && e.ok) open.out = 'intercepted';
            if (e.e === 'catch' && open.out === 'loose') open.out = s.players[e.player]!.team === s.active ? 'caught' : 'theirs';
            if (e.e === 'turnEnd' || e.e === 'activate' || e.e === 'touchdown') { console.log(JSON.stringify(open)); open = null; }
        }
        s = r.state;
    }
}
