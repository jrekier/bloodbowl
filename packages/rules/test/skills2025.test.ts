// Skills from the 2025 rulebook the league teams carry, each with forced dice.
import { describe, expect, it } from 'vitest';
import {
    apply, awaiting, blockDice, legalActions, newMatch,
    type Action, type Coach, type GameEvent, type MatchSetup, type MatchState,
} from '../src/index.js';
import { dodgeMod } from '../src/board.js';
import { passTarget } from '../src/planner.js';
import { setup } from './fixtures.js';

const act = (s: MatchState, a: Action, forced: number[] = [], c: Coach = 'home') => apply(s, c, a, forced);
const evs = <K extends GameEvent['e']>(r: { events: GameEvent[] }, k: K) => r.events.filter(e => e.e === k) as Extract<GameEvent, { e: K }>[];
const skill = (r: { events: GameEvent[] }, name: string) => evs(r, 'skill').find(e => e.skill === name);

/** Home to move, a cleared pitch: Jorgen (h2) at (5,10) facing Ugroth (a2, ST 3, AV 10) at (5,9); `more` places others. */
function scene(patch?: (m: MatchSetup) => void, more: Record<string, { x: number; y: number }> = {}, arrange?: (s: MatchState) => void) {
    const { state } = newMatch(setup('skills', m => { m.ruleset = 'bb7'; patch?.(m); }), [1], { quickStart: true });
    for (const p of Object.values(state.players)) { p.at = null; p.state = 'reserve'; }
    const at = { h2: { x: 5, y: 10 }, a2: { x: 5, y: 9 }, ...more };
    for (const [id, q] of Object.entries(at)) Object.assign(state.players[id]!, { at: q, state: 'standing' });
    state.ball = { at: { x: 0, y: 0 }, carrier: null };
    arrange?.(state);
    return state;
}
const give = (id: string, ...skills: string[]) => (s: MatchState) => { s.players[id]!.skills.push(...skills); };
const both = (...fs: ((s: MatchState) => void)[]) => (s: MatchState) => fs.forEach(f => f(s));

/** Jorgen blocks Ugroth: one POW die, pushed straight back, no follow-up; `armour` rolls the knock-down. */
function powBlock(s: MatchState, armour: number[]) {
    let r = act(s, { t: 'activate', player: 'h2', as: 'block' });
    r = act(r.state, { t: 'block', target: 'a2' }, [6]);
    r = act(r.state, { t: 'chooseDie', i: 0 });
    if (awaiting(r.state)?.prompt === 'push') r = act(r.state, { t: 'pushTo', to: { x: 5, y: 8 } });
    return act(r.state, { t: 'followUp', yes: false }, armour);
}

describe('Guard and Defensive', () => {
    // Lukas (h5) beside Ugroth, but marked by Grukk (a1) too
    const guarded = (arrange?: (s: MatchState) => void) => scene(undefined, { h5: { x: 4, y: 9 }, a1: { x: 3, y: 9 } }, arrange);

    it('a marked team-mate assists a block only with Guard', () => {
        expect(blockDice(guarded(), 'h2', 'a2').n).toBe(1);
        expect(blockDice(guarded(give('h5', 'Guard')), 'h2', 'a2')).toEqual({ n: 2, chooser: 'home' });
    });

    it('Defensive on one of his markers cancels Guard during the Defensive player’s opponent’s turn', () => {
        expect(blockDice(guarded(both(give('h5', 'Guard'), give('a1', 'Defensive'))), 'h2', 'a2').n).toBe(1);
    });

    it('but not during his own team’s turn: a defensive assist with Guard still counts when they block', () => {
        const s = guarded(both(give('h5', 'Guard'), give('a1', 'Defensive'), st => { st.active = 'away'; }));
        expect(blockDice(s, 'a2', 'h2')).toEqual({ n: 2, chooser: 'home' });
    });
});

describe('Claws and Iron Hard Skin', () => {
    it('Claws: a natural 8 breaks AV 10 on a player he knocks down', () => {
        const r = powBlock(scene(undefined, {}, give('h2', 'Claws')), [4, 4, 1, 2]);
        expect(evs(r, 'armour')[0]).toMatchObject({ dice: [4, 4], broken: true });
        expect(skill(r, 'Claws')).toBeTruthy();
    });

    it('without Claws the same 8 doesn’t', () => {
        const r = powBlock(scene(), [4, 4]);
        expect(evs(r, 'armour')[0]).toMatchObject({ broken: false });
    });

    it('Iron Hard Skin: Claws and Mighty Blow do nothing to his armour', () => {
        let r = powBlock(scene(undefined, {}, both(give('h2', 'Claws'), give('a2', 'Iron Hard Skin'))), [4, 4]);
        expect(evs(r, 'armour')[0]).toMatchObject({ broken: false });
        r = powBlock(scene(undefined, {}, both(give('h2', 'Mighty Blow'), give('a2', 'Iron Hard Skin'))), [5, 4]);   // 9 + 1 would break AV 10
        expect(evs(r, 'armour')[0]).toMatchObject({ mod: 0, broken: false });
    });
});

describe('Side Step', () => {
    it('his own coach picks where he goes, any free square next to him', () => {
        let r = act(scene(undefined, {}, give('a2', 'Side Step')), { t: 'activate', player: 'h2', as: 'block' });
        r = act(r.state, { t: 'block', target: 'a2' }, [3]);
        r = act(r.state, { t: 'chooseDie', i: 0 });
        expect(awaiting(r.state)).toEqual({ coach: 'away', prompt: 'push' });
        const to = legalActions(r.state, 'away').map(a => (a as Extract<Action, { t: 'pushTo' }>).to);
        expect(to).toContainEqual({ x: 4, y: 10 });            // beside the blocker: not a square a push could reach
        expect(to).toHaveLength(7);                               // every free square round him (the blocker's is taken)
    });
});

describe('Eye Gouge', () => {
    it('a player he pushes gives no assists until he next acts', () => {
        let r = act(scene(undefined, { h5: { x: 6, y: 8 } }, give('h2', 'Eye Gouge')), { t: 'activate', player: 'h2', as: 'block' });
        r = act(r.state, { t: 'block', target: 'a2' }, [3]);
        r = act(r.state, { t: 'chooseDie', i: 0 });
        r = act(r.state, { t: 'pushTo', to: { x: 5, y: 8 } });
        r = act(r.state, { t: 'followUp', yes: true });
        expect(r.state.players.a2!.gouged).toBe(true);
        // Ugroth now stands beside Lukas (6,8): Lukas, unmarked by anyone else, would be assisted against — but not by him
        const s = r.state;
        Object.assign(s.players.a1!, { at: { x: 7, y: 8 }, state: 'standing' });
        s.active = 'away';
        expect(blockDice(s, 'a1', 'h5').n).toBe(1);
    });
});

describe('Titchy', () => {
    it('+1 to his dodges, and marking by him costs nobody anything', () => {
        const s = scene(undefined, {}, give('a2', 'Titchy'));
        expect(dodgeMod(s, s.players.h2!, { x: 5, y: 10 }, { x: 4, y: 10 })).toBe(0);   // into Ugroth's tackle zone: free
        s.players.h2!.skills.push('Titchy');
        expect(dodgeMod(s, s.players.h2!, { x: 5, y: 10 }, { x: 4, y: 10 })).toBe(1);
    });
});

describe('Horns', () => {
    it('+1 ST on a Blitz: ST 4 against 3 is two dice', () => {
        let r = act(scene(undefined, {}, give('h2', 'Horns')), { t: 'activate', player: 'h2', as: 'blitz' });
        r = act(r.state, { t: 'block', target: 'a2' }, [3, 3]);
        expect(evs(r, 'blockDice')[0]).toMatchObject({ dice: ['PUSH', 'PUSH'], chooser: 'home' });
        expect(skill(r, 'Horns')).toBeTruthy();
    });

    it('not on a plain Block', () => {
        let r = act(scene(undefined, {}, give('h2', 'Horns')), { t: 'activate', player: 'h2', as: 'block' });
        r = act(r.state, { t: 'block', target: 'a2' }, [3]);
        expect(evs(r, 'blockDice')[0]!.dice).toHaveLength(1);
    });
});

describe('Cannoneer', () => {
    it('+1 on a Long Pass or a Long Bomb only', () => {
        const s = scene(undefined, { h5: { x: 5, y: 12 } }, give('h5', 'Cannoneer'));
        s.players.a2!.at = null;
        // Lukas passes on 2+: Long is +2, less 1 for Cannoneer
        expect(passTarget(s, 'h5', { x: 5, y: 4 })).toMatchObject({ range: 'Long', target: 2 + 2 - 1 });
        expect(passTarget(s, 'h5', { x: 5, y: 9 })).toMatchObject({ range: 'Quick', target: 2 });
    });
});

describe('Unchannelled Fury', () => {
    it('a Block goes ahead on 2+ (D6 + 2, 4+ to act)', () => {
        const r = act(scene(undefined, {}, give('h2', 'Unchannelled Fury')), { t: 'activate', player: 'h2', as: 'block' }, [2]);
        expect(legalActions(r.state, 'home')).toContainEqual({ t: 'block', target: 'a2' });
    });

    it('a 3 on a Move: nothing happens, his activation ends, but he still has his tackle zone', () => {
        let r = act(scene(undefined, {}, give('h2', 'Unchannelled Fury')), { t: 'activate', player: 'h2', as: 'move' }, [3]);
        if (awaiting(r.state)?.prompt === 'roll') r = act(r.state, { t: 'reroll', use: false });
        expect(r.state.stack.at(-1)!.kind).toBe('turn');
        expect(r.state.players.h2!).toMatchObject({ acted: true, distracted: false });
    });
});

describe('Foul Appearance', () => {
    it('on a 1 the block is off and so is his activation; no dice', () => {
        let r = act(scene(undefined, {}, give('a2', 'Foul Appearance')), { t: 'activate', player: 'h2', as: 'blitz' });
        r = act(r.state, { t: 'block', target: 'a2' }, [1]);
        expect(evs(r, 'blockDice')).toHaveLength(0);
        expect(r.state.stack.at(-1)!.kind).toBe('turn');
        expect(r.state.turnover).toBe(false);
    });

    it('on 2+ the block goes on', () => {
        let r = act(scene(undefined, {}, give('a2', 'Foul Appearance')), { t: 'activate', player: 'h2', as: 'block' });
        r = act(r.state, { t: 'block', target: 'a2' }, [2, 3]);
        expect(evs(r, 'blockDice')).toHaveLength(1);
    });
});

describe('Arm Bar', () => {
    // Jorgen (AV 9) dodges away from Ugroth and falls: an 8 on armour, +1 for Arm Bar, breaks it
    const fallAway = (arrange?: (s: MatchState) => void) => {
        let r = act(scene(undefined, {}, arrange), { t: 'activate', player: 'h2', as: 'move' });
        r = act(r.state, { t: 'step', to: { x: 5, y: 11 } }, [1, 4, 4, 1, 2]);
        if (awaiting(r.state)?.prompt === 'roll') r = act(r.state, { t: 'reroll', use: false }, [4, 4, 1, 2]);
        return r;
    };

    it('+1 on the armour of a player who falls dodging out of his tackle zone', () => {
        const r = fallAway(give('a2', 'Arm Bar'));
        expect(skill(r, 'Arm Bar')).toMatchObject({ player: 'a2' });
        expect(evs(r, 'armour')[0]).toMatchObject({ dice: [4, 4], mod: 1, broken: true });
    });

    it('without Arm Bar the same 8 holds', () => {
        const r = fallAway();
        expect(evs(r, 'armour')[0]).toMatchObject({ dice: [4, 4], broken: false });
    });
});

describe('Jump Up', () => {
    it('stands up for free', () => {
        const r = act(scene(undefined, {}, both(give('h2', 'Jump Up'), s => { s.players.h2!.state = 'prone'; })), { t: 'activate', player: 'h2', as: 'move' });
        expect(r.state.players.h2!).toMatchObject({ state: 'standing', moveUsed: 0 });
    });

    it('blocks from the ground on an Agility test at +1; a fail leaves him down, his activation over', () => {
        const prone = () => scene(undefined, {}, both(give('h2', 'Jump Up'), s => { s.players.h2!.state = 'prone'; }));
        expect(legalActions(prone(), 'home')).toContainEqual({ t: 'activate', player: 'h2', as: 'block' });
        const ok = act(prone(), { t: 'activate', player: 'h2', as: 'block' }, [2]);
        expect(ok.state.players.h2!.state).toBe('standing');
        expect(legalActions(ok.state, 'home')).toContainEqual({ t: 'block', target: 'a2' });
        let bad = act(prone(), { t: 'activate', player: 'h2', as: 'block' }, [1]);
        if (awaiting(bad.state)?.prompt === 'roll') bad = act(bad.state, { t: 'reroll', use: false });
        expect(bad.state.players.h2!.state).toBe('prone');
        expect(bad.state.stack.at(-1)!.kind).toBe('turn');
        expect(bad.state.turnover).toBe(false);
    });
});

describe('Multiple Block', () => {
    // Jorgen (ST 3, Multiple Block) marks Ugroth (a2) and Grukk (a1)
    const two = (arrange?: (s: MatchState) => void) => scene(undefined, { a1: { x: 4, y: 9 } }, both(give('h2', 'Multiple Block'), s => arrange?.(s)));

    it('hits both, one after the other, at ST 1 against ST 3: three dice their choice, and no follow-up', () => {
        let r = act(two(), { t: 'activate', player: 'h2', as: 'block' });
        const mb = legalActions(r.state, 'home').find(a => a.t === 'multiBlock')!;
        expect(mb).toBeTruthy();
        r = act(r.state, mb, [3, 3, 3]);
        const all = [...r.events];
        for (let n = 0; n < 30; n++) {
            const w = awaiting(r.state);
            if (!w || r.state.stack.at(-1)!.kind === 'turn') break;
            expect(w.prompt).not.toBe('followUp');
            const acts = legalActions(r.state, w.coach);
            const a = acts.find(x => x.t === 'reroll' && !x.use) ?? acts.find(x => x.t === 'chooseDie') ?? acts.find(x => x.t === 'pushTo') ?? acts[0]!;
            r = apply(r.state, w.coach, a, [3, 3, 3]);
            all.push(...r.events);
        }
        const dice = all.filter((e): e is Extract<GameEvent, { e: 'blockDice' }> => e.e === 'blockDice');
        expect(dice.map(d => [d.def, d.dice.length, d.chooser])).toEqual([[(mb as { targets: string[] }).targets[0], 3, 'away'], [(mb as { targets: string[] }).targets[1], 3, 'away']]);
        expect(r.state.players.h2!.at).toEqual({ x: 5, y: 10 });   // never followed up
    });

    it('is only offered with two players to hit', () => {
        const r = act(scene(undefined, {}, give('h2', 'Multiple Block')), { t: 'activate', player: 'h2', as: 'block' });
        expect(legalActions(r.state, 'home').some(a => a.t === 'multiBlock')).toBe(false);
    });
});

describe('Diving Catch', () => {
    // Lukas (h5, PA 2+) holds the ball at (5,12); nobody in the way
    const passing = (more: Record<string, { x: number; y: number }>, arrange?: (s: MatchState) => void) =>
        scene(undefined, { h5: { x: 5, y: 12 }, ...more }, s => { s.players.a2!.at = null; s.ball = { at: { x: 5, y: 12 }, carrier: 'h5' }; arrange?.(s); });
    const throwTo = (s: MatchState, to: { x: number; y: number }, dice: number[]) => {
        const r = act(s, { t: 'activate', player: 'h5', as: 'pass' });
        return act(r.state, { t: 'throw', to }, dice);
    };

    it('a pass landing in an empty square beside him: he dives for it', () => {
        const r = throwTo(passing({ h1: { x: 4, y: 8 } }, give('h1', 'Diving Catch')), { x: 5, y: 8 }, [6, 3]);
        expect(skill(r, 'Diving Catch')).toMatchObject({ player: 'h1' });
        expect(r.state.ball).toEqual({ at: { x: 4, y: 8 }, carrier: 'h1' });
    });

    it('without it, the ball just hits the ground and bounces', () => {
        const r = throwTo(passing({ h1: { x: 4, y: 8 } }), { x: 5, y: 8 }, [6, 1]);
        expect(r.state.ball.carrier).toBeNull();
    });

    it('+1 to catch an accurate pass in his own square: a 2 is enough for AG 3+', () => {
        const yes = throwTo(passing({ h1: { x: 5, y: 8 } }, give('h1', 'Diving Catch')), { x: 5, y: 8 }, [6, 2]);
        expect(yes.state.ball.carrier).toBe('h1');
        let no = throwTo(passing({ h1: { x: 5, y: 8 } }), { x: 5, y: 8 }, [6, 2]);
        if (awaiting(no.state)?.prompt === 'roll') no = act(no.state, { t: 'reroll', use: false }, [1]);
        expect(no.state.ball.carrier).not.toBe('h1');
    });
});

describe('Shadowing', () => {
    const dodgeAway = (dice: number[]) => {
        const r = act(scene(undefined, {}, give('a2', 'Shadowing')), { t: 'activate', player: 'h2', as: 'move' });
        return act(r.state, { t: 'step', to: { x: 5, y: 11 } }, dice);
    };

    it('on 4+ he follows the dodger into the square he left', () => {
        const r = dodgeAway([6, 4]);
        expect(skill(r, 'Shadowing')).toMatchObject({ player: 'a2' });
        expect(r.state.players.a2!.at).toEqual({ x: 5, y: 10 });
    });

    it('on 1-3 he stays', () => {
        const r = dodgeAway([6, 3]);
        expect(r.state.players.a2!.at).toEqual({ x: 5, y: 9 });
    });
});
