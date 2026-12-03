import { describe, expect, it } from 'vitest';
import type { Player } from '@bb/rules';
import { blockOdds } from '../src/odds.js';

const pl = (id: string, team: 'home' | 'away', skills: string[] = []) => ({ id, team, skills } as unknown as Player);

describe('block odds', () => {
    it('two dice, attacker picks: down only on a double skull (or both down without Block)', () => {
        expect(blockOdds(pl('a', 'home', ['Block']), pl('d', 'away'), 2, 'home', null).pAttDown).toBeCloseTo(1 / 36);
        expect(blockOdds(pl('a', 'home'), pl('d', 'away'), 2, 'home', null).pAttDown).toBeCloseTo(4 / 36);
    });
    it('one die: a third of blocks put the attacker down (without Block)', () => {
        const o = blockOdds(pl('a', 'home'), pl('d', 'away'), 1, 'home', null);
        expect(o.pAttDown).toBeCloseTo(2 / 6);
        expect(o.pDefDown).toBeCloseTo(3 / 6);
    });
    it('Dodge saves the defender on a Stumble, unless the attacker has Tackle', () => {
        expect(blockOdds(pl('a', 'home'), pl('d', 'away', ['Dodge']), 1, 'home', null).pDefDown).toBeCloseTo(2 / 6);
        expect(blockOdds(pl('a', 'home', ['Tackle']), pl('d', 'away', ['Dodge']), 1, 'home', null).pDefDown).toBeCloseTo(3 / 6);
    });
});
