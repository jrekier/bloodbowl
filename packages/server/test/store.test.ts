import { describe, expect, it } from 'vitest';
import { apply, awaiting, legalActions, newMatch, type MatchState } from '@bb/rules';
import { rosterByKey, toTeamDef } from '@bb/shared';
import { Store } from '../src/store';

describe('store', () => {
    it('a match rebuilt from stored actions equals the live one', () => {
        const store = new Store(':memory:');
        const setup = { seed: 'store-test', home: toTeamDef(rosterByKey('humans')!), away: toTeamDef(rosterByKey('orcs')!) };
        store.createMatch({ id: 'm1', setup, homeKey: 'humans', awayKey: 'orcs', tokens: { home: 'h', away: 'a' }, created: 0, rosters: null, users: { home: null, away: null } });
        let s: MatchState = newMatch(setup).state;
        for (let i = 0; i < 60; i++) {
            const w = awaiting(s);
            if (!w) break;
            const acts = legalActions(s, w.coach);
            const a = acts.find(x => x.t === 'endTurn') ?? acts[0]!;
            store.appendAction('m1', s.seq, w.coach, a);
            s = apply(s, w.coach, a).state;
        }
        let r: MatchState = newMatch(store.getMatch('m1')!.setup).state;
        for (const { coach, action } of store.actions('m1')) r = apply(r, coach, action).state;
        expect(r).toEqual(s);
        expect(s.half).toBeGreaterThanOrEqual(1);
    });
});
