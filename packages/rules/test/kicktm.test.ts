import { describe, expect, it } from 'vitest';
import {
    apply, legalActions, newMatch,
    type Action, type Coach, type MatchSetup, type MatchState,
} from '../src/index.js';
import { setup } from './fixtures.js';

const HOME_FIRST = [1];
const act = (s: MatchState, c: Coach, a: Action, forced: number[] = []) => apply(s, c, a, forced);

/** Test-only shortcut: start a match, then rearrange it. */
function game(patch?: (m: MatchSetup) => void, arrange?: (s: MatchState) => void) {
    const { state } = newMatch(setup('ktm', patch), HOME_FIRST, { quickStart: true });
    arrange?.(state);
    return state;
}

// Kick Team-mate (BB2025): Otto (h7, PA 4+) kicks; Kurt (h4, Right Stuff, Stunty) stands next to him.
// Ulf (h8) has Throw Team-Mate and Max (h6) Right Stuff, for the team's separate Throw Team-mate.
const ktmSetup = (m: MatchSetup) => {
    m.home.players[6]!.skills = ['Kick Team-Mate']; m.home.players[6]!.pa = 4;
    m.home.players[3]!.skills = ['Right Stuff', 'Stunty'];
    m.home.players[7]!.skills = ['Throw Team-Mate'];
    m.home.players[5]!.skills = ['Right Stuff'];
};
const arrange = (s: MatchState) => {
    s.players.h4!.at = { x: 4, y: 14 };
    s.players.h8!.at = { x: 8, y: 14 }; s.players.h8!.state = 'standing'; s.players.h6!.at = { x: 9, y: 14 };   // Ulf off the bench
    s.ball = { at: { x: 0, y: 19 }, carrier: null };
};

describe('kick team-mate', () => {
    it('is its own once-a-turn action, apart from the Throw Team-mate, and kicks like a throw', () => {
        let s = game(ktmSetup, arrange);
        const acts = legalActions(s, 'home');
        expect(acts).toContainEqual({ t: 'activate', player: 'h7', as: 'ktm' });
        expect(acts).not.toContainEqual({ t: 'activate', player: 'h7', as: 'ttm' });
        expect(acts).toContainEqual({ t: 'activate', player: 'h8', as: 'ttm' });
        s = act(s, 'home', { t: 'activate', player: 'h7', as: 'ktm' }).state;
        expect(legalActions(s, 'home')).toContainEqual({ t: 'throwMate', missile: 'h4', to: { x: 5, y: 18 } });
        // as the superb throw in passing.test.ts: 5 vs 4+ (+1 Short) → superb; scatters, then lands on his feet
        const r = act(s, 'home', { t: 'throwMate', missile: 'h4', to: { x: 5, y: 18 } }, [5, 2, 2, 2, 3]);
        expect(r.events.find(e => e.e === 'throwMate')).toMatchObject({ player: 'h7', result: 'superb', kick: true });
        expect(r.state.players.h4!).toMatchObject({ at: { x: 5, y: 15 }, state: 'standing' });
        expect(r.state.used).toMatchObject({ ktm: true, ttm: false });
        const after = legalActions(r.state, 'home');   // the activation ended with the kick
        expect(after).toContainEqual({ t: 'activate', player: 'h8', as: 'ttm' });
        expect(after.some(a => a.t === 'activate' && a.as === 'ktm')).toBe(false);
    });

    it('a fumble: no flight, an Injury Roll for the kicked player with Stunned counting as KO; no turnover without the ball', () => {
        let s = game(ktmSetup, arrange);
        s = act(s, 'home', { t: 'activate', player: 'h7', as: 'ktm' }).state;
        const r = act(s, 'home', { t: 'throwMate', missile: 'h4', to: { x: 5, y: 18 } }, [1, 1, 2]);   // fumble; injury 1+2 = stunned → KO
        expect(r.events.find(e => e.e === 'throwMate')).toMatchObject({ result: 'fumble', kick: true });
        expect(r.events.find(e => e.e === 'injury')).toMatchObject({ player: 'h4', dice: [1, 2], result: 'ko' });
        expect(r.events.some(e => e.e === 'scatter' || e.e === 'crashLanding')).toBe(false);
        expect(r.state.players.h4!).toMatchObject({ at: null, state: 'ko' });
        expect(r.state.turnover).toBe(false);
    });

    it('a fumbled kick of the ball carrier: the ball bounces from his square and it is a turnover', () => {
        let s = game(ktmSetup, st => { arrange(st); st.ball = { at: { x: 4, y: 14 }, carrier: 'h4' }; });
        s = act(s, 'home', { t: 'activate', player: 'h7', as: 'ktm' }).state;
        const r = act(s, 'home', { t: 'throwMate', missile: 'h4', to: { x: 5, y: 18 } }, [1, 6, 5, 2]);   // fumble; injury 11: casualty; bounce
        expect(r.events.find(e => e.e === 'injury')).toMatchObject({ player: 'h4', result: 'cas' });
        expect(r.events.find(e => e.e === 'ballBounce')).toBeTruthy();
        expect(r.state.ball.carrier).toBeNull();
        expect(r.state.players.h4!.at).toBeNull();
        expect(r.events.find(e => e.e === 'turnover')).toMatchObject({ reason: 'Kurt lost the ball' });
    });

    it('cancelling it frees the Kick Team-mate again', () => {
        let s = game(ktmSetup, arrange);
        s = act(s, 'home', { t: 'activate', player: 'h7', as: 'ktm' }).state;
        expect(s.used.ktm).toBe(true);
        s = act(s, 'home', { t: 'cancelActivation' }).state;
        expect(s.used.ktm).toBe(false);
        expect(legalActions(s, 'home')).toContainEqual({ t: 'activate', player: 'h7', as: 'ktm' });
    });
});
