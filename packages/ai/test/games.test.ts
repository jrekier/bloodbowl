// Positions from play-tested games (saved by the app in packages/server/data/practice, copied here when a report is
// fixed): the computer's decision at the reported moment, with today's coach.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { apply, awaiting, newMatch, viewFor, type Action, type Coach, type MatchSetup, type MatchState } from '@bb/rules';
import { Bot } from '../src/index.js';
import { ballExposure } from '../src/exposure.js';

type Saved = { setup: MatchSetup; log: { coach: Coach; action: Action }[]; ai: Coach };
const load = (name: string) => JSON.parse(readFileSync(join(import.meta.dirname, 'games', name), 'utf8')) as Saved;

/** The state just before the n-th logged action that matches `at`. */
function before(g: Saved, at: (s: MatchState, a: Action) => boolean): MatchState {
    let { state } = newMatch(g.setup);
    for (const e of g.log) {
        if (at(state, e.action)) return state;
        state = apply(state, e.coach, e.action).state;
    }
    throw new Error('moment not found');
}

describe('play-tested games', () => {
    it('13 Dec: does not walk the carrier into the open (75% blitzable) to gain three rows', () => {
        // the computer's turn 2: its thrower (a2) on (5,5) with the ball; before, it walked him to (2,8), cage behind him,
        // and the human blitzed him from the front
        const g = load('open-carrier.json');
        const s = before(g, (st, a) => st.turn.away === 2 && a.t === 'activate' && a.player === 'a2');
        const bot = new Bot('away', 1);
        let st = s;
        // play the computer's turn out with today's coach (no dice needed for the carrier's walk)
        for (let n = 0; n < 40; n++) {
            const a = bot.decide(viewFor(st, 'away') as MatchState);
            if (a.t === 'activate' && a.player !== 'a2') break;            // the carrier's move is decided by then
            const r = apply(st, 'away', a);
            st = r.state;
            if (a.t === 'endActivation' || a.t === 'endTurn') break;
        }
        const c = st.players.a2!;
        expect(c.at).not.toEqual({ x: 2, y: 8 });
        expect(ballExposure(st, 'a2').p).toBeLessThan(0.75);
    });

    it('13 Dec: a loose ball out of reach gets a screen across the width, not a heap of players by the ball', () => {
        // after its touchdown the kick landed in the human's corner (0,19); before, all seven ran towards it and heaped up
        // on the left, leaving the right open for a hand-off and a run
        const g = load('loose-ball-heap.json');
        let st = before(g, (s, a) => s.turn.away === 3 && a.t === 'activate');
        const bot = new Bot('away', 1);
        for (let n = 0; n < 300; n++) {
            const a = bot.decide(viewFor(st, 'away') as MatchState);
            st = apply(st, 'away', a).state;
            if (a.t === 'endTurn') break;
        }
        const ours = Object.values(st.players).filter(p => p.team === 'away' && p.at && p.state === 'standing');
        const covered = new Set<number>();
        for (const p of ours) for (const x of [p.at!.x - 1, p.at!.x, p.at!.x + 1]) if (x >= 0 && x <= 10) covered.add(x);
        expect(covered.size).toBeGreaterThanOrEqual(10);                  // the whole width (11 columns) bar one
        const leftHeap = ours.filter(p => p.at!.x <= 3).length;
        expect(leftHeap).toBeLessThanOrEqual(3);
    });

    it('13 Dec: a kick-off Charge! is used (a screen in front of their line before the ball lands), not thrown away', () => {
        // Charge! for 4 players with the ball in the air over (2,17); before, it ended the turn at once
        const g = load('charge-unused.json');
        let st = before(g, s => { const top = s.stack[s.stack.length - 1]; return top?.kind === 'turn' && top.charge !== undefined && top.coach === 'away'; });
        const start = structuredClone(st.players);
        const bot = new Bot('away', 1);
        for (let n = 0; n < 200; n++) {
            const top = st.stack[st.stack.length - 1];
            if (awaiting(st)?.coach !== 'away' || !st.stack.some(f => f.kind === 'turn' && f.charge !== undefined) || (top?.kind !== 'turn' && top?.kind !== 'activation')) break;
            const a = bot.decide(viewFor(st, 'away') as MatchState);
            st = apply(st, 'away', a).state;
            if (a.t === 'endTurn') break;
        }
        const moved = Object.values(st.players).filter(p => p.team === 'away' && p.at && start[p.id]!.at && (p.at.x !== start[p.id]!.at!.x || p.at.y !== start[p.id]!.at!.y));
        expect(moved.length).toBe(4);
        const covered = new Set<number>();
        for (const p of moved) for (const x of [p.at!.x - 1, p.at!.x, p.at!.x + 1]) if (x >= 0 && x <= 10) covered.add(x);
        expect(covered.size).toBe(11);
    });

    it('13 Dec: with the carrier left exposed, a free man cuts the risk before anyone goes fouling', () => {
        // Dwarfs v Skaven, its turn 5: the runner (a5) has run to (5,11) alone, 75% to be knocked over by a Gutter Runner
        // blitz with two helpers; before, the Blitzer (a6) went to foul a man on the ground
        const g = load('dwarf-carrier-alone.json');
        let st = before(g, (s, a) => s.turn.away === 5 && a.t === 'activate' && a.player === 'a6');
        expect(ballExposure(st, 'a5').p).toBeGreaterThan(0.7);
        const bot = new Bot('away', 1);
        for (let n = 0; n < 100; n++) {
            if (awaiting(st)?.coach !== 'away') break;
            const a = bot.decide(viewFor(st, 'away') as MatchState);
            st = apply(st, 'away', a).state;
            if (a.t === 'endTurn') break;
        }
        expect(ballExposure(st, 'a5').p).toBeLessThanOrEqual(0.5);
    });
});
