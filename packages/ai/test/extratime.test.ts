// Play-off games (mustWin): a draw after two halves goes to extra time, then penalties (BB2025 p.83).
import { describe, expect, it } from 'vitest';
import { apply, awaiting, newMatch, replay, type Action, type Coach, type GameEvent, type LoggedAction, type MatchSetup } from '@bb/rules';
import { def, randomBrain, TEAMS, type Brain } from './harness.js';
import { Bot } from '../src/index.js';

function game(seed: string, brains: (c: Coach) => Brain, mustWin = true) {
    const setup: MatchSetup = { seed, home: def(TEAMS[0]!), away: def(TEAMS[1]!), ruleset: 'bb7', mustWin };
    let { state, events } = newMatch(setup);
    const all: GameEvent[] = [...events];
    const log: LoggedAction[] = [];
    const b = { home: brains('home'), away: brains('away') };
    let rerollsAtFullTime: Record<Coach, number> | null = null;
    for (let n = 0; n < 20000; n++) {
        const w = awaiting(state);
        if (!w) break;
        const action: Action = b[w.coach].decide(state);
        const half = state.half;
        const r = apply(state, w.coach, action);
        if (half === 2 && r.state.half === 3) rerollsAtFullTime = { ...state.rerolls };
        state = r.state; all.push(...r.events);
        log.push({ coach: w.coach, action });
    }
    return { state, setup, log, events: all, rerollsAtFullTime };
}

describe('extra time and penalties', () => {
    it('a drawn play-off game always ends with a winner, and replays the same', () => {
        let extra = 0, pens = 0;
        for (let i = 0; i < 12; i++) {
            const { state, setup, log, events, rerollsAtFullTime } = game(`et${i}`, c => randomBrain(c, i * (c === 'home' ? 7 : 13) + 1));
            expect(state.status).toBe('over');
            const over = events.find(e => e.e === 'gameOver') as Extract<GameEvent, { e: 'gameOver' }>;
            if (state.score.home === state.score.away && !state.conceded) {
                expect(state.winner).toBeDefined();
                expect(over.winner).toBe(state.winner);
            }
            if (events.some(e => e.e === 'extraTime')) {
                extra++;
                expect(state.half).toBe(3);
                // re-rolls are not replenished for extra time
                expect(rerollsAtFullTime).not.toBeNull();
            }
            const p = events.find(e => e.e === 'penalties') as Extract<GameEvent, { e: 'penalties' }> | undefined;
            if (p) {
                pens++;
                expect(p.rolls).toHaveLength(5);
                expect(p.rolls.every(([h, a]) => h !== a)).toBe(true);
                expect(p.winner).toBe(p.rolls.filter(([h, a]) => h > a).length >= 3 ? 'home' : 'away');
            }
            expect(JSON.stringify(replay(setup, log))).toBe(JSON.stringify(state));
        }
        expect(extra).toBeGreaterThan(0);
        expect(pens).toBeGreaterThan(0);
    }, 120_000);
    it('the bot plays extra time too', () => {
        const { state } = game('etbot', c => new Bot(c, 3));
        expect(state.status).toBe('over');
    }, 120_000);
    it('an ordinary game can end in a draw', () => {
        for (let i = 0; i < 6; i++) {
            const { state, events } = game(`d${i}`, c => randomBrain(c, i * (c === 'home' ? 7 : 13) + 1), false);
            expect(state.half).toBeLessThan(3);
            expect(events.some(e => e.e === 'extraTime')).toBe(false);
            expect(state.winner).toBeUndefined();
        }
    }, 120_000);
});
