// What a block is likely to do with every skill the engine gives a say in it (rules/procedures.ts, Block): Dauntless, Horns,
// Frenzy's second block, Juggernaut, Strip Ball, Brawler, Hatred, Foul Appearance, Fend, on top of Block, Dodge, Tackle and
// Wrestle (rules/odds.ts). The user, 28 Dec: they are "very important as they affect probabilities and planning". Checked
// against the engine by playing blocks out (test/clash.test.ts).

import { adjacent, blockDice, blockOdds, has, onPitch, playerAt, type BlockFace, type BlockOdds, type Coach, type MatchState, type Player, type Sq } from '@bb/rules';

/** BB_OFF=clash: the plain odds, to measure without. */
export const clashes = { on: true };

const FACES: BlockFace[] = ['ATT_DOWN', 'BOTH_DOWN', 'PUSH', 'PUSH', 'STUMBLE', 'POW'];
type Result = 'att' | 'both' | 'def' | 'push' | 'none';
interface Rules { aBlock: boolean; dBlock: boolean; wrestle: boolean; dodge: boolean; jug: boolean; brawler: boolean; hatred: boolean; mine: boolean; hisBall: boolean; ourBall: boolean; strip: boolean; crowd: boolean }
/** `b`: both down, counted in `a` and `d` as well. */
interface Next { a: number; d: number; b: number; ev: number }

function result(face: BlockFace, r: Rules): Result {
    switch (face) {
        case 'ATT_DOWN': return 'att';
        case 'POW': return 'def';
        case 'PUSH': return 'push';
        case 'STUMBLE': return r.dodge ? 'push' : 'def';
        case 'BOTH_DOWN':
            if (r.jug) return 'push';
            if (r.wrestle) return 'def';                          // both on the ground, the turn goes on
            return r.aBlock ? (r.dBlock ? 'none' : 'def') : r.dBlock ? 'att' : 'both';
    }
}
/** What a result does and how good it is for the attacking side; `then`: Frenzy's second block, if a push brings one. */
function worth(x: Result, r: Rules, then: Next | null): Next {
    const down = 1 + (r.hisBall ? 1.5 : 0), fall = 1.6 + (r.ourBall ? 2 : 0);
    if (x === 'att') return { a: 1, d: 0, b: 0, ev: -fall };
    if (x === 'both') return { a: 1, d: 1, b: 1, ev: down - fall };
    if (x === 'def' || (x === 'push' && r.crowd)) return { a: 0, d: 1, b: 0, ev: down };
    if (x === 'none') return { a: 0, d: 0, b: 0, ev: 0 };
    // (Strip Ball: a push is enough to shake the ball loose)
    if (r.strip) return { a: then?.a ?? 0, d: 1, b: then?.a ?? 0, ev: down - 0.3 };
    return then ?? { a: 0, d: 0, b: 0, ev: r.hisBall ? 0.2 : 0 };
}

const known = new Map<string, Next>();
/** Every way the dice can land, each side choosing (and re-rolling a die, if the blocker's skills let him) as suits it. */
function pool(n: number, r: Rules, then: Next | null): Next {
    const key = `${n}${[r.aBlock, r.dBlock, r.wrestle, r.dodge, r.jug, r.brawler, r.hatred, r.mine, r.hisBall, r.ourBall, r.strip, r.crowd].map(Number).join('')}${then ? `${then.a.toFixed(3)},${then.d.toFixed(3)},${then.b.toFixed(3)},${then.ev.toFixed(3)}` : ''}`;
    let out = known.get(key);
    if (out) return out;
    const each = new Map(FACES.map(f => [f, worth(result(f, r), r, then)]));
    const take = (dice: BlockFace[]) => dice.reduce((b, f) => (r.mine ? each.get(f)!.ev > each.get(b)!.ev : each.get(f)!.ev < each.get(b)!.ev) ? f : b);
    out = { a: 0, d: 0, b: 0, ev: 0 };
    const count = (w: Next, p: number) => { out!.a += w.a * p; out!.d += w.d * p; out!.b += w.b * p; out!.ev += w.ev * p; };
    const roll = (dice: BlockFace[]) => {
        if (dice.length < n) { for (const f of FACES) roll([...dice, f]); return; }
        const p = 1 / 6 ** n, got = take(dice);
        if (each.get(got)!.ev < 0 && ((r.brawler && got === 'BOTH_DOWN') || (r.hatred && got === 'ATT_DOWN'))) {
            const i = dice.indexOf(got);
            for (const f of FACES) count(each.get(take(dice.map((x, j) => (j === i ? f : x))))!, p / 6);
        } else count(each.get(got)!, p);
    };
    roll([]);
    if (known.size > 20000) known.clear();
    known.set(key, out);
    return out;
}

const troll = (p: Player) => /\bTroll\b/.test(p.position) && !/Slayer/.test(p.position);
/** A push with these two off the pitch (exposure.ts, given to avoid a circle). */
type Crowd = (s: MatchState, by: Sq, def: Player) => boolean;

function rulesFor(s: MatchState, a: Player, d: Player, carrier: string | null, blitz: boolean, crowd: boolean): Rules {
    const jug = blitz && has(a, 'Juggernaut');
    return {
        aBlock: has(a, 'Block'), dBlock: has(d, 'Block'), jug, wrestle: (has(d, 'Wrestle') && !has(d, 'Block')) || (has(a, 'Wrestle') && !has(a, 'Block')),
        dodge: has(d, 'Dodge') && !has(a, 'Tackle'), brawler: !blitz && has(a, 'Brawler') && !a.usedThisTurn.includes('Brawler'), hatred: has(a, 'Hatred (Troll)') && troll(d),
        mine: true, hisBall: carrier === d.id, ourBall: carrier === a.id, crowd,
        strip: carrier === d.id && has(a, 'Strip Ball') && !has(d, 'Sure Hands') && !has(d, 'Monstrous Mouth') && !(has(d, 'Stand Firm') && !jug),
    };
}

/** The boards Frenzy's second block may be thrown on, one for each square he can be pushed to (we have followed up). Empty: there is none. */
function pushed(s: MatchState, a: Player, d: Player, blitz: boolean): MatchState[] {
    const jug = blitz && has(a, 'Juggernaut');
    if (!has(a, 'Frenzy') || (has(d, 'Fend') && !jug) || a.rooted) return [];
    if (d.rooted || (has(d, 'Stand Firm') && !jug)) return [s];
    const dx = Math.sign(d.at!.x - a.at!.x), dy = Math.sign(d.at!.y - a.at!.y), t = d.at!;
    let back: Sq[] = [{ x: t.x + dx, y: t.y + dy }, ...(dx && dy ? [{ x: t.x + dx, y: t.y }, { x: t.x, y: t.y + dy }] : dx ? [{ x: t.x + dx, y: t.y - 1 }, { x: t.x + dx, y: t.y + 1 }] : [{ x: t.x - 1, y: t.y + dy }, { x: t.x + 1, y: t.y + dy }])].filter(q => onPitch(s, q));
    // Side Step: any free square round him, and it is he who picks
    if (has(d, 'Side Step')) { const all: Sq[] = []; for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) { const q = { x: t.x + x, y: t.y + y }; if (onPitch(s, q) && !playerAt(s, q)) all.push(q); } if (all.length) back = all; }
    const free = back.filter(q => !playerAt(s, q));
    return (free.length ? free : back.slice(0, 1)).map(to => ({ ...s, players: { ...s.players, [a.id]: { ...a, at: t }, [d.id]: { ...d, at: to } } }));
}
/** The second block, on the board that suits whoever chooses the push. */
function again(s: MatchState, a: Player, d: Player, carrier: string | null, blitz: boolean, off: Crowd): Next | null {
    const all = pushed(s, a, d, blitz).map(b => stage(b, b.players[a.id]!, b.players[d.id]!, carrier, blitz, true, off));
    return all.length ? all.reduce((b, x) => ((has(d, 'Side Step') ? x.ev < b.ev : x.ev > b.ev) ? x : b)) : null;
}
/** What the second block is worth if he is pushed to this square (null: there will be none). For choosing the push. */
export function secondBlock(s: MatchState, a: Player, d: Player, to: Sq, blitz: boolean, off: Crowd): number | null {
    const b = pushed(s, a, d, blitz).find(x => { const q = x.players[d.id]!.at!; return q.x === to.x && q.y === to.y; });
    return b ? stage(b, b.players[a.id]!, b.players[d.id]!, s.ball.carrier, blitz, true, off).ev : null;
}

function stage(s: MatchState, a: Player, d: Player, carrier: string | null, blitz: boolean, second: boolean, off: Crowd): Next {
    const r = rulesFor(s, a, d, carrier, blitz, off(s, a.at!, d));
    const then = second || r.crowd ? null : again(s, a, d, carrier, blitz, off);
    const st = a.st + (blitz && has(a, 'Horns') ? 1 : 0);
    const at = (strength: number) => { const { n, chooser } = blockDice(s, a.id, d.id, strength); return pool(n, { ...r, mine: chooser === a.team }, then); };
    let out = at(st);
    // Dauntless: a D6 and his strength beat the other man's, and they fight as equals
    if (has(a, 'Dauntless') && d.st > st) {
        const up = Math.max(0, 6 - (d.st - st)) / 6, eq = at(d.st);
        out = { a: out.a * (1 - up) + eq.a * up, d: out.d * (1 - up) + eq.d * up, b: out.b * (1 - up) + eq.b * up, ev: out.ev * (1 - up) + eq.ev * up };
    }
    // Foul Appearance: on a 1 he never throws it
    if (has(d, 'Foul Appearance')) out = { a: out.a * 5 / 6, d: out.d * 5 / 6, b: out.b * 5 / 6, ev: out.ev * 5 / 6 };
    return out;
}

const EXTRA_A = new Set(['Dauntless', 'Frenzy', 'Brawler', 'Hatred (Troll)', 'Horns', 'Juggernaut', 'Strip Ball']);
/** The odds of `att` blocking `def` from where they stand on this board. `n`, `chooser`: the dice without the skills, already worked out. */
export function clash(s: MatchState, att: Player, def: Player, n: number, chooser: Coach, carrier: string | null, blitz: boolean, off: Crowd): BlockOdds {
    const plain = !clashes.on || !att.at || !def.at || !adjacent(att.at, def.at) || (!att.skills.some(k => EXTRA_A.has(k)) && !has(def, 'Foul Appearance'));
    if (plain) { const o = blockOdds(att, def, n, chooser, carrier); return att.at && off(s, att.at, def) ? { ...o, pDefDown: 1 - o.pAttDown + (o.pBoth ?? 0) } : o; }
    const b = s.players[att.id]?.at === att.at && s.players[def.id]?.at === def.at ? s : { ...s, players: { ...s.players, [att.id]: att, [def.id]: def } };
    const o = stage(b, att, def, carrier, blitz, false, off);
    return { pAttDown: o.a, pDefDown: o.d, pBoth: o.b, ev: o.ev };
}

/** How good each face is for the blocker's side in this very block, second block and all: for choosing a die, or a re-roll. */
export function faceWorth(s: MatchState, att: Player, def: Player, blitz: boolean, second: boolean, off: Crowd): (f: BlockFace) => Next & { down: boolean } {
    const r = rulesFor(s, att, def, s.ball.carrier, blitz, off(s, att.at!, def));
    const then = second || r.crowd ? null : again(s, att, def, s.ball.carrier, blitz, off);
    return f => { const w = worth(result(f, r), r, then); return { ...w, down: w.d === 1 }; };
}
