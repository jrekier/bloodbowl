// The special skills a coach has to choose to use: Hypnotic Gaze, a squig's bite, the high kick, Kick Team-mate.
import { describe, expect, it } from 'vitest';
import { apply, awaiting, newMatch, type MatchState, type Sq } from '@bb/rules';
import { setup } from '../../rules/test/fixtures.js';
import { Bot } from '../src/index.js';

/** Home to move, attacking row 0; everyone MA 6, ST 3, AG 3 and without skills but for `patch`. */
function scene(at: Record<string, Sq>, ball: string, patch: (s: MatchState) => void): MatchState {
    const { state } = newMatch(setup(), [1], { quickStart: true });
    for (const p of Object.values(state.players)) { p.at = at[p.id] ?? null; p.state = p.at ? 'standing' : 'reserve'; p.skills = []; p.ma = 6; p.st = 3; p.ag = 3; }
    state.ball = { ...state.ball, at: at[ball]!, carrier: ball };
    patch(state);
    return state;
}
/** What the coach declares until his turn ends. */
function declared(s: MatchState): string[] {
    const bot = new Bot('home', 1), out: string[] = [];
    for (let i = 0; i < 200 && s.active === 'home' && awaiting(s)?.coach === 'home'; i++) {
        const a = bot.decide(s);
        if (a.t === 'activate') out.push(`${a.player} ${a.as}`); else if (['gaze', 'chomp', 'throwMate'].includes(a.t)) out.push(`${a.t} ${'target' in a ? a.target : 'missile' in a ? a.missile : ''}`);
        if (a.t === 'endTurn') break;
        s = apply(s, 'home', a).state;
    }
    return out;
}

describe('special skills', () => {
    it('Hypnotic Gaze takes a guard out before the blitz on their carrier', () => {
        const s = scene({ h1: { x: 5, y: 12 }, h2: { x: 3, y: 12 }, a1: { x: 5, y: 7 }, a2: { x: 5, y: 8 }, a3: { x: 4, y: 8 }, a4: { x: 6, y: 8 } }, 'a1', st => { st.players.h2!.skills = ['Hypnotic Gaze', 'Dodge']; st.players.h2!.ag = 2; st.players.h1!.st = 4; st.players.h1!.skills = ['Block']; });
        const did = declared(s);
        expect(did).toContain('h2 gaze');
        expect(did.indexOf('h2 gaze')).toBeLessThan(did.indexOf('h1 blitz') < 0 ? 99 : did.indexOf('h1 blitz'));
    });

    it('a squig with nothing better to do bites the big man beside him', () => {
        const s = scene({ h1: { x: 5, y: 10 }, h2: { x: 0, y: 17 }, a1: { x: 5, y: 9 }, a2: { x: 9, y: 4 } }, 'a2', st => { st.players.h1!.skills = ['Monstrous Mouth']; st.players.h1!.rooted = true; Object.assign(st.players.a1!, { st: 5, skills: ['Block'] }); });
        expect(declared(s)).toContain('chomp a1');
    });

    it('a team-mate is kicked to score as he would be thrown', () => {
        const s = scene({ h1: { x: 5, y: 13 }, h2: { x: 5, y: 12 }, a1: { x: 1, y: 9 } }, 'h2', st => { st.turn.home = 6; st.turn.away = 5; Object.assign(st.players.h1!, { ma: 5, st: 5, ag: 4, pa: 4, skills: ['Kick Team-Mate'] }); Object.assign(st.players.h2!, { st: 1, skills: ['Right Stuff', 'Dodge', 'Stunty'] }); });
        expect(declared(s).slice(0, 2)).toEqual(['h1 ktm', 'throwMate h2']);
    });
});
