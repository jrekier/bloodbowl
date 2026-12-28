// Pogo and Leap in the routes the computer coach works with: the two planners agree, and the odds are the engine's.
import { describe, expect, it } from 'vitest';
import { apply, HOPS, legalActions, moveOptions, newMatch, reachOf, type MatchState, type Sq } from '../src/index.js';
import { setup } from './fixtures.js';

function scene(at: Record<string, Sq>, skills: string[], ag = 3): MatchState {
    const { state } = newMatch(setup(), [1], { quickStart: true });
    for (const p of Object.values(state.players)) { p.at = at[p.id] ?? null; p.state = p.at ? 'standing' : 'reserve'; p.skills = []; p.ma = 6; p.ag = 3; }
    Object.assign(state.players.h1!, { ag, skills });
    state.ball = { ...state.ball, at: at.h1!, carrier: 'h1' }; state.rerolls = { home: 0, away: 0 };
    return state;
}
// three men across his way, two of them marking him
const wall = { h1: { x: 5, y: 10 }, a1: { x: 4, y: 9 }, a2: { x: 5, y: 9 }, a3: { x: 6, y: 9 } };

describe('hops', () => {
    it('over the men in his way: once, for an Agility test, whoever marks him', () => {
        const s = scene(wall, ['Pogo']), to = { x: 5, y: 8 };
        const walk = moveOptions(s, 'h1')['5,8']!, hop = moveOptions(s, 'h1', { hops: true })['5,8']!;
        expect(hop.p).toBeCloseTo(4 / 6, 9);
        expect(walk?.p ?? 0).toBeLessThan(hop.p);
        expect(hop.path).toEqual([to, to]);                                  // two squares of movement
        // Leap goes by the markers; still a way over that he hadn't got
        const leaper = scene(wall, ['Leap'], 2); leaper.players.h1!.ma = 2;       // (going round is four squares)
        expect(moveOptions(leaper, 'h1', { hops: true })['5,8']!.p).toBeCloseTo(3 / 6, 9);          // 2+, −3 for the markers, one back
        expect(moveOptions(leaper, 'h1', { hops: true })['5,8']!.p).toBeGreaterThan(moveOptions(leaper, 'h1')['5,8']?.p ?? 0);
    });

    for (const skill of ['Pogo', 'Leap']) it(`${skill}: reachOf gives the same odds as the routes`, () => {
        let r = 7; const rnd = (n: number) => (r = (Math.imul(r, 1664525) + 1013904223) >>> 0) % n;
        for (let g = 0; g < 40; g++) {
            const at: Record<string, Sq> = {}, used = new Set<string>();
            for (const id of ['h1', 'h2', 'h3', 'a1', 'a2', 'a3', 'a4', 'a5']) for (;;) { const q = { x: rnd(11), y: 5 + rnd(9) }; if (!used.has(`${q.x},${q.y}`)) { used.add(`${q.x},${q.y}`); at[id] = q; break; } }
            const s = scene(at, [skill, ...(rnd(2) ? ['Dodge'] : [])], 2 + rnd(3)), o = moveOptions(s, 'h1', { hops: true }), z = reachOf(s, 'h1');
            let same = 0, n = 0;
            for (const q of Object.values(o)) { const p = z.p[q.to.y * z.W + q.to.x]!; n++; if (Math.abs(p - q.p) < 1e-9) same++; expect(p).toBeLessThan(q.p + 1e-9); expect(p).toBeGreaterThan(q.p * 0.7); }
            expect(same / n).toBeGreaterThan(0.95);
        }
    });

    it('played out, the route comes off as often as it says', () => {
        const s = scene(wall, ['Pogo', 'Dodge']), to = { x: 5, y: 3 }, plan = moveOptions(s, 'h1', { hops: true })['5,3']!;
        let ok = 0; const N = 1200;
        for (let i = 0; i < N; i++) {
            let st = apply({ ...s, rng: [Math.imul(i + 1, 2654435761) >>> 0, Math.imul(i + 1, 3266489917) >>> 0, Math.imul(i + 1, 668265263) >>> 0, 1] }, 'home', { t: 'activate', player: 'h1', as: 'move' }).state;
            for (let k = 0; k < 20; k++) {
                const p = st.players.h1!;
                if (p.state !== 'standing' || st.active !== 'home' || (p.at!.x === to.x && p.at!.y === to.y)) break;
                const next = moveOptions(st, 'h1', { hops: true })['5,3']?.path[0], a = legalActions(st, 'home').find(x => (x.t === 'step' || x.t === 'pogo') && x.to.x === next?.x && x.to.y === next?.y) ?? legalActions(st, 'home').find(x => x.t === 'reroll');
                if (!a) break;
                st = apply(st, 'home', a).state;
            }
            const p = st.players.h1!; if (p.state === 'standing' && p.at!.x === to.x && p.at!.y === to.y) ok++;
        }
        expect(Math.abs(ok / N - plan.p)).toBeLessThan(0.045);
    }, 60_000);

    it('the app is not offered them as steps', () => { expect(HOPS.on).toBe(true); expect(moveOptions(scene(wall, ['Pogo']), 'h1')['5,8']?.path.length ?? 9).toBeGreaterThan(2); });
});
