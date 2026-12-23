import { describe, expect, it } from 'vitest';
import { foldTeam, type EntryBody, type Team } from '@bb/shared';
import { Leagues } from '../src/leagues';
import { Store } from '../src/store';

describe('friendlies on the table', () => {
    it('play with the companion, agree the result, and leave both teams as they were', () => {
        const store = new Store(':memory:');
        const team = (id: string): Team | null => { const o = store.teamOwner(id); return o ? foldTeam(id, o, store.entries(id)) : null; };
        for (const [t, o] of [['ta', 'ann'], ['tb', 'bob']] as const) {
            store.createTeam(t, o);
            store.appendEntry(t, { kind: 'create', race: 'humans', name: t, colour: [1, 2, 3], awayColour: [9, 9, 9] }, o);
            for (let i = 0; i < 7; i++) store.appendEntry(t, { kind: 'hire', pid: `p${i + 1}`, position: 'Lineman', name: `${o}${i + 1}`, sprite: 0 } as EntryBody, o);
        }
        const L = new Leagues({ store, team, createMatch: () => 'm', matchOf: () => null });
        const before = { a: store.entries('ta').length, b: store.entries('tb').length };
        expect(() => L.friendly('cid', team('ta')!, team('tb')!, 'bb7')).toThrow(/thy teams/);
        const gid = L.friendly('ann', team('ta')!, team('tb')!, 'bb7');
        // either coach writes the log, friendly rules
        L.addEvent('ann', gid, { k: 'fans', side: 'home', d3: 2, dedicated: 1 });
        L.addEvent('bob', gid, { k: 'fans', side: 'away', d3: 1, dedicated: 1 });
        L.addEvent('bob', gid, { k: 'td', side: 'home', player: 'p2', name: 'ann2' });
        L.addEvent('ann', gid, { k: 'cas', side: 'home', player: 'p3', name: 'ann3', victim: 'p1', victimName: 'bob1', result: 'sh', how: 'block' });
        L.addEvent('ann', gid, { k: 'fullTime' });
        let g = L.game('bob', gid);
        expect(g.friendly).toBe(true);
        expect(g.leagueName).toBe('Friendly');
        expect(g.report.score).toEqual({ home: 1, away: 0 });
        expect(g.report.winnings).toBeNull();
        L.transition('bob', gid, 'submit');
        g = L.game('ann', gid);
        expect(g.status).toBe('confirmed');
        // nothing written to either team
        expect(store.entries('ta').length).toBe(before.a);
        expect(store.entries('tb').length).toBe(before.b);
        expect(team('ta')!.players.find(p => p.pid === 'p3')!.spp ?? 0).toBe(0);
        // the coach sees it among his friendlies
        expect(L.friendlies('ann', ['ta']).map(f => f.id)).toEqual([gid]);
        // and either coach may reopen or call it off among friends
        L.transition('ann', gid, 'reopen');
        L.callOff('bob', gid, 'Rain');
        expect(L.friendlies('ann', ['ta'])).toEqual([]);
    });
});
