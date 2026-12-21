// ?demo=game: the match report page with a made-up game and no server, to look at the layout.

import { buildReport, foldTeam, leagueSettings, tableState, type EntryBody, type GameView, type LoggedEvent, type TableEvent, type Team } from '@bb/shared';
import { GameScreen } from './LeagueGame';

function team(id: string, owner: string, race: string, name: string, colour: [number, number, number], hires: [string, string][]): Team {
    const e: EntryBody[] = [{ kind: 'create', race, name, colour, awayColour: [230, 230, 230] }, ...hires.map(([position, n], i) => ({ kind: 'hire', pid: `p${i + 1}`, position, name: n, sprite: i } as EntryBody)),
        { kind: 'staff', fans: race === 'skaven' ? 3 : 2 }, { kind: 'treasury', delta: race === 'skaven' ? 90_000 : 70_000 }];
    return foldTeam(id, owner, e.map((body, i) => ({ id: i + 1, teamId: id, body, author: owner, source: 'manual', at: i })));
}

export function DemoGame() {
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
        [165, { k: 'advance', side: 'away', player: 'p5', name: 'Oopsie', skill: 'Accurate', cat: 'primary', options: ['Pass', 'Accurate', 'Cannoneer'], d3: 2, app: true }],
        [166, { k: 'postFans', side: 'home', die: 2, app: true }], [166, { k: 'postFans', side: 'away', die: 4, app: true }],
    ];
    const log: LoggedEvent[] = evs.map(([m, body], i) => ({ id: i + 1, author: i % 2 ? 'Meojifo' : 'jerem', at: t0 + m * 60_000, body }));
    const st = tableState(log, 'bb7');
    const settings = leagueSettings({}, 'bb7');
    const { stamped, ...state } = st;
    const g: GameView = {
        id: 'demo', leagueId: 'demo', leagueName: 'Regular · Day 8', ruleset: 'bb7', mode: 'table', status: 'confirmed', advancement: 'sevens', matchId: null, matchOver: false,
        teams: { home, away }, coaches: { home: 'jerem', away: 'Meojifo' }, log: stamped, state,
        report: buildReport(log, settings, { home: home.fans, away: away.fans }),
        submittedBy: 'jerem', confirmedBy: 'Meojifo', dispute: null, me: { side: null, commissioner: false },
    };
    return <GameScreen g={g} err={null} add={() => {}} result={() => {}} />;
}
