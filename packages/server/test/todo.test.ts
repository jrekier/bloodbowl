import { describe, expect, it } from 'vitest';
import { foldTeam, type EntryBody, type Team } from '@bb/shared';
import { Leagues } from '../src/leagues';
import { Store } from '../src/store';

function setup() {
    const store = new Store(':memory:');
    const team = (id: string): Team | null => { const o = store.teamOwner(id); return o ? foldTeam(id, o, store.entries(id)) : null; };
    for (const [id, owner] of [['ta', 'ann'], ['tb', 'bob'], ['tc', 'ann']] as const) {
        store.createTeam(id, owner);
        store.appendEntry(id, { kind: 'create', race: 'humans', name: id.toUpperCase(), colour: [1, 2, 3], awayColour: [9, 9, 9] }, owner);
        for (let i = 0; i < 7; i++) store.appendEntry(id, { kind: 'hire', pid: `p${i + 1}`, position: 'Lineman', name: `${owner}${i + 1}`, sprite: 0 } as EntryBody, owner);
    }
    const L = new Leagues({ store, team, createMatch: () => 'm', matchOf: () => null });
    return { store, team, L };
}

describe('what waits on a coach, and a team’s page', () => {
    it('gathers challenges, table games, results to confirm and new teams, across leagues and friendlies', () => {
        const { L, team } = setup();
        const lid = L.create('ann', { name: 'Old World Cup', ruleset: 'bb7' });
        L.update('ann', lid, { settings: { approveTeams: true } });
        L.join('bob', lid, '');
        L.register('bob', lid, 'tb');
        // the commissioner sees the team asking to join
        expect(L.todo('ann', ['ta', 'tc']).map(t => t.kind)).toEqual(['approve']);
        L.setTeam('ann', lid, 'tb', 'approve');
        L.register('ann', lid, 'ta');
        expect(L.todo('ann', ['ta', 'tc'])).toEqual([]);

        // a challenge waits on bob, not on ann
        L.challenge('ann', lid, { from: 'ta', to: 'tb', mode: 'table' });
        const answer = L.todo('bob', ['tb']);
        expect(answer.map(t => [t.kind, t.where, t.href])).toEqual([['answer', 'Old World Cup', `/leagues/${lid}`]]);
        expect(L.todo('ann', ['ta', 'tc'])).toEqual([]);

        // accepted: the game at the table waits on both coaches
        const c = L.view('bob', lid).challenges[0]!;
        const { gameId } = L.answer('bob', c.id, 'accept');
        expect(L.todo('ann', ['ta', 'tc']).map(t => [t.kind, t.href])).toEqual([['table', `/games/${gameId}`]]);
        expect(L.todo('bob', ['tb']).map(t => t.kind)).toEqual(['table']);

        // a friendly between two of ann's teams is on her list too
        const fid = L.friendly('ann', team('ta')!, team('tc')!, 'bb7');
        expect(L.todo('ann', ['ta', 'tc']).find(t => t.href === `/games/${fid}`)?.where).toBe('Friendly');

        // the team's page: its league, whom it may challenge there, its games of every kind
        const p = L.teamPlay('ta');
        expect(p.leagues.map(l => [l.name, l.opponents.map(o => o.teamId)])).toEqual([['Old World Cup', ['tb']]]);
        expect(p.games.map(g => g.where).sort()).toEqual(['Friendly', 'Old World Cup']);
        expect(p.games.find(g => g.where === 'Friendly')!.opponent.name).toBe('TC');
    });
});
