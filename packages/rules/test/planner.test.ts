import { describe, expect, it } from 'vitest';
import { apply, blockDice, moveOptions, newMatch, rollChance, sqKey } from '../src/index.js';
import { setup } from './fixtures.js';

describe('planner', () => {
    it('rollChance follows the 1-fails / 6-passes rule', () => {
        expect(rollChance(3, 0)).toBeCloseTo(4 / 6);
        expect(rollChance(3, -3)).toBeCloseTo(1 / 6);     // only the 6
        expect(rollChance(2, 0)).toBeCloseTo(5 / 6);
        expect(rollChance(1, 5)).toBeCloseTo(5 / 6);      // the 1 still fails
    });

    it('free squares cost nothing, marked starts need a dodge, rush squares are flagged', () => {
        const { state } = newMatch(setup(), [1], { quickStart: true });
        const opts = moveOptions(state, 'h7');            // Otto MA6 at (5,14), unmarked
        expect(opts[sqKey({ x: 5, y: 13 })]).toMatchObject({ p: 1, rush: false, rolls: [] });
        const far = opts[sqKey({ x: 5, y: 19 })]!;        // 5 squares straight back… but (5,15) holds the ball
        expect(far.path.length).toBe(5);
        expect(far.rolls.every(r => r.test !== 'pickup')).toBe(true);   // the safest route goes round the ball
        const rushSq = Object.values(opts).find(o => o.path.length === 7)!;
        expect(rushSq.rush).toBe(true);
        expect(rushSq.rolls).toContainEqual(expect.objectContaining({ test: 'rush', target: 2, p: 5 / 6 }));
        expect(Object.values(opts).every(o => o.path.length <= 8)).toBe(true);   // MA 6 + 2 rushes

        const aldo = moveOptions(state, 'h1');            // (3,10), marked by Grukk (3,9)
        const back = aldo[sqKey({ x: 3, y: 11 })]!;
        expect(back.rolls).toMatchObject([{ test: 'dodge', target: 3, mod: 0 }]);
        expect(back.p).toBeCloseTo(4 / 6);
        expect(back.pReroll).toBeCloseTo(4 / 6 + (2 / 6) * (4 / 6));
    });

    it('Dodge skill is folded into the odds', () => {
        let { state } = newMatch(setup(), [1], { quickStart: true });
        state = apply(state, 'home', { t: 'activate', player: 'h4', as: 'move' }).state;
        state = apply(state, 'home', { t: 'step', to: { x: 2, y: 11 } }).state;
        state = apply(state, 'home', { t: 'step', to: { x: 2, y: 10 } }).state;   // now marked
        const o = moveOptions(state, 'h4')[sqKey({ x: 1, y: 11 })]!;
        const p = 4 / 6;
        expect(o.rolls[0]!.p).toBeCloseTo(p + (1 - p) * p);
    });

    it('blockDice counts strength and assists', () => {
        const { state } = newMatch(setup('b', m => { m.home.players[1]!.st = 4; }), [1], { quickStart: true });
        expect(blockDice(state, 'h2', 'a2')).toEqual({ n: 2, chooser: 'home' });
        expect(blockDice(state, 'h1', 'a1')).toEqual({ n: 1, chooser: 'home' });
    });
});
