import { describe, expect, it } from 'vitest';
import {
    apply, awaiting, legalActions, newMatch, setupErrors,
    type Action, type Coach, type GameEvent, type MatchSetup, type MatchState,
} from '../src/index.js';
import { setup } from './fixtures.js';

const kinds = (ev: GameEvent[]) => ev.map(e => e.e);
const act = (s: MatchState, c: Coach, a: Action, forced: number[] = []) => apply(s, c, a, forced);

/** Toss won by home (coin 1), home kicks, perfect weather (3+4), both teams use the default formation. */
function toKick(patch?: (m: MatchSetup) => void) {
    let { state } = newMatch(setup('flow', patch), [1]);
    state = act(state, 'home', { t: 'tossChoice', kick: true }, [3, 4]).state;
    for (const c of ['home', 'away'] as Coach[]) {
        expect(awaiting(state)).toEqual({ coach: c, prompt: 'setup' });
        state = act(state, c, { t: 'setupAuto' }).state;
        state = act(state, c, { t: 'setupDone' }).state;
    }
    return state;
}

describe('toss, set-up, kick-off', () => {
    it('the toss winner chooses; the kicking team sets up first', () => {
        const { state, events } = newMatch(setup(), [1]);
        expect(events).toContainEqual({ e: 'toss', winner: 'home' });
        expect(awaiting(state)).toEqual({ coach: 'home', prompt: 'toss' });
        const r = act(state, 'home', { t: 'tossChoice', kick: false }, [3, 4]);
        expect(r.state.weather).toBe('Perfect Conditions');
        expect(awaiting(r.state)).toEqual({ coach: 'away', prompt: 'setup' });   // away kicks, sets up first
        expect(r.state.receivingFirst).toBe('home');
    });

    it('set-up rules: 7 on, 3 on the line, at most 2 per wide zone', () => {
        let { state } = newMatch(setup(), [1]);
        state = act(state, 'home', { t: 'tossChoice', kick: true }, [3, 4]).state;
        expect(setupErrors(state, 'home')).toContain('Field 7 players (0 so far).');
        expect(legalActions(state, 'home')).not.toContainEqual({ t: 'setupDone' });
        // three in the left wide zone is too many
        for (const [id, x] of [['h1', 0], ['h2', 1], ['h3', 0]] as const)
            state = act(state, 'home', { t: 'setupMove', player: id, to: { x, y: 13 + (id === 'h3' ? 1 : 0) } }).state;
        expect(setupErrors(state, 'home')).toContain('No more than 2 in the left wide zone.');
        state = act(state, 'home', { t: 'setupAuto' }).state;
        expect(setupErrors(state, 'home')).toEqual([]);
        expect(legalActions(state, 'home')).toContainEqual({ t: 'setupDone' });
    });

    it('kick, scatter, Brilliant Coaching, bounce, catch; the receivers start', () => {
        const s = toKick();
        expect(awaiting(s)).toEqual({ coach: 'home', prompt: 'kick' });
        expect(legalActions(s, 'home')).not.toContainEqual({ t: 'kick', to: { x: 5, y: 15 } });   // not into your own half
        // d8=2 (up), distance min(1,3)=1 → (5,3); event 3+4=7; fans: home 5 away 2; lands empty → bounce 7 (down) → (5,4), caught on 4
        const r = act(s, 'home', { t: 'kick', to: { x: 5, y: 4 } }, [2, 1, 3, 3, 4, 5, 2, 7, 4]);
        expect(r.events.find(e => e.e === 'kick')).toMatchObject({ spot: { x: 5, y: 3 }, dir: 2, dist: 1, d6s: [1, 3] });
        expect(r.events.find(e => e.e === 'kickoffEvent')).toMatchObject({ event: 'Brilliant Coaching' });
        expect(r.state.rerolls.home).toBe(3);
        expect(r.events.find(e => e.e === 'catch')).toBeTruthy();
        expect(awaiting(r.state)).toEqual({ coach: 'away', prompt: 'turn' });
        expect(r.state.turn.away).toBe(1);
    });

    it('Changing Weather to Perfect Conditions: the ball drifts three more D8s, recorded on the event', () => {
        // d8=2, distance min(1,3)=1; event 4+4 = Changing Weather; weather 3+4 = Perfect Conditions; drift 7, 7, 2
        const r = act(toKick(), 'home', { t: 'kick', to: { x: 5, y: 5 } }, [2, 1, 3, 4, 4, 3, 4, 7, 7, 2]);
        expect(r.events.find(e => e.e === 'kickoffEvent')).toMatchObject({ event: 'Changing Weather', drift: [7, 7, 2] });
    });

    it('a kick out of play is a touchback: the receivers give the ball to anyone', () => {
        const s = toKick();
        // d8=1 (up-left), distance 2 → off the pitch; event 1+1 = Get the Ref
        let r = act(s, 'home', { t: 'kick', to: { x: 1, y: 1 } }, [1, 2, 2, 1, 1]);
        expect(kinds(r.events)).toContain('touchback');
        expect(r.state.rerolls).toEqual({ home: 3, away: 3 });
        expect(awaiting(r.state)).toEqual({ coach: 'away', prompt: 'kick' });
        r = act(r.state, 'away', { t: 'touchback', player: 'a3' });
        expect(r.state.ball.carrier).toBe('a3');
        expect(awaiting(r.state)).toEqual({ coach: 'away', prompt: 'turn' });
    });

    it('Charge!: the kickers get a free move before the ball lands', () => {
        const s = toKick();
        // up 1 → (5,3); event 5+5 Charge!, d3 from a 6 → 3 + 1 = 4 players
        let r = act(s, 'home', { t: 'kick', to: { x: 5, y: 4 } }, [2, 1, 3, 5, 5, 6]);
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'turn' });
        const acts = legalActions(r.state, 'home');
        expect(acts.some(a => a.t === 'activate' && a.as === 'pass')).toBe(false);
        expect(r.state.turn.home).toBe(0);                       // not a real turn
        r = act(r.state, 'home', { t: 'endTurn' }, [7, 4]);      // lands, bounces down onto (5,4), caught
        expect(awaiting(r.state)).toEqual({ coach: 'away', prompt: 'turn' });
    });

    it('Quick Snap: receivers move a few players one square each', () => {
        const s = toKick();
        let r = act(s, 'home', { t: 'kick', to: { x: 5, y: 4 } }, [2, 1, 3, 4, 5, 6]);   // 4+5 = Quick Snap; d3 from 6 → 3+1
        expect(awaiting(r.state)).toEqual({ coach: 'away', prompt: 'setup' });
        // a lineman of theirs on the line of scrimmage (row 6) may step one square forward, not two
        const id = Object.values(r.state.players).find(p => p.team === 'away' && p.at?.y === 6)!.id;
        const { x } = r.state.players[id]!.at!;
        expect(legalActions(r.state, 'away')).toContainEqual({ t: 'setupMove', player: id, to: { x, y: 7 } });
        expect(legalActions(r.state, 'away')).not.toContainEqual({ t: 'setupMove', player: id, to: { x, y: 8 } });
        r = act(r.state, 'away', { t: 'setupMove', player: id, to: { x, y: 7 } });
        r = act(r.state, 'away', { t: 'setupDone' }, [7, 4]);
        expect(r.state.players[id]!.at).toEqual({ x, y: 7 });
    });

    it('after a touchdown the scorers kick and KO\'d players may come back', () => {
        let { state } = newMatch(setup(), [1], { quickStart: true });
        state.players.a5!.state = 'ko'; state.players.a5!.at = null;
        state.players.h7!.at = { x: 0, y: 1 };
        state.ball = { at: { x: 0, y: 1 }, carrier: 'h7' };
        state = act(state, 'home', { t: 'activate', player: 'h7', as: 'move' }).state;
        const r = act(state, 'home', { t: 'step', to: { x: 0, y: 0 } }, [5]);
        expect(r.events.find(e => e.e === 'koRecovery')).toMatchObject({ player: 'a5', die: 5, ok: true });
        expect(r.state.players.a5!.state).toBe('reserve');
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'setup' });
    });
});

// ── skills ───────────────────────────────────────────────────────────────

const quick = (patch?: (m: MatchSetup) => void) => newMatch(setup('skills', patch), [1], { quickStart: true }).state;
const give = (m: MatchSetup, team: 'home' | 'away', i: number, ...skills: string[]) => {
    const p = m[team].players[i]!; p.skills = [...(p.skills ?? []), ...skills];
};

describe('skills', () => {
    it('Bone Head: a 1 loses the activation and the tackle zone', () => {
        let s = quick(m => { give(m, 'home', 0, 'Bone Head'); m.home.rerolls = 0; });
        const r = act(s, 'home', { t: 'activate', player: 'h1', as: 'move' }, [1]);
        expect(r.events.find(e => e.e === 'roll')).toMatchObject({ test: 'trait', trait: 'Bone Head', ok: false });
        expect(r.state.players.h1!.distracted).toBe(true);
        expect(awaiting(r.state)).toEqual({ coach: 'home', prompt: 'turn' });
        s = r.state;
        expect(legalActions(s, 'home').some(a => a.t === 'activate' && a.player === 'h1')).toBe(false);
    });

    it('Really Stupid needs 4+ alone, 2+ next to a sensible team-mate', () => {
        const s = quick(m => give(m, 'home', 6, 'Really Stupid'));       // Otto alone at (5,14)
        const r = act(s, 'home', { t: 'activate', player: 'h7', as: 'move' }, [3]);
        expect(r.events.find(e => e.e === 'roll')).toMatchObject({ target: 4, ok: false });
    });

    it('Loner: a team reroll only works on 4+', () => {
        const s = quick(m => give(m, 'home', 0, 'Loner'));
        let r = act(act(s, 'home', { t: 'activate', player: 'h1', as: 'move' }).state, 'home', { t: 'step', to: { x: 3, y: 11 } }, [1]);
        r = act(r.state, 'home', { t: 'reroll', use: true }, [3, 2, 2]);   // Loner 3: wasted; armour 2+2
        expect(r.events.find(e => e.e === 'trait')).toMatchObject({ trait: 'Loner', die: 3, ok: false });
        expect(r.state.players.h1!.state).toBe('prone');
        expect(r.state.rerolls.home).toBe(1);
    });

    it('Pro: 3+ to reroll, offered before the team reroll', () => {
        const s = quick(m => give(m, 'home', 0, 'Pro'));
        let r = act(act(s, 'home', { t: 'activate', player: 'h1', as: 'move' }).state, 'home', { t: 'step', to: { x: 3, y: 11 } }, [1]);
        expect(r.state.stack[r.state.stack.length - 1]).toMatchObject({ kind: 'roll', offer: 'Pro' });
        r = act(r.state, 'home', { t: 'reroll', use: true }, [3, 5]);
        expect(r.state.players.h1!.at).toEqual({ x: 3, y: 11 });
        expect(r.state.rerolls.home).toBe(2);
    });

    it('Stand Firm: POW knocks him down where he stands', () => {
        const s = quick(m => { m.home.players[1]!.st = 4; give(m, 'away', 1, 'Stand Firm'); });
        let r = act(act(s, 'home', { t: 'activate', player: 'h2', as: 'block' }).state, 'home', { t: 'block', target: 'a2' }, [6, 6]);
        r = act(r.state, 'home', { t: 'chooseDie', i: 0 }, [1, 1]);
        expect(r.state.players.a2!).toMatchObject({ at: { x: 5, y: 9 }, state: 'prone' });
        expect(r.state.players.h2!.at).toEqual({ x: 5, y: 10 });
    });

    it('Wrestle: Both Down puts both on the ground, no armour, no turnover', () => {
        const s = quick(m => { m.home.players[1]!.skills = []; give(m, 'away', 1, 'Wrestle'); m.away.players[1]!.skills = ['Wrestle']; });
        let r = act(act(s, 'home', { t: 'activate', player: 'h2', as: 'block' }).state, 'home', { t: 'block', target: 'a2' }, [2]);
        r = act(r.state, 'home', { t: 'chooseDie', i: 0 });
        expect(r.state.players.h2!.state).toBe('prone');
        expect(r.state.players.a2!.state).toBe('prone');
        expect(kinds(r.events)).not.toContain('armour');
        expect(r.state.turnover).toBe(false);
    });

    it('Frenzy: must follow up and hits again if he is still standing', () => {
        const s = quick(m => give(m, 'home', 1, 'Frenzy'));
        let r = act(act(s, 'home', { t: 'activate', player: 'h2', as: 'block' }).state, 'home', { t: 'block', target: 'a2' }, [3]);
        r = act(r.state, 'home', { t: 'chooseDie', i: 0 });             // Push
        r = act(r.state, 'home', { t: 'pushTo', to: { x: 5, y: 8 } }, [3]);
        expect(r.state.players.h2!.at).toEqual({ x: 5, y: 9 });          // followed without asking
        expect(r.events.find(e => e.e === 'skill')).toMatchObject({ skill: 'Frenzy' });
        expect(awaiting(r.state)?.prompt).toBe('block');                 // second block
    });

    it('Juggernaut on a blitz turns Both Down into a push', () => {
        const s = quick(m => { m.home.players[1]!.skills = ['Juggernaut']; });
        let r = act(act(s, 'home', { t: 'activate', player: 'h2', as: 'blitz' }).state, 'home', { t: 'block', target: 'a2' }, [2]);
        r = act(r.state, 'home', { t: 'chooseDie', i: 0 });
        expect(r.events.find(e => e.e === 'skill')).toMatchObject({ skill: 'Juggernaut' });
        expect(awaiting(r.state)?.prompt).toBe('push');
    });

    it('Stab: an armour roll instead of block dice', () => {
        const s = quick(m => give(m, 'home', 1, 'Stab'));
        let r = act(s, 'home', { t: 'activate', player: 'h2', as: 'block' });
        expect(legalActions(r.state, 'home')).toContainEqual({ t: 'stab', target: 'a2' });
        r = act(r.state, 'home', { t: 'stab', target: 'a2' }, [6, 5, 2, 3]);      // 11 breaks AV 10; injury 5 → stunned
        expect(r.state.players.a2!.state).toBe('stunned');
        expect(kinds(r.events)).not.toContain('blockDice');
    });

    it('Regeneration, then the apothecary prompt for the owner', () => {
        const s = quick(m => { m.home.players[1]!.st = 6; give(m, 'away', 1, 'Regeneration'); m.away.apothecary = true; });
        let r = act(act(s, 'home', { t: 'activate', player: 'h2', as: 'block' }).state, 'home', { t: 'block', target: 'a2' }, [6, 6, 6]);
        r = act(r.state, 'home', { t: 'chooseDie', i: 0 });
        r = act(r.state, 'home', { t: 'pushTo', to: { x: 5, y: 8 } });
        r = act(r.state, 'home', { t: 'followUp', yes: false }, [6, 6, 6, 6, 2]);   // armour 12, injury 12 → cas; regen 2 fails
        expect(r.events.find(e => e.e === 'regeneration')).toMatchObject({ ok: false });
        expect(awaiting(r.state)).toEqual({ coach: 'away', prompt: 'apothecary' });
        r = act(r.state, 'away', { t: 'apothecary', use: true });
        expect(r.state.players.a2!.state).toBe('reserve');
        expect(r.state.apothecaryUsed.away).toBe(true);
    });

    it('Diving Tackle: the defender may turn a made dodge into a failure', () => {
        const s = quick(m => { give(m, 'away', 0, 'Diving Tackle'); m.home.rerolls = 0; });
        let r = act(act(s, 'home', { t: 'activate', player: 'h1', as: 'move' }).state, 'home', { t: 'step', to: { x: 3, y: 11 } }, [3]);
        expect(awaiting(r.state)).toEqual({ coach: 'away', prompt: 'roll' });
        r = act(r.state, 'away', { t: 'divingTackle', player: 'a1' }, [2, 2]);
        expect(r.state.players.h1!).toMatchObject({ at: { x: 3, y: 11 }, state: 'prone' });
        expect(r.state.players.a1!).toMatchObject({ at: { x: 3, y: 10 }, state: 'prone' });
        expect(r.state.active).toBe('away');
    });

    it('Break Tackle: +1 at ST 4 or less turns a failed dodge into a success, once per turn', () => {
        const s = quick(m => { give(m, 'home', 0, 'Break Tackle'); m.home.rerolls = 0; });
        const r = act(act(s, 'home', { t: 'activate', player: 'h1', as: 'move' }).state, 'home', { t: 'step', to: { x: 3, y: 11 } }, [2]);
        expect(r.events.find(e => e.e === 'roll')).toMatchObject({ test: 'dodge', die: 2, ok: true, bonus: { skill: 'Break Tackle', amount: 1, used: true } });
        expect(r.state.players.h1!).toMatchObject({ at: { x: 3, y: 11 }, state: 'standing' });
        expect(r.state.players.h1!.usedThisTurn).toContain('Break Tackle');
    });

    it('Break Tackle: +2 at ST 5+; when even that falls short it is logged and kept', () => {
        const s = quick(m => { give(m, 'home', 0, 'Break Tackle'); m.home.players[0]!.st = 7; m.home.players[0]!.ag = 6; m.home.rerolls = 0; });
        const r = act(act(s, 'home', { t: 'activate', player: 'h1', as: 'move' }).state, 'home', { t: 'step', to: { x: 3, y: 11 } }, [2]);
        const ev = r.events.find(e => e.e === 'roll');
        expect(ev).toMatchObject({ test: 'dodge', die: 2, ok: false, bonus: { skill: 'Break Tackle', amount: 2, used: false } });
        expect(r.state.players.h1!.usedThisTurn).not.toContain('Break Tackle');
    });

    it('Break Tackle and Diving Tackle: the diver is only offered when −2 would still beat the bonus', () => {
        const s = quick(m => { give(m, 'away', 0, 'Diving Tackle'); give(m, 'home', 0, 'Break Tackle'); m.home.players[0]!.st = 5; m.home.rerolls = 0; });
        const r = act(act(s, 'home', { t: 'activate', player: 'h1', as: 'move' }).state, 'home', { t: 'step', to: { x: 3, y: 11 } }, [2]);
        // 2 + 2 = 4 makes 3+; at −2 it's 2, short: the dive is worth offering
        expect(awaiting(r.state)).toEqual({ coach: 'away', prompt: 'roll' });
    });

    it('Sprint allows a third rush', () => {
        const s = quick(m => give(m, 'home', 6, 'Sprint'));
        let st = act(s, 'home', { t: 'activate', player: 'h7', as: 'move' }).state;
        const path = [[4, 15], [4, 16], [4, 17], [4, 18], [3, 18], [2, 18], [1, 18], [0, 18]];
        for (const [x, y] of path) st = act(st, 'home', { t: 'step', to: { x: x!, y: y! } }, [6]).state;
        expect(st.players.h7!.moveUsed).toBe(8);
        expect(legalActions(st, 'home').some(a => a.t === 'step')).toBe(true);
    });
});
