// npx tsx test/chances.ts <from> <games> — with the ball theirs: the best chance there was, as our turn began, of putting
// their carrier down with one hit, and what the coach did instead when he never hit him.
import { adjacent, apply, awaiting, blockDice, moveOptions, newMatch, other, RULES_VERSION, viewFor, type Coach, type MatchState } from '@bb/rules';
import { hitOdds } from '../src/exposure.js';
import { Bot } from '../src/index.js';
import { Bot as Frozen } from './frozen/index.js';
import { team, TRIO } from './trio.js';
/** The best hit on their carrier from this board: chance to put him down, chance our turn ends with it. */
export function bestShot(s: MatchState, me: Coach) {
    const d = s.players[s.ball.carrier!]!; let best = { down: 0, end: 0, dice: 0, by: '' };
    for (const a of Object.values(s.players)) {
        if (a.team !== me || !a.at || a.acted || (a.state !== 'standing' && a.state !== 'prone')) continue;
        const here = a.state === 'standing' && adjacent(a.at, d.at!) ? [{ to: a.at, p: 1, len: 0, block: true }] : [];
        const go = s.used.blitz ? [] : Object.values(moveOptions(s, a.id)).filter(o => adjacent(o.to, d.at!)).map(o => ({ to: o.to, p: o.pReroll, len: o.path.length, block: false }));
        for (const o of [...here, ...go]) {
            if (!o.block && a.ma + 2 - o.len - (a.state === 'prone' ? 3 : 0) < 1) continue;
            const p = o.p * (!o.block && o.len + 1 > a.ma ? 5 / 6 : 1), b = { ...s, players: { ...s.players, [a.id]: { ...a, at: o.to, state: 'standing' as const } } };
            const { n, chooser } = blockDice(b, a.id, d.id), h = hitOdds(b, b.players[a.id]!, d, n, chooser, d.id), down = p * h.pDefDown;
            if (down > best.down) best = { down, end: 1 - p + p * h.pAttDown, dice: chooser === me ? n : -n, by: a.id };
        }
    }
    return best;
}
if (process.argv[1]?.endsWith('chances.ts')) for (let g = Number(process.argv[2]); g < Number(process.argv[2]) + Number(process.argv[3]); g++) {
    const x = TRIO[g % 3]!, y = TRIO[Math.floor(g / 3) % 3]!, me: Coach = g % 2 ? 'home' : 'away', t = { [me]: team(x), [other(me)]: team(y) } as Record<Coach, ReturnType<typeof team>>;
    let s = newMatch({ seed: `chances-${g}`, home: t.home, away: t.away, ruleset: 'bb7', rules: RULES_VERSION }).state;
    const b = { [me]: new Bot(me, g * 2 + 1), [other(me)]: new Frozen(other(me), g * 2 + 8) } as Record<Coach, Bot>;
    let row: any = null;
    while (s.status === 'play') {
        const w = awaiting(s)!;
        if (row && !row.seen && w.coach === me && s.active === me && s.ball.carrier) { row.seen = true; Object.assign(row, { shot: bestShot(s, me), marks: Object.values(s.players).filter(p => p.team === me && p.at && p.state === 'standing' && adjacent(p.at, s.players[s.ball.carrier!]!.at!)).length, k: 6 - s.turn[me] }); }
        const a = b[w.coach].decide(viewFor(s, w.coach) as MatchState), r = apply(s, w.coach, a);
        for (const e of r.events) {
            if (e.e === 'turnStart' && e.coach === me) { const c = r.state.ball.carrier; row = c && r.state.players[c]!.team !== me ? { g, team: x, hit: false, loose: false, blitz: null, over: false } : null; }
            if (row && e.e === 'blockDice' && row.seen) { if (e.def === s.ball.carrier) { row.hit = true; } if (s.stack.some((f: any) => f.kind === 'activation' && f.as === 'blitz' && f.playerId === e.att)) row.blitz ??= e.def === s.ball.carrier ? 'carrier' : 'other'; }
            if (row && e.e === 'turnover') row.over = true;
            if (row && e.e === 'turnEnd' && e.coach === me) { const c = s.ball.carrier; row.loose = !c || s.players[c]!.team === me; row.end = c && s.players[c]!.team !== me ? bestShot({ ...s, used: { ...s.used, blitz: true } }, me).down : 0; console.log(JSON.stringify(row)); row = null; }
            if (e.e === 'touchdown') { if (row) { row.loose = true; console.log(JSON.stringify(row)); } row = null; }
        }
        s = r.state;
    }
}
