// npx tsx test/scoops.ts <from> <games> [team] — what becomes of the ball once the coach shakes it loose from their carrier:
// whether he has it as his turn ends, and whether he scores with it that turn (BB_OFF=scooprun to compare).
import { apply, awaiting, newMatch, other, RULES_VERSION, viewFor, type Coach, type MatchState } from '@bb/rules';
import { Bot } from '../src/index.js';
import { Bot as Frozen } from './frozen/index.js';
import { team, TRIO } from './trio.js';
const from = Number(process.argv[2]), games = Number(process.argv[3]), only = process.argv[4];
const why: Record<string, number> = {}, count = (k: string) => (why[k] = (why[k] ?? 0) + 1);
const n = { turns: 0, hits: 0, loose: 0, had: 0, scored: 0, next: 0, gone: 0 };
for (let g = from; g < from + games; g++) {
    const x = only ?? TRIO[g % 3]!, y = TRIO[Math.floor(g / 3) % 3]!, me: Coach = g % 2 ? 'home' : 'away', t = { [me]: team(x), [other(me)]: team(y) } as Record<Coach, ReturnType<typeof team>>;
    let s = newMatch({ seed: `scoops-${g}`, home: t.home, away: t.away, ruleset: 'bb7', rules: RULES_VERSION }).state;
    const b = { [me]: new Bot(me, g * 2 + 1), [other(me)]: new Frozen(other(me), g * 2 + 8) } as Record<Coach, Bot>;
    let theirs = false, loose = false, wait = 0, hit = false, men = 0, tried = '', down = false;
    while (s.status === 'play') {
        const w = awaiting(s)!, r = apply(s, w.coach, b[w.coach].decide(viewFor(s, w.coach) as MatchState));
        const holds = (z: MatchState) => (z.ball.carrier ? z.players[z.ball.carrier]!.team : null);
        for (const e of r.events) {
            if (e.e === 'turnStart' && e.coach === me) { theirs = holds(r.state) === other(me); loose = false; hit = false; if (theirs) n.turns++; }
            if (e.e === 'blockDice' && theirs && !hit && e.def === s.ball.carrier) { hit = true; n.hits++; }
            if (loose && e.e === 'roll' && !e.ok && s.active === me) tried = e.test;
            if (loose && e.e === 'turnover') down = true;
            if (e.e === 'touchdown') { if (e.coach === me && loose) n.scored++; if (e.coach === me && wait) n.next++; loose = false; theirs = false; wait = 0; }
            if (e.e === 'turnEnd' && e.coach === me) { wait = 0; if (loose) { if (holds(s) === me) { n.had++; wait = 1; } else { n.gone++; count(tried ? `failed ${tried}` : down ? 'turnover with the hit' : men === 0 ? 'nobody left to go' : 'men left, no try'); } } loose = false; theirs = false; }
        }
        if (s.active === me && theirs && !loose && holds(s) === other(me) && holds(r.state) !== other(me)) { n.loose++; loose = true; tried = ''; down = r.events.some(e => e.e === 'turnover'); men = Object.values(r.state.players).filter(p => p.team === me && p.state === 'standing' && !p.acted).length; }
        s = r.state;
    }
}
const pc = (a: number, b: number) => `${a} (${Math.round((100 * a) / Math.max(1, b))}%)`;
console.log(`${n.turns} turns with the ball theirs; hit at ${pc(n.hits, n.turns)}, shaken loose ${pc(n.loose, n.turns)}; of those: scored at once ${pc(n.scored, n.loose)}, had it ${pc(n.had, n.loose)} (and scored next turn ${pc(n.next, n.had)}), left it ${pc(n.gone, n.loose)}`, JSON.stringify(why));
