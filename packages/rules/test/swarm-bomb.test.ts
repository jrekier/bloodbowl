// Snotling rules from the 2025 rulebook: Swarming (extra Linemen after set-up) and the Bombardier's Throw Bomb.
import { describe, expect, it } from 'vitest';
import {
    apply, awaiting, legalActions, newMatch, RULES_VERSION,
    type Action, type Coach, type GameEvent, type MatchSetup, type MatchState,
} from '../src/index.js';
import { setup } from './fixtures.js';

const act = (s: MatchState, a: Action, forced: number[] = [], c: Coach = 'home') => apply(s, c, a, forced);
const evs = <K extends GameEvent['e']>(r: { events: GameEvent[] }, k: K) => r.events.filter(e => e.e === k) as Extract<GameEvent, { e: K }>[];

describe('Swarming', () => {
    const extra = (name: string) => ({ name, position: 'Lineman', ma: 6, st: 3, ag: 3, pa: 4, av: 9 });
    /** Home (kicking, with Swarming) and away have set up; `d6` is the die for the D3. */
    function swarmed(d6: number, rule = true) {
        let { state } = newMatch(setup('swarm', (m: MatchSetup) => {
            m.ruleset = 'bb7'; m.rules = RULES_VERSION;
            m.home.players.push(extra('X1'), extra('X2'), extra('X3'));
            if (rule) m.home.specialRules = ['Swarming'];
        }), [1]);
        state = act(state, { t: 'tossChoice', kick: true }, [3, 4]).state;
        state = act(state, { t: 'setupAuto' }).state;
        state = act(state, { t: 'setupDone' }).state;
        state = act(state, { t: 'setupAuto' }, [], 'away').state;
        return act(state, { t: 'setupDone' }, [d6], 'away');
    }
    const reserves = (s: MatchState) => Object.values(s.players).filter(p => p.team === 'home' && p.state === 'reserve' && /Lineman$/.test(p.position));
    const onPitch = (s: MatchState) => Object.values(s.players).filter(p => p.team === 'home' && p.at).length;

    it('after both set-ups the team may put D3 more Linemen on the pitch, beyond the usual maximum', () => {
        const r = swarmed(4);                                    // D6 4 → D3 2
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'setup' });
        expect(evs(r, 'inducement').find(e => e.what === 'Swarming')?.detail).toMatch(/^2 more/);
        let s = r.state;
        expect(onPitch(s)).toBe(7);
        const [a, b, c] = reserves(s);
        expect(c).toBeDefined();
        const free = legalActions(s, 'home').flatMap(x => (x.t === 'setupMove' && x.player === a!.id && x.to ? [x.to] : []));
        expect(free.length).toBeGreaterThan(2);
        s = act(s, { t: 'setupMove', player: a!.id, to: free[0]! }).state;
        const second = legalActions(s, 'home').find(x => x.t === 'setupMove' && x.player === b!.id && x.to);
        expect(second).toBeDefined();
        s = act(s, second!).state;
        expect(onPitch(s)).toBe(9);
        // the limit is reached: nobody else may be added, but one just added can be taken back
        expect(legalActions(s, 'home').some(x => x.t === 'setupMove' && x.player === c!.id)).toBe(false);
        expect(legalActions(s, 'home')).toContainEqual({ t: 'setupMove', player: b!.id, to: null });
        // and the players already set up cannot be moved
        const placed = Object.values(s.players).find(p => p.team === 'home' && p.at && p.id !== a!.id && p.id !== b!.id)!;
        expect(legalActions(s, 'home').some(x => x.t === 'setupMove' && x.player === placed.id)).toBe(false);
        s = act(s, { t: 'setupDone' }).state;
        expect(awaiting(s)).toEqual({ coach: 'home', prompt: 'kick' });
        expect(s.players[a!.id]!.playedThisDrive).toBe(true);
        expect(onPitch(s)).toBe(9);
    });

    it('only Linemen, and a 1–2 on the die is one Lineman', () => {
        const r = swarmed(2);
        const s = r.state;
        const nonLinemen = Object.values(s.players).filter(p => p.team === 'home' && p.state === 'reserve' && !/Lineman$/.test(p.position));
        const moves = legalActions(s, 'home').filter(x => x.t === 'setupMove');
        for (const p of nonLinemen) expect(moves.some(x => x.t === 'setupMove' && x.player === p.id)).toBe(false);
        const [a, b] = reserves(s);
        const to = moves.find(x => x.t === 'setupMove' && x.player === a!.id)!;
        const s2 = act(s, to).state;
        expect(legalActions(s2, 'home').some(x => x.t === 'setupMove' && x.player === b!.id)).toBe(false);
    });

    it('no extra Linemen without the rule', () => {
        const r = swarmed(4, false);
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'kick' });
    });
});

// ── Throw Bomb ───────────────────────────────────────────────────────────

/** Home to move, a cleared pitch: Jorgen (h2, PA 4, Bombardier) at (5,10); the away players in `more`. */
function scene(more: Record<string, { x: number; y: number }>, arrange?: (s: MatchState) => void) {
    const { state } = newMatch(setup('bomb', m => { m.ruleset = 'bb7'; }), [1], { quickStart: true });
    for (const p of Object.values(state.players)) { p.at = null; p.state = 'reserve'; }
    for (const [id, q] of Object.entries({ h2: { x: 5, y: 10 }, ...more })) Object.assign(state.players[id]!, { at: q, state: 'standing' });
    state.players.h2!.skills.push('Bombardier');
    state.ball = { at: { x: 0, y: 19 }, carrier: null };
    arrange?.(state);
    return state;
}
const declare = (s: MatchState) => act(s, { t: 'activate', player: 'h2', as: 'bomb' });
const TARGET = { x: 5, y: 6 };       // Short pass from (5,10): 5+ to be accurate

describe('Throw Bomb', () => {
    it('is offered to a standing Bombardier once a turn, with no Move first', () => {
        const s = scene({});
        expect(legalActions(s, 'home')).toContainEqual({ t: 'activate', player: 'h2', as: 'bomb' });
        expect(legalActions(s, 'home')).not.toContainEqual({ t: 'activate', player: 'h1', as: 'bomb' });
        const r = declare(s);
        const acts = legalActions(r.state, 'home');
        expect(acts.some(a => a.t === 'step')).toBe(false);
        expect(acts).toContainEqual({ t: 'throw', to: TARGET });
        // a prone Bombardier cannot throw (he would have to stand up first), and a second one is not allowed
        const prone = scene({}, st => { st.players.h2!.state = 'prone'; });
        expect(legalActions(prone, 'home')).not.toContainEqual({ t: 'activate', player: 'h2', as: 'bomb' });
        const t = act(r.state, { t: 'throw', to: { x: 9, y: 6 } }, [6]);
        expect(t.state.used.bomb).toBe(true);
        const s2 = scene({}, st => { st.players.h5!.at = { x: 3, y: 12 }; st.players.h5!.state = 'standing'; st.players.h5!.skills.push('Bombardier'); });
        const used = declare(s2);
        const done = act(used.state, { t: 'throw', to: { x: 9, y: 6 } }, [6]);
        expect(legalActions(done.state, 'home').some(a => a.t === 'activate' && a.as === 'bomb')).toBe(false);
    });

    it('an accurate bomb landing on a player who drops it explodes there and next to it', () => {
        const s = scene({ a3: TARGET, a4: { x: 5, y: 5 }, a5: { x: 6, y: 6 }, a2: { x: 0, y: 0 } });
        // accurate (6); a3 fails the catch (1); beside it a4 is hit (4) and a5 not (3); two harmless armour rolls
        const r = act(declare(s).state, { t: 'throw', to: TARGET }, [6, 1, 4, 3, 1, 1, 1, 1]);
        expect(evs(r, 'explosion')).toEqual([{ e: 'explosion', at: TARGET, hit: ['a3', 'a4'], missed: ['a5'], dice: [4, 3] }]);
        expect(evs(r, 'knockedDown').map(e => e.player)).toEqual(['a3', 'a4']);
        expect(r.state.players.a3!.state).toBe('prone');
        expect(r.state.players.a4!.state).toBe('prone');
        expect(r.state.players.a5!.state).toBe('standing');
        expect(evs(r, 'turnover')).toHaveLength(0);                     // only the opposition went down
        expect(r.state.ball.carrier).toBe(null);                  // the bomb is not the ball
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'turn' });
    });

    it('a prone player in the blast only has an armour roll made, and stays where he is', () => {
        const s = scene({ a3: TARGET, a4: { x: 5, y: 5 }, a2: { x: 0, y: 0 } }, st => { st.players.a4!.state = 'stunned'; });
        const r = act(declare(s).state, { t: 'throw', to: TARGET }, [6, 1, 5, 1, 1, 1, 1]);
        expect(evs(r, 'knockedDown').map(e => e.player)).toEqual(['a3']);
        expect(evs(r, 'armour').map(e => e.player)).toEqual(['a3', 'a4']);
        expect(r.state.players.a4!.state).toBe('stunned');
    });

    it('a bomb that lands on an empty square goes off there, and a team-mate knocked down is a turnover', () => {
        const s = scene({ a2: { x: 0, y: 0 }, h3: { x: 5, y: 5 } });
        const r = act(declare(s).state, { t: 'throw', to: TARGET }, [6, 5, 1, 1]);
        expect(evs(r, 'explosion')[0]).toMatchObject({ at: TARGET, hit: ['h3'] });
        expect(r.state.players.h3!.state).toBe('prone');
        expect(evs(r, 'turnover')).toHaveLength(1);
        expect(awaiting(r.state)).toEqual({ coach: 'away', prompt: 'turn' });
    });

    it('a fumbled bomb explodes in the thrower\'s square', () => {
        const s = scene({ a2: { x: 0, y: 0 } });
        let r = act(declare(s).state, { t: 'throw', to: TARGET }, [1]);
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'pass' });     // a team re-roll is offered
        r = act(r.state, { t: 'reroll', use: false }, [1, 1]);
        expect(evs(r, 'explosion')[0]).toMatchObject({ at: { x: 5, y: 10 }, hit: ['h2'] });
        expect(r.state.players.h2!.state).toBe('prone');
        expect(evs(r, 'turnover')).toHaveLength(1);
        expect(awaiting(r.state)).toEqual({ coach: 'away', prompt: 'turn' });
    });

    it('a bomb that scatters off the pitch explodes in the crowd, harming no one', () => {
        const s = scene({ a2: { x: 5, y: 9 } });
        let r = act(declare(s).state, { t: 'throw', to: { x: 0, y: 0 } }, [2]);      // inaccurate
        r = act(r.state, { t: 'reroll', use: false }, [1]);                          // scatters up and to the left, out
        expect(evs(r, 'explosion')).toEqual([{ e: 'explosion', at: { x: 0, y: 0 }, hit: [], missed: [], dice: [], crowd: true }]);
        expect(evs(r, 'turnover')).toHaveLength(0);
    });

    it('a caught bomb must be thrown on at once, by its catcher', () => {
        const s = scene({ a3: TARGET, a2: { x: 0, y: 0 } });
        let r = act(declare(s).state, { t: 'throw', to: TARGET }, [6, 6]);           // accurate, caught
        expect(awaiting(r.state)).toEqual({ coach: 'away', prompt: 'pass' });
        const acts = legalActions(r.state, 'away');
        expect(acts.every(a => a.t === 'throw')).toBe(true);
        expect(acts).toContainEqual({ t: 'throw', to: { x: 9, y: 6 } });
        r = act(r.state, { t: 'throw', to: { x: 9, y: 6 } }, [6], 'away');           // 6: accurate, lands on the grass
        expect(evs(r, 'explosion')[0]).toMatchObject({ at: { x: 9, y: 6 }, hit: [] });
        expect(evs(r, 'turnover')).toHaveLength(0);
        expect(r.state.ball.carrier).toBe(null);
    });

    it('survives a JSON round-trip mid-throw', () => {
        const s = scene({ a3: TARGET, a2: { x: 0, y: 0 } });
        const r = act(declare(s).state, { t: 'throw', to: TARGET }, [6, 6]);
        const copy = JSON.parse(JSON.stringify(r.state)) as MatchState;
        expect(legalActions(copy, 'away')).toEqual(legalActions(r.state, 'away'));
    });
});
