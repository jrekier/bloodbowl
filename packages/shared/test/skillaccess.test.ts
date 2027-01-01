import { describe, expect, it } from 'vitest';
import { advanceError, foldTeam, RACES, RACE_KEYS, sevensAdvanceValue, skillAccess, skillBarred, skillFromRoll, skillTable, type EntryBody, type TeamEntry } from '../src/index.js';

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

describe('skills not every player may have', () => {
    it('the ones that need a trait', () => {
        expect(skillBarred('Bullseye', ['Regeneration'])).toMatch(/Throw Team-Mate or Kick Team-Mate/);
        expect(skillBarred('Bullseye', ['Throw Team-Mate'])).toBeNull();
        expect(skillBarred('Strong Arm', ['Kick Team-Mate'])).toBeNull();
        expect(skillBarred('Strong Arm', [])).not.toBeNull();
        expect(skillBarred('Lethal Flight', ['Stunty'])).not.toBeNull();
        expect(skillBarred('Lethal Flight', ['Right Stuff'])).toBeNull();
        expect(skillBarred('Saboteur', [])).not.toBeNull();
        expect(skillBarred('Saboteur', ['Secret Weapon'])).toBeNull();
        expect(skillBarred('Violent Innovator', ['Throw Team-Mate'])).not.toBeNull();
        expect(skillBarred('Violent Innovator', ['Stab'])).toBeNull();
    });
    it('the ones that exclude each other, whichever came first', () => {
        for (const k of ['Grab', 'Hit and Run', 'Multiple Block']) { expect(skillBarred(k, ['Frenzy'])).toMatch(/can’t go together/); expect(skillBarred('Frenzy', [k])).toMatch(/can’t go together/); }
        expect(skillBarred('Leap', ['Pogo'])).not.toBeNull();
        expect(skillBarred('Steady Footing', ['Ball & Chain'])).not.toBeNull();
        expect(skillBarred('Grab', ['Block'])).toBeNull();
    });
    it('no position in the app breaks them from the start, and the traits are spelt as the rosters spell them', () => {
        const all = new Set(RACE_KEYS.flatMap(r => RACES[r]!.positions.flatMap(p => p.skills)));
        for (const t of ['Throw Team-Mate', 'Kick Team-Mate', 'Right Stuff', 'Secret Weapon', 'Ball & Chain', 'Bombardier', 'Breathe Fire', 'Chainsaw', 'Hypnotic Gaze', 'Projectile Vomit', 'Stab', 'Pogo', 'Hit and Run', 'Frenzy']) expect(all.has(t), t).toBe(true);
        const odd = RACE_KEYS.flatMap(r => RACES[r]!.positions.flatMap(p => p.skills.flatMap(k => (skillBarred(k, p.skills) ? [`${r} ${p.pos}: ${k}`] : []))));
        expect(odd).toEqual([]);
    });
});
