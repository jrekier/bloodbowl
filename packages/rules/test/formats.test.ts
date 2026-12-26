// Sevens (Spike! Journal 22) and Classic (BB2025) rules that differ, each with forced dice.
// Matches whose setup names no ruleset play as v1 Sevens ('bb7-v1'): the other test files cover that.
import { describe, expect, it } from 'vitest';
import {
    apply, awaiting, legalActions, newMatch, setupErrors,
    type Action, type Coach, type GameEvent, type MatchSetup, type MatchState, type RulesetId,
} from '../src/index.js';
import { setup } from './fixtures.js';

const act = (s: MatchState, c: Coach, a: Action, forced: number[] = []) => apply(s, c, a, forced);
const kinds = (ev: GameEvent[]) => ev.map(e => e.e);
const ev = <K extends GameEvent['e']>(r: { events: GameEvent[] }, k: K) => r.events.find(e => e.e === k) as Extract<GameEvent, { e: K }> | undefined;

/** Toss won by home (coin 1), home kicks, perfect weather (3+4), both teams take the default formation. */
function toKick(ruleset: RulesetId, patch?: (m: MatchSetup) => void, arrange?: (s: MatchState) => void) {
    let { state } = newMatch(setup('formats', m => { m.ruleset = ruleset; patch?.(m); }), [1]);
    state = act(state, 'home', { t: 'tossChoice', kick: true }, [3, 4]).state;
    for (const c of ['home', 'away'] as Coach[]) {
        state = act(state, c, { t: 'setupAuto' }).state;
        state = act(state, c, { t: 'setupDone' }).state;
    }
    arrange?.(state);
    return state;
}
/** The kick: d8 = 2 (straight up, towards the receivers), then the distance dice, then the kick-off table. */
const kickDice = (ruleset: RulesetId, dist: number) => (ruleset === 'bb11' ? [2, dist] : [2, dist, 6]);

/** A cleared pitch: home Jorgen (h2) at (5,10), away Grukk (a2) at (5,9); everybody else in the reserves. */
function duel(ruleset: RulesetId, patch?: (m: MatchSetup) => void, arrange?: (s: MatchState) => void) {
    const { state } = newMatch(setup('duel', m => { m.ruleset = ruleset; patch?.(m); }), [1], { quickStart: true });
    for (const p of Object.values(state.players)) { p.at = null; p.state = 'reserve'; }
    Object.assign(state.players.h2!, { at: { x: 5, y: 10 }, state: 'standing' });
    Object.assign(state.players.a2!, { at: { x: 5, y: 9 }, state: 'standing' });
    arrange?.(state);
    return state;
}

describe('set-up', () => {
    it('Sevens: at most 1 per wide zone, and the three on the line stand in the centre field', () => {
        let { state: s } = newMatch(setup('su', m => { m.ruleset = 'bb7'; }), [1]);
        s = act(s, 'home', { t: 'tossChoice', kick: true }, [3, 4]).state;
        s = act(s, 'home', { t: 'setupAuto' }).state;
        expect(setupErrors(s, 'home')).toEqual([]);
        // two in the left wide zone (x 0–1) is one too many
        const back = Object.values(s.players).filter(p => p.team === 'home' && p.at && p.at.y > 13 && p.at.x >= 2 && p.at.x <= 8);
        s = act(s, 'home', { t: 'setupMove', player: back[0]!.id, to: { x: 0, y: 17 } }).state;
        s = act(s, 'home', { t: 'setupMove', player: back[1]!.id, to: { x: 1, y: 18 } }).state;
        expect(setupErrors(s, 'home').join(' ')).toMatch(/No more than 1 in the left wide zone/);
        s = act(s, 'home', { t: 'setupAuto' }).state;
        // a line man moved into the wide zone, still on the line, no longer counts
        const lineMan = Object.values(s.players).find(p => p.team === 'home' && p.at?.y === 13 && p.at.x === 5)!;
        s = act(s, 'home', { t: 'setupMove', player: lineMan.id, to: { x: 10, y: 13 } }).state;
        expect(setupErrors(s, 'home')).toContain('At least 3 on the line of scrimmage, between the wide zones.');
    });

    it('v1 Sevens (no ruleset named) still allows two per wide zone', () => {
        let { state: s } = newMatch(setup('v1'), [1]);
        expect(s.ruleset).toBe('bb7-v1');
        s = act(s, 'home', { t: 'tossChoice', kick: true }, [3, 4]).state;
        s = act(s, 'home', { t: 'setupAuto' }).state;
        const back = Object.values(s.players).filter(p => p.team === 'home' && p.at && p.at.y > 13 && p.at.x >= 2 && p.at.x <= 8);
        // the kicking formation already has one man in the left wide zone: a second is fine under v1
        s = act(s, 'home', { t: 'setupMove', player: back[0]!.id, to: { x: 0, y: 17 } }).state;
        expect(setupErrors(s, 'home')).toEqual([]);
    });
});

describe('the kick', () => {
    it('Sevens scatters 2D6-take-the-lower; Classic a single D6', () => {
        const sev = act(toKick('bb7'), 'home', { t: 'kick', to: { x: 5, y: 3 } }, [2, 4, 2, 3, 4]);
        expect(ev(sev, 'kick')).toMatchObject({ dist: 2, spot: { x: 5, y: 1 } });      // min(4, 2)
        const cla = act(toKick('bb11'), 'home', { t: 'kick', to: { x: 7, y: 6 } }, [2, 4, 3, 4]);
        expect(ev(cla, 'kick')).toMatchObject({ dist: 4, spot: { x: 7, y: 2 } });      // the D6 alone
    });

    it('Sevens High Kick: not if the ball comes down in No Man\'s Land', () => {
        // aim (5,8), up 1 → (5,7), No Man's Land; 2+3 High Kick; the ball bounces (d8 = 7, down) to (5,8)
        const r = act(toKick('bb7'), 'home', { t: 'kick', to: { x: 5, y: 8 } }, [2, 1, 3, 2, 3, 7]);
        expect(ev(r, 'kickoffEvent')).toMatchObject({ event: 'High Kick' });
        expect(awaiting(r.state)).toEqual({ coach: 'away', prompt: 'turn' });
        // the same kick in Classic (no No Man's Land) offers the High Kick
        const c = act(toKick('bb11'), 'home', { t: 'kick', to: { x: 7, y: 8 } }, [2, 1, 2, 3]);
        expect(awaiting(c.state)).toEqual({ coach: 'away', prompt: 'kick' });
        expect(legalActions(c.state, 'away').some(a => a.t === 'highKick')).toBe(true);
    });
});

describe('kick-off table', () => {
    it('4: Sevens Alert Defence (D3+1 kickers step one square); Classic Solid Defence (D3+3 set up again)', () => {
        const sev = act(toKick('bb7'), 'home', { t: 'kick', to: { x: 5, y: 3 } }, [...kickDice('bb7', 1), 2, 2, 6]);
        expect(ev(sev, 'kickoffEvent')).toMatchObject({ event: 'Alert Defence' });
        expect(sev.state.stack.at(-1)).toMatchObject({ kind: 'setup', coach: 'home', mode: 'alertDefence', limit: 4 });
        // a kicker on the line may step into No Man's Land, one square only
        const id = Object.values(sev.state.players).find(p => p.team === 'home' && p.at?.y === 13)!.id;
        const { x } = sev.state.players[id]!.at!;
        expect(legalActions(sev.state, 'home')).toContainEqual({ t: 'setupMove', player: id, to: { x, y: 12 } });
        expect(legalActions(sev.state, 'home')).not.toContainEqual({ t: 'setupMove', player: id, to: { x, y: 11 } });
        const cla = act(toKick('bb11'), 'home', { t: 'kick', to: { x: 7, y: 6 } }, [...kickDice('bb11', 1), 2, 2, 6]);
        expect(ev(cla, 'kickoffEvent')).toMatchObject({ event: 'Solid Defence' });
        expect(cla.state.stack.at(-1)).toMatchObject({ kind: 'setup', coach: 'home', mode: 'solidDefence', limit: 6 });
    });

    it('9 Quick Snap and 10 Charge!: D3+1 in Sevens, D3+3 in Classic', () => {
        const snap7 = act(toKick('bb7'), 'home', { t: 'kick', to: { x: 5, y: 3 } }, [...kickDice('bb7', 1), 4, 5, 6]);
        expect(snap7.state.stack.at(-1)).toMatchObject({ mode: 'quickSnap', limit: 4 });
        const snap11 = act(toKick('bb11'), 'home', { t: 'kick', to: { x: 7, y: 6 } }, [...kickDice('bb11', 1), 4, 5, 6]);
        expect(snap11.state.stack.at(-1)).toMatchObject({ mode: 'quickSnap', limit: 6 });
        const charge11 = act(toKick('bb11'), 'home', { t: 'kick', to: { x: 7, y: 6 } }, [...kickDice('bb11', 1), 5, 5, 6]);
        expect(charge11.state.stack.at(-1)).toMatchObject({ kind: 'turn', coach: 'home', charge: 6 });
    });

    it('3 Time-out: the kicking team\'s marker on 5+ (Sevens) or 6+ (Classic) turns the clocks back', () => {
        const late = (s: MatchState) => { s.turn = { home: 5, away: 5 }; };
        const sev = act(toKick('bb7', undefined, late), 'home', { t: 'kick', to: { x: 5, y: 3 } }, [...kickDice('bb7', 1), 1, 2]);
        expect(sev.state.turn.home).toBeLessThanOrEqual(5);           // went back to 4 (then the receivers start their turn)
        expect(ev(sev, 'kickoffEvent')!.detail).toMatch(/gain a turn/);
        const cla = act(toKick('bb11', undefined, late), 'home', { t: 'kick', to: { x: 7, y: 6 } }, [...kickDice('bb11', 1), 1, 2]);
        expect(ev(cla, 'kickoffEvent')!.detail).toMatch(/lose a turn/);
    });

    it('2 Get the Ref: a Bribe for each team, not a re-roll', () => {
        const r = act(toKick('bb7'), 'home', { t: 'kick', to: { x: 5, y: 3 } }, [...kickDice('bb7', 1), 1, 1]);
        expect(r.state.bribes).toEqual({ home: 1, away: 1 });
        expect(r.state.rerolls).toEqual({ home: 2, away: 2 });
    });

    it('6 Cheering Fans and 7 Brilliant Coaching add cheerleaders and assistant coaches', () => {
        const staffed = (m: MatchSetup) => { m.home.cheerleaders = 3; m.home.assistantCoaches = 3; };
        // fans: home 1 + 3 cheerleaders = 4 beats away 2
        const fans = act(toKick('bb7', staffed), 'home', { t: 'kick', to: { x: 5, y: 3 } }, [...kickDice('bb7', 1), 3, 3, 1, 2]);
        expect(fans.state.fansBonus).toBe('home');
        const coach = act(toKick('bb7', staffed), 'home', { t: 'kick', to: { x: 5, y: 3 } }, [...kickDice('bb7', 1), 3, 4, 1, 2]);
        expect(coach.state.rerolls).toEqual({ home: 3, away: 2 });
        expect(coach.state.driveRerolls).toEqual({ home: 1, away: 0 });
    });

    it('the Brilliant Coaching re-roll is gone at the next drive if unused', () => {
        const { state } = newMatch(setup('drive', m => { m.ruleset = 'bb7'; }), [1], { quickStart: true });
        state.rerolls.home = 3; state.driveRerolls = { home: 1, away: 0 };
        state.players.h7!.at = { x: 0, y: 1 };
        state.ball = { at: { x: 0, y: 1 }, carrier: 'h7' };
        const s = act(state, 'home', { t: 'activate', player: 'h7', as: 'move' }).state;
        const r = act(s, 'home', { t: 'step', to: { x: 0, y: 0 } });
        expect(kinds(r.events)).toContain('touchdown');
        expect(r.state.rerolls.home).toBe(2);
        expect(r.state.driveRerolls).toBeUndefined();
    });

    it('12 Pitch Invasion: Fan Factor counts; Sevens one player, Classic D3', () => {
        // home 1 + 1 fan factor = 2, away 4 + 1 = 5: home loses; Classic d3 from a 6 = 3 players
        const cla = act(toKick('bb11'), 'home', { t: 'kick', to: { x: 7, y: 6 } }, [...kickDice('bb11', 1), 6, 6, 1, 4, 6, 1, 1, 1]);
        const stunned = Object.values(cla.state.players).filter(p => p.team === 'home' && p.state === 'stunned');
        expect(stunned).toHaveLength(3);
        const sev = act(toKick('bb7'), 'home', { t: 'kick', to: { x: 5, y: 3 } }, [...kickDice('bb7', 1), 6, 6, 1, 4, 1]);
        expect(Object.values(sev.state.players).filter(p => p.team === 'home' && p.state === 'stunned')).toHaveLength(1);
    });
});

describe('throw-ins', () => {
    it('Sevens D6+2 squares, Classic 2D6', () => {
        const at = (ruleset: RulesetId, dice: number[]) => {
            const { state } = newMatch(setup('ti', m => { m.ruleset = ruleset; m.home.rerolls = 0; }), [1], { quickStart: true });
            for (const p of Object.values(state.players)) if (p.id !== 'h7') { p.at = null; p.state = 'reserve'; }
            state.ball = { at: { x: 0, y: 15 }, carrier: null };
            state.players.h7!.at = { x: 1, y: 15 };
            const s = act(state, 'home', { t: 'activate', player: 'h7', as: 'move' }).state;
            // pick-up fails (1); bounce d8 = 4 (left, off the pitch); throw-in d6 = 3 (straight in), then the distance
            return act(s, 'home', { t: 'step', to: { x: 0, y: 15 } }, [1, 4, 3, ...dice]);
        };
        expect(ev(at('bb7', [4]), 'throwIn')).toMatchObject({ to: { x: 6, y: 15 } });        // 4 + 2
        expect(ev(at('bb11', [4, 2]), 'throwIn')).toMatchObject({ to: { x: 6, y: 15 } });    // 4 + 2 on two dice
    });
});

describe('injuries', () => {
    const stab = (ruleset: RulesetId, dice: number[], patch?: (m: MatchSetup) => void) => {
        const s = duel(ruleset, m => { m.home.players[1]!.skills = ['Stab']; m.away.apothecary = true; patch?.(m); });
        const r = act(s, 'home', { t: 'activate', player: 'h2', as: 'block' });
        return act(r.state, 'home', { t: 'stab', target: 'a2' }, dice);
    };

    it('Sevens: the casualty comes off the injury roll, no Casualty Roll', () => {
        const r = stab('bb7', [6, 5, 5, 6]);                       // armour 11 breaks AV 10; injury 11 → Seriously Hurt
        expect(ev(r, 'casualty')).toEqual({ e: 'casualty', player: 'a2', result: 'sh' });
        expect(r.state.players.a2!).toMatchObject({ state: 'cas', casualty: 'sh' });
        expect(stab('bb7', [6, 5, 6, 6]).state.players.a2!.casualty).toBe('dead');
        expect(stab('bb7', [6, 5, 4, 6]).state.players.a2!.casualty).toBe('bh');
    });

    it('Sevens Stunty: 9–10 Badly Hurt, 11 Seriously Hurt', () => {
        const stunty = (m: MatchSetup) => { m.away.players[1]!.skills = ['Stunty']; };
        expect(stab('bb7', [6, 5, 4, 5], stunty).state.players.a2!).toMatchObject({ state: 'cas', casualty: 'bh' });
        expect(stab('bb7', [6, 5, 5, 6], stunty).state.players.a2!.casualty).toBe('sh');
    });

    it('Classic: 10+ is a casualty, then a D16 Casualty Roll', () => {
        const r = stab('bb11', [6, 5, 5, 5, 13]);                  // injury 10 → casualty; D16 13 → Lasting Injury
        expect(ev(r, 'casualty')).toEqual({ e: 'casualty', player: 'a2', result: 'li', die: 13 });
        expect(r.state.players.a2!.casualty).toBe('li');
    });

    it('Decay: +1 to the Casualty Roll in Classic (the apothecary\'s second roll too); nothing in Sevens', () => {
        const decay = (m: MatchSetup) => { m.away.players[1]!.skills = ['Decay']; };
        const r = stab('bb11', [6, 5, 5, 5, 14], decay);          // 14 + 1: Dead, where 14 is a Lasting Injury
        expect(ev(r, 'casualty')).toEqual({ e: 'casualty', player: 'a2', result: 'dead', die: 14, decay: true });
        expect(stab('bb11', [6, 5, 5, 5, 16], decay).state.players.a2!.casualty).toBe('dead');
        const r2 = act(r.state, 'away', { t: 'apothecary', use: true }, [8]);      // 8 + 1: Seriously Hurt, not Badly Hurt
        expect(r2.state.players.a2!).toMatchObject({ state: 'cas', casualty: 'sh' });
        expect(ev(stab('bb7', [6, 5, 5, 6], decay), 'casualty')).toEqual({ e: 'casualty', player: 'a2', result: 'sh' });
    });

    it('Classic apothecary on a casualty: a second roll, the better kept; Badly Hurt goes to the reserves', () => {
        let r = stab('bb11', [6, 5, 5, 5, 15]);                    // Dead on the first roll
        expect(awaiting(r.state)).toEqual({ coach: 'away', prompt: 'apothecary' });
        r = act(r.state, 'away', { t: 'apothecary', use: true }, [4]);
        expect(r.state.players.a2!.state).toBe('reserve');
        expect(ev(r, 'apothecary')).toMatchObject({ die: 4, first: 'dead', second: 'bh', now: 'reserve' });
        let r2 = stab('bb11', [6, 5, 5, 5, 11]);                   // Serious Injury, second roll 16 is worse: keep the first
        r2 = act(r2.state, 'away', { t: 'apothecary', use: true }, [16]);
        expect(r2.state.players.a2!).toMatchObject({ state: 'cas', casualty: 'si' });
        expect(ev(r2, 'apothecary')).toMatchObject({ die: 16, first: 'si', second: 'dead', now: 'si' });
    });

    it('Classic apothecary on a KO: Stunned where he fell; Sevens: to the reserves', () => {
        let c = stab('bb11', [6, 5, 4, 4]);                        // injury 8 → KO
        c = act(c.state, 'away', { t: 'apothecary', use: true });
        expect(c.state.players.a2!).toMatchObject({ state: 'stunned', at: { x: 5, y: 9 } });
        let s = stab('bb7', [6, 5, 4, 4]);
        s = act(s.state, 'away', { t: 'apothecary', use: true });
        expect(s.state.players.a2!).toMatchObject({ state: 'reserve', at: null });
    });

    it('Classic Stunty: a 9 is Badly Hurt with no roll', () => {
        const r = stab('bb11', [6, 5, 4, 5], m => { m.away.players[1]!.skills = ['Stunty']; });
        expect(ev(r, 'casualty')).toEqual({ e: 'casualty', player: 'a2', result: 'bh' });
    });
});

describe('the referee: Argue the Call and Bribes', () => {
    const foul = (ruleset: RulesetId, dice: number[], arrange?: (s: MatchState) => void) => {
        const s = duel(ruleset, undefined, st => { st.players.a2!.state = 'prone'; arrange?.(st); });
        const r = act(s, 'home', { t: 'activate', player: 'h2', as: 'foul' });
        return act(r.state, 'home', { t: 'foul', target: 'a2' }, dice);   // armour 5+5 breaks AV 10 (doubles); injury 3+4 stunned
    };

    it('Sevens: arguing on a 5+ keeps him on the pitch, but the turn still ends', () => {
        let r = foul('bb7', [5, 5, 3, 4]);
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'sentOff' });
        expect(r.state.players.h2!.state).toBe('standing');
        r = act(r.state, 'home', { t: 'argue', use: true }, [5]);
        expect(ev(r, 'argue')).toMatchObject({ die: 5, ok: true });
        expect(r.state.players.h2!).toMatchObject({ state: 'standing', at: { x: 5, y: 10 } });
        expect(ev(r, 'turnover')).toMatchObject({ reason: 'the referee spotted the foul' });
    });

    it('Classic: only a 6 wins the argument; a 1 stops the team arguing again; no bribe, so off he goes', () => {
        let r = foul('bb11', [5, 5, 3, 4]);
        r = act(r.state, 'home', { t: 'argue', use: true }, [5]);
        expect(ev(r, 'argue')).toMatchObject({ ok: false });
        expect(r.state.players.h2!.state).toBe('sentOff');
        let r1 = foul('bb11', [5, 5, 3, 4]);
        r1 = act(r1.state, 'home', { t: 'argue', use: true }, [1]);
        expect(r1.state.noArguing).toEqual({ home: true, away: false });
    });

    it('a Bribe on a 2+: he stays and there is no turnover; on a 1 the referee keeps it', () => {
        const withBribe = (s: MatchState) => { s.bribes = { home: 1, away: 0 }; };
        let r = foul('bb7', [5, 5, 3, 4], withBribe);
        r = act(r.state, 'home', { t: 'argue', use: true }, [2]);
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'sentOff' });
        r = act(r.state, 'home', { t: 'bribe', use: true }, [2]);
        expect(ev(r, 'bribe')).toMatchObject({ die: 2, ok: true });
        expect(r.state.players.h2!.state).toBe('standing');
        expect(r.state.turnover).toBe(false);
        expect(r.state.bribes).toEqual({ home: 0, away: 0 });
        let r2 = foul('bb11', [5, 5, 3, 4], withBribe);
        r2 = act(r2.state, 'home', { t: 'argue', use: false });
        r2 = act(r2.state, 'home', { t: 'bribe', use: true }, [1]);
        expect(r2.state.players.h2!.state).toBe('sentOff');
        expect(r2.state.bribes!.home).toBe(0);
    });

    it('v1 Sevens: sent off at once, no arguing', () => {
        const r = foul('bb7-v1', [5, 5, 3, 4]);
        expect(r.state.players.h2!.state).toBe('sentOff');
        expect(awaiting(r.state)?.prompt).not.toBe('sentOff');
    });
});
