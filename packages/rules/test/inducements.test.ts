// Inducements (BB2025 Core Rules pp. 142-149; Sevens: Spike! Journal 22). Every roll is forced.
import { describe, expect, it } from 'vitest';
import {
    apply, awaiting, legalActions, newMatch,
    type Action, type Coach, type GameEvent, type MatchSetup, type MatchState, type RulesetId, type TeamExtras,
} from '../src/index.js';
import { startDrive } from '../src/kickoff.js';
import { blank, startHalf } from '../src/inducements.js';
import type { Ctx } from '../src/rng.js';
import { setup } from './fixtures.js';

const act = (s: MatchState, c: Coach, a: Action, forced: number[] = []) => apply(s, c, a, forced);
const evs = <K extends GameEvent['e']>(r: { events: GameEvent[] }, k: K) => r.events.filter(e => e.e === k) as Extract<GameEvent, { e: K }>[];
const ev = <K extends GameEvent['e']>(r: { events: GameEvent[] }, k: K) => evs(r, k)[0];
const has = (s: MatchState, c: Coach, a: Action) => legalActions(s, c).some(x => JSON.stringify(x) === JSON.stringify(a));

/** Home to play, on a cleared pitch, with these extras; `place` puts players where wanted (all others in the reserves). */
function pitch(ruleset: RulesetId, place: Record<string, [number, number, string?]>, extras?: { home?: Partial<TeamExtras>; away?: Partial<TeamExtras> }, patch?: (m: MatchSetup) => void) {
    const { state } = newMatch(setup('ind', m => { m.ruleset = ruleset; patch?.(m); }), [1], { quickStart: true });
    for (const p of Object.values(state.players)) { p.at = null; p.state = 'reserve'; }
    for (const [id, [x, y, st]] of Object.entries(place)) Object.assign(state.players[id]!, { at: { x, y }, state: st ?? 'standing' });
    state.ball = { at: null, carrier: null };
    if (extras) state.extras = { home: { ...blank(), ...extras.home }, away: { ...blank(), ...extras.away } };
    return state;
}

describe('bought before the match', () => {
    it('Extra Team Training, Temp Agency Cheerleaders and Part-time Assistant Coaches add to the team for the game', () => {
        const { state } = newMatch(setup('i', m => { m.ruleset = 'bb11'; m.home.inducements = { extraTraining: 2, cheerleaders: 3, assistantCoaches: 1 }; }), [1], { quickStart: true });
        expect(state.rerolls.home).toBe(4);
        expect(state.teams.home).toMatchObject({ rerolls: 4, cheerleaders: 3, assistantCoaches: 1 });
        expect(state.rerolls.away).toBe(2);
    });

    it('no inducements: no extras and no dice', () => {
        const { state } = newMatch(setup('i', m => { m.ruleset = 'bb11'; }), [1], { quickStart: true });
        expect(state.extras).toBeUndefined();
    });

    it('Riotous Rookies: 2D3+1 more journeymen once the team is made up to 11', () => {
        const { state, events } = newMatch(setup('i', m => {
            m.ruleset = 'bb11';
            m.home.journeyman = { name: 'J', position: 'Lineman', ma: 6, st: 3, ag: 3, pa: 4, av: 9 };
            m.home.inducements = { riotousRookies: 1 };
        }), [1, 2, 1], { quickStart: true });
        const home = Object.values(state.players).filter(p => p.team === 'home');
        expect(home).toHaveLength(11 + 3);
        expect(home.filter(p => p.mercenary).every(p => p.skills.includes('Loner') && p.loner === 4)).toBe(true);
        expect(events.find(e => e.e === 'inducement')).toMatchObject({ what: 'Riotous Rookies' });
    });
});

describe('Prayers to Nuffle', () => {
    it('BB2025: a D16 each, duplicates re-rolled; Iron Man waits for the coach before the toss', () => {
        // prayer 1: 3 Stiletto → random player 2 (Jorgen); prayer 2: 3 again (re-rolled), 4 Iron Man
        const { state, events } = newMatch(setup('p', m => { m.ruleset = 'bb11'; m.home.inducements = { prayers: 2 }; }), [3, 2, 3, 4]);
        expect(state.extras!.home.prayers).toEqual(['Stiletto', 'Iron Man']);
        expect(state.players.h2!.skills).toContain('Stab');
        expect(events.filter(e => e.e === 'inducement').map(e => (e as { what: string }).what)).toEqual(['Prayer: Stiletto', 'Prayer: Iron Man']);
        expect(awaiting(state)).toEqual({ coach: 'home', prompt: 'pregame' });
        const r = act(state, 'home', { t: 'choosePlayer', player: 'h1' }, [1]);
        expect(r.state.players.h1!.av).toBe(10);
        expect(awaiting(r.state)?.prompt).toBe('toss');
    });

    it('each roll is kept for the screen, duplicates and all', () => {
        const { state } = newMatch(setup('p', m => { m.ruleset = 'bb11'; m.home.inducements = { prayers: 2 }; }), [3, 2, 3, 4]);
        expect(state.extras!.home.rolls).toEqual([
            { table: 'prayer', results: ['Stiletto'], detail: 'Jorgen gains Stab for the game.' },
            { table: 'prayer', results: ['Stiletto', 'Iron Man'], detail: 'One player of thy choice gets +1 AV.' },
        ]);
        expect(state.extras!.away.rolls).toBeUndefined();
    });

    it('Sevens rolls a D8 on its own table', () => {
        const { state } = newMatch(setup('p', m => { m.ruleset = 'bb7'; m.home.inducements = { prayers: 1 }; }), [6]);
        expect(state.extras!.home.prayers).toEqual(['Moles Under the Pitch']);
        expect(awaiting(state)?.prompt).toBe('toss');
    });

    it('Intensive Training: a random player, the skill of the coach\'s choice', () => {
        const { state } = newMatch(setup('p', m => { m.ruleset = 'bb11'; m.home.inducements = { prayers: 1 }; }), [16, 4]);
        expect(legalActions(state, 'home')).toContainEqual({ t: 'chooseSkill', skill: 'Block' });
        const r = act(state, 'home', { t: 'chooseSkill', skill: 'Block' }, [1]);
        expect(r.state.players.h4!.skills).toContain('Block');
    });

    it('Bad Habits and Greasy Cleats go on random opponents', () => {
        const { state } = newMatch(setup('p', m => { m.ruleset = 'bb11'; m.home.inducements = { prayers: 2 }; }), [6, 3, 1, 1, 7, 5], { quickStart: true });
        expect(state.players.a1!).toMatchObject({ loner: 2 });
        expect(state.players.a1!.skills).toContain('Loner');
        expect(state.players.a2!.skills).toContain('Loner');
        expect(state.players.a5!.ma).toBe(4);
    });

    it('Moles Under the Pitch: their rushes are at −1', () => {
        let s = pitch('bb11', { h2: [5, 10] }, { away: { prayers: ['Moles Under the Pitch'] } });
        s = act(s, 'home', { t: 'activate', player: 'h2', as: 'move' }).state;
        s.players.h2!.moveUsed = 7; s.rerolls.home = 0;
        const r = act(s, 'home', { t: 'step', to: { x: 5, y: 9 } }, [2, 1, 2]);
        expect(ev(r, 'roll')).toMatchObject({ test: 'rush', die: 2, mod: -1, ok: false });
    });

    it('Throw a Rock: once, at the start of a turn, a random opponent goes down on a 4+', () => {
        const s = pitch('bb11', { h2: [5, 10], a1: [5, 5] }, { home: { rock: true, prayers: ['Throw a Rock'] } });
        expect(has(s, 'home', { t: 'throwRock' })).toBe(true);
        const r = act(s, 'home', { t: 'throwRock' }, [1, 4, 1, 2]);
        expect(r.state.players.a1!.state).toBe('prone');
        expect(r.state.extras!.home.rock).toBe(false);
        expect(r.state.turnover).toBe(false);
        expect(has(r.state, 'home', { t: 'throwRock' })).toBe(false);
    });

    it('Under Scrutiny: a foul that breaks armour is seen, doubles or not', () => {
        let s = pitch('bb11', { h2: [5, 10], a2: [5, 9, 'prone'] }, { away: { prayers: ['Under Scrutiny'] } });
        s = act(s, 'home', { t: 'activate', player: 'h2', as: 'foul' }).state;
        const r = act(s, 'home', { t: 'foul', target: 'a2' }, [5, 6, 2, 3]);
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'sentOff' });
    });

    it('Friends with the Ref: arguing the call works on a 5', () => {
        let s = pitch('bb11', { h2: [5, 10], a2: [5, 9, 'prone'] }, { home: { prayers: ['Friends with the Ref'] } });
        s = act(s, 'home', { t: 'activate', player: 'h2', as: 'foul' }).state;
        s = act(s, 'home', { t: 'foul', target: 'a2' }, [3, 3]).state;
        const r = act(s, 'home', { t: 'argue', use: true }, [5]);
        expect(ev(r, 'argue')).toMatchObject({ die: 5, ok: true });
        expect(r.state.players.h2!.state).toBe('standing');
    });

    it('Treacherous Trapdoor: a 1 and he falls through, as if into the crowd', () => {
        let s = pitch('bb7', { h2: [1, 6] }, { home: { prayers: ['Treacherous Trapdoor'] } });
        s = act(s, 'home', { t: 'activate', player: 'h2', as: 'move' }).state;
        const r = act(s, 'home', { t: 'step', to: { x: 1, y: 5 } }, [1, 3, 3]);
        expect(r.state.players.h2!).toMatchObject({ at: null, state: 'reserve' });
        expect(ev(r, 'turnover')).toMatchObject({ reason: 'fell through a trapdoor' });
    });
    it('Treacherous Trapdoor: falling through with the ball, or hurt with an apothecary at hand, carries on (the step ends under the new prompts)', () => {
        // with the ball: it bounces from the trapdoor
        let s = pitch('bb7', { h2: [1, 6] }, { home: { prayers: ['Treacherous Trapdoor'] } });
        s.ball = { at: { x: 1, y: 6 }, carrier: 'h2' };
        s = act(s, 'home', { t: 'activate', player: 'h2', as: 'move' }).state;
        const r = act(s, 'home', { t: 'step', to: { x: 1, y: 5 } }, [1, 3, 3, 4, 4]);
        expect(r.state.players.h2!.at).toBeNull();
        expect(r.state.stack.some(f => f.kind === 'step')).toBe(false);
        // a casualty with an apothecary at hand: the apothecary is offered, and the step is gone
        let s2 = pitch('bb7', { h2: [1, 6] }, { home: { prayers: ['Treacherous Trapdoor'] } });
        s2.teams.home.apothecary = true;
        s2 = act(s2, 'home', { t: 'activate', player: 'h2', as: 'move' }).state;
        const r2 = act(s2, 'home', { t: 'step', to: { x: 1, y: 5 } }, [1, 6, 6, 1, 1, 1]);
        expect(r2.state.stack.some(f => f.kind === 'step')).toBe(false);
    });
});

describe('debug: chosen instead of rolled', () => {
    it('the Prayers and Desperate Measures asked for, no dice (only the ones that pick a random player roll)', () => {
        const { state } = newMatch(setup('dbg', m => {
            m.ruleset = 'bb7';
            m.home.inducements = { debugPrayers: ['Moles Under the Pitch', 'Stiletto', 'Stiletto'], debugMeasures: ['Grudge Match', 'Magic Scroll'] };
        }), [3, 1]);   // 3: Stiletto's random player; 1: the coin
        expect(state.extras!.home.prayers).toEqual(['Moles Under the Pitch', 'Stiletto']);
        expect(state.players.h3!.skills).toContain('Stab');
        expect(state.extras!.home).toMatchObject({ measures: ['Grudge Match'], wizard: 1 });
        expect(state.extras!.home.rolls!.map(r => r.results)).toEqual([['Moles Under the Pitch'], ['Stiletto'], ['Grudge Match'], ['Magic Scroll']]);
        expect(awaiting(state)?.prompt).toBe('toss');
    });
    it("a Prayer that isn't on this format's table is left out (Sevens has no Bad Habits)", () => {
        const { state } = newMatch(setup('dbg', m => { m.ruleset = 'bb7'; m.home.inducements = { debugPrayers: ['Bad Habits', 'Iron Man'] }; }), [1]);
        expect(state.extras!.home.prayers).toEqual(['Iron Man']);
    });
});

describe('sideline help', () => {
    it("Blitzer's Best Kegs: +1 each to KO recovery", () => {
        const s = pitch('bb11', {}, { home: { kegs: 2 } });
        s.players.h1!.state = 'ko'; s.stack = [];
        const ctx: Ctx = { events: [], forced: [2] };
        startDrive(s, ctx, 'home');
        expect(ctx.events.find(e => e.e === 'koRecovery')).toMatchObject({ die: 2, mod: 2, ok: true });
        expect(s.players.h1!.state).not.toBe('ko');
    });

    function rush(extras: Partial<TeamExtras>, rerolls: number, dice: number[]) {
        let s = pitch('bb11', { h2: [5, 10] }, { home: extras });
        s.rerolls.home = rerolls;
        s = act(s, 'home', { t: 'activate', player: 'h2', as: 'move' }).state;
        s.players.h2!.moveUsed = 7;
        const r = act(s, 'home', { t: 'step', to: { x: 5, y: 9 } }, [1]);
        expect(awaiting(r.state)?.prompt).toBe('roll');
        return act(r.state, 'home', { t: 'reroll', use: true }, dice);
    }
    it("Team Mascot: its re-roll first — on a 4+ it works and the team's own are kept", () => {
        const r = rush({ mascot: true, mascotLeft: true }, 0, [4, 3]);
        expect(ev(r, 'inducement')).toMatchObject({ what: 'Team Mascot', good: true });
        expect(r.state.players.h2!.at).toEqual({ x: 5, y: 9 });
        expect(r.state.extras!.home.mascotLeft).toBe(false);
    });
    it('Team Mascot: on a 1–3 it is lost and a team re-roll is used instead', () => {
        const r = rush({ mascot: true, mascotLeft: true }, 2, [3, 3]);
        expect(r.state.rerolls.home).toBe(1);
        expect(r.state.players.h2!.at).toEqual({ x: 5, y: 9 });
    });

    it('Halfling Master Chef: each 4+ on 3D6 is a re-roll for the half, taken from the other side', () => {
        const s = pitch('bb11', {}, { home: { chef: true } });
        const ctx: Ctx = { events: [], forced: [4, 6, 1] };
        startHalf(s, ctx);
        expect(s.rerolls).toEqual({ home: 4, away: 0 });
    });

    it('Wandering Apothecary: an apothecary for a team without one', () => {
        let s = pitch('bb11', { h2: [5, 10], a2: [5, 9, 'prone'] }, { away: { wandering: 1 } });
        s = act(s, 'home', { t: 'activate', player: 'h2', as: 'foul' }).state;
        const r = act(s, 'home', { t: 'foul', target: 'a2' }, [5, 6, 4, 5]);
        expect(awaiting(r.state)).toEqual({ coach: 'away', prompt: 'apothecary' });
        const r2 = act(r.state, 'away', { t: 'apothecary', use: true });
        expect(r2.state.extras!.away.wandering).toBe(0);
        expect(r2.state.players.a2!.state).toBe('stunned');
    });

    it('Biased Referee: after their foul, a 5+ sends the fouler off', () => {
        let s = pitch('bb11', { h2: [5, 10], a2: [5, 9, 'prone'] }, { away: { biasedRef: true } });
        s = act(s, 'home', { t: 'activate', player: 'h2', as: 'foul' }).state;
        const r = act(s, 'home', { t: 'foul', target: 'a2' }, [2, 3, 5]);
        expect(ev(r, 'inducement')).toMatchObject({ what: 'Biased Referee: Close Scrutiny', good: true });
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'sentOff' });
    });
    it('Biased Referee: +1 to argue for the team that hired him', () => {
        let s = pitch('bb11', { h2: [5, 10], a2: [5, 9, 'prone'] }, { home: { biasedRef: true } });
        s = act(s, 'home', { t: 'activate', player: 'h2', as: 'foul' }).state;
        s = act(s, 'home', { t: 'foul', target: 'a2' }, [3, 3]).state;
        expect(act(s, 'home', { t: 'argue', use: true }, [5]).state.players.h2!.state).toBe('standing');
    });

    it('Weather Mage: the roll, then a modifier of the coach\'s choosing', () => {
        const s = pitch('bb11', { h2: [5, 10] }, { home: { weatherMage: true } });
        const r = act(s, 'home', { t: 'weatherMage' }, [6, 4]);
        expect(awaiting(r.state)?.prompt).toBe('mage');
        const r2 = act(r.state, 'home', { t: 'weatherMod', mod: 2 });
        expect(r2.state.weather).toBe('Blizzard');
        expect(has(r2.state, 'home', { t: 'weatherMage' })).toBe(false);
    });

    it('Josef Bugman and You Dope!: after both set-ups, before the kick', () => {
        const s = pitch('bb7', {}, { home: { bugman: true, measures: ['You Dope!'] } });
        s.stack = [];
        const ctx: Ctx = { events: [], forced: [] };
        startDrive(s, ctx, 'home');
        let st = s;
        for (const c of ['home', 'away'] as Coach[]) { st = act(st, c, { t: 'setupAuto' }).state; st = act(st, c, { t: 'setupDone' }).state; }
        expect(awaiting(st)).toEqual({ coach: 'home', prompt: 'preKick' });
        const on = Object.values(st.players).find(p => p.team === 'home' && p.at)!;
        st = act(st, 'home', { t: 'youDope', player: on.id, stat: 'st' }).state;
        expect(st.players[on.id]!).toMatchObject({ st: on.st + 1, doped: true });
        st = act(st, 'home', { t: 'bugman' }, [4]).state;
        expect(awaiting(st)?.prompt).toBe('setup');
        expect(st.stack[st.stack.length - 1]).toMatchObject({ mode: 'solidDefence', limit: 2 });
        st = act(st, 'home', { t: 'setupDone' }).state;
        // both used: nothing left to ask, on to the kick
        expect(awaiting(st)).toEqual({ coach: 'home', prompt: 'kick' });
    });
});

describe('the Sports-Wizard', () => {
    it('Fireball: each player in or next to the square is hit on a 4+, knocked down at +1 armour', () => {
        const s = pitch('bb11', { h1: [6, 6], a1: [5, 5], a2: [5, 6] }, { home: { wizard: 1 } });
        const r = act(s, 'home', { t: 'fireball', at: { x: 5, y: 5 } }, [3, 4, 6, 6, 5, 1, 1, 1, 1]);
        expect(r.state.players.h1!.state).toBe('standing');
        expect(r.state.players.a1!.state).toBe('stunned');
        expect(evs(r, 'armour')[0]).toMatchObject({ dice: [6, 5], mod: 1, broken: true });
        expect(r.state.players.a2!.state).toBe('prone');
        expect(r.state.turnover).toBe(false);
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'turn' });
        expect(legalActions(r.state, 'home').some(a => a.t === 'fireball')).toBe(false);
    });

    it('Zap!: a roll of his ST or more and he is a Frog until the end of the drive', () => {
        const s = pitch('bb11', { h2: [5, 10], a2: [5, 6] }, { home: { wizard: 1 } });
        s.ball = { at: { x: 5, y: 6 }, carrier: 'a2' };
        const r = act(s, 'home', { t: 'zap', target: 'a2' }, [3, 2]);
        expect(r.state.players.a2!).toMatchObject({ st: 1, ma: 5, av: 5, frog: { st: 3 } });
        expect(r.state.ball.carrier).toBeNull();
        const ctx: Ctx = { events: [], forced: [] };
        r.state.stack = [];
        startDrive(r.state, ctx, 'home');
        expect(r.state.players.a2!).toMatchObject({ st: 3, ma: 6 });
        expect(r.state.players.a2!.frog).toBeUndefined();
    });
});

describe('Sevens Desperate Measures', () => {
    it('Hangover and Magic Scroll are rolled before the toss', () => {
        const { state } = newMatch(setup('d', m => { m.ruleset = 'bb7'; m.home.inducements = { desperateMeasures: 2 }; }), [3, 8]);
        expect(state.extras!.home).toMatchObject({ measures: ['Hangover'], wizard: 1 });
        expect(awaiting(state)).toEqual({ coach: 'home', prompt: 'pregame' });
        const r = act(state, 'home', { t: 'choosePlayer', player: 'a1' }, [1]);
        expect(r.state.players.a1!.hangover).toBe(true);
        expect(r.state.extras!.home.measures).toEqual([]);
    });

    it('Grudge Match: a second foul in the turn, and the referee never sees it', () => {
        let s = pitch('bb7', { h2: [5, 10], a2: [5, 9, 'prone'] }, { home: { measures: ['Grudge Match'] } });
        s.used.foul = true;
        expect(has(s, 'home', { t: 'activate', player: 'h2', as: 'foul' })).toBe(false);
        s = act(s, 'home', { t: 'activate', player: 'h2', as: 'foul', dm: 'Grudge Match' }).state;
        const r = act(s, 'home', { t: 'foul', target: 'a2' }, [3, 3]);
        expect(r.state.players.h2!.state).toBe('standing');
        expect(awaiting(r.state)?.prompt).not.toBe('sentOff');
        expect(r.state.extras!.home.measures).toEqual([]);
    });

    it('Set Piece: thrown on a 2+, caught on a 2+', () => {
        let s = pitch('bb7', { h5: [5, 14], h4: [5, 10] }, { home: { measures: ['Set Piece'] } });
        s.ball = { at: { x: 5, y: 14 }, carrier: 'h5' };
        s = act(s, 'home', { t: 'activate', player: 'h5', as: 'pass', dm: 'Set Piece' }).state;
        const r = act(s, 'home', { t: 'throw', to: { x: 5, y: 10 } }, [2, 2]);
        expect(ev(r, 'pass')).toMatchObject({ target: 2, result: 'accurate' });
        expect(r.state.ball.carrier).toBe('h4');
    });

    it('Razzle-dazzle: the player who just moved may Block as well', () => {
        let s = pitch('bb7', { h2: [5, 11], a2: [5, 9] }, { home: { measures: ['Razzle-dazzle'] } });
        s = act(s, 'home', { t: 'activate', player: 'h2', as: 'move' }).state;
        s = act(s, 'home', { t: 'step', to: { x: 5, y: 10 } }).state;
        s = act(s, 'home', { t: 'endActivation' }).state;
        const second: Action = { t: 'activate', player: 'h2', as: 'block', dm: 'Razzle-dazzle' };
        expect(has(s, 'home', second)).toBe(true);
        s = act(s, 'home', second).state;
        expect(s.stack[s.stack.length - 1]).toMatchObject({ kind: 'activation', as: 'block' });
        expect(has(s, 'home', { t: 'block', target: 'a2' })).toBe(true);
    });

    it('Sports Espionage: after a turnover, two more re-rolls', () => {
        let s = pitch('bb7', { h2: [5, 10] }, { home: { measures: ['Sports Espionage'] } });
        s.rerolls.home = 0;
        s = act(s, 'home', { t: 'activate', player: 'h2', as: 'move' }).state;
        s.players.h2!.moveUsed = 7;
        const r = act(s, 'home', { t: 'step', to: { x: 5, y: 9 } }, [1, 1, 2]);
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'offer' });
        const r2 = act(r.state, 'home', { t: 'measure', use: true });
        expect(r2.state.rerolls.home).toBe(2);
        expect(r2.state.active).toBe('away');
    });

    it('Discarded Banana Skin: an opponent stepping up to one of theirs slips over', () => {
        let s = pitch('bb7', { h2: [5, 12], a2: [5, 10] }, { away: { measures: ['Discarded Banana Skin'] } });
        s = act(s, 'home', { t: 'activate', player: 'h2', as: 'move' }).state;
        const r = act(s, 'home', { t: 'step', to: { x: 5, y: 11 } });
        expect(awaiting(r.state)).toEqual({ coach: 'away', prompt: 'offer' });
        const r2 = act(r.state, 'away', { t: 'measure', use: true });
        expect(r2.state.players.h2!).toMatchObject({ state: 'prone', at: { x: 5, y: 11 } });
        expect(r2.state.turnover).toBe(false);
        expect(awaiting(r2.state)).toEqual({ coach: 'home', prompt: 'turn' });
    });

    it('a match paused on an offer survives a JSON round-trip', () => {
        let s = pitch('bb7', { h2: [5, 12], a2: [5, 10] }, { away: { measures: ['Discarded Banana Skin'] } });
        s = act(s, 'home', { t: 'activate', player: 'h2', as: 'move' }).state;
        const r = act(s, 'home', { t: 'step', to: { x: 5, y: 11 } });
        const back = JSON.parse(JSON.stringify(r.state)) as MatchState;
        expect(act(back, 'away', { t: 'measure', use: false }).state.players.h2!.state).toBe('standing');
    });
});
