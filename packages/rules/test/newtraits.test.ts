// The rules that came in with the last eight teams (BB2025): Drunkard, Pick-me-up, Bloodlust, Hypnotic Gaze,
// Fumblerooski, Hail Mary Pass, My Ball, Cloud Burster, Trickster, Ball & Chain, Chainsaw, Swoop, Monstrous Mouth,
// Squig Rage and Restraint, Plague Ridden, Tentacles. Dice forced.
// Block dice: 1 Player Down, 2 Both Down, 3–4 Push, 5 Stumble, 6 POW.
import { describe, expect, it } from 'vitest';
import {
    apply, awaiting, blockDice, legalActions, moveOptions, newMatch, passPreview, replay,
    type Action, type Coach, type GameEvent, type LoggedAction, type MatchSetup, type MatchState, type RulesetId, type Sq,
} from '../src/index.js';
import { setup } from './fixtures.js';

type R = { state: MatchState; events: GameEvent[] };
/** One action, the match going through JSON first (whatever waits must survive it). */
const act = (s: MatchState, a: Action, forced: number[] = [], c: Coach = 'home'): R => apply(JSON.parse(JSON.stringify(s)) as MatchState, c, a, forced);
const evs = <K extends GameEvent['e']>(r: R, k: K) => r.events.filter(e => e.e === k) as Extract<GameEvent, { e: K }>[];
const legal = (s: MatchState, t: Action['t'], c: Coach = 'home') => legalActions(s, c).filter(a => a.t === t);
const at = (x: number, y: number): Sq => ({ x, y });
type Spot = { at: Sq; skills?: string[]; state?: 'standing' | 'prone' | 'stunned'; position?: string } & Partial<Record<'ma' | 'st' | 'ag' | 'pa' | 'av', number>>;

/** Home to move on a pitch with only these players on it; no re-rolls, no apothecary; the ball at (0,0) unless carried. */
function scene(who: Record<string, Spot>, o: { ball?: string | Sq; ruleset?: RulesetId; rules?: number; rerolls?: number; patch?: (m: MatchSetup) => void } = {}): MatchState {
    const { state } = newMatch(setup('new-traits', m => { m.ruleset = o.ruleset ?? 'bb7'; m.rules = o.rules ?? 4; o.patch?.(m); }), [1], { quickStart: true });
    for (const p of Object.values(state.players)) { p.at = null; p.state = 'reserve'; }
    for (const [id, w] of Object.entries(who)) {
        const { at: q, state: st, ...rest } = w;
        Object.assign(state.players[id]!, { skills: [], ...rest, at: q, state: st ?? 'standing' });
    }
    state.ball = typeof o.ball === 'string' ? { at: { ...who[o.ball]!.at }, carrier: o.ball } : { at: o.ball ?? at(0, 19), carrier: null };
    state.rerolls = { home: o.rerolls ?? 0, away: 0 };
    return state;
}
const go = (s: MatchState, player: string, as: Extract<Action, { t: 'activate' }>['as'], forced: number[] = [], c: Coach = 'home') => act(s, { t: 'activate', player, as }, forced, c);

describe('Drunkard and Pick-me-up (Norse)', () => {
    it('Drunkard: −1 to Rush, for the plan and the roll', () => {
        const s = scene({ h1: { at: at(5, 10), ma: 1, skills: ['Drunkard'] } });
        expect(moveOptions(s, 'h1')['5,8']!.rolls).toEqual([expect.objectContaining({ test: 'rush', target: 2, mod: -1 })]);
        const r = act(act(go(s, 'h1', 'move').state, { t: 'step', to: at(5, 9) }).state, { t: 'step', to: at(5, 8) }, [2, 1, 1]);
        expect(evs(r, 'roll')[0]).toMatchObject({ test: 'rush', die: 2, mod: -1, ok: false });
        expect(r.state.turnover || evs(r, 'turnover').length > 0).toBe(true);
    });
    it('Pick-me-up: at the end of the other side’s turn, a 5+ stands up each Prone team-mate within 3 squares', () => {
        const s = scene({
            h1: { at: at(1, 1) },
            a1: { at: at(5, 10), skills: ['Pick-me-up'] }, a2: { at: at(8, 10), state: 'prone' }, a3: { at: at(5, 13), state: 'prone' }, a4: { at: at(5, 14), state: 'prone' }, a5: { at: at(6, 10), state: 'stunned' },
        });
        const r = act(s, { t: 'endTurn' }, [5, 4]);
        expect(evs(r, 'skill').filter(e => e.skill === 'Pick-me-up')).toHaveLength(2);
        expect(['a2', 'a3', 'a4', 'a5'].map(id => r.state.players[id]!.state)).toEqual(['standing', 'prone', 'prone', 'stunned']);
        expect(r.state.active).toBe('away');
    });
    it('Pick-me-up: not from a Distracted player, and one stood up by it helps no one else this turn', () => {
        const who = { h1: { at: at(1, 1) }, a1: { at: at(5, 10), skills: ['Pick-me-up'] }, a2: { at: at(8, 10), state: 'prone' as const, skills: ['Pick-me-up'] }, a3: { at: at(10, 12), state: 'prone' as const } };
        const s = scene(who); s.players.a1!.distracted = true;
        expect(evs(act(s, { t: 'endTurn' }), 'skill')).toEqual([]);
        const r = act(scene(who), { t: 'endTurn' }, [6]);
        expect(r.state.players.a2!.state).toBe('standing');
        expect(r.state.players.a3!.state).toBe('prone');
    });
});

describe('Bloodlust (Vampires)', () => {
    const vamp = (skills = ['Bloodlust (3+)']): Spot => ({ at: at(5, 10), skills });
    const thrall = (q: Sq, more: Partial<Spot> = {}): Spot => ({ at: q, position: 'Thrall Lineman', ...more });
    it('makes the roll: he acts as usual, no bite', () => {
        const r = go(scene({ h1: vamp(), h2: thrall(at(5, 11)) }), 'h1', 'move', [3]);
        expect(evs(r, 'roll')[0]).toMatchObject({ trait: 'Bloodlust', target: 3, die: 3, ok: true });
        expect(act(r.state, { t: 'endActivation' }).events).toEqual([]);
    });
    it('+1 for a Block or a Blitz; a natural 1 always fails', () => {
        const s = scene({ h1: vamp(), a1: { at: at(5, 9) } });
        expect(evs(go(s, 'h1', 'block', [2]), 'roll')[0]).toMatchObject({ mod: 1, ok: true });
        expect(evs(go(scene({ h1: vamp(['Bloodlust (2+)']), a1: { at: at(5, 9) } }), 'h1', 'blitz', [1]), 'roll')[0]).toMatchObject({ ok: false });
    });
    it('failed: he acts, then bites a Thrall beside him — an Injury Roll, a casualty only Badly Hurt, no turnover', () => {
        let r = go(scene({ h1: vamp(), h2: thrall(at(5, 8), { state: 'prone' }) }, { ruleset: 'bb11' }), 'h1', 'move', [2]);
        r = act(r.state, { t: 'step', to: at(5, 9) });
        r = act(r.state, { t: 'endActivation' });
        expect(legalActions(r.state, 'home')).toEqual([{ t: 'bite', target: 'h2' }, { t: 'bite', target: null }]);
        r = act(r.state, { t: 'bite', target: 'h2' }, [6, 6]);
        expect(evs(r, 'casualty')).toEqual([{ e: 'casualty', player: 'h2', result: 'bh' }]);
        expect(evs(r, 'turnover')).toEqual([]);
        expect(r.state.players.h1!.thirsty).toBeUndefined();
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'turn' });
    });
    it('nobody bitten: a turnover, he is Distracted and drops the ball', () => {
        let r = go(scene({ h1: vamp(), h2: thrall(at(1, 1)) }, { ball: 'h1' }), 'h1', 'move', [1]);
        r = act(r.state, { t: 'endActivation' }, [2]);
        expect(evs(r, 'bite')).toEqual([{ e: 'bite', player: 'h1', target: null }]);
        expect(evs(r, 'turnover')).toHaveLength(1);
        expect(r.state.players.h1!.distracted).toBe(true);
        expect(r.state.ball).toEqual({ carrier: null, at: at(5, 9) });
    });
    it('no touchdown while thirsty; a bite first, and it counts', () => {
        const s = scene({ h1: { ...vamp(), at: at(5, 1) }, h2: thrall(at(4, 0)) }, { ball: 'h1' });
        let r = go(s, 'h1', 'move', [1]);
        r = act(r.state, { t: 'step', to: at(5, 0) });
        expect(r.state.score.home).toBe(0);
        r = act(r.state, { t: 'bite', target: 'h2' }, [1, 1]);
        expect(r.state.score.home).toBe(1);
        const none = scene({ h1: { ...vamp(), at: at(5, 1) } }, { ball: 'h1' });
        r = act(act(go(none, 'h1', 'move', [1]).state, { t: 'step', to: at(5, 0) }).state, { t: 'endActivation' }, [7]);
        expect(r.state.score.home).toBe(0);
        expect(evs(r, 'turnover')).toHaveLength(1);
    });
    it('no pass or hand-off before the bite; the Thrall who had the ball means a turnover', () => {
        const s = scene({ h1: { ...vamp(), pa: 2 }, h2: thrall(at(5, 11)) }, { ball: 'h1' });
        let r = go(s, 'h1', 'pass', [1]);
        expect(legal(r.state, 'throw')).toEqual([]);
        r = act(r.state, { t: 'bite', target: 'h2' }, [1, 1]);
        expect(r.state.players.h2!.state).toBe('stunned');
        expect(legal(r.state, 'throw').length).toBeGreaterThan(0);
        const t = scene({ h1: vamp(), h2: thrall(at(5, 11)) }, { ball: 'h2' });
        r = act(act(go(t, 'h1', 'move', [1]).state, { t: 'endActivation' }).state, { t: 'bite', target: 'h2' }, [1, 1, 5]);
        expect(evs(r, 'turnover')).toHaveLength(1);
        expect(r.state.ball.carrier).toBeNull();
    });
    it('a failed Block Action may become a Move', () => {
        let r = go(scene({ h1: vamp(), h2: thrall(at(6, 11)), a1: { at: at(5, 9) } }), 'h1', 'block', [1]);
        expect(legal(r.state, 'step')).toEqual([]);
        r = act(r.state, { t: 'toMove' });
        expect(legal(r.state, 'step').length).toBeGreaterThan(0);
        expect(legal(r.state, 'block')).toEqual([]);
    });
});

describe('Hypnotic Gaze', () => {
    const s = () => scene({ h1: { at: at(5, 11), skills: ['Hypnotic Gaze'] }, a1: { at: at(5, 9) } });
    it('he may move, then 3+ leaves the target Distracted; his activation ends either way', () => {
        const near = act(go(s(), 'h1', 'gaze').state, { t: 'step', to: at(5, 10) }).state;
        const yes = act(near, { t: 'gaze', target: 'a1' }, [3]);
        expect(evs(yes, 'gaze')).toEqual([{ e: 'gaze', player: 'h1', target: 'a1', die: 3, ok: true }]);
        expect(yes.state.players.a1!.distracted).toBe(true);
        expect(awaiting(yes.state)!.prompt).toBe('turn');
        const no = act(near, { t: 'gaze', target: 'a1' }, [2]);
        expect(no.state.players.a1!.distracted).toBe(false);
        expect(evs(no, 'turnover')).toEqual([]);
    });
    it('as many a turn as there are players with it', () => {
        const two = scene({ h1: { at: at(5, 10), skills: ['Hypnotic Gaze'] }, h2: { at: at(4, 10), skills: ['Hypnotic Gaze'] }, a1: { at: at(5, 9) } });
        const r = act(go(two, 'h1', 'gaze').state, { t: 'gaze', target: 'a1' }, [1]);
        expect(legalActions(r.state, 'home')).toContainEqual({ t: 'activate', player: 'h2', as: 'gaze' });
    });
});

describe('Fumblerooski and Hail Mary Pass (Elven Union)', () => {
    it('Fumblerooski: the ball stays in the square he moves out of; no bounce, no turnover', () => {
        let r = go(scene({ h1: { at: at(5, 10), skills: ['Fumblerooski'] } }, { ball: 'h1' }), 'h1', 'move');
        r = act(r.state, { t: 'step', to: at(5, 9) });
        r = act(r.state, { t: 'leaveBall', on: true });
        expect(legal(r.state, 'leaveBall')).toEqual([{ t: 'leaveBall', on: false }]);
        r = act(r.state, { t: 'step', to: at(5, 8) });
        expect(r.state.ball).toEqual({ at: at(5, 9), carrier: null });
        r = act(r.state, { t: 'endActivation' });
        expect(evs(r, 'turnover')).toEqual([]);
        expect(awaiting(r.state)!.coach).toBe('home');
    });
    const s = (o = {}) => scene({ h1: { at: at(5, 18), pa: 2, skills: ['Hail Mary Pass'] }, h2: { at: at(5, 2) }, a1: { at: at(5, 10) } }, { ball: 'h1', ...o });
    const throwIt = (st: MatchState, dice: number[]) => act(go(st, 'h1', 'pass').state, { t: 'throw', to: at(5, 2), hail: true }, dice);
    it('Hail Mary: any square, as a Long Bomb; even a 6 only wobbles, and nobody intercepts', () => {
        expect(legal(go(s(), 'h1', 'pass').state, 'throw')).toContainEqual({ t: 'throw', to: at(5, 2), hail: true });
        expect(legal(go(s(), 'h1', 'pass').state, 'throw')).not.toContainEqual({ t: 'throw', to: at(5, 2) });
        expect(passPreview(s(), 'h1', at(5, 2), true)).toMatchObject({ pAccurate: 0, interceptors: [], target: 5 });
        const r = throwIt(s(), [6, 2, 7, 1, 6]);
        expect(evs(r, 'pass')[0]).toMatchObject({ range: 'Hail Mary', result: 'inaccurate' });
        expect(evs(r, 'scatter')).toHaveLength(3);
    });
    it('Hail Mary: a fumble may be re-rolled, a wobbly one not; none in a Blizzard', () => {
        expect(evs(throwIt(s(), [1, 4]), 'turnover')).toHaveLength(1);
        expect(awaiting(throwIt(s({ rerolls: 1 }), [1]).state)).toMatchObject({ prompt: 'pass' });
        const b = s(); b.weather = 'Blizzard';
        expect(legal(go(b, 'h1', 'pass').state, 'throw').some(a => a.t === 'throw' && a.hail)).toBe(false);
    });
});

describe('Cloud Burster, My Ball and Trickster (High Elves, Gnomes)', () => {
    it('Cloud Burster: only Very Long Legs may intercept', () => {
        const s = (skills: string[], rules = 4) => scene({ h1: { at: at(5, 14), pa: 2, skills: ['Cloud Burster'] }, a1: { at: at(5, 11), skills } }, { ball: 'h1', rules });
        expect(passPreview(s([]), 'h1', at(5, 8)).interceptors).toEqual([]);
        expect(passPreview(s(['Very Long Legs']), 'h1', at(5, 8)).interceptors).toEqual(['a1']);
        expect(passPreview(s([], 3), 'h1', at(5, 8)).interceptors).toEqual(['a1']);
    });
    it('My Ball: no Pass or Hand-off Action', () => {
        const acts = legalActions(scene({ h1: { at: at(5, 14), pa: 2, skills: ['My Ball'] }, h2: { at: at(5, 13) } }, { ball: 'h1' }), 'home');
        const as = acts.flatMap(a => (a.t === 'activate' && a.player === 'h1' ? [a.as] : []));
        expect(as).toContain('move');
        expect(as).not.toContain('pass');
        expect(as).not.toContain('handoff');
    });
    const trick = (o = {}, more: Record<string, Spot> = {}) => scene({ h1: { at: at(5, 10) }, a1: { at: at(5, 9), skills: ['Trickster'], ag: 3 }, ...more }, o);
    it('Trickster: before the dice he moves to another free square beside the attacker, and the block goes on', () => {
        let r = act(go(trick(), 'h1', 'block').state, { t: 'block', target: 'a1' });
        expect(awaiting(r.state)).toEqual({ coach: 'away', prompt: 'block' });
        expect(legal(r.state, 'trickster', 'away')).toHaveLength(8);           // the seven free squares, or stay
        r = act(r.state, { t: 'trickster', to: at(4, 11) }, [3], 'away');
        expect(r.state.players.a1!.at).toEqual(at(4, 11));
        r = act(r.state, { t: 'chooseDie', i: 0 });
        expect(legal(r.state, 'pushTo')).toContainEqual({ t: 'pushTo', to: at(3, 12) });
    });
    it('Trickster: on to the ball, he tries to pick it up first; not asked by a Ball & Chain', () => {
        let r = act(go(trick({ ball: at(4, 11) }), 'h1', 'block').state, { t: 'block', target: 'a1' });
        r = act(r.state, { t: 'trickster', to: at(4, 11) }, [4, 3], 'away');    // 3+, −1 for the blocker
        expect(r.state.ball.carrier).toBe('a1');
        const c = scene({ h1: { at: at(5, 10), st: 7, skills: ['Ball & Chain'] }, a1: { at: at(5, 9), skills: ['Trickster', 'Foul Appearance'] } });
        r = act(go(c, 'h1', 'chain').state, { t: 'chain', dir: at(0, -1) }, [3, 3, 3, 3]);
        expect(evs(r, 'blockDice')).toHaveLength(1);
    });
    it('Trickster frees him from a Chomp', () => {
        const s = trick({}, { h2: { at: at(4, 8) } });
        s.players.a1!.chomped = ['h2'];
        let r = act(go(s, 'h1', 'block').state, { t: 'block', target: 'a1' });
        r = act(r.state, { t: 'trickster', to: at(6, 11) }, [3], 'away');
        expect(r.state.players.a1!.chomped).toBeUndefined();
    });
});

describe('Ball & Chain', () => {
    const fan = (more: Partial<Spot> = {}): Spot => ({ at: at(5, 10), st: 7, ma: 3, skills: ['Ball & Chain', 'No Ball'], ...more });
    const up = at(0, -1);
    const swing = (s: MatchState, dice: number[]) => act(go(s, 'h1', 'chain').state, { t: 'chain', dir: up }, dice);
    it('the only action he may declare; the D6 gives the square, with no dodge', () => {
        const s = scene({ h1: fan(), a1: { at: at(6, 11) } });
        expect(legalActions(s, 'home').filter(a => a.t === 'activate').map(a => (a as { as: string }).as)).toEqual(['chain']);
        expect(swing(s, [1]).state.players.h1!.at).toEqual(at(4, 9));
        expect(swing(s, [4]).state.players.h1!.at).toEqual(at(5, 9));
        const r = swing(s, [6]);
        expect(r.state.players.h1!.at).toEqual(at(6, 9));
        expect(evs(r, 'roll')).toEqual([]);
        expect(r.state.players.h1!.moveUsed).toBe(1);
    });
    it('into an opponent: a block, no follow-up asked, and he takes the square', () => {
        let r = swing(scene({ h1: fan(), a1: { at: at(5, 9) } }), [3, 6, 6, 6]);
        expect(evs(r, 'blockDice')[0]!.dice).toHaveLength(3);
        r = act(r.state, { t: 'chooseDie', i: 0 });
        r = act(r.state, { t: 'pushTo', to: at(5, 8) }, [1, 1]);
        expect(r.state.players.a1!).toMatchObject({ at: at(5, 8), state: 'prone' });
        expect(r.state.players.h1!.at).toEqual(at(5, 9));
        expect(legal(r.state, 'chain')).toHaveLength(4);
    });
    it('into a team-mate: no assists, his own coach picks; knocking him down is a turnover', () => {
        const s = scene({ h1: fan(), h2: { at: at(5, 9), st: 3 }, h3: { at: at(4, 8), st: 3 } });
        expect(blockDice(s, 'h1', 'h2')).toEqual({ n: 3, chooser: 'home' });
        let r = act(swing(s, [3, 6, 6, 3]).state, { t: 'chooseDie', i: 2 });
        expect(evs(act(r.state, { t: 'pushTo', to: at(5, 8) }), 'turnover')).toEqual([]);
        r = act(act(swing(s, [3, 6, 6, 3]).state, { t: 'chooseDie', i: 0 }).state, { t: 'pushTo', to: at(5, 8) }, [1, 1]);
        expect(evs(r, 'turnover')).toHaveLength(1);
    });
    it('into a player on the ground: pushed aside, then an Armour roll', () => {
        let r = swing(scene({ h1: fan(), a1: { at: at(5, 9), state: 'stunned', av: 8 } }), [3]);
        r = act(r.state, { t: 'pushTo', to: at(5, 8) }, [6, 6, 4, 4]);
        expect(evs(r, 'armour')).toHaveLength(1);
        expect(r.state.players.a1!.state).toBe('ko');
        expect(r.state.players.h1!.at).toEqual(at(5, 9));
    });
    it('Stand Firm: the square stays taken, he stays where he was, the square is spent', () => {
        const r = act(swing(scene({ h1: fan(), a1: { at: at(5, 9), skills: ['Stand Firm'] } }), [3, 3, 3, 3]).state, { t: 'chooseDie', i: 0 });
        expect(r.state.players.h1!).toMatchObject({ at: at(5, 10), moveUsed: 1 });
    });
    it('the ball bounces off, no turnover', () => {
        const r = swing(scene({ h1: fan() }, { ball: at(5, 9) }), [3, 2]);
        expect(r.state.ball).toEqual({ at: at(5, 8), carrier: null });
        expect(evs(r, 'turnover')).toEqual([]);
    });
    it('going down is an Injury Roll at once, Stunned counting as KO', () => {
        const r = act(swing(scene({ h1: fan(), a1: { at: at(5, 9), st: 3 } }), [3, 1, 1, 1]).state, { t: 'chooseDie', i: 0 }, [1, 2]);
        expect(evs(r, 'armour')).toEqual([]);
        expect(r.state.players.h1!.state).toBe('ko');
        expect(evs(r, 'turnover')).toHaveLength(1);
    });
    it('a 1 to Rush: he does all the square asks, then falls there', () => {
        const s = scene({ h1: fan({ ma: 0 }) }, { ball: at(5, 9) });
        const r = swing(s, [3, 1, 2, 1, 1]);
        expect(evs(r, 'move')).toContainEqual({ e: 'move', player: 'h1', from: at(5, 10), to: at(5, 9) });
        expect(r.state.ball.at).toEqual(at(5, 8));
        expect(r.state.players.h1!.state).toBe('ko');
        expect(evs(r, 'turnover')).toHaveLength(1);
    });
    it('off the pitch: the crowd, and a turnover (Stunned goes to the reserves)', () => {
        const r = swing(scene({ h1: fan({ at: at(5, 0) }) }), [3, 1, 1]);
        expect(r.state.players.h1!).toMatchObject({ at: null, state: 'reserve' });
        expect(evs(r, 'turnover')).toHaveLength(1);
    });
    it('Wrestle puts him Prone: out of the game for the drive all the same', () => {
        const r = act(swing(scene({ h1: fan(), a1: { at: at(5, 9), skills: ['Wrestle'] } }), [3, 2, 2, 2]).state, { t: 'chooseDie', i: 0 }, [1, 1]);
        expect(r.state.players.h1!.state).toBe('ko');
        expect(r.state.players.a1!.state).toBe('prone');
    });
});

describe('Chainsaw', () => {
    const s = (more: Partial<Spot> = {}, o = {}) => scene({ h1: { at: at(5, 10), av: 8, skills: ['Chainsaw'] }, a1: { at: at(5, 9), av: 9, ...more } }, o);
    it('2+: an Armour roll at +3, no block dice, no turnover', () => {
        const r = act(go(s(), 'h1', 'block').state, { t: 'saw', target: 'a1' }, [2, 3, 3, 1, 1]);
        expect(evs(r, 'saw')).toEqual([{ e: 'saw', player: 'h1', target: 'a1', die: 2, ok: true }]);
        expect(evs(r, 'armour')[0]).toMatchObject({ mod: 3, broken: true });
        expect(r.state.players.a1!.state).toBe('stunned');
        expect(evs(r, 'turnover')).toEqual([]);
    });
    it('a 1 kicks back: he goes down, +3 on his own armour, a turnover', () => {
        const r = act(go(s(), 'h1', 'block').state, { t: 'saw', target: 'a1' }, [1, 2, 3, 1, 1]);
        expect(evs(r, 'armour')).toEqual([expect.objectContaining({ player: 'h1', mod: 3, broken: true })]);
        expect(evs(r, 'turnover')).toHaveLength(1);
    });
    it('on a Foul too, at +3; and in a Blitz it ends his activation', () => {
        const r = act(go(s({ state: 'prone' }), 'h1', 'foul').state, { t: 'foul', target: 'a1', saw: true }, [4, 2, 4, 1, 2]);
        expect(evs(r, 'armour')[0]).toMatchObject({ mod: 3, broken: true });
        const b = act(go(s(), 'h1', 'blitz').state, { t: 'saw', target: 'a1' }, [4, 1, 2]);
        expect(awaiting(b.state)!.prompt).toBe('turn');
    });
});

describe('Swoop', () => {
    const s = () => scene({ h1: { at: at(5, 14), pa: 2, skills: ['Throw Team-Mate'] }, h2: { at: at(5, 13), ag: 3, skills: ['Right Stuff', 'Swoop'] } });
    const thrown = (dice: number[]) => act(go(s(), 'h1', 'ttm').state, { t: 'throwMate', missile: 'h2', to: at(5, 11) }, dice);
    it('instead of scattering: a way, a D6 for the square and one for how far; the landing may be re-rolled', () => {
        let r = thrown([6]);
        expect(legal(r.state, 'swoop')).toHaveLength(5);
        r = act(r.state, { t: 'swoop', dir: at(0, -1) }, [3, 4, 2, 5]);
        expect(evs(r, 'scatter')).toEqual([]);
        expect(evs(r, 'roll').map(e => [e.die, e.ok, e.reroll])).toEqual([[2, false, undefined], [5, true, 'Swoop']]);
        expect(r.state.players.h2!).toMatchObject({ at: at(5, 7), state: 'standing' });
    });
    it('or scatter as usual, without the re-roll; never after a fumble', () => {
        const r = act(thrown([6]).state, { t: 'swoop', dir: null }, [2, 2, 2, 2, 1, 1]);
        expect(evs(r, 'scatter')).toHaveLength(3);
        expect(r.state.players.h2!.state).toBe('prone');
        expect(legal(thrown([1, 5, 6]).state, 'swoop')).toEqual([]);
    });
    it('off the pitch: the crowd, a turnover', () => {
        const r = act(thrown([6]).state, { t: 'swoop', dir: at(1, 0) }, [3, 6, 1, 1]);
        expect(evs(r, 'turnover')).toHaveLength(1);
        expect(r.state.players.h2!.at).toBeNull();
    });
});

describe('Monstrous Mouth', () => {
    const s = () => scene({ h1: { at: at(5, 10), skills: ['Monstrous Mouth'] }, h2: { at: at(8, 10) }, a1: { at: at(5, 9), ma: 6 } });
    const chomp = (d: number) => act(go(s(), 'h1', 'block').state, { t: 'chomp', target: 'a1' }, [d]);
    it('3+: Chomped, he can’t leave his square while the biter marks him', () => {
        expect(chomp(2).state.players.a1!.chomped).toBeUndefined();
        const r = chomp(3);
        expect(r.state.players.a1!.chomped).toEqual(['h1']);
        expect(moveOptions(r.state, 'a1')).toEqual({});
        const t = act(r.state, { t: 'endTurn' });
        expect(legal(go(t.state, 'a1', 'move', [], 'away').state, 'step', 'away')).toEqual([]);
        expect(legalActions(t.state, 'away')).toContainEqual({ t: 'activate', player: 'a1', as: 'block' });
    });
    it('it ends for good once he is no longer marked', () => {
        const s1 = chomp(6).state;
        s1.players.h1!.state = 'prone';
        const r = act(s1, { t: 'endTurn' });
        expect(r.state.players.a1!.chomped).toBeUndefined();
    });
    it('Strip Ball does nothing to him', () => {
        const b = scene({ h1: { at: at(5, 10), st: 4, skills: ['Strip Ball'] }, a1: { at: at(5, 9), skills: ['Monstrous Mouth'] } }, { ball: 'a1' });
        let r = act(act(go(b, 'h1', 'block').state, { t: 'block', target: 'a1' }, [3, 3]).state, { t: 'chooseDie', i: 0 });
        r = act(r.state, { t: 'pushTo', to: at(5, 8) });
        expect(r.state.ball.carrier).toBe('a1');
    });
});

describe('Squig Rage and Squig Restraint', () => {
    const squig = (more: Partial<Spot> = {}): Spot => ({ at: at(5, 10), skills: ['Squig Rage'], ...more });
    it('3+: as usual; and no roll at all with Squig Restraint within 3 squares', () => {
        const r = go(scene({ h1: squig() }), 'h1', 'move', [3]);
        expect(evs(r, 'roll')[0]).toMatchObject({ trait: 'Squig Rage', target: 3, ok: true });
        expect(evs(go(scene({ h1: squig(), h2: { at: at(5, 13), skills: ['Squig Restraint'] } }), 'h1', 'move'), 'roll')).toEqual([]);
        expect(evs(go(scene({ h1: squig(), h2: { at: at(5, 14), skills: ['Squig Restraint'] } }), 'h1', 'move', [4]), 'roll')).toHaveLength(1);
    });
    it('1–2 with an opponent to hit: he must Block him, and what he declared isn’t spent', () => {
        const r = go(scene({ h1: squig(), h2: { at: at(8, 8) }, a1: { at: at(5, 9) } }), 'h1', 'blitz', [2]);
        expect(legalActions(r.state, 'home')).toEqual([{ t: 'block', target: 'a1' }]);
        expect(r.state.used.blitz).toBe(false);
    });
    it('even with a Ball & Chain', () => {
        const r = go(scene({ h1: squig({ skills: ['Squig Rage', 'Ball & Chain'], st: 7 }), a1: { at: at(5, 9) } }), 'h1', 'chain', [1]);
        expect(legalActions(r.state, 'home')).toEqual([{ t: 'block', target: 'a1' }]);
    });
    it('no opponent: a team-mate goes down and he carries on, or he stands Distracted', () => {
        const r = go(scene({ h1: squig(), h2: { at: at(5, 11) } }), 'h1', 'move', [1]);
        expect(legalActions(r.state, 'home')).toEqual([{ t: 'lashOut', target: 'h2' }, { t: 'lashOut', target: null }]);
        const hit = act(r.state, { t: 'lashOut', target: 'h2' }, [1, 1]);
        expect(hit.state.players.h2!.state).toBe('prone');
        expect(evs(hit, 'turnover')).toEqual([]);
        expect(legal(hit.state, 'step').length).toBeGreaterThan(0);
        const spare = act(r.state, { t: 'lashOut', target: null });
        expect(spare.state.players.h1!.distracted).toBe(true);
        expect(awaiting(spare.state)!.prompt).toBe('turn');
        expect(go(scene({ h1: squig() }), 'h1', 'move', [1]).state.players.h1!.distracted).toBe(true);
    });
});

describe('Plague Ridden and Tentacles (Nurgle)', () => {
    const patch = (m: MatchSetup) => {
        m.home.journeyman = { name: 'J', position: 'Rotter', ma: 5, st: 3, ag: 4, pa: 6, av: 9, skills: ['Decay', 'Plague Ridden'] };
        m.home.players[0]!.skills = ['Plague Ridden'];
    };
    const kill = (more: Partial<Spot> = {}, dice = [6, 6, 6, 6, 6, 6], ruleset: RulesetId = 'bb7') => {
        const s = scene({ h1: { at: at(5, 10), st: 4, skills: ['Plague Ridden'] }, a1: { at: at(5, 9), av: 9, ...more } }, { patch, ruleset });
        let r = act(act(go(s, 'h1', 'block').state, { t: 'block', target: 'a1' }, dice.slice(0, 2)).state, { t: 'chooseDie', i: 0 });
        r = act(r.state, { t: 'pushTo', to: at(5, 8) });
        return act(r.state, { t: 'followUp', yes: false }, dice.slice(2));
    };
    it('killed by his Block: a new Lineman in the reserves, once a game', () => {
        const r = kill();
        expect(evs(r, 'raised')).toEqual([expect.objectContaining({ from: 'a1', plague: true })]);
        expect(r.state.players[evs(r, 'raised')[0]!.player]).toMatchObject({ team: 'home', position: 'Rotter', state: 'reserve' });
        expect(r.state.plagueUsed).toEqual({ home: true });
    });
    it('not from Big Guys, Decay, Regeneration (when it fails) or Stunty, nor short of Dead', () => {
        expect(evs(kill({ skills: ['Decay'] }), 'raised')).toEqual([]);
        expect(evs(kill({ skills: ['Loner'] }), 'raised')).toEqual([]);
        expect(evs(kill({ skills: ['Regeneration'] }, [6, 6, 6, 6, 6, 6, 1]), 'raised')).toEqual([]);
        expect(evs(kill({ skills: ['Stunty'] }), 'raised')).toEqual([]);
        expect(evs(kill({}, [6, 6, 6, 6, 5, 6]), 'raised')).toEqual([]);
    });
    const grab = (more: Partial<Spot> = {}, rules = 4) => scene({ h1: { at: at(5, 10), st: 3, ag: 3, ...more }, a1: { at: at(5, 9), st: 5, skills: ['Tentacles'] } }, { rules });
    const leaveHim = (s: MatchState, dice: number[]) => act(go(s, 'h1', 'move').state, { t: 'step', to: at(5, 11) }, dice);
    it('Tentacles: D6 + ST − ST, 6 or more holds him: he stays, his activation over, no turnover', () => {
        const r = leaveHim(grab(), [4]);
        expect(evs(r, 'tentacles')).toEqual([{ e: 'tentacles', player: 'a1', target: 'h1', die: 4, total: 6, held: true }]);
        expect(r.state.players.h1!).toMatchObject({ at: at(5, 10), acted: true });
        expect(evs(r, 'turnover')).toEqual([]);
        expect(awaiting(r.state)!.prompt).toBe('turn');
    });
    it('5 or less, or a 1: he goes on to dodge; a 6 always holds; the plan counts it', () => {
        expect(leaveHim(grab(), [3, 4]).state.players.h1!.at).toEqual(at(5, 11));
        expect(evs(leaveHim(grab({ st: 1 }), [1, 4]), 'tentacles')[0]).toMatchObject({ held: false });
        expect(evs(leaveHim(grab({ st: 7 }), [6]), 'tentacles')[0]).toMatchObject({ held: true });
        const o = moveOptions(grab(), 'h1')['5,11']!;
        expect(o.rolls.map(x => x.test)).toEqual(['tentacles', 'dodge']);
        expect(o.p).toBeCloseTo(0.5 * 4 / 6);
        expect(evs(leaveHim(grab({}, 3), [4]), 'tentacles')).toEqual([]);          // older matches
    });
});

it('a Diving Tackle by the ball carrier: Placed Prone, he drops the ball (match rules 4)', () => {
    const s = (rules: number) => scene({ h1: { at: at(5, 10), ag: 3 }, a1: { at: at(5, 9), skills: ['Diving Tackle'] } }, { ball: 'a1', rules });
    const dive = (rules: number) => act(act(go(s(rules), 'h1', 'move').state, { t: 'step', to: at(5, 11) }, [4]).state, { t: 'divingTackle', player: 'a1' }, [1, 1, 5], 'away');
    expect(dive(4).state.ball.carrier).toBeNull();
    expect(dive(4).state.players.a1!).toMatchObject({ at: at(5, 10), state: 'prone' });
    expect(dive(3).state.ball.carrier).toBe('a1');
});

it('a match full of them replays the same from its log', () => {
    const setupOf = (): MatchSetup => setup('replay-traits', m => {
        m.ruleset = 'bb7'; m.rules = 4;
        m.home.players[0]!.skills = ['Ball & Chain']; m.home.players[1]!.skills = ['Bloodlust (3+)']; m.home.players[2]!.skills = ['Squig Rage'];
        m.away.players[0]!.skills = ['Trickster']; m.away.players[1]!.skills = ['Tentacles', 'Pick-me-up']; m.away.players[2]!.skills = ['Chainsaw', 'Monstrous Mouth'];
    });
    let { state } = newMatch(setupOf(), [], { quickStart: true });
    const log: LoggedAction[] = [];
    let n = 7;
    for (let i = 0; i < 400 && state.status === 'play'; i++) {
        const w = awaiting(state)!, acts = legalActions(state, w.coach);
        n = (n * 1103515245 + 12345) % 2147483648;
        const action = acts[n % acts.length]!;
        log.push({ coach: w.coach, action });
        state = apply(state, w.coach, action).state;
    }
    expect(replay(setupOf(), log, { quickStart: true })).toEqual(state);
});
