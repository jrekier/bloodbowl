import { describe, expect, it } from 'vitest';
import { foldTeam, type EntryBody, type Team } from '@bb/shared';
import type { GameEvent as MatchEvent } from '@bb/rules';
import { Leagues } from '../src/leagues';
import { Store } from '../src/store';

function setup() {
    const store = new Store(':memory:');
    const team = (id: string): Team | null => { const o = store.teamOwner(id); return o ? foldTeam(id, o, store.entries(id)) : null; };
    const mk = (id: string, owner: string) => {
        store.createTeam(id, owner);
        store.appendEntry(id, { kind: 'create', race: 'humans', name: `${owner}'s team`, colour: [200, 0, 0], awayColour: [255, 255, 255] }, owner);
        for (let i = 0; i < 7; i++) store.appendEntry(id, { kind: 'hire', pid: `p${i + 1}`, position: 'Lineman', name: `${owner} ${i + 1}`, sprite: 0 } as EntryBody, owner);
    };
    for (const [t, o] of [['ta', 'ann'], ['tb', 'bob'], ['tc', 'cid'], ['td', 'dee']] as const) mk(t, o);
    const matches = new Map<string, { events: MatchEvent[]; over: boolean; mustWin?: boolean }>();
    const L = new Leagues({
        store, team,
        createMatch: (_h, _a, _r, opts) => { const id = `m${matches.size + 1}`; matches.set(id, { events: [], over: false, mustWin: opts?.mustWin }); return id; },
        matchOf: id => { const m = matches.get(id); return m ? { events: m.events, over: m.over, names: { h1: 'home 1', a1: 'away 1' } } : null; },
    });
    const lid = L.create('ann', { name: 'Sevens Cup', ruleset: 'bb7' });
    for (const [t, o] of [['ta', 'ann'], ['tb', 'bob'], ['tc', 'cid'], ['td', 'dee']] as const) { L.join(o, lid, ''); L.register(o, lid, t); }
    /** A regular game, won by `winner`'s team (the loser concedes). */
    const regular = (from: [string, string], to: [string, string], loser: 'home' | 'away') => {
        L.challenge(from[1], lid, { from: from[0], to: to[0], mode: 'table' });
        const c = L.view(from[1], lid).challenges.find(x => x.status === 'open')!;
        const gid = L.answer(to[1], c.id, 'accept').gameId!;
        L.addEvent(from[1], gid, { k: 'concede', side: loser });
        L.transition(from[1], gid, 'submit');
        return gid;
    };
    return { store, team, L, lid, matches, regular };
}
const treasury = (t: Team | null) => t?.treasury ?? 0;

describe('play-offs and the end of a league', () => {
    it('seeds the table into a bracket, plays it out (extra time and penalties on the table), and crowns a champion', () => {
        const { L, lid, team, matches, regular } = setup();
        regular(['ta', 'ann'], ['tb', 'bob'], 'away');
        regular(['ta', 'ann'], ['tc', 'cid'], 'away');
        regular(['tb', 'bob'], ['td', 'dee'], 'away');
        regular(['tc', 'cid'], ['td', 'dee'], 'away');
        // an open game holds the season up
        L.challenge('dee', lid, { from: 'td', to: 'ta', mode: 'table' });
        const late = L.answer('ann', L.view('ann', lid).challenges.find(c => c.status === 'open')!.id, 'accept').gameId!;
        expect(() => L.startPlayoffs('ann', lid, { qualifiers: 4 })).toThrow(/not settled/);
        L.callOff('ann', late, 'No time left');
        expect(() => L.startPlayoffs('bob', lid, { qualifiers: 4 })).toThrow(/commissioner/);
        expect(() => L.startPlayoffs('ann', lid, { qualifiers: 3 })).toThrow(/2, 4, 8 or 16/);
        L.challenge('dee', lid, { from: 'td', to: 'tc', mode: 'table' });     // left open: cancelled by the play-offs

        L.startPlayoffs('ann', lid, { qualifiers: 4 });
        let v = L.view('ann', lid);
        expect(v.league.phase).toBe('playoffs');
        expect(v.challenges.some(c => c.status === 'open')).toBe(false);
        expect(() => L.challenge('dee', lid, { from: 'td', to: 'ta', mode: 'table' })).toThrow(/play-offs/);
        const seeds = v.playoffs!.seeds;
        expect(seeds[0]).toBe('ta');
        const [sf1, sf2] = v.playoffs!.fixtures.filter(f => f.round === 1);
        expect([sf1!.home, sf1!.away]).toEqual([seeds[0], seeds[3]]);
        expect([sf2!.home, sf2!.away]).toEqual([seeds[1], seeds[2]]);
        const owner = (t: string) => team(t)!.owner;

        // semi-final 1 on the table: level at full time, extra time, still level, penalties
        expect(() => L.playFixture('zed', lid, sf1!.id, 'table')).toThrow(/coaches/);
        const g1 = L.playFixture(owner(sf1!.home!), lid, sf1!.id, 'table').gameId;
        expect(() => L.playFixture(owner(sf1!.home!), lid, sf1!.id, 'table')).toThrow(/started/);
        expect(L.game('ann', g1).playoff).toBe('Semi-final');
        const add = (b: unknown) => L.addEvent(owner(sf1!.home!), g1, b);
        add({ k: 'fullTime' });
        expect(L.game('ann', g1).state!.step).toBe('extraTime');
        expect(() => L.transition(owner(sf1!.home!), g1, 'submit')).toThrow(/needs a winner/);
        add({ k: 'toss', kicking: 'away' });
        expect(L.game('ann', g1).state!.step).toBe('kickoff');
        add({ k: 'fullTime' });
        expect(L.game('ann', g1).state!.step).toBe('penalties');
        add({ k: 'penalties', roll: true });
        const g1v = L.game('ann', g1);
        expect(g1v.state!.step).toBe('postgame');
        const pw = g1v.report.winner!;
        expect(pw).toBe(g1v.report.penalties!.winner);
        L.transition(owner(sf1!.home!), g1, 'submit');
        const through1 = sf1![pw]!;

        // semi-final 2 in the app: the match must have a winner
        const g2 = L.playFixture(owner(sf2!.away!), lid, sf2!.id, 'app').gameId;
        const m = [...matches.values()].at(-1)!;
        expect(m.mustWin).toBe(true);
        m.events = [{ e: 'touchdown', coach: 'away', player: 'a1' } as MatchEvent]; m.over = true;
        L.transition(owner(sf2!.away!), g2, 'submit');

        v = L.view('ann', lid);
        const fin = v.playoffs!.fixtures.find(f => f.round === 2 && !f.third)!;
        const third = v.playoffs!.fixtures.find(f => f.third)!;
        expect(new Set([fin.home, fin.away])).toEqual(new Set([through1, sf2!.away]));
        expect(new Set([third.home, third.away])).toEqual(new Set([sf1![pw === 'home' ? 'away' : 'home'], sf2!.home]));
        // the better seed is at home
        expect(seeds.indexOf(fin.home!)).toBeLessThan(seeds.indexOf(fin.away!));
        // play-off games don't count in the table
        expect(v.standings.reduce((n, s) => n + s.played, 0)).toBe(8);

        // a semi-final reopened before the final starts takes its winner back out
        L.transition(owner(sf1!.home!), g1, 'reopen');
        const reopened = L.view('ann', lid).playoffs!.fixtures.find(f => f.id === fin.id)!;
        expect([reopened.home, reopened.away]).toEqual([sf2!.away, null]);
        expect(L.view('ann', lid).playoffs!.fixtures.find(f => f.third)!.away).toBeNull();
        L.transition(owner(sf1!.home!), g1, 'submit');

        // the final and the third-place game
        v = L.view('ann', lid);
        const f2 = v.playoffs!.fixtures.find(f => f.id === fin.id)!, t2 = v.playoffs!.fixtures.find(f => f.third)!;
        const gf = L.playFixture(owner(f2.home!), lid, f2.id, 'table').gameId;
        // the semi-final can't be taken back once the final is under way
        expect(() => L.transition(owner(sf1!.home!), g1, 'reopen')).toThrow(/next round/);
        L.addEvent(owner(f2.home!), gf, { k: 'concede', side: 'away' });
        L.transition(owner(f2.home!), gf, 'submit');
        const gt = L.playFixture(owner(t2.home!), lid, t2.id, 'table').gameId;
        L.addEvent(owner(t2.home!), gt, { k: 'concede', side: 'home' });
        L.transition(owner(t2.home!), gt, 'submit');

        const before = Object.fromEntries(['ta', 'tb', 'tc', 'td'].map(t => [t, treasury(team(t))]));
        L.finish('ann', lid);
        v = L.view('bob', lid);
        expect(v.league.phase).toBe('finished');
        expect(v.finish!.places).toEqual([f2.home, f2.away, t2.away]);
        expect(v.league.champion!.teamId).toBe(f2.home);
        expect(treasury(team(f2.home!)) - before[f2.home!]!).toBe(100_000);
        expect(treasury(team(f2.away!)) - before[f2.away!]!).toBe(60_000);
        expect(treasury(team(t2.away!)) - before[t2.away!]!).toBe(30_000);
        expect(L.list('bob').find(l => l.id === lid)!.champion!.teamId).toBe(f2.home);
        expect(() => L.transition(owner(f2.home!), gf, 'reopen')).toThrow(/finished/);
        expect(() => L.register('ann', lid, 'ta')).toThrow(/finished/);

        // a mistake: the league reopens, the prizes go back
        L.unfinish('ann', lid);
        expect(L.view('ann', lid).league.phase).toBe('playoffs');
        expect(treasury(team(f2.home!))).toBe(before[f2.home!]);
    });

    it('play-offs can be cancelled before a game is played; a league with none finishes on its table', () => {
        const { L, lid, team, regular } = setup();
        regular(['ta', 'ann'], ['tb', 'bob'], 'away');
        regular(['tc', 'cid'], ['td', 'dee'], 'home');
        L.startPlayoffs('ann', lid, { qualifiers: 2, draw: 'random' });
        const v = L.view('ann', lid);
        expect(v.playoffs!.fixtures).toHaveLength(1);         // a final only, no third place
        expect(v.playoffs!.draw).toBe('random');
        L.cancelPlayoffs('ann', lid);
        expect(L.view('ann', lid).league.phase).toBe('regular');
        const before = treasury(team('ta'));
        L.finish('ann', lid);
        const fin = L.view('ann', lid).finish!;
        expect(fin.places[0]).toBe('ta');
        expect(treasury(team('ta')) - before).toBe(100_000);
    });

    it('a team is redrafted between seasons, and only then joins the next league', () => {
        const { L, lid, team, regular, store } = setup();
        regular(['ta', 'ann'], ['tb', 'bob'], 'away');
        expect(L.teamPlay('ta').redraft).toBeUndefined();                       // the league goes on
        expect(() => L.offseason('ann', 'ta')).toThrow(/between seasons/);
        L.finish('ann', lid);
        const next = L.create('ann', { name: 'Second Season', ruleset: 'bb7' });
        expect(() => L.register('ann', next, 'ta')).toThrow(/redraft it/);
        const offer = L.teamPlay('ta').redraft!;
        expect(offer.season).toEqual({ games: 1, wins: 1, draws: 0 });
        expect(offer.budget).toBe(Math.min(750_000, 610_000 + treasury(team('ta'))));
        expect(() => L.offseason('bob', 'ta')).toThrow(/No such team/);
        L.offseason('ann', 'ta');
        expect(() => L.offseason('ann', 'ta')).toThrow(/already/);
        expect(() => L.register('ann', next, 'ta')).toThrow(/isn’t finished/);
        expect(() => L.unfinish('ann', lid)).toThrow(/redrafted/);
        const keep = team('ta')!.players.map(p => p.pid), plan = { keep, hires: [{ position: 'Blitzer', name: 'Star', sprite: 0 }], rerolls: 0, apothecary: false, assistantCoaches: 0, cheerleaders: 0, fans: 1 };
        expect(() => L.redraft('ann', 'ta', { ...plan, rerolls: 4 })).toThrow(/over the budget/);
        L.redraft('ann', 'ta', plan);
        expect(team('ta')!.players).toHaveLength(8);
        expect(treasury(team('ta'))).toBe(offer.budget - 7 * 70_000 - 85_000);
        expect(L.teamPlay('ta').redraftUndo).toBe(true);
        L.undoRedraft('ann', 'ta');
        expect(team('ta')).toMatchObject({ redraft: { format: 'bb7', budget: offer.budget } });
        L.redraft('ann', 'ta', plan);
        expect(new Set(store.entries('ta').filter(e => e.body.kind === 'hire').map(e => (e.body as { pid: string }).pid)).size).toBe(9);      // numbers are never reused
        L.register('ann', next, 'ta');
        expect(() => L.undoRedraft('ann', 'ta')).toThrow(/No redraft/);          // it is in a league now
        expect(L.view('ann', next).teams[0]!.kind).toBe('evolved');
    });
});
