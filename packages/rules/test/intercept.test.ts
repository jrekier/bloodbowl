// Who may intercept, and at what odds (BB2025, match rules 4).
import { describe, expect, it } from 'vitest';
import { interceptors, newMatch, type MatchState } from '../src/index.js';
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
});
