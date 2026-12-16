import { describe, expect, it } from 'vitest';
import {
    apply, awaiting, IllegalAction, legalActions, newMatch, replay, viewFor, playerAt,
    type Action, type Coach, type GameEvent, type LoggedAction, type MatchState,
} from '../src/index.js';
import { setup } from './fixtures.js';

// newMatch's first die is the coin: 1–3 → home receives (and plays first).
const HOME_FIRST = [1];

function act(state: MatchState, coach: Coach, action: Action, forced: number[] = []) {
    return apply(state, coach, action, forced);
}
const kinds = (ev: GameEvent[]) => ev.map(e => e.e);

describe('setup', () => {
    it('starts with the receiving team on the move', () => {
        const { state, events } = newMatch(setup(), HOME_FIRST, { quickStart: true });
        expect(state.active).toBe('home');
        expect(awaiting(state)).toEqual({ coach: 'home', prompt: 'turn' });
        expect(kinds(events)).toEqual(['turnStart']);
        expect(state.players.h8!.state).toBe('reserve');   // only 7 take the field
    });

    it('never shows the dice to come', () => {
        const { state } = newMatch(setup());
        expect('rng' in viewFor(state, 'home')).toBe(false);
    });

    it('only the awaited coach may act, and only legally', () => {
        const { state } = newMatch(setup(), HOME_FIRST, { quickStart: true });
        expect(legalActions(state, 'away')).toEqual([]);
        expect(() => act(state, 'away', { t: 'endTurn' })).toThrow(IllegalAction);
        expect(() => act(state, 'home', { t: 'step', to: { x: 0, y: 0 } })).toThrow(IllegalAction);
    });

    it('apply does not mutate its input', () => {
        const { state } = newMatch(setup(), HOME_FIRST, { quickStart: true });
        const before = JSON.stringify(state);
        act(state, 'home', { t: 'endTurn' });
        expect(JSON.stringify(state)).toBe(before);
    });
});

describe('movement', () => {
    it('a failed dodge offers the reroll, then knocks the player down and ends the turn', () => {
        let { state } = newMatch(setup(), HOME_FIRST, { quickStart: true });
        // Aldo (h1) on the line at (3,10) is marked by Grukk (3,9).
        state = act(state, 'home', { t: 'activate', player: 'h1', as: 'move' }).state;
        let r = act(state, 'home', { t: 'step', to: { x: 3, y: 11 } }, [1]);
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'roll' });
        expect(legalActions(r.state, 'home')).toEqual([{ t: 'reroll', use: true }, { t: 'reroll', use: false }]);

        r = act(r.state, 'home', { t: 'reroll', use: false }, [2, 2]);   // armour 4: holds
        expect(r.state.players.h1!.state).toBe('prone');
        expect(r.state.players.h1!.at).toEqual({ x: 3, y: 11 });
        expect(kinds(r.events)).toEqual(['move', 'turnover', 'knockedDown', 'armour', 'turnEnd', 'turnStart']);
        expect(r.state.active).toBe('away');
    });

    it('Dodge rerolls a failed dodge for free, once per turn', () => {
        let { state } = newMatch(setup(), HOME_FIRST, { quickStart: true });
        // Kurt (h4, Dodge) at (1,12): walk him up next to an orc, then dodge away twice.
        state = act(state, 'home', { t: 'activate', player: 'h4', as: 'move' }).state;
        state = act(state, 'home', { t: 'step', to: { x: 2, y: 11 } }).state;
        state = act(state, 'home', { t: 'step', to: { x: 2, y: 10 } }).state;   // marked by Grukk (3,9)
        const r = act(state, 'home', { t: 'step', to: { x: 1, y: 10 } }, [1, 4]);
        const rolls = r.events.filter(e => e.e === 'roll');
        expect(rolls.map(e => e.e === 'roll' && [e.die, e.ok, e.reroll ?? null])).toEqual([[1, false, null], [4, true, 'Dodge']]);
        expect(r.state.players.h4!.usedThisTurn).toContain('Dodge');
        expect(r.state.rerolls.home).toBe(2);
    });

    it('rushing past MA needs a 2+', () => {
        let { state } = newMatch(setup(), HOME_FIRST, { quickStart: true });
        state = act(state, 'home', { t: 'activate', player: 'h7', as: 'move' }).state;   // Otto MA6 at (5,14)
        const path = [[4, 15], [4, 16], [4, 17], [4, 18], [3, 18], [2, 18]];   // avoids the ball at (5,15)
        for (const [x, y] of path) state = act(state, 'home', { t: 'step', to: { x: x!, y: y! } }).state;
        expect(state.players.h7!.moveUsed).toBe(6);
        const r = act(state, 'home', { t: 'step', to: { x: 1, y: 18 } }, [2]);
        expect(r.events.find(e => e.e === 'roll')).toMatchObject({ test: 'rush', die: 2, ok: true });
        expect(r.state.players.h7!.at).toEqual({ x: 1, y: 18 });
    });

    it('picking up the ball and walking into the end zone scores', () => {
        let { state } = newMatch(setup(), HOME_FIRST, { quickStart: true });
        // Test-only shortcut: hand Otto the ball one square from the end zone.
        state.players.h7!.at = { x: 0, y: 1 };
        state.ball = { at: { x: 0, y: 1 }, carrier: 'h7' };
        state = act(state, 'home', { t: 'activate', player: 'h7', as: 'move' }).state;
        const r = act(state, 'home', { t: 'step', to: { x: 0, y: 0 } });
        expect(kinds(r.events)).toContain('touchdown');
        expect(r.state.score).toEqual({ home: 1, away: 0 });
        // A new drive: the scorers kick, so they set up first.
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'setup' });
        expect(r.state.ball).toEqual({ at: null, carrier: null });
        expect(r.state.players.h7!.at).toBeNull();
    });
});

describe('the ball', () => {
    it('a failed pick-up bounces the ball and is a turnover', () => {
        let { state } = newMatch(setup(), HOME_FIRST, { quickStart: true });
        state = act(state, 'home', { t: 'activate', player: 'h7', as: 'move' }).state;   // Otto (5,14), ball (5,15)
        let r = act(state, 'home', { t: 'step', to: { x: 5, y: 15 } }, [1]);
        expect(awaiting(r.state)?.prompt).toBe('roll');
        r = act(r.state, 'home', { t: 'reroll', use: false }, [2]);                      // d8 = 2 → straight up
        expect(r.events.find(e => e.e === 'ballBounce')).toMatchObject({ from: { x: 5, y: 15 }, to: { x: 5, y: 14 } });
        expect(r.state.ball).toEqual({ at: { x: 5, y: 14 }, carrier: null });
        expect(kinds(r.events)).toContain('turnover');
        expect(r.state.active).toBe('away');
    });

    it('a bounce off the pitch is thrown back in by the crowd', () => {
        let { state } = newMatch(setup(), HOME_FIRST, { quickStart: true });
        state.ball = { at: { x: 0, y: 15 }, carrier: null };
        state.players.h7!.at = { x: 1, y: 15 };
        state = act(state, 'home', { t: 'activate', player: 'h7', as: 'move' }).state;
        // pick-up fails, no reroll; bounce d8=4 (left, off pitch); throw-in d6=3 (straight in), 2d6 = 1+2
        let r = act(state, 'home', { t: 'step', to: { x: 0, y: 15 } }, [1]);
        r = act(r.state, 'home', { t: 'reroll', use: false }, [4, 3, 1, 2]);
        expect(r.events.find(e => e.e === 'throwIn')).toMatchObject({ from: { x: 0, y: 15 }, to: { x: 3, y: 15 } });
        expect(r.state.ball).toEqual({ at: { x: 3, y: 15 }, carrier: null });
    });
});

describe('blocking', () => {
    it('2 dice, attacker picks POW: push, follow up, knock down', () => {
        const s = setup('block', m => { m.home.players[1]!.st = 4; });
        let { state } = newMatch(s, HOME_FIRST, { quickStart: true });
        state = act(state, 'home', { t: 'activate', player: 'h2', as: 'block' }).state;   // Jorgen (5,10)
        let r = act(state, 'home', { t: 'block', target: 'a2' }, [6, 3]);                // POW, PUSH
        expect(r.events.find(e => e.e === 'blockDice')).toMatchObject({ dice: ['POW', 'PUSH'], chooser: 'home' });
        expect(legalActions(r.state, 'home')).toContainEqual({ t: 'reroll', use: true });

        r = act(r.state, 'home', { t: 'chooseDie', i: 0 });
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'push' });
        r = act(r.state, 'home', { t: 'pushTo', to: { x: 5, y: 8 } });
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'followUp' });
        r = act(r.state, 'home', { t: 'followUp', yes: true }, [1, 1]);
        expect(r.state.players.h2!.at).toEqual({ x: 5, y: 9 });
        expect(r.state.players.a2!).toMatchObject({ at: { x: 5, y: 8 }, state: 'prone' });
        expect(r.state.turnover).toBe(false);
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'turn' });
    });

    it('pushed onto the ball: the follow-up comes first, then the ball bounces (and the follower must catch it)', () => {
        const s = setup('block', m => { m.home.players[1]!.st = 4; });
        let { state } = newMatch(s, HOME_FIRST, { quickStart: true });
        state.ball = { at: { x: 5, y: 8 }, carrier: null };          // loose, right behind the target
        state = act(state, 'home', { t: 'activate', player: 'h2', as: 'block' }).state;
        let r = act(state, 'home', { t: 'block', target: 'a2' }, [6, 3]);
        r = act(r.state, 'home', { t: 'chooseDie', i: 0 });
        r = act(r.state, 'home', { t: 'pushTo', to: { x: 5, y: 8 } });
        expect(kinds(r.events)).not.toContain('ballBounce');           // no dice before the follow-up
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'followUp' });
        // bounce d8=7 (straight back, into the square Jorgen now stands in): he catches on a 6; then armour 1+1
        r = act(r.state, 'home', { t: 'followUp', yes: true }, [7, 6, 1, 1]);
        const k = kinds(r.events);
        expect(k.indexOf('followUp')).toBeLessThan(k.indexOf('ballBounce'));
        expect(k.indexOf('ballBounce')).toBeLessThan(k.indexOf('armour'));
        expect(r.state.players.h2!.at).toEqual({ x: 5, y: 9 });
        expect(r.state.ball).toEqual({ at: { x: 5, y: 9 }, carrier: 'h2' });
    });

    it('the weaker side lets the defender choose', () => {
        const s = setup('weak', m => { m.away.players[1]!.st = 4; });
        let { state } = newMatch(s, HOME_FIRST, { quickStart: true });
        state = act(state, 'home', { t: 'activate', player: 'h2', as: 'block' }).state;
        const r = act(state, 'home', { t: 'block', target: 'a2' }, [1, 6]);
        // Home can still decide to reroll first; then away picks the die.
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'block' });
        const r2 = act(r.state, 'home', { t: 'reroll', use: false });
        expect(awaiting(r2.state)).toEqual({ coach: 'away', prompt: 'block' });
        expect(legalActions(r2.state, 'home')).toEqual([]);
    });
});

// ── Fuzz: random legal play keeps the state consistent and replays exactly ──

function invariants(s: MatchState) {
    const seen = new Set<string>();
    for (const p of Object.values(s.players)) {
        if (!p.at) continue;
        const k = `${p.at.x},${p.at.y}`;
        expect(seen.has(k), `two players on ${k}`).toBe(false);
        seen.add(k);
    }
    if (s.ball.carrier) {
        const c = s.players[s.ball.carrier]!;
        expect(c.state).toBe('standing');
        expect(c.at).toEqual(s.ball.at);
    } else if (s.status === 'play' && s.ball.at) {
        const occ = playerAt(s, s.ball.at);
        if (occ && s.stack.every(f => f.kind === 'turn' || f.kind === 'activation')) expect(occ.state).not.toBe('standing');
    }
}

function randomGame(seed: string, maxActions = 4000) {
    const s = setup(seed);
    let { state } = newMatch(s);
    const log: LoggedAction[] = [];
    let rnd = 0;
    for (const ch of seed) rnd = (rnd * 31 + ch.charCodeAt(0)) >>> 0;
    const next = () => (rnd = (Math.imul(rnd, 1664525) + 1013904223) >>> 0) / 2 ** 32;
    for (let i = 0; i < maxActions && state.status === 'play'; i++) {
        const w = awaiting(state)!;
        expect(w).not.toBeNull();
        const acts = legalActions(state, w.coach);
        expect(acts.length).toBeGreaterThan(0);
        expect(legalActions(state, w.coach === 'home' ? 'away' : 'home')).toEqual([]);
        // Set up with the default formation; bias towards finishing activations/turns so games end.
        const auto = acts.find(a => a.t === 'setupAuto');
        const done = acts.find(a => a.t === 'setupDone');
        const ender = acts.find(a => a.t === 'endActivation' || a.t === 'endTurn');
        const a = done && (!auto || state.stack.some(f => f.kind === 'setup' && f.mode === 'setup' && Object.values(state.players).some(p => p.team === f.coach && p.at)))
            ? done : auto ?? (ender && next() < 0.15 ? ender : acts[Math.floor(next() * acts.length)]!);
        state = apply(state, w.coach, a).state;
        log.push({ coach: w.coach, action: a });
        invariants(state);
    }
    return { s, state, log };
}

describe('fuzz', () => {
    for (const seed of ['alpha', 'bravo', 'charlie', 'delta', 'echo']) {
        it(`random game "${seed}" stays consistent and replays exactly`, () => {
            const { s, state, log } = randomGame(seed);
            expect(state.status).toBe('over');
            expect(JSON.stringify(replay(s, log))).toBe(JSON.stringify(state));
        });
    }
});

describe('conceding', () => {
    it('either coach may concede at any moment: the match ends and replays the same', () => {
        const { state } = newMatch(setup(), HOME_FIRST, { quickStart: true });
        expect(awaiting(state)?.coach).toBe('home');
        const r = act(state, 'away', { t: 'concede' });          // not away's decision, still allowed
        expect(r.state.status).toBe('over');
        expect(r.state.conceded).toBe('away');
        expect(kinds(r.events)).toEqual(['conceded', 'gameOver']);
        expect(legalActions(r.state, 'home')).toEqual([]);
        expect(legalActions(state, 'home').some(a => a.t === 'concede')).toBe(false);   // never offered as a move
        expect(() => act(r.state, 'home', { t: 'concede' })).toThrow(IllegalAction);
        const again = replay(setup(), [{ coach: 'away', action: { t: 'concede' } }], { quickStart: true });
        expect(again.conceded).toBe('away');
    });
});
