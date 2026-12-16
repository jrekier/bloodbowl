// The Bretonnians' skills (2025 rulebook, Designer's Commentary of Nov 2026), each with forced dice: Nerves of Steel,
// Steady Footing (in his own activation only), Hit and Run — and Brawler, once an activation.
// Block dice: 1 Player Down, 2 Both Down, 3–4 Push, 5 Stumble, 6 POW.
import { describe, expect, it } from 'vitest';
import {
    apply, awaiting, legalActions, newMatch, passTarget,
    type Action, type Coach, type GameEvent, type MatchState,
} from '../src/index.js';
import { setup } from './fixtures.js';

const act = (s: MatchState, a: Action, forced: number[] = [], c: Coach = 'home') => apply(s, c, a, forced);
const evs = <K extends GameEvent['e']>(r: { events: GameEvent[] }, k: K) => r.events.filter(e => e.e === k) as Extract<GameEvent, { e: K }>[];

/** A cleared pitch, `coin` 1: home to move (4: away). Jorgen (h2, MA 7) at (5,10) facing Ugroth (a2) at (5,9); `more` places others. */
function scene(arrange?: (s: MatchState) => void, more: Record<string, { x: number; y: number }> = {}, coin = 1) {
    const { state } = newMatch(setup('bretonnians', m => { m.ruleset = 'bb7'; }), [coin], { quickStart: true });
    for (const p of Object.values(state.players)) { p.at = null; p.state = 'reserve'; }
    const at = { h2: { x: 5, y: 10 }, a2: { x: 5, y: 9 }, ...more };
    for (const [id, q] of Object.entries(at)) Object.assign(state.players[id]!, { at: q, state: 'standing' });
    state.ball = { at: { x: 0, y: 0 }, carrier: null };
    arrange?.(state);
    return state;
}
const give = (id: string, ...skills: string[]) => (s: MatchState) => { s.players[id]!.skills.push(...skills); };
const both = (...fs: ((s: MatchState) => void)[]) => (s: MatchState) => fs.forEach(f => f(s));
const noRerolls = (s: MatchState) => { s.rerolls.home = 0; s.rerolls.away = 0; };
const block = (s: MatchState, dice: number[]) => act(act(s, { t: 'activate', player: 'h2', as: 'block' }).state, { t: 'block', target: 'a2' }, dice);

describe('Nerves of Steel', () => {
    it('no modifier for being marked on his pass', () => {
        const at = { h5: { x: 5, y: 14 }, a1: { x: 5, y: 13 } };
        const to = { x: 5, y: 11 };
        const plain = passTarget(scene(undefined, at), 'h5', to).target;
        expect(passTarget(scene(give('h5', 'Nerves of Steel'), at), 'h5', to).target).toBe(plain - 1);
    });

    it('nor on his catch (a hand-off to a marked catcher)', () => {
        const handoff = (nerves: boolean) => {
            const s = scene(both(nerves ? give('h4', 'Nerves of Steel') : () => {}, st => { st.ball = { at: { x: 2, y: 14 }, carrier: 'h5' }; }),
                { h5: { x: 2, y: 14 }, h4: { x: 2, y: 13 }, a1: { x: 2, y: 12 } });
            const r = act(act(s, { t: 'activate', player: 'h5', as: 'handoff' }).state, { t: 'handoff', to: 'h4' }, [6]);
            return evs(r, 'roll').find(e => e.test === 'catch')!.mod;
        };
        expect(handoff(false)).toBe(-1);
        expect(handoff(true)).toBe(0);
    });
});

describe('Steady Footing', () => {
    const steady = give('h2', 'Steady Footing');

    it('in his own Block, a Player Down: a 6 keeps him on his feet, no turnover', () => {
        let r = block(scene(steady), [1]);
        r = act(r.state, { t: 'chooseDie', i: 0 }, [6]);
        expect(evs(r, 'roll')).toEqual([expect.objectContaining({ trait: 'Steady Footing', target: 6, die: 6, ok: true })]);
        expect(r.state.players.h2!.state).toBe('standing');
        expect(evs(r, 'knockedDown')).toEqual([]);
        expect(evs(r, 'turnover')).toEqual([]);
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'turn' });
    });

    it('anything but a 6: down he goes, a turnover', () => {
        let r = block(scene(both(steady, noRerolls)), [1]);
        r = act(r.state, { t: 'chooseDie', i: 0 }, [5, 1, 1]);
        expect(r.state.players.h2!.state).toBe('prone');
        expect(evs(r, 'turnover')).toHaveLength(1);
    });

    it('a team re-roll may be used on it', () => {
        let r = block(scene(steady), [1]);
        r = act(r.state, { t: 'chooseDie', i: 0 }, [5]);
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'roll' });
        r = act(r.state, { t: 'reroll', use: true }, [6]);
        expect(r.state.players.h2!.state).toBe('standing');
    });

    it('a failed rush: he stays up in the square, the square counts, and he carries on', () => {
        let r = act(scene(both(steady, noRerolls), { a2: { x: 0, y: 19 } }), { t: 'activate', player: 'h2', as: 'move' });
        r.state.players.h2!.moveUsed = 7;
        r = act(r.state, { t: 'step', to: { x: 5, y: 11 } }, [1, 6]);
        expect(r.state.players.h2).toMatchObject({ at: { x: 5, y: 11 }, state: 'standing', moveUsed: 8 });
        expect(evs(r, 'turnover')).toEqual([]);
        expect(legalActions(r.state, 'home').some(a => a.t === 'step')).toBe(true);
    });

    it('not in the other side’s turn: blocked by them, he just goes down', () => {
        // away to move: Ugroth blocks Jorgen, POW
        let r = act(scene(steady, {}, 4), { t: 'activate', player: 'a2', as: 'block' }, [], 'away');
        r = act(r.state, { t: 'block', target: 'h2' }, [6], 'away');
        r = act(r.state, { t: 'chooseDie', i: 0 }, [], 'away');
        if (awaiting(r.state)?.prompt === 'push') r = act(r.state, { t: 'pushTo', to: { x: 5, y: 11 } }, [], 'away');
        r = act(r.state, { t: 'followUp', yes: false }, [1, 1], 'away');
        expect(evs(r, 'roll').some(e => e.trait === 'Steady Footing')).toBe(false);
        expect(r.state.players.h2!.state).toBe('prone');
    });
});

describe('Hit and Run', () => {
    /** Jorgen pushes Ugroth back to (5,8) and stays put. */
    const pushed = (arrange?: (s: MatchState) => void) => {
        let r = block(scene(arrange), [3]);
        r = act(r.state, { t: 'chooseDie', i: 0 });
        r = act(r.state, { t: 'pushTo', to: { x: 5, y: 8 } });
        return act(r.state, { t: 'followUp', yes: false });
    };

    it('after his block, one free square away from every opponent: no dodge, no movement used', () => {
        const r = pushed(give('h2', 'Hit and Run'));
        const to = legalActions(r.state, 'home').flatMap(a => (a.t === 'hitAndRun' ? [a.to] : []));
        // not next to Ugroth (now at 5,8): the row behind and the squares either side
        expect(new Set(to.map(q => `${q.x},${q.y}`))).toEqual(new Set(['4,10', '6,10', '4,11', '5,11', '6,11']));
        const r2 = act(r.state, { t: 'hitAndRun', to: { x: 5, y: 11 } });
        expect(r2.state.players.h2).toMatchObject({ at: { x: 5, y: 11 }, moveUsed: 0 });
        expect(evs(r2, 'roll')).toEqual([]);
        expect(awaiting(r2.state)).toEqual({ coach: 'home', prompt: 'turn' });
    });

    it('without the skill, the Block ends his action', () => {
        expect(awaiting(pushed().state)).toEqual({ coach: 'home', prompt: 'turn' });
    });

    it('after a Blitz’s block too, once', () => {
        let r = act(scene(give('h2', 'Hit and Run')), { t: 'activate', player: 'h2', as: 'blitz' });
        r = act(r.state, { t: 'block', target: 'a2' }, [3]);
        r = act(r.state, { t: 'chooseDie', i: 0 });
        r = act(r.state, { t: 'pushTo', to: { x: 5, y: 8 } });
        r = act(r.state, { t: 'followUp', yes: false });
        expect(legalActions(r.state, 'home')).toContainEqual({ t: 'hitAndRun', to: { x: 5, y: 11 } });
        r = act(r.state, { t: 'hitAndRun', to: { x: 5, y: 11 } });
        expect(legalActions(r.state, 'home').some(a => a.t === 'hitAndRun')).toBe(false);
        expect(legalActions(r.state, 'home').some(a => a.t === 'step')).toBe(true);     // the Blitz's move goes on
    });
});

describe('Brawler, once an activation', () => {
    it('with Frenzy, only on the first block', () => {
        let r = block(scene(both(give('h2', 'Brawler', 'Frenzy'), noRerolls)), [2]);
        r = act(r.state, { t: 'rerollDie', skill: 'Brawler', i: 0 }, [3]);
        r = act(r.state, { t: 'chooseDie', i: 0 });
        r = act(r.state, { t: 'pushTo', to: { x: 5, y: 8 } }, [2]);           // Frenzy: he follows and hits again: Both Down
        expect(evs(r, 'blockDice').at(-1)).toMatchObject({ dice: ['BOTH_DOWN'] });
        expect(legalActions(r.state, 'home')).toEqual([{ t: 'chooseDie', i: 0 }]);
    });
});
