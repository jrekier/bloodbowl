import { describe, expect, it, vi } from 'vitest';
import { foldTeam, NO_PICKS, prepState, type EntryBody, type Picks, type Team } from '@bb/shared';
import type { GameEvent as MatchEvent } from '@bb/rules';
import { Leagues } from '../src/leagues';
import { Store } from '../src/store';

function setup() {
    const store = new Store(':memory:');
    const team = (id: string): Team | null => { const o = store.teamOwner(id); return o ? foldTeam(id, o, store.entries(id)) : null; };
    const mk = (id: string, owner: string, race: string, positions: string[]) => {
        store.createTeam(id, owner);
        store.appendEntry(id, { kind: 'create', race, name: `${owner}'s ${race}`, colour: [200, 0, 0], awayColour: [255, 255, 255] }, owner);
        positions.forEach((position, i) => store.appendEntry(id, { kind: 'hire', pid: `p${i + 1}`, position, name: `${owner} ${i + 1}`, sprite: 0 } as EntryBody, owner));
    };
    mk('ta', 'ann', 'humans', ['Lineman', 'Lineman', 'Blitzer', 'Catcher', 'Thrower', 'Lineman', 'Lineman']);
    mk('tb', 'bob', 'orcs', Array(7).fill('Orc Lineman'));
    mk('tc', 'cid', 'humans', ['Lineman']);
    const matches = new Map<string, { events: MatchEvent[]; over: boolean; picks?: Record<'home' | 'away', Picks>; teams?: { home: Team; away: Team } }>();
    const L = new Leagues({
        store, team,
        createMatch: (home, away, _r, o) => { const id = `m${matches.size + 1}`; matches.set(id, { events: [], over: false, picks: o?.picks, teams: { home, away } }); return id; },
        matchOf: id => { const m = matches.get(id); return m ? { ...m, names: { h1: 'ann 1', a2: 'bob 2' } } : null; },
    });
        /** Nobody buys anything: each coach asked says so, until the match starts. */
    const buyNothing = (gid: string) => { for (const u of ['ann', 'bob', 'ann', 'bob']) { if (L.game(u, gid).matchId) return; try { L.prepare(u, gid, NO_PICKS); } catch { /* the other coach's turn */ } } };
    return { store, team, L, matches, buyNothing };
}

describe('leagues', () => {
    it('a league takes teams drafted by the rules, unless it is open to all', () => {
        const { L, store } = setup();
        const lid = L.create('ann', { name: 'Old World Cup', ruleset: 'bb7' });
        L.join('cid', lid, ''); L.join('bob', lid, '');
        expect(() => L.register('cid', lid, 'tc')).toThrow(/Only 1 player.*friendlies/);
        store.appendEntry('tb', { kind: 'staff', rerolls: 4 }, 'bob');
        expect(() => L.register('bob', lid, 'tb')).toThrow(/over the 600k budget/);
        L.update('ann', lid, { settings: { entry: 'open' } });
        L.update('ann', lid, { settings: { strict: true } });                 // one setting at a time: the others stay
        L.register('bob', lid, 'tb');
        L.register('ann', lid, 'ta');
        expect(L.view('ann', lid).teams.map(t => [t.teamId, t.kind, t.notes.length]).sort()).toEqual([['ta', 'new', 0], ['tb', 'open', 1]]);
    });

    it('join, register, challenge, play on the table, confirm, and the ledgers follow', () => {
        const { L, team, store } = setup();
        const lid = L.create('ann', { name: 'Old World Cup', ruleset: 'bb11', entry: 'open', code: 'skull' });
        L.update('ann', lid, { settings: { strict: true } });
        expect(() => L.join('bob', lid, 'wrong')).toThrow(/code/);
        L.join('bob', lid, 'SKULL');
        expect(() => L.register('bob', lid, 'ta')).toThrow(/your teams/);
        L.register('ann', lid, 'ta');
        L.register('bob', lid, 'tb');
        expect(L.view('bob', lid).league.code).toBeNull();          // only commissioners see the code
        expect(L.view('ann', lid).league.code).toBe('skull');

        // a team plays in one league at a time
        const other = L.create('bob', { name: 'Badlands', ruleset: 'bb7' });
        expect(() => L.register('bob', other, 'tb')).toThrow(/already plays/);

        expect(() => L.challenge('ann', lid, { from: 'ta', to: 'ta', mode: 'table' })).toThrow();
        L.challenge('ann', lid, { from: 'ta', to: 'tb', mode: 'table', note: 'Thursday?' });
        const c = L.view('ann', lid).challenges[0]!;
        expect(() => L.challenge('bob', lid, { from: 'tb', to: 'ta', mode: 'app' })).toThrow(/already/);
        expect(() => L.answer('ann', c.id, 'accept')).toThrow(/not for thee/);
        const { gameId } = L.answer('bob', c.id, 'accept');
        const gid = gameId!;

        const add = (u: string, body: unknown) => L.addEvent(u, gid, body);
        add('ann', { k: 'fans', side: 'home', d3: 2, dedicated: 1 });
        add('bob', { k: 'fans', side: 'away', d3: 1, dedicated: 1 });
        expect(() => add('ann', { k: 'fans', side: 'away', d3: 3, dedicated: 1 })).toThrow();      // in already, and not hers
        expect(() => add('ann', { k: 'fans', side: 'home', d3: 3, dedicated: 1 })).toThrow(/fan factor is in/);
        add('ann', { k: 'weather', dice: [3, 4] });
        add('ann', { k: 'toss', kicking: 'away' });
        expect(() => add('bob', { k: 'weather', dice: [3, 4] })).toThrow(/has been rolled/);
        expect(() => add('ann', { k: 'kickoff', dice: [4, 4] })).toThrow(/bob to roll/);   // bob's team kicks
        add('bob', { k: 'kickoff', dice: [4, 4] });
        add('ann', { k: 'td', side: 'home', player: 'p4', name: 'ann 4' });
        const wrong = add('ann', { k: 'td', side: 'home', player: 'p4', name: 'ann 4' });
        add('ann', { k: 'void', ref: wrong });
        expect(() => add('cid', { k: 'endTurn' })).toThrow(/two coaches/);
        expect(() => L.transition('ann', gid, 'submit')).toThrow(/Finish/);
        add('bob', { k: 'concede', side: 'away' });
        add('ann', { k: 'mvp', side: 'home', player: 'p3', name: 'ann 3' });
        add('ann', { k: 'postFans', side: 'home', die: 6 });

        let g = L.game('ann', gid);
        expect(g.state!.step).toBe('postgame');
        expect(g.report.score).toEqual({ home: 1, away: 0 });
        expect(g.me).toEqual({ side: 'home', commissioner: false, callOff: true });     // a commissioner who plays is a coach here, but may still call the game off

        L.transition('ann', gid, 'submit');
        expect(() => L.transition('ann', gid, 'confirm')).toThrow();
        L.transition('bob', gid, 'confirm');
        g = L.game('bob', gid);
        expect(g.status).toBe('confirmed');
        const a = team('ta')!, b = team('tb')!;
        expect(a.treasury).toBe(Math.floor((3 + 2) / 2 + 1) * 10_000 + Math.floor((3 + 2) / 2) * 10_000);   // bob conceded: his winnings go to ann
        expect(b.treasury).toBe(0);
        expect(a.fans).toBe(2);
        expect(a.players.find(p => p.pid === 'p4')!.spp).toBe(3);
        expect(a.players.find(p => p.pid === 'p3')!.spp).toBe(4);
        expect(store.entries('ta').filter(e => e.source.startsWith('league:')).every(e => e.author === 'bob')).toBe(true);   // authored by whoever confirmed

        // standings from confirmed games
        const v = L.view('bob', lid);
        expect(v.standings.map(s => [s.teamId, s.points])).toEqual([['ta', 3], ['tb', 0]]);

        // reopened and confirmed again: only the difference is written
        expect(() => L.transition('ann', gid, 'reopen')).toThrow(/commissioner/);
        L.join('cid', lid, 'skull');
        L.update('ann', lid, { promote: 'cid' });
        L.transition('cid', gid, 'reopen');
        add('ann', { k: 'deflection', side: 'home', player: 'p4', name: 'ann 4' });
        L.transition('bob', gid, 'submit');
        expect(() => L.transition('bob', gid, 'confirm')).toThrow();
        L.transition('ann', gid, 'confirm');
        expect(team('ta')!.players.find(p => p.pid === 'p4')!.spp).toBe(3);   // the TD only: a deflection earns nothing in BB2025
        expect(team('ta')!.treasury).toBe(a.treasury);
    });

    it('a dispute goes back to the coaches', () => {
        const { L } = setup();
        const lid = L.create('ann', { name: 'Dispute League', ruleset: 'bb7' });
        L.update('ann', lid, { settings: { strict: true } });
        L.join('bob', lid, undefined);
        L.register('ann', lid, 'ta'); L.register('bob', lid, 'tb');
        L.challenge('bob', lid, { from: 'tb', to: 'ta', mode: 'table' });
        const gid = L.answer('ann', L.view('ann', lid).challenges[0]!.id, 'accept').gameId!;
        L.addEvent('bob', gid, { k: 'concede', side: 'home' });
        L.transition('bob', gid, 'submit');
        expect(() => L.transition('bob', gid, 'dispute', 'no')).toThrow();
        L.transition('ann', gid, 'dispute', 'He never conceded!');
        const g = L.game('bob', gid);
        expect(g.status).toBe('disputed');
        expect(g.dispute).toMatch(/never conceded/);
        L.addEvent('bob', gid, { k: 'note', text: 'Sorry, wrong button.' });
    });

    it('commissioner approval and withdrawing', () => {
        const { L } = setup();
        const lid = L.create('ann', { name: 'Strict League', ruleset: 'bb7' });
        L.update('ann', lid, { settings: { approveTeams: true } });
        expect(() => L.update('bob', lid, { name: 'Mine now' })).toThrow();
        L.join('bob', lid, undefined);
        L.register('bob', lid, 'tb');
        expect(L.view('ann', lid).teams[0]!.status).toBe('pending');
        expect(() => L.setTeam('bob', lid, 'tb', 'approve')).toThrow();
        L.setTeam('ann', lid, 'tb', 'approve');
        expect(L.view('ann', lid).teams[0]!.status).toBe('active');
        L.setTeam('bob', lid, 'tb', 'withdraw');
        expect(L.view('ann', lid).teams[0]!.status).toBe('withdrawn');
        expect(L.view('ann', lid).standings).toEqual([]);
    });

    it('an app game: the match makes the highlights, the coaches do the post-game', () => {
        const { L, matches, team, buyNothing } = setup();
        const lid = L.create('ann', { name: 'App League', ruleset: 'bb11', entry: 'open' });
        L.update('ann', lid, { settings: { strict: true } });
        L.join('bob', lid, undefined);
        L.register('ann', lid, 'ta'); L.register('bob', lid, 'tb');
        L.challenge('ann', lid, { from: 'ta', to: 'tb', mode: 'app' });
        const gid = L.answer('bob', L.view('bob', lid).challenges[0]!.id, 'accept').gameId!;
        buyNothing(gid);
        const g0 = L.game('bob', gid);
        expect(g0.matchId).toBe('m1');
        expect(() => L.addEvent('ann', gid, { k: 'td', side: 'home' })).toThrow(/referee/);
        expect(() => L.addEvent('ann', gid, { k: 'mvp', side: 'home', player: 'p1' })).toThrow(/after the game/);
        const m = matches.get('m1')!;
        m.events.push({ e: 'turnStart', coach: 'home', half: 1, turn: 1 }, { e: 'touchdown', player: 'h1', coach: 'home' }, { e: 'gameOver', score: { home: 1, away: 0 } });
        m.over = true;
        L.addEvent('ann', gid, { k: 'mvp', side: 'home', player: 'p1', name: 'ann 1' });
        const g = L.game('ann', gid);
        expect(g.matchOver).toBe(true);
        expect(g.log[0]).toMatchObject({ id: -1, body: { k: 'td', player: 'p1', name: 'ann 1' } });
        expect(g.report.spp.home.p1!.spp).toBe(7);
        L.transition('ann', gid, 'submit');
        L.transition('bob', gid, 'confirm');
        expect(team('ta')!.players[0]!.spp).toBe(7);
    });

    it('Sevens: no SPP; one new skill per team with its value; an offer from a professional team', () => {
        const { L, team, store } = setup();
        const lid = L.create('ann', { name: 'Sevens League', ruleset: 'bb7' });
        L.update('ann', lid, { settings: { strict: true } });
        expect(L.view('ann', lid).league.settings.advancement).toBe('sevens');
        L.join('bob', lid, undefined);
        L.register('ann', lid, 'ta'); L.register('bob', lid, 'tb');
        store.appendEntry('ta', { kind: 'treasury', delta: 100_000 }, 'ann');
        L.challenge('ann', lid, { from: 'ta', to: 'tb', mode: 'table' });
        const gid = L.answer('bob', L.view('bob', lid).challenges[0]!.id, 'accept').gameId!;
        const add = (u: string, body: unknown) => L.addEvent(u, gid, body);
        add('ann', { k: 'fans', side: 'home', d3: 1, dedicated: 1 });
        add('bob', { k: 'fans', side: 'away', d3: 1, dedicated: 1 });
        add('ann', { k: 'td', side: 'home', player: 'p4', name: 'ann 4' });
        add('bob', { k: 'concede', side: 'away' });
        // a Primary: ann names a skill, bob one, ann one, all of one category; then the D3
        const name = (skill: string, more = {}) => ({ k: 'advancePick', side: 'home', player: 'p3', category: 'general', skill, ...more });
        const d3 = { k: 'advance', side: 'home', player: 'p3', skill: '', cat: 'primary', d3: 1 };
        expect(() => add('ann', { ...d3, options: ['Sure Hands', 'Fend', 'Kick'] })).toThrow(/Name the skills first/);
        expect(() => add('ann', name('Pro'))).toThrow(/Pro/);
        expect(() => add('ann', name('Dodge', { category: 'agility' }))).toThrow(/Primary categories/);      // a Human Blitzer: G S primary
        expect(() => add('ann', name('Mighty Blow'))).toThrow(/one category/);
        expect(() => add('ann', name('Tackle'))).toThrow(/already has/);
        expect(() => add('bob', name('Sure Hands'))).toThrow(/ann to roll/);
        add('ann', name('Sure Hands'));
        expect(() => add('ann', name('Kick'))).toThrow(/bob to roll/);                 // the second is bob's
        expect(() => add('bob', name('Sure Hands'))).toThrow(/named already/);
        const his = add('bob', name('Fend'));
        expect(() => add('ann', { k: 'void', ref: his })).toThrow(/opponent named/);
        expect(() => add('bob', name('Taunt'))).toThrow(/ann to roll/);
        expect(() => add('ann', d3)).toThrow(/Name the skills first/);
        add('ann', name('Kick', { player: 'p1' }));                                    // the player was settled with the first
        expect(() => add('bob', { k: 'void', ref: his })).toThrow(/Too late/);
        expect(() => add('bob', d3)).toThrow(/ann to roll/);
        add('ann', d3);
        expect(() => add('ann', name('Taunt'))).toThrow(/had its new skill/);
        // bob: a Secondary for a random player, rolled by the server
        expect(() => add('bob', { k: 'skillRoll', side: 'away', category: 'devious', roll: true })).toThrow(/at random first/);
        add('bob', { k: 'randomPlayer', side: 'away', roll: true });
        expect(() => add('bob', { k: 'skillRoll', side: 'away', category: 'mutation', roll: true })).toThrow(/Secondary category/);
        add('bob', { k: 'skillRoll', side: 'away', category: 'devious', roll: true });
        const sr = L.game('bob', gid).log.find(e => e.body.k === 'skillRoll')!.body as { player: string; options: string[] };
        expect(() => add('bob', { k: 'advance', side: 'away', player: sr.player, skill: 'Block', cat: 'secondary' })).toThrow(/Keep one of/);
        add('bob', { k: 'advance', side: 'away', player: sr.player, skill: sr.options[0], cat: 'secondary' });
        // offers: the server works out his new skills; an offer waits for an answer
        add('ann', { k: 'drafted', side: 'home', player: 'p3', die: 1 });
        expect(() => add('ann', { k: 'drafted', side: 'home', player: 'p3', die: 1 })).toThrow(/rolled for/);
        add('bob', { k: 'drafted', side: 'away', player: sr.player, die: 1 });
        expect(() => add('ann', { k: 'keep', side: 'away', player: sr.player, kept: true })).toThrow(/bob to roll/);
        // what he costs and what there is to pay it with are told, and hold: today's treasury and this game's winnings
        expect(L.game('ann', gid).offers!.home).toMatchObject({ purse: 150_000, price: { p3: 95_000 } });
        store.appendEntry('ta', { kind: 'treasury', delta: -60_000 }, 'ann');
        expect(() => add('ann', { k: 'keep', side: 'home', player: 'p3', kept: true })).toThrow(/costs 95k to keep, and the treasury holds 90k/);
        store.appendEntry('ta', { kind: 'treasury', delta: 60_000 }, 'ann');
        add('ann', { k: 'keep', side: 'home', player: 'p3', kept: true });
        expect(L.game('ann', gid).offers!.home.purse).toBe(55_000);
        add('bob', { k: 'keep', side: 'away', player: sr.player, kept: false });
        // a roll the app made for ann can't be struck by ann, but bob can strike it
        const pf = L.addEvent('ann', gid, { k: 'postFans', side: 'home', roll: true });
        expect(() => add('ann', { k: 'void', ref: pf })).toThrow(/opponent/);
        add('bob', { k: 'void', ref: pf });
        add('ann', { k: 'postFans', side: 'home', die: 6 }); add('bob', { k: 'postFans', side: 'away', die: 6 });
        const g = L.game('ann', gid);
        expect(g.state!.step).toBe('done');
        expect(g.report.spp.home.p4).toMatchObject({ td: 1, spp: 0 });
        L.transition('ann', gid, 'submit');
        L.transition('bob', gid, 'confirm');
        const a = team('ta')!, b = team('tb')!;
        const p3 = a.players.find(p => p.pid === 'p3')!;
        expect(p3.skills).toContain('Sure Hands');
        expect(p3.spp ?? 0).toBe(0);
        expect(p3.cost).toBe(85_000 + 10_000 + 15_000);           // Blitzer + first Primary skill + the raise to stay
        expect(a.treasury).toBe(100_000 + 30_000 + 20_000 - 95_000);   // winnings (attendance 4 → 2, +1 TD; bob conceded: his 2 too), less his value then
        expect(b.players.some(p => p.pid === sr.player)).toBe(false); // left for a professional team
        expect(a.fans).toBe(2);
    });

    it('a commissioner calls off a stale game (not a confirmed one)', () => {
        const { L, matches, buyNothing } = setup();
        const dropped: string[] = [];
        const lid = L.create('ann', { name: 'Call-off League', ruleset: 'bb7' });
        L.join('bob', lid, undefined); L.join('cid', lid, undefined);
        L.register('ann', lid, 'ta'); L.register('bob', lid, 'tb');
        L.challenge('ann', lid, { from: 'ta', to: 'tb', mode: 'app' });
        const gid = L.answer('bob', L.view('bob', lid).challenges[0]!.id, 'accept').gameId!;
        buyNothing(gid);
        (L as unknown as { d: { dropMatch: (id: string) => void } }).d.dropMatch = id => { dropped.push(id); matches.delete(id); };
        expect(() => L.callOff('cid', gid, 'stale')).toThrow(/commissioner/);   // not one of its coaches
        expect(() => L.callOff('ann', gid, '')).toThrow(/why/);
        L.callOff('ann', gid, 'Nobody moved for a month');
        expect(dropped).toEqual(['m1']);
        expect(L.view('ann', lid).games).toEqual([]);
        expect(() => L.game('ann', gid)).toThrow(/called off by ann: Nobody moved/);
        expect(() => L.addEvent('ann', gid, { k: 'note', text: 'hello' })).toThrow(/called off/);
    });

    it('among friends: anyone logs anything in any order, counters, and "we agree" settles it', () => {
        const { L, team, store } = setup();
        const lid = L.create('ann', { name: 'Friendly League', ruleset: 'bb7' });
        expect(L.view('ann', lid).league.settings.strict).toBe(false);
        L.join('bob', lid, undefined);
        L.register('ann', lid, 'ta'); L.register('bob', lid, 'tb');
        store.appendEntry('tb', { kind: 'staff', rerolls: 2, apothecary: true }, 'bob');
        L.challenge('ann', lid, { from: 'ta', to: 'tb', mode: 'table' });
        const gid = L.answer('bob', L.view('bob', lid).challenges[0]!.id, 'accept').gameId!;
        const add = (u: string, b: unknown) => L.addEvent(u, gid, b);
        // no fans, no weather, no kick-off: ann just moves the turn marker, bob logs his own team's fans later
        add('ann', { k: 'endTurn' });
        expect(L.game('ann', gid).state).toMatchObject({ step: 'play', acting: 'home', turns: { home: 1, away: 0 } });
        add('ann', { k: 'fans', side: 'away', d3: 2, dedicated: 1 });          // ann logs bob's team: fine among friends
        add('ann', { k: 'use', side: 'away', what: 'reroll' });
        add('bob', { k: 'gain', side: 'away', what: 'reroll' });
        add('bob', { k: 'use', side: 'away', what: 'reroll' });                // the drive re-roll goes first
        add('bob', { k: 'use', side: 'away', what: 'apo' });
        expect(L.game('bob', gid).state!.counters.away).toMatchObject({ rerolls: 1, rerollMax: 2, driveRerolls: 0, apo: 0 });
        // the same entry sent twice (a retry) goes in once
        const a = add('bob', { k: 'td', side: 'away', player: 'p1', cid: 'retry-123456' });
        expect(add('bob', { k: 'td', side: 'away', player: 'p1', cid: 'retry-123456' })).toBe(a);
        expect(L.game('bob', gid).report.score.away).toBe(1);
        add('ann', { k: 'fullTime' });
        expect(L.game('ann', gid).state!.step).toBe('postgame');
        L.transition('ann', gid, 'submit');                                       // "we agree"
        expect(L.game('bob', gid).status).toBe('confirmed');
        expect(team('tb')!.players.find(p => p.pid === 'p1')!.spp ?? 0).toBe(0); // Sevens: no SPP
        L.transition('bob', gid, 'dispute', 'That was my TD on turn 2, not 1');
        expect(L.game('bob', gid).status).toBe('disputed');
    });

    it('open challenges do not dangle: they lapse, follow a team out, or a commissioner cancels them', () => {
        const { L, store } = setup();
        const lid = L.create('ann', { name: 'Tidy League', ruleset: 'bb7', entry: 'open' });
        L.join('bob', lid, undefined); L.join('cid', lid, undefined);
        L.register('ann', lid, 'ta'); L.register('bob', lid, 'tb'); L.register('cid', lid, 'tc');
        L.challenge('bob', lid, { from: 'tb', to: 'tc', mode: 'table' });
        expect(() => L.answer('ann', L.view('ann', lid).challenges[0]!.id, 'cancel')).not.toThrow();   // ann is the commissioner
        expect(L.view('bob', lid).challenges[0]!.status).toBe('cancelled');
        L.challenge('bob', lid, { from: 'tb', to: 'tc', mode: 'table' });
        L.challenge('ann', lid, { from: 'ta', to: 'tb', mode: 'table' });
        store.appendEntry('tc', { kind: 'retire' }, 'cid');                                 // cid's team retires
        expect(L.view('bob', lid).challenges.find(c => c.to === 'tc' && c.status !== 'cancelled' || false)).toBeUndefined();
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(Date.now() + 15 * 86_400_000);
        const v = L.view('bob', lid);
        vi.useRealTimers();
        const c = v.challenges.find(x => x.from === 'ta')!;
        expect(c.status).toBe('expired');
        expect(() => L.answer('bob', c.id, 'accept')).toThrow(/lapsed/);
        expect(() => L.answer('cid', c.id, 'cancel')).toThrow();
    });

    it('every misclick can be taken back: corrections keep their place, strikes can be restored, results reopened', () => {
        const { L, team } = setup();
        const lid = L.create('ann', { name: 'Fix League', ruleset: 'bb11', entry: 'open' });
        L.join('bob', lid, undefined);
        L.register('ann', lid, 'ta'); L.register('bob', lid, 'tb');
        L.challenge('ann', lid, { from: 'ta', to: 'tb', mode: 'table' });
        const gid = L.answer('bob', L.view('bob', lid).challenges[0]!.id, 'accept').gameId!;
        const add = (u: string, b: unknown) => L.addEvent(u, gid, b);
        add('ann', { k: 'endTurn' });
        const td = add('ann', { k: 'td', side: 'home', player: 'p1', name: 'ann 1' });   // it was p4 who scored
        add('ann', { k: 'endTurn' });
        add('bob', { k: 'fix', ref: td, body: { k: 'td', side: 'home', player: 'p4', name: 'ann 4' } });
        let g = L.game('ann', gid);
        expect(g.report.spp.home.p4!.td).toBe(1);
        expect(g.report.spp.home.p1).toBeUndefined();
        expect(g.log.find(e => e.id === td)).toMatchObject({ fixed: true, turn: 1 });   // still on turn 1, where it happened
        expect(() => add('ann', { k: 'fix', ref: td, body: { k: 'completion', side: 'home', player: 'p4' } })).toThrow(/Strike it/);
        // strike, then restore by striking the strike
        const cas = add('bob', { k: 'cas', side: 'away', player: 'p2', victim: 'p3', result: 'dead', how: 'block' });
        const strike = add('ann', { k: 'void', ref: cas });
        expect(L.game('ann', gid).report.injuries).toEqual([]);
        add('ann', { k: 'void', ref: strike });
        expect(L.game('ann', gid).report.injuries.map(i => i.result)).toEqual(['dead']);
        expect(() => add('ann', { k: 'void', ref: strike })).toThrow(/No such entry/);   // already struck
        // the dead man was only KO'd after all: a casualty becomes a KO and keeps its place
        add('ann', { k: 'fix', ref: cas, body: { k: 'ko', side: 'away', victim: 'p3' } });
        g = L.game('ann', gid);
        expect(g.report.injuries).toEqual([]);
        // finished, agreed, then reopened by a coach to fix the score: only the difference reaches the ledger
        add('bob', { k: 'fullTime' });
        L.transition('bob', gid, 'submit');
        expect(team('ta')!.players.find(p => p.pid === 'p4')!.spp).toBe(3);
        L.transition('ann', gid, 'reopen');
        add('ann', { k: 'fix', ref: td, body: { k: 'td', side: 'home', player: 'p5', name: 'ann 5' } });
        L.transition('ann', gid, 'submit');
        expect(team('ta')!.players.find(p => p.pid === 'p4')!.spp ?? 0).toBe(0);
        expect(team('ta')!.players.find(p => p.pid === 'p5')!.spp).toBe(3);
        // a coach may call off his own unfinished game among friends
        L.challenge('bob', lid, { from: 'tb', to: 'ta', mode: 'table' });
        const g2 = L.answer('ann', L.view('ann', lid).challenges.find(c => c.status === 'open')!.id, 'accept').gameId!;
        L.callOff('bob', g2, 'Accepted by mistake');
    });

    /** Ann (home, humans) and bob (away, orcs) in a league among friends. */
    const pair = (ruleset: 'bb7' | 'bb11' = 'bb7') => {
        const x = setup();
        const lid = x.L.create('ann', { name: 'Blood League', ruleset });
        x.L.join('bob', lid, undefined);
        x.L.register('ann', lid, 'ta'); x.L.register('bob', lid, 'tb');
        const game = (mode: 'app' | 'table') => {
            x.L.challenge('ann', lid, { from: 'ta', to: 'tb', mode });
            return x.L.answer('bob', x.L.view('bob', lid).challenges.find(c => c.status === 'open')!.id, 'accept').gameId!;
        };
        return { ...x, lid, game };
    };
    const p = (t: Team | null, pid: string) => t!.players.find(q => q.pid === pid);

    it('injuries reach the team: the dead leave it, the hurt sit out one game, and a correction takes it back', () => {
        const { L, team, game } = pair();
        const g1 = game('table');
        const add = (gid: string, b: unknown) => L.addEvent('ann', gid, b);
        const dead = add(g1, { k: 'cas', side: 'away', player: 'p1', name: 'bob 1', victim: 'p3', victimName: 'ann 3', result: 'dead', how: 'block' });
        add(g1, { k: 'cas', side: 'home', player: 'p5', name: 'ann 5', victim: 'p2', victimName: 'bob 2', result: 'sh', how: 'block' });
        add(g1, { k: 'cas', side: 'home', victim: 'p4', victimName: 'bob 4', result: 'dead', how: 'block', saved: true });
        add(g1, { k: 'cas', side: 'home', victim: 'p5', victimName: 'bob 5', result: 'bh', how: 'crowd' });
        add(g1, { k: 'fullTime' });
        expect(L.game('ann', g1).report.cas).toEqual({ home: 3, away: 1 });        // the one the apothecary saved counts
        L.transition('ann', g1, 'submit');
        expect(p(team('ta'), 'p3')).toBeUndefined();
        expect(team('ta')!.fallen).toMatchObject([{ pid: 'p3', name: 'ann 3', by: 'bob 1' }]);
        expect(team('tb')!.players.filter(q => q.missNext).map(q => q.pid)).toEqual(['p2']);
        expect(team('tb')!.players).toHaveLength(7);

        // it was only a serious injury after all
        L.transition('bob', g1, 'reopen');
        add(g1, { k: 'fix', ref: dead, body: { k: 'cas', side: 'away', player: 'p1', victim: 'p3', victimName: 'ann 3', result: 'sh', how: 'block' } });
        L.transition('ann', g1, 'submit');
        expect(team('ta')!.fallen ?? []).toEqual([]);
        expect(p(team('ta'), 'p3')!.missNext).toBe(true);

        // the next game: they sit it out, then they are fit again
        const g2 = game('table');
        expect(L.game('bob', g2).teams.away.players.map(q => q.pid)).not.toContain('p2');
        expect(L.game('bob', g2).teams.away.out).toEqual([{ pid: 'p2', name: 'bob 2' }]);
        add(g2, { k: 'fullTime' });
        expect(p(team('tb'), 'p2')!.missNext).toBe(true);
        L.transition('ann', g2, 'submit');
        expect(team('tb')!.players.some(q => q.missNext)).toBe(false);
        expect(team('ta')!.players.some(q => q.missNext)).toBe(false);
        // called off after all: he still has a game to miss
        L.transition('ann', g2, 'reopen');
        L.callOff('ann', g2, 'It never happened');
        expect(p(team('tb'), 'p2')!.missNext).toBe(true);
    });

    it('a game not yet begun is played with the teams as they are when it begins', () => {
        const { L, game } = pair();
        const g1 = game('table'), g2 = game('table');           // both accepted before either is played
        L.addEvent('ann', g1, { k: 'cas', side: 'away', victim: 'p3', victimName: 'ann 3', result: 'dead', how: 'block' });
        L.addEvent('ann', g1, { k: 'fullTime' });
        L.transition('ann', g1, 'submit');
        expect(L.game('ann', g2).teams.home.players.map(q => q.pid)).not.toContain('p3');
        L.addEvent('ann', g2, { k: 'endTurn' });
        expect(L.game('ann', g2).teams.home.players.map(q => q.pid)).not.toContain('p3');
    });

    it('inducements before an app match: the favourite, then the underdog with petty cash; the treasury pays its part', () => {
        const { L, team, store, matches, game } = pair();
        store.appendEntry('ta', { kind: 'treasury', delta: 40_000 }, 'ann');
        store.appendEntry('tb', { kind: 'treasury', delta: 30_000 }, 'bob');
        const gid = game('app');
        const st = prepState(L.game('ann', gid).teams, {}, 'bb7');
        const fav = st.underdog === 'home' ? 'away' : 'home', coach = { home: 'ann', away: 'bob' } as const, id = { home: 'ta', away: 'tb' } as const;
        const under = st.underdog!;
        const diff = Math.abs(st.tv.home - st.tv.away);
        expect(matches.size).toBe(0);
        expect(st.due).toBe(fav);
        expect(L.todo(coach[fav], [id[fav]]).map(x => x.kind)).toContain('prep');
        expect(L.todo(coach[under], [id[under]]).map(x => x.kind)).not.toContain('prep');
        expect(() => L.prepare(coach[under], gid, NO_PICKS)).toThrow(/chooses now/);
        expect(() => L.prepare('cid', gid, NO_PICKS)).toThrow();
        expect(() => L.prepare(coach[fav], gid, { n: { wizard: 1 }, mercs: [] })).toThrow(/Not on the list/);     // Classic only
        expect(() => L.prepare(coach[fav], gid, { n: { prayers: 9 }, mercs: [] })).toThrow(/Not on the list/);
        expect(() => L.prepare(coach[fav], gid, { n: { extraTraining: 1 }, mercs: [] })).toThrow(/more gold/);
        const g0 = { ta: team('ta')!.treasury, tb: team('tb')!.treasury };
        L.prepare(coach[fav], gid, { n: { prayers: 1 }, mercs: [] });                  // 5k, and 5k more for the other
        const b2 = prepState(L.game('ann', gid).teams, L.game('ann', gid).picks, 'bb7');
        expect(b2.due).toBe(under);
        expect(b2.budget[under]).toBe(diff + 5_000 + g0[id[under]]);
        expect(matches.size).toBe(0);
        const n = Math.ceil((diff + 5_000 + 1) / 15_000);                                 // just past the petty cash
        const want: Picks = n <= 2 ? { n: { cheerleaders: n }, mercs: [] } : NO_PICKS;
        L.prepare(coach[under], gid, want);
        expect(L.game('ann', gid).matchId).toBe('m1');
        expect(matches.get('m1')!.picks![fav].n).toEqual({ prayers: 1 });
        expect(team(id[fav])!.treasury).toBe(g0[id[fav]] - 5_000);
        expect(team(id[under])!.treasury).toBe(g0[id[under]] - (n <= 2 ? n * 15_000 - diff - 5_000 : 0));
        expect(() => L.prepare(coach[fav], gid, NO_PICKS)).toThrow(/already begun/);
        L.callOff('ann', gid, 'Dinner is ready');
        expect({ ta: team('ta')!.treasury, tb: team('tb')!.treasury }).toEqual(g0);      // paid back
    });

    it('a confirmed game goes on record; reopened it is off it; a dead or dismissed player keeps his page', () => {
        const { L, store, matches, game, buyNothing } = pair();
        const gid = game('app');
        buyNothing(gid);
        const m = matches.get('m1')!;
        m.events.push({ e: 'turnStart', coach: 'home', half: 1, turn: 1 }, { e: 'roll', test: 'dodge', player: 'h1', die: 4, target: 3, mod: 0, ok: true }, { e: 'touchdown', player: 'h1', coach: 'home' },
            { e: 'knockedDown', player: 'h2', by: 'a1' }, { e: 'casualty', player: 'h2', result: 'dead' });
        m.over = true;
        expect(L.record()).toEqual([]);
        L.transition('ann', gid, 'submit');
        matches.delete('m1');                                   // from here on the match itself is not needed
        const [g] = L.record();
        expect(g).toMatchObject({ id: gid, report: { score: { home: 1, away: 0 } }, match: { home: { dodges: 1, tests: 1, passed: 1 } } });
        expect(L.playerPage('ta', 'p1')).toMatchObject({ status: 'active', total: { td: 1 }, onPitch: { dodges: 1 } });
        expect(L.playerPage('ta', 'p2')).toMatchObject({ status: 'dead' });
        store.appendEntry('ta', { kind: 'fire', pid: 'p1' }, 'ann');
        expect(L.playerPage('ta', 'p1')).toMatchObject({ status: 'gone', player: { name: 'ann 1' }, total: { td: 1 } });
        expect(() => L.playerPage('ta', 'p99')).toThrow(/No such player/);
        L.transition('ann', gid, 'reopen');
        expect(L.record()).toEqual([]);
    });

    it('a roll keeps the id it was sent with: the page finds it, and a retry does not roll again', () => {
        const { L, store, game } = pair();
        store.appendEntry('ta', { kind: 'skill', pid: 'p3', skill: 'Guard', add: true }, 'ann');
        const gid = game('table');
        L.addEvent('ann', gid, { k: 'fullTime' });
        for (const b of [
            { k: 'drafted', side: 'home', player: 'p3' }, { k: 'randomPlayer', side: 'home' }, { k: 'fans', side: 'home' }, { k: 'postFans', side: 'home' },
            { k: 'advance', side: 'away', player: 'p1', skill: '', cat: 'primary', options: ['Block', 'Tackle', 'Fend'] },
        ]) {
            const cid = `cid-${b.k}-1234`, id = L.addEvent('ann', gid, { ...b, roll: true, cid });
            expect(L.game('ann', gid).log.find(e => (e.body as { cid?: string }).cid === cid)?.id, b.k).toBe(id);
            expect(L.addEvent('ann', gid, { ...b, roll: true, cid }), b.k).toBe(id);
        }
    });

    it('a computer’s player who learnt a skill he may not have: the dice pick again among the others named', () => {
        const { L, team, store } = setup();
        const lid = L.create('ann', { name: 'Mending', ruleset: 'bb7' });
        L.join('bob', lid, undefined); L.register('ann', lid, 'ta'); L.register('bob', lid, 'tb');
        L.challenge('ann', lid, { from: 'ta', to: 'tb', mode: 'table' });
        const gid = L.answer('bob', L.view('bob', lid).challenges[0]!.id, 'accept').gameId!;
        L.addEvent('ann', gid, { k: 'fans', side: 'home', d3: 1, dedicated: 1 });
        L.addEvent('ann', gid, { k: 'concede', side: 'home' });
        store.addGameEvent(gid, 'bob', { k: 'advance', side: 'away', player: 'p2', name: 'bob 2', skill: 'Bullseye', cat: 'primary', options: ['Guard', 'Bullseye', 'Guard'], d3: 2, app: true } as never);
        L.transition('bob', gid, 'submit');
        expect(team('tb')!.players[1]).toMatchObject({ extra: ['Bullseye'], cost: 60_000 });
        (store as unknown as { isBot: (u: string) => boolean }).isBot = u => u === 'bob';
        L.redoBarred();
        expect(team('tb')!.players[1]).toMatchObject({ extra: ['Guard'], cost: 70_000 });      // his first skill still, and an Elite one
        const n = store.entries('tb').length;
        L.redoBarred();
        expect(store.entries('tb')).toHaveLength(n);
    });
});
