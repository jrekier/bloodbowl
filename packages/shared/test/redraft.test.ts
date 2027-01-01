import { describe, expect, it } from 'vitest';
import { entryRefusal, foldTeam, laterPrice, redraftBudget, redraftCost, redraftEntries, redraftFaults, rollOffseason, teamRecord, teamValue, validEntry, validPlan, type EntryBody, type RedraftPlan, type TeamEntry } from '../src/index.js';

type E = EntryBody | [EntryBody, string];
const ledger = (...es: E[]): TeamEntry[] => es.map((e, i) => ({ id: i + 1, teamId: 't', body: Array.isArray(e) ? e[0] : e, author: 'ann', source: Array.isArray(e) ? e[1] : 'manual', at: i }));
const create: EntryBody = { kind: 'create', race: 'orcs', name: 'Gits', colour: [1, 2, 3], awayColour: [9, 9, 9] };
const squad = (n: number, position = 'Orc Lineman') => Array.from({ length: n }, (_, i): EntryBody => ({ kind: 'hire', pid: `p${i + 1}`, position, name: `G${i + 1}`, sprite: 0 }));
const G = 'league:l1:g1';
const season: E[] = [create, ...squad(8), { kind: 'staff', rerolls: 1 },
    [{ kind: 'treasury', delta: 90_000 }, G], [{ kind: 'staff', fans: 3 }, G], [{ kind: 'skill', pid: 'p1', skill: 'Block', add: true }, G], [{ kind: 'value', pid: 'p1', delta: 20_000 }, G], [{ kind: 'skill', pid: 'p2', skill: 'Tackle', add: true }, G], [{ kind: 'injury', pid: 'p3', result: 'sh' }, G]];
const team = (es: TeamEntry[]) => foldTeam('t', 'ann', es), rec = (es: TeamEntry[]) => teamRecord('t', 'ann', es);

describe('paying from the treasury after the draft', () => {
    it('a hire takes its price; taking it back returns the gold; no more than there is', () => {
        const es = ledger(...season), t = team(es), b: EntryBody = { kind: 'hire', pid: 'p9', position: 'Orc Lineman', name: 'New', sprite: 0 };
        expect(laterPrice(t, b, 'bb7')).toBe(50_000);
        expect(laterPrice(t, { kind: 'staff', rerolls: 2 }, 'bb7')).toBe(100_000);
        expect(laterPrice(t, { kind: 'staff', rerolls: 2 }, 'bb11')).toBe(120_000);          // Classic: twice the draft's 60k
        expect(laterPrice(t, { kind: 'staff', rerolls: 0, fans: 5 }, 'bb7')).toBe(0);
        const paid = ledger(...season, { ...b, paid: 50_000 });
        expect(team(paid).treasury).toBe(40_000);
        expect(rec(paid).byHand).toEqual([]);
        expect(team(ledger(...season, { ...b, paid: 50_000 }, { kind: 'revoke', id: season.length + 1 })).treasury).toBe(90_000);
        expect(validEntry({ ...b, paid: 100_000 }, t)).toMatch(/Not enough gold/);
        expect(validEntry({ ...b, paid: -5 }, t)).toMatch(/Bad price/);
    });
    it('Classic team value uses Classic prices', () => {
        const t = team(ledger(create, ...squad(11), { kind: 'staff', rerolls: 2, apothecary: true, cheerleaders: 1 }));
        expect(teamValue(t, 'bb11')).toBe(550_000 + 120_000 + 50_000 + 10_000);
        expect(teamValue(t)).toBe(550_000 + 200_000 + 80_000 + 20_000);
    });
});

describe('a redraft between seasons', () => {
    it('the budget: Sevens counts wins, up to 750k; Classic games too, up to 1,300k', () => {
        expect(redraftBudget(40_000, { games: 5, wins: 3, draws: 1 }, 'bb7')).toBe(670_000);
        expect(redraftBudget(400_000, { games: 5, wins: 3, draws: 1 }, 'bb7')).toBe(750_000);
        expect(redraftBudget(50_000, { games: 5, wins: 3, draws: 1 }, 'bb11')).toBe(1_220_000);
        expect(redraftBudget(900_000, { games: 5, wins: 3, draws: 1 }, 'bb11')).toBe(1_300_000);
    });
    const plan = (x: Partial<RedraftPlan> = {}): RedraftPlan => ({ keep: ['p1', 'p3', 'p4', 'p5', 'p6'], hires: [{ position: 'Orc Blitzer', name: 'Star', sprite: 0 }, { position: 'Orc Lineman', name: 'Nob', sprite: 0 }], rerolls: 1, apothecary: false, assistantCoaches: 0, cheerleaders: 0, fans: 2, ...x });
    it('the dice, the fees, the new roster, and what leagues make of it', () => {
        const es = ledger(...season), t0 = team(es);
        expect(rec(es)).toMatchObject({ due: true, kind: 'evolved' });
        expect(entryRefusal(rec(es), 'bb7', 'rules')).toMatch(/redraft it/);
        expect(entryRefusal(rec(es), 'bb7', 'rules', true)).toBeNull();                      // back to the league it left
        const dice = [6, 1];                                                                  // p1 stays, p2 is called up
        const off = rollOffseason(t0, { games: 3, wins: 2, draws: 0 }, 'bb7', () => dice.shift()!);
        expect(off).toMatchObject({ called: ['p2'], budget: 710_000 });
        const mid = ledger(...season, [off, 'redraft']), t = team(mid);
        expect(t.players.map(p => p.pid)).not.toContain('p2');
        expect(t.players.find(p => p.pid === 'p3')).toMatchObject({ seasons: 1 });
        expect(t.players.some(p => p.missNext)).toBe(false);
        expect(entryRefusal(rec(mid), 'bb7', 'open')).toMatch(/isn’t finished/);
        // p1 50+20+20, four linemen at 50+20, a blitzer 85, a lineman 50, a re-roll 100, a fan 20
        expect(redraftCost(t, plan(), 'bb7')).toBe(90_000 + 280_000 + 85_000 + 50_000 + 100_000 + 20_000);
        expect(redraftFaults(t, mid, plan())).toEqual([]);
        expect(redraftFaults(t, mid, plan({ rerolls: 2 })).join()).toMatch(/15k over/);
        expect(redraftFaults(t, mid, plan({ keep: ['p1'] })).join()).toMatch(/at least 7/);
        expect(validPlan(t, plan({ keep: ['p2'] }))).toBeNull();                              // he is gone
        expect(validPlan(t, plan({ fans: 0 }))).toBeNull();
        const done = ledger(...season, [off, 'redraft'], ...redraftEntries(t, plan(), 8).map((b): E => [b, 'redraft'])), n = team(done);
        expect(n.players.map(p => p.pid)).toEqual(['p1', 'p3', 'p4', 'p5', 'p6', 'p9', 'p10']);
        expect(n).toMatchObject({ treasury: 85_000, fans: 2 });
        expect(n.redraft).toBeUndefined();
        expect(n.players[0]!.skills).toContain('Block');
        const r = rec(done);
        expect(r).toMatchObject({ kind: 'evolved', due: false, redrafts: 1, redrafting: false, spent: 625_000, budget: 710_000, byHand: [] });
        expect(entryRefusal(r, 'bb7', 'rules')).toBeNull();
        expect(entryRefusal(r, 'bb7', 'new')).toMatch(/new teams only/);
        expect(entryRefusal(r, 'bb11', 'rules')).toMatch(/Redrafted for Sevens/);
        const gift = [...done, { ...done[0]!, id: 99, body: { kind: 'treasury', delta: 50_000 } as EntryBody }];
        expect(rec(gift).kind).toBe('open');
        expect(rec([...gift, { ...done[0]!, id: 100, body: { kind: 'treasury', delta: 10_000 } as EntryBody, source: G }])).toMatchObject({ due: true });
    });
    it('Classic: niggling injuries may heal, better with an apothecary, and nobody is called up', () => {
        const t = team(ledger(...season, { kind: 'staff', apothecary: true }, [{ kind: 'injury', pid: 'p3', result: 'si' }, G], [{ kind: 'injury', pid: 'p4', result: 'si' }, G]));
        const dice = [3, 2];
        expect(rollOffseason(t, { games: 1, wins: 0, draws: 1 }, 'bb11', () => dice.shift()!)).toMatchObject({ healed: ['p3'], called: [] });
    });
});
