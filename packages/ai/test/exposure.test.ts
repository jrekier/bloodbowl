// ballExposure: what they can do to our carrier on their turn.
import { describe, expect, it } from 'vitest';
import { newMatch, type MatchState, type Sq } from '@bb/rules';
import { setup } from '../../rules/test/fixtures.js';
import { ballExposure } from '../src/index.js';

function scene(at: Record<string, Sq>, carrier: string): MatchState {
    const { state } = newMatch(setup(), [1], { quickStart: true });
    for (const p of Object.values(state.players)) { p.at = at[p.id] ?? null; p.state = p.at ? 'standing' : 'reserve'; }
    state.ball = { ...state.ball, at: at[carrier]!, carrier };
    return state;
}

describe('ball exposure', () => {
    it('nobody can reach him: safe', () => {
        expect(ballExposure(scene({ h5: { x: 5, y: 3 }, a1: { x: 5, y: 17 } }, 'h5'), 'h5').p).toBe(0);
    });

    it('alone with their blitzer in reach: a real chance of losing it', () => {
        const x = ballExposure(scene({ h5: { x: 5, y: 10 }, a2: { x: 5, y: 6 } }, 'h5'), 'h5');
        expect(x.blitz?.id).toBe('a2');
        expect(x.p).toBeGreaterThan(0.3);
    });

    it('a cage round him cuts it, and being marked adds a block on top of the blitz', () => {
        const open = ballExposure(scene({ h5: { x: 5, y: 10 }, a2: { x: 5, y: 6 } }, 'h5'), 'h5').p;
        const caged = ballExposure(scene({ h5: { x: 5, y: 10 }, a2: { x: 5, y: 6 }, h1: { x: 4, y: 9 }, h2: { x: 6, y: 9 }, h3: { x: 4, y: 11 }, h6: { x: 6, y: 11 } }, 'h5'), 'h5').p;
        expect(caged).toBeLessThan(open / 2);
        const marked = ballExposure(scene({ h5: { x: 5, y: 10 }, a2: { x: 5, y: 6 }, a1: { x: 5, y: 11 } }, 'h5'), 'h5');
        expect(marked.blockers).toBe(1);
        expect(marked.p).toBeGreaterThan(open);
    });
});
