// On the Ball (BB2025): a free move of up to 3 squares for the other side when a pass is aimed, and for one Open
// receiver after the kick deviates. Dice forced.
import { describe, expect, it } from 'vitest';
import {
    apply, awaiting, kickTargetOk, legalActions, markers, newMatch, passTarget,
    type Action, type Coach, type GameEvent, type MatchSetup, type MatchState,
} from '../src/index.js';
import { setup } from './fixtures.js';

const act = (s: MatchState, c: Coach, a: Action, forced: number[] = []) => apply(s, c, a, forced);
const evs = <K extends GameEvent['e']>(r: { events: GameEvent[] }, k: K) => r.events.filter(e => e.e === k) as Extract<GameEvent, { e: K }>[];

/** Home to move: Lukas (h5, PA 2) holds the ball at (5,14); Kurt (h4) at (5,8) to throw to; Grukk (a1, On the Ball) at (3,12). */
function passScene(arrange?: (s: MatchState) => void, more: Record<string, { x: number; y: number }> = {}) {
    const { state } = newMatch(setup('on-the-ball', m => { m.ruleset = 'bb7'; }), [1], { quickStart: true });
    for (const p of Object.values(state.players)) { p.at = null; p.state = 'reserve'; }
    const at = { h5: { x: 5, y: 14 }, h4: { x: 5, y: 8 }, a1: { x: 3, y: 12 }, ...more };
    for (const [id, q] of Object.entries(at)) Object.assign(state.players[id]!, { at: q, state: 'standing' });
    state.players.a1!.skills.push('On the Ball');
    state.ball = { at: { x: 5, y: 14 }, carrier: 'h5' };
    state.rerolls = { home: 0, away: 0 };
    arrange?.(state);
    return state;
}
const aim = (s: MatchState) => act(act(s, 'home', { t: 'activate', player: 'h5', as: 'pass' }).state, 'home', { t: 'throw', to: { x: 5, y: 8 } });

describe('On the Ball: when a pass is aimed', () => {
    it('the other side may move a player with it up to 3 squares before the roll, and the pass is worked out from there', () => {
        const s0 = passScene();
        const before = passTarget(s0, 'h5', { x: 5, y: 8 }).target;
        let r = aim(s0);
        expect(awaiting(r.state)).toEqual({ coach: 'away', prompt: 'onTheBall' });
        expect(evs(r, 'pass')).toEqual([]);                                   // no roll yet
        expect(legalActions(r.state, 'away')).toEqual([{ t: 'otb', player: 'a1' }, { t: 'otb', player: null }]);
        r = act(r.state, 'away', { t: 'otb', player: 'a1' });
        expect(legalActions(r.state, 'away')).toContainEqual({ t: 'otbStep', to: { x: 4, y: 13 } });
        r = act(r.state, 'away', { t: 'otbStep', to: { x: 4, y: 13 } });      // now he marks Lukas
        expect(r.state.players.a1!.at).toEqual({ x: 4, y: 13 });
        r = act(r.state, 'away', { t: 'otbStop' }, [6, 6]);
        expect(evs(r, 'pass')[0]).toMatchObject({ player: 'h5', target: before + 1 });
        expect(r.state.players.a1!.moveUsed).toBe(0);                         // not his activation
    });

    it('three squares at most, and no Rush', () => {
        let r = act(aim(passScene()).state, 'away', { t: 'otb', player: 'a1' });
        for (const to of [{ x: 3, y: 11 }, { x: 3, y: 10 }, { x: 3, y: 9 }]) r = act(r.state, 'away', { t: 'otbStep', to }, [6]);
        expect(r.state.players.a1!.at).toEqual({ x: 3, y: 9 });
        expect(r.state.stack.at(-1)!.kind).not.toBe('onTheBall');             // done: the pass goes on
    });

    it('declining: the pass is rolled at once', () => {
        const r = act(aim(passScene()).state, 'away', { t: 'otb', player: null }, [6, 6]);
        expect(evs(r, 'pass')).toHaveLength(1);
    });

    it('falling over ends it for everyone, with no turnover for either side; the pass goes on', () => {
        // Grukk is marked by Jorgen (h2) at (2,12): stepping away is a Dodge. Drukk (a3) has it too but loses his chance.
        const s = passScene(st => { st.players.a3!.skills.push('On the Ball'); }, { h2: { x: 2, y: 12 }, a3: { x: 8, y: 12 } });
        let r = act(aim(s).state, 'away', { t: 'otb', player: 'a1' });
        r = act(r.state, 'away', { t: 'otbStep', to: { x: 4, y: 12 } }, [1, 1, 1, 6, 6]);
        expect(r.state.players.a1!.state).toBe('prone');
        expect(evs(r, 'turnover')).toEqual([]);
        expect(legalActions(r.state, 'away').some(a => a.t === 'otb')).toBe(false);
        expect(evs(r, 'pass')).toHaveLength(1);
    });

    it('not for a player who is down', () => {
        const down = passScene(st => { st.players.a1!.state = 'prone'; });
        expect(awaiting(aim(down).state)?.prompt).not.toBe('onTheBall');
    });
});

describe('On the Ball: at kick-off', () => {
    function toKick(patch?: (m: MatchSetup) => void) {
        let { state } = newMatch(setup('otb-kick', patch), [1]);
        state = act(state, 'home', { t: 'tossChoice', kick: true }, [3, 4]).state;
        for (const c of ['home', 'away'] as Coach[]) {
            state = act(state, c, { t: 'setupAuto' }).state;
            state = act(state, c, { t: 'setupDone' }).state;
        }
        return state;
    }
    const openReceiver = (s: MatchState) => Object.values(s.players).find(p => p.team === 'away' && p.at && markers(s, p.at, 'home').length === 0)!;

    it('after the kick deviates, one Open receiver moves up to 3 squares, then the kick-off event is rolled', () => {
        const s = toKick();
        const p = openReceiver(s); p.skills.push('On the Ball');
        // d8=2 (up), distance min(1,3)=1 → (5,3)
        let r = act(s, 'home', { t: 'kick', to: { x: 5, y: 4 } }, [2, 1, 3]);
        expect(awaiting(r.state)).toEqual({ coach: 'away', prompt: 'onTheBall' });
        expect(evs(r, 'kickoffEvent')).toEqual([]);
        r = act(r.state, 'away', { t: 'otb', player: p.id });
        const step = legalActions(r.state, 'away').find(a => a.t === 'otbStep') as { t: 'otbStep'; to: { x: number; y: number } };
        expect(legalActions(r.state, 'away')).not.toContainEqual({ t: 'otbStep', to: { x: 5, y: 3 } });   // not onto the ball
        r = act(r.state, 'away', step, [6]);
        r = act(r.state, 'away', { t: 'otbStop' }, [3, 4]);
        expect(r.state.players[p.id]!.at).toEqual(step.to);
        expect(evs(r, 'kickoffEvent')).toHaveLength(1);
    });

    it('only one player, only an Open one, and not into the kicking team\'s half', () => {
        const s = toKick();
        const p = openReceiver(s); p.skills.push('On the Ball');
        // another receiver, put right on the line in front of one of the kickers: marked, so not Open
        const marked = Object.values(s.players).find(q => q.team === 'away' && q.at && q.id !== p.id)!;
        const kicker = Object.values(s.players).find(h => h.team === 'home' && h.at && !Object.values(s.players).some(o => o.at && o.at.x === h.at!.x && o.at.y === h.at!.y - 1))!;
        marked.at = { x: kicker.at!.x, y: kicker.at!.y - 1 };
        expect(markers(s, marked.at, 'home').length).toBeGreaterThan(0);
        expect(markers(s, p.at!, 'home')).toEqual([]);
        marked.skills.push('On the Ball');
        let r = act(s, 'home', { t: 'kick', to: { x: 5, y: 4 } }, [2, 1, 3]);
        expect(legalActions(r.state, 'away')).toEqual([{ t: 'otb', player: p.id }, { t: 'otb', player: null }]);
        r = act(r.state, 'away', { t: 'otb', player: p.id });
        for (const a of legalActions(r.state, 'away')) if (a.t === 'otbStep') expect(kickTargetOk(r.state, 'home', a.to)).toBe(true);   // the receivers' half
        r = act(r.state, 'away', { t: 'otbStop' }, [3, 4]);
        expect(evs(r, 'kickoffEvent')).toHaveLength(1);                       // no second player offered
    });

    it('not on a touchback', () => {
        const s = toKick();
        openReceiver(s).skills.push('On the Ball');
        // d8=1 (up-left), distance 2 → off the pitch
        const r = act(s, 'home', { t: 'kick', to: { x: 1, y: 1 } }, [1, 2, 2, 1, 1]);
        expect(awaiting(r.state)?.prompt).not.toBe('onTheBall');
    });
});
