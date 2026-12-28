// Throw Bomb and Breathe Fire: the odds the coach works with against the engine's own dice, and when he uses them.
import { describe, expect, it } from 'vitest';
import { apply, awaiting, legalActions, newMatch, type MatchState, type Sq } from '@bb/rules';
import { setup } from '../../rules/test/fixtures.js';
import { blast, bestBomb } from '../src/bombs.js';
import { Bot } from '../src/index.js';

/** Home to move, attacking row 0; h2 has the bombs. */
function scene(at: Record<string, Sq>, ball: string, patch?: (s: MatchState) => void): MatchState {
    const { state } = newMatch(setup(), [1], { quickStart: true });
    for (const p of Object.values(state.players)) { p.at = at[p.id] ?? null; p.state = p.at ? 'standing' : 'reserve'; p.skills = []; p.ma = 6; p.st = 3; p.ag = 3; }
    Object.assign(state.players.h2!, { pa: 4, skills: ['Bombardier'] });
    state.ball = { ...state.ball, at: at[ball]!, carrier: ball };
    state.rerolls = { home: 0, away: 0 };
    patch?.(state);
    return state;
}
const spin = (s: MatchState, n: number): MatchState => ({ ...s, rng: [Math.imul(n + 1, 2654435761) >>> 0, Math.imul(n + 1, 3266489917) >>> 0, Math.imul(n + 1, 668265263) >>> 0, 1] });
const cage = { h2: { x: 5, y: 12 }, h1: { x: 0, y: 18 }, a1: { x: 5, y: 7 }, a2: { x: 4, y: 6 }, a3: { x: 6, y: 6 }, a4: { x: 4, y: 8 }, a5: { x: 6, y: 8 } };

describe('bombs', () => {
    it('knock down whom the coach expects, as often as he expects', () => {
        const s = scene(cage, 'a1'), { to } = bestBomb(s, s.players.h2!, p => (p.team === 'away' ? 0.1 : -0.3), 0.15)!, b = blast(s, s.players.h2!, to), n: Record<string, number> = {}, N = 4000;
        let caught = 0;
        for (let i = 0; i < N; i++) {
            let st = apply(spin(s, i), 'home', { t: 'activate', player: 'h2', as: 'bomb' }).state;
            const r = apply(st, 'home', legalActions(st, 'home').find(a => a.t === 'throw' && a.to.x === to.x && a.to.y === to.y)!); st = r.state;
            // (someone may pluck it out of the air: he always tries)
            while (st.stack.some(z => z.kind === 'pass')) {
                const w = awaiting(st); if (!w) break;
                const acts = legalActions(st, w.coach), a = acts.find(x => x.t === 'intercept' && x.player);
                if (!a) break;
                const q = apply(st, w.coach, a); r.events.push(...q.events); st = q.state;
            }
            if (r.events.some(e => e.e === 'skill' && /catches the bomb/.test(e.detail ?? ''))) { caught++; continue; }
            for (const e of r.events) if (e.e === 'explosion') for (const id of e.hit) n[id] = (n[id] ?? 0) + 1;
        }
        expect(Math.abs(caught / N - b.caught)).toBeLessThan(0.03);
        for (const [id, p] of b.hit) expect(Math.abs((n[id] ?? 0) / N - p), id).toBeLessThan(0.035);
    });

    it('go where they do most harm, and not among our own', () => {
        const s = scene(cage, 'a1');
        const w = bestBomb(s, s.players.h2!, p => (p.team === 'away' ? 0.1 : -0.3), 0.15)!;
        expect(Math.max(Math.abs(w.to.x - 5), Math.abs(w.to.y - 7))).toBeLessThanOrEqual(1);
        let st = s; const bot = new Bot('home', 1), did: string[] = [];
        for (let k = 0; k < 60 && st.active === 'home'; k++) { const a = bot.decide(st); if (a.t === 'activate') did.push(`${a.player} ${a.as}`); if (a.t === 'endTurn' || did.includes('h2 bomb')) break; st = apply(st, 'home', a).state; }
        expect(did).toContain('h2 bomb');
    });

    it('a Flamesmith breathes fire at a man he would not want to block', () => {
        const s = scene({ h2: { x: 5, y: 12 }, h1: { x: 5, y: 8 }, a1: { x: 5, y: 7 }, a2: { x: 4, y: 7 }, a3: { x: 0, y: 2 } }, 'a1', st => { st.players.h2!.at = null; st.players.h2!.state = 'reserve'; st.players.h1!.skills = ['Breathe Fire']; });
        let st = s; const bot = new Bot('home', 1); let fire = false;
        for (let k = 0; k < 40 && st.active === 'home' && !fire; k++) { const a = bot.decide(st); if (a.t === 'breathe') fire = true; if (a.t === 'endTurn') break; st = apply(st, 'home', a).state; }
        expect(fire).toBe(true);
    });
});
