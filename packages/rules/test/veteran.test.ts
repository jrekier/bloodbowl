import { describe, expect, it } from 'vitest';
import { apply, awaiting, lineUp, newMatch, type Action, type Coach, type MatchSetup, type MatchState } from '../src/index.js';
import { setup } from './fixtures.js';

const act = (s: MatchState, c: Coach, a: Action, forced: number[] = []) => apply(s, c, a, forced);
/** Quick start: h7 stands at (5,14) next to the loose ball at (5,15), h2 faces a2. */
const quick = (patch?: (m: MatchSetup) => void) => newMatch(setup('skills', patch), [1], { quickStart: true }).state;
const top = (s: MatchState) => s.stack[s.stack.length - 1]!;
const JOURNEYMAN = { name: 'Journeyman', position: 'Lineman', ma: 6, st: 3, ag: 3, pa: 4, av: 9 };

describe('the Sevens Veteran (Spike! Journal 22)', () => {
    it('a failed pick-up: his own re-roll first, once a game; then only the team re-roll', () => {
        let s = quick(m => { m.home.players[6]!.veteran = true; });
        let r = act(act(s, 'home', { t: 'activate', player: 'h7', as: 'move' }).state, 'home', { t: 'step', to: { x: 5, y: 15 } }, [1]);
        expect(top(r.state)).toMatchObject({ kind: 'roll', test: 'pickup', offer: 'Veteran' });
        r = act(r.state, 'home', { t: 'reroll', use: true }, [5]);
        expect(r.events.find(e => e.e === 'skill')).toMatchObject({ skill: 'Veteran' });
        expect(r.state.ball.carrier).toBe('h7');
        expect(r.state.rerolls.home).toBe(2);                          // the team's re-rolls untouched
        expect(r.state.players.h7!.veteranUsed).toBe(true);
        // later the same game: no second Veteran re-roll
        s = r.state; s.ball = { at: { x: 5, y: 16 }, carrier: null };
        r = act(s, 'home', { t: 'step', to: { x: 5, y: 16 } }, [1]);
        expect(top(r.state)).toMatchObject({ kind: 'roll', offer: 'team' });
    });

    it('not for a dodge', () => {
        const s = quick(m => { m.home.players[0]!.veteran = true; });
        const r = act(act(s, 'home', { t: 'activate', player: 'h1', as: 'move' }).state, 'home', { t: 'step', to: { x: 3, y: 11 } }, [1]);
        expect(top(r.state)).toMatchObject({ kind: 'roll', offer: 'team' });
    });

    it('a block that would floor him: the coach may roll the block dice again', () => {
        const s = quick(m => { m.home.players[1]!.veteran = true; m.home.players[1]!.skills = []; });
        let r = act(act(s, 'home', { t: 'activate', player: 'h2', as: 'block' }).state, 'home', { t: 'block', target: 'a2' }, [1]);
        r = act(r.state, 'home', { t: 'chooseDie', i: 0 });             // Attacker Down
        expect(top(r.state)).toMatchObject({ kind: 'block', phase: 'vetOffer' });
        expect(awaiting(r.state)?.coach).toBe('home');
        r = act(r.state, 'home', { t: 'reroll', use: true }, [6]);       // Pow
        expect(r.state.players.h2!.veteranUsed).toBe(true);
        expect(r.state.players.h2!.state).toBe('standing');
        expect(r.state.rerolls.home).toBe(2);
    });

    it('declining keeps the result, and the re-roll for later', () => {
        const s = quick(m => { m.home.players[1]!.veteran = true; m.home.players[1]!.skills = []; m.home.rerolls = 0; });
        let r = act(act(s, 'home', { t: 'activate', player: 'h2', as: 'block' }).state, 'home', { t: 'block', target: 'a2' }, [1]);
        r = act(r.state, 'home', { t: 'chooseDie', i: 0 });
        r = act(r.state, 'home', { t: 'reroll', use: false }, [1, 1]);
        expect(r.state.players.h2!.state).toBe('prone');
        expect(r.state.players.h2!.veteranUsed).toBeFalsy();
    });

    it('a Push is no reason to offer it', () => {
        const s = quick(m => { m.home.players[1]!.veteran = true; });
        let r = act(act(s, 'home', { t: 'activate', player: 'h2', as: 'block' }).state, 'home', { t: 'block', target: 'a2' }, [3]);
        r = act(r.state, 'home', { t: 'chooseDie', i: 0 });
        expect(top(r.state)).not.toMatchObject({ kind: 'block', phase: 'vetOffer' });
    });
});

describe('journeymen', () => {
    const short = (ruleset: MatchSetup['ruleset']) => setup('jm', m => {
        m.ruleset = ruleset; m.home.players = m.home.players.slice(0, 5); m.home.journeyman = JOURNEYMAN;
    });

    it('a short Sevens team fills up to seven, free, with Loner (5+)', () => {
        const { state, events } = newMatch(short('bb7'), [1]);
        const home = Object.values(state.players).filter(p => p.team === 'home');
        expect(home.length).toBe(7);
        const jm = home.filter(p => p.journeyman);
        expect(jm.map(p => p.name)).toEqual(['Journeyman 1', 'Journeyman 2']);
        expect(jm[0]).toMatchObject({ loner: 5, ma: 6 });
        expect(jm[0]!.skills).toContain('Loner');
        expect(events.filter(e => e.e === 'journeyman').length).toBe(2);
    });

    it('Classic fills to eleven with Loner (4+); a full team hires nobody; old replays are untouched', () => {
        const d = { ...setup().home, journeyman: JOURNEYMAN };                         // eight players
        expect(lineUp(d, 'bb11').filter(p => p.journeyman)).toMatchObject([{ loner: 4 }, { loner: 4 }, { loner: 4 }]);
        expect(lineUp({ ...setup().home, journeyman: JOURNEYMAN }, 'bb7').length).toBe(8);
        expect(newMatch(short('bb7-v1'), [1]).state.players.h6).toBeUndefined();
    });

    it('a journeyman needs 5+ to use a team re-roll', () => {
        let s = newMatch(short('bb7'), [1], { quickStart: true }).state;
        const jm = Object.values(s.players).find(p => p.journeyman && p.at)!;
        s.ball = { at: { x: jm.at!.x, y: jm.at!.y + 1 }, carrier: null };
        for (const p of Object.values(s.players)) if (p.id !== jm.id && p.at && Math.abs(p.at.x - jm.at!.x) <= 1 && p.at.y === jm.at!.y + 1) p.at = null;
        let r = act(act(s, 'home', { t: 'activate', player: jm.id, as: 'move' }).state, 'home', { t: 'step', to: s.ball.at! }, [1]);
        expect(top(r.state)).toMatchObject({ kind: 'roll', offer: 'team' });
        r = act(r.state, 'home', { t: 'reroll', use: true }, [4]);       // Loner (5+): 4 wastes it
        expect(r.events.find(e => e.e === 'trait')).toMatchObject({ trait: 'Loner', die: 4, target: 5, ok: false });
        expect(r.state.ball.carrier).not.toBe(jm.id);
    });
});
