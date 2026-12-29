// The planner's approach square for a blitz, a foul or a hand-off: not just the likeliest route,
// but the square that makes the action best and leaves him least exposed.
import { describe, expect, it } from 'vitest';
import { apply, legalActions, bestApproach, blockDice, moveOptions, newMatch, type MatchState } from '../src/index.js';
import { setup } from './fixtures.js';

/** An empty pitch but for the players named, at the squares given. */
function scene(place: Record<string, [number, number]>): MatchState {
    const { state } = newMatch(setup('approach', m => { m.ruleset = 'bb7'; }), [1], { quickStart: true });
    for (const p of Object.values(state.players)) { p.at = null; p.state = 'reserve'; }
    for (const [id, [x, y]] of Object.entries(place)) Object.assign(state.players[id]!, { at: { x, y }, state: 'standing' });
    return state;
}

describe('bestApproach', () => {
    it('blitz: a step further for the square where his team-mate cannot assist him (2D instead of 1D)', () => {
        // Jorgen (h2, ST 3, Block) at (5,14) blitzes Grukk (a1, ST 3) at (5,10). Drukk (a3) stands at (3,11):
        // from (4,11) or (4,10) Drukk would be right there to assist Grukk. Aldo (h1) at (6,9) helps from the right.
        const s = scene({ h2: [5, 14], a1: [5, 10], a3: [3, 11], h1: [6, 9] });
        const opts = moveOptions(s, 'h2');
        const app = bestApproach(s, 'h2', 'a1', 'blitz', opts)!;
        expect(app).not.toBeNull();
        expect(app.dice).toEqual({ n: 2, chooser: 'home' });
        // the old choice (likeliest, then shortest) could end next to Drukk; ours doesn't
        expect(Math.max(Math.abs(app.option.to.x - 3), Math.abs(app.option.to.y - 11))).toBeGreaterThan(1);
        const moved = { ...s, players: { ...s.players, h2: { ...s.players.h2!, at: app.option.to } } };
        expect(blockDice(moved, 'h2', 'a1').n).toBe(2);
    });

    it('hand-off: the square next to the receiver that the fewest opponents mark', () => {
        // Lukas (h5) carries at (5,15) to Kurt (h4) at (5,11); Bolg (a6) lurks at (3,11).
        const s = scene({ h5: [5, 15], h4: [5, 11], a6: [3, 11] });
        s.ball = { at: { x: 5, y: 15 }, carrier: 'h5' };
        const app = bestApproach(s, 'h5', 'h4', 'handoff')!;
        expect(Math.max(Math.abs(app.option.to.x - 3), Math.abs(app.option.to.y - 11))).toBeGreaterThan(1);
    });

    it('blitz: leaves room for the block (no square that uses up his last move)', () => {
        const s = scene({ h2: [5, 14], a1: [5, 5] });                  // 8 squares away, MA 7 + 2 rushes
        const app = bestApproach(s, 'h2', 'a1', 'blitz');
        if (app) expect(app.option.path.length).toBeLessThan(7 + 2);
    });

    it('blitz: a prone man beside his target gets up and hits him from there', () => {
        // (user, 29 Dec: he got up, dodged away and came back round)
        const s = scene({ h2: [5, 11], a1: [5, 10], a3: [4, 10], h1: [6, 9] });
        s.players.h2!.state = 'prone';
        const app = bestApproach(s, 'h2', 'a1', 'blitz')!;
        expect(app.option).toMatchObject({ to: { x: 5, y: 11 }, path: [], rolls: [], p: 1 });
        expect(app.dice).toEqual(blockDice(s, 'h2', 'a1'));
        const st = apply(s, 'home', { t: 'activate', player: 'h2', as: 'blitz' }).state;
        expect(st.players.h2).toMatchObject({ state: 'standing', at: { x: 5, y: 11 } });
        expect(legalActions(st, 'home')).toContainEqual({ t: 'block', target: 'a1' });
    });
});
