import { describe, expect, it } from 'vitest';
import { SKILLS, skillAbbr, skillCategory } from '../src/index.js';

describe('skill marks', () => {
    it('sorts skills into the rulebook categories, traits apart', () => {
        expect(skillCategory('Block')).toBe('general');
        expect(skillCategory('Side Step')).toBe('agility');
        expect(skillCategory('Mighty Blow')).toBe('strength');
        expect(skillCategory('Give and Go')).toBe('passing');
        expect(skillCategory('Sneaky Git')).toBe('devious');
        expect(skillCategory('Two Heads')).toBe('mutation');
        expect(skillCategory('Loner')).toBe('trait');
    });

    it('abbreviates in two letters', () => {
        expect(skillAbbr('Block')).toBe('Bl');
        expect(skillAbbr('Mighty Blow')).toBe('MB');
        expect(skillAbbr('Nerves of Steel')).toBe('NS');
        expect(skillAbbr('Hatred (Troll)')).toBe('Ha');
    });

    it('never gives two learnable skills of one category the same mark', () => {
        const seen = new Map<string, string>();
        for (const s of SKILLS) {
            if (skillCategory(s) === 'trait') continue;
            const key = `${skillCategory(s)}:${skillAbbr(s)}`;
            expect(seen.get(key), `${s} and ${seen.get(key)}`).toBeUndefined();
            seen.set(key, s);
        }
    });
});
