// Playing dirty: bought Bribes, Bribery and Corruption, Sneaky Git, Lone Fouler, and the Secret Weapon's
// end-of-drive Bribe. Every roll is forced.
import { describe, expect, it } from 'vitest';
import {
    apply, awaiting, legalActions, newMatch,
    type Action, type Coach, type GameEvent, type MatchSetup, type MatchState, type RulesetId,
} from '../src/index.js';
import { startDrive } from '../src/kickoff.js';
import { run } from '../src/registry.js';
import type { Ctx } from '../src/rng.js';
import { setup } from './fixtures.js';

const act = (s: MatchState, c: Coach, a: Action, forced: number[] = []) => apply(s, c, a, forced);
const evs = <K extends GameEvent['e']>(r: { events: GameEvent[] }, k: K) => r.events.filter(e => e.e === k) as Extract<GameEvent, { e: K }>[];
const ev = <K extends GameEvent['e']>(r: { events: GameEvent[] }, k: K) => evs(r, k)[0];

/** A cleared pitch: home Jorgen (h2) at (5,10) beside away Ugroth (a2, AV 10) lying at (5,9). */
function duel(ruleset: RulesetId, patch?: (m: MatchSetup) => void, arrange?: (s: MatchState) => void) {
    const { state } = newMatch(setup('dirty', m => { m.ruleset = ruleset; patch?.(m); }), [1], { quickStart: true });
    for (const p of Object.values(state.players)) { p.at = null; p.state = 'reserve'; }
    Object.assign(state.players.h2!, { at: { x: 5, y: 10 }, state: 'standing' });
    Object.assign(state.players.a2!, { at: { x: 5, y: 9 }, state: 'prone' });
    arrange?.(state);
    return state;
}
const jorgen = (...skills: string[]) => (m: MatchSetup) => { m.home.players[1]!.skills = skills; };
function foul(s: MatchState, dice: number[]) {
    const r = act(s, 'home', { t: 'activate', player: 'h2', as: 'foul' });
    return act(r.state, 'home', { t: 'foul', target: 'a2' }, dice);
}

describe('Bribes bought as inducements', () => {
    it('each team starts with the Bribes it bought', () => {
        const { state } = newMatch(setup('b', m => { m.ruleset = 'bb7'; m.home.bribes = 3; }), [1]);
        expect(state.bribes).toEqual({ home: 3, away: 0 });
        const { state: none } = newMatch(setup('b', m => { m.ruleset = 'bb7'; }), [1]);
        expect(none.bribes).toBeUndefined();
    });
});

describe('Bribery and Corruption', () => {
    const corrupt = (m: MatchSetup) => { m.home.specialRules = ["Brawlin' Brutes", 'Bribery and Corruption']; };

    it('once a game, a 1 when arguing the call is re-rolled', () => {
        let r = foul(duel('bb7', corrupt), [5, 5, 3, 4]);           // armour doubles: the referee saw it
        r = act(r.state, 'home', { t: 'argue', use: true }, [1, 5]);
        expect(evs(r, 'argue').map(e => e.die)).toEqual([1, 5]);
        expect(ev(r, 'skill')).toMatchObject({ skill: 'Bribery and Corruption' });
        expect(r.state.players.h2!.state).toBe('standing');
        expect(r.state.corruptionUsed).toEqual({ home: true, away: false });
    });

    it('only once: the second 1 stands', () => {
        let r = foul(duel('bb7', corrupt, s => { s.corruptionUsed = { home: true, away: false }; }), [5, 5, 3, 4]);
        r = act(r.state, 'home', { t: 'argue', use: true }, [1]);
        expect(evs(r, 'argue')).toHaveLength(1);
        expect(r.state.players.h2!.state).toBe('sentOff');
    });

    it('a team without the rule keeps its 1', () => {
        let r = foul(duel('bb7'), [5, 5, 3, 4]);
        r = act(r.state, 'home', { t: 'argue', use: true }, [1]);
        expect(evs(r, 'argue')).toHaveLength(1);
        expect(r.state.players.h2!.state).toBe('sentOff');
    });

    it('Classic: the re-rolled 1 does not stop the team arguing; a second 1 does', () => {
        let r = foul(duel('bb11', corrupt), [5, 5, 3, 4]);
        r = act(r.state, 'home', { t: 'argue', use: true }, [1, 1]);
        expect(r.state.noArguing).toEqual({ home: true, away: false });
        let r2 = foul(duel('bb11', corrupt), [5, 5, 3, 4]);
        r2 = act(r2.state, 'home', { t: 'argue', use: true }, [1, 3]);
        expect(r2.state.noArguing).toBeUndefined();
    });
});

describe('Sneaky Git', () => {
    it('doubles on an armour roll that does not break armour: he stays, and the turn goes on', () => {
        const r = foul(duel('bb7', jorgen('Sneaky Git')), [4, 4]);  // 8 against AV 10
        expect(ev(r, 'skill')).toMatchObject({ player: 'h2', skill: 'Sneaky Git' });
        expect(r.state.players.h2!.state).toBe('standing');
        expect(r.state.turnover).toBe(false);
        expect(awaiting(r.state)?.prompt).not.toBe('sentOff');
    });

    it('doubles that break armour still catch the referee’s eye', () => {
        const r = foul(duel('bb7', jorgen('Sneaky Git')), [5, 5, 3, 4]);
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'sentOff' });
    });

    it('doubles on the injury roll do too', () => {
        const r = foul(duel('bb7', jorgen('Sneaky Git')), [5, 6, 2, 2]);
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'sentOff' });
    });
});

describe('Lone Fouler', () => {
    it('no assists on either side: a failed armour roll is re-rolled', () => {
        const r = foul(duel('bb7', jorgen('Lone Fouler')), [2, 3, 5, 6, 3, 4]);
        expect(ev(r, 'skill')).toMatchObject({ player: 'h2', skill: 'Lone Fouler' });
        expect(evs(r, 'armour').map(e => e.broken)).toEqual([false, true]);
        expect(r.state.players.a2!.state).toBe('stunned');
    });

    it('re-rolled doubles no longer count (FAQ May 2026)', () => {
        const r = foul(duel('bb7', jorgen('Lone Fouler')), [3, 3, 5, 6, 3, 4]);
        expect(r.state.players.h2!.state).toBe('standing');
        expect(awaiting(r.state)?.prompt).not.toBe('sentOff');
    });

    it('with an assist, no re-roll', () => {
        const r = foul(duel('bb7', jorgen('Lone Fouler'), s => { Object.assign(s.players.h1!, { at: { x: 4, y: 9 }, state: 'standing' }); }), [2, 3]);
        expect(ev(r, 'skill')).toBeUndefined();
        expect(evs(r, 'armour')).toHaveLength(1);
    });
});

describe('Secret Weapon: a Bribe at the end of the drive', () => {
    /** The drive ends with Jorgen (h2), a Secret Weapon, having played in it; Grukk (a1) was knocked out. */
    function driveEnds(bribes: number, dice: number[] = []) {
        const s = duel('bb7', jorgen('Secret Weapon'), st => {
            st.players.h2!.playedThisDrive = true;
            Object.assign(st.players.a1!, { at: null, state: 'ko' });
            if (bribes) st.bribes = { home: bribes, away: 0 };
            st.stack = [];
        });
        const ctx: Ctx = { events: [], forced: [...dice] };
        startDrive(s, ctx, 'away');
        run(s, ctx);
        return { state: s, events: ctx.events };
    }

    it('with a Bribe in hand his coach is asked before KO recovery', () => {
        const r = driveEnds(1);
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'sentOff' });
        expect(legalActions(r.state, 'home')).toEqual([{ t: 'bribe', use: true }, { t: 'bribe', use: false }]);
        expect(r.state.players.h2!).toMatchObject({ state: 'reserve', at: null });
        expect(evs(r, 'koRecovery')).toHaveLength(0);
        const kept = act(r.state, 'home', { t: 'bribe', use: true }, [2, 4]);
        expect(kept.events.map(e => e.e).slice(0, 3)).toEqual(['bribe', 'koRecovery', 'driveStart']);
        expect(kept.state.players.h2!.state).toBe('reserve');
        expect(kept.state.bribes).toEqual({ home: 0, away: 0 });
        expect(awaiting(kept.state)?.prompt).toBe('setup');
    });

    it('on a 1 the referee keeps the Bribe and sends him off', () => {
        const r = act(driveEnds(1).state, 'home', { t: 'bribe', use: true }, [1, 4]);
        expect(r.state.players.h2!.state).toBe('sentOff');
        expect(r.state.bribes!.home).toBe(0);
    });

    it('keeping the gold sends him off and keeps the Bribe', () => {
        const r = act(driveEnds(2).state, 'home', { t: 'bribe', use: false }, [4]);
        expect(r.state.players.h2!.state).toBe('sentOff');
        expect(r.state.bribes!.home).toBe(2);
    });

    it('without a Bribe he goes at once, as before', () => {
        const r = driveEnds(0, [4]);
        expect(r.state.players.h2!.state).toBe('sentOff');
        expect(awaiting(r.state)?.prompt).toBe('setup');
    });

    it('a match paused at the Bribe survives a JSON round-trip', () => {
        const r = driveEnds(1);
        const back = JSON.parse(JSON.stringify(r.state)) as MatchState;
        const kept = act(back, 'home', { t: 'bribe', use: true }, [6, 4]);
        expect(kept.state.players.h2!.state).toBe('reserve');
    });
});
