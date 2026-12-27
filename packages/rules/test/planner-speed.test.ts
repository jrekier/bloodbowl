// moveOptions was rewritten for speed (27 Dec 2026): it must give the plain version's answers (planner-reference.ts, the
// planner as it was), square for square, route for route, in the same order, on crowded boards with every skill it reads.
import { expect, it } from 'vitest';
import { moveOptions, reachOf } from '../src/planner.js';
import type { MatchState, Player } from '../src/types.js';
import { moveOptions as plain } from './planner-reference.js';
import { newMatch } from '../src/index.js';
import { setup } from './fixtures.js';

const MINE = ['Dodge', 'Break Tackle', 'Sure Feet', 'Sure Hands', 'Stunty', 'Titchy', 'Sprint', 'No Ball', 'Drunkard', 'Jump Up'];
const THEIRS = ['Tackle', 'Prehensile Tail', 'Tentacles', 'Titchy'];

let same = 0, looked = 0;
it('gives the plain planner\'s routes, square for square', () => {
    let r = 20261227;
    const rnd = () => (r = (Math.imul(r, 1664525) + 1013904223) >>> 0) / 2 ** 32;
    const d = (n: number) => Math.floor(rnd() * n);
    for (let g = 0; g < 60; g++) {
        const s = structuredClone(newMatch(setup()).state) as MatchState;
        s.rules = g % 5 ? 4 : 3;
        s.active = g % 3 ? 'home' : 'away';
        s.weather = (['Perfect Conditions', 'Pouring Rain', 'Blizzard'] as const)[d(3)]!;
        const taken = new Set<string>();
        const spot = () => { for (;;) { const q = { x: d(11), y: 5 + d(9) }; const k = `${q.x},${q.y}`; if (!taken.has(k)) { taken.add(k); return q; } } };
        const all = Object.values(s.players) as Player[];
        for (const p of all) {
            p.at = spot(); p.state = rnd() < 0.8 ? 'standing' : 'prone'; p.distracted = rnd() < 0.1;
            p.ag = 2 + d(4); p.st = 2 + d(4); p.ma = 3 + d(6);
            p.moveUsed = p.state === 'standing' && rnd() < 0.3 ? d(p.ma) : 0;
            p.skills = [...MINE, ...THEIRS].filter(() => rnd() < 0.25);
            p.usedThisTurn = MINE.filter(() => rnd() < 0.1);
        }
        const holder = rnd() < 0.4 ? all[d(all.length)]! : null;
        s.ball = { ...s.ball, carrier: holder?.id ?? null, at: holder ? { ...holder.at! } : spot() };
        for (const p of all) {
            const r = reachOf(s, p.id), o = moveOptions(s, p.id, { secure: false });
            expect(r.p.filter(x => x > 0).length).toBe(Object.keys(o).length);
            for (const q of Object.values(o)) {
                const c = q.to.y * r.W + q.to.x;
                looked++; if (Math.abs(r.p[c]! - q.p) < 1e-9 && r.len[c] === q.path.length && !!r.rush[c] === q.rush && Math.abs(r.pReroll[c]! - q.pReroll) < 1e-9) same++;
                expect(r.p[c]!).toBeLessThan(q.p + 1e-9);
                expect(r.p[c]!).toBeGreaterThan(q.p * 0.7);
            }
        }
        for (const p of all) for (const secure of [false, true]) {
            const a = moveOptions(s, p.id, { secure }), b = plain(s, p.id, { secure });
            expect(JSON.stringify(a), `board ${g}, ${p.id}`).toBe(JSON.stringify(b));
        }
    }
    expect(same / looked).toBeGreaterThan(0.99);        // reachOf: the same chances without the routes
}, 120_000);
