// The Weather Table's effects on play (Core Rules): Sevens and Classic; v1 replays only showed the weather.
import { describe, expect, it } from 'vitest';
import {
    apply, interceptChance, legalActions, moveOptions, newMatch, passDistance, passPreview,
    type Action, type Coach, type GameEvent, type MatchSetup, type MatchState, type Weather,
} from '../src/index.js';
import { startDrive } from '../src/kickoff.js';
import { setup } from './fixtures.js';

const act = (s: MatchState, a: Action, forced: number[] = [], c: Coach = 'home') => apply(s, c, a, forced);
/** Quick start, home to move, in this weather: h7 at (5,14) by the loose ball at (5,15); h2 (5,10) faces a2 (5,9). */
function quick(weather: Weather, ruleset: MatchSetup['ruleset'] = 'bb7', patch?: (m: MatchSetup) => void) {
    const { state } = newMatch(setup('wx', m => { m.ruleset = ruleset; patch?.(m); }), [1], { quickStart: true });
    state.weather = weather;
    return state;
}
const rolls = (r: { events: GameEvent[] }) => r.events.filter((e): e is Extract<GameEvent, { e: 'roll' }> => e.e === 'roll');

describe('Pouring Rain: −1 to pick up, catch and intercept', () => {
    it('a pick-up', () => {
        const r = act(act(quick('Pouring Rain'), { t: 'activate', player: 'h7', as: 'move' }).state, { t: 'step', to: { x: 5, y: 15 } }, [6]);
        expect(rolls(r)[0]).toMatchObject({ test: 'pickup', mod: -1 });
        const dry = act(act(quick('Perfect Conditions'), { t: 'activate', player: 'h7', as: 'move' }).state, { t: 'step', to: { x: 5, y: 15 } }, [6]);
        expect(rolls(dry)[0]).toMatchObject({ test: 'pickup', mod: 0 });
    });

    it('Secure the Ball too (NAF): a 1 or a 2 fails', () => {
        const r = act(act(quick('Pouring Rain'), { t: 'activate', player: 'h7', as: 'secure' }).state, { t: 'step', to: { x: 5, y: 15 } }, [2]);
        expect(rolls(r)[0]).toMatchObject({ test: 'pickup', target: 2, mod: -1, ok: false });
    });

    it('a catch from a hand-off', () => {
        const s = quick('Pouring Rain');
        s.ball = { at: { x: 5, y: 10 }, carrier: 'h2' };
        s.players.h3!.at = { x: 6, y: 11 };
        const r = act(act(s, { t: 'activate', player: 'h2', as: 'handoff' }).state, { t: 'handoff', to: 'h3' }, [6]);
        expect(rolls(r).find(e => e.test === 'catch')).toMatchObject({ mod: -1 });
    });

    it('an interception, and the planner’s odds', () => {
        const s = quick('Pouring Rain'), dry = quick('Perfect Conditions');
        expect(interceptChance(s, 'a5', false)).toEqual({ target: 6, p: 1 / 6 });     // dry: 5+ (AG 3, inaccurate pass)
        expect(interceptChance(dry, 'a5', false).target).toBe(5);
        expect(moveOptions(s, 'h7')['5,15']!.p).toBeLessThan(moveOptions(dry, 'h7')['5,15']!.p);
    });

    it('not in a v1 replay', () => {
        const r = act(act(quick('Pouring Rain', 'bb7-v1'), { t: 'activate', player: 'h7', as: 'move' }).state, { t: 'step', to: { x: 5, y: 15 } }, [6]);
        expect(rolls(r)[0]).toMatchObject({ test: 'pickup', mod: 0 });
    });
});

describe('Very Sunny: −1 to Passing Ability tests', () => {
    it('a pass needs one more', () => {
        const sun = quick('Very Sunny'), dry = quick('Perfect Conditions');
        for (const s of [sun, dry]) s.ball = { at: { x: 5, y: 12 }, carrier: 'h5' };
        expect(passPreview(sun, 'h5', { x: 5, y: 15 }).target).toBe(passPreview(dry, 'h5', { x: 5, y: 15 }).target + 1);
        const r = act(act(sun, { t: 'activate', player: 'h5', as: 'pass' }).state, { t: 'throw', to: { x: 5, y: 15 } }, [6, 6]);
        expect(r.events.find(e => e.e === 'pass')).toMatchObject({ target: passPreview(dry, 'h5', { x: 5, y: 15 }).target + 1 });
    });
});

describe('Blizzard', () => {
    it('a Rush fails on a 2', () => {
        const s = quick('Blizzard', 'bb7', m => { m.home.rerolls = 0; });
        s.players.h7!.ma = 1;
        let r = act(act(s, { t: 'activate', player: 'h7', as: 'move' }).state, { t: 'step', to: { x: 4, y: 14 } });
        r = act(r.state, { t: 'step', to: { x: 3, y: 14 } }, [2, 1, 1]);
        expect(rolls(r)[0]).toMatchObject({ test: 'rush', target: 2, mod: -1, die: 2, ok: false });
        expect(r.events.find(e => e.e === 'turnover')).toMatchObject({ reason: 'failed rush' });
    });

    it('only Quick or Short passes', () => {
        const s = quick('Blizzard');
        s.ball = { at: { x: 5, y: 12 }, carrier: 'h5' };
        const throws = legalActions(act(s, { t: 'activate', player: 'h5', as: 'pass' }).state, 'home').filter(a => a.t === 'throw') as Extract<Action, { t: 'throw' }>[];
        expect(throws.length).toBeGreaterThan(0);
        expect(Math.max(...throws.map(a => passDistance({ x: 5, y: 12 }, a.to)))).toBe(6);
    });
});

describe('Sweltering Heat: at the end of each drive', () => {
    const drive = (s: MatchState, forced: number[]) => { const ctx = { events: [] as GameEvent[], forced }; startDrive(s, ctx, 'home'); return ctx.events; };

    it('one D3; each side loses that many of those who were on the pitch for the next drive, then has them back', () => {
        const s = quick('Sweltering Heat');
        // D3 = 2; home picks the 1st then the 1st of the six left; away the 7th then the 2nd
        const ev = drive(s, [2, 1, 1, 7, 2]);
        expect(ev.find(e => e.e === 'heat')).toMatchObject({ die: 2, players: ['h1', 'h2', 'a7', 'a2'] });
        expect(s.players.h1).toMatchObject({ heat: true, state: 'reserve', at: null });
        // they can't be set up for this drive
        expect(legalActions(s, 'home').some(a => a.t === 'setupMove' && a.player === 'h1')).toBe(false);
        expect(legalActions(s, 'home').some(a => a.t === 'setupMove' && a.player === 'h3')).toBe(true);
        // the drive after, they are back (the pitch is empty now, so nobody new collapses)
        drive(s, []);
        expect(s.players.h1!.heat).toBeUndefined();
    });

    it('nothing in other weather, or in v1', () => {
        for (const s of [quick('Perfect Conditions'), quick('Sweltering Heat', 'bb7-v1')]) {
            expect(drive(s, []).some(e => e.e === 'heat')).toBe(false);
            expect(Object.values(s.players).some(p => p.heat)).toBe(false);
        }
    });
});
