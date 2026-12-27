// npx tsx test/turnovers.ts <from> <seeds> [--frozen] — what ends the coach's turns early: the roll that failed, who was
// doing what, whether we had the ball, how many still had to act, and the odds that were taken.
import { apply, awaiting, blockDice, blockOdds, newMatch, RULES_VERSION, teamRerollReady, viewFor, type MatchState } from '@bb/rules';
import { Bot } from '../src/index.js';
import { Bot as Frozen } from './frozen/index.js';
import { team, TRIO } from './trio.js';
const P = process.argv.includes('--frozen') ? Frozen : Bot;
for (let g = Number(process.argv[2]); g < Number(process.argv[2]) + Number(process.argv[3]); g++) {
    const x = TRIO[g % 3]!, y = TRIO[Math.floor(g / 3) % 3]!;
    let s = newMatch({ seed: `turnovers-${g}`, home: team(x), away: team(y), ruleset: 'bb7', rules: RULES_VERSION }).state;
    const brains = { home: new P('home', g * 2 + 1), away: new P('away', g * 2 + 8) };
    let as = '', why = '', last = '', odds = 0, dice = 0, rr = false, turns = 0;
    while (s.status === 'play') {
        const w = awaiting(s)!, b = brains[w.coach], a = b.decide(viewFor(s, w.coach) as MatchState);
        if (a.t === 'activate') { as = a.as; why = b.explain().find(l => l.includes('→')) ?? ''; }
        if (a.t === 'block') {
            const f = s.stack.at(-1) as { playerId?: string }, att = f.playerId ? s.players[f.playerId] : undefined, d = s.players[a.target]!;
            if (att) { const n = blockDice(s, att.id, d.id); odds = blockOdds(att, d, n.n, n.chooser, s.ball.carrier).pAttDown; dice = n.chooser === att.team ? n.n : -n.n; }
            console.log(JSON.stringify({ block: true, dice, odds, as, last: s.turn[w.coach] === 6 }));
        }
        const before = s, r = apply(s, w.coach, a);
        for (const e of r.events) {
            if (e.e === 'roll') last = `${e.test}${e.ok ? '' : ' failed'} ${e.target}+${e.mod ? `(${e.mod})` : ''}`;
            if (e.e === 'blockDice') last = 'block';
            if (e.e === 'turnEnd') turns++;
            if (e.e === 'turnover') {
                const c = before.ball.carrier ? before.players[before.ball.carrier]!.team === e.coach : false;
                console.log(JSON.stringify({ team: before.players && (e.coach === 'home' ? x : y), reason: e.reason, last, as, dice: last === 'block' ? dice : 0, odds: last === 'block' ? odds : 0, ours: c, rr: teamRerollReady(before, e.coach) && !(a.t === 'reroll' && a.use),
                    left: Object.values(before.players).filter(p => p.team === e.coach && p.at && !p.acted && p.state === 'standing').length, lastTurn: before.turn[e.coach] === 6, why: why.replace(/.*: /, '').slice(0, 40) }));
            }
        }
        s = r.state;
    }
    console.log(JSON.stringify({ turns }));
}
