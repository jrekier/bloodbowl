// Who may intercept, and at what odds (BB2025, match rules 4).
import { describe, expect, it } from 'vitest';
import { apply, interceptChance, interceptors, jumpMod, newMatch, type MatchState } from '../src/index.js';
import { setup } from './fixtures.js';

/** Lukas (h5) at (5,14) throws to (5,8); Grukk (a1, AG 3) stands under it at (5,11). */
function scene(rules: number, arrange?: (s: MatchState) => void): MatchState {
    const { state } = newMatch(setup('intercept', m => { m.ruleset = 'bb7'; m.rules = rules; }), [1], { quickStart: true });
    for (const p of Object.values(state.players)) { p.at = null; p.state = 'reserve'; }
    for (const [id, q] of Object.entries({ h5: { x: 5, y: 14 }, a1: { x: 5, y: 11 } })) Object.assign(state.players[id]!, { at: q, state: 'standing' });
    state.ball = { at: { x: 5, y: 14 }, carrier: 'h5' };
    arrange?.(state);
    return state;
}
const to = { x: 5, y: 8 };

describe('Interceptions', () => {
    it('a Distracted player may not try (match rules 4); older matches replay as they were', () => {
        expect(interceptors(scene(4), 'h5', to)).toEqual(['a1']);
        expect(interceptors(scene(4, s => { s.players.a1!.distracted = true; }), 'h5', to)).toEqual([]);
        expect(interceptors(scene(3, s => { s.players.a1!.distracted = true; }), 'h5', to)).toEqual(['a1']);
    });

    it('Very Long Legs: +2 (match rules 4), never better than 2+; the roll uses it', () => {
        const legs = (ag: number) => (s: MatchState) => { Object.assign(s.players.a1!, { ag, skills: ['Very Long Legs'] }); };
        expect(interceptChance(scene(4), 'a1', true).target).toBe(6);
        expect(interceptChance(scene(4, legs(3)), 'a1', true).target).toBe(4);         // 3+, −3, +2
        expect(interceptChance(scene(4, legs(3)), 'a1', false).target).toBe(3);
        expect(interceptChance(scene(4, legs(1)), 'a1', false).target).toBe(2);
        expect(interceptChance(scene(3, legs(3)), 'a1', true).target).toBe(6);
        let r = apply(scene(4, legs(3)), 'home', { t: 'activate', player: 'h5', as: 'pass' });
        r = apply(r.state, 'home', { t: 'throw', to }, [6]);
        r = apply(r.state, 'away', { t: 'intercept', player: 'a1' }, [4]);
        expect(r.events.find(e => e.e === 'intercept')).toMatchObject({ target: 4, die: 4, ok: true });
        expect(r.state.ball.carrier).toBe('a1');
    });

    it('Very Long Legs: +1 to a Jump or a Leap, on top of what Leap takes off', () => {
        const mod = (rules: number, ...skills: string[]) => {
            const s = scene(rules, x => { x.players.h5!.skills = skills; Object.assign(x.players.a2!, { at: { x: 6, y: 11 }, state: 'standing' }); });
            return jumpMod(s, s.players.h5!, { x: 5, y: 14 }, { x: 5, y: 12 });       // landing next to two opponents
        };
        expect(mod(4)).toBe(-2);
        expect(mod(4, 'Leap')).toBe(-1);
        expect(mod(4, 'Very Long Legs')).toBe(-1);
        expect(mod(4, 'Leap', 'Very Long Legs')).toBe(0);
        expect(mod(3, 'Leap', 'Very Long Legs')).toBe(-1);
    });
});
