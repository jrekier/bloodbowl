// Rosters as the Designer's Commentary of November 2026 leaves them (Bretonnians, the Goblin Lineman).
import { describe, expect, it } from 'vitest';
import { RACES, SKILLS, SKILLS_IN_PLAY } from '../src/races';

describe('Bretonnians (after the 9 Dec 2026 update)', () => {
    const b = RACES.bretonnian!;
    const pos = (n: string) => b.positions.find(p => p.pos === n)!;
    it('Grail Knight ST 4 at 100,000; Knight Catcher with Hit and Run at 90,000', () => {
        expect(pos('Grail Knight')).toMatchObject({ ma: 7, st: 4, ag: 3, pa: 4, av: 10, cost: 100_000, limit: 2, skills: ['Block', 'Dauntless', 'Steady Footing'] });
        expect(pos('Bretonnian Knight Catcher')).toMatchObject({ ma: 7, st: 3, cost: 90_000, skills: ['Catch', 'Dauntless', 'Hit and Run', 'Nerves of Steel'] });
        expect(pos('Bretonnian Knight Thrower')).toMatchObject({ pa: 3, cost: 80_000, skills: ['Dauntless', 'Nerves of Steel', 'Pass'] });
        expect(pos('Bretonnian Squire')).toMatchObject({ lineman: true, limit: 16, cost: 50_000, av: 8, skills: ['Wrestle'] });
    });
    it('every position has its looks from the sheet, and every skill is known and in play', () => {
        for (const p of b.positions) {
            expect(p.sprites.length, p.pos).toBeGreaterThan(0);
            for (const sp of p.sprites) expect(sp.sheet).toBe('/assets/sprites/bretonnian.png');
            for (const k of p.skills) { expect(SKILLS, k).toContain(k); expect(SKILLS_IN_PLAY.has(k), k).toBe(true); }
        }
    });
});

it('the Orc Goblin Lineman passes on 4+', () => {
    expect(RACES.orcs!.positions.find(p => p.pos === 'Goblin Lineman')!.pa).toBe(4);
});
