// npx tsx test/skills.ts <from> <games> — which special actions the coach was offered and which it took, by team, and how often
// each skill showed itself in play. One JSON line a game; test/skills.ts --sum <files> adds them up.
import { readFileSync } from 'node:fs';
import { apply, awaiting, legalActions, newMatch, other, RULES_VERSION, viewFor, type Coach, type MatchState } from '@bb/rules';
import { Bot } from '../src/index.js';
import { Bot as Frozen } from './frozen/index.js';
import { EVERYONE, team, TRIO } from './trio.js';
type Count = Record<string, number>;
const add = (c: Count, k: string, n = 1) => { c[k] = (c[k] ?? 0) + n; };
if (process.argv[2] === '--sum') {
    const all = process.argv.slice(3).flatMap(f => readFileSync(f, 'utf8').trim().split('\n').map(l => JSON.parse(l) as { offered: Count; taken: Count; shown: Count }));
    const sum = (k: 'offered' | 'taken' | 'shown') => { const t: Count = {}; for (const r of all) for (const [x, n] of Object.entries(r[k])) add(t, x, n); return t; };
    const o = sum('offered'), t = sum('taken'), s = sum('shown');
    console.log(`${all.length} games\n\naction: turns or prompts it was offered in → taken`);
    for (const k of Object.keys(o).sort()) console.log(`  ${k.padEnd(28)} ${String(o[k]).padStart(6)} → ${t[k] ?? 0}`);
    console.log('\nskill events (ours)'); console.log('  ' + Object.entries(s).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', '));
} else for (let g = Number(process.argv[2]); g < Number(process.argv[2]) + Number(process.argv[3]); g++) {
    const x = EVERYONE[g % EVERYONE.length]!, me: Coach = g % 2 ? 'home' : 'away', t = { [me]: team(x), [other(me)]: team(TRIO[Math.floor(g / EVERYONE.length) % 3]!) } as Record<Coach, ReturnType<typeof team>>;
    let s = newMatch({ seed: `skills-${g}`, home: t.home, away: t.away, ruleset: 'bb7', rules: RULES_VERSION }).state;
    const b = { [me]: new Bot(me, g * 2 + 1), [other(me)]: new Frozen(other(me), g * 2 + 8) } as Record<Coach, Bot>;
    const offered: Count = {}, taken: Count = {}, shown: Count = {}; let seen = new Set<string>();
    const name = (a: { t: string }) => { const z = a as { t: string; as?: string; hail?: boolean; saw?: boolean; use?: boolean; to?: unknown; player?: unknown; yes?: boolean }; return z.t === 'activate' ? `activate ${z.as}` : z.t === 'throw' && z.hail ? 'throw (hail mary)' : z.t === 'foul' && z.saw ? 'foul (chainsaw)' : z.t; };
    while (s.status === 'play') {
        const w = awaiting(s)!, a = b[w.coach].decide(viewFor(s, w.coach) as MatchState);
        if (w.coach === me) {
            // offered: once a turn for things done in our turn, each time for prompts
            const turn = s.active === me && s.stack.length <= 3;
            for (const k of new Set(legalActions(s, me).map(name))) { if (turn) { if (seen.has(k)) continue; seen.add(k); } add(offered, k); }
            const passive = a as { player?: unknown; target?: unknown; to?: unknown; use?: boolean; dir?: unknown };
            if (!(passive.use === false || passive.player === null || passive.target === null || (['trickster', 'swoop'].includes(a.t) && passive.to === null))) add(taken, name(a));
        }
        const r = apply(s, w.coach, a);
        for (const e of r.events) {
            if (e.e === 'turnStart') seen = new Set();
            if (e.e === 'skill' && s.players[e.player]?.team === me) add(shown, e.skill);
            if (e.e === 'roll' && 'trait' in e && (e as { trait?: string }).trait) add(shown, `${(e as { trait?: string }).trait}`);
        }
        s = r.state;
    }
    console.log(JSON.stringify({ x, offered, taken, shown }));
}
