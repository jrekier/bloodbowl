import { describe, expect, it, vi } from 'vitest';
import { apply, awaiting, newMatch, RULES_VERSION, type Coach, type GameEvent as MatchEvent, type MatchState } from '@bb/rules';
import { foldTeam, nameable, namedSkills, NO_PICKS, teamDef, teamWarnings, type EntryBody, type Team } from '@bb/shared';
import { BotRunner, BOT_NAMES } from '../src/bots';
import { Leagues } from '../src/leagues';
import { Store } from '../src/store';

/** A league with real matches: ann is a person, the rest computers. */
function setup(ruleset: 'bb7' | 'bb11' = 'bb7') {
    const store = new Store(':memory:');
    const team = (id: string): Team | null => { const o = store.teamOwner(id); return o ? foldTeam(id, o, store.entries(id)) : null; };
    store.createUser('ann', 'x');
    store.createTeam('ta', 'ann');
    ([{ kind: 'create', race: 'humans', name: 'Reavers', colour: [200, 0, 0], awayColour: [255, 255, 255] },
        ...Array.from({ length: 7 }, (_, i) => ({ kind: 'hire', pid: `p${i + 1}`, position: 'Lineman', name: `ann ${i + 1}`, sprite: 0 }))] as EntryBody[]).forEach(b => store.appendEntry('ta', b, 'ann'));
    const matches = new Map<string, { state: MatchState; events: MatchEvent[]; users: Record<Coach, string>; names: Record<string, string> }>();
    const L: Leagues = new Leagues({
        store, team,
        createMatch: (home, away, rs, o) => {
            const id = `m${matches.size + 1}`, m = newMatch({ seed: `bots-${id}`, home: teamDef(home), away: teamDef(away), ruleset: rs, rules: RULES_VERSION, ...(o?.mustWin ? { mustWin: true } : {}) });
            matches.set(id, { ...m, events: [...m.events], users: { home: home.owner, away: away.owner }, names: Object.fromEntries(Object.values(m.state.players).map(p => [p.id, p.name])) });
            return id;
        },
        matchOf: id => { const m = matches.get(id); return m ? { events: m.events, names: m.names, over: m.state.status === 'over' } : null; },
        begun: id => R.poke(id),
    });
    const R: BotRunner = new BotRunner({
        isBot: u => store.isBot(u),
        match: id => { const m = matches.get(id); return m ? { state: m.state, users: m.users, watched: false } : null; },
        act: (id, c, a) => {
            const m = matches.get(id)!, r = apply(m.state, c, a);
            m.state = r.state; m.events.push(...r.events);
            if (m.state.status === 'over') L.matchOver(id);
        },
    });
    const lid = L.create('ann', { name: 'Clockwork Cup', ruleset });
    L.register('ann', lid, 'ta');
    return { store, team, L, R, lid, matches };
}
const until = (f: () => boolean) => vi.waitFor(() => { if (!f()) throw new Error('not yet'); }, { timeout: 100_000, interval: 50 });

describe('computer coaches in a league', () => {
    it('a commissioner brings them in: a proper team each, and nobody can be them', () => {
        const { L, lid, store, team } = setup();
        L.join('bob', lid, undefined);
        expect(() => L.addBot('bob', lid, {})).toThrow(/commissioner/);
        L.addBot('ann', lid, { race: 'orcs' }); L.addBot('ann', lid, {});
        const bots = L.view('ann', lid).teams.filter(t => t.bot);
        expect(bots).toHaveLength(2);
        expect(bots[0]!.race).toBe('orcs');
        expect(new Set(bots.map(b => b.coach)).size).toBe(2);
        for (const b of bots) { expect(BOT_NAMES).toContain(b.coach); expect(teamWarnings(team(b.teamId)!)).toEqual([]); expect(store.isBot(b.coach)).toBe(true); }
        expect(store.firstUser()).toBe('ann');
        expect(() => L.challenge('ann', lid, { from: 'ta', to: bots[0]!.teamId, mode: 'table' })).toThrow(/no hands/);
    });

    it('one still in the old white away kit gets a colour, once', () => {
        const { L, lid, store, team } = setup();
        L.addBot('ann', lid, { race: 'goblin' });
        const b = L.view('ann', lid).teams.find(t => t.bot)!;
        store.appendEntry(b.teamId, { kind: 'colours', colour: [200, 120, 20], awayColour: [235, 235, 235] }, b.coach);
        L.dressBots();
        const n = store.entries(b.teamId).length;
        expect(team(b.teamId)).toMatchObject({ colour: [200, 120, 20] });
        expect(team(b.teamId)!.awayColour).not.toEqual([235, 235, 235]);
        L.dressBots();
        expect(store.entries(b.teamId)).toHaveLength(n);
    });

    it('a round among themselves: played to the end, the results in the table', async () => {
        const { L, lid, R } = setup();
        for (let i = 0; i < 2; i++) L.addBot('ann', lid, {});
        expect(L.botRound('ann', lid)).toBe(1);
        expect(() => L.botRound('ann', lid)).toThrow(/still playing/);
        await until(() => L.view('ann', lid).games.every(g => g.status === 'confirmed'));
        const v = L.view('ann', lid);
        expect(v.standings.reduce((a, s) => a + s.played, 0)).toBe(2);
        const g = L.game('ann', v.games[0]!.id);
        expect(g.report.advances.map(a => a.side).sort()).toEqual(['away', 'home']);
        expect(g.report.winnings).not.toBeNull();
        expect(g.report.drafted.some(o => o.pending)).toBe(false);
        expect(L.record()[0]!.computer).toBe(true);
        R.close();
    }, 110_000);

    it('against a person: accepts, plays its side, does its post-game; a strict league’s result it confirms', async () => {
        const { L, lid, R, matches, team } = setup();
        L.update('ann', lid, { settings: { strict: true } });
        L.addBot('ann', lid, { race: 'skaven' });
        const bot = L.view('ann', lid).teams.find(t => t.bot)!;
        const gid = L.challenge('ann', lid, { from: 'ta', to: bot.teamId, mode: 'app' }).gameId!;
        for (let i = 0; i < 2 && !L.game('ann', gid).matchId; i++) L.prepare('ann', gid, NO_PICKS);
        const m = matches.get(L.game('ann', gid).matchId!)!;
        // the computer answers whatever is its to answer, then waits for ann
        await until(() => awaiting(m.state)?.coach === 'home');
        // ann has seen enough
        const r = apply(m.state, 'home', { t: 'concede' });
        m.state = r.state; m.events.push(...r.events);
        L.matchOver(L.game('ann', gid).matchId!);
        const g = L.game('ann', gid);
        // the computer names a skill for its man and waits for ann's; then it finishes its own side
        const theirs = () => namedSkills(L.game('ann', gid).log.filter(e => e.id > 0), 'away')!;
        expect(theirs().options).toHaveLength(1);
        expect(g.report.advances).toEqual([]);
        expect(L.todo('ann', ['ta'])[0]!.title).toBe(`Name a skill for ${theirs().name}`);
        const { left } = nameable(g.teams.away, theirs().player, theirs().category);
        const mine = left.filter(k => !theirs().options.includes(k)).at(-1)!;
        L.addEvent('ann', gid, { k: 'advancePick', side: 'away', player: theirs().player, category: theirs().category, skill: mine });
        expect(theirs().options).toHaveLength(3);
        expect(theirs().options[1]).toBe(mine);
        const learnt = L.game('ann', gid).report.advances;
        expect(learnt.map(a => a.side)).toEqual(['away']);
        expect(theirs().options).toContain(learnt[0]!.skill);
        // and for ann's man, the computer names the second at once
        L.addEvent('ann', gid, { k: 'advancePick', side: 'home', player: 'p1', category: 'general', skill: 'Block' });
        const hers = () => namedSkills(L.game('ann', gid).log.filter(e => e.id > 0), 'home')!;
        expect(hers().options).toHaveLength(2);
        expect(hers().options[1]).not.toBe('Block');
        L.addEvent('ann', gid, { k: 'advancePick', side: 'home', player: 'p1', category: 'general', skill: 'Tackle' });
        L.addEvent('ann', gid, { k: 'advance', side: 'home', player: 'p1', cat: 'primary', skill: '', roll: true });
        expect(L.game('ann', gid).report.advances).toHaveLength(2);
        expect(g.report.fanFactor.away).toBeDefined();
        L.addEvent('ann', gid, { k: 'fans', side: 'home', roll: true });
        L.transition('ann', gid, 'submit');
        expect(L.game('ann', gid).status).toBe('confirmed');
        expect(team(bot.teamId)!.treasury).toBeGreaterThan(0);
        R.close();
    }, 30_000);

    it('a short computer team hires with its own gold', () => {
        const { L, lid, store, team } = setup();
        L.addBot('ann', lid, { race: 'orcs' });
        const t = L.view('ann', lid).teams.find(x => x.bot)!;
        for (const p of team(t.teamId)!.players.slice(0, 3)) store.appendEntry(t.teamId, { kind: 'death', pid: p.pid }, t.coach);
        store.appendEntry(t.teamId, { kind: 'treasury', delta: 110_000 }, t.coach);
        L.challenge('ann', lid, { from: 'ta', to: t.teamId, mode: 'app' });
        const gid = L.view('ann', lid).games[0]!.id, left = team(t.teamId)!.players.length;
        for (let i = 0; i < 2 && !L.game('ann', gid).matchId; i++) L.prepare('ann', gid, NO_PICKS);
        (L as unknown as { botsAfter: (g: unknown) => void }).botsAfter(store.leagueGame(gid));
        expect(team(t.teamId)!.players.length).toBe(left + 2);                   // two Orc linemen at 50k
        expect(new Set(team(t.teamId)!.players.map(p => p.pid)).size).toBe(left + 2);
    });
});
