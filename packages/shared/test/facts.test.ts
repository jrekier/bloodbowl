import { describe, expect, it } from 'vitest';
import type { GameEvent } from '@bb/rules';
import { buildReport, career, coachRecord, DEFAULT_SETTINGS, foldTeam, leagueRecords, luckOf, matchFacts, type EntryBody, type LoggedEvent, type RecordGame, type TableEvent, type Team } from '../src/index.js';

const roll = (player: string, test: 'dodge' | 'rush', die: number, target: number, mod = 0, reroll?: string): GameEvent => ({ e: 'roll', test, player, die, target, mod, ok: die !== 1 && die + mod >= target, ...(reroll ? { reroll } : {}) });

describe('the facts of a match', () => {
    it('counts deeds, turns and dice', () => {
        const f = matchFacts([
            { e: 'driveStart', kicker: 'away', half: 1 },
            { e: 'turnStart', coach: 'home', half: 1, turn: 1 },
            roll('h1', 'dodge', 2, 3), roll('h1', 'dodge', 3, 3, 0, 'team'),       // one dodge, two dice
            { e: 'blockDice', att: 'h2', def: 'a1', dice: ['ATT_DOWN', 'PUSH'], chooser: 'home' },
            { e: 'blockDice', att: 'h2', def: 'a1', dice: ['POW', 'PUSH'], chooser: 'home' },          // re-rolled
            { e: 'blockChoice', face: 'POW' }, { e: 'knockedDown', player: 'a1', by: 'h2' },
            { e: 'turnEnd', coach: 'home', turnover: false },
            { e: 'turnStart', coach: 'away', half: 1, turn: 1 }, { e: 'turnEnd', coach: 'away', turnover: true },
            { e: 'turnStart', coach: 'home', half: 1, turn: 2 },
            { e: 'touchdown', player: 'h1', coach: 'home' },
        ], { h1: 'p4', h2: 'p7' });
        expect(f.home).toMatchObject({ turns: 2, turnovers: 0, scoredIn: [2], dodges: 1, blocks: 1, downs: 1, blockDice: 4, skulls: 1, pows: 1, tests: 2, passed: 1 });
        expect(f.home.expected).toBeCloseTo(8 / 6);
        expect(f.home.players).toMatchObject({ p4: { dodges: 1 }, p7: { blocks: 1, downs: 1 } });
        expect(f.away).toMatchObject({ turns: 1, turnovers: 1, tests: 0 });
    });
    it('a 1 always fails and a 6 always passes: the odds say so too', () => {
        const f = matchFacts([roll('h1', 'dodge', 6, 9), roll('h1', 'dodge', 1, 2, 3)], {});
        expect(f.home).toMatchObject({ tests: 2, passed: 1 });
        expect(f.home.expected).toBeCloseTo(1 / 6 + 5 / 6);
        expect(luckOf(f.home)).toBeCloseTo(0);
    });
});

const team = (id: string, owner: string, race: string): Team => foldTeam(id, owner, [
    { kind: 'create', race, name: `${owner}'s lot`, colour: [1, 2, 3], awayColour: [9, 9, 9] },
    ...['p1', 'p2', 'p3'].map((pid): EntryBody => ({ kind: 'hire', pid, position: race === 'orcs' ? 'Orc Lineman' : 'Lineman', name: `${owner} ${pid}`, sprite: 0 })),
].map((body, i) => ({ id: i + 1, teamId: id, body: body as EntryBody, author: owner, source: 'manual', at: i })));
const ann = team('ta', 'Ann', 'humans'), bob = team('tb', 'Bob', 'orcs');
const game = (id: string, at: number, evs: TableEvent[], o: Partial<RecordGame> = {}): RecordGame => ({
    id, at, league: { id: 'l', name: 'Cup' }, playoff: false, mode: 'table', teams: { home: ann, away: bob }, match: null,
    report: buildReport(evs.map((body, i): LoggedEvent => ({ id: i + 1, author: 'x', at: i, body })), DEFAULT_SETTINGS), ...o,
});
const td: TableEvent = { k: 'td', side: 'home', player: 'p1', name: 'Ann p1' };
const kill: TableEvent = { k: 'cas', side: 'away', player: 'p2', name: 'Bob p2', victim: 'p1', victimName: 'Ann p1', result: 'dead', how: 'block' };
const games = [
    game('g1', 1, [td, td]),
    game('g2', 2, [kill, { k: 'td', side: 'away', player: 'p2', name: 'Bob p2' }]),
    game('f1', 3, [td], { league: null }),
];

describe('the record', () => {
    it('a coach: official games, friendlies apart, newest form first', () => {
        const a = coachRecord(games, 'ann');
        expect(a.record).toMatchObject({ played: 2, won: 1, lost: 1, tdFor: 2, tdAgainst: 1, casAgainst: 1 });
        expect(a.friendlies).toMatchObject({ played: 1, won: 1 });
        expect(a.form.map(x => x.gameId)).toEqual(['g2', 'g1']);
        expect(a.rivals).toMatchObject([{ coach: 'Bob', tally: { played: 2 } }]);
        expect(a.stars[0]).toMatchObject({ pid: 'p1', td: 2 });
        expect(a.play).toBeNull();                    // no app match: nothing known of his dice
    });
    it('a player: his games, his kills, his end', () => {
        const p = career(games, 'ta', 'p1');
        expect(p.total.td).toBe(2);
        expect(p.games.map(g => g.hurt)).toEqual([null, 'dead']);
        expect(career(games, 'tb', 'p2').kills).toEqual([{ name: 'Ann p1', team: "Ann's lot", gameId: 'g2' }]);
        const out = game('g3', 4, [], { teams: { home: { ...ann, players: ann.players.slice(1), out: [{ pid: 'p1', name: 'Ann p1' }] }, away: bob } });
        expect(career([out], 'ta', 'p1')).toMatchObject({ missed: 1, games: [] });
    });
    it('a league: its best, its biggest win and its dead', () => {
        const r = leagueRecords(games.filter(g => g.league));
        expect(r.scorers.map(s => [s.name, s.td])).toEqual([['Ann p1', 2], ['Bob p2', 1]]);
        expect(r.killers[0]).toMatchObject({ name: 'Bob p2', kills: 1 });
        expect(r.biggestWin!.gameId).toBe('g1');
        expect(r.fallen).toMatchObject([{ name: 'Ann p1', by: 'Bob p2' }]);
        expect(r.luck).toEqual([]);
    });
});
