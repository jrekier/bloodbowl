// Grab (BB2025): on a Block Action the blocker's coach may push the target into any free square next to him; and
// against a Grab player the target can't Side Step (in a Blitz too, per the Nov 2026 commentary). Dice forced.
// Block dice: 1 Player Down, 2 Both Down, 3–4 Push, 5 Stumble, 6 POW.
import { describe, expect, it } from 'vitest';
import { apply, legalActions, newMatch, type Action, type Coach, type GameEvent, type MatchState } from '../src/index.js';
import { setup } from './fixtures.js';

const act = (s: MatchState, a: Action, forced: number[] = [], c: Coach = 'home') => apply(s, c, a, forced);
const evs = <K extends GameEvent['e']>(r: { events: GameEvent[] }, k: K) => r.events.filter(e => e.e === k) as Extract<GameEvent, { e: K }>[];

/** Home to move: Jorgen (h2) at (5,10) facing Ugroth (a2) at (5,9). */
function scene(arrange?: (s: MatchState) => void) {
    const { state } = newMatch(setup('grab', m => { m.ruleset = 'bb7'; }), [1], { quickStart: true });
    for (const p of Object.values(state.players)) { p.at = null; p.state = 'reserve'; }
    for (const [id, q] of Object.entries({ h2: { x: 5, y: 10 }, a2: { x: 5, y: 9 } })) Object.assign(state.players[id]!, { at: q, state: 'standing' });
    state.ball = { at: { x: 0, y: 0 }, carrier: null };
    state.rerolls = { home: 0, away: 0 };
    arrange?.(state);
    return state;
}
const grab = (s: MatchState) => { s.players.h2!.skills.push('Grab'); };
/** Declare, block with a Push, take the die: the push's squares. */
function pushOn(s: MatchState, as: 'block' | 'blitz') {
    let r = act(s, { t: 'activate', player: 'h2', as });
    r = act(r.state, { t: 'block', target: 'a2' }, [3]);
    if (legalActions(r.state, 'home').some(a => a.t === 'chooseDie')) r = act(r.state, { t: 'chooseDie', i: 0 });
    return r;
}
const squares = (s: MatchState, c: Coach) => legalActions(s, c).flatMap(a => (a.t === 'pushTo' ? [a.to] : []));

describe('Grab', () => {
    it('on a Block: any free square next to the target, as well as the usual three', () => {
        const r = pushOn(scene(grab), 'block');
        const to = squares(r.state, 'home');
        expect(to).toEqual(expect.arrayContaining([{ x: 4, y: 8 }, { x: 5, y: 8 }, { x: 6, y: 8 }, { x: 4, y: 9 }, { x: 6, y: 9 }, { x: 4, y: 10 }, { x: 6, y: 10 }]));
        expect(to).toHaveLength(7);
        const p = act(r.state, { t: 'pushTo', to: { x: 4, y: 10 } });
        expect(p.state.players.a2!.at).toEqual({ x: 4, y: 10 });
    });

    it('not on a Blitz: the usual three', () => {
        const r = pushOn(scene(grab), 'blitz');
        expect(squares(r.state, 'home')).toHaveLength(3);
    });

    it('without Grab: the usual three', () => {
        expect(squares(pushOn(scene(), 'block').state, 'home')).toHaveLength(3);
    });

    it('the target can\'t Side Step a Grab player — not even in a Blitz', () => {
        const sidestep = (st: MatchState) => { st.players.a2!.skills.push('Side Step'); };
        const plain = pushOn(scene(sidestep), 'block');
        expect(evs(plain, 'skill').some(e => e.skill === 'Side Step')).toBe(true);
        expect(squares(plain.state, 'away').length).toBeGreaterThan(0);          // his coach picks
        for (const as of ['block', 'blitz'] as const) {
            const r = pushOn(scene(st => { grab(st); sidestep(st); }), as);
            expect(evs(r, 'skill').some(e => e.skill === 'Side Step')).toBe(false);
            expect(squares(r.state, 'home').length).toBeGreaterThan(0);
        }
    });
});
