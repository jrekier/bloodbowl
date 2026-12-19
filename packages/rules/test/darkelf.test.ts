// Dark Elf skills (BB2025): Dump-off and Punt. Dice forced.
// Dump-off: right before a Block (or Stab, Vomit, Breathe Fire) on him is resolved, the ball carrier may throw a Quick
// Pass; it can't cause a turnover; then the block goes on (Nov 2026 Q&A: on a Blitz, after the move).
// Punt: a Special Action, one a turn, Move first; D6 direction on the throw-in template, D6 squares; caught or bounces;
// no turnover on the ground, a turnover in their hands or in the crowd.
import { describe, expect, it } from 'vitest';
import { apply, awaiting, legalActions, newMatch, type Action, type Coach, type GameEvent, type MatchState } from '../src/index.js';
import { setup } from './fixtures.js';

const act = (s: MatchState, a: Action, forced: number[] = [], c: Coach = 'home') => apply(s, c, a, forced);
const evs = <K extends GameEvent['e']>(r: { events: GameEvent[] }, k: K) => r.events.filter(e => e.e === k) as Extract<GameEvent, { e: K }>[];

function bare(seed: string, at: Record<string, { x: number; y: number }>) {
    const { state } = newMatch(setup(seed, m => { m.ruleset = 'bb7'; }), [1], { quickStart: true });
    for (const p of Object.values(state.players)) { p.at = null; p.state = 'reserve'; }
    for (const [id, q] of Object.entries(at)) Object.assign(state.players[id]!, { at: q, state: 'standing' });
    state.rerolls = { home: 0, away: 0 };
    return state;
}

describe('Dump-off', () => {
    /** Home to move: Jorgen (h2) at (5,10) facing Snaga (a5, PA 3, Dump-off) with the ball at (5,9); Azog (a4) free at (5,7). */
    function scene(dumpOff = true) {
        const s = bare('dump-off', { h2: { x: 5, y: 10 }, a5: { x: 5, y: 9 }, a4: { x: 5, y: 7 } });
        s.players.a5!.skills = s.players.a5!.skills.filter(k => k !== 'Pass');
        if (dumpOff) s.players.a5!.skills.push('Dump-off');
        s.ball = { at: { x: 5, y: 9 }, carrier: 'a5' };
        return s;
    }
    const block = (s: MatchState, as: 'block' | 'blitz' = 'block', dice: number[] = []) =>
        act(act(s, { t: 'activate', player: 'h2', as }).state, { t: 'block', target: 'a5' }, dice);

    it('before the dice, the target\'s coach may throw a Quick Pass (3 squares) or keep the ball', () => {
        const r = block(scene());
        expect(awaiting(r.state)?.coach).toBe('away');
        const to = legalActions(r.state, 'away').flatMap(a => (a.t === 'dumpOff' ? [a.to] : []));
        expect(to).toContainEqual({ x: 5, y: 7 });
        expect(to).toContainEqual(null);
        expect(to.every(q => !q || Math.max(Math.abs(q.x - 5), Math.abs(q.y - 9)) <= 3)).toBe(true);
        expect(evs(r, 'blockDice')).toEqual([]);
    });

    it('the pass is caught, then the block goes on; no turnover for anyone', () => {
        let r = block(scene());
        r = act(r.state, { t: 'dumpOff', to: { x: 5, y: 7 } }, [6, 6, 3], 'away');
        expect(evs(r, 'skill')).toContainEqual(expect.objectContaining({ player: 'a5', skill: 'Dump-off' }));
        expect(evs(r, 'pass')[0]).toMatchObject({ player: 'a5', range: 'Quick', result: 'accurate' });
        expect(r.state.ball.carrier).toBe('a4');
        expect(evs(r, 'blockDice')).toHaveLength(1);
        expect(evs(r, 'turnover')).toEqual([]);
        expect(r.state.active).toBe('home');
    });

    it('a fumbled Dump-off is no turnover either: the ball bounces and the block goes on', () => {
        let r = block(scene());
        r = act(r.state, { t: 'dumpOff', to: { x: 5, y: 7 } }, [1, 2, 3], 'away');
        expect(evs(r, 'pass')[0]).toMatchObject({ result: 'fumble' });
        expect(evs(r, 'ballBounce')).toHaveLength(1);
        expect(evs(r, 'turnover')).toEqual([]);
        expect(evs(r, 'blockDice')).toHaveLength(1);
        expect(r.state.active).toBe('home');
    });

    it('keeping the ball: the block is rolled as usual', () => {
        const r = act(block(scene()).state, { t: 'dumpOff', to: null }, [3], 'away');
        expect(evs(r, 'pass')).toEqual([]);
        expect(evs(r, 'blockDice')).toHaveLength(1);
    });

    it('on a Blitz too; never without the skill or the ball; the wait is plain JSON', () => {
        const blitz = block(scene(), 'blitz');
        expect(legalActions(blitz.state, 'away').some(a => a.t === 'dumpOff')).toBe(true);
        const saved = JSON.parse(JSON.stringify(blitz.state)) as MatchState;
        expect(act(saved, { t: 'dumpOff', to: { x: 5, y: 7 } }, [6, 6, 3], 'away').state.ball.carrier).toBe('a4');
        expect(evs(block(scene(false), 'block', [3]), 'blockDice')).toHaveLength(1);
        const noBall = scene(); noBall.ball = { at: { x: 0, y: 0 }, carrier: null };
        expect(evs(block(noBall, 'block', [3]), 'blockDice')).toHaveLength(1);
    });
});

describe('Punt', () => {
    /** Home to move: Kurt (h4, Punt) with the ball at (5,10). */
    function scene(more: Record<string, { x: number; y: number }> = {}, at = { x: 5, y: 10 }) {
        const s = bare('punt', { h4: at, ...more });
        s.players.h4!.skills.push('Punt');
        s.ball = { at: { ...at }, carrier: 'h4' };
        return s;
    }
    const punt = (s: MatchState, dir: { x: number; y: number }, dice: number[]) =>
        act(act(s, { t: 'activate', player: 'h4', as: 'punt' }).state, { t: 'punt', dir }, dice);
    const up = { x: 0, y: -1 };

    it('3–4: straight on, a D6 squares; on the ground it bounces, no turnover; his activation ends', () => {
        const r = punt(scene(), up, [3, 4, 1]);
        expect(evs(r, 'punt')[0]).toMatchObject({ player: 'h4', dirDie: 3, distDie: 4, to: { x: 5, y: 6 }, out: false });
        expect(evs(r, 'ballBounce')).toHaveLength(1);
        expect(evs(r, 'turnover')).toEqual([]);
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'turn' });
        expect(r.state.used.punt).toBe(true);
    });

    it('1–2 and 5–6: the diagonals', () => {
        expect(evs(punt(scene(), up, [1, 2, 1]), 'punt')[0]!.to).toEqual({ x: 3, y: 8 });
        expect(evs(punt(scene(), up, [6, 2, 1]), 'punt')[0]!.to).toEqual({ x: 7, y: 8 });
    });

    it('a team-mate where it comes down must catch it; an opponent who catches it is a turnover', () => {
        const ours = punt(scene({ h5: { x: 5, y: 6 } }), up, [3, 4, 6]);
        expect(ours.state.ball.carrier).toBe('h5');
        expect(evs(ours, 'turnover')).toEqual([]);
        const theirs = punt(scene({ a1: { x: 5, y: 6 } }), up, [3, 4, 6]);
        expect(theirs.state.ball.carrier).toBe('a1');
        expect(evs(theirs, 'turnover')).toHaveLength(1);
    });

    it('into the crowd: thrown back in, and a turnover', () => {
        const r = punt(scene({}, { x: 1, y: 10 }), { x: -1, y: 0 }, [3, 5, 3, 2, 1]);
        expect(evs(r, 'punt')[0]).toMatchObject({ to: { x: 0, y: 10 }, out: true });
        expect(evs(r, 'throwIn')).toHaveLength(1);
        expect(evs(r, 'turnover')).toHaveLength(1);
    });

    it('only with the ball; one a turn; a Prone player may declare it', () => {
        const s = scene(); s.ball = { at: { x: 5, y: 8 }, carrier: null };
        const r = act(s, { t: 'activate', player: 'h4', as: 'punt' });
        expect(legalActions(r.state, 'home').some(a => a.t === 'punt')).toBe(false);
        expect(legalActions(r.state, 'home').some(a => a.t === 'step')).toBe(true);
        const two = scene({ h5: { x: 2, y: 2 } }); two.players.h5!.skills.push('Punt');
        const after = punt(two, up, [3, 4, 1]);
        expect(legalActions(after.state, 'home').some(a => a.t === 'activate' && a.as === 'punt')).toBe(false);
        const prone = scene(); prone.players.h4!.state = 'prone';
        expect(legalActions(prone, 'home')).toContainEqual({ t: 'activate', player: 'h4', as: 'punt' });
    });
});
