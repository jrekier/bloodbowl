// BB2025 Secure the Ball (Core Rules p.59), in Sevens and Classic; v1 replays don't have it.
import { describe, expect, it } from 'vitest';
import { apply, legalActions, moveOptions, newMatch, type Action, type Coach, type MatchSetup, type MatchState } from '../src/index.js';
import { setup } from './fixtures.js';

const act = (s: MatchState, a: Action, forced: number[] = [], c: Coach = 'home') => apply(s, c, a, forced);
/** Quick start, home to move: h7 (Ulf) at (5,14) next to the loose ball at (5,15); the nearest opponents six rows off. */
const quick = (patch?: (m: MatchSetup) => void, ruleset: MatchSetup['ruleset'] = 'bb7') =>
    newMatch(setup('skills', m => { m.ruleset = ruleset; patch?.(m); }), [1], { quickStart: true }).state;
const top = (s: MatchState) => s.stack[s.stack.length - 1]!;
const offered = (s: MatchState, id = 'h7') => legalActions(s, 'home').some(a => a.t === 'activate' && a.player === id && a.as === 'secure');
const SECURE: Action = { t: 'activate', player: 'h7', as: 'secure' };
const ONTO: Action = { t: 'step', to: { x: 5, y: 15 } };

describe('Secure the Ball', () => {
    it('is on offer in Sevens and Classic, not in v1 replays', () => {
        expect(offered(quick())).toBe(true);
        expect(offered(quick(undefined, 'bb7-v1'))).toBe(false);
    });

    it('a flat 2+ whatever his Agility; then his activation ends on the ball', () => {
        const s = quick(m => { m.home.players[6]!.ag = 6; });
        const r = act(act(s, SECURE).state, ONTO, [2]);
        expect(r.events.find(e => e.e === 'roll')).toMatchObject({ test: 'pickup', target: 2, mod: 0, die: 2, ok: true, secure: true });
        expect(r.state.ball.carrier).toBe('h7');
        expect(top(r.state).kind).toBe('turn');                        // no more moving: the activation is over
        expect(r.state.players.h7!.acted).toBe(true);
        expect(r.state.turnover).toBe(false);
    });

    it('a 1: turnover and the ball bounces; Sure Hands may not re-roll it', () => {
        const s = quick(m => { m.home.players[6]!.skills = ['Sure Hands']; m.home.rerolls = 0; });
        const r = act(act(s, SECURE).state, ONTO, [1, 3]);
        expect(r.events.some(e => e.e === 'skill' && e.skill === 'Sure Hands')).toBe(false);
        expect(r.events.filter(e => e.e === 'roll').length).toBe(1);
        expect(r.events.find(e => e.e === 'turnover')).toMatchObject({ reason: 'failed pick-up' });
        expect(r.state.ball.carrier).toBeNull();
    });

    it('a team re-roll may', () => {
        const s = quick();
        let r = act(act(s, SECURE).state, ONTO, [1]);
        expect(top(r.state)).toMatchObject({ kind: 'roll', offer: 'team' });
        r = act(r.state, { t: 'reroll', use: true }, [2]);
        expect(r.state.ball.carrier).toBe('h7');
        expect(r.state.rerolls.home).toBe(1);
    });

    it('he must finish on the ball: stopping short is a turnover', () => {
        const s = quick();
        let r = act(act(s, SECURE).state, { t: 'step', to: { x: 4, y: 14 } });
        r = act(r.state, { t: 'endActivation' });
        expect(r.events.find(e => e.e === 'turnover')).toMatchObject({ reason: 'did not reach the ball to secure it' });
    });

    it('once a turn; taking the declaration back frees it again', () => {
        const s = quick();
        let r = act(s, SECURE);
        r = act(r.state, { t: 'cancelActivation' });
        expect(offered(r.state)).toBe(true);
        r = act(act(r.state, SECURE).state, { t: 'step', to: { x: 4, y: 14 } });
        expect(r.state.used.secure).toBe(true);
    });

    it('not with a Standing, non-Distracted opponent within 2 squares of the ball', () => {
        const near = (st: (s: MatchState) => void) => { const s = quick(); s.players.a1!.at = { x: 3, y: 13 }; st(s); return s; };
        expect(offered(near(() => {}))).toBe(false);                                   // two squares off, diagonally
        expect(offered(near(s => { s.players.a1!.state = 'prone'; }))).toBe(true);
        expect(offered(near(s => { s.players.a1!.distracted = true; }))).toBe(true);
        expect(offered(near(s => { s.players.a1!.at = { x: 2, y: 13 }; }))).toBe(true);   // three off
    });

    it('not for a Big Guy, an Unsteady player or one with No Ball; a journeyman (Loner from the hire) may', () => {
        for (const sk of ['Loner', 'Unsteady', 'No Ball'])
            expect(offered(quick(m => { m.home.players[6]!.skills = [sk]; })), sk).toBe(false);
        const s = quick(m => { m.home.players[6]!.skills = ['Loner']; });
        s.players.h7!.journeyman = true;
        expect(offered(s)).toBe(true);
    });

    it('not for the Big Guys without Loner either (match rules 4); older matches replay as they were', () => {
        const as = (position: string, rules: number) => { const s = quick(m => { m.rules = rules; }); s.players.h7!.position = position; return offered(s); };
        for (const big of ['Tomb Guardian', 'Mummy', 'Trained Troll', 'Altern Forest Treeman', 'Ogre Blocker', 'Ogre Runt Punter', 'Pump Wagon']) {
            expect(as(big, 4), big).toBe(false);
            expect(as(big, 3), big).toBe(true);
        }
        expect(as('Troll Slayer', 4)).toBe(true);
        expect(as('Gnoblar Lineman', 4)).toBe(true);
    });

    it('not with the ball in someone’s hands', () => {
        const s = quick();
        s.ball = { at: { x: 5, y: 12 }, carrier: 'h5' };
        expect(offered(s)).toBe(false);
    });

    it('the route planner prices the 2+ and stops him on the ball', () => {
        const s = quick(m => { m.home.players[6]!.ag = 5; m.home.rerolls = 0; });
        const plain = moveOptions(s, 'h7')['5,15']!, secure = moveOptions(s, 'h7', { secure: true })['5,15']!;
        expect(plain.p).toBeCloseTo(2 / 6);
        expect(secure.p).toBeCloseTo(5 / 6);
        expect(moveOptions(s, 'h7', { secure: true })['5,16']?.path.some(q => q.x === 5 && q.y === 15) ?? false).toBe(false);
    });
});
