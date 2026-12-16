// Team special rules (2025 rulebook): Team Captain and Masters of Undeath, each with forced dice (Swarming and the
// Bombardier: swarm-bomb.test.ts).
import { describe, expect, it } from 'vitest';
import {
    apply, awaiting, legalActions, newMatch, RULES_VERSION, setupErrors,
    type Action, type Coach, type GameEvent, type MatchSetup, type MatchState,
} from '../src/index.js';
import { setup } from './fixtures.js';

const act = (s: MatchState, a: Action, forced: number[] = [], c: Coach = 'home') => apply(s, c, a, forced);
const evs = <K extends GameEvent['e']>(r: { events: GameEvent[] }, k: K) => r.events.filter(e => e.e === k) as Extract<GameEvent, { e: K }>[];
const ZOMBIE = { name: 'Journeyman', position: 'Zombie Lineman', ma: 4, st: 3, ag: 4, pa: 6, av: 9, skills: ['Eye Gouge', 'Regeneration', 'Unsteady'] };

/** Sevens, home kicks (toss won by home, perfect weather): home to set up first. */
function toSetup(patch?: (m: MatchSetup) => void) {
    const { state } = newMatch(setup('rules', m => { m.ruleset = 'bb7'; m.rules = RULES_VERSION; patch?.(m); }), [1]);
    return act(state, { t: 'tossChoice', kick: true }, [3, 4]).state;
}

describe('Team Captain', () => {
    // Ulf (h8), the eighth man of seven, is the captain — and the worst player on the team, so he'd sit out otherwise
    const weakCaptain = (m: MatchSetup) => { Object.assign(m.home.players[7]!, { captain: true, ma: 3, st: 1, av: 6 }); };

    it('plays with Pro, given free', () => {
        const s = toSetup(weakCaptain);
        expect(s.players.h8!.captain).toBe(true);
        expect(s.players.h8!.skills).toEqual(['Pro']);
        expect(s.players.h1!.skills).not.toContain('Pro');
    });

    it('must take the pitch: a set-up without him is not legal', () => {
        let s = toSetup(weakCaptain);
        s = act(s, { t: 'setupAuto' }).state;
        expect(s.players.h8!.at).not.toBeNull();
        expect(setupErrors(s, 'home')).toEqual([]);
        // put him back in the reserves and a team-mate in his square: seven on the pitch, but not legal
        const sq = s.players.h8!.at!;
        const out = Object.values(s.players).find(p => p.team === 'home' && !p.at)!;
        s = act(s, { t: 'setupMove', player: 'h8', to: null }).state;
        s = act(s, { t: 'setupMove', player: out.id, to: sq }).state;
        expect(setupErrors(s, 'home')).toEqual(['Ulf, the Team Captain, must take the pitch.']);
        expect(legalActions(s, 'home')).not.toContainEqual({ t: 'setupDone' });
    });

    it('a KO’d captain doesn’t stop the team setting up', () => {
        let s = toSetup(weakCaptain);
        s.players.h8!.state = 'ko';
        s = act(s, { t: 'setupAuto' }).state;
        expect(setupErrors(s, 'home')).toEqual([]);
    });
});

describe('Masters of Undeath', () => {
    /** Home has the rule; Jorgen (h2) at (5,10) blocks Ugroth (a2, AV 10) at (5,9) with one POW die. */
    function scene(patch?: (m: MatchSetup) => void, victim?: Partial<MatchState['players'][string]>) {
        const { state } = newMatch(setup('undeath', m => {
            m.ruleset = 'bb7'; m.home.specialRules = ['Masters of Undeath']; m.home.journeyman = ZOMBIE; patch?.(m);
        }), [1], { quickStart: true });
        for (const p of Object.values(state.players)) { p.at = null; p.state = 'reserve'; }
        Object.assign(state.players.h2!, { at: { x: 5, y: 10 }, state: 'standing' });
        Object.assign(state.players.a2!, { at: { x: 5, y: 9 }, state: 'standing' }, victim);
        state.ball = { at: { x: 0, y: 0 }, carrier: null };
        return state;
    }
    function kill(s: MatchState, dice = [6, 5, 6, 6]) {     // armour 11 breaks AV 10; injury 12: dead (Sevens)
        let r = act(s, { t: 'activate', player: 'h2', as: 'block' });
        r = act(r.state, { t: 'block', target: 'a2' }, [6]);
        r = act(r.state, { t: 'chooseDie', i: 0 });
        if (awaiting(r.state)?.prompt === 'push') r = act(r.state, { t: 'pushTo', to: { x: 5, y: 8 } });
        return act(r.state, { t: 'followUp', yes: false }, dice);
    }

    it('a dead opponent rises as one of the team’s Linemen, in the reserves', () => {
        const r = kill(scene());
        expect(r.state.players.a2!.casualty).toBe('dead');
        const [ev] = evs(r, 'raised');
        expect(ev).toEqual({ e: 'raised', player: 'h9', from: 'a2' });
        expect(r.state.players.h9).toMatchObject({ team: 'home', name: 'Ugroth (risen)', position: 'Zombie Lineman', st: 3, av: 9, state: 'reserve', at: null, raised: 'a2' });
        expect(r.state.players.h9!.skills).toEqual(['Eye Gouge', 'Regeneration', 'Unsteady']);
        expect(r.state.undeathUsed?.home).toBe(true);
    });

    it('once a game', () => {
        const s = scene();
        s.undeathUsed = { home: true };
        expect(evs(kill(s), 'raised')).toEqual([]);
    });

    it('not a Badly Hurt player, not ST 5, not Stunty', () => {
        expect(evs(kill(scene(), [6, 5, 6, 4]), 'raised')).toEqual([]);                         // 10: Badly Hurt
        const big = scene(undefined, { st: 5 }); big.players.h2!.st = 5;                        // one die still
        expect(evs(kill(big), 'raised')).toEqual([]);
        expect(evs(kill(scene(undefined, { skills: ['Stunty'] }), [6, 5, 6, 6]), 'raised')).toEqual([]);
    });

    it('waits for the apothecary: patched up, nobody rises; not used, he does', () => {
        const withApo = (m: MatchSetup) => { m.away.apothecary = true; };
        let r = kill(scene(withApo));
        expect(awaiting(r.state)).toEqual({ coach: 'away', prompt: 'apothecary' });
        expect(evs(r, 'raised')).toEqual([]);
        expect(evs(act(r.state, { t: 'apothecary', use: true }, [], 'away'), 'raised')).toEqual([]);
        expect(evs(act(r.state, { t: 'apothecary', use: false }, [], 'away'), 'raised')).toHaveLength(1);
    });

    it('a team without a Lineman to raise (or without the rule) raises nobody', () => {
        expect(evs(kill(scene(m => { delete m.home.journeyman; })), 'raised')).toEqual([]);
        expect(evs(kill(scene(m => { m.home.specialRules = []; })), 'raised')).toEqual([]);
    });
});

describe('Swarming in stored matches', () => {
    // a match started before Swarming came in replays from its log: no extra set-up step, no D3
    it('not in a match started under rules 1', () => {
        let { state } = newMatch(setup('old', m => { m.ruleset = 'bb7'; m.home.specialRules = ['Swarming']; }), [1]);
        state = act(state, { t: 'tossChoice', kick: true }, [3, 4]).state;
        state = act(state, { t: 'setupAuto' }).state;
        state = act(state, { t: 'setupDone' }).state;
        state = act(state, { t: 'setupAuto' }, [], 'away').state;
        const r = act(state, { t: 'setupDone' }, [], 'away');
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'kick' });
    });
});
