import { describe, expect, it } from 'vitest';
import { describeEntry, foldTeam, teamCost, teamDef, teamRoster, teamValue, teamWarnings, validEntry, type EntryBody, type TeamEntry } from '../src/ledger';
import { changes } from '../src/stats';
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

describe('experienced players', () => {
    const dwarfs: EntryBody = { kind: 'create', race: 'dwarfs', name: 'Kneecap Smashers', colour: [60, 90, 140], awayColour: [170, 80, 25] };
    const hire: EntryBody = { kind: 'hire', pid: 'p1', position: 'Dwarf Runner', name: 'Steve', sprite: 0 };

    it('stat changes and value changes fold onto the player, and the history says what happened', () => {
        const e = ledger(dwarfs, hire,
            { kind: 'skill', pid: 'p1', skill: 'Tackle', add: true },
            { kind: 'value', pid: 'p1', delta: 25000 },
            { kind: 'stat', pid: 'p1', stat: 'ag', delta: -1 },          // AG 3+ → 2+: better
            { kind: 'stat', pid: 'p1', stat: 'ma', delta: -1 },          // an injury
        );
        const t = foldTeam('t1', 'jorgen', e);
        expect(t.players[0]).toMatchObject({ ma: 5, ag: 2, cost: 105000, extra: ['Tackle'] });
        expect(teamValue(t)).toBe(105000);
        expect(teamCost(t)).toBe(80000);                                 // the draft paid for a fresh runner
        expect(teamDef(t).players[0]).toMatchObject({ ma: 5, ag: 2, skills: ['Sprint', 'Sure Hands', 'Thick Skull', 'Tackle'] });
        expect(describeEntry(e[4]!, t)).toBe('Steve: +1 AG.');
        expect(describeEntry(e[5]!, t)).toBe('Steve: −1 MA (injury).');
        expect(describeEntry(e[3]!, t)).toBe('Steve: value +25k.');
    });

    it('a player compared with his position', () => {
        const t = foldTeam('t1', 'jorgen', ledger(dwarfs, hire, { kind: 'stat', pid: 'p1', stat: 'ag', delta: -1 }, { kind: 'stat', pid: 'p1', stat: 'av', delta: -1 },
            { kind: 'skill', pid: 'p1', skill: 'Tackle', add: true }));
        const p = t.players[0]!;
        const c = changes('dwarfs', p.position, p);
        expect(c.trend).toEqual({ ma: 0, st: 0, ag: 1, pa: 0, av: -1 });
        expect(c.extra).toEqual(['Tackle']);
        expect(c.any).toBe(true);
        expect(changes('dwarfs', 'Dwarf Runner', { ma: 6, st: 3, ag: 3, pa: 4, av: 9, skills: ['Sprint', 'Sure Hands', 'Thick Skull'] }).any).toBe(false);
    });

    it('stays within the limits and refuses nonsense', () => {
        const t0 = foldTeam('t1', 'jorgen', ledger(dwarfs, hire, { kind: 'hire', pid: 'p2', position: 'Deathroller', name: 'Tarik', sprite: 0 }));
        expect(t0.players[1]!.pa).toBeNull();
        expect(validEntry({ kind: 'stat', pid: 'p2', stat: 'pa', delta: -1 }, t0)).not.toBeNull();
        expect(validEntry({ kind: 'stat', pid: 'p1', stat: 'xx' as never, delta: 1 }, t0)).not.toBeNull();
        expect(validEntry({ kind: 'stat', pid: 'p1', stat: 'st', delta: 0 }, t0)).not.toBeNull();
        expect(validEntry({ kind: 'stat', pid: 'p1', stat: 'st', delta: 1 }, t0)).toBeNull();
        expect(validEntry({ kind: 'value', pid: 'p1', delta: 20000 }, t0)).toBeNull();
        const many = Array.from({ length: 12 }, (): EntryBody => ({ kind: 'stat', pid: 'p1', stat: 'ag', delta: -1 }));
        expect(foldTeam('t1', 'jorgen', ledger(dwarfs, hire, ...many)).players[0]!.ag).toBe(1);
    });
});

describe('the Veteran and journeymen in a built team', () => {
    const dwarfs: EntryBody = { kind: 'create', race: 'dwarfs', name: 'Short Stack', colour: [60, 90, 140], awayColour: [170, 80, 25] };
    const hires = ['A', 'B', 'C'].map((n, i): EntryBody => ({ kind: 'hire', pid: `l${i}`, position: 'Dwarf Lineman', name: n, sprite: 0 }));
    const runner: EntryBody = { kind: 'hire', pid: 'r', position: 'Dwarf Runner', name: 'Steve', sprite: 0 };

    it('a Lineman can be made the Veteran: MA −1, not shown as an injury; naming another hands the role over', () => {
        const t0 = foldTeam('t1', 'jorgen', ledger(dwarfs, ...hires, runner));
        expect(teamWarnings(t0).join(' ')).toMatch(/No Veteran/);
        expect(validEntry({ kind: 'veteran', pid: 'r' }, t0)).not.toBeNull();         // not a Lineman
        expect(validEntry({ kind: 'veteran', pid: 'l0' }, t0)).toBeNull();
        const t1 = foldTeam('t1', 'jorgen', ledger(dwarfs, ...hires, runner, { kind: 'veteran', pid: 'l0' }));
        expect(t1.players[0]).toMatchObject({ veteran: true, ma: 3 });
        expect(teamWarnings(t1).join(' ')).not.toMatch(/No Veteran/);
        expect(changes('dwarfs', 'Dwarf Lineman', t1.players[0]!).trend.ma).toBe(0);
        expect(teamDef(t1).players[0]).toMatchObject({ veteran: true, ma: 3 });
        expect(teamRoster(t1).players[0]!.veteran).toBe(true);
        expect(describeEntry({ body: { kind: 'veteran', pid: 'l0' } } as TeamEntry, t1)).toMatch(/Veteran/);
        const t2 = foldTeam('t1', 'jorgen', ledger(dwarfs, ...hires, runner, { kind: 'veteran', pid: 'l0' }, { kind: 'veteran', pid: 'l1' }));
        expect(t2.players.filter(p => p.veteran).map(p => p.name)).toEqual(['B']);
        expect(t2.players[0]!.ma).toBe(4);
    });

    it('a team built with four players takes the field with three free journeymen', () => {
        const d = teamDef(foldTeam('t1', 'jorgen', ledger(dwarfs, ...hires, runner)));
        expect(d.journeyman).toMatchObject({ position: 'Dwarf Lineman', ma: 4 });
    });

    it('the home and away kits must differ', () => {
        const t = foldTeam('t1', 'jorgen', ledger(create));
        expect(validEntry({ ...create, awayColour: create.colour }, null)).toMatch(/different/);
        expect(validEntry({ kind: 'colours', colour: [1, 2, 3], awayColour: [1, 2, 3] }, t)).toMatch(/different/);
        expect(validEntry({ kind: 'colours', colour: [1, 2, 3], awayColour: [3, 2, 1] }, t)).toBeNull();
    });
});

describe('saved formations', () => {
    const hires = ['A', 'B', 'C'].map((n, i): EntryBody => ({ kind: 'hire', pid: `p${i + 1}`, position: 'Orc Lineman', name: n, sprite: 0 }));
    const kick: EntryBody = { kind: 'formation', format: 'bb7', role: 'kick', spots: [{ pid: 'p1', x: 4, d: 0 }, { pid: 'p3', x: 5, d: 2 }] };

    it('are entries: set, replaced, cleared; a player let go leaves them', () => {
        let t = foldTeam('t1', 'jorgen', ledger(create, ...hires, kick));
        expect(t.formations.bb7?.kick).toEqual([{ pid: 'p1', x: 4, d: 0 }, { pid: 'p3', x: 5, d: 2 }]);
        t = foldTeam('t1', 'jorgen', ledger(create, ...hires, kick, { kind: 'fire', pid: 'p1' }));
        expect(t.formations.bb7?.kick).toEqual([{ pid: 'p3', x: 5, d: 2 }]);
        t = foldTeam('t1', 'jorgen', ledger(create, ...hires, kick, { kind: 'formation', format: 'bb7', role: 'kick', spots: [] }));
        expect(t.formations.bb7?.kick).toBeUndefined();
        expect(describeEntry(ledger(kick)[0]!)).toBe('Set the Sevens kicking formation (2 players).');
    });

    it('go to the rules engine with players as indexes', () => {
        const t = foldTeam('t1', 'jorgen', ledger(create, ...hires, kick, { kind: 'fire', pid: 'p2' }));
        expect(teamDef(t).formations).toEqual({ bb7: { kick: [{ player: 0, x: 4, d: 0 }, { player: 1, x: 5, d: 2 }] } });
        expect(teamDef(foldTeam('t1', 'jorgen', ledger(create, ...hires))).formations).toBeUndefined();
    });

    it('are checked for shape, not for the set-up rules', () => {
        const t = foldTeam('t1', 'jorgen', ledger(create, ...hires));
        expect(validEntry(kick, t)).toBeNull();
        expect(validEntry({ ...kick, spots: [{ pid: 'p1', x: 4, d: 3 }] }, t)).toBeNull();          // nobody on the line: the coach's business
        expect(validEntry({ ...kick, spots: [{ pid: 'p9', x: 4, d: 0 }] }, t)).toBe('Bad formation.');
        expect(validEntry({ ...kick, spots: [{ pid: 'p1', x: 4, d: 7 }] }, t)).toBe('Bad formation.');   // Sevens: 7 rows
        expect(validEntry({ ...kick, format: 'bb11', spots: [{ pid: 'p1', x: 14, d: 12 }] }, t)).toBeNull();
        expect(validEntry({ ...kick, spots: [{ pid: 'p1', x: 4, d: 0 }, { pid: 'p1', x: 5, d: 0 }] }, t)).toBe('Bad formation.');
    });
});

describe('Chaos Chosen: Favoured of… and a single Big Guy', () => {
    const chosen: EntryBody = { kind: 'create', race: 'chaoschosen', name: 'Skull Splitters', colour: [150, 20, 20], awayColour: [230, 230, 230] };
    const hire = (pid: string, position: string): EntryBody => ({ kind: 'hire', pid, position, name: pid, sprite: 0 });

    it('the god is picked with an entry; the team then plays Favoured of that god', () => {
        const t0 = foldTeam('t1', 'jorgen', ledger(chosen, hire('p1', 'Beastman Lineman')));
        expect(teamDef(t0).specialRules).toEqual([]);                          // no god yet: no "Favoured of…" at all
        expect(teamWarnings(t0).some(w => w.startsWith('No god chosen yet'))).toBe(true);
        const t = foldTeam('t1', 'jorgen', ledger(chosen, hire('p1', 'Beastman Lineman'), { kind: 'favour', god: 'Nurgle' }));
        expect(t.favour).toBe('Nurgle');
        expect(teamDef(t).specialRules).toEqual(['Favoured of Nurgle']);
        expect(teamRoster(t).specialRules).toEqual(['Favoured of Nurgle']);
        expect(teamWarnings(t).some(w => w.startsWith('No god chosen yet'))).toBe(false);
        expect(describeEntry({ id: 3, teamId: 't1', body: { kind: 'favour', god: 'Nurgle' }, author: 'jorgen', source: 'manual', at: 1 }, t)).toBe('Now Favoured of Nurgle.');
        // a later entry changes it
        expect(foldTeam('t1', 'jorgen', ledger(chosen, { kind: 'favour', god: 'Nurgle' }, { kind: 'favour', god: 'Tzeentch' })).favour).toBe('Tzeentch');
    });

    it('only the five gods, and only for a team with the rule', () => {
        const t = foldTeam('t1', 'jorgen', ledger(chosen));
        expect(validEntry({ kind: 'favour', god: 'Slaanesh' }, t)).toBeNull();
        expect(validEntry({ kind: 'favour', god: 'Hashut' }, t)).toBe('Not one of the gods on offer.');
        expect(validEntry({ kind: 'favour', god: 'Khorne' }, foldTeam('t1', 'jorgen', ledger(create)))).toBe('This team has no Favoured of… rule.');
    });

    it('a single Big Guy between the Troll, the Ogre and the Minotaur (a warning, never a block)', () => {
        const one = foldTeam('t1', 'jorgen', ledger(chosen, hire('p1', 'Minotaur')));
        expect(teamWarnings(one).some(w => w.includes('Big Guys'))).toBe(false);
        const two = foldTeam('t1', 'jorgen', ledger(chosen, hire('p1', 'Minotaur'), hire('p2', 'Chaos Ogre')));
        expect(teamWarnings(two)).toContain('2 Big Guys: the roster allows a single one between them.');
        expect(two.players).toHaveLength(2);
    });
});

describe('Chaos Renegades: three Big Guys, and an Ogre at Loner (3+)', () => {
    const renegades: EntryBody = { kind: 'create', race: 'chaosrenegade', name: 'Turncoats', colour: [120, 20, 30], awayColour: [230, 230, 230] };
    const hire = (pid: string, position: string): EntryBody => ({ kind: 'hire', pid, position, name: pid, sprite: 0 });

    it('up to three of the four Big Guys (a warning past that, never a block)', () => {
        const three = foldTeam('t1', 'jorgen', ledger(renegades, hire('p1', 'Renegade Troll'), hire('p2', 'Renegade Ogre'), hire('p3', 'Renegade Minotaur')));
        expect(teamWarnings(three).some(w => w.includes('Big Guys'))).toBe(false);
        const four = foldTeam('t1', 'jorgen', ledger(renegades, hire('p1', 'Renegade Troll'), hire('p2', 'Renegade Ogre'), hire('p3', 'Renegade Minotaur'), hire('p4', 'Renegade Rat Ogre')));
        expect(teamWarnings(four).some(w => w.startsWith('4 Big Guys'))).toBe(true);
        expect(four.players).toHaveLength(4);
    });

    it('the Ogre plays with Loner (3+); the others keep the usual 4+', () => {
        const t = foldTeam('t1', 'jorgen', ledger(renegades, hire('p1', 'Renegade Ogre'), hire('p2', 'Renegade Troll')));
        expect(teamDef(t).players.map(p => p.loner)).toEqual([3, undefined]);
        expect(teamRoster(t).players.map(p => p.loner)).toEqual([3, undefined]);
    });

    it('a change taken back (and put back again)', () => {
        const e = ledger(create, { kind: 'hire', pid: 'p1', position: 'Orc Lineman', name: 'Grub', sprite: 0 }, { kind: 'treasury', delta: 50_000 }, { kind: 'revoke', id: 3 });
        expect(foldTeam('t1', 'j', e).treasury).toBe(0);
        expect(foldTeam('t1', 'j', [...e, ...ledger({ kind: 'revoke', id: 4 }).map(x => ({ ...x, id: 5 }))]).treasury).toBe(50_000);
        expect(foldTeam('t1', 'j', ledger(create, { kind: 'hire', pid: 'p1', position: 'Orc Lineman', name: 'Grub', sprite: 0 }, { kind: 'revoke', id: 2 })).players).toEqual([]);
        expect(validEntry({ kind: 'revoke', id: 0 }, foldTeam('t1', 'j', e))).not.toBeNull();
    });
});

describe('Underworld Denizens: one Big Guy, and no more Insignificant players than others', () => {
    const denizens: EntryBody = { kind: 'create', race: 'underworld', name: 'Sewer Kings', colour: [110, 50, 130], awayColour: [230, 230, 230] };
    const hire = (pid: string, position: string): EntryBody => ({ kind: 'hire', pid, position, name: pid, sprite: 0 });

    it('warnings, never a block', () => {
        const even = foldTeam('t1', 'jorgen', ledger(denizens, hire('p1', 'Snotling Lineman'), hire('p2', 'Goblin Lineman')));
        expect(teamWarnings(even).some(w => w.includes('Insignificant'))).toBe(false);
        const more = foldTeam('t1', 'jorgen', ledger(denizens, hire('p1', 'Snotling Lineman'), hire('p2', 'Snotling Lineman'), hire('p3', 'Goblin Lineman')));
        expect(teamWarnings(more)).toContain('2 Insignificant players: no more than the others (1).');
        expect(more.players).toHaveLength(3);
        const big = foldTeam('t1', 'jorgen', ledger(denizens, hire('p1', 'Troll'), hire('p2', 'Rat Ogre')));
        expect(teamWarnings(big)).toContain('2 Big Guys: the roster allows a single one between them.');
    });
});
