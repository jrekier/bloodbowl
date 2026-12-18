// Wood Elf skills (BB2025): Jump (core rule), Leap, Safe Pair of Hands, Take Root, Strong Arm, Timmm-ber! — forced dice.
// Block dice: 1 Player Down, 2 Both Down, 3–4 Push, 5 Stumble, 6 POW.
import { describe, expect, it } from 'vitest';
import {
    apply, jumpMod, legalActions, moveOptions, newMatch, ttmPreview,
    type Action, type Coach, type GameEvent, type MatchState,
} from '../src/index.js';
import { setup } from './fixtures.js';

const act = (s: MatchState, a: Action, forced: number[] = [], c: Coach = 'home') => apply(s, c, a, forced);
const evs = <K extends GameEvent['e']>(r: { events: GameEvent[] }, k: K) => r.events.filter(e => e.e === k) as Extract<GameEvent, { e: K }>[];

/** Home to move on a cleared pitch: Jorgen (h2) at (5,10), Ugroth (a2) at (5,9), Kurt (h4, MA 8, AG 3) at (5,12). */
function scene(arrange?: (s: MatchState) => void, more: Record<string, { x: number; y: number }> = {}) {
    const { state } = newMatch(setup('wood-elves', m => { m.ruleset = 'bb7'; }), [1], { quickStart: true });
    for (const p of Object.values(state.players)) { p.at = null; p.state = 'reserve'; }
    const at = { h2: { x: 5, y: 10 }, a2: { x: 5, y: 9 }, h4: { x: 5, y: 12 }, ...more };
    for (const [id, q] of Object.entries(at)) Object.assign(state.players[id]!, { at: q, state: 'standing' });
    state.ball = { at: { x: 0, y: 0 }, carrier: null };
    arrange?.(state);
    return state;
}
const give = (id: string, ...skills: string[]) => (s: MatchState) => { s.players[id]!.skills.push(...skills); };
const both = (...fs: ((s: MatchState) => void)[]) => (s: MatchState) => fs.forEach(f => f(s));
const jumps = (s: MatchState) => legalActions(s, 'home').flatMap(a => (a.t === 'jump' ? [a.to] : []));
const down = (id: string) => (s: MatchState) => { s.players[id]!.state = 'prone'; };

describe('Jump (any player, over a Prone or Stunned player)', () => {
    // Grukk (a1) lies prone at (5,11), between Kurt and Jorgen
    const jumpScene = (arrange?: (s: MatchState) => void) => scene(both(down('a1'), s => { arrange?.(s); }), { a1: { x: 5, y: 11 } });

    it('to an empty square next to the downed player but not next to himself', () => {
        const r = act(jumpScene(), { t: 'activate', player: 'h4', as: 'move' });
        expect(jumps(r.state)).toEqual(expect.arrayContaining([{ x: 4, y: 10 }, { x: 6, y: 10 }]));
        expect(jumps(r.state)).toHaveLength(2);                     // (5,10) is Jorgen's; nothing else touches Grukk
    });

    it('two squares, an Agility test less the markers (the more marked square), no dodge; he may go on', () => {
        let r = act(jumpScene(), { t: 'activate', player: 'h4', as: 'move' });
        r = act(r.state, { t: 'jump', to: { x: 6, y: 10 } }, [4]);   // Ugroth marks (6,10): −1
        expect(evs(r, 'roll')).toEqual([expect.objectContaining({ test: 'jump', target: 3, mod: -1, die: 4, ok: true })]);
        expect(r.state.players.h4!.at).toEqual({ x: 6, y: 10 });
        expect(r.state.players.h4!.moveUsed).toBe(2);
        expect(legalActions(r.state, 'home').some(a => a.t === 'step')).toBe(true);
    });

    it('a failure: he lands and falls over there; a natural 1: he falls in his own square', () => {
        const fail = act(act(jumpScene(s => { s.rerolls.home = 0; }), { t: 'activate', player: 'h4', as: 'move' }).state, { t: 'jump', to: { x: 6, y: 10 } }, [3, 1, 1]);
        expect(fail.state.players.h4).toMatchObject({ at: { x: 6, y: 10 }, state: 'prone' });
        expect(evs(fail, 'turnover')).toHaveLength(1);
        const one = act(act(jumpScene(s => { s.rerolls.home = 0; }), { t: 'activate', player: 'h4', as: 'move' }).state, { t: 'jump', to: { x: 6, y: 10 } }, [1, 1, 1]);
        expect(one.state.players.h4).toMatchObject({ at: { x: 5, y: 12 }, state: 'prone' });
        expect(evs(one, 'turnover')).toHaveLength(1);
    });

    it('nothing to jump over: no jump', () => {
        const r = act(scene(), { t: 'activate', player: 'h4', as: 'move' });
        expect(jumps(r.state)).toEqual([]);
    });
});

describe('Leap', () => {
    it('over any adjacent square, to any empty square two away', () => {
        const r = act(scene(give('h4', 'Leap')), { t: 'activate', player: 'h4', as: 'move' });
        expect(jumps(r.state)).toEqual(expect.arrayContaining([{ x: 7, y: 12 }, { x: 5, y: 14 }, { x: 3, y: 10 }]));
        expect(jumps(r.state)).not.toContainEqual({ x: 5, y: 10 });      // Jorgen
    });

    it('takes one off the markers\' modifier, to no better than −1', () => {
        const s = scene(give('h4', 'Leap'), { a3: { x: 7, y: 9 } });     // (6,10): Ugroth and Drukk mark it
        expect(jumpMod(s, s.players.h4!, { x: 5, y: 12 }, { x: 6, y: 10 })).toBe(-1);
        expect(jumpMod(s, s.players.h4!, { x: 5, y: 12 }, { x: 4, y: 10 })).toBe(-1);   // only Ugroth: stays −1
        expect(jumpMod(s, s.players.h4!, { x: 5, y: 12 }, { x: 5, y: 14 })).toBe(0);
        const plain = scene(undefined, { a3: { x: 7, y: 9 } });
        expect(jumpMod(plain, plain.players.h4!, { x: 5, y: 12 }, { x: 6, y: 10 })).toBe(-2);
    });

    it('no Leap or Jump for a Pogo player (he has his own bound)', () => {
        const r = act(scene(both(give('h4', 'Pogo'), down('a1')), { a1: { x: 5, y: 11 } }), { t: 'activate', player: 'h4', as: 'move' });
        expect(jumps(r.state)).toEqual([]);
    });
});

describe('Safe Pair of Hands', () => {
    it('going down with the ball he puts it in an empty square beside him: no bounce', () => {
        const s = scene(both(give('h4', 'Leap', 'Safe Pair of Hands'), st => { st.rerolls.home = 0; st.ball = { at: { x: 5, y: 12 }, carrier: 'h4' }; }));
        let r = act(act(s, { t: 'activate', player: 'h4', as: 'move' }).state, { t: 'jump', to: { x: 7, y: 12 } }, [2]);
        const opts = legalActions(r.state, 'home');
        expect(opts.every(a => a.t === 'safeHands')).toBe(true);
        expect(opts).toContainEqual({ t: 'safeHands', to: { x: 8, y: 12 } });
        r = act(r.state, { t: 'safeHands', to: { x: 8, y: 12 } }, [1, 1]);
        expect(r.state.ball).toEqual({ at: { x: 8, y: 12 }, carrier: null });
        expect(evs(r, 'bounce' as GameEvent['e'])).toEqual([]);
        expect(r.state.players.h4!.state).toBe('prone');
        expect(r.state.turnover || r.state.active === 'away').toBe(true);
    });

    it('without the skill the ball bounces as ever', () => {
        const s = scene(both(give('h4', 'Leap'), st => { st.rerolls.home = 0; st.ball = { at: { x: 5, y: 12 }, carrier: 'h4' }; }));
        const r = act(act(s, { t: 'activate', player: 'h4', as: 'move' }).state, { t: 'jump', to: { x: 7, y: 12 } }, [2, 1, 1, 3]);
        expect(legalActions(r.state, 'home').some(a => a.t === 'safeHands')).toBe(false);
        expect(r.state.ball.at).not.toEqual({ x: 7, y: 12 });
    });
});

describe('Take Root', () => {
    const rooted = (arrange?: (s: MatchState) => void) => scene(both(give('h2', 'Take Root'), s => { s.rerolls.home = 0; arrange?.(s); }));

    it('a D6 after declaring: on a 2+ he acts as normal', () => {
        const r = act(rooted(), { t: 'activate', player: 'h2', as: 'move' }, [2]);
        expect(evs(r, 'roll')).toEqual([expect.objectContaining({ test: 'trait', trait: 'Take Root', ok: true })]);
        expect(r.state.players.h2!.rooted).toBeFalsy();
        expect(legalActions(r.state, 'home').some(a => a.t === 'step')).toBe(true);
    });

    it('on a 1 he is Rooted: no move, no follow-up — but he may still block', () => {
        const r = act(rooted(), { t: 'activate', player: 'h2', as: 'blitz' }, [1]);
        expect(r.state.players.h2!.rooted).toBe(true);
        const acts = legalActions(r.state, 'home');
        expect(acts.some(a => a.t === 'step' || a.t === 'jump')).toBe(false);
        expect(acts).toContainEqual({ t: 'block', target: 'a2' });
        expect(moveOptions(r.state, 'h2')).toEqual({});
        let b = act(r.state, { t: 'block', target: 'a2' }, [3]);   // Push
        b = act(b.state, { t: 'chooseDie', i: 0 });
        expect(b.state.stack.at(-1)!.kind).toBe('push');
        b = act(b.state, { t: 'pushTo', to: { x: 5, y: 8 } });
        expect(b.state.players.a2!.at).toEqual({ x: 5, y: 8 });
        expect(legalActions(b.state, 'home').some(a => a.t === 'followUp')).toBe(false);
        expect(b.state.players.h2!.at).toEqual({ x: 5, y: 10 });
    });

    it('a Rooted player is not pushed back', () => {
        const s = scene(st => { st.players.a2!.skills.push('Take Root'); st.players.a2!.rooted = true; });
        const b = act(act(s, { t: 'activate', player: 'h2', as: 'block' }).state, { t: 'block', target: 'a2' }, [3]);
        const r = act(b.state, { t: 'chooseDie', i: 0 });
        expect(r.state.players.a2!.at).toEqual({ x: 5, y: 9 });
        expect(evs(r, 'skill')).toContainEqual(expect.objectContaining({ player: 'a2', skill: 'Take Root' }));
    });

    it('it ends when he goes down', () => {
        const s = scene(st => { st.players.h2!.rooted = true; st.players.h2!.state = 'prone'; });
        expect(moveOptions(s, 'h2')).not.toEqual({});
    });
});

describe('Strong Arm', () => {
    it('+1 to the Throw Team-mate test', () => {
        const s = scene(give('h2', 'Throw Team-Mate'));
        const sa = scene(give('h2', 'Throw Team-Mate', 'Strong Arm'));
        const to = { x: 5, y: 14 };
        expect(ttmPreview(sa, 'h2', to).target).toBe(ttmPreview(s, 'h2', to).target - 1);
    });
});

describe('Timmm-ber!', () => {
    it('MA 2 or less standing up: +1 for each Open, Standing team-mate beside him', () => {
        // Jorgen (MA 2, prone) at (5,10); Max (h6) open at (4,11), Bruno (h3) at (6,10) is marked by Ugroth
        const s = scene(both(give('h2', 'Timmm-ber!'), down('h2'), st => { st.players.h2!.ma = 2; }), { h6: { x: 4, y: 11 }, h3: { x: 6, y: 10 } });
        const r = act(s, { t: 'activate', player: 'h2', as: 'move' }, [3]);
        expect(evs(r, 'roll')).toEqual([expect.objectContaining({ test: 'standUp', target: 4, mod: 1, die: 3, ok: true })]);
        expect(r.state.players.h2!.state).toBe('standing');
    });
});
