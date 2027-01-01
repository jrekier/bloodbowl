// The odds of a block with the skills that change it, against the engine's own dice.
import { describe, expect, it } from 'vitest';
import { apply, awaiting, blockDice, legalActions, newMatch, type MatchState, type Player, type Sq } from '@bb/rules';
import { setup } from '../../rules/test/fixtures.js';
import { ballExposure, hitOdds } from '../src/exposure.js';
import { Bot } from '../src/index.js';
import { hurt } from '../src/strategy.js';

function scene(at: Record<string, Sq>, who: Record<string, Partial<Player>>): MatchState {
    const { state } = newMatch(setup(), [1], { quickStart: true });
    for (const p of Object.values(state.players)) { p.at = at[p.id] ?? null; p.state = p.at ? 'standing' : 'reserve'; p.skills = []; p.ma = 6; p.st = 3; p.ag = 3; p.av = 12; p.position = 'Lineman'; Object.assign(p, who[p.id] ?? {}); }
    state.ball = { ...state.ball, at: { x: 0, y: 19 }, carrier: null };
    state.rerolls = { home: 0, away: 0 };
    return state;
}
/** How often each goes down when h1 blocks (or blitzes, already beside him) a1, played `N` times by the coach's own choices. */
function played(s: MatchState, as: 'block' | 'blitz', N = 2500) {
    let a = 0, d = 0;
    for (let i = 0; i < N; i++) {
        let st: MatchState = { ...s, rng: [Math.imul(i + 1, 2654435761) >>> 0, Math.imul(i + 1, 3266489917) >>> 0, Math.imul(i + 1, 668265263) >>> 0, 1] }, fell = false, down = false;
        const b = { home: new Bot('home', i + 1), away: new Bot('away', i + 7) };
        st = apply(st, 'home', { t: 'activate', player: 'h1', as }).state;
        for (let k = 0; k < 40; k++) {
            const w = awaiting(st); if (!w) break;
            const acts = legalActions(st, w.coach), block = acts.find(x => x.t === 'block' && x.target === 'a1');
            const top = st.stack.at(-1)!;
            if (top.kind === 'activation' ? !block : top.kind !== 'block' && top.kind !== 'push' && top.kind !== 'followUp' && top.kind !== 'roll') break;
            const r = apply(st, w.coach, top.kind === 'activation' ? block! : b[w.coach].decide(st)); st = r.state;
            for (const e of r.events) if (e.e === 'knockedDown') { if (e.player === 'h1') fell = true; if (e.player === 'a1') down = true; }
            if (st.players.a1!.state !== 'standing') down = true;
            if (fell || st.active !== 'home') break;
        }
        if (fell) a++; if (down) d++;
    }
    return { a: a / N, d: d / N };
}
const pair = { h1: { x: 5, y: 9 }, a1: { x: 5, y: 8 } };
const CASES: [string, Record<string, Sq>, Record<string, Partial<Player>>, 'block' | 'blitz'][] = [
    ['plain', pair, {}, 'block'],
    ['Dauntless against ST 5', pair, { h1: { skills: ['Dauntless'] }, a1: { st: 5 } }, 'block'],
    ['Dauntless and Block against ST 4', pair, { h1: { skills: ['Dauntless', 'Block'] }, a1: { st: 4 } }, 'block'],
    ['Frenzy', pair, { h1: { skills: ['Frenzy'] } }, 'block'],
    ['Frenzy and Block with an assist, against Dodge', { ...pair, h2: { x: 4, y: 7 } }, { h1: { skills: ['Frenzy', 'Block'] }, a1: { skills: ['Dodge'] } }, 'block'],
    ['Frenzy into their cover', { ...pair, a2: { x: 4, y: 6 }, a3: { x: 6, y: 6 } }, { h1: { skills: ['Frenzy'] } }, 'block'],
    ['Frenzy against Fend', pair, { h1: { skills: ['Frenzy'] }, a1: { skills: ['Fend'] } }, 'block'],
    ['Frenzy against Stand Firm', pair, { h1: { skills: ['Frenzy', 'Block'] }, a1: { skills: ['Stand Firm'] } }, 'block'],
    ['Brawler', pair, { h1: { skills: ['Brawler'] } }, 'block'],
    ['Juggernaut on a blitz', pair, { h1: { skills: ['Juggernaut'] } }, 'blitz'],
    ['Horns on a blitz', pair, { h1: { skills: ['Horns'] } }, 'blitz'],
    ['Foul Appearance', pair, { h1: { skills: ['Block'] }, a1: { skills: ['Foul Appearance'] } }, 'block'],
    ['Troll Slayer', pair, { h1: { skills: ['Dauntless', 'Hatred (Troll)', 'Block', 'Frenzy'] }, a1: { st: 5, position: 'Trained Troll' } }, 'block'],
];

describe('block odds with skills', () => {
    for (const [name, at, who, as] of CASES) it(name, () => {
        const s = scene(at, who), h = s.players.h1!, a = s.players.a1!, { n, chooser } = blockDice(s, 'h1', 'a1');
        const o = hitOdds(s, h, a, n, chooser, null, as === 'blitz'), p = played(s, as);
        expect(Math.abs(p.d - o.pDefDown), `down: said ${o.pDefDown.toFixed(3)}, was ${p.d.toFixed(3)}`).toBeLessThan(0.035);
        expect(Math.abs(p.a - o.pAttDown), `fell: said ${o.pAttDown.toFixed(3)}, was ${p.a.toFixed(3)}`).toBeLessThan(0.035);
    }, 60_000);
});

it('our own choice of dice: two skulls are thrown again while there is a re-roll, a push is kept', () => {
    const s = scene(pair, { h1: { st: 4 } }); s.rerolls.home = 2;
    const dice = (faces: number[]) => { const st = apply(s, 'home', { t: 'activate', player: 'h1', as: 'block' }).state; return new Bot('home', 1).decide(apply(st, 'home', { t: 'block', target: 'a1' }, faces).state); };
    expect(dice([1, 1])).toEqual({ t: 'reroll', use: true });
    expect(dice([1, 3])).toEqual({ t: 'chooseDie', i: 1 });
});

describe('armour and injury', () => {
    // a POW every time (three dice, his to choose), so the rolls after it are what is counted
    const CASES: [string, Partial<Player>, Partial<Player>][] = [
        ['plain', {}, { av: 9 }], ['Claws', { skills: ['Claws'] }, { av: 10 }], ['Mighty Blow', { skills: ['Mighty Blow'] }, { av: 9 }],
        ['Claws and Mighty Blow', { skills: ['Claws', 'Mighty Blow'] }, { av: 10 }], ['Iron Hard Skin', { skills: ['Claws', 'Mighty Blow'] }, { av: 9, skills: ['Iron Hard Skin'] }],
        ['Stunty', {}, { av: 8, skills: ['Stunty'] }], ['Thick Skull', {}, { av: 8, skills: ['Thick Skull'] }],
    ];
    for (const [name, by, on] of CASES) it(name, () => {
        const s = scene(pair, { h1: { ...by, st: 7, skills: ['Block', 'Tackle', ...(by.skills ?? [])] }, a1: on }), said = hurt(s.players.a1!, s.players.h1!);
        let n = 0, ko = 0, cas = 0;
        for (let i = 0; i < 6000; i++) {
            let st: MatchState = { ...s, rng: [Math.imul(i + 1, 2654435761) >>> 0, Math.imul(i + 1, 3266489917) >>> 0, Math.imul(i + 1, 668265263) >>> 0, 1] };
            st = apply(st, 'home', { t: 'activate', player: 'h1', as: 'block' }).state;
            const events = []; const bot = new Bot('home', 1);
            for (let k = 0; k < 12 && awaiting(st)?.coach === 'home' && st.stack.at(-1)!.kind !== 'turn'; k++) { const a = legalActions(st, 'home').find(x => x.t === 'block') ?? bot.decide(st); const r = apply(st, 'home', a); events.push(...r.events); st = r.state; }
            if (!events.some(e => e.e === 'knockedDown' && e.player === 'a1')) continue;
            n++;
            for (const e of events) if (e.e === 'injury' && e.player === 'a1') { if (e.result === 'ko') ko++; if (e.result === 'cas') cas++; }
        }
        expect(n).toBeGreaterThan(3000);
        expect(Math.abs(ko / n - said.ko), `ko: said ${said.ko.toFixed(3)}, was ${(ko / n).toFixed(3)}`).toBeLessThan(0.02);
        expect(Math.abs(cas / n - said.cas), `casualty: said ${said.cas.toFixed(3)}, was ${(cas / n).toFixed(3)}`).toBeLessThan(0.02);
    }, 60_000);
});

it('both down is counted once: with every other result it makes one', () => {
    const s = scene(pair, {});
    const o = hitOdds(s, s.players.h1!, s.players.a1!, 1, 'home', null);
    expect(o.pBoth).toBeCloseTo(1 / 6, 10);
    expect(1 - o.pDefDown - o.pAttDown + o.pBoth!).toBeCloseTo(1 / 3, 10);
});

describe('a prone man blitzes from where he lies', () => {
    it('ours: up, and the block, not a step', () => {
        const s = scene({ h1: { x: 5, y: 9 }, a1: { x: 5, y: 8 }, a2: { x: 9, y: 2 }, h2: { x: 5, y: 16 } }, { h1: { state: 'prone', st: 4, skills: ['Block'] } });
        s.ball = { ...s.ball, at: { x: 5, y: 8 }, carrier: 'a1' };
        const bot = new Bot('home', 1); let st = s; const did: string[] = [];
        for (let i = 0; i < 40 && awaiting(st)?.coach === 'home'; i++) { const a = bot.decide(st); if (did.at(-1) !== 'block') did.push(a.t === 'activate' ? `${a.player} ${a.as}` : a.t); st = apply(st, 'home', a).state; if (did.at(-1) === 'block') break; }
        expect(did.slice(did.indexOf('h1 blitz'))).toEqual(['h1 blitz', 'block']);
    });
    it('theirs: a man of theirs on the ground beside our carrier is a threat', () => {
        // walled in: he can go nowhere, but he can get up and hit
        const s = scene({ h1: { x: 0, y: 9 }, a1: { x: 0, y: 8 }, h2: { x: 1, y: 7 }, h3: { x: 0, y: 7 }, h4: { x: 1, y: 8 }, h5: { x: 1, y: 9 } }, { a1: { state: 'prone', st: 5 } });
        s.ball = { ...s.ball, at: { x: 0, y: 9 }, carrier: 'h1' };
        const e = ballExposure(s, 'h1');
        expect(e.blitz?.id).toBe('a1'); expect(e.p).toBeGreaterThan(0.1);
    });
});

it('a hit is worth less when its way there may eat the team re-roll', () => {
    const s = scene({ h1: { x: 1, y: 13 }, a1: { x: 2, y: 6 }, h2: { x: 5, y: 12 }, a2: { x: 5, y: 6 } }, { a1: { skills: ['Block'] } });
    s.ball = { ...s.ball, at: { x: 5, y: 12 }, carrier: 'h2' };
    const hit = (rerolls: number, price: number) => {
        const st = { ...s, rerolls: { home: rerolls, away: 0 } }, bot = new Bot('home', 1) as any, was = Bot.knobs.get('rrcost');
        Bot.knobs.set('rrcost', price); bot.decide(st);
        // only the square beyond two rushes, so the way there is the same each time
        const way = Object.values(bot.opts(st, 'h1') as Record<string, { to: Sq; rush: boolean }>).filter(o => o.rush && Math.abs(o.to.x - 2) <= 1 && Math.abs(o.to.y - 6) <= 1);
        bot.opts = () => Object.fromEntries(way.slice(0, 1).map((o, i) => [i, o]));
        const h = bot.bestHit(st, [st.players.h1], (_: string, as: string) => as === 'blitz', -1);
        if (was === undefined) Bot.knobs.delete('rrcost'); else Bot.knobs.set('rrcost', was);
        return h.gain as number;
    };
    expect(hit(1, 0) - hit(1, 0.1)).toBeCloseTo(0.1 / 6, 3);        // one rush on the way: a sixth of a re-roll
    expect(hit(0, 0) - hit(0, 0.1)).toBeCloseTo(0, 6);              // none to lose
});

describe('mitigation: a failed rush is weighed against the re-roll', () => {
    // a friend's game, 31 Dec: turn 1, the ball safe, everyone else done; two rushes for one die against a Dwarf with Block
    const start = (others: boolean) => {
        const s = scene({ h1: { x: 1, y: 13 }, h2: { x: 5, y: 12 }, h3: { x: 5, y: 11 }, h4: { x: 2, y: 11 }, h6: { x: 4, y: 11 }, h7: { x: 6, y: 11 }, h8: { x: 8, y: 11 },
            a1: { x: 2, y: 6 }, a2: { x: 5, y: 6 }, a3: { x: 4, y: 6 }, a4: { x: 7, y: 6 }, a5: { x: 3, y: 5 }, a6: { x: 3, y: 4 }, a7: { x: 7, y: 4 } }, {
            h1: { av: 9 }, h2: { av: 9, skills: ['Pass', 'Sure Hands'] }, h3: { ma: 7, av: 9, skills: ['Block', 'Tackle'] }, h4: { ma: 8, av: 8, skills: ['Catch', 'Dodge'] }, h6: { av: 9 }, h7: { av: 9 }, h8: { av: 9 },
            ...Object.fromEntries(['a1', 'a3', 'a4'].map(id => [id, { ma: 4, ag: 4, av: 10, skills: ['Block', 'Thick Skull'] }])), a2: { ma: 5, st: 5, ag: 4, av: 10 }, a5: { ma: 7, av: 9, skills: ['Block', 'Tackle'] }, a6: { ma: 8, av: 8, skills: ['Catch', 'Dodge'] }, a7: { av: 9 } });
        s.ball = { ...s.ball, at: { x: 5, y: 12 }, carrier: 'h2' }; s.rerolls.home = 1; s.turn.home = 1;
        for (const id of ['h2', 'h3', 'h4', 'h6', 'h7', 'h8']) s.players[id]!.acted = others;
        return s;
    };
    const offered = (s: MatchState) => {
        for (let i = 1; i < 60; i++) {
            let st: MatchState = { ...s, rng: [Math.imul(i, 2654435761) >>> 0, Math.imul(i, 3266489917) >>> 0, Math.imul(i, 668265263) >>> 0, 1] };
            const bot = new Bot('home', i) as any; bot.decide(st);
            st = apply(st, 'home', { t: 'activate', player: 'h1', as: 'blitz' }).state; bot.plans.set('h1', { kind: 'blitz', target: 'a1', via: { x: 1, y: 6 } });
            for (let k = 0; k < 9; k++) {
                const a = bot.decide(st); if (a.t === 'reroll') return a.use as boolean;
                if (a.t !== 'step') break;
                st = apply(st, 'home', a).state;
            }
        }
        return null;
    };
    it('everyone else done: he lets it go and keeps the re-roll', () => { expect(offered(start(true))).toBe(false); });
    it('the ball carrier still to move: the turn is worth saving', () => { expect(offered(start(false))).toBe(true); });
});
