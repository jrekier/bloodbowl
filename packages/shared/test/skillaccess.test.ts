import { describe, expect, it } from 'vitest';
import { advanceError, foldTeam, RACES, sevensAdvanceValue, skillAccess, skillFromRoll, skillTable, type EntryBody, type TeamEntry } from '../src/index.js';

describe('skill categories', () => {
    it('every position of every race has its Primary and Secondary categories', () => {
        for (const [race, r] of Object.entries(RACES)) for (const p of r.positions) {
            const a = skillAccess(race, p.pos);
            expect(a.primary.length + a.secondary.length, `${race} / ${p.pos}`).toBeGreaterThan(0);
        }
        expect(skillAccess('humans', 'Blitzer')).toEqual({ primary: ['general', 'strength'], secondary: ['agility', 'devious'] });
        expect(skillAccess('humans', 'Ogre').secondary).toEqual(['general', 'agility']);          // Nov 2026: no Mutation
        expect(skillAccess('orcs', 'Big Un Blocker')).toEqual({ primary: ['strength'], secondary: ['general', 'agility', 'devious'] });
    });
    it('the Skill Table: twelve per category, rolled with two D6', () => {
        for (const c of ['general', 'agility', 'strength', 'passing', 'devious', 'mutation'] as const) expect(skillTable(c)).toHaveLength(12);
        expect(skillFromRoll('agility', 4, 2)).toBe('Leap');          // the rulebook's example
        expect(skillFromRoll('agility', 3, 5)).toBe('Defensive');
        expect(skillFromRoll('strength', 6, 6)).toBe('Thick Skull');
    });
    it('who may learn what', () => {
        const e = (body: EntryBody, i: number): TeamEntry => ({ id: i, teamId: 't', body, author: 'a', source: 'manual', at: i });
        const t = foldTeam('t', 'a', [
            e({ kind: 'create', race: 'humans', name: 'X', colour: [1, 1, 1], awayColour: [2, 2, 2] }, 1),
            e({ kind: 'hire', pid: 'p1', position: 'Blitzer', name: 'Otto', sprite: 0 }, 2),
        ]);
        expect(advanceError(t, 'p1', 'Mighty Blow', 'primary')).toBeNull();
        expect(advanceError(t, 'p1', 'Dodge', 'primary')).toMatch(/Agility/);
        expect(advanceError(t, 'p1', 'Dodge', 'secondary')).toBeNull();
        expect(advanceError(t, 'p1', 'Pro', 'primary')).toMatch(/Sevens/);
        expect(advanceError(t, 'p1', 'Pro', 'primary', false)).toBeNull();
        expect(advanceError(t, 'p1', 'Tackle', 'primary')).toMatch(/already/);
        expect(sevensAdvanceValue('primary', 0, 'Mighty Blow')).toBe(20_000);   // 10k + Elite 10k
        expect(sevensAdvanceValue('secondary', 1, 'Dirty Player')).toBe(30_000);
    });
});

import { RACE_GUIDE, RACE_KEYS as KEYS } from '../src/index.js';
describe('the race guide', () => {
    it('has every race', () => { for (const r of KEYS) expect(RACE_GUIDE[r], r).toBeDefined(); });
});
