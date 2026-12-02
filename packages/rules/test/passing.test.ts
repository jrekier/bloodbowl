import { describe, expect, it } from 'vitest';
import {
    apply, awaiting, legalActions, newMatch, passPreview, ttmPreview,
    type Action, type Coach, type GameEvent, type MatchSetup, type MatchState,
} from '../src/index.js';
import { setup } from './fixtures.js';

const HOME_FIRST = [1];
const kinds = (ev: GameEvent[]) => ev.map(e => e.e);
const act = (s: MatchState, c: Coach, a: Action, forced: number[] = []) => apply(s, c, a, forced);

/** Test-only shortcut: start a match, then rearrange it. */
function game(patch?: (m: MatchSetup) => void, arrange?: (s: MatchState) => void) {
    const { state } = newMatch(setup('pass', patch), HOME_FIRST, { quickStart: true });
    arrange?.(state);
    return state;
}

describe('pass', () => {
    // Lukas (h5, PA 2+, Pass, Sure Hands) at (5,12); Kurt (h4, Catch, Dodge) at (1,12).
    const withBall = (s: MatchState) => { s.ball = { at: { x: 5, y: 12 }, carrier: 'h5' }; };

    it('is declared once per turn and offers every square in range', () => {
        let s = game(undefined, withBall);
        expect(legalActions(s, 'home')).toContainEqual({ t: 'activate', player: 'h5', as: 'pass' });
        s = act(s, 'home', { t: 'activate', player: 'h5', as: 'pass' }).state;
        expect(legalActions(s, 'home')).toContainEqual({ t: 'throw', to: { x: 1, y: 12 } });
        expect(s.used.pass).toBe(true);
    });

    it('accurate throw, clean catch: no turnover', () => {
        let s = game(undefined, withBall);
        expect(passPreview(s, 'h5', { x: 1, y: 12 })).toMatchObject({ dist: 4, range: 'Short', target: 3, receiver: 'h4', interceptors: [] });
        s = act(s, 'home', { t: 'activate', player: 'h5', as: 'pass' }).state;
        const r = act(s, 'home', { t: 'throw', to: { x: 1, y: 12 } }, [4, 3]);
        expect(r.events.find(e => e.e === 'pass')).toMatchObject({ range: 'Short', die: 4, target: 3, result: 'accurate' });
        expect(r.state.ball).toEqual({ at: { x: 1, y: 12 }, carrier: 'h4' });
        expect(r.state.turnover).toBe(false);
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'turn' });
    });

    it('inaccurate: Pass skill and team reroll declined, scatter ×3, lands, turnover', () => {
        let s = game(undefined, withBall);
        s = act(s, 'home', { t: 'activate', player: 'h5', as: 'pass' }).state;
        let r = act(s, 'home', { t: 'throw', to: { x: 5, y: 16 } }, [2]);
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'pass' });
        r = act(r.state, 'home', { t: 'reroll', use: false });                    // Pass skill: no
        expect(awaiting(r.state)?.prompt).toBe('pass');                           // now the team reroll
        r = act(r.state, 'home', { t: 'reroll', use: false }, [2, 2, 2, 5]);      // scatter up ×3, bounce right
        expect(r.events.filter(e => e.e === 'scatter').length).toBe(3);
        expect(r.state.ball).toEqual({ at: { x: 6, y: 13 }, carrier: null });
        expect(kinds(r.events)).toContain('turnover');
        expect(r.state.active).toBe('away');
    });

    it('the Pass skill turns a fumble into a second throw', () => {
        let s = game(undefined, withBall);
        s = act(s, 'home', { t: 'activate', player: 'h5', as: 'pass' }).state;
        let r = act(s, 'home', { t: 'throw', to: { x: 1, y: 12 } }, [1]);
        expect(r.events.find(e => e.e === 'pass')).toMatchObject({ result: 'fumble' });
        r = act(r.state, 'home', { t: 'reroll', use: true }, [5, 4]);
        expect(r.events.find(e => e.e === 'pass')).toMatchObject({ result: 'accurate', reroll: 'Pass' });
        expect(r.state.ball.carrier).toBe('h4');
        expect(r.state.rerolls.home).toBe(2);                                    // team reroll untouched
    });

    it('a fumble without rerolls bounces from the thrower and ends the turn', () => {
        let s = game(m => { m.home.players[4]!.skills = []; m.home.rerolls = 0; }, withBall);
        s = act(s, 'home', { t: 'activate', player: 'h5', as: 'pass' }).state;
        const r = act(s, 'home', { t: 'throw', to: { x: 1, y: 12 } }, [1, 7]);    // bounce d8 = 7 → down
        expect(r.state.ball).toEqual({ at: { x: 5, y: 13 }, carrier: null });
        expect(r.events.find(e => e.e === 'turnover')).toMatchObject({ reason: 'fumbled pass' });
    });

    it('a defender in the corridor may intercept', () => {
        let s = game(undefined, st => { withBall(st); st.players.a1!.at = { x: 3, y: 12 }; });
        expect(passPreview(s, 'h5', { x: 1, y: 12 }).interceptors).toEqual(['a1']);
        s = act(s, 'home', { t: 'activate', player: 'h5', as: 'pass' }).state;
        let r = act(s, 'home', { t: 'throw', to: { x: 1, y: 12 } }, [5]);
        expect(awaiting(r.state)).toEqual({ coach: 'away', prompt: 'pass' });
        expect(legalActions(r.state, 'away')).toEqual([{ t: 'intercept', player: 'a1' }, { t: 'intercept', player: null }]);
        r = act(r.state, 'away', { t: 'intercept', player: 'a1' }, [6]);
        expect(r.events.find(e => e.e === 'intercept')).toMatchObject({ target: 6, ok: true });
        expect(r.state.ball).toEqual({ at: { x: 3, y: 12 }, carrier: 'a1' });
        expect(r.state.active).toBe('away');
    });

    it('declining the interception lets the catch happen', () => {
        let s = game(undefined, st => { withBall(st); st.players.a1!.at = { x: 3, y: 12 }; });
        s = act(s, 'home', { t: 'activate', player: 'h5', as: 'pass' }).state;
        s = act(s, 'home', { t: 'throw', to: { x: 1, y: 12 } }, [5]).state;
        const r = act(s, 'away', { t: 'intercept', player: null }, [6]);
        expect(r.state.ball.carrier).toBe('h4');
    });
});

describe('hand-off', () => {
    it('to an adjacent team-mate, who catches', () => {
        let s = game(undefined, st => { st.players.h7!.at = { x: 5, y: 13 }; st.ball = { at: { x: 5, y: 13 }, carrier: 'h7' }; });
        s = act(s, 'home', { t: 'activate', player: 'h7', as: 'handoff' }).state;
        expect(legalActions(s, 'home')).toContainEqual({ t: 'handoff', to: 'h5' });
        const r = act(s, 'home', { t: 'handoff', to: 'h5' }, [3]);
        expect(r.state.ball).toEqual({ at: { x: 5, y: 12 }, carrier: 'h5' });
        expect(r.state.turnover).toBe(false);
        expect(r.state.used.handoff).toBe(true);
    });

    it('a dropped hand-off is a turnover', () => {
        let s = game(m => { m.home.rerolls = 0; }, st => { st.players.h7!.at = { x: 5, y: 13 }; st.ball = { at: { x: 5, y: 13 }, carrier: 'h7' }; });
        s = act(s, 'home', { t: 'activate', player: 'h7', as: 'handoff' }).state;
        const r = act(s, 'home', { t: 'handoff', to: 'h5' }, [1, 5]);            // drop, bounce right
        expect(r.state.ball).toEqual({ at: { x: 6, y: 12 }, carrier: null });
        expect(r.events.find(e => e.e === 'turnover')).toMatchObject({ reason: 'the ball was lost' });
    });
});

describe('foul', () => {
    const proneGrukk = (s: MatchState) => { s.players.a2!.state = 'prone'; };   // a2 at (5,9), next to Jorgen (5,10)

    it('breaks armour; doubles get the fouler sent off and end the turn', () => {
        let s = game(undefined, proneGrukk);
        s = act(s, 'home', { t: 'activate', player: 'h2', as: 'foul' }).state;
        const r = act(s, 'home', { t: 'foul', target: 'a2' }, [5, 5, 3, 4]);
        expect(r.events.find(e => e.e === 'armour')).toMatchObject({ dice: [5, 5], broken: true });
        expect(r.state.players.a2!.state).toBe('stunned');
        expect(r.state.players.h2!).toMatchObject({ state: 'sentOff', at: null });
        expect(r.events.find(e => e.e === 'turnover')).toMatchObject({ reason: 'the referee spotted the foul' });
    });

    it('assists and Dirty Player add to the armour roll', () => {
        // Aldo moves next to Grukk (with Snaga's neighbour out of the way) to give an unmarked assist.
        let s = game(m => { m.home.players[1]!.skills = ['Dirty Player']; },
            st => { proneGrukk(st); st.players.a1!.at = { x: 0, y: 0 }; st.players.h1!.at = { x: 4, y: 10 }; });
        s = act(s, 'home', { t: 'activate', player: 'h2', as: 'foul' }).state;
        const r = act(s, 'home', { t: 'foul', target: 'a2' }, [5, 3, 2, 3]);
        // 5+3 = 8, +1 assist = 9, +1 Dirty Player = 10 → breaks AV 10
        expect(r.events.find(e => e.e === 'armour')).toMatchObject({ dice: [5, 3], mod: 2, broken: true });
        expect(r.state.players.h2!.state).toBe('standing');
        expect(r.state.turnover).toBe(false);
    });
});

describe('throw team-mate', () => {
    // Otto (h7) at (5,14) gets Throw Team-Mate (PA 4+); Kurt (h4) gets Right Stuff and stands next to him.
    const ttmSetup = (m: MatchSetup) => {
        m.home.players[6]!.skills = ['Throw Team-Mate']; m.home.players[6]!.pa = 4;
        m.home.players[3]!.skills = ['Right Stuff', 'Stunty'];
    };
    const arrange = (s: MatchState) => { s.players.h4!.at = { x: 4, y: 14 }; s.ball = { at: { x: 0, y: 19 }, carrier: null }; };

    it('superb throw, scatter, safe landing', () => {
        let s = game(ttmSetup, arrange);
        expect(legalActions(s, 'home')).toContainEqual({ t: 'activate', player: 'h7', as: 'ttm' });
        expect(ttmPreview(s, 'h7', { x: 5, y: 18 })).toMatchObject({ dist: 4, range: 'Short', target: 5 });
        s = act(s, 'home', { t: 'activate', player: 'h7', as: 'ttm' }).state;
        const r = act(s, 'home', { t: 'throwMate', missile: 'h4', to: { x: 5, y: 18 } }, [5, 2, 2, 2, 3]);
        expect(r.events.find(e => e.e === 'throwMate')).toMatchObject({ result: 'superb' });
        expect(r.state.players.h4!).toMatchObject({ at: { x: 5, y: 15 }, state: 'standing' });
        expect(r.state.turnover).toBe(false);
        expect(r.state.used.ttm).toBe(true);
    });

    it('thrown into the crowd: injury and a turnover', () => {
        let s = game(ttmSetup, arrange);
        s = act(s, 'home', { t: 'activate', player: 'h7', as: 'ttm' }).state;
        const r = act(s, 'home', { t: 'throwMate', missile: 'h4', to: { x: 1, y: 17 } }, [3, 4, 4, 1, 1]);   // subpar; scatter left, left (off); injury 2
        expect(r.events.find(e => e.e === 'throwMate')).toMatchObject({ result: 'subpar' });
        expect(r.state.players.h4!).toMatchObject({ at: null, state: 'reserve' });
        expect(r.events.find(e => e.e === 'turnover')).toMatchObject({ reason: 'thrown into the crowd' });
    });

    it('landing on a player knocks him down; the missile ends prone', () => {
        let s = game(ttmSetup, arrange);
        s = act(s, 'home', { t: 'activate', player: 'h7', as: 'ttm' }).state;
        // superb; scatter right, down-left, up → back onto Lukas (5,12); bounce left to (4,12); armour for Lukas, then Kurt
        const r = act(s, 'home', { t: 'throwMate', missile: 'h4', to: { x: 5, y: 12 } }, [6, 5, 6, 2, 4, 1, 1, 1, 2]);
        expect(r.events.find(e => e.e === 'crashLanding')).toMatchObject({ missile: 'h4', onto: 'h5' });
        expect(r.state.players.h5!).toMatchObject({ at: { x: 5, y: 12 }, state: 'prone' });
        expect(r.state.players.h4!).toMatchObject({ at: { x: 4, y: 12 }, state: 'prone' });
        expect(r.state.turnover).toBe(false);
    });

    it('Always Hungry can end in an eaten team-mate', () => {
        let s = game(m => { ttmSetup(m); (m.home.players[6]!.skills ??= []).push('Always Hungry'); }, arrange);
        s = act(s, 'home', { t: 'activate', player: 'h7', as: 'ttm' }).state;
        const r = act(s, 'home', { t: 'throwMate', missile: 'h4', to: { x: 5, y: 18 } }, [1, 1]);
        expect(r.events.find(e => e.e === 'alwaysHungry')).toMatchObject({ eaten: true });
        expect(r.state.players.h4!.state).toBe('cas');
        expect(r.state.active).toBe('away');
    });
});

// ── Fuzz: a coach who loves the fancy stuff ─────────────────────────────
import { replay, playerAt, type LoggedAction } from '../src/index.js';

describe('fuzz with passing and throwing', () => {
    const FANCY = new Set(['throw', 'handoff', 'throwMate', 'foul', 'intercept', 'pushTo', 'chooseDie']);
    const counts: Record<string, number> = {};
    for (const seed of ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9', 'p10']) {
        it(`game "${seed}" stays consistent and replays exactly`, () => {
            const st = setup(seed, m => {
                m.home.players[6]!.skills = ['Throw Team-Mate', 'Always Hungry']; m.home.players[6]!.pa = 4;
                (m.home.players[3]!.skills ??= []).push('Right Stuff');
                m.away.players[2]!.skills = ['Throw Team-Mate']; m.away.players[3]!.skills = ['Right Stuff', 'Stunty'];
            });
            let { state } = newMatch(st);
            const log: LoggedAction[] = [];
            let r = seed.charCodeAt(1) * 7919;
            const rnd = () => (r = (Math.imul(r, 1664525) + 1013904223) >>> 0) / 2 ** 32;
            for (let i = 0; i < 6000 && state.status === 'play'; i++) {
                const w = awaiting(state)!;
                const acts = legalActions(state, w.coach);
                const auto = acts.find(a => a.t === 'setupAuto'), done = acts.find(a => a.t === 'setupDone');
                const top = state.stack[state.stack.length - 1];
                if (top?.kind === 'setup') {
                    const placed = Object.values(state.players).some(p => p.team === top.coach && p.at);
                    const a = (top.mode !== 'setup' || placed) && done ? done : auto ?? done ?? acts[0]!;
                    const res = apply(state, w.coach, a); state = res.state; log.push({ coach: w.coach, action: a });
                    for (const e of res.events) counts[e.e] = (counts[e.e] ?? 0) + 1;
                    continue;
                }
                const fancy = acts.filter(a => FANCY.has(a.t) || (a.t === 'activate' && a.as !== 'move'));
                const toBall = acts.filter(a => a.t === 'step' && state.ball.at && Math.abs(a.to.x - state.ball.at.x) + Math.abs(a.to.y - state.ball.at.y) <= 2);
                const pool = fancy.length && rnd() < 0.6 ? fancy : toBall.length && rnd() < 0.5 ? toBall : acts;
                const a = pool[Math.floor(rnd() * pool.length)]!;
                const res = apply(state, w.coach, a);
                state = res.state;
                log.push({ coach: w.coach, action: a });
                for (const e of res.events) counts[e.e] = (counts[e.e] ?? 0) + 1;
                const seen = new Set<string>();
                for (const p of Object.values(state.players)) {
                    if (!p.at) continue;
                    const k = `${p.at.x},${p.at.y}`;
                    expect(seen.has(k), `two players on ${k}`).toBe(false);
                    seen.add(k);
                }
                if (state.ball.carrier) {
                    const c = state.players[state.ball.carrier]!;
                    expect(c.state).toBe('standing');
                    expect(c.at).toEqual(state.ball.at);
                }
            }
            expect(state.status).toBe('over');
            expect(JSON.stringify(replay(st, log))).toBe(JSON.stringify(state));
            void playerAt;
        });
    }
    it('those games actually passed, handed off, fouled, intercepted and threw team-mates', () => {
        for (const e of ['pass', 'handoff', 'foul', 'throwMate', 'intercept', 'catch'])
            expect(counts[e] ?? 0, e).toBeGreaterThan(0);
    });
});
