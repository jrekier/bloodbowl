// Positions from play-tested games (saved by the app in packages/server/data/practice, copied here when a report is
// fixed): the computer's decision at the reported moment, with today's coach.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { apply, awaiting, blockDice, blockOdds, newMatch, viewFor, type Action, type Coach, type MatchSetup, type MatchState } from '@bb/rules';
import { Bot } from '../src/index.js';
import { clock } from '../src/position.js';
import { ballExposure, hitOdds, intoCrowd } from '../src/exposure.js';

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
        expect(covered.size).toBeGreaterThanOrEqual(9);                   // nearly the whole width (11 columns)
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

    // 27 Dec, the user's 2-0 against the Orcs: its Goblins hardly played
    const orcTurn = (key: string, seed: number) => {
        const g = load('orc-goblins.json');
        const [half, turn] = key.split(':').map(Number);
        let st = structuredClone(before(g, (s, a) => s.half === half && s.turn.away === turn && a.t === 'activate'));
        st.rng = [Math.imul(seed, 2654435761) >>> 0, Math.imul(seed + 3, 40503) >>> 0, Math.imul(seed + 77, 3266489917) >>> 0, Math.imul(seed + 5, 668265263) >>> 0];
        const bot = new Bot('away', 1);
        for (let n = 0; n < 300 && awaiting(st)?.coach === 'away'; n++) {
            const r = apply(st, 'away', bot.decide(viewFor(st, 'away') as MatchState));
            if (r.events.some(e => e.e === 'turnEnd')) break;
            st = r.state;
        }
        return st;
    };

    it('27 Dec: on the first turn a Goblin takes the ball, not the Blitzer, and the other Goblin goes up the pitch', () => {
        const st = orcTurn('1:1', 1);
        expect(st.players[st.ball.carrier ?? '']?.position).toBe('Goblin Lineman');
        const other = Object.values(st.players).find(p => p.team === 'away' && p.position === 'Goblin Lineman' && p.at && p.id !== st.ball.carrier)!;
        expect(other.at!.y).toBeGreaterThanOrEqual(8);                    // he started on row 3 and stayed there
    });

    it('27 Dec: a marked Goblin may dodge away to get in the way of their carrier', () => {
        // (1,7), a Lineman next to him, two squares from the Catcher who scored next turn: before, a marked man never moved
        const moved = [1, 2, 3, 4, 5, 6, 7, 8].filter(seed => { const at = orcTurn('2:2', seed).players.a7!.at; return !at || at.x !== 1 || at.y !== 7; }).length;
        expect(moved).toBeGreaterThanOrEqual(5);
    });

    it('27 Dec: a push off the pitch counts as a hit that worked', () => {
        const g = load('orc-goblins.json');
        // the Goblin's two-dice-against blitz on the carrier at the sideline: 25% to knock him down, 69% to be rid of him (both down is one of them)
        const st = before(g, (s, a) => s.half === 1 && s.turn.away === 4 && a.t === 'block' && a.target === 'h4');
        const goblin = st.players.a8!, carrier = st.players.h4!, { n, chooser } = blockDice(st, 'a8', 'h4');
        expect(blockOdds(goblin, carrier, n, chooser, 'h4').pDefDown).toBeCloseTo(0.25, 2);
        expect(hitOdds(st, goblin, carrier, n, chooser, 'h4').pDefDown).toBeCloseTo(0.694, 2);
        expect(intoCrowd(st, { x: 1, y: 5 }, { ...carrier, at: { x: 2, y: 5 } })).toBe(false);
    });

    it('28 Dec: a good block goes before a gamble', () => {
        // no re-roll left: the Goblin threw two dice against him (56% to end the turn), the Big Un's own good block still to come
        const g = load('goblin-gamble.json');
        const st = before(g, (s, a) => s.half === 1 && s.turn.away === 3 && a.t === 'activate' && a.player === 'a8');
        expect(new Bot('away', 1).decide(viewFor(st, 'away') as MatchState)).toMatchObject({ t: 'activate', player: 'a1', as: 'block' });
    });

    it('27 Dec: with the ball safe and deep, the whole team comes up the pitch', () => {
        // the Goblin has it on row 2, out of everyone's reach: before, one Orc walked, one blitzed and four stood still
        const g = load('orcs-stood-still.json');
        let st = structuredClone(before(g, (s, a) => s.half === 1 && s.turn.away === 1 && s.active === 'away' && a.t === 'activate'));
        const start = structuredClone(st.players);
        st.rng = [2654435761, 3266489917, 668265263, 374761393];
        const bot = new Bot('away', 1);
        for (let n = 0; n < 300 && awaiting(st)?.coach === 'away'; n++) {
            const r = apply(st, 'away', bot.decide(viewFor(st, 'away') as MatchState));
            if (r.events.some(e => e.e === 'turnEnd')) break;
            st = r.state;
        }
        const others = Object.values(st.players).filter(p => p.team === 'away' && p.at && p.id !== st.ball.carrier);
        for (const p of others) expect(p.at!.y, p.name).toBeGreaterThan(start[p.id]!.at!.y);
    });

    it('27 Dec: knows when the ball can no longer get there in time', () => {
        // same game, second half, a goal down: 12 rows to go on turn 4, two turns after it; the Lineman with the ball moves 4,
        // a Goblin and another Orc he can hand it to could still walk it in; on turn 5 the Goblin has it 11 rows out, one turn left
        const g = load('orcs-stood-still.json');
        const at = (turn: number) => before(g, (s, a) => s.half === 2 && s.turn.away === turn && s.active === 'away' && a.t === 'endTurn');
        const fourth = before(g, (s, a) => s.half === 2 && s.turn.away === 4 && s.active === 'away' && a.t === 'activate' && a.player === 'a4');
        const lineman = fourth.players.a4!;
        expect(clock(fourth, lineman, 'away', 2)).toEqual({ need: 2, can: true });
        const alone = { ...fourth, players: { [lineman.id]: lineman } };
        expect(clock(alone, lineman, 'away', 2).need).toBeGreaterThan(3);
        const fifth = at(5);
        expect(fifth.ball.carrier).toBe('a7');
        const goblin = fifth.players.a7!;
        expect(clock({ ...fifth, players: { [goblin.id]: goblin } }, goblin, 'away', 1).can).toBe(false);        // on his own
        expect(clock(fifth, goblin, 'away', 1).can).toBe(true);        // a hand-off to the Blitzer further up
    });

    it('28 Dec: safe moves before a gamble that is worth less than they are', () => {
        // the elves' turn 2, the blitz done: before, a block 33% to end the turn, for +0.01 TD, with five men still to take
        // their places round the ball for +0.31; the man was knocked out and nobody else moved
        const g = load('elves-block-first.json');
        const s = before(g, (st, a) => st.half === 1 && st.turn.away === 2 && st.active === 'away' && a.t === 'activate' && a.player === 'a4');
        const a = new Bot('away', 1).decide(viewFor(s, 'away') as MatchState);
        expect(a).toMatchObject({ t: 'activate', as: 'move' });
    });
});
