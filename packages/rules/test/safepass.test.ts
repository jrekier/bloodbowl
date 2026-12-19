// Safe Pass (BB2025) and the Nov 2026 errata to the Fumbled Pass (a roll below 1 after modifiers fumbles too, for
// matches on rules 3 or later). Dice forced.
import { describe, expect, it } from 'vitest';
import {
    apply, awaiting, newMatch, passPreview, passTarget, RULES_VERSION,
    type Action, type GameEvent, type MatchState,
} from '../src/index.js';
import { setup } from './fixtures.js';

const evs = <K extends GameEvent['e']>(r: { events: GameEvent[] }, k: K) => r.events.filter(e => e.e === k) as Extract<GameEvent, { e: K }>[];

/** Home to move: Lukas (h5, PA 2) holds the ball at (5,14); Kurt (h4) to throw to. No re-rolls, no Pass skill. */
function scene(rules: number, arrange?: (s: MatchState) => void, more: Record<string, { x: number; y: number }> = {}) {
    const { state } = newMatch(setup('safe-pass', m => { m.ruleset = 'bb7'; m.rules = rules; }), [1], { quickStart: true });
    for (const p of Object.values(state.players)) { p.at = null; p.state = 'reserve'; }
    const at = { h5: { x: 5, y: 14 }, h4: { x: 5, y: 10 }, ...more };
    for (const [id, q] of Object.entries(at)) Object.assign(state.players[id]!, { at: q, state: 'standing' });
    state.players.h5!.skills = state.players.h5!.skills.filter(k => k !== 'Pass');
    state.ball = { at: { x: 5, y: 14 }, carrier: 'h5' };
    state.rerolls = { home: 0, away: 0 };
    arrange?.(state);
    return state;
}
const pass = (s: MatchState, to: { x: number; y: number }, dice: number[]) => {
    const r = apply(s, 'home', { t: 'activate', player: 'h5', as: 'pass' } as Action);
    return apply(r.state, 'home', { t: 'throw', to } as Action, dice);
};
const safe = (s: MatchState) => { s.players.h5!.skills.push('Safe Pass'); };

describe('Safe Pass', () => {
    it('a natural 1 is no fumble: he keeps the ball, his activation ends, no turnover', () => {
        const r = pass(scene(RULES_VERSION, safe), { x: 5, y: 10 }, [1]);
        expect(evs(r, 'skill')).toContainEqual(expect.objectContaining({ player: 'h5', skill: 'Safe Pass' }));
        expect(r.state.ball).toMatchObject({ carrier: 'h5' });
        expect(evs(r, 'turnover')).toEqual([]);
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'turn' });
        expect(r.state.players.h5!.acted).toBe(true);
    });

    it('without it, the natural 1 is a fumble and a turnover', () => {
        const r = pass(scene(RULES_VERSION), { x: 5, y: 10 }, [1, 4]);
        expect(evs(r, 'pass')[0]).toMatchObject({ result: 'fumble' });
        expect(evs(r, 'turnover')).toHaveLength(1);
        expect(r.state.ball.carrier).toBeNull();
    });
});

describe('Fumbled Pass: below 1 after modifiers (Nov 2026 errata)', () => {
    // a Long pass (+2) while marked by Grukk (+1): 3 to take off the roll
    const far = { x: 5, y: 6 }, marker = { a1: { x: 6, y: 13 } };
    it('the modifiers come to 3 here', () => {
        expect(passTarget(scene(RULES_VERSION, undefined, marker), 'h5', far).mods).toBe(3);
    });

    it('rules 3: a 3 (3 − 3 = 0) fumbles; a 4 does not', () => {
        expect(evs(pass(scene(3, undefined, marker), far, [3, 4]), 'pass')[0]).toMatchObject({ result: 'fumble' });
        expect(evs(pass(scene(3, undefined, marker), far, [4]), 'pass')[0]).toMatchObject({ result: 'inaccurate' });
    });

    it('matches begun before (rules 2) keep the old way: only a natural 1', () => {
        expect(evs(pass(scene(2, undefined, marker), far, [3]), 'pass')[0]).toMatchObject({ result: 'inaccurate' });
    });

    it('Safe Pass saves only the natural 1, not a roll that is too low', () => {
        const r = pass(scene(3, safe, marker), far, [2, 4]);
        expect(evs(r, 'pass')[0]).toMatchObject({ result: 'fumble' });
        expect(evs(r, 'skill').some(e => e.skill === 'Safe Pass')).toBe(false);
        expect(evs(r, 'turnover')).toHaveLength(1);
    });

    it('the odds shown: 1, 2 or 3 fumble on rules 3 (2 or 3 with Safe Pass), only the 1 on rules 2', () => {
        expect(passPreview(scene(3, undefined, marker), 'h5', far).pFumble).toBeCloseTo(3 / 6);
        expect(passPreview(scene(3, safe, marker), 'h5', far).pFumble).toBeCloseTo(2 / 6);
        expect(passPreview(scene(2, undefined, marker), 'h5', far).pFumble).toBeCloseTo(1 / 6);
    });
});
