import { describe, expect, it } from 'vitest';
import type { GameEvent } from '@bb/rules';
import {
    mayLog, buildReport, DEFAULT_SETTINGS, describeEvent, highlightsFromMatch, kickoffFor, leagueSettings, standings, tableState, validTableEvent,
    type LoggedEvent, type TableEvent,
} from '../src/index.js';

const log = (...bodies: TableEvent[]): LoggedEvent[] => bodies.map((body, i) => ({ id: i + 1, author: 'x', at: i, body }));
const end = (n: number): TableEvent[] => Array.from({ length: n }, () => ({ k: 'endTurn' }));

describe('the companion', () => {
    it('walks the pre-game sequence', () => {
        expect(tableState([], 'bb7').step).toBe('fans');
        const l = log({ k: 'fans', side: 'home', d3: 2, dedicated: 1 }, { k: 'fans', side: 'away', d3: 3, dedicated: 2 });
        expect(tableState(l, 'bb7').step).toBe('weather');
        const l2 = [...l, ...log({ k: 'weather', dice: [6, 5] }).map(e => ({ ...e, id: 3 }))];
        const s = tableState(l2, 'bb7');
        expect(s.step).toBe('pregame');
        expect(s.weather).toBe('Pouring Rain');
        expect(s.fanFactor).toEqual({ home: 3, away: 5 });
    });

    it('counts turns, drives and halves', () => {
        const l = log({ k: 'toss', kicking: 'away' }, { k: 'kickoff', dice: [3, 4] });
        let s = tableState(l, 'bb7');
        expect(s.step).toBe('play');
        expect(s.acting).toBe('home');            // the receiving team goes first
        expect(s.turns).toEqual({ home: 1, away: 0 });
        expect(s.kickoff).toBe('Brilliant Coaching');
        // home scores on its 3rd turn: away receives next, and goes on from its own turn count
        s = tableState(log(...l.map(e => e.body), ...end(4), { k: 'td', side: 'home', player: 'p1' }), 'bb7');
        expect(s.score.home).toBe(1);
        expect(s.step).toBe('kickoff');
        expect(s.kicking).toBe('home');
        s = tableState(log(...l.map(e => e.body), ...end(4), { k: 'td', side: 'home' }, { k: 'kickoff', dice: [1, 1] }), 'bb7');
        expect(s.acting).toBe('away');
        expect(s.turns).toEqual({ home: 3, away: 3 });
        // the half ends once both teams have had 6 turns; the other team kicks the second half
        s = tableState(log(...l.map(e => e.body), ...end(11)), 'bb7');
        expect(s.turns).toEqual({ home: 6, away: 6 });
        s = tableState(log(...l.map(e => e.body), ...end(12)), 'bb7');
        expect(s.step).toBe('halfTime');
        expect(s.half).toBe(2);
        expect(s.kicking).toBe('home');
        s = tableState(log(...l.map(e => e.body), ...end(12), { k: 'kickoff', dice: [2, 2] }, ...end(12)), 'bb7');
        expect(s.step).toBe('postgame');
    });

    it('a touchdown on the last turn ends the half', () => {
        const s = tableState(log({ k: 'toss', kicking: 'home' }, { k: 'kickoff', dice: [3, 4] }, ...end(15), { k: 'td', side: 'away' }), 'bb11');
        expect(s.step).toBe('halfTime');
        expect(s.score.away).toBe(1);
        expect(s.turns).toEqual({ home: 0, away: 0 });
    });

    it('each roll belongs to one coach, once, in its turn', () => {
        const who = (l: LoggedEvent[], b: TableEvent) => mayLog(b, tableState(l, 'bb7'), l);
        expect(who([], { k: 'fans', side: 'away', d3: 1, dedicated: 1 })).toEqual({ by: 'away' });
        expect(who([], { k: 'weather', dice: [1, 1] })).toHaveProperty('error');          // fans first
        const pre = log({ k: 'fans', side: 'home', d3: 1, dedicated: 1 }, { k: 'fans', side: 'away', d3: 1, dedicated: 1 });
        expect(who(pre, { k: 'fans', side: 'home', d3: 2, dedicated: 1 })).toHaveProperty('error');   // no second roll
        expect(who(pre, { k: 'weather', dice: [1, 1] })).toEqual({ by: 'home' });
        const drive = log(...pre.map(e => e.body), { k: 'weather', dice: [3, 4] }, { k: 'toss', kicking: 'away' });
        expect(who(drive, { k: 'kickoff', dice: [1, 1] })).toEqual({ by: 'away' });
        const changing = log(...drive.map(e => e.body), { k: 'kickoff', dice: [4, 4] });           // 8: Changing Weather
        expect(who(changing, { k: 'weather', dice: [1, 1] })).toEqual({ by: 'away' });
        expect(who(changing, { k: 'endTurn' })).toEqual({ by: 'home' });                          // the receiving team plays first
        expect(who(changing, { k: 'kickoff', dice: [1, 1] })).toHaveProperty('error');
        expect(who(changing, { k: 'td', side: 'home' })).toEqual({ by: 'either' });
        expect(who(changing, { k: 'concede', side: 'away' })).toEqual({ by: 'away' });
        expect(who(changing, { k: 'postFans', side: 'away', die: 3 })).toHaveProperty('error');  // not before full time
    });

    it('counters: re-rolls come back at half time, drive re-rolls go, Get the Ref brings a Bribe', () => {
        const teams = { home: { rerolls: 2, apothecary: true, players: [{ veteran: true }] }, away: { rerolls: 1, apothecary: false, players: [] } };
        const st = (...b: TableEvent[]) => tableState(log(...b), 'bb7', teams);
        expect(st().counters.home).toEqual({ rerolls: 2, rerollMax: 2, driveRerolls: 0, bribes: 0, apo: 1, veteran: true });
        expect(st().counters.away.veteran).toBeNull();
        const s1 = st({ k: 'kickoff', dice: [1, 1] }, { k: 'use', side: 'home', what: 'reroll' }, { k: 'gain', side: 'home', what: 'reroll' }, { k: 'use', side: 'home', what: 'veteran' });
        expect(s1.counters.home).toMatchObject({ rerolls: 1, driveRerolls: 1, bribes: 1, veteran: false });
        expect(s1.counters.away.bribes).toBe(1);
        const s2 = st({ k: 'kickoff', dice: [1, 1] }, { k: 'use', side: 'home', what: 'reroll' }, { k: 'gain', side: 'home', what: 'reroll' }, ...end(12));
        expect(s2.step).toBe('halfTime');
        expect(s2.counters.home).toMatchObject({ rerolls: 2, driveRerolls: 0 });
        // the turn marker alone starts a drive; full time any time
        expect(st({ k: 'endTurn' })).toMatchObject({ step: 'play', acting: 'home' });
        expect(st({ k: 'endTurn' }, { k: 'fullTime' }).step).toBe('postgame');
    });

    it('struck entries no longer count', () => {
        const l = log({ k: 'td', side: 'home', name: 'Grim' }, { k: 'void', ref: 1 });
        expect(tableState(l, 'bb7').score.home).toBe(0);
        expect(buildReport(l, DEFAULT_SETTINGS).score.home).toBe(0);
    });

    it('checks events', () => {
        expect(validTableEvent({ k: 'kickoff', dice: [1, 7] })).not.toBeNull();
        expect(validTableEvent({ k: 'cas', side: 'home', result: 'si', how: 'block', player: 'p1' })).toBeNull();
        expect(validTableEvent({ k: 'td', side: 'left' })).not.toBeNull();
        expect(validTableEvent({ k: 'hack' })).not.toBeNull();
        expect(kickoffFor('bb7', 4)).toBe('Alert Defence');
        expect(kickoffFor('bb11', 4)).toBe('Solid Defence');
    });
});

describe('the report', () => {
    const l = log(
        { k: 'fans', side: 'home', d3: 2, dedicated: 3 }, { k: 'fans', side: 'away', d3: 1, dedicated: 1 },
        { k: 'td', side: 'home', player: 'p1', name: 'Grim' },
        { k: 'td', side: 'home', player: 'p1', name: 'Grim' },
        { k: 'td', side: 'away', player: 'p2', name: 'Skritch' },
        { k: 'cas', side: 'away', player: 'p3', name: 'Rat Ogre', victim: 'p4', victimName: 'Borin', result: 'dead', how: 'block' },
        { k: 'cas', side: 'home', victim: 'p5', victimName: 'Snik', result: 'bh', how: 'crowd' },
        { k: 'completion', side: 'away', player: 'p6', name: 'Thrower' },
        { k: 'mvp', side: 'home', player: 'p1', name: 'Grim' },
        { k: 'postFans', side: 'home', die: 4 }, { k: 'postFans', side: 'away', die: 1 },
    );
    it('adds up SPP, injuries, winnings and fans', () => {
        const r = buildReport(l, DEFAULT_SETTINGS, { home: 3, away: 1 });
        expect(r.score).toEqual({ home: 2, away: 1 });
        expect(r.winner).toBe('home');
        expect(r.spp.home.p1).toMatchObject({ td: 2, mvp: 1, spp: 10 });
        expect(r.spp.away.p3!.spp).toBe(2);
        expect(r.spp.home.p5).toBeUndefined();          // the crowd earns nothing
        expect(r.cas).toEqual({ home: 1, away: 1 });
        expect(r.injuries.map(i => [i.side, i.name, i.result])).toEqual([['home', 'Borin', 'dead'], ['away', 'Snik', 'bh']]);
        // attendance 5 + 2 = 7 → 3 (rounded down) + own TDs
        expect(r.winnings).toEqual({ home: 50_000, away: 40_000 });
        expect(r.dedicatedFans).toEqual({ home: 1, away: 0 });   // away lost but 1 is the floor
    });
    it('a conceding team gets nothing and its winnings go to the opponent', () => {
        const r = buildReport([...l, { id: 99, author: 'x', at: 0, body: { k: 'concede', side: 'home' } }], DEFAULT_SETTINGS);
        expect(r.winner).toBe('away');
        expect(r.winnings).toEqual({ home: 0, away: 90_000 });
    });
    it('Sevens: no SPP, skills and offers listed, fans capped at 5', () => {
        const S = leagueSettings({}, 'bb7');
        expect(S.advancement).toBe('sevens');
        expect(leagueSettings({}, 'bb11').advancement).toBe('spp');
        const r = buildReport([...l, ...log(
            { k: 'advance', side: 'home', player: 'p1', name: 'Grim', skill: 'Block', cat: 'primary' },
            { k: 'drafted', side: 'home', player: 'p1', name: 'Grim', die: 1, skills: 1, kept: false },
        ).map(e => ({ ...e, id: e.id + 100 }))], S, { home: 5, away: 1 });
        expect(r.spp.home.p1).toMatchObject({ td: 2, spp: 0 });
        expect(r.mvp).toEqual({});
        expect(r.advances).toEqual([{ side: 'home', player: 'p1', name: 'Grim', skill: 'Block', cat: 'primary' }]);
        expect(r.drafted[0]).toMatchObject({ offer: true, kept: false });
        expect(r.dedicatedFans.home).toBe(0);               // already 5
        expect(validTableEvent({ k: 'advance', side: 'home', player: 'p1', skill: 'Leader', cat: 'primary' })).toMatch(/Leader/);
    });
    it('makes a table', () => {
        const r = buildReport(l, DEFAULT_SETTINGS);
        const t = standings(['a', 'b', 'c'], [{ home: 'a', away: 'b', report: r }], leagueSettings({ points: { win: 3, draw: 1, loss: 0 } }));
        expect(t.map(x => [x.teamId, x.points, x.played])).toEqual([['a', 3, 1], ['c', 0, 0], ['b', 0, 1]]);
    });
    it('reads events aloud', () => {
        expect(describeEvent({ k: 'kickoff', dice: [5, 5] }, undefined, 'bb7')).toBe('Kick-off: Charge! (5+5).');
    });
});

describe('highlights from an app match', () => {
    it('finds touchdowns, casualties with who caused them, and completions', () => {
        const ev = [
            { e: 'turnStart', coach: 'home', half: 1, turn: 2 },
            { e: 'pass', player: 'h2', to: { x: 1, y: 1 }, range: 'short', die: 4, target: 3, result: 'accurate' },
            { e: 'catch', player: 'h1' },
            { e: 'knockedDown', player: 'a3', by: 'h4' },
            { e: 'armour', player: 'a3', dice: [5, 5], mod: 0, broken: true },
            { e: 'injury', player: 'a3', dice: [6, 5], mod: 0, result: 'cas' },
            { e: 'casualty', player: 'a3', result: 'sh' },
            { e: 'touchdown', player: 'h1', coach: 'home' },
        ] as GameEvent[];
        const h = highlightsFromMatch(ev, { h1: 'Grim', h2: 'Dain', h4: 'Brok', a3: 'Snik' }, { h1: 'p1', h2: 'p2', h4: 'p4' });
        expect(h.map(x => x.body.k)).toEqual(['completion', 'cas', 'td']);
        expect(h[1]!.body).toMatchObject({ side: 'home', player: 'p4', victimName: 'Snik', result: 'sh', how: 'block' });
        expect(h[2]).toMatchObject({ half: 1, turn: 2 });
        const r = buildReport(h, DEFAULT_SETTINGS);
        expect(r.spp.home.p1!.spp).toBe(3);
        expect(r.spp.home.p2!.comp).toBe(1);
        expect(r.spp.home.p4!.cas).toBe(1);
    });
});

describe('the apothecary in an app match', () => {
    const hit = (result: 'sh' | 'dead'): GameEvent[] => [
        { e: 'knockedDown', player: 'a3', by: 'h2' },
        { e: 'casualty', player: 'a3', result },
    ];
    const rep = (ev: GameEvent[]) => buildReport(highlightsFromMatch(ev, { h2: 'Dain', a3: 'Snik' }, { h2: 'p2', a3: 'p3' }), DEFAULT_SETTINGS);
    it('Sevens: patched up, none the worse; the casualty still counts', () => {
        const r = rep([...hit('dead'), { e: 'apothecary', player: 'a3', result: 'cas' }]);
        expect(r.injuries).toEqual([]);
        expect(r.cas.home).toBe(1);
        expect(r.spp.home.p2!.cas).toBe(1);
    });
    it('Classic: the better of the two rolls stands', () => {
        expect(rep([...hit('dead'), { e: 'apothecary', player: 'a3', result: 'cas', die: 9, first: 'dead', second: 'sh', now: 'sh' }]).injuries).toMatchObject([{ player: 'p3', result: 'sh', by: 'Dain' }]);
        expect(rep([...hit('sh'), { e: 'apothecary', player: 'a3', result: 'cas', die: 2, first: 'sh', second: 'bh', now: 'reserve' }]).injuries).toEqual([]);
    });
    it('a KO seen to changes no casualty', () => {
        expect(rep([...hit('dead'), { e: 'apothecary', player: 'a3', result: 'ko', now: 'stunned' }]).injuries).toMatchObject([{ result: 'dead' }]);
    });
});

it('an app match: the kick-off after half time belongs to the second half', () => {
    const kick = { e: 'kickoffEvent', event: 'High Kick', dice: [2, 3], detail: '' } as const;
    const h = highlightsFromMatch([{ e: 'turnStart', coach: 'home', half: 1, turn: 6 }, kick, { e: 'halfTime' }, kick, { e: 'turnStart', coach: 'away', half: 2, turn: 1 }, kick], {}, {});
    expect(h.map(x => [x.half, x.turn])).toEqual([[1, 6], [2, 0], [2, 1]]);
});
