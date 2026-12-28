// Throw Team-mate: the odds the coach works with against the engine's own dice, and when he does it.
import { describe, expect, it } from 'vitest';
import { apply, legalActions, newMatch, type MatchState, type Sq } from '@bb/rules';
import { setup } from '../../rules/test/fixtures.js';
import { Bot } from '../src/index.js';
import { bestThrow, flight, runsIn } from '../src/throwmate.js';

/** Home to move, attacking row 0: h8 throws (a Troll), h4 is thrown (a Goblin), who has the ball. */
function scene(at: Record<string, Sq>, patch?: (s: MatchState) => void): MatchState {
    const { state } = newMatch(setup(), [1], { quickStart: true });
    for (const p of Object.values(state.players)) { p.at = at[p.id] ?? null; p.state = p.at ? 'standing' : 'reserve'; p.skills = []; p.ma = 6; p.st = 3; p.ag = 3; }
    Object.assign(state.players.h8!, { ma: 4, st: 5, ag: 5, pa: 5, skills: ['Throw Team-Mate', 'Always Hungry', 'Really Stupid'] });
    Object.assign(state.players.h4!, { ma: 6, st: 2, ag: 3, skills: ['Right Stuff', 'Dodge', 'Stunty'] });
    state.ball = { ...state.ball, at: at.h4!, carrier: 'h4' };
    state.rerolls = { home: 0, away: 0 };
    patch?.(state);
    return state;
}
const spin = (s: MatchState, n: number): MatchState => ({ ...s, rng: [Math.imul(n + 1, 2654435761) >>> 0, Math.imul(n + 1, 3266489917) >>> 0, Math.imul(n + 1, 668265263) >>> 0, 1] });

describe('throw team-mate', () => {
    for (const rerolls of [0, 1]) it(`the odds of the flight are the engine's (${rerolls} re-rolls)`, () => {
        const s = scene({ h8: { x: 5, y: 12 }, h4: { x: 5, y: 11 }, h1: { x: 6, y: 12 }, a1: { x: 5, y: 7 }, a2: { x: 2, y: 6 } }, st => { st.rerolls.home = rerolls; });
        const to = { x: 4, y: 7 }, f = flight(s, s.players.h8!, s.players.h4!, to);
        const up = f.lands.reduce((a, l) => a + l.up, 0), down = f.lands.reduce((a, l) => a + l.down, 0);
        expect(up + down + f.gone).toBeCloseTo(1, 6);
        let stood = 0, n = 0;
        for (let i = 0; i < 4000; i++) {
            let st = apply(spin(s, i), 'home', { t: 'activate', player: 'h8', as: 'ttm' }).state, thrown = false;
            for (let k = 0; k < 40 && st.active === 'home' && !(thrown && !st.stack.some(z => z.kind === 'ttm' || z.kind === 'roll' || z.kind === 'activation')); k++) {
                const acts = legalActions(st, 'home');
                const a = acts.find(x => x.t === 'throwMate' && x.to.x === to.x && x.to.y === to.y) ?? acts.find(x => x.t === 'reroll' && x.use === (st.stack.some(z => z.kind === 'roll' && z.test === 'landing'))) ?? acts.find(x => x.t === 'endActivation');
                if (!a) break;
                const r = apply(st, 'home', a);
                if (a.t === 'throwMate') thrown = true;
                st = r.state;
            }
            if (!thrown) continue;                  // (Really Stupid said no)
            n++;
            if (st.players.h4!.state === 'standing' && st.ball.carrier === 'h4') stood++;
        }
        expect(n).toBeGreaterThan(2500);

        expect(Math.abs(stood / n - up)).toBeLessThan(0.03);
    }, 60_000);

    it('last turn of the half, thirteen rows out: the Goblin with the ball is thrown', () => {
        const s = scene({ h8: { x: 5, y: 13 }, h4: { x: 5, y: 12 }, h1: { x: 6, y: 13 }, a1: { x: 1, y: 9 } }, st => { st.turn.home = 6; st.turn.away = 5; st.rerolls.home = 1; });
        const best = bestThrow(s, s.players.h8!, s.players.h4!, runsIn(s, s.players.h4!, true))[0]!;
        expect(best.p).toBeGreaterThan(0.2);
        expect(new Bot('home', 1).decide(s)).toMatchObject({ t: 'activate', player: 'h8', as: 'ttm' });
    });

    it('nobody is thrown when the ball can simply be walked in', () => {
        const s = scene({ h8: { x: 5, y: 6 }, h4: { x: 5, y: 5 }, a1: { x: 1, y: 12 } });
        expect(new Bot('home', 1).decide(s)).toMatchObject({ player: 'h4', as: 'move' });
    });
});
