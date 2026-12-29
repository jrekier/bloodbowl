// Skills on the rosters already in the app that came in on 16 Dec: Disturbing Presence, Brawler, Hatred (Troll), Taunt,
// Breathe Fire, Pogo — each with forced dice. Block dice: 1 Player Down, 2 Both Down, 3–4 Push, 5 Stumble, 6 POW.
import { describe, expect, it } from 'vitest';
import {
    apply, awaiting, interceptChance, legalActions, newMatch, passTarget,
    type Action, type Coach, type GameEvent, type MatchSetup, type MatchState,
} from '../src/index.js';
import { setup } from './fixtures.js';

const act = (s: MatchState, a: Action, forced: number[] = [], c: Coach = 'home') => apply(s, c, a, forced);
const evs = <K extends GameEvent['e']>(r: { events: GameEvent[] }, k: K) => r.events.filter(e => e.e === k) as Extract<GameEvent, { e: K }>[];

/** Home to move on a cleared pitch: Jorgen (h2, ST 3) at (5,10) facing Ugroth (a2, ST 3, AV 10) at (5,9); `more` places others. */
function scene(arrange?: (s: MatchState) => void, more: Record<string, { x: number; y: number }> = {}, patch?: (m: MatchSetup) => void) {
    const { state } = newMatch(setup('roster-skills', m => { m.ruleset = 'bb7'; patch?.(m); }), [1], { quickStart: true });
    for (const p of Object.values(state.players)) { p.at = null; p.state = 'reserve'; }
    const at = { h2: { x: 5, y: 10 }, a2: { x: 5, y: 9 }, ...more };
    for (const [id, q] of Object.entries(at)) Object.assign(state.players[id]!, { at: q, state: 'standing' });
    state.ball = { at: { x: 0, y: 0 }, carrier: null };
    arrange?.(state);
    return state;
}
const give = (id: string, ...skills: string[]) => (s: MatchState) => { s.players[id]!.skills.push(...skills); };
const both = (...fs: ((s: MatchState) => void)[]) => (s: MatchState) => fs.forEach(f => f(s));
const block = (s: MatchState, dice: number[]) => act(act(s, { t: 'activate', player: 'h2', as: 'block' }).state, { t: 'block', target: 'a2' }, dice);

describe('Disturbing Presence', () => {
    it('−1 to a pass for each opponent with it within 3 squares (any of them, not only markers)', () => {
        const at = { h5: { x: 5, y: 14 } };
        const plain = scene(undefined, at);
        const near = scene(give('a1', 'Disturbing Presence'), { ...at, a1: { x: 2, y: 14 } });          // 3 squares off
        const far = scene(give('a1', 'Disturbing Presence'), { ...at, a1: { x: 1, y: 14 } });           // 4: too far
        const to = { x: 5, y: 12 };
        expect(passTarget(near, 'h5', to).target).toBe(passTarget(plain, 'h5', to).target + 1);
        expect(passTarget(far, 'h5', to).target).toBe(passTarget(plain, 'h5', to).target);
    });

    it('and to an interception, and to a catch (here, a hand-off)', () => {
        const dp = give('h1', 'Disturbing Presence');
        const s0 = scene(dp, { a1: { x: 2, y: 9 }, h1: { x: 2, y: 6 } });
        const s1 = scene(undefined, { a1: { x: 2, y: 9 }, h1: { x: 2, y: 6 } });
        expect(interceptChance(s0, 'a1', false).target).toBe(interceptChance(s1, 'a1', false).target + 1);   // 5+ → 6+
        // Lukas (h5) hands off to Kurt (h4); Grukk (a1, Disturbing Presence) three squares from Kurt
        const s = scene(both(give('a1', 'Disturbing Presence'), st => { st.ball = { at: { x: 2, y: 14 }, carrier: 'h5' }; }),
            { h5: { x: 2, y: 14 }, h4: { x: 2, y: 13 }, a1: { x: 2, y: 10 } });
        let r = act(s, { t: 'activate', player: 'h5', as: 'handoff' });
        r = act(r.state, { t: 'handoff', to: 'h4' }, [4]);
        expect(evs(r, 'roll').find(e => e.test === 'catch')).toMatchObject({ player: 'h4', mod: -1, die: 4, ok: true });
    });
});

describe('Brawler and Hatred', () => {
    it('Brawler: on a Block, one Both Down may be re-rolled; nothing more on that pool after it', () => {
        const r = block(scene(give('h2', 'Brawler')), [2]);
        expect(legalActions(r.state, 'home')).toContainEqual({ t: 'rerollDie', skill: 'Brawler', i: 0 });
        const r2 = act(r.state, { t: 'rerollDie', skill: 'Brawler', i: 0 }, [6]);
        expect((r2.state.stack.at(-1) as { dice: string[] }).dice).toEqual(['POW']);
        expect(legalActions(r2.state, 'home')).toEqual([{ t: 'chooseDie', i: 0 }]);
    });

    it('Brawler: not on a Blitz', () => {
        let r = act(scene(give('h2', 'Brawler')), { t: 'activate', player: 'h2', as: 'blitz' });
        r = act(r.state, { t: 'block', target: 'a2' }, [2]);
        expect(legalActions(r.state, 'home').some(a => a.t === 'rerollDie')).toBe(false);
    });

    it('Brawler with the defender choosing: offered before he picks, even without team re-rolls', () => {
        const s = scene(both(give('h2', 'Brawler'), st => { st.players.a2!.st = 4; st.rerolls.home = 0; }));
        const r = block(s, [2, 3]);
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'block' });
        expect(legalActions(r.state, 'home')).toEqual([{ t: 'rerollDie', skill: 'Brawler', i: 0 }, { t: 'reroll', use: false }]);
        const r2 = act(r.state, { t: 'rerollDie', skill: 'Brawler', i: 0 }, [5]);
        expect(awaiting(r2.state)).toEqual({ coach: 'away', prompt: 'block' });
    });

    it('Hatred (Troll): a Player Down re-rolled against a Troll, not against a Troll Slayer', () => {
        const troll = (pos: string) => both(give('h2', 'Hatred (Troll)'), st => { st.players.a2!.position = pos; });
        expect(legalActions(block(scene(troll('Troll')), [1]).state, 'home')).toContainEqual({ t: 'rerollDie', skill: 'Hatred', i: 0 });
        expect(legalActions(block(scene(troll('Trained Troll')), [1]).state, 'home')).toContainEqual({ t: 'rerollDie', skill: 'Hatred', i: 0 });
        expect(legalActions(block(scene(troll('Troll Slayer')), [1]).state, 'home').some(a => a.t === 'rerollDie')).toBe(false);
        expect(legalActions(block(scene(troll('Blitzer')), [1]).state, 'home').some(a => a.t === 'rerollDie')).toBe(false);
    });
});

describe('Taunt', () => {
    const pushed = (s: MatchState) => {
        let r = block(s, [3]);
        r = act(r.state, { t: 'chooseDie', i: 0 });
        return act(r.state, { t: 'pushTo', to: { x: 5, y: 8 } });
    };
    it('his coach may make the blocker follow him', () => {
        const r = pushed(scene(give('a2', 'Taunt')));
        expect(awaiting(r.state)).toEqual({ coach: 'away', prompt: 'followUp' });
        expect(legalActions(r.state, 'away')).toEqual([{ t: 'taunt', yes: true }, { t: 'taunt', yes: false }]);
        const r2 = act(r.state, { t: 'taunt', yes: true }, [], 'away');
        expect(r2.state.players.h2!.at).toEqual({ x: 5, y: 9 });
        expect(evs(r2, 'skill').find(e => e.skill === 'Taunt')).toBeTruthy();
    });
    it('or leave it to the blocker, as usual', () => {
        const r = act(pushed(scene(give('a2', 'Taunt'))).state, { t: 'taunt', yes: false }, [], 'away');
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'followUp' });
    });
});

describe('Breathe Fire', () => {
    const fire = (s: MatchState, d: number[], as: 'block' | 'blitz' = 'block') =>
        act(act(s, { t: 'activate', player: 'h2', as }).state, { t: 'breathe', target: 'a2' }, d);
    const flamer = give('h2', 'Breathe Fire');

    it('4+: placed prone, no armour roll', () => {
        const r = fire(scene(flamer), [4]);
        expect(evs(r, 'breathe')[0]).toMatchObject({ die: 4, mod: 0, result: 'prone' });
        expect(r.state.players.a2!.state).toBe('prone');
        expect(evs(r, 'armour')).toEqual([]);
    });
    it('a natural 6: knocked down (armour roll); 2–3: nothing', () => {
        const r = fire(scene(flamer), [6, 1, 2]);
        expect(evs(r, 'breathe')[0]!.result).toBe('down');
        expect(evs(r, 'armour')).toHaveLength(1);
        expect(fire(scene(flamer), [3]).state.players.a2!.state).toBe('standing');
    });
    it('a 1: he is knocked down himself, a turnover; −1 against ST 5+ (a 2 then fails too, a 5 still floors him)', () => {
        const r = fire(scene(both(flamer, st => { st.rerolls.home = 0; })), [1, 1, 2]);
        expect(evs(r, 'breathe')[0]!.result).toBe('self');
        expect(evs(r, 'turnover')).toHaveLength(1);
        const big = both(flamer, st => { st.players.a2!.st = 5; });
        expect(evs(fire(scene(big), [2, 1, 2]), 'breathe')[0]).toMatchObject({ mod: -1, result: 'self' });
        expect(evs(fire(scene(big), [5]), 'breathe')[0]).toMatchObject({ mod: -1, result: 'prone' });
    });
    it('in place of a Blitz’s block: his activation ends there', () => {
        const r = fire(scene(flamer), [4], 'blitz');
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'turn' });
        expect(r.state.players.h2!.acted).toBe(true);
    });
});

describe('Pogo', () => {
    // Kurt (h4, MA 8, AG 3) at (5,12), marked by Grukk (a1) at (5,11)
    const pogo = (arrange?: (s: MatchState) => void) => scene(both(give('h4', 'Pogo'), s => { arrange?.(s); }), { h4: { x: 5, y: 12 }, a1: { x: 5, y: 11 } });

    it('over the square between to an empty square two away: an Agility roll with no markers counted, no dodge', () => {
        let r = act(pogo(), { t: 'activate', player: 'h4', as: 'move' });
        expect(legalActions(r.state, 'home')).toContainEqual({ t: 'pogo', to: { x: 6, y: 10 } });
        r = act(r.state, { t: 'pogo', to: { x: 6, y: 10 } }, [3]);
        expect(evs(r, 'roll')).toEqual([expect.objectContaining({ test: 'jump', target: 3, mod: 0, ok: true })]);
        expect(r.state.players.h4!.at).toEqual({ x: 6, y: 10 });
        expect(r.state.players.h4!.moveUsed).toBe(2);
        // he may jump again (Designer's Commentary, Nov 2026: multiple Jumps, yes) and moves on
        expect(legalActions(r.state, 'home').some(a => a.t === 'pogo')).toBe(true);
        expect(legalActions(r.state, 'home').some(a => a.t === 'step')).toBe(true);
    });

    it('over an occupied square, onto an empty one only', () => {
        const r = act(pogo(), { t: 'activate', player: 'h4', as: 'move' });
        const to = legalActions(r.state, 'home').flatMap(a => (a.t === 'pogo' ? [a.to] : []));
        expect(to).toContainEqual({ x: 4, y: 10 });
        expect(to).not.toContainEqual({ x: 5, y: 10 });           // Jorgen stands there
    });

    it('a failed jump: he lands in a heap in the square, knocked down, a turnover', () => {
        let r = act(pogo(s => { s.rerolls.home = 0; }), { t: 'activate', player: 'h4', as: 'move' });
        r = act(r.state, { t: 'pogo', to: { x: 6, y: 10 } }, [2, 1, 1]);
        expect(r.state.players.h4!.at).toEqual({ x: 6, y: 10 });
        expect(r.state.players.h4!.state).toBe('prone');
        expect(evs(r, 'turnover')).toHaveLength(1);
    });

    it('beyond his MA: a rush for each square past it first', () => {
        let r = act(pogo(), { t: 'activate', player: 'h4', as: 'move' });
        r.state.players.h4!.moveUsed = 7;
        r = act(r.state, { t: 'pogo', to: { x: 6, y: 10 } }, [2, 3]);
        expect(evs(r, 'roll').map(e => e.test)).toEqual(['rush', 'jump']);
        expect(r.state.players.h4!.moveUsed).toBe(9);
        const tired = act(pogo(), { t: 'activate', player: 'h4', as: 'move' }).state;
        tired.players.h4!.moveUsed = 9;                         // MA 8 + 2 rushes: only one square left
        expect(legalActions(tired, 'home').some(a => a.t === 'pogo')).toBe(false);
    });
});

describe('Pro on block dice', () => {
    it('is offered next to the team re-roll; a 3+ re-rolls that one die, a 2 leaves the dice as they are', () => {
        const r = block(scene(give('h2', 'Pro')), [1]);
        expect(legalActions(r.state, 'home')).toContainEqual({ t: 'rerollDie', skill: 'Pro', i: 0 });
        const ok = act(r.state, { t: 'rerollDie', skill: 'Pro', i: 0 }, [3, 6]);
        expect((ok.state.stack.at(-1) as { dice: string[] }).dice).toEqual(['POW']);
        expect(ok.state.players.h2!.usedPro).toBe(true);
        const no = act(r.state, { t: 'rerollDie', skill: 'Pro', i: 0 }, [2]);
        expect((no.state.stack.at(-1) as { dice: string[] }).dice).toEqual(['ATT_DOWN']);
        expect(legalActions(no.state, 'home').some(a => a.t === 'rerollDie' || a.t === 'reroll')).toBe(false);
    });
});
