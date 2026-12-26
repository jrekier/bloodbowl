// Animosity (all) (BB2025, Chaos Renegades): before a pass or hand-off to a team-mate, a D6; on a 1 he refuses,
// keeps the ball and his activation ends (no turnover). Dice forced.
import { describe, expect, it } from 'vitest';
import { apply, awaiting, newMatch, type Action, type GameEvent, type MatchState } from '../src/index.js';
import { setup } from './fixtures.js';

const evs = <K extends GameEvent['e']>(r: { events: GameEvent[] }, k: K) => r.events.filter(e => e.e === k) as Extract<GameEvent, { e: K }>[];
const animosityRolls = (r: { events: GameEvent[] }) => evs(r, 'roll').filter(e => e.trait === 'Animosity');

/** Home to move: h5 holds the ball at (5,14) and has Animosity; h4 next to him at (5,13) or further off. */
function scene(h4: { x: number; y: number }, rerolls = 0, animosity = true): MatchState {
    const { state } = newMatch(setup('animosity', m => { m.ruleset = 'bb7'; }), [1], { quickStart: true });
    for (const p of Object.values(state.players)) { p.at = null; p.state = 'reserve'; }
    for (const [id, q] of Object.entries({ h5: { x: 5, y: 14 }, h4 })) Object.assign(state.players[id]!, { at: q, state: 'standing' });
    const h5 = state.players.h5!;
    h5.skills = h5.skills.filter(k => k !== 'Pass' && k !== 'Loner');
    if (animosity) h5.skills.push('Animosity');
    state.ball = { at: { x: 5, y: 14 }, carrier: 'h5' };
    state.rerolls = { home: rerolls, away: 0 };
    return state;
}
const handoff = (s: MatchState, dice: number[]) => {
    const r = apply(s, 'home', { t: 'activate', player: 'h5', as: 'handoff' } as Action);
    return apply(r.state, 'home', { t: 'handoff', to: 'h4' } as Action, dice);
};
const pass = (s: MatchState, to: { x: number; y: number }, dice: number[]) => {
    const r = apply(s, 'home', { t: 'activate', player: 'h5', as: 'pass' } as Action);
    return apply(r.state, 'home', { t: 'throw', to } as Action, dice);
};
const next = { x: 5, y: 13 };

describe('Animosity', () => {
    it('a 1 before the hand-off: he refuses, keeps the ball, his activation ends, no turnover', () => {
        const r = handoff(scene(next), [1]);
        expect(animosityRolls(r)).toEqual([expect.objectContaining({ player: 'h5', die: 1, ok: false })]);
        expect(evs(r, 'skill')).toContainEqual(expect.objectContaining({ player: 'h5', skill: 'Animosity' }));
        expect(r.state.ball).toMatchObject({ carrier: 'h5' });
        expect(evs(r, 'handoff')).toEqual([]);
        expect(evs(r, 'turnover')).toEqual([]);
        expect(r.state.players.h5!.acted).toBe(true);
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'turn' });
    });

    it('a 2 or better: the hand-off goes ahead', () => {
        const r = handoff(scene(next), [2, 6]);
        expect(animosityRolls(r)).toEqual([expect.objectContaining({ die: 2, ok: true })]);
        expect(evs(r, 'handoff')).toHaveLength(1);
        expect(r.state.ball.carrier).toBe('h4');
    });

    it('a pass to a team-mate rolls for it too; a refusal stops the throw', () => {
        const far = { x: 5, y: 10 };
        const no = pass(scene(far), far, [1]);
        expect(evs(no, 'pass')).toEqual([]);
        expect(no.state.ball.carrier).toBe('h5');
        const yes = pass(scene(far), far, [3, 6, 6]);
        expect(animosityRolls(yes)).toHaveLength(1);
        expect(evs(yes, 'pass')[0]).toMatchObject({ result: 'accurate' });
        expect(yes.state.ball.carrier).toBe('h4');
    });

    it('no roll for a pass to an empty square, nor without the trait', () => {
        expect(animosityRolls(pass(scene(next), { x: 5, y: 9 }, [6, 3, 3, 3]))).toEqual([]);
        expect(animosityRolls(handoff(scene(next, 0, false), [6]))).toEqual([]);
    });

    it('the 1 can be re-rolled with a team re-roll, and the match waits on that as plain JSON', () => {
        let r = handoff(scene(next, 1), [1]);
        expect(awaiting(r.state)).toMatchObject({ coach: 'home', prompt: 'roll' });
        const saved = JSON.parse(JSON.stringify(r.state)) as MatchState;
        r = apply(saved, 'home', { t: 'reroll', use: true } as Action, [4, 6]);
        expect(evs(r, 'handoff')).toHaveLength(1);
        expect(r.state.ball.carrier).toBe('h4');
    });

    it('Animosity (Goblin): a roll for a Goblin team-mate, none for a Skaven or a Snotling', () => {
        const to = (position: string) => {
            const s = scene(next, 0, false);
            s.players.h5!.skills.push('Animosity (Goblin)');
            s.players.h4!.position = position;
            return s;
        };
        const no = handoff(to('Goblin Lineman'), [1]);
        expect(animosityRolls(no)).toEqual([expect.objectContaining({ player: 'h5', die: 1, ok: false })]);
        expect(no.state.ball.carrier).toBe('h5');
        expect(evs(no, 'turnover')).toEqual([]);
        for (const mate of ['Skaven Clanrat', 'Snotling Lineman', 'Troll']) {
            const r = handoff(to(mate), [6]);
            expect(animosityRolls(r), mate).toEqual([]);
            expect(r.state.ball.carrier, mate).toBe('h4');
        }
    });
});
