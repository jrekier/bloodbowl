import { describe, expect, it } from 'vitest';
import { botBrain, CLASSIC_TEAMS, def, playGame, randomBrain, TEAMS } from './harness.js';

describe('computer coach', () => {
    it('finishes every game, both sides, all pairings, and beats a random coach', () => {
        let botTd = 0, rndTd = 0, wins = 0, losses = 0;
        // six pairings, the bot home in three and away in three (the full table: npx tsx test/measure.ts)
        for (const [i, j] of [[0, 1], [1, 2], [2, 3], [3, 4], [4, 0], [1, 3]] as const) {
            const botHome = (i + j) % 2 === 0;
            const r = playGame(`bot-${i}-${j}`, def(TEAMS[i]!), def(TEAMS[j]!), botHome
                ? { home: botBrain('home', i * 7 + j), away: randomBrain('away', i * 13 + j) }
                : { home: randomBrain('home', i * 13 + j), away: botBrain('away', i * 7 + j) });
            expect(r.finished, `game ${i} v ${j} did not finish`).toBe(true);
            const [mine, theirs] = botHome ? [r.score.home, r.score.away] : [r.score.away, r.score.home];
            botTd += mine; rndTd += theirs;
            if (mine > theirs) wins++; else if (mine < theirs) losses++;
        }
        expect(wins).toBeGreaterThanOrEqual(5);
        expect(losses).toBe(0);
        expect(botTd).toBeGreaterThanOrEqual(8);
        expect(rndTd).toBe(0);
    }, 120_000);

    it('plays itself to the end', () => {
        for (const i of [0, 3]) {
            const j = (i + 1) % TEAMS.length;
            const r = playGame(`mirror-${i}`, def(TEAMS[i]!), def(TEAMS[j]!), { home: botBrain('home', i), away: botBrain('away', i + 50) });
            expect(r.finished).toBe(true);
        }
    }, 120_000);

    it('plays Classic (11-a-side) on the big pitch: beats a random coach and plays itself to the end', () => {
        let botTd = 0, rndTd = 0;
        for (const [i, j] of [[0, 1], [2, 3], [4, 0]] as const) {
            const botHome = i % 2 === 0;
            const r = playGame(`classic-${i}-${j}`, def(CLASSIC_TEAMS[i]!), def(CLASSIC_TEAMS[j]!), botHome
                ? { home: botBrain('home', i), away: randomBrain('away', j) }
                : { home: randomBrain('home', j), away: botBrain('away', i) }, 60000, 'bb11');
            expect(r.finished, `classic ${i} v ${j} did not finish`).toBe(true);
            botTd += botHome ? r.score.home : r.score.away;
            rndTd += botHome ? r.score.away : r.score.home;
        }
        expect(botTd).toBeGreaterThan(rndTd);
        const m = playGame('classic-mirror', def(CLASSIC_TEAMS[1]!), def(CLASSIC_TEAMS[3]!), { home: botBrain('home', 1), away: botBrain('away', 2) }, 60000, 'bb11');
        expect(m.finished).toBe(true);
    }, 300_000);
});
