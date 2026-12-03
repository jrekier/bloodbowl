import { describe, expect, it } from 'vitest';
import { foldTeam, teamCost, teamDef, teamRoster, teamValue, teamWarnings, validEntry, type EntryBody, type TeamEntry } from '../src/ledger';
import { BUDGET } from '../src/races';

const ledger = (...bodies: EntryBody[]): TeamEntry[] =>
    bodies.map((body, i) => ({ id: i + 1, teamId: 't1', body, author: 'jorgen', source: 'manual', at: 1000 + i }));

const create: EntryBody = { kind: 'create', race: 'orcs', name: 'Da Krumpaz', colour: [30, 80, 180], awayColour: [230, 230, 230] };

describe('team ledger', () => {
    it('a team is the fold of its entries', () => {
        const t = foldTeam('t1', 'jorgen', ledger(create,
            { kind: 'hire', pid: 'p1', position: 'Orc Blitzer', name: 'Ugroth', sprite: 0 },
            { kind: 'hire', pid: 'p2', position: 'Troll', name: 'Grotsnot', sprite: 0 },
            { kind: 'skill', pid: 'p1', skill: 'Guard', add: true },
            { kind: 'renamePlayer', pid: 'p2', name: 'Big Grot' },
            { kind: 'staff', rerolls: 2, apothecary: true },
            { kind: 'treasury', delta: 40000 },
        ));
        expect(t.name).toBe('Da Krumpaz');
        expect(t.players.map(p => p.name)).toEqual(['Ugroth', 'Big Grot']);
        expect(t.players[0]!.skills).toEqual(['Block', 'Break Tackle', 'Guard']);
        expect(t.players[0]!.extra).toEqual(['Guard']);
        expect(teamCost(t)).toBe(85000 + 115000 + 2 * 100000 + 80000);
        expect(teamValue(t)).toBe(teamCost(t));
        expect(t.treasury).toBe(40000);
    });

    it('undoing is another entry, and history is kept', () => {
        const e = ledger(create, { kind: 'hire', pid: 'p1', position: 'Orc Lineman', name: 'A', sprite: 0 }, { kind: 'fire', pid: 'p1' });
        expect(foldTeam('t1', 'jorgen', e).players).toHaveLength(0);
        expect(foldTeam('t1', 'jorgen', e.slice(0, 2)).players).toHaveLength(1);
    });

    it('warns about the Sevens limits but builds the team anyway', () => {
        const hires = Array.from({ length: 13 }, (_, i): EntryBody => ({ kind: 'hire', pid: `p${i}`, position: 'Orc Blitzer', name: `B${i}`, sprite: 0 }));
        const t = foldTeam('t1', 'jorgen', ledger(create, ...hires, { kind: 'staff', rerolls: 8 }));
        expect(t.players).toHaveLength(13);
        const w = teamWarnings(t).join(' ');
        expect(w).toMatch(/budget/);
        expect(w).toMatch(/at most 11/);
        expect(w).toMatch(/13 × Orc Blitzer/);
        expect(w).toMatch(/8 re-rolls/);
        expect(teamCost(t)).toBeGreaterThan(BUDGET);
    });

    it('turns into a match team and a roster with sprites', () => {
        const t = foldTeam('t1', 'jorgen', ledger(create, { kind: 'hire', pid: 'p1', position: 'Goblin Lineman', name: 'Snik', sprite: 9 }));
        expect(teamDef(t).players[0]).toMatchObject({ name: 'Snik', position: 'Goblin Lineman', st: 2, skills: ['Dodge', 'Right Stuff', 'Stunty'] });
        expect(teamRoster(t).players[0]!.sprite.sheet).toContain('goblin');
    });

    it('checks the shape of entries, not the rules', () => {
        const t = foldTeam('t1', 'jorgen', ledger(create));
        expect(validEntry({ kind: 'hire', pid: 'x', position: 'Orc Blitzer', name: 'Z', sprite: 0 }, t)).toBeNull();
        expect(validEntry({ kind: 'hire', pid: 'x', position: 'Dragon', name: 'Z', sprite: 0 }, t)).not.toBeNull();
        expect(validEntry({ kind: 'staff', rerolls: 9 }, t)).toBeNull();          // over the limit: allowed, warned
        expect(validEntry({ kind: 'fire', pid: 'nobody' }, t)).not.toBeNull();
        expect(validEntry(create, t)).not.toBeNull();                             // a team is created once
    });
});
