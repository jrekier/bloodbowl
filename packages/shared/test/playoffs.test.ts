import { describe, expect, it } from 'vitest';
import { bracketOrder, buildReport, fixtureName, leagueSettings, makeBracket, podium, recordWinner, tableState, undoBlocked, undoWinner, validTableEvent, type LoggedEvent, type Playoffs, type TableEvent } from '../src/index.js';

describe('the bracket', () => {
    it('keeps the top seeds apart', () => {
        expect(bracketOrder(2)).toEqual([1, 2]);
        expect(bracketOrder(4)).toEqual([1, 4, 2, 3]);
        expect(bracketOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
        expect(bracketOrder(16).slice(0, 4)).toEqual([1, 16, 8, 9]);
    });
    it('sends winners on, semi-final losers to third place, and takes a result back', () => {
        let n = 0;
        const seeds = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
        let p: Playoffs = { seeds, rounds: 3, fixtures: makeBracket(seeds, () => `f${n++}`), draw: 'seeded', started: 0 };
        expect(p.fixtures).toHaveLength(8);       // 4 + 2 + final + third
        const r1 = p.fixtures.filter(f => f.round === 1);
        expect(r1.map(f => [f.home, f.away])).toEqual([['a', 'h'], ['d', 'e'], ['b', 'g'], ['c', 'f']]);
        expect(fixtureName(r1[0]!, 3)).toBe('Quarter-final');
        for (const [i, w] of ['h', 'd', 'b', 'f'].entries()) p = recordWinner(p, r1[i]!.id, w);
        const sf = p.fixtures.filter(f => f.round === 2);
        expect(sf.map(f => [f.home, f.away])).toEqual([['d', 'h'], ['b', 'f']]);     // the better seed at home
        p = recordWinner(p, sf[0]!.id, 'h');
        p = recordWinner(p, sf[1]!.id, 'b');
        const fin = p.fixtures.find(f => f.round === 3 && !f.third)!, third = p.fixtures.find(f => f.third)!;
        expect([fin.home, fin.away]).toEqual(['b', 'h']);
        expect([third.home, third.away]).toEqual(['d', 'f']);
        expect(undoBlocked(p, sf[0]!.id)).toBeNull();
        const back = undoWinner(p, sf[0]!.id);
        expect([back.fixtures.find(f => f.id === fin.id)!.home, back.fixtures.find(f => f.id === fin.id)!.away]).toEqual(['b', null]);
        expect(back.fixtures.find(f => f.third)!.home).toBe('f');
        p.fixtures.find(f => f.id === fin.id)!.gameId = 'g';
        expect(undoBlocked(p, sf[0]!.id)).toMatch(/next round/);
        p = recordWinner(p, fin.id, 'h');
        p = recordWinner(p, third.id, 'f');
        expect(podium(p)).toEqual(['h', 'b', 'f']);
    });
});

describe('extra time on the table', () => {
    const log = (bodies: TableEvent[]): LoggedEvent[] => bodies.map((body, i) => ({ id: i + 1, author: 'x', at: 0, body }));
    const start: TableEvent[] = [{ k: 'fans', side: 'home', d3: 1, dedicated: 1 }, { k: 'fans', side: 'away', d3: 1, dedicated: 1 }, { k: 'weather', dice: [3, 4] }, { k: 'toss', kicking: 'home' }, { k: 'kickoff', dice: [3, 4] }];
    const turns = (n: number): TableEvent[] => Array(n).fill({ k: 'endTurn' });
    it('a drawn play-off game goes to extra time, re-rolls as they were, then penalties', () => {
        const teams = { home: { rerolls: 2, apothecary: false, players: [] }, away: { rerolls: 1, apothecary: false, players: [] } };
        // 6 turns each a half: 12 ends of turn, the half-time kick-off, 12 more
        const regular: TableEvent[] = [...start, { k: 'use', side: 'home', what: 'reroll' }, ...turns(12), { k: 'kickoff', dice: [3, 4] }, { k: 'use', side: 'home', what: 'reroll' }, ...turns(12)];
        let s = tableState(log(regular), 'bb7', teams, { mustWin: true });
        expect(s.step).toBe('extraTime');
        expect(s.counters.home.rerolls).toBe(1);              // not replenished
        const ordinary = tableState(log(regular), 'bb7', teams);
        expect(ordinary.step).toBe('postgame');
        s = tableState(log([...regular, { k: 'toss', kicking: 'away' }, { k: 'kickoff', dice: [3, 4] }]), 'bb7', teams, { mustWin: true });
        expect(s.step).toBe('play');
        expect(s.acting).toBe('home');
        const et = [...regular, { k: 'toss', kicking: 'away' }, { k: 'kickoff', dice: [3, 4] }, ...turns(12)] as TableEvent[];
        s = tableState(log(et), 'bb7', teams, { mustWin: true });
        expect(s.step).toBe('penalties');
        const pens: TableEvent = { k: 'penalties', rolls: [[6, 1], [2, 5], [3, 4], [6, 5], [1, 2]], winner: 'away' };
        expect(validTableEvent(pens)).toBeNull();
        expect(validTableEvent({ ...pens, winner: 'home' })).toMatch(/most/);
        expect(validTableEvent({ ...pens, rolls: [[1, 1], [2, 5], [3, 4], [6, 5], [1, 2]] })).toMatch(/ties/);
        s = tableState(log([...et, pens]), 'bb7', teams, { mustWin: true });
        expect(s.step).toBe('postgame');
        expect(buildReport(log([...et, pens]), leagueSettings({}, 'bb7')).winner).toBe('away');
    });
    it('a goal in extra time settles it', () => {
        const s = tableState(log([...start, { k: 'fullTime' }, { k: 'toss', kicking: 'home' }, { k: 'kickoff', dice: [3, 4] }, { k: 'td', side: 'away' }, { k: 'fullTime' }]), 'bb7', undefined, { mustWin: true });
        expect(s.step).toBe('postgame');
    });
});

describe('the turn markers set by hand', () => {
    const log = (bodies: TableEvent[]): LoggedEvent[] => bodies.map((body, i) => ({ id: i + 1, author: 'x', at: 0, body }));
    const start: TableEvent[] = [{ k: 'toss', kicking: 'away' }, { k: 'kickoff', dice: [3, 4] }];
    it('puts a team on a turn, and moving into the other half ends the drive', () => {
        let s = tableState(log([...start, { k: 'clock', half: 1, turns: { home: 4, away: 4 }, acting: 'away' }]), 'bb7');
        expect([s.half, s.turns.home, s.turns.away, s.acting, s.step]).toEqual([1, 4, 4, 'away', 'play']);
        expect(s.kickoff).not.toBeNull();
        s = tableState(log([...start, { k: 'clock', half: 2, turns: { home: 0, away: 1 }, acting: 'away' }]), 'bb7');
        expect([s.half, s.turns.away, s.kickoff]).toEqual([2, 1, null]);
        // and on from there as usual: the other team's turn next
        s = tableState(log([...start, { k: 'clock', half: 2, turns: { home: 0, away: 1 }, acting: 'away' }, { k: 'endTurn' }]), 'bb7');
        expect([s.acting, s.turns.home]).toEqual(['home', 1]);
    });
});
