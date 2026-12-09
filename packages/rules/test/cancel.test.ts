// Taking back a declared action while nothing has happened in it.
import { describe, expect, it } from 'vitest';
import { apply, legalActions, newMatch, type Action, type MatchState } from '../src/index.js';
import { setup } from './fixtures.js';

const act = (s: MatchState, a: Action, forced: number[] = []) => apply(s, 'home', a, forced);
const can = (s: MatchState, a: Action) => legalActions(s, 'home').some(x => JSON.stringify(x) === JSON.stringify(a));
const CANCEL: Action = { t: 'cancelActivation' };

/** Home to move: Jorgen (h2) at (5,10) beside Grukk (a2) at (5,9); Lukas (h5) holds the ball at (2,12); nobody else. */
function scene(arrange?: (s: MatchState) => void) {
    const { state } = newMatch(setup('cancel', m => { m.ruleset = 'bb7'; }), [1], { quickStart: true });
    for (const p of Object.values(state.players)) { p.at = null; p.state = 'reserve'; }
    Object.assign(state.players.h2!, { at: { x: 5, y: 10 }, state: 'standing' });
    Object.assign(state.players.a2!, { at: { x: 5, y: 9 }, state: 'standing' });
    Object.assign(state.players.h5!, { at: { x: 2, y: 12 }, state: 'standing' });
    state.ball = { at: { x: 2, y: 12 }, carrier: 'h5' };
    arrange?.(state);
    return state;
}

describe('cancelling a declared action', () => {
    it('a Blitz taken back: the player may act again and the Blitz is free for the turn', () => {
        let r = act(scene(), { t: 'activate', player: 'h2', as: 'blitz' });
        expect(r.state.used.blitz).toBe(true);
        expect(can(r.state, CANCEL)).toBe(true);
        r = act(r.state, CANCEL);
        expect(r.events).toEqual([{ e: 'cancelActivation', player: 'h2', as: 'blitz' }]);
        expect(r.state.used.blitz).toBe(false);
        expect(r.state.players.h2!.acted).toBe(false);
        expect(r.state.stack.at(-1)!.kind).toBe('turn');
        expect(can(r.state, { t: 'activate', player: 'h5', as: 'blitz' })).toBe(true);
        expect(can(r.state, { t: 'activate', player: 'h2', as: 'block' })).toBe(true);
    });

    it('a Pass taken back frees the Pass', () => {
        let r = act(scene(), { t: 'activate', player: 'h5', as: 'pass' });
        r = act(r.state, CANCEL);
        expect(r.state.used.pass).toBe(false);
        expect(r.state.players.h5!.acted).toBe(false);
    });

    it('not once he has moved a square', () => {
        let r = act(scene(), { t: 'activate', player: 'h5', as: 'pass' });
        r = act(r.state, { t: 'step', to: { x: 2, y: 13 } });
        expect(can(r.state, CANCEL)).toBe(false);
    });

    it('not once the block is thrown', () => {
        let r = act(scene(), { t: 'activate', player: 'h2', as: 'block' });
        expect(can(r.state, CANCEL)).toBe(true);
        r = act(r.state, { t: 'block', target: 'a2' }, [3]);   // one die: a push
        expect(can(r.state, CANCEL)).toBe(false);
    });

    it('not once he has stood up', () => {
        const r = act(scene(s => { s.players.h2!.state = 'prone'; }), { t: 'activate', player: 'h2', as: 'blitz' });
        expect(r.events.some(e => e.e === 'standUp')).toBe(true);
        expect(can(r.state, CANCEL)).toBe(false);
    });

    it('not after a Bone Head roll, even a good one', () => {
        const r = act(scene(s => { s.players.h2!.skills.push('Bone Head'); }), { t: 'activate', player: 'h2', as: 'blitz' }, [5]);
        expect(r.events.some(e => e.e === 'roll' && e.test === 'trait')).toBe(true);
        expect(can(r.state, CANCEL)).toBe(false);
    });

    it('a player still distracted from last turn stays so if he takes it back', () => {
        let r = act(scene(s => { s.players.h2!.distracted = true; }), { t: 'activate', player: 'h2', as: 'move' });
        expect(r.state.players.h2!.distracted).toBe(false);
        r = act(r.state, CANCEL);
        expect(r.state.players.h2!.distracted).toBe(true);
    });

    it('a match paused right after the declaration survives a JSON round-trip and can still be cancelled', () => {
        const r = act(scene(), { t: 'activate', player: 'h2', as: 'blitz' });
        const back = JSON.parse(JSON.stringify(r.state)) as MatchState;
        expect(act(back, CANCEL).state.used.blitz).toBe(false);
    });
});
