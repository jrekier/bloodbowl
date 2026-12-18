import { describe, expect, it } from 'vitest';
import { ALL_SKILL_NAMES, findRule, GLOSSARY, RACES, searchRules, skillsWithoutText, SPECIAL_RULES } from '../src/index.js';
import { LEAGUE_TEAMS } from '../src/teams/league/index.js';

describe('rules glossary', () => {
    it('explains every skill and trait the app knows: skill tables, rosters and league teams', () => {
        const rosters = Object.values(RACES).flatMap(r => r.positions.flatMap(p => p.skills));
        const league = JSON.stringify(LEAGUE_TEAMS).match(/"skills":\[[^\]]*\]/g)?.flatMap(m => JSON.parse(m.slice(9)) as string[]) ?? [];
        expect(skillsWithoutText([...ALL_SKILL_NAMES, ...rosters, ...league])).toEqual([]);
    });

    it('explains every team special rule a roster has', () => {
        for (const r of Object.values(RACES)) for (const sr of r.specialRules ?? []) {
            expect(findRule(sr), sr).toBeDefined();
        }
    });

    it('has one entry per name', () => {
        const names = GLOSSARY.map(r => r.name.toLowerCase());
        expect(names.length).toBe(new Set(names).size);
    });

    it('finds a rule by the name as the app shows it', () => {
        expect(findRule('Loner (4+)')?.name).toBe('Loner');
        expect(findRule('mighty blow')?.name).toBe('Mighty Blow');
        expect(findRule('MB')?.name).toBe('Mighty Blow');
        expect(findRule('Hatred (Troll)')?.name).toBe('Hatred (Troll)');
        expect(findRule('Master of Undeath')?.name).toBe('Masters of Undeath');
        expect(findRule('Nonsense')).toBeUndefined();
    });

    it('marks what the engine plays', () => {
        expect(findRule('Block')?.status).toBe('in play');
        expect(findRule('Hail Mary Pass')?.status).toBe('not yet');
        expect(findRule('Favoured of Khorne')?.status).toBe('off the pitch');
    });

    it('searches names first, then the text', () => {
        expect(searchRules('dodge')[0]?.name).toBe('Dodge');
        expect(searchRules('reroll rush').map(r => r.name)).toContain('Sure Feet');
        expect(searchRules('gfi')[0]?.name).toBe('Rush');
        expect(searchRules('zzzz')).toEqual([]);
    });
});
