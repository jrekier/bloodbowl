// What a game leaves behind for the record: the report, and for an app match the facts read from its events (blocks,
// dodges, dice…). Worked out once, when the result is confirmed, and stored with the game: the profiles and records are
// sums over these, so an old match is never replayed to draw a page. Pure, like the rest of `shared`.

import type { Coach, GameEvent } from '@bb/rules';
import type { GameReport, Side } from './league.js';
import { SIDES } from './league.js';
import type { Team } from './ledger.js';

export interface PlayerFacts { blocks: number; downs: number; dodges: number; passes: number; fouls: number; rushes: number }
export interface SideFacts extends PlayerFacts {
    /** Turns played, and those that ended in a turnover. */
    turns: number; turnovers: number;
    /** For each touchdown: how many of its own turns the drive had taken. */
    scoredIn: number[];
    /** D6 tests (dodge, rush, pick-up, catch, pass…), how many the dice passed, and how many they should have. */
    tests: number; passed: number; expected: number;
    /** Block dice rolled when blocking, and the skulls and Pows among them (one in six each, on average). */
    blockDice: number; skulls: number; pows: number;
    players: Record<string, PlayerFacts>;
}
export type MatchFacts = Record<Side, SideFacts>;
/** As stored on a confirmed game. `match` is null for a game played on the table: its dice are not known. */
export interface GameFacts { at: number; report: GameReport; match: MatchFacts | null }

const noPlayer = (): PlayerFacts => ({ blocks: 0, downs: 0, dodges: 0, passes: 0, fouls: 0, rushes: 0 });
const noSide = (): SideFacts => ({ ...noPlayer(), turns: 0, turnovers: 0, scoredIn: [], tests: 0, passed: 0, expected: 0, blockDice: 0, skulls: 0, pows: 0, players: {} });

/** The facts of an app match. `pids` maps the match's player ids (`h1`) to the teams' (`p4`); others count for their team only. */
export function matchFacts(events: GameEvent[], pids: Record<string, string>): MatchFacts {
    const f: MatchFacts = { home: noSide(), away: noSide() };
    const sideOf = (id: string): Coach => (id.startsWith('a') ? 'away' : 'home');
    const count = (id: string, k: keyof PlayerFacts) => {
        const s = f[sideOf(id)], pid = pids[id];
        s[k] += 1;
        if (pid) (s.players[pid] ??= noPlayer())[k] += 1;
    };
    // needed: the number the die must show; a 1 always fails and a 6 always passes. Skills that turn a failure round don't count: this is the dice.
    const test = (id: string, die: number, needed: number) => {
        const s = f[sideOf(id)], n = Math.min(6, Math.max(2, needed));
        s.tests += 1; s.expected += (7 - n) / 6;
        if (die >= n) s.passed += 1;
    };
    const drive: Record<Coach, number> = { home: 0, away: 0 };
    let block: string | null = null;
    for (const e of events) {
        switch (e.e) {
            case 'driveStart': drive.home = 0; drive.away = 0; break;
            case 'turnStart': f[e.coach].turns += 1; drive[e.coach] += 1; break;
            case 'turnEnd': if (e.turnover) f[e.coach].turnovers += 1; break;
            case 'touchdown': f[e.coach].scoredIn.push(drive[e.coach]); break;
            case 'roll':
                test(e.player, e.die, e.target - e.mod);
                if (!e.reroll && e.test === 'dodge') count(e.player, 'dodges');
                if (!e.reroll && e.test === 'rush') count(e.player, 'rushes');
                break;
            case 'pass':
                test(e.player, e.die, e.target);
                if (!e.reroll) count(e.player, 'passes');
                break;
            case 'blockDice': {
                const s = f[sideOf(e.att)], key = `${e.att}>${e.def}`;
                s.blockDice += e.dice.length;
                s.skulls += e.dice.filter(d => d === 'ATT_DOWN').length;
                s.pows += e.dice.filter(d => d === 'POW').length;
                if (block !== key) count(e.att, 'blocks');      // rolled again: still the one block
                block = key;
                break;
            }
            case 'blockChoice': block = null; break;
            case 'knockedDown': if (e.by && sideOf(e.by) !== sideOf(e.player)) count(e.by, 'downs'); break;
            case 'foul': count(e.player, 'fouls'); break;
            default: break;
        }
    }
    return f;
}

// ── the record: sums over confirmed games ───────────────────────────────

/** A confirmed game as the record reads it, oldest first in every list. */
export interface RecordGame extends GameFacts {
    id: string;
    /** Null for a friendly: never in the official record. */
    league: { id: string; name: string } | null;
    playoff: boolean;
    mode: 'app' | 'table';
    teams: Record<Side, Team>;
    /** One of the coaches (or both) was the computer. */
    computer?: boolean;
}
export interface Tally { played: number; won: number; drawn: number; lost: number; tdFor: number; tdAgainst: number; casFor: number; casAgainst: number }
export interface Outcome { gameId: string; result: 'won' | 'drawn' | 'lost'; score: [number, number]; opponent: string; opponentCoach: string; race: string; where: string; at: number }
export interface Deeds { td: number; cas: number; kills: number; comp: number; int: number; ttm: number; mvp: number }
export interface Star extends Deeds { teamId: string; pid: string; name: string; team: string; position: string; coach: string }

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const other = (s: Side): Side => (s === 'home' ? 'away' : 'home');
const noTally = (): Tally => ({ played: 0, won: 0, drawn: 0, lost: 0, tdFor: 0, tdAgainst: 0, casFor: 0, casAgainst: 0 });
function addTo(t: Tally, g: RecordGame, s: Side) {
    const r = g.report, o = other(s);
    t.played += 1;
    if (r.winner === s) t.won += 1; else if (r.winner === o) t.lost += 1; else t.drawn += 1;
    t.tdFor += r.score[s]; t.tdAgainst += r.score[o]; t.casFor += r.cas[s]; t.casAgainst += r.cas[o];
}
const outcome = (g: RecordGame, s: Side): Outcome => {
    const r = g.report, o = other(s);
    return { gameId: g.id, result: r.winner === s ? 'won' : r.winner === o ? 'lost' : 'drawn', score: [r.score[s], r.score[o]], opponent: g.teams[o].name, opponentCoach: g.teams[o].owner, race: g.teams[o].race, where: g.league?.name ?? 'Friendly', at: g.at };
};

export interface Style {
    matches: number;
    /** A game, on average. */
    blocks: number; dodges: number; passes: number; fouls: number;
    /** The share of turns ended by a turnover (0–1), and the turns a touchdown takes (null: none scored). */
    turnovers: number; turnsToScore: number | null;
}
export interface Luck { tests: number; passed: number; expected: number; blockDice: number; skulls: number; pows: number }

const sides = (games: RecordGame[], coach: string) => games.flatMap(g => SIDES.filter(s => same(g.teams[s].owner, coach)).map(s => ({ g, s })));

export function styleOf(games: RecordGame[], coach: string): { style: Style; luck: Luck } | null {
    const fs = sides(games, coach).flatMap(({ g, s }) => (g.match ? [g.match[s]] : []));
    if (!fs.length) return null;
    const sum = (k: (f: SideFacts) => number) => fs.reduce((a, f) => a + k(f), 0), n = fs.length;
    const scored = fs.flatMap(f => f.scoredIn);
    return {
        style: {
            matches: n, blocks: sum(f => f.blocks) / n, dodges: sum(f => f.dodges) / n, passes: sum(f => f.passes) / n, fouls: sum(f => f.fouls) / n,
            turnovers: sum(f => f.turnovers) / Math.max(1, sum(f => f.turns)), turnsToScore: scored.length ? scored.reduce((a, b) => a + b, 0) / scored.length : null,
        },
        luck: { tests: sum(f => f.tests), passed: sum(f => f.passed), expected: sum(f => f.expected), blockDice: sum(f => f.blockDice), skulls: sum(f => f.skulls), pows: sum(f => f.pows) },
    };
}

/** Every rostered player who did something, over these games. */
export function stars(games: RecordGame[]): Star[] {
    const out = new Map<string, Star>();
    for (const g of games) for (const s of SIDES) {
        const t = g.teams[s];
        const star = (pid: string): Star | null => {
            const p = t.players.find(x => x.pid === pid);
            if (!p) return null;
            const k = `${t.id}:${pid}`;
            const x = out.get(k) ?? { teamId: t.id, pid, name: p.name, team: t.name, position: p.position, coach: t.owner, td: 0, cas: 0, kills: 0, comp: 0, int: 0, ttm: 0, mvp: 0 };
            x.name = p.name; x.team = t.name;       // as last known
            out.set(k, x);
            return x;
        };
        for (const [pid, d] of Object.entries(g.report.spp[s])) {
            const x = star(pid);
            if (x) { x.td += d.td; x.cas += d.cas; x.comp += d.comp; x.int += d.int; x.ttm += d.ttm; x.mvp += d.mvp; }
        }
        for (const i of g.report.injuries) if (i.side !== s && i.result === 'dead' && i.byPlayer) { const x = star(i.byPlayer); if (x) x.kills += 1; }
    }
    return [...out.values()];
}

export interface Trophy { league: string; leagueId: string; place: 1 | 2 | 3; team: string }
export interface CoachProfile {
    username: string; joined: number; crest: string | null; motto: string | null;
    me: boolean;
    /** The computer. */
    bot: boolean;
    /** League games with a computer coach in them, and whether the figures here count them. */
    computerGames: number; withComputer: boolean;
    /** The viewer looks after the site: he may make a password link. */
    keeper: boolean;
    record: Tally; friendlies: Tally;
    form: Outcome[];
    leagues: { id: string; name: string; tally: Tally }[];
    races: { race: string; tally: Tally }[];
    rivals: { coach: string; tally: Tally }[];
    play: { style: Style; luck: Luck } | null;
    stars: Star[];
    teams: { id: string; name: string; race: string; colour: [number, number, number]; retired: boolean; tally: Tally }[];
    trophies: Trophy[];
}
/** The part of a profile that comes from the games. */
export function coachRecord(all: RecordGame[], coach: string): Pick<CoachProfile, 'record' | 'friendlies' | 'form' | 'leagues' | 'races' | 'rivals' | 'play' | 'stars'> & { byTeam: Map<string, Tally> } {
    const record = noTally(), friendlies = noTally(), byTeam = new Map<string, Tally>();
    const leagues = new Map<string, { id: string; name: string; tally: Tally }>(), races = new Map<string, Tally>(), rivals = new Map<string, { coach: string; tally: Tally }>();
    const into = <K, V>(m: Map<K, V>, k: K, v: () => V) => { const x = m.get(k) ?? v(); m.set(k, x); return x; };
    const mine = sides(all, coach).filter(({ g, s }) => !same(g.teams[other(s)].owner, coach));    // his own two teams playing each other prove nothing
    for (const { g, s } of mine) {
        if (!g.league) { addTo(friendlies, g, s); continue; }
        addTo(record, g, s);
        addTo(into(byTeam, g.teams[s].id, noTally), g, s);
        addTo(into(leagues, g.league.id, () => ({ ...g.league!, tally: noTally() })).tally, g, s);
        addTo(into(races, g.teams[s].race, noTally), g, s);
        addTo(into(rivals, g.teams[other(s)].owner.toLowerCase(), () => ({ coach: g.teams[other(s)].owner, tally: noTally() })).tally, g, s);
    }
    const official = all.filter(g => g.league), most = (a: { tally: Tally }, b: { tally: Tally }) => b.tally.played - a.tally.played;
    return {
        record, friendlies, byTeam,
        form: mine.filter(({ g }) => g.league).sort((a, b) => b.g.at - a.g.at).slice(0, 5).map(({ g, s }) => outcome(g, s)),
        leagues: [...leagues.values()], races: [...races].map(([race, tally]) => ({ race, tally })).sort(most), rivals: [...rivals.values()].sort(most),
        play: styleOf(official, coach),
        stars: stars(official).filter(x => same(x.coach, coach)).sort((a, b) => fame(b) - fame(a)).filter(x => fame(x) > 0).slice(0, 5),
    };
}
const fame = (x: Deeds) => x.td * 3 + x.cas * 2 + x.kills * 2 + x.int * 2 + x.comp + x.ttm + x.mvp;

// ── a player's career ───────────────────────────────────────────────────

export interface CareerGame extends Deeds { gameId: string; where: string; opponent: string; at: number; score: [number, number]; hurt: string | null; learnt: string[] }
export interface PlayerPage {
    teamId: string; team: string; race: string; coach: string; colour: [number, number, number]; awayColour: [number, number, number];
    player: Team['players'][number];
    /** On the roster, killed, or gone (let go, or off to a professional team). */
    status: 'active' | 'dead' | 'gone';
    killedBy: string | null;
    games: CareerGame[]; total: Deeds; missed: number;
    kills: { name: string; team: string; gameId: string }[];
    /** From app matches only (null: he has played none). */
    onPitch: (PlayerFacts & { matches: number }) | null;
}
/** A player's league games, in order. He may have spent some of them on the bench: what counts is being in the squad. */
export function career(all: RecordGame[], teamId: string, pid: string): Pick<PlayerPage, 'games' | 'total' | 'missed' | 'kills' | 'onPitch'> {
    const zero = (): Deeds => ({ td: 0, cas: 0, kills: 0, comp: 0, int: 0, ttm: 0, mvp: 0 });
    const total = zero(), games: CareerGame[] = [], kills: PlayerPage['kills'] = [];
    let missed = 0, onPitch: PlayerPage['onPitch'] = null;
    for (const g of all) {
        const s = g.league ? SIDES.find(x => g.teams[x].id === teamId) : undefined;
        if (!s) continue;
        if (g.teams[s].out?.some(p => p.pid === pid)) { missed += 1; continue; }
        if (!g.teams[s].players.some(p => p.pid === pid)) continue;
        const d = zero(), r = g.report, x = r.spp[s][pid], o = other(s);
        if (x) { d.td = x.td; d.cas = x.cas; d.comp = x.comp; d.int = x.int; d.ttm = x.ttm; d.mvp = x.mvp; }
        for (const i of r.injuries) if (i.side === o && i.result === 'dead' && i.byPlayer === pid) { d.kills += 1; kills.push({ name: i.name, team: g.teams[o].name, gameId: g.id }); }
        for (const k of Object.keys(total) as (keyof Deeds)[]) total[k] += d[k];
        const rank = ['bh', 'sh', 'si', 'li', 'dead'];
        const hurt = r.injuries.filter(i => i.side === s && i.player === pid).map(i => i.result).sort((a, b) => rank.indexOf(b) - rank.indexOf(a))[0] ?? null;
        games.push({ ...d, gameId: g.id, where: g.league!.name, opponent: g.teams[o].name, at: g.at, score: [r.score[s], r.score[o]], hurt, learnt: r.advances.filter(a => a.side === s && a.player === pid).map(a => a.skill) });
        if (g.match) {
            const m = g.match[s].players[pid] ?? noPlayer();
            onPitch ??= { ...noPlayer(), matches: 0 };
            onPitch.matches += 1;
            for (const k of Object.keys(m) as (keyof PlayerFacts)[]) onPitch[k] += m[k];
        }
    }
    return { games, total, missed, kills, onPitch };
}

// ── a league's records ──────────────────────────────────────────────────

export interface LeagueRecords {
    games: number;
    scorers: Star[]; hitters: Star[]; killers: Star[]; throwers: Star[]; thieves: Star[];
    /** From app matches: tests passed less tests expected, luckiest first. */
    luck: { coach: string; luck: Luck }[];
    biggestWin: { gameId: string; text: string } | null;
    bloodiest: { gameId: string; text: string } | null;
    fallen: { name: string; team: string; by: string | null; gameId: string }[];
}
export function leagueRecords(games: RecordGame[]): LeagueRecords {
    const all = stars(games);
    const top = (k: keyof Deeds) => all.filter(x => x[k] > 0).sort((a, b) => b[k] - a[k] || fame(b) - fame(a)).slice(0, 5);
    const coaches = new Map(games.flatMap(g => SIDES.map(s => [g.teams[s].owner.toLowerCase(), g.teams[s].owner] as const)));
    const score = (g: RecordGame) => `${g.teams.home.name} ${g.report.score.home} – ${g.report.score.away} ${g.teams.away.name}`;
    const best = (f: (g: RecordGame) => number) => games.reduce<RecordGame | null>((a, g) => (f(g) > (a ? f(a) : 0) ? g : a), null);
    const win = best(g => Math.abs(g.report.score.home - g.report.score.away)), blood = best(g => g.report.cas.home + g.report.cas.away);
    return {
        games: games.length,
        scorers: top('td'), hitters: top('cas'), killers: top('kills'), throwers: top('comp'), thieves: top('int'),
        luck: [...coaches.values()].flatMap(c => { const l = styleOf(games, c); return l ? [{ coach: c, luck: l.luck }] : []; }).sort((a, b) => luckOf(b.luck) - luckOf(a.luck)),
        biggestWin: win && { gameId: win.id, text: score(win) },
        bloodiest: blood && { gameId: blood.id, text: `${blood.report.cas.home + blood.report.cas.away} ${blood.report.cas.home + blood.report.cas.away === 1 ? 'casualty' : 'casualties'}: ${score(blood)}` },
        fallen: games.flatMap(g => g.report.injuries.filter(i => i.result === 'dead').map(i => ({ name: i.name, team: g.teams[i.side].name, by: i.by ?? null, gameId: g.id }))),
    };
}
/** How kind the dice were: tests passed beyond what was due, for every hundred rolled. */
export const luckOf = (l: Luck) => (l.tests ? ((l.passed - l.expected) / l.tests) * 100 : 0);
