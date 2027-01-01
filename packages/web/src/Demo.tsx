// ?demo=game: the match report page with a made-up game and no server, to look at the layout.

import { buildReport, foldTeam, leagueSettings, penaltyWinner, tableState, type EntryBody, type GameView, type LoggedEvent, type TableEvent, type Team } from '@bb/shared';
import { useState } from 'react';
import { makeBracket, recordWinner, type LeagueTeam, type LeagueView, type Playoffs } from '@bb/shared';
import { Challenges, GamesList, Standings } from './Leagues';
import { Champion, PlayoffsTab } from './Playoffs';
import { Page } from './Shell';
import { GameScreen, Herald } from './LeagueGame';

function team(id: string, owner: string, race: string, name: string, colour: [number, number, number], hires: [string, string][]): Team {
    const e: EntryBody[] = [{ kind: 'create', race, name, colour, awayColour: [230, 230, 230] }, ...hires.map(([position, n], i) => ({ kind: 'hire', pid: `p${i + 1}`, position, name: n, sprite: i } as EntryBody)),
        { kind: 'staff', fans: race === 'skaven' ? 3 : 2, rerolls: race === 'skaven' ? 2 : 1, apothecary: race === 'skaven' }, { kind: 'treasury', delta: race === 'skaven' ? 90_000 : 70_000 }];
    return foldTeam(id, owner, e.map((body, i) => ({ id: i + 1, teamId: id, body, author: owner, source: 'manual', at: i })));
}

/**
 * `live`: a game in its first half that can be played with (nothing leaves the page). `playoff`: a semi-final level
 * at full time, at the extra-time roll-off (`et`) or at the penalties (`pens`).
 */
export function DemoGame({ live = false, playoff }: { live?: boolean; playoff?: 'et' | 'pens' }) {
    if (playoff) live = true;
    const home = team('a', 'jerem', 'skaven', 'Trash Pandas', [214, 84, 30], [['Gutter Runner', 'Scurry Tenderloin'], ['Gutter Runner', 'Scamper Richmond'], ['Skaven Clanrat', 'Barry Castro'], ['Skaven Clanrat', 'Nibbles'], ['Skaven Thrower', 'Squeak'], ['Skaven Blitzer', 'Gnaw'], ['Skaven Clanrat', 'Buster Sunset']]);
    const away = team('b', 'Meojifo', 'snotling', 'Kaboom Kompany', [46, 160, 60], [['Snotling Lineman', 'Pax'], ['Snotling Lineman', 'Kadel'], ['Snotling Lineman', 'Ikx'], ['Fungus Flinga', 'Jinx'], ['Fungus Flinga', 'Oopsie'], ['Trained Troll', 'Zul\'jin'], ['Snotling Lineman', 'Snik']]);
    const t0 = Date.UTC(2026, 10, 3, 19, 38);
    const evs: [number, TableEvent][] = [
        [0, { k: 'fans', side: 'home', d3: 3, dedicated: 3, app: true }], [0, { k: 'fans', side: 'away', d3: 2, dedicated: 2, app: true }],
        [1, { k: 'weather', dice: [2, 1], app: true }], [2, { k: 'toss', kicking: 'away' }], [5, { k: 'kickoff', dice: [3, 4], app: true }],
        ...Array.from({ length: 8 }, (_, i) => [8 + i * 5, { k: 'endTurn' }] as [number, TableEvent]),
        [49, { k: 'cas', side: 'home', player: 'p3', name: 'Barry Castro', victim: 'p4', victimName: 'Jinx', result: 'bh', how: 'block' }],
        [56, { k: 'cas', side: 'home', victim: 'p1', victimName: 'Pax', result: 'bh', how: 'crowd' }],
        ...Array.from({ length: 10 }, (_, i) => [60 + i * 5, { k: 'endTurn' }] as [number, TableEvent]),
        [116, { k: 'cas', side: 'home', player: 'p2', name: 'Scamper Richmond', victim: 'p2', victimName: 'Kadel', result: 'bh', how: 'block' }],
        [151, { k: 'td', side: 'home', player: 'p2', name: 'Scamper Richmond' }],
        [154, { k: 'kickoff', dice: [5, 5], app: true }],
        [158, { k: 'ttm', side: 'away', player: 'p6', name: 'Zul\'jin' }],
        [158, { k: 'td', side: 'away', player: 'p3', name: 'Ikx' }],
        [159, { k: 'clock', half: 3, turns: { home: 6, away: 6 }, acting: null }],
        [165, { k: 'advance', side: 'home', player: 'p1', name: 'Scurry Tenderloin', skill: 'Fend', cat: 'primary', options: ['Block', 'Wrestle', 'Fend'], d3: 3, app: true }],
        [164, { k: 'skillRoll', side: 'away', player: 'p5', name: 'Oopsie', category: 'Agility', dice: [5, 6, 5, 3], options: ['Sprint', 'Sure Feet'], app: true }],
        [165, { k: 'advance', side: 'away', player: 'p5', name: 'Oopsie', skill: 'Sure Feet', cat: 'secondary', app: true }],
        [166, { k: 'postFans', side: 'home', die: 2, app: true }], [166, { k: 'postFans', side: 'away', die: 4, app: true }],
    ];
    const level = evs.findIndex(([m, b]) => m === 158 && b.k === 'td') + 1;
    const extra: [number, TableEvent][] = playoff === 'pens' ? [[160, { k: 'fullTime' }], [161, { k: 'toss', kicking: 'home' }], [175, { k: 'fullTime' }]] : [[160, { k: 'fullTime' }]];
    const start: LoggedEvent[] = (playoff ? [...evs.slice(0, level), ...extra] : live ? evs.slice(0, 13) : evs).map(([m, body], i) => ({ id: i + 1, author: i % 2 ? 'Meojifo' : 'jerem', at: t0 + m * 60_000, body }));
    const [log, setLog] = useState(start);
    const d = (n: number) => 1 + Math.floor(Math.random() * n);
    const add = (body: { k: string } & Record<string, unknown>, roll?: boolean) => {
        let b = { ...body } as Record<string, unknown>;
        if (b.k === 'fans') b = { ...b, d3: roll ? d(3) : b.d3, dedicated: (b.side === 'home' ? home : away).fans };
        if (roll && (b.k === 'weather' || b.k === 'kickoff')) b.dice = [d(6), d(6)];
        if (roll && b.k === 'postFans') b.die = d(6);
        if (roll && b.k === 'penalties') {
            const rolls: [number, number][] = [];
            for (let i = 0; i < 5; i++) { let h = 0, a = 0; while (h === a) { h = d(6); a = d(6); } rolls.push([h, a]); }
            b = { ...b, rolls, winner: penaltyWinner(rolls), app: true };
        }
        setLog(l => [...l, { id: Math.max(...l.map(e => e.id)) + 1, author: 'jerem', at: Date.now(), body: b as unknown as TableEvent }]);
    };
    const st = tableState(log, 'bb7', { home, away }, { mustWin: !!playoff });
    const settings = leagueSettings({}, 'bb7');
    const { stamped, ...state } = st;
    const g: GameView = {
        playoff: playoff ? 'Semi-final' : null, id: 'demo', leagueId: 'demo', leagueName: playoff ? 'Jus Pierre' : 'Regular · Day 8', ruleset: 'bb7', mode: 'table', status: live ? 'live' : 'confirmed', advancement: 'sevens', strict: false, matchId: null, matchOver: false, picks: {},
        teams: { home, away }, coaches: { home: 'jerem', away: 'Meojifo' }, log: (m => log.map(e => m.get(e.id) ?? e))(new Map(stamped.map(e => [e.id, e]))), state,
        report: buildReport(log, settings, { home: home.fans, away: away.fans }),
        submittedBy: live ? null : 'jerem', confirmedBy: live ? null : 'Meojifo', dispute: null, me: { side: live ? 'home' : null, commissioner: false },
    };
    return <><GameScreen g={g} err={null} add={add} result={() => {}} />{live && <Herald g={g} />}</>;
}

/** #demo-league: a league's games and challenges with made-up teams, no server. */
export function DemoLeague() {
    const T = (teamId: string, name: string, race: string, coach: string, colour: [number, number, number]): LeagueTeam => ({ teamId, name, race, coach, colour, tv: 600_000, status: 'active', joined: 0, kind: 'new', notes: [] });
    const teams = [T('a', 'Trash Pandas', 'skaven', 'jerem', [214, 84, 30]), T('b', 'Kaboom Kompany', 'snotling', 'Meojifo', [46, 160, 60]),
        T('c', 'The Unstoppable African Swallows of Bastonne', 'bretonnian', 'Jerem', [120, 30, 60]), T('d', 'The guys', 'humans', 'Jerem2', [200, 40, 40])];
    const byId = new Map(teams.map(t => [t.teamId, t]));
    const now = Date.now();
    const v = {
        league: { id: 'demo', name: 'Jus Pierre', ruleset: 'bb7', created: 0, commissioners: ['jerem'], teams: 4, coaches: 4, closed: false, myRole: 'commissioner', settings: leagueSettings({}, 'bb7'), code: null },
        members: [], teams,
        standings: [
            { teamId: 'c', played: 2, won: 1, drawn: 0, lost: 1, tdFor: 3, tdAgainst: 2, casFor: 4, casAgainst: 1, points: 3 },
            { teamId: 'a', played: 1, won: 0, drawn: 1, lost: 0, tdFor: 1, tdAgainst: 1, casFor: 3, casAgainst: 0, points: 1 },
            { teamId: 'b', played: 2, won: 0, drawn: 1, lost: 0, tdFor: 1, tdAgainst: 3, casFor: 0, casAgainst: 3, points: 1 },
            { teamId: 'd', played: 1, won: 0, drawn: 0, lost: 1, tdFor: 0, tdAgainst: 1, casFor: 0, casAgainst: 0, points: 0 },
        ],
        games: [
            { id: 'g1', mode: 'table', home: 'c', away: 'd', status: 'live', matchId: null, score: [1, 0], created: now - 3600_000, updated: now - 600_000 },
            { id: 'g2', mode: 'table', home: 'a', away: 'b', status: 'confirmed', matchId: null, score: [1, 1], created: now - 9 * 86_400_000, updated: now - 8 * 86_400_000 },
            { id: 'g3', mode: 'app', home: 'b', away: 'c', status: 'submitted', matchId: 'm', score: [2, 0], created: now - 3 * 86_400_000, updated: now - 2 * 86_400_000 },
        ],
        challenges: [
            { id: 'c1', from: 'b', to: 'a', mode: 'table', note: 'Thursday at the Griffon?', status: 'open', created: now - 2 * 86_400_000, answered: null, gameId: null },
            { id: 'c2', from: 'd', to: 'b', mode: 'app', note: null, status: 'open', created: now - 10 * 86_400_000, answered: null, gameId: null },
        ],
    } as unknown as LeagueView;
    return (
        <Page wide>
            <h2 className="section-h">Standings</h2>
            <Standings v={v} byId={byId} />
            <h2 className="section-h">Challenges</h2>
            <Challenges v={v} byId={byId} me="jerem" comm onAnswer={() => {}} />
            <h2 className="section-h">Games</h2>
            <GamesList v={v} byId={byId} me="jerem" onCallOff={() => {}} />
        </Page>
    );
}

/** #demo-playoffs / #demo-finished: a league's play-offs (eight teams, under way) or the league finished, no server. */
export function DemoPlayoffs({ finished }: { finished?: boolean }) {
    const T = (teamId: string, name: string, race: string, coach: string, colour: [number, number, number]): LeagueTeam => ({ teamId, name, race, coach, colour, tv: 600_000, status: 'active', joined: 0, kind: 'new', notes: [] });
    const teams = [
        T('a', 'Trash Pandas', 'skaven', 'jerem', [214, 84, 30]), T('b', 'Kaboom Kompany', 'snotling', 'Meojifo', [46, 160, 60]),
        T('c', 'The Unstoppable African Swallows of Bastonne', 'bretonnian', 'Jerem', [120, 30, 60]), T('d', 'The guys', 'humans', 'Jerem2', [200, 40, 40]),
        T('e', 'Grimbeard’s Anvils', 'dwarfs', 'Thrain', [40, 60, 120]), T('f', 'Da Krumpers', 'orcs', 'Gorbag', [90, 110, 40]),
        T('g', 'Rotten Row', 'undead', 'Mortis', [70, 70, 80]), T('h', 'Leafy Lads', 'woodelf', 'Elyon', [230, 210, 120]),
    ];
    const byId = new Map(teams.map(t => [t.teamId, t]));
    const seeds = ['a', 'c', 'b', 'e', 'd', 'f', 'g', 'h'];
    let n = 0;
    let p: Playoffs = { seeds, rounds: 3, fixtures: makeBracket(seeds, () => `f${n++}`), draw: 'seeded', started: 0 };
    const r1 = p.fixtures.filter(f => f.round === 1);
    const now = Date.now();
    const games: LeagueView['games'] = [];
    const play = (f: string, score: [number, number], winner: string | null, status: 'confirmed' | 'live' = 'confirmed') => {
        const fx = p.fixtures.find(x => x.id === f)!;
        const id = `g${games.length}`;
        fx.gameId = id;
        games.push({ id, mode: games.length % 2 ? 'app' : 'table', home: fx.home!, away: fx.away!, status, matchId: null, score, created: now - 86_400_000, updated: now - 3_600_000 * (games.length + 1), playoff: { fixture: f, name: 'x' }, winner });
        if (winner) p = recordWinner(p, f, winner);
    };
    play(r1[0]!.id, [2, 0], 'a'); play(r1[1]!.id, [1, 1], 'd'); play(r1[2]!.id, [0, 1], 'g'); play(r1[3]!.id, [2, 1], 'b');
    const sf = () => p.fixtures.filter(f => f.round === 2);
    play(sf()[0]!.id, [1, 0], 'a');
    if (finished) {
        play(sf()[1]!.id, [2, 2], 'b');
        const fin = p.fixtures.find(f => f.round === 3 && !f.third)!, third = p.fixtures.find(f => f.third)!;
        play(fin.id, [2, 1], 'a'); play(third.id, [0, 1], 'g');
    } else play(sf()[1]!.id, [1, 1], null, 'live');
    const v = {
        league: { id: 'demo', name: 'Jus Pierre', ruleset: 'bb7', created: 0, commissioners: ['jerem'], teams: 8, coaches: 8, closed: false, myRole: 'commissioner', settings: leagueSettings({}, 'bb7'), code: null, phase: finished ? 'finished' : 'playoffs', champion: null },
        members: [], teams, standings: [], challenges: [], games, playoffs: p,
        finish: finished ? { at: now, by: 'jerem', places: ['a', 'b', 'g'], prizes: { a: 100_000, b: 60_000, g: 30_000 } } : null,
    } as unknown as LeagueView;
    return (
        <Page wide>
            {finished && <Champion v={v} byId={byId} comm act={() => {}} />}
            <PlayoffsTab v={v} byId={byId} me="jerem" comm act={() => {}} />
        </Page>
    );
}
