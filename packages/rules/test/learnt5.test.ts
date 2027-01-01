// The learnable skills that came with match rules 5 — forced dice.
// Block dice: 1 Player Down, 2 Both Down, 3–4 Push, 5 Stumble, 6 POW.
import { describe, expect, it } from 'vitest';
import {
    apply, assists, awaiting, blockDice, dodgeMod, interceptChance, kickSpecialist, leaderReady, legalActions, moveOptions, newMatch, passTarget, RULES_VERSION,
    type Action, type Coach, type GameEvent, type MatchState,
} from '../src/index.js';
import { setup } from './fixtures.js';

const act = (s: MatchState, a: Action, forced: number[] = [], c: Coach = 'home') => apply(s, c, a, forced);
const evs = <K extends GameEvent['e']>(r: { events: GameEvent[] }, k: K) => r.events.filter(e => e.e === k) as Extract<GameEvent, { e: K }>[];
const used = (r: { events: GameEvent[] }) => evs(r, 'skill').map(e => e.skill);
type At = Record<string, { x: number; y: number }>;
function scene(at: At, skills: Record<string, string[]> = {}, arrange?: (s: MatchState) => void, ruleset: 'bb7' | 'bb11' = 'bb7', rules = RULES_VERSION) {
    const { state } = newMatch(setup('rules-5', m => { m.ruleset = ruleset; m.rules = rules; }), [1], { quickStart: true });
    for (const p of Object.values(state.players)) { p.at = null; p.state = 'reserve'; }
    for (const [id, q] of Object.entries(at)) Object.assign(state.players[id]!, { at: q, state: 'standing' });
    for (const [id, k] of Object.entries(skills)) state.players[id]!.skills.push(...k);
    state.weather = 'Perfect Conditions';
    state.ball = { at: { x: 0, y: 0 }, carrier: null };
    arrange?.(state);
    return state;
}
const down = (...ids: string[]) => (s: MatchState) => { for (const id of ids) s.players[id]!.state = 'prone'; };
/** Both teams set up by the button, home kicking. */
function atKick(ruleset: 'bb7' | 'bb11', homeSkills: string[], i = 0, rules = RULES_VERSION) {
    const m = setup('kick-5', x => { x.ruleset = ruleset; x.rules = rules; (x.home.players[i]!.skills ??= []).push(...homeSkills); });
    let s = newMatch(m, [1]).state;                                       // home wins the toss
    s = act(s, { t: 'tossChoice', kick: true }, [3, 4]).state;
    const log: GameEvent[] = [];
    for (const c of ['home', 'away'] as Coach[]) { s = act(s, { t: 'setupAuto' }, [], c).state; const r = act(s, { t: 'setupDone' }, [], c); s = r.state; log.push(...r.events); }
    return { s, log };
}

describe('Kick', () => {
    it('two D3s for the distance in Sevens, and the formation button puts him where he can take it', () => {
        const { s } = atKick('bb7', ['Kick', 'Guard'], 0);
        expect(kickSpecialist(s, 'home')?.id).toBe('h1');
        const r = act(s, { t: 'kick', to: { x: 5, y: 3 } }, [5, 3, 2, 3, 4]);
        expect(evs(r, 'kick')[0]).toMatchObject({ dist: 2, d6s: [3, 2], kicker3: 'h1' });
        expect(used(r)).toContain('Kick');
        expect(() => act(s, { t: 'kick', to: { x: 5, y: 3 } }, [5, 4])).toThrow(/d3/);
    });
    it('not from the line of scrimmage, and not in a match begun before', () => {
        const { s } = atKick('bb7', ['Kick'], 0);
        s.players.h1!.at = { x: 4, y: 13 };
        expect(kickSpecialist(s, 'home')).toBeNull();
        s.players.h1!.at = { x: 0, y: 15 };
        expect(kickSpecialist(s, 'home')).toBeNull();
        const old = atKick('bb7', ['Kick'], 0, 4).s;
        expect(evs(act(old, { t: 'kick', to: { x: 5, y: 3 } }, [5, 6, 5, 3, 4]), 'kick')[0]).toMatchObject({ dist: 5 });
    });
});

describe('Leader', () => {
    it('one more re-roll for the half, spent first, only while he is on the pitch', () => {
        const { s, log } = atKick('bb7', ['Leader'], 1);
        expect(log.some(e => e.e === 'skill' && e.skill === 'Leader')).toBe(true);
        expect(leaderReady(s, 'home')).toBe(true);
        expect(leaderReady(s, 'away')).toBe(false);
        const t = scene({ h2: { x: 5, y: 10 }, h1: { x: 5, y: 12 }, a1: { x: 4, y: 11 } }, { h2: ['Leader'] }, x => { x.leader = { home: true, away: false }; x.rerolls.home = 0; });
        let r = act(t, { t: 'activate', player: 'h1', as: 'move' });
        r = act(r.state, { t: 'step', to: { x: 6, y: 13 } }, [1]);
        r = act(r.state, { t: 'reroll', use: true }, [5]);
        expect(r.state.leader!.home).toBe(false);
        expect(r.state.rerolls.home).toBe(0);
        expect(r.state.players.h1!.at).toEqual({ x: 6, y: 13 });
        t.players.h2!.at = null;
        expect(leaderReady(t, 'home')).toBe(false);
    });
});

describe('hands, arms and heads', () => {
    it('Two Heads: +1 to dodge, in the odds as in the dice', () => {
        const at = { h1: { x: 5, y: 12 }, a1: { x: 5, y: 11 } };
        const s = scene(at, { h1: ['Two Heads'] });
        expect(dodgeMod(s, s.players.h1!, { x: 5, y: 12 }, { x: 5, y: 13 })).toBe(1);
        expect(moveOptions(s, 'h1')['5,13']!.p).toBeCloseTo(5 / 6);
        expect(moveOptions(scene(at), 'h1')['5,13']!.p).toBeCloseTo(4 / 6);
        expect(moveOptions(scene(at, { h1: ['Two Heads'] }, undefined, 'bb7', 4), 'h1')['5,13']!.p).toBeCloseTo(4 / 6);
    });
    it('Big Hand ignores markers and rain; Extra Arms adds 1', () => {
        const at = { h1: { x: 5, y: 14 }, a1: { x: 4, y: 11 }, a2: { x: 6, y: 11 } }, ball = (s: MatchState) => { s.ball = { at: { x: 5, y: 12 }, carrier: null }; s.weather = 'Pouring Rain'; };
        const mod = (k: string[]) => moveOptions(scene(at, { h1: k }, ball), 'h1')['5,12']!.rolls.find(r => r.test === 'pickup')!.mod;
        expect([mod([]), mod(['Big Hand']), mod(['Extra Arms']), mod(['Big Hand', 'Extra Arms'])]).toEqual([-3, 0, -2, 1]);
        let r = act(scene(at, { h1: ['Big Hand'] }, ball), { t: 'activate', player: 'h1', as: 'move' });
        r = act(r.state, { t: 'step', to: { x: 5, y: 13 } });
        r = act(r.state, { t: 'step', to: { x: 5, y: 12 } }, [3]);
        expect(r.state.ball.carrier).toBe('h1');
    });
    it('Extra Arms: +1 to catch and to intercept', () => {
        const s = scene({ h1: { x: 5, y: 12 }, h3: { x: 5, y: 13 }, a1: { x: 2, y: 2 } }, { h3: ['Extra Arms'], a1: ['Extra Arms'] }, x => { x.ball = { at: { x: 5, y: 12 }, carrier: 'h1' }; });
        const bare = scene({ a1: { x: 2, y: 2 } });
        bare.players.a1!.ag = s.players.a1!.ag = 2;
        expect(interceptChance(bare, 'a1', false).target - interceptChance(s, 'a1', false).target).toBe(1);
        let r = act(s, { t: 'activate', player: 'h1', as: 'handoff' });
        r = act(r.state, { t: 'handoff', to: 'h3' }, [2]);
        expect(r.state.ball.carrier).toBe('h3');
    });
    it('Accurate: +1 on Quick and Short passes only', () => {
        const at = { h5: { x: 5, y: 18 } }, a = scene(at, { h5: ['Accurate'] }), b = scene(at);
        for (const y of [16, 13, 10, 6]) expect(passTarget(b, 'h5', { x: 5, y }).mods - passTarget(a, 'h5', { x: 5, y }).mods).toBe(y > 11 ? 1 : 0);
    });
});

describe('fouls', () => {
    it('Put the Boot In: an offensive assist though he is marked; not a defensive one', () => {
        const at = { h1: { x: 5, y: 12 }, h3: { x: 4, y: 12 }, a1: { x: 5, y: 11 }, a2: { x: 3, y: 12 } };
        const s = scene(at, { h3: ['Put the Boot In'] }, down('a1')), p = (id: string) => s.players[id]!;
        expect(assists(s, 'home', p('a1'), p('h1'), p('a1'), false)).toBe(1);
        expect(assists(s, 'home', p('a1'), p('h1'), p('a1'), true)).toBe(0);
        const plain = scene(at, {}, down('a1'));
        expect(assists(plain, 'home', plain.players.a1!, plain.players.h1!, plain.players.a1!, false)).toBe(0);
    });
    it('Quick Foul: he walks on, but doesn’t foul twice', () => {
        let r = act(scene({ h1: { x: 5, y: 12 }, a1: { x: 5, y: 11 }, a2: { x: 4, y: 11 }, a5: { x: 9, y: 2 } }, { h1: ['Quick Foul'] }, down('a1', 'a2')), { t: 'activate', player: 'h1', as: 'foul' });
        r = act(r.state, { t: 'foul', target: 'a1' }, [1, 2]);
        const acts = legalActions(r.state, 'home');
        expect(acts.some(a => a.t === 'step')).toBe(true);
        expect(acts.some(a => a.t === 'foul' || a.t === 'cancelActivation')).toBe(false);
        r = act(r.state, { t: 'step', to: { x: 5, y: 13 } });
        expect(r.state.players.h1!.at).toEqual({ x: 5, y: 13 });
    });
    it('Pile Driver: a free foul on the man he floored, then he lies down; the team may still foul', () => {
        let r = act(scene({ h2: { x: 5, y: 12 }, a1: { x: 5, y: 11 }, a2: { x: 9, y: 2 } }, { h2: ['Pile Driver'] }), { t: 'activate', player: 'h2', as: 'block' });
        r = act(r.state, { t: 'block', target: 'a1' }, [6]);
        r = act(r.state, { t: 'chooseDie', i: 0 });
        r = act(r.state, { t: 'pushTo', to: { x: 5, y: 10 } });
        r = act(r.state, { t: 'followUp', yes: true }, [1, 2]);                // the armour holds
        expect(awaiting(r.state)).toMatchObject({ coach: 'home', prompt: 'pile' });
        const no = act(r.state, { t: 'pileDriver', use: false });
        expect(no.state.players.h2!.state).toBe('standing');
        const back = JSON.parse(JSON.stringify(r.state)) as MatchState;
        r = act(back, { t: 'pileDriver', use: true }, [5, 6, 1, 2]);
        expect(evs(r, 'foul')).toHaveLength(1);
        expect(r.state.players.h2!.state).toBe('prone');
        expect(r.state.players.a1!.state).toBe('stunned');
        expect(r.state.used.foul).toBe(false);
        expect(r.state.turnover).toBe(false);
        expect(awaiting(r.state)).toMatchObject({ coach: 'home', prompt: 'turn' });
    });
    it('Pile Driver: not if he didn’t follow up (he marks nobody)', () => {
        let r = act(scene({ h2: { x: 5, y: 12 }, a1: { x: 5, y: 11 }, a2: { x: 9, y: 2 } }, { h2: ['Pile Driver'] }), { t: 'activate', player: 'h2', as: 'block' });
        r = act(r.state, { t: 'block', target: 'a1' }, [6]);
        r = act(r.state, { t: 'chooseDie', i: 0 });
        r = act(r.state, { t: 'pushTo', to: { x: 5, y: 10 } });
        r = act(r.state, { t: 'followUp', yes: false }, [1, 2]);
        expect(awaiting(r.state)!.prompt).toBe('turn');
    });
});

describe('Saboteur', () => {
    const floored = (ball?: string) => {
        let r = act(scene({ h2: { x: 5, y: 12 }, a1: { x: 5, y: 11 }, a2: { x: 9, y: 2 } }, { a1: ['Saboteur', 'Secret Weapon'] }, s => { if (ball) s.ball = { at: { ...s.players[ball]!.at! }, carrier: ball }; }), { t: 'activate', player: 'h2', as: 'block' });
        r = act(r.state, { t: 'block', target: 'a1' }, [6]);
        r = act(r.state, { t: 'chooseDie', i: 0 });
        r = act(r.state, { t: 'pushTo', to: { x: 5, y: 10 } });
        return act(r.state, { t: 'followUp', yes: false });
    };
    it('on a 4+ both go down, he is KO’d, and it is no turnover', () => {
        const r0 = floored();
        expect(awaiting(r0.state)).toMatchObject({ coach: 'away', prompt: 'knockDown' });
        const r = act(r0.state, { t: 'saboteur', use: true }, [4, 1, 2], 'away');
        expect(r.state.players.a1).toMatchObject({ state: 'ko', at: null });
        expect(r.state.players.h2!.state).toBe('prone');
        expect(r.state.turnover).toBe(false);
        expect(r.state.active).toBe('home');
    });
    it('a turnover if the blocker had the ball; on 1–3 only the armour roll', () => {
        const r = act(floored('h2').state, { t: 'saboteur', use: true }, [6, 1, 2, 1], 'away');
        expect(evs(r, 'turnover')).toHaveLength(1);
        const miss = act(floored().state, { t: 'saboteur', use: true }, [3, 1, 2], 'away');
        expect(miss.state.players.h2!.state).toBe('standing');
        expect(miss.state.players.a1!.state).toBe('prone');
    });
});

describe('thrown team-mates', () => {
    const throwing = (skills: Record<string, string[]>, at: At = {}) => {
        const r = act(scene({ h2: { x: 5, y: 16 }, h1: { x: 5, y: 15 }, a5: { x: 0, y: 1 }, ...at }, { h2: ['Throw Team-Mate', ...(skills.h2 ?? [])], h1: ['Right Stuff', ...(skills.h1 ?? [])] }), { t: 'activate', player: 'h2', as: 'ttm' });
        return r.state;
    };
    const fly = (s: MatchState, dice: number[]) => act(s, { t: 'throwMate', missile: 'h1', to: { x: 5, y: 11 } }, dice);
    it('Bullseye: a superb throw scatters twice, and one scatter may be rolled again', () => {
        // D8: 1–3 up (left, straight, right), 4 left, 5 right, 6–8 down
        let r = fly(throwing({ h2: ['Bullseye'] }), [6, 2]);
        expect(awaiting(r.state)!.coach).toBe('home');
        r = act(JSON.parse(JSON.stringify(r.state)), { t: 'reroll', use: true }, [7, 2, 4]);      // down instead, then up, then the landing
        expect(evs(r, 'scatter')).toHaveLength(2);
        expect(r.state.players.h1).toMatchObject({ at: { x: 5, y: 11 }, state: 'standing' });
        const plain = fly(throwing({}), [6, 2, 2, 2, 4]);
        expect(evs(plain, 'scatter')).toHaveLength(3);
    });
    it('Lethal Flight: +1 on the man he lands on, who counts as his', () => {
        const at = { a1: { x: 5, y: 8 } };
        const go = (k: string[]) => { const s = throwing({ h1: k }, at); s.players.a1!.av = 9; return fly(s, [6, 2, 2, 2, 7, 4, 4, 1, 1, 1, 2]); };     // onto (5,8), bounces to (5,9); armour 8
        const r = go(['Lethal Flight']);
        expect(evs(r, 'knockedDown').find(e => e.player === 'a1')!.by).toBe('h1');
        expect(evs(r, 'armour').find(e => e.player === 'a1')).toMatchObject({ mod: 1, broken: true });
        expect(evs(go([]), 'armour').find(e => e.player === 'a1')).toMatchObject({ mod: 0, broken: false });
    });
});

it('Violent Innovator: said when a Special Action makes a casualty', () => {
    let r = act(scene({ h2: { x: 5, y: 12 }, a1: { x: 5, y: 11 }, a5: { x: 0, y: 1 } }, { h2: ['Stab', 'Violent Innovator'] }), { t: 'activate', player: 'h2', as: 'block' });
    r = act(r.state, { t: 'stab', target: 'a1' }, [6, 6, 5, 5]);
    expect(used(r)).toContain('Violent Innovator');
});

it('the blocks are as they were', () => expect(blockDice(scene({ h2: { x: 5, y: 12 }, a1: { x: 5, y: 11 } }), 'h2', 'a1').n).toBe(1));
