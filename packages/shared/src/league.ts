// League play: what a league is, the log of a game played on the table, the
// highlights of a game played in the app, the report a result is made of, and
// the standings. All pure: the server stores, the web shows, this decides.
//
// A tabletop game is an append-only list of events typed in by its coaches (as
// the team ledger is for teams): striking one out is another event (`void`).
// The companion's state (step, half, turns, score…) is folded from them. An app
// match yields the same events from its own (`highlightsFromMatch`), so both
// kinds of game share one report and one page.

import { rulesOf, weatherFor, type Casualty, type Coach, type GameEvent as MatchEvent, type KickoffEvent, type RulesetId, type Weather } from '@bb/rules';
import type { Picks } from './inducements.js';
import type { FormatId, Team } from './ledger.js';
import type { Season } from './redraft.js';
import { LEAGUE_ENTRIES, type LeagueEntry, type TeamKind } from './enrol.js';
import { skillAccess, CATEGORY_NAME } from './skillAccess.js';
import { ELITE_SKILLS, learnableSkills, skillBarred, skillCategory, skillTable, type SkillCategory } from './skills.js';
import type { Finish, LeaguePhase, Playoffs } from './playoffs.js';

export type Side = Coach;
export const SIDES: Side[] = ['home', 'away'];
const otherSide = (s: Side): Side => (s === 'home' ? 'away' : 'home');

// ── leagues ─────────────────────────────────────────────────────────────

export interface SppValues { td: number; cas: number; comp: number; int: number; defl: number; ttm: number; mvp: number }
/**
 * How players improve: `spp` (the BB2025 rulebook: Star Player Points, spent on advancements) or `sevens`
 * (Spike! Journal 22: no SPP; after each game one player per team gains a random skill).
 */
export type Advancement = 'spp' | 'sevens';
export interface LeagueSettings {
    /** Which teams may sign up: freshly drafted, any drafted by the rules, or any at all. */
    entry: LeagueEntry;
    /** New teams wait for the commissioner's approval. */
    approveTeams: boolean;
    /**
     * Table games among strangers: each coach makes his own rolls, in order, and a result needs the other coach's
     * confirmation. Off (the default, among friends): anyone at the table logs anything, and "we agree" settles it.
     */
    strict: boolean;
    advancement: Advancement;
    points: { win: number; draw: number; loss: number };
    spp: SppValues;
}
export const DEFAULT_SETTINGS: LeagueSettings = {
    entry: 'rules',
    approveTeams: false,
    strict: false,
    advancement: 'spp',
    points: { win: 3, draw: 1, loss: 0 },
    // BB2025: no SPP for a deflection (kept at 0 so older logs still read)
    spp: { td: 3, cas: 2, comp: 1, int: 2, defl: 0, ttm: 1, mvp: 4 },
};
/** Settings as stored, with anything missing or out of range back to the defaults (Sevens leagues advance the Sevens way). */
export function leagueSettings(raw: unknown, ruleset?: RulesetId): LeagueSettings {
    const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<LeagueSettings>;
    const n = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 99 ? Math.floor(v) : d);
    const P = DEFAULT_SETTINGS.points, S = DEFAULT_SETTINGS.spp;
    return {
        entry: LEAGUE_ENTRIES.includes(r.entry as LeagueEntry) ? r.entry! : DEFAULT_SETTINGS.entry,
        approveTeams: typeof r.approveTeams === 'boolean' ? r.approveTeams : DEFAULT_SETTINGS.approveTeams,
        strict: typeof r.strict === 'boolean' ? r.strict : DEFAULT_SETTINGS.strict,
        advancement: r.advancement === 'spp' || r.advancement === 'sevens' ? r.advancement : ruleset === 'bb7' ? 'sevens' : 'spp',
        points: { win: n(r.points?.win, P.win), draw: n(r.points?.draw, P.draw), loss: n(r.points?.loss, P.loss) },
        spp: Object.fromEntries((Object.keys(S) as (keyof SppValues)[]).map(k => [k, n(r.spp?.[k], S[k])])) as unknown as SppValues,
    };
}

export type Role = 'commissioner' | 'coach';
export type GameMode = 'app' | 'table';
export type LeagueTeamStatus = 'pending' | 'active' | 'withdrawn';
export type ChallengeStatus = 'open' | 'accepted' | 'declined' | 'withdrawn' | 'expired' | 'cancelled';
/** An open challenge nobody answers lapses after this many days. */
export const CHALLENGE_DAYS = 14;
export type GameStatus = 'live' | 'submitted' | 'confirmed' | 'disputed';

export interface LeagueSummary {
    id: string; name: string; ruleset: RulesetId; created: number;
    commissioners: string[]; teams: number; coaches: number;
    /** Whether a code is needed to join. */
    closed: boolean;
    myRole: Role | null;
    /** The regular season, the play-offs, or finished (then archived, with its champion). */
    phase: LeaguePhase;
    champion: { teamId: string; name: string } | null;
}

export interface LeagueTeam {
    teamId: string; name: string; race: string; coach: string; colour: [number, number, number];
    tv: number; status: LeagueTeamStatus; joined: number;
    /** Coached by the computer. */
    bot?: true;
    kind: TeamKind;
    /** What the draft has against the league's rules, and what was changed by hand since. */
    notes: string[];
}
export interface LeagueChallenge {
    id: string; from: string; to: string; mode: GameMode; note: string | null;
    status: ChallengeStatus; created: number; answered: number | null; gameId: string | null;
}
/** A team's page: the leagues it plays in (with whom it may challenge there) and its games of every kind. */
export interface TeamPlay {
    leagues: {
        id: string; name: string; ruleset: RulesetId; phase: LeaguePhase; status: LeagueTeamStatus;
        /** The teams it may challenge there now (the regular season, both active): none otherwise. */
        opponents: { teamId: string; name: string; race: string; coach: string; bot?: true }[];
    }[];
    games: TeamGame[];
    /** Its season is over: it may be redrafted, on this budget. */
    redraft?: { format: FormatId; budget: number; season: Season };
    /** Redrafted, and nothing played since: it can be taken back. */
    redraftUndo?: true;
    /** Coached by the computer. */
    bot?: true;
}
export interface TeamGame {
    id: string; href: string;
    /** The league's name, "Friendly" or "Match". */
    where: string;
    opponent: { name: string; race: string; coach: string };
    /** Ours first. */
    score: [number, number];
    status: GameStatus | 'over';
    mode: GameMode; updated: number;
}

export interface LeagueGameSummary {
    id: string; mode: GameMode; home: string; away: string; status: GameStatus;
    matchId: string | null; score: [number, number]; created: number; updated: number;
    /** A play-off game: its fixture and name ("Semi-final"); `winner` (a team id) when penalties decided it. */
    playoff?: { fixture: string; name: string };
    winner?: string | null;
}
export interface LeagueView {
    league: LeagueSummary & { settings: LeagueSettings; code: string | null };
    members: { username: string; role: Role }[];
    teams: LeagueTeam[];
    challenges: LeagueChallenge[];
    games: LeagueGameSummary[];
    /** The regular season's table (play-off games don't count in it). */
    standings: Standing[];
    playoffs: Playoffs | null;
    finish: Finish | null;
}

// ── the log of a game ───────────────────────────────────────────────────

/** How a casualty came about: only a block (or a special action that knocks down) earns its SPP. */
export type CasHow = 'block' | 'foul' | 'crowd' | 'other';
export type Counter = 'reroll' | 'bribe' | 'apo' | 'veteran';
export const COUNTERS: Counter[] = ['reroll', 'bribe', 'apo', 'veteran'];
/** What a team has left, as the tokens on the dugout would show it. */
export interface TeamCounters {
    rerolls: number; rerollMax: number;
    /** Re-rolls gained for this drive only (Brilliant Coaching, Leader…): spent first, gone when the drive ends. */
    driveRerolls: number;
    bribes: number;
    apo: number;
    /** Sevens: the Veteran's once-a-game re-roll (null: the team has no Veteran). */
    veteran: boolean | null;
}
export type SkillPick = 'primary' | 'secondary';
/** Sevens: never learnt as an advancement. */
export const SEVENS_BANNED_SKILLS = ['Leader', 'Pro'];
/** Sevens: what a new skill adds to a player's value (Spike! Journal 22), given how many he had gained before. */
export const sevensSkillValue = (cat: SkillPick, before: number) =>
    cat === 'primary' ? (before ? 20_000 : 10_000) : (before ? 30_000 : 20_000);
/** What a new skill adds in Sevens: the table above, plus 10k for an Elite skill (Block, Dodge, Guard, Mighty Blow). */
export const sevensAdvanceValue = (cat: SkillPick, before: number, skill: string) =>
    sevensSkillValue(cat, before) + (ELITE_SKILLS.includes(skill) ? 10_000 : 0);

/**
 * Why this player can't gain this skill as a Primary or Secondary advancement (null when he can): it must be in one of
 * his position's categories of that kind, new to him, not barred by what he has or lacks, and (in Sevens) not Leader or Pro.
 */
export function advanceError(team: Team, pid: string | undefined, skill: string, pick: SkillPick, sevens = true): string | null {
    const p = team.players.find(x => x.pid === pid);
    if (!p) return 'Pick a player of the team.';
    const k = skill.trim();
    if (!learnableSkills().includes(k)) return `${k} is not in the skill tables.`;
    if (sevens && SEVENS_BANNED_SKILLS.includes(k)) return `No player may learn ${k} in Sevens.`;
    if (p.skills.includes(k)) return `${p.name} already has ${k}.`;
    const barred = skillBarred(k, p.skills);
    if (barred) return barred;
    const a = skillAccess(team.race, p.position);
    const cats = pick === 'primary' ? a.primary : a.secondary;
    const cat = skillCategory(k);
    if ((a.primary.length || a.secondary.length) && !cats.includes(cat as never))
        return `${k} is a${cat === 'agility' ? 'n' : ''} ${CATEGORY_NAME[cat as keyof typeof CATEGORY_NAME] ?? cat} skill: not one of ${p.position}'s ${pick === 'primary' ? 'Primary' : 'Secondary'} categories.`;
    return null;
}

/** Sevens: a player kept after an offer costs 15k more. */
export const SEVENS_DRAFT_RAISE = 15_000;
/** Sevens: dedicated fans stay between 1 and 5. */
export const SEVENS_MAX_FANS = 5;

/**
 * One thing that happened in a game. `side` is the team that did it (scored, caused the casualty, threw…);
 * players are team player ids (`p3`), with `name` kept for players who aren't on the roster (journeymen).
 */
export type TableEvent =
    | { k: 'fans'; side: Side; d3: number; dedicated: number; app?: true }
    | { k: 'weather'; dice: [number, number]; app?: true }
    | { k: 'toss'; kicking: Side }
    | { k: 'kickoff'; dice: [number, number]; app?: true }
    | { k: 'endTurn' }
    | { k: 'td'; side: Side; player?: string; name?: string }
    | { k: 'cas'; side: Side; player?: string; name?: string; victim?: string; victimName?: string; result: Casualty; how: CasHow;
        /** The apothecary patched him up: the casualty counts for whoever caused it, but he is none the worse. */
        saved?: true }
    | { k: 'completion' | 'interception' | 'deflection' | 'ttm'; side: Side; player?: string; name?: string }
    | { k: 'ko'; side: Side; victim?: string; victimName?: string }
    | { k: 'sentOff'; side: Side; player?: string; name?: string }
    | { k: 'note'; text: string; side?: Side; dice?: number[] }
    | { k: 'mvp'; side: Side; player?: string; name?: string }
    | { k: 'postFans'; side: Side; die: number; app?: true }
    /**
     * Sevens: the player who gained a skill after the game. A Primary names the three skills picked and the D3 that chose
     * one; a Secondary is one of the two skills of the team's last `skillRoll`.
     */
    | { k: 'advance'; side: Side; player?: string; name?: string; skill: string; cat: SkillPick; options?: string[]; d3?: number; app?: true }
    /**
     * Sevens, a Primary skill: one of the three the D3 will pick from. The first names the player and the category too;
     * the coach names the first and the third, his opponent the second.
     */
    | { k: 'advancePick'; side: Side; player: string; name?: string; category: string; skill: string }
    /** A player picked at random by the app (the Sevens Secondary skill goes to a random player). */
    | { k: 'randomPlayer'; side: Side; player: string; name?: string; app: true }
    /** Two skills rolled on a category's table (2D6 each, re-rolling ones he can't take); he keeps one. */
    | { k: 'skillRoll'; side: Side; player: string; name?: string; category: string; dice: number[]; options: string[]; app?: true }
    /**
     * Sevens: the D6 for a player with new skills. At or under his new skills he has an offer: `kept` says whether the
     * team paid him to stay (missing until the coach decides, with a `keep` event).
     */
    | { k: 'drafted'; side: Side; player?: string; name?: string; die: number; skills: number; kept?: boolean; app?: true }
    | { k: 'keep'; side: Side; player: string; kept: boolean }
    /** The tokens beside the pitch: a team spends or gains a re-roll (a gained one lasts the drive), a Bribe, an apothecary, its Veteran's re-roll. */
    | { k: 'use' | 'gain'; side: Side; what: Counter }
    /** The game is over (whatever the turn marker says). A drawn play-off game goes on to extra time, then penalties. */
    | { k: 'fullTime' }
    /** A play-off game still level after extra time: five roll-offs (ties rolled again), the most won wins (BB2025 p.83). */
    | { k: 'penalties'; rolls: [number, number][]; winner: Side; app?: true }
    | { k: 'concede'; side: Side }
    | { k: 'void'; ref: number }
    /** A correction: entry `ref` now reads `body` (same kind, or a KO turned casualty and back). */
    | { k: 'fix'; ref: number; body: TableEvent }
    /** Fix the clock by hand: the half, and the turn each team is on. */
    | { k: 'clock'; half: number; turns: Record<Side, number>; acting: Side | null };

/** An event as stored: numbered, with who typed it in, and the half and turn when it happened. */
export interface LoggedEvent { id: number; author: string; at: number; body: TableEvent; half?: number; turn?: number;
    /** From an app match: which of the match's events it tells of (its index), so the replay can go there. */
    ev?: number }

const PLAYER_KINDS = new Set(['td', 'completion', 'interception', 'deflection', 'ttm', 'sentOff', 'mvp']);
const RESULTS: Casualty[] = ['bh', 'sh', 'si', 'li', 'dead'];
const HOWS: CasHow[] = ['block', 'foul', 'crowd', 'other'];
const die = (n: unknown, sides = 6) => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= sides;
const side = (s: unknown): s is Side => s === 'home' || s === 'away';
const pid = (p: unknown) => p === undefined || (typeof p === 'string' && /^[\w-]{1,24}$/.test(p));
const nm = (s: unknown) => s === undefined || (typeof s === 'string' && s.length <= 60);

/** Why an event can't go in the log (null when it can). Shape only: the server checks who may add it. */
export function validTableEvent(b: unknown): string | null {
    if (!b || typeof b !== 'object') return 'No event.';
    const e = b as Record<string, unknown>;
    if (e.cid !== undefined && !(typeof e.cid === 'string' && /^[\w-]{6,40}$/.test(e.cid))) return 'Bad id.';
    switch (e.k) {
        case 'use': case 'gain': return side(e.side) && COUNTERS.includes(e.what as Counter) ? null : 'Which team, and what?';
        case 'fullTime': return null;
        case 'penalties': {
            const r = e.rolls;
            if (!Array.isArray(r) || r.length !== 5 || !r.every(x => Array.isArray(x) && x.length === 2 && die(x[0]) && die(x[1]) && x[0] !== x[1])) return 'Five roll-offs, ties rolled again.';
            return e.winner === penaltyWinner(r as [number, number][]) ? null : 'The coach who won the most roll-offs wins.';
        }
        case 'fans': return side(e.side) && die(e.d3, 3) && Number.isInteger(e.dedicated) && (e.dedicated as number) >= 0 && (e.dedicated as number) <= 20 ? null : 'Fans: a D3 and the dedicated fans.';
        case 'weather': case 'kickoff': return Array.isArray(e.dice) && e.dice.length === 2 && e.dice.every(d => die(d)) ? null : 'Two D6, please.';
        case 'toss': return side(e.kicking) ? null : 'Who kicks?';
        case 'endTurn': return null;
        case 'cas':
            if (!side(e.side) || !RESULTS.includes(e.result as Casualty) || !HOWS.includes(e.how as CasHow)) return 'A casualty needs a team, a result and how.';
            if (e.saved !== undefined && e.saved !== true) return 'Saved or not?';
            return pid(e.player) && pid(e.victim) && nm(e.name) && nm(e.victimName) ? null : 'Unknown player.';
        case 'ko': return side(e.side) && pid(e.victim) && nm(e.victimName) ? null : 'Who was knocked out?';
        case 'note': return typeof e.text === 'string' && e.text.trim().length > 0 && e.text.length <= 200 && (e.side === undefined || side(e.side))
            && (e.dice === undefined || (Array.isArray(e.dice) && e.dice.length <= 6 && e.dice.every(d => die(d, 20)))) ? null : 'A note of 1 to 200 characters.';
        case 'postFans': return side(e.side) && die(e.die) ? null : 'One D6.';
        case 'advance':
            if (!side(e.side) || !pid(e.player) || !nm(e.name) || (e.cat !== 'primary' && e.cat !== 'secondary')) return 'Which player, and Primary or Secondary?';
            if (typeof e.skill !== 'string' || !e.skill.trim() || e.skill.length > 40) return 'Which skill?';
            if (e.options !== undefined && !(Array.isArray(e.options) && e.options.length >= 1 && e.options.length <= 3 && e.options.every(o => typeof o === 'string' && o.length <= 40))) return 'Up to three skills to pick from.';
            if (e.d3 !== undefined && !die(e.d3, 3)) return 'A D3.';
            return SEVENS_BANNED_SKILLS.includes(e.skill.trim()) ? `No player may learn ${e.skill.trim()} in Sevens.` : null;
        case 'advancePick': return side(e.side) && typeof e.player === 'string' && pid(e.player) && nm(e.name) && typeof e.category === 'string' && e.category.length <= 20
            && typeof e.skill === 'string' && !!e.skill.trim() && e.skill.length <= 40 ? null : 'Which player, and which skill?';
        case 'drafted': return side(e.side) && pid(e.player) && nm(e.name) && die(e.die) && Number.isInteger(e.skills) && (e.skills as number) >= 1 && (e.skills as number) <= 20
            && (e.kept === undefined || typeof e.kept === 'boolean') ? null : 'A D6 and his number of new skills.';
        case 'keep': return side(e.side) && typeof e.player === 'string' && pid(e.player) && typeof e.kept === 'boolean' ? null : 'Keep him or not?';
        case 'randomPlayer': return side(e.side) && typeof e.player === 'string' && pid(e.player) && nm(e.name) ? null : 'Which player?';
        case 'skillRoll': return side(e.side) && typeof e.player === 'string' && pid(e.player) && nm(e.name) && typeof e.category === 'string'
            && Array.isArray(e.dice) && e.dice.length === 4 && e.dice.every(x => die(x)) && Array.isArray(e.options) && e.options.length >= 1 && e.options.length <= 2
            && e.options.every(o => typeof o === 'string' && o.length <= 40) ? null : 'Four D6 and the skills they give.';
        case 'concede': return side(e.side) ? null : 'Who concedes?';
        case 'void': return Number.isInteger(e.ref) ? null : 'Strike which event?';
        case 'fix': {
            if (!Number.isInteger(e.ref)) return 'Correct which entry?';
            const b = e.body as Record<string, unknown> | undefined;
            if (!b || !FIXABLE.has(b.k as TableEvent['k'])) return 'That entry can’t be corrected: strike it and log it again.';
            return validTableEvent(b);
        }
        case 'clock': {
            const t = e.turns as Record<string, unknown> | undefined;
            return Number.isInteger(e.half) && (e.half as number) >= 1 && (e.half as number) <= 3 && t && SIDES.every(s => Number.isInteger(t[s]) && (t[s] as number) >= 0 && (t[s] as number) <= 16)
                && (e.acting === null || side(e.acting)) ? null : 'A half and two turn counts.';
        }
        default:
            if (typeof e.k === 'string' && PLAYER_KINDS.has(e.k)) return side(e.side) && pid(e.player) && nm(e.name) ? null : 'Which team and player?';
            return 'Unknown event.';
    }
}

/**
 * Which entries are struck out, and by which `void`. A `void` can itself be struck (that restores what it struck),
 * so the log is read from the end: a later word always wins.
 */
export function struckBy<T extends { id: number; body: TableEvent }>(log: T[]): Map<number, number> {
    const struck = new Map<number, number>();
    for (let i = log.length - 1; i >= 0; i--) {
        const e = log[i]!;
        if (struck.has(e.id)) continue;
        if (e.body.k === 'void' && !struck.has(e.body.ref)) struck.set(e.body.ref, e.id);
    }
    return struck;
}

/** Kinds an entry can be corrected to (keeping its place in the game); the rest are struck and logged again. */
export const FIXABLE = new Set<TableEvent['k']>(['td', 'cas', 'ko', 'completion', 'interception', 'deflection', 'ttm', 'sentOff', 'note', 'mvp', 'fans', 'weather', 'kickoff', 'postFans', 'toss']);

/**
 * The events still standing: not struck out, and as last corrected (a `fix` replaces an entry's content but keeps
 * its place, its time and its id; the latest standing fix wins).
 */
export function standing<T extends { id: number; body: TableEvent }>(log: T[]): (T & { fixed?: true })[] {
    const struck = struckBy(log);
    const fixed = new Map<number, TableEvent>();
    for (let i = log.length - 1; i >= 0; i--) {
        const e = log[i]!;
        if (e.body.k === 'fix' && !struck.has(e.id) && !fixed.has(e.body.ref)) fixed.set(e.body.ref, e.body.body);
    }
    return log.filter(e => e.body.k !== 'void' && e.body.k !== 'fix' && !struck.has(e.id))
        .map(e => (fixed.has(e.id) ? { ...e, body: fixed.get(e.id)!, fixed: true as const } : e));
}

/** The skills named so far for a team's Primary advancement (Sevens), or null when none is. */
export interface NamedSkills { player: string; name: string; category: string; options: string[]; last: number }
export function namedSkills(log: LoggedEvent[], s: Side): NamedSkills | null {
    let n: NamedSkills | null = null;
    for (const e of standing(log)) {
        const b = e.body;
        if (b.k !== 'advancePick' || b.side !== s) continue;
        if (!n) n = { player: b.player, name: b.name ?? b.player, category: b.category, options: [b.skill], last: e.id };
        else if (b.player === n.player) { n.options.push(b.skill); n.last = e.id; }
    }
    return n;
}
/** What may still be named for him in this category, and how many are to be named in all (three, or what is left). */
export function nameable(t: Team, player: string, category: string): { left: string[]; need: number } {
    const all = skillAccess(t.race, t.players.find(p => p.pid === player)?.position ?? '').primary.includes(category as never)
        ? skillTable(category as Exclude<SkillCategory, 'trait'>).filter(k => !advanceError(t, player, k, 'primary', true)) : [];
    return { left: all, need: Math.min(3, all.length) };
}
/** Whose pick it is: the second of the three is the opponent's. */
export const namer = (s: Side, named: number): Side => (named === 1 ? otherSide(s) : s);

/** Who wins a penalty shoot-out: the coach who won the most of its five roll-offs. */
export const penaltyWinner = (rolls: [number, number][]): Side => (rolls.filter(([h, a]) => h > a).length * 2 > rolls.length ? 'home' : 'away');

// ── the companion: where the game is ────────────────────────────────────

export type Step =
    | 'fans' | 'weather' | 'pregame' | 'toss'       // pre-game
    | 'kickoff'                                      // set up, kick, roll on the kick-off table
    | 'play'                                         // turns
    | 'halfTime'
    | 'extraTime' | 'penalties'                      // a play-off game level at full time, then after extra time
    | 'postgame' | 'done';

export interface TableState {
    step: Step;
    half: number;                       // 1, 2 (3 after full time; extra time is played with `extra` set, half still 2)
    /** A play-off game: it must have a winner (extra time, then penalties). */
    mustWin: boolean;
    /** Extra time is being (or has been) played. */
    extra: boolean;
    /** Who won the penalty shoot-out. */
    shootout: Side | null;
    turns: Record<Side, number>;        // the turn each team is on this half (0 = not started)
    acting: Side | null;                // whose turn it is
    kicking: Side | null;               // who kicks this drive
    firstKicker: Side | null;           // who kicked the first half
    score: Record<Side, number>;
    weather: Weather | null;
    fanFactor: Partial<Record<Side, number>>;
    kickoff: KickoffEvent | null;       // this drive's kick-off event
    /** Changing Weather: the weather is to be rolled again. */
    weatherDue: boolean;
    conceded: Side | null;
    mvp: Partial<Record<Side, true>>;
    advanced: Partial<Record<Side, true>>;
    postFans: Partial<Record<Side, number>>;
    turnsPerHalf: number;
    counters: Record<Side, TeamCounters>;
}

/** What the counters start from: the team as it stood at kick-off. */
export type CounterTeam = Pick<Team, 'rerolls' | 'apothecary'> & { players: { veteran?: boolean }[] };

const KICKOFF: Record<number, KickoffEvent> = {
    2: 'Get the Ref', 3: 'Time-Out', 4: 'Solid Defence', 5: 'High Kick', 6: 'Cheering Fans', 7: 'Brilliant Coaching',
    8: 'Changing Weather', 9: 'Quick Snap', 10: 'Charge!', 11: 'Dodgy Snack', 12: 'Pitch Invasion',
};
/** The kick-off table (a 4 is Alert Defence in Sevens). */
export const kickoffFor = (ruleset: RulesetId, total: number): KickoffEvent =>
    total === 4 ? rulesOf({ ruleset }).kickoff.four : KICKOFF[Math.max(2, Math.min(12, total))]!;
export { weatherFor };

/**
 * Fold the log into the companion's state. Each event also gets the half and turn it happened in (`stamp`), so the
 * timeline can show them. Drives: the receiving team acts first; turns alternate; a touchdown ends the drive and the
 * scorer kicks next; when both teams have had their turns the half ends; the team that received first kicks the second half.
 */
export function tableState(log: LoggedEvent[], ruleset: RulesetId, teams?: Partial<Record<Side, CounterTeam>>, opts: { mustWin?: boolean } = {}): TableState & { stamped: LoggedEvent[] } {
    const tph = rulesOf({ ruleset }).turnsPerHalf;
    const counters = (t?: CounterTeam): TeamCounters => ({
        rerolls: t?.rerolls ?? 0, rerollMax: t?.rerolls ?? 0, driveRerolls: 0, bribes: 0, apo: t?.apothecary ? 1 : 0,
        veteran: t?.players.some(p => p.veteran) ? true : null,
    });
    const s: TableState = {
        step: 'fans', half: 1, mustWin: !!opts.mustWin, extra: false, shootout: null, turns: { home: 0, away: 0 }, acting: null, kicking: null, firstKicker: null,
        score: { home: 0, away: 0 }, weather: null, fanFactor: {}, kickoff: null, weatherDue: false, conceded: null, mvp: {}, advanced: {}, postFans: {}, turnsPerHalf: tph,
        counters: { home: counters(teams?.home), away: counters(teams?.away) },
    };
    const endOfDrive = () => { for (const x of SIDES) s.counters[x].driveRerolls = 0; };
    const halfOver = () => s.turns.home >= tph && s.turns.away >= tph;
    const endDrive = (nextKicker: Side) => {
        s.acting = null; s.kickoff = null; endOfDrive();
        if (halfOver()) { endHalf(); return; }
        s.kicking = nextKicker; s.step = 'kickoff';
    };
    // the end of the game, or (a play-off game still level) extra time, then penalties
    const fullTime = () => {
        s.acting = null; s.kickoff = null; endOfDrive();
        if (s.mustWin && !s.conceded && s.score.home === s.score.away && !s.shootout) {
            // extra time: one more period; the coaches roll off for the kick; re-rolls are not replenished
            if (!s.extra) { s.extra = true; s.half = 2; s.turns = { home: 0, away: 0 }; s.kicking = null; s.step = 'extraTime'; return; }
            s.step = 'penalties'; return;
        }
        s.half = 3; s.step = 'postgame';
    };
    const endHalf = () => {
        s.acting = null; s.kickoff = null; endOfDrive();
        if (s.half >= 2) { fullTime(); return; }
        s.half = 2; s.turns = { home: 0, away: 0 };
        for (const x of SIDES) s.counters[x].rerolls = s.counters[x].rerollMax;   // re-rolls come back at half time
        s.kicking = s.firstKicker ? otherSide(s.firstKicker) : null;
        s.step = 'halfTime';
    };
    const stamped: LoggedEvent[] = [];
    for (const ev of standing(log)) {
        const b = ev.body;
        stamped.push({ ...ev, half: s.extra && s.half < 3 ? 3 : Math.min(s.half, 2), turn: s.acting ? s.turns[s.acting] : 0 });
        switch (b.k) {
            case 'fans':
                s.fanFactor[b.side] = b.d3 + b.dedicated;
                if (s.fanFactor.home !== undefined && s.fanFactor.away !== undefined && s.step === 'fans') s.step = 'weather';
                break;
            case 'weather':
                s.weather = weatherFor(b.dice[0] + b.dice[1]);
                s.weatherDue = false;
                if (s.step === 'fans' || s.step === 'weather') s.step = 'pregame';
                break;
            case 'toss':
                if (s.extra) { s.kicking = b.kicking; if (s.step === 'extraTime') s.step = 'kickoff'; break; }
                s.firstKicker = b.kicking; s.kicking = b.kicking;
                if (s.half === 1 && s.turns.home === 0 && s.turns.away === 0) s.step = 'kickoff';
                break;
            case 'kickoff': {
                const ev2 = kickoffFor(ruleset, b.dice[0] + b.dice[1]);
                s.kickoff = ev2;
                s.weatherDue = ev2 === 'Changing Weather';
                if (ev2 === 'Get the Ref') for (const x of SIDES) s.counters[x].bribes += 1;
                if (s.step !== 'play' && s.step !== 'postgame' && s.step !== 'done') {   // whatever was or wasn't logged before
                    s.step = 'play';
                    const recv = s.kicking ? otherSide(s.kicking) : 'home';
                    s.acting = recv;
                    s.turns[recv] += 1;
                }
                break;
            }
            case 'endTurn': {
                if (s.step === 'postgame' || s.step === 'done') break;
                if (s.step !== 'play' || !s.acting) {
                    // the turn marker moved before (or without) a kick-off being logged: the receiving team starts
                    const recv = s.kicking ? otherSide(s.kicking) : 'home';
                    s.step = 'play'; s.acting = recv; s.turns[recv] += 1;
                    break;
                }
                const next = otherSide(s.acting);
                if (s.turns[next] >= tph && s.turns[s.acting] >= tph) { endHalf(); break; }
                if (s.turns[next] >= tph) { s.turns[s.acting] += 1; break; }   // only one side has turns left
                s.acting = next; s.turns[next] += 1;
                break;
            }
            case 'td':
                s.score[b.side] += 1;
                if (s.step === 'play') endDrive(b.side);
                break;
            case 'mvp': s.mvp[b.side] = true; break;
            case 'use': {
                const c = s.counters[b.side];
                if (b.what === 'reroll') { if (c.driveRerolls > 0) c.driveRerolls -= 1; else c.rerolls = Math.max(0, c.rerolls - 1); }
                else if (b.what === 'bribe') c.bribes = Math.max(0, c.bribes - 1);
                else if (b.what === 'apo') c.apo = Math.max(0, c.apo - 1);
                else if (c.veteran !== null) c.veteran = false;
                break;
            }
            case 'gain': {
                const c = s.counters[b.side];
                if (b.what === 'reroll') c.driveRerolls += 1;
                else if (b.what === 'bribe') c.bribes += 1;
                else if (b.what === 'apo') c.apo += 1;
                else c.veteran = true;
                break;
            }
            case 'fullTime': if (s.step !== 'postgame' && s.step !== 'done') fullTime(); break;
            case 'penalties': s.shootout = b.winner; if (s.step !== 'done') { s.half = 3; s.step = 'postgame'; } break;
            case 'advance': s.advanced[b.side] = true; break;
            case 'postFans': s.postFans[b.side] = b.die; break;
            case 'concede':
                s.conceded = b.side; s.acting = null; s.half = 3; s.step = 'postgame';
                break;
            case 'clock':
                // markers moved by hand; into another half, the drive and its kick-off are over
                if (b.half !== s.half) { s.kickoff = null; endOfDrive(); }
                s.half = b.half; s.turns = { ...b.turns }; s.acting = b.acting;
                s.step = b.half >= 3 ? 'postgame' : b.acting ? 'play' : 'kickoff';
                break;
            default: break;
        }
    }
    if (s.step === 'postgame' && (SIDES.every(x => s.mvp[x]) || SIDES.every(x => s.advanced[x])) && SIDES.every(x => s.postFans[x] !== undefined)) s.step = 'done';
    return { ...s, stamped };
}

// ── who logs what, and when ─────────────────────────────────────────────

/** Events whose dice the app may roll on the server (`roll: true` in the request). */
export const ROLLABLE = new Set<TableEvent['k']>(['fans', 'weather', 'kickoff', 'postFans', 'drafted', 'randomPlayer', 'skillRoll', 'advance', 'penalties']);

/**
 * Whose coach may log this event now (a side, or `either`), or why it can't go in at all. Each roll belongs to one
 * coach: a team's own rolls to its coach; the weather to the home coach (after Changing Weather, the kicking coach);
 * the kick-off to the kicking coach; the end of a turn to the coach whose turn it is. What happened on the pitch
 * (a touchdown, a casualty, a note) either coach may log. `state` is null for an app game (only its post-game is
 * logged here); `log` is the game's own log, for what was done once already.
 */
export function mayLog(b: TableEvent, state: TableState | null, log: LoggedEvent[], over = true, strict = true): { by: Side | 'either' } | { error: string } {
    const live = standing(log);
    if (b.k === 'penalties' && (!state || state.step !== 'penalties')) return { error: 'Penalties come after a drawn extra time.' };
    if (b.k === 'toss' && state?.step === 'extraTime') return { by: 'either' };   // the roll-off for extra time
    if (b.k === 'advancePick') {
        if (state ? state.step !== 'postgame' && state.step !== 'done' : !over) return { error: 'That comes after the game.' };
        if (live.some(e => e.body.k === 'advance' && e.body.side === b.side)) return { error: 'That team has had its new skill for this game.' };
        // on the table, among friends, one phone may do for both
        return state && !strict ? { by: 'either' } : { by: namer(b.side, namedSkills(log, b.side)?.options.length ?? 0) };
    }
    // in the app each coach sits at his own screen: a team's new skill and its offers are its own coach's business
    if (!state && over && !strict && (b.k === 'advance' || b.k === 'randomPlayer' || b.k === 'skillRoll' || b.k === 'drafted' || b.k === 'keep')) return mayLog(b, state, log, over, true);
    if (!strict && (state || over)) {
        // among friends: anyone, any order; only what would make the result wrong is refused
        const once = (k: TableEvent['k'], s: Side, extra?: (e: TableEvent) => boolean) =>
            live.some(e => e.body.k === k && 'side' in e.body && e.body.side === s && (!extra || extra(e.body)));
        if ((b.k === 'advance' || b.k === 'randomPlayer' || b.k === 'skillRoll') && once('advance', b.side)) return { error: 'That team has had its new skill for this game.' };
        if (b.k === 'drafted' && once('drafted', b.side, e => e.k === 'drafted' && e.player === b.player)) return { error: 'He has been rolled for.' };
        if (b.k === 'keep' && !live.some(e => e.body.k === 'drafted' && e.body.side === b.side && e.body.player === b.player && e.body.die <= e.body.skills && e.body.kept === undefined)) return { error: 'No offer waits for him.' };
        return { by: 'either' };
    }
    const post = state ? state.step === 'postgame' || state.step === 'done' : over;
    const once = (k: TableEvent['k'], s: Side, extra?: (e: TableEvent) => boolean) =>
        live.some(e => e.body.k === k && 'side' in e.body && e.body.side === s && (!extra || extra(e.body)));
    const no = (error: string) => ({ error });
    switch (b.k) {
        case 'fans':
            if (once('fans', b.side)) return no('That team’s fan factor is in.');
            if (state && state.step !== 'fans' && !post) return no('The fans are rolled before the weather.');
            return { by: b.side };
        case 'weather':
            if (!state) return no('The referee rolls the weather in an app match.');
            if (state.step === 'weather') return { by: 'home' };
            if (state.weatherDue && state.kicking) return { by: state.kicking };
            return no(state.weather ? 'The weather has been rolled.' : 'Roll the fans first.');
        case 'toss':
            if (!state || state.step !== 'pregame') return no('The toss comes before the first kick-off.');
            return { by: 'home' };
        case 'kickoff':
            if (!state || (state.step !== 'kickoff' && state.step !== 'halfTime' && state.step !== 'extraTime')) return no('No kick-off is due.');
            return { by: state.kicking ?? 'home' };
        case 'endTurn':
            if (!state || state.step !== 'play' || !state.acting) return no('No turn is being played.');
            return { by: state.acting };
        case 'concede':
            if (post) return no('The game is over.');
            return { by: b.side };
        case 'postFans': case 'mvp':
            if (!post) return no('That comes after the game.');
            if (once(b.k, b.side)) return no('Already done for that team.');
            return { by: b.side };
        case 'randomPlayer': case 'skillRoll': case 'advance':
            if (!post) return no('That comes after the game.');
            if (once('advance', b.side)) return no('That team has had its new skill for this game.');
            return { by: b.side };
        case 'drafted':
            if (!post) return no('That comes after the game.');
            if (once('drafted', b.side, e => e.k === 'drafted' && e.player === b.player)) return no('He has been rolled for.');
            return { by: b.side };
        case 'keep': {
            const offer = live.find(e => e.body.k === 'drafted' && e.body.side === b.side && e.body.player === b.player && e.body.die <= e.body.skills && e.body.kept === undefined);
            if (!offer || once('keep', b.side, e => e.k === 'keep' && e.player === b.player)) return no('No offer waits for him.');
            return { by: b.side };
        }
        default: return { by: 'either' };
    }
}

// ── highlights from an app match ────────────────────────────────────────

/**
 * The events of an app match, as the table log would have them. `pids` maps the match's player ids (`h1`…) to the
 * team's player ids (`p4`…); journeymen and others not in it keep only their name.
 */
export function highlightsFromMatch(events: MatchEvent[], names: Record<string, string>, pids: Record<string, string>): LoggedEvent[] {
    const out: LoggedEvent[] = [];
    let half = 1, turn = 0;
    let lastHit = null as { by: string | null; how: CasHow } | null;
    let pass = null as { player: string; side: Side } | null;
    const sideOf = (id: string): Side => (id.startsWith('a') ? 'away' : 'home');
    const who = (id: string | null | undefined) => (id ? { ...(pids[id] ? { player: pids[id] } : {}), name: names[id] ?? id } : {});
    const vic = (id: string) => ({ ...(pids[id] ? { victim: pids[id] } : {}), victimName: names[id] ?? id });
    let ev = -1;
    const push = (body: TableEvent) => out.push({ id: out.length + 1, author: 'the referee', at: 0, body, half: Math.min(half, 3), turn, ev });
    for (const e of events) {
        ev += 1;
        switch (e.e) {
            case 'turnStart': half = e.half; turn = e.turn; break;
            case 'halfTime': half = 2; turn = 0; break;       // the kick-off that follows is the second half's
            case 'weather': push({ k: 'note', text: `Weather: ${e.weather}.` }); break;
            case 'kickoffEvent': push({ k: 'note', text: `Kick-off: ${e.event}.`, dice: [...e.dice] }); break;
            case 'knockedDown': lastHit = { by: e.by, how: e.by ? 'block' : 'other' }; break;
            case 'foul': lastHit = { by: e.player, how: 'foul' }; break;
            case 'saw': lastHit = { by: e.ok ? e.player : null, how: 'other' }; break;
            case 'stab': lastHit = { by: e.player, how: 'other' }; break;
            case 'vomit': lastHit = { by: e.ok ? e.player : null, how: 'other' }; break;
            case 'explosion': lastHit = { by: null, how: 'other' }; break;
            case 'skill': if (e.skill === 'Violent Innovator') lastHit = { by: e.player, how: 'block' }; break;   // the casualty counts as his
            case 'bite': lastHit = { by: null, how: 'other' }; break;
            case 'push': if (e.to === null) lastHit = { by: null, how: 'crowd' }; break;
            case 'injury':
                if (e.crowd) lastHit = { by: lastHit?.by ?? null, how: 'crowd' };
                if (e.result === 'ko') push({ k: 'ko', side: lastHit?.by ? sideOf(lastHit.by) : otherSide(sideOf(e.player)), ...vic(e.player) });
                break;
            case 'casualty': {
                const by = lastHit?.by ?? null;
                const how: CasHow = lastHit?.how === 'block' && by ? 'block' : lastHit?.how ?? 'other';
                push({ k: 'cas', side: by ? sideOf(by) : otherSide(sideOf(e.player)), ...(how === 'block' || how === 'foul' ? who(by) : {}), ...vic(e.player), result: e.result, how });
                break;
            }
            case 'apothecary': {
                // what he made of the casualty: back to the reserves (none the worse), or a lesser injury
                const c = e.result === 'cas' ? [...out].reverse().find(x => x.body.k === 'cas' && x.body.victimName === (names[e.player] ?? e.player) && x.body.victim === pids[e.player])?.body : undefined;
                if (c?.k !== 'cas') break;
                if (!e.now || e.now === 'reserve' || e.now === 'stunned') c.saved = true; else c.result = e.now;
                break;
            }
            case 'touchdown': push({ k: 'td', side: e.coach, ...who(e.player) }); break;
            case 'pass': pass = e.result === 'accurate' ? { player: e.player, side: sideOf(e.player) } : null; break;   // BB2025: a completion is an accurate pass caught before it bounces
            case 'intercept':
                if (e.ok) { push({ k: 'interception', side: sideOf(e.player), ...who(e.player) }); pass = null; }
                break;
            case 'catch':
                if (pass && sideOf(e.player) === pass.side && e.player !== pass.player) push({ k: 'completion', side: pass.side, ...who(pass.player) });
                pass = null;
                break;
            case 'ballLands': case 'ballBounce': pass = null; break;
            case 'throwMate': if (e.result === 'superb') push({ k: 'ttm', side: sideOf(e.player), ...who(e.player) }); break;
            case 'sentOff': push({ k: 'sentOff', side: sideOf(e.player), ...who(e.player) }); break;
            case 'roll':
                // Nuffle moments: a 2+ failed, or a 6 needed and made
                if (!e.ok && e.die === 1 && e.target - e.mod <= 2) push({ k: 'note', side: sideOf(e.player), text: `${names[e.player] ?? e.player} failed a 2+ ${e.test}.`, dice: [e.die] });
                else if (e.ok && e.target - e.mod >= 6 && e.die === 6) push({ k: 'note', side: sideOf(e.player), text: `${names[e.player] ?? e.player} made a 6+ ${e.test}!`, dice: [e.die] });
                break;
            case 'conceded': push({ k: 'concede', side: e.coach }); break;
            case 'extraTime': half = 3; turn = 0; push({ k: 'note', text: 'All square at full time: extra time.' }); break;
            case 'penalties': push({ k: 'penalties', rolls: e.rolls.map(([h, a]) => [h, a] as [number, number]), winner: e.winner, app: true }); break;
            default: break;
        }
        if (e.e === 'turnEnd') lastHit = null;
    }
    return out;
}

// ── the report ──────────────────────────────────────────────────────────

export interface PlayerSpp { name: string; td: number; cas: number; comp: number; int: number; defl: number; ttm: number; mvp: number; spp: number }
export interface Injury { side: Side; player?: string; name: string; result: Casualty; /** Who did it: his name, and his id if he is on the roster. */ by?: string; byPlayer?: string }
export interface GameReport {
    score: Record<Side, number>;
    cas: Record<Side, number>;              // casualties caused (any way)
    spp: Record<Side, Record<string, PlayerSpp>>;   // by team player id (or `?name` for players off the roster)
    injuries: Injury[];
    mvp: Partial<Record<Side, string>>;     // names
    conceded: Side | null;
    /** By the score; a play-off game level after extra time goes to whoever won the penalties. */
    winner: Side | null;
    penalties?: { rolls: [number, number][]; winner: Side };
    fanFactor: Partial<Record<Side, number>>;
    /** 10k × (fan attendance / 2 + own TDs), rounded down to 10k; none for a team that conceded. */
    winnings: Record<Side, number> | null;
    /** +1, −1 or 0 per team, once both post-game D6 are in. */
    dedicatedFans: Partial<Record<Side, number>>;
    /** Sevens: the skills gained after the game, and the players who had an offer. */
    advances: { side: Side; player?: string; name: string; skill: string; cat: SkillPick }[];
    drafted: { side: Side; player?: string; name: string; die: number; skills: number; offer: boolean; kept: boolean; pending?: true }[];
}

export function buildReport(log: LoggedEvent[], settings: LeagueSettings, dedicated: Partial<Record<Side, number>> = {}): GameReport {
    const sevens = settings.advancement === 'sevens';
    const evs = standing(log).map(e => e.body);
    const r: GameReport = {
        score: { home: 0, away: 0 }, cas: { home: 0, away: 0 }, spp: { home: {}, away: {} }, injuries: [], mvp: {},
        conceded: null, winner: null, fanFactor: {}, winnings: null, dedicatedFans: {}, advances: [], drafted: [],
    };
    // Sevens players earn no SPP: the tally of what they did stays, at no points
    const V = sevens ? { td: 0, cas: 0, comp: 0, int: 0, defl: 0, ttm: 0, mvp: 0 } : settings.spp;
    const add = (s: Side, player: string | undefined, name: string | undefined, key: keyof Omit<PlayerSpp, 'name' | 'spp'>, pts: number) => {
        if (!player && !name) return;
        const k = player ?? `?${name}`;
        const p = (r.spp[s][k] ??= { name: name ?? player!, td: 0, cas: 0, comp: 0, int: 0, defl: 0, ttm: 0, mvp: 0, spp: 0 });
        if (name) p.name = name;
        p[key] += 1; p.spp += pts;
    };
    const postFans: Partial<Record<Side, number>> = {};
    let shootout: Side | null = null;
    for (const b of evs) {
        switch (b.k) {
            case 'td': r.score[b.side] += 1; add(b.side, b.player, b.name, 'td', V.td); break;
            case 'cas':
                r.cas[b.side] += 1;
                if (b.how === 'block') add(b.side, b.player, b.name, 'cas', V.cas);
                if (!b.saved) r.injuries.push({ side: otherSide(b.side), ...(b.victim ? { player: b.victim } : {}), name: b.victimName ?? b.victim ?? 'A player', result: b.result, ...(b.name ? { by: b.name } : {}), ...(b.player ? { byPlayer: b.player } : {}) });
                break;
            case 'completion': add(b.side, b.player, b.name, 'comp', V.comp); break;
            case 'interception': add(b.side, b.player, b.name, 'int', V.int); break;
            case 'deflection': add(b.side, b.player, b.name, 'defl', 0); break;   // BB2025: no SPP
            case 'ttm': add(b.side, b.player, b.name, 'ttm', V.ttm); break;
            case 'mvp': if (!sevens) { add(b.side, b.player, b.name, 'mvp', V.mvp); r.mvp[b.side] = b.name ?? b.player; } break;
            case 'advance': r.advances.push({ side: b.side, ...(b.player ? { player: b.player } : {}), name: b.name ?? b.player ?? '?', skill: b.skill.trim(), cat: b.cat }); break;
            case 'drafted': r.drafted.push({ side: b.side, ...(b.player ? { player: b.player } : {}), name: b.name ?? b.player ?? '?', die: b.die, skills: b.skills, offer: b.die <= b.skills, kept: b.die > b.skills || !!b.kept, ...(b.die <= b.skills && b.kept === undefined ? { pending: true } : {}) }); break;
            case 'keep': { const o = r.drafted.find(x => x.side === b.side && x.player === b.player && x.offer); if (o) { o.kept = b.kept; delete o.pending; } break; }
            case 'fans': r.fanFactor[b.side] = b.d3 + b.dedicated; break;
            case 'concede': r.conceded = b.side; break;
            case 'postFans': postFans[b.side] = b.die; break;
            case 'penalties': shootout = b.winner; r.penalties = { rolls: b.rolls, winner: b.winner }; break;
            default: break;
        }
    }
    r.winner = r.conceded ? otherSide(r.conceded) : r.score.home > r.score.away ? 'home' : r.score.away > r.score.home ? 'away' : shootout;
    if (r.fanFactor.home !== undefined && r.fanFactor.away !== undefined) {
        const att = r.fanFactor.home + r.fanFactor.away;
        const w = (s: Side) => (r.conceded === s ? 0 : Math.floor(att / 2 + r.score[s]) * 10_000);
        r.winnings = { home: w('home'), away: w('away') };
        if (r.conceded) r.winnings[otherSide(r.conceded)] += Math.floor(att / 2 + r.score[r.conceded]) * 10_000;   // the conceder's winnings go to the opponent
    }
    for (const s of SIDES) {
        const d6 = postFans[s], df = dedicated[s];
        if (d6 === undefined || df === undefined) continue;
        const max = sevens ? SEVENS_MAX_FANS : 99;
        r.dedicatedFans[s] = r.winner === s ? (d6 >= df && df < max ? 1 : 0) : r.winner === otherSide(s) ? (d6 < df && df > 1 ? -1 : 0) : 0;
    }
    return r;
}

// ── standings ───────────────────────────────────────────────────────────

export interface Standing {
    teamId: string; played: number; won: number; drawn: number; lost: number;
    tdFor: number; tdAgainst: number; casFor: number; casAgainst: number; points: number;
}

/** The table from confirmed results: points, then TD difference, then CAS difference, then TDs scored. */
export function standings(teamIds: string[], results: { home: string; away: string; report: GameReport }[], settings: LeagueSettings): Standing[] {
    const t = new Map(teamIds.map(id => [id, { teamId: id, played: 0, won: 0, drawn: 0, lost: 0, tdFor: 0, tdAgainst: 0, casFor: 0, casAgainst: 0, points: 0 }]));
    for (const { home, away, report: r } of results) {
        for (const s of SIDES) {
            const row = t.get(s === 'home' ? home : away);
            if (!row) continue;
            const o = otherSide(s);
            row.played += 1;
            row.tdFor += r.score[s]; row.tdAgainst += r.score[o];
            row.casFor += r.cas[s]; row.casAgainst += r.cas[o];
            if (r.winner === s) { row.won += 1; row.points += settings.points.win; }
            else if (r.winner === o) { row.lost += 1; row.points += settings.points.loss; }
            else { row.drawn += 1; row.points += settings.points.draw; }
        }
    }
    return [...t.values()].sort((a, b) => b.points - a.points || (b.tdFor - b.tdAgainst) - (a.tdFor - a.tdAgainst)
        || (b.casFor - b.casAgainst) - (a.casFor - a.casAgainst) || b.tdFor - a.tdFor);
}

// ── a game as the page shows it ─────────────────────────────────────────

export interface GameView {
    id: string; leagueId: string; leagueName: string; ruleset: RulesetId; mode: GameMode; status: GameStatus;
    advancement: Advancement;
    /** Strict table rules (each coach his own rolls, in order); off among friends. */
    strict: boolean;
    matchId: string | null;
    /** A play-off game ("Semi-final"): it must have a winner, so a draw goes to extra time, then penalties. */
    playoff: string | null;
    /** While an offer waits: each side's gold (null until the winnings are known) and what each of its players costs to keep. */
    offers?: Record<Side, { purse: number | null; price: Record<string, number> }>;
    /** A friendly: no league, and nothing carries over to either team. */
    friendly?: boolean;
    /** App games: the match has ended (the post-game can start). */
    matchOver: boolean;
    /** App games: the inducements each coach has chosen before the match (`prepState` says who is to choose). */
    picks: Partial<Record<Side, Picks>>;
    teams: Record<Side, Team>;
    coaches: Record<Side, string>;
    log: LoggedEvent[];            // stamped with half and turn
    state: TableState | null;      // table games only
    report: GameReport;
    submittedBy: string | null; confirmedBy: string | null; dispute: string | null;
    /** The viewer's part: the side he coaches, or commissioner, or watching. */
    me: { side: Side | null; commissioner: boolean; /** May call the game off (a commissioner, the result not confirmed). */ callOff?: boolean };
}

export const COUNTER_NAME: Record<Counter, string> = { reroll: 'a re-roll', bribe: 'a Bribe', apo: 'an apothecary', veteran: 'the Veteran’s re-roll' };

/** Text for a log line. */
export function describeEvent(b: TableEvent, teams?: Partial<Record<Side, { name: string }>>, ruleset: RulesetId = 'bb7'): string {
    const T = (s: Side) => teams?.[s]?.name ?? (s === 'home' ? 'Home' : 'Away');
    const P = (x: { player?: string; name?: string }) => x.name ?? x.player ?? 'someone';
    const CAS: Record<Casualty, string> = { bh: 'badly hurt', sh: 'seriously hurt', si: 'seriously injured', li: 'lasting injury', dead: 'DEAD' };
    switch (b.k) {
        case 'fans': return `${T(b.side)}: fan factor ${b.d3 + b.dedicated} (D3 ${b.d3} + ${b.dedicated} dedicated fans).`;
        case 'weather': return `Weather: ${weatherFor(b.dice[0] + b.dice[1])} (${b.dice[0]}+${b.dice[1]}).`;
        case 'toss': return `${T(b.kicking)} kick off.`;
        case 'kickoff': return `Kick-off: ${kickoffFor(ruleset, b.dice[0] + b.dice[1])} (${b.dice[0]}+${b.dice[1]}).`;
        case 'endTurn': return 'End of turn.';
        case 'td': return `Touchdown! ${P(b)} scores for ${T(b.side)}.`;
        case 'cas': return `${b.victimName ?? b.victim ?? 'A player'} ${b.how === 'crowd' ? 'is hurt by the crowd' : b.how === 'foul' ? `is fouled${b.name || b.player ? ` by ${P(b)}` : ''}` : `is taken out${b.name || b.player ? ` by ${P(b)}` : ''}`}: ${CAS[b.result]}${b.saved ? ', but the apothecary patches him up' : ''}.`;
        case 'completion': return `${P(b)} makes a completion.`;
        case 'interception': return `${P(b)} intercepts!`;
        case 'deflection': return `${P(b)} deflects a pass.`;
        case 'ttm': return `${P(b)} lands a superb throw.`;
        case 'ko': return `${b.victimName ?? b.victim ?? 'A player'} is knocked out.`;
        case 'sentOff': return `${P(b)} is sent off!`;
        case 'note': return b.text + (b.dice?.length && !/\(\d/.test(b.text) ? ` [${b.dice.join(', ')}]` : '');
        case 'mvp': return `MVP for ${T(b.side)}: ${P(b)}.`;
        case 'postFans': return `${T(b.side)} roll ${b.die} for their dedicated fans.`;
        case 'advance': return `${P(b)} (${T(b.side)}) learns ${b.skill} (${b.cat === 'primary' ? 'Primary' : 'Secondary'}${b.options && b.d3 ? `: D3 ${b.d3} of ${b.options.join(', ')}` : ''}).`;
        case 'drafted': return b.die > b.skills ? `No offer for ${P(b)} (rolled ${b.die}).` : b.kept === undefined ? `${P(b)} has an offer from a professional team (rolled ${b.die})!` : b.kept ? `${P(b)} had an offer (rolled ${b.die}): ${T(b.side)} pay him to stay.` : `${P(b)} had an offer (rolled ${b.die}) and leaves for a professional team!`;
        case 'advancePick': return `${b.skill} is named for ${P(b)} (${T(b.side)}).`;
        case 'keep': return b.kept ? `${T(b.side)} pay to keep their player.` : `${T(b.side)} let their player go.`;
        case 'randomPlayer': return `The dice pick ${P(b)} (${T(b.side)}).`;
        case 'skillRoll': return `${P(b)} rolls on the ${b.category} table: ${b.options.join(' or ')} [${b.dice.join(', ')}].`;
        case 'concede': return `${T(b.side)} concede.`;
        case 'void': return 'Struck out an entry.';
        case 'fix': return `Corrected: ${describeEvent(b.body, teams, ruleset)}`;
        case 'use': return `${T(b.side)} use ${COUNTER_NAME[b.what]}.`;
        case 'gain': return `${T(b.side)} gain ${COUNTER_NAME[b.what]}${b.what === 'reroll' ? ' for this drive' : ''}.`;
        case 'fullTime': return 'Full time.';
        case 'penalties': return `Penalties: ${b.rolls.map(([h, a]) => `${h}–${a}`).join(', ')}. ${T(b.winner)} win the shoot-out.`;
        case 'clock': return b.half >= 3 ? 'Turn markers set: full time.' : `Turn markers set: ${b.half === 1 ? '1st' : '2nd'} half, ${T('home')} on turn ${b.turns.home}, ${T('away')} on ${b.turns.away}.`;
    }
}
