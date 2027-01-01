import { describe, expect, it } from 'vitest';
import { entryRefusal, foldTeam, RACES, teamRecord, teamWarnings, type EntryBody, type TeamEntry } from '../src/index.js';

type E = EntryBody | [EntryBody, string];
const ledger = (...es: E[]): TeamEntry[] => es.map((e, i) => ({ id: i + 1, teamId: 't', body: Array.isArray(e) ? e[0] : e, author: 'ann', source: Array.isArray(e) ? e[1] : 'manual', at: i }));
const create: EntryBody = { kind: 'create', race: 'orcs', name: 'Gits', colour: [1, 2, 3], awayColour: [9, 9, 9] };
const hire = (n: number, position: string): EntryBody => ({ kind: 'hire', pid: `p${n}`, position, name: `G${n}`, sprite: 0 });
const squad = (n: number, position = 'Orc Lineman') => Array.from({ length: n }, (_, i) => hire(i + 1, position));
const G = 'league:l1:g1';
const rec = (...es: E[]) => teamRecord('t', 'ann', ledger(create, ...es));

describe('how a team came to be', () => {
    it('a draft: unfinished, then new, then over the budget', () => {
        expect(rec(...squad(3)).kind).toBe('draft');
        const r = rec(...squad(8), { kind: 'staff', rerolls: 1, fans: 2 });
        expect(r).toMatchObject({ kind: 'new', format: 'bb7', spent: 520_000, budget: 600_000, played: false });
        expect(entryRefusal(r, 'bb7', 'new')).toBeNull();
        expect(entryRefusal(r, 'bb11', 'rules')).toMatch(/at least 11/);
        const rich = rec(...squad(8), { kind: 'staff', rerolls: 3 });
        expect(rich.kind).toBe('open');
        expect(entryRefusal(rich, 'bb7', 'rules')).toMatch(/700k: 100k over the 600k budget/);
        expect(entryRefusal(rich, 'bb7', 'open')).toBeNull();
    });
    it('what league games bring never puts a team over the budget', () => {
        const es: E[] = [...squad(8), { kind: 'staff', rerolls: 2 },
            [{ kind: 'staff', fans: 4 }, G], [{ kind: 'treasury', delta: 90_000 }, G], [{ kind: 'skill', pid: 'p1', skill: 'Block', add: true }, G], [{ kind: 'value', pid: 'p1', delta: 20_000 }, G], [{ kind: 'death', pid: 'p2' }, G],
            hire(9, 'Orc Lineman'), { kind: 'treasury', delta: -50_000 }];
        const r = rec(...es);
        expect(r).toMatchObject({ kind: 'evolved', spent: 600_000, byHand: [] });
        expect(entryRefusal(r, 'bb7', 'rules')).toMatch(/redraft it/);
        expect(entryRefusal(r, 'bb7', 'open')).toBeNull();
        expect(entryRefusal(r, 'bb7', 'new')).toMatch(/played league games/);
        expect(teamWarnings(foldTeam('t', 'ann', ledger(create, ...es))).join(' ')).not.toMatch(/budget|by hand/);
    });
    it('changes by hand: before the first game they make it an open team, after it they are listed', () => {
        const skill: EntryBody = { kind: 'skill', pid: 'p1', skill: 'Block', add: true };
        expect(rec(...squad(8), skill).kind).toBe('open');
        expect(rec(...squad(8), skill, { kind: 'revoke', id: 10 }).kind).toBe('new');       // taken back
        expect(rec(...squad(8), { kind: 'veteran', pid: 'p1' }).kind).toBe('new');
        expect(rec(...squad(8), { kind: 'treasury', delta: 200_000 }).kind).toBe('new');     // what the draft left
        expect(rec(...squad(8), { kind: 'treasury', delta: 210_000 }).kind).toBe('open');
        const r = rec(...squad(8), [{ kind: 'treasury', delta: 10_000 }, G], skill, hire(9, 'Orc Lineman'), { kind: 'staff', fans: 3 });
        expect(r.kind).toBe('evolved');
        expect(r.byHand).toEqual(['1 skill given by hand', '2 dedicated fans added by hand', '50k of hires not taken from the treasury']);
    });
    it('Sevens: no more than four players who aren’t Linemen; Classic has no such limit', () => {
        const four = [hire(1, 'Orc Blitzer'), hire(2, 'Orc Blitzer'), hire(3, 'Orc Thrower'), hire(4, 'Orc Thrower')], line = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => hire(a + i, 'Orc Lineman'));
        expect(rec(...four, ...line(5, 8)).kind).toBe('new');
        expect(rec(...four, hire(5, 'Big Un Blocker'), ...line(6, 7)).faults.bb7.join()).toMatch(/5 players who aren’t Linemen/);
        const c = rec(...four, hire(5, 'Big Un Blocker'), ...line(6, 12), { kind: 'staff', rerolls: 2, apothecary: true });
        expect(c).toMatchObject({ kind: 'new', format: 'bb11', budget: 1_000_000 });
        // the keyword: a Human team's Halflings and a Renegade team's odd ones are Linemen too
        expect(RACES.humans!.positions.find(p => p.pos === 'Halfling Hopeful')!.lineman).toBe(true);
    });
});
