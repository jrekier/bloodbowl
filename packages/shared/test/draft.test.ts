import { describe, expect, it } from 'vitest';
import { draftCost, draftFold, draftTeam, PLAIN_AWAY, RACE_KEYS, teamCost, teamWarnings, BUDGET, validEntry, type Team } from '../src/index.js';

const dice = (seed: number) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
describe('the computer drafts a team', () => {
    it.each(RACE_KEYS)('%s: within the budget and the roster, every entry valid', race => {
        for (let k = 1; k <= 5; k++) {
            const bodies = draftTeam(race, 'bb7', dice(k * 7919));
            const t = draftFold(bodies);
            expect(teamCost(t)).toBeLessThanOrEqual(BUDGET);
            expect(teamWarnings(t)).toEqual([]);
            bodies.forEach((b, i) => expect(validEntry(b, i ? draftFold(bodies.slice(0, i)) : (null as Team | null))).toBeNull());
            const c = draftFold(draftTeam(race, 'bb11', dice(k)));
            expect(c.players.length).toBeGreaterThanOrEqual(11);
            expect(draftCost(c, 'bb11')).toBeLessThanOrEqual(1_000_000);
            expect(teamWarnings(c, 'bb11')).toEqual([]);
        }
    });
    it.each(RACE_KEYS)('%s: an away kit in a colour of its own, unlike the home one', race => {
        for (let k = 1; k <= 20; k++) {
            const t = draftFold(draftTeam(race, 'bb7', dice(k * 31)));
            expect(t.awayColour).not.toEqual(PLAIN_AWAY);
            expect(t.awayColour.reduce((s, v, i) => s + Math.abs(v - t.colour[i]!), 0)).toBeGreaterThanOrEqual(240);
        }
    });
    it('no two players of one name, and a team name not taken', () => {
        const t = draftFold(draftTeam('orcs', 'bb7', dice(3)));
        expect(new Set(t.players.map(p => p.name)).size).toBe(t.players.length);
        expect(draftFold(draftTeam('orcs', 'bb7', dice(3), [t.name])).name).not.toBe(t.name);
    });
});
