import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

    it('a Classic match keeps its ruleset through the store; challenges remember their format', () => {
        const store = new Store(':memory:');
        const setup = { seed: 'classic-store', home: toTeamDef(rosterByKey('humans-11')!), away: toTeamDef(rosterByKey('orcs-11')!), ruleset: 'bb11' as const };
        store.createMatch({ id: 'm2', setup, homeKey: 'humans-11', awayKey: 'orcs-11', tokens: { home: 'h', away: 'a' }, created: 0, rosters: null, users: { home: null, away: null } });
        const rebuilt = newMatch(store.getMatch('m2')!.setup).state;
        expect(rebuilt.ruleset).toBe('bb11');
        expect(Object.values(rebuilt.players).filter(p => p.team === 'home')).toHaveLength(12);
        store.addChallenge('c1', 'ann', 't1');
        store.addChallenge('c2', 'bob', 't2', 'bb11');
        expect(store.challenges().map(c => c.ruleset)).toEqual(['bb7', 'bb11']);
    });
});


describe('accounts and copies', () => {
    it('a password link works once, and signs the coach out everywhere', () => {
        const s = new Store(':memory:');
        s.createUser('Ann', 'old'); s.createUser('Bob', 'x');
        expect(s.firstUser()).toBe('Ann');
        s.createSession('t1', 'Bob');
        s.addReset('h1', 'Bob', Date.now() + 1000);
        s.addReset('h2', 'bob', Date.now() + 1000);        // a second link replaces the first
        expect(s.resetUser('h1')).toBeNull();
        expect(s.resetUser('h2')?.toLowerCase()).toBe('bob');
        s.setPassword('Bob', 'new');
        expect(s.getUser('Bob')!.hash).toBe('new');
        expect(s.resetUser('h2')).toBeNull();
        expect(s.sessionUser('t1')).toBeNull();
        s.addReset('h3', 'Bob', Date.now() - 1);
        expect(s.resetUser('h3')).toBeNull();
    });
    it('a copy holds the teams but no way in', () => {
        const dir = mkdtempSync(join(tmpdir(), 'bb-copy-'));
        const s = new Store(join(dir, 'a.db'));
        s.createUser('Ann', 'h'); s.createSession('t', 'Ann'); s.createTeam('x', 'Ann');
        s.copyTo(join(dir, 'b.db'));
        const c = new Store(join(dir, 'b.db'));
        expect(c.teamIds('Ann')).toEqual(['x']);
        expect(c.sessionUser('t')).toBeNull();
        expect(s.sessionUser('t')).toBe('Ann');
        s.close(); c.close(); rmSync(dir, { recursive: true, force: true });
    });
});
