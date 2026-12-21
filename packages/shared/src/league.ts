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
import type { Team } from './ledger.js';
import { skillAccess, CATEGORY_NAME } from './skillAccess.js';
import { ELITE_SKILLS, learnableSkills, skillCategory } from './skills.js';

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
    /** New teams wait for the commissioner's approval. */
    approveTeams: boolean;
    advancement: Advancement;
    points: { win: number; draw: number; loss: number };
    spp: SppValues;
}
export const DEFAULT_SETTINGS: LeagueSettings = {
    approveTeams: false,
    advancement: 'spp',
    points: { win: 3, draw: 1, loss: 0 },
    spp: { td: 3, cas: 2, comp: 1, int: 2, defl: 1, ttm: 1, mvp: 4 },
};
/** Settings as stored, with anything missing or out of range back to the defaults (Sevens leagues advance the Sevens way). */
export function leagueSettings(raw: unknown, ruleset?: RulesetId): LeagueSettings {
    const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<LeagueSettings>;
    const n = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 99 ? Math.floor(v) : d);
    const P = DEFAULT_SETTINGS.points, S = DEFAULT_SETTINGS.spp;
    return {
        approveTeams: typeof r.approveTeams === 'boolean' ? r.approveTeams : DEFAULT_SETTINGS.approveTeams,
        advancement: r.advancement === 'spp' || r.advancement === 'sevens' ? r.advancement : ruleset === 'bb7' ? 'sevens' : 'spp',
        points: { win: n(r.points?.win, P.win), draw: n(r.points?.draw, P.draw), loss: n(r.points?.loss, P.loss) },
        spp: Object.fromEntries((Object.keys(S) as (keyof SppValues)[]).map(k => [k, n(r.spp?.[k], S[k])])) as unknown as SppValues,
    };
}

export type Role = 'commissioner' | 'coach';
export type GameMode = 'app' | 'table';
export type LeagueTeamStatus = 'pending' | 'active' | 'withdrawn';
export type ChallengeStatus = 'open' | 'accepted' | 'declined' | 'withdrawn';
export type GameStatus = 'live' | 'submitted' | 'confirmed' | 'disputed';

export interface LeagueSummary {
    id: string; name: string; ruleset: RulesetId; created: number;
    commissioners: string[]; teams: number; coaches: number;
    /** Whether a code is needed to join. */
    closed: boolean;
    myRole: Role | null;
}

export interface LeagueTeam {
    teamId: string; name: string; race: string; coach: string; colour: [number, number, number];
    tv: number; status: LeagueTeamStatus; joined: number;
}
export interface LeagueChallenge {
    id: string; from: string; to: string; mode: GameMode; note: string | null;
    status: ChallengeStatus; created: number; answered: number | null; gameId: string | null;
}
export interface LeagueGameSummary {
    id: string; mode: GameMode; home: string; away: string; status: GameStatus;
    matchId: string | null; score: [number, number]; created: number; updated: number;
}
export interface LeagueView {
    league: LeagueSummary & { settings: LeagueSettings; code: string | null };
    members: { username: string; role: Role }[];
    teams: LeagueTeam[];
    challenges: LeagueChallenge[];
    games: LeagueGameSummary[];
    standings: Standing[];
}

// ── the log of a game ───────────────────────────────────────────────────

/** How a casualty came about: only a block (or a special action that knocks down) earns its SPP. */
export type CasHow = 'block' | 'foul' | 'crowd' | 'other';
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
 * his position's categories of that kind, new to him, and (in Sevens) not Leader or Pro.
 */
export function advanceError(team: Team, pid: string | undefined, skill: string, pick: SkillPick, sevens = true): string | null {
    const p = team.players.find(x => x.pid === pid);
    if (!p) return 'Pick a player of the team.';
    const k = skill.trim();
    if (!learnableSkills().includes(k)) return `${k} is not in the skill tables.`;
    if (sevens && SEVENS_BANNED_SKILLS.includes(k)) return `No player may learn ${k} in Sevens.`;
    if (p.skills.includes(k)) return `${p.name} already has ${k}.`;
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
    | { k: 'fans'; side: Side; d3: number; dedicated: number }
    | { k: 'weather'; dice: [number, number] }
    | { k: 'toss'; kicking: Side }
    | { k: 'kickoff'; dice: [number, number] }
    | { k: 'endTurn' }
    | { k: 'td'; side: Side; player?: string; name?: string }
    | { k: 'cas'; side: Side; player?: string; name?: string; victim?: string; victimName?: string; result: Casualty; how: CasHow }
    | { k: 'completion' | 'interception' | 'deflection' | 'ttm'; side: Side; player?: string; name?: string }
    | { k: 'ko'; side: Side; victim?: string; victimName?: string }
    | { k: 'sentOff'; side: Side; player?: string; name?: string }
    | { k: 'note'; text: string; side?: Side; dice?: number[] }
    | { k: 'mvp'; side: Side; player?: string; name?: string }
    | { k: 'postFans'; side: Side; die: number }
    /** Sevens: the player who gained a skill after the game (a random Primary from three picked, or a random Secondary). */
    | { k: 'advance'; side: Side; player?: string; name?: string; skill: string; cat: SkillPick }
    /** Sevens: a player with new skills had an offer from a professional team (D6 ≤ his new skills): kept (paid his value) or gone. */
    | { k: 'drafted'; side: Side; player?: string; name?: string; die: number; skills: number; kept: boolean }
    | { k: 'concede'; side: Side }
    | { k: 'void'; ref: number }
    /** Fix the clock by hand: the half, and the turn each team is on. */
    | { k: 'clock'; half: number; turns: Record<Side, number>; acting: Side | null };

/** An event as stored: numbered, with who typed it in, and the half and turn when it happened. */
export interface LoggedEvent { id: number; author: string; at: number; body: TableEvent; half?: number; turn?: number }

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
    switch (e.k) {
        case 'fans': return side(e.side) && die(e.d3, 3) && Number.isInteger(e.dedicated) && (e.dedicated as number) >= 0 && (e.dedicated as number) <= 20 ? null : 'Fans: a D3 and the dedicated fans.';
        case 'weather': case 'kickoff': return Array.isArray(e.dice) && e.dice.length === 2 && e.dice.every(d => die(d)) ? null : 'Two D6, please.';
        case 'toss': return side(e.kicking) ? null : 'Who kicks?';
        case 'endTurn': return null;
        case 'cas':
            if (!side(e.side) || !RESULTS.includes(e.result as Casualty) || !HOWS.includes(e.how as CasHow)) return 'A casualty needs a team, a result and how.';
            return pid(e.player) && pid(e.victim) && nm(e.name) && nm(e.victimName) ? null : 'Unknown player.';
        case 'ko': return side(e.side) && pid(e.victim) && nm(e.victimName) ? null : 'Who was knocked out?';
        case 'note': return typeof e.text === 'string' && e.text.trim().length > 0 && e.text.length <= 200 && (e.side === undefined || side(e.side))
            && (e.dice === undefined || (Array.isArray(e.dice) && e.dice.length <= 6 && e.dice.every(d => die(d, 20)))) ? null : 'A note of 1 to 200 characters.';
        case 'postFans': return side(e.side) && die(e.die) ? null : 'One D6.';
        case 'advance':
            if (!side(e.side) || !pid(e.player) || !nm(e.name) || (e.cat !== 'primary' && e.cat !== 'secondary')) return 'Which player, and Primary or Secondary?';
            if (typeof e.skill !== 'string' || !e.skill.trim() || e.skill.length > 40) return 'Which skill?';
            return SEVENS_BANNED_SKILLS.includes(e.skill.trim()) ? `No player may learn ${e.skill.trim()} in Sevens.` : null;
        case 'drafted': return side(e.side) && pid(e.player) && nm(e.name) && die(e.die) && Number.isInteger(e.skills) && (e.skills as number) >= 1 && (e.skills as number) <= 20
            && typeof e.kept === 'boolean' ? null : 'A D6, his number of new skills, and whether he stays.';
        case 'concede': return side(e.side) ? null : 'Who concedes?';
        case 'void': return Number.isInteger(e.ref) ? null : 'Strike which event?';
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

/** The events still standing: those not struck out by a later `void`. */
export function standing<T extends { id: number; body: TableEvent }>(log: T[]): T[] {
    const struck = new Set(log.flatMap(e => (e.body.k === 'void' ? [e.body.ref] : [])));
    return log.filter(e => e.body.k !== 'void' && !struck.has(e.id));
}

// ── the companion: where the game is ────────────────────────────────────

export type Step =
    | 'fans' | 'weather' | 'pregame' | 'toss'       // pre-game
    | 'kickoff'                                      // set up, kick, roll on the kick-off table
    | 'play'                                         // turns
    | 'halfTime' | 'postgame' | 'done';

export interface TableState {
    step: Step;
    half: number;                       // 1, 2 (3 after full time)
    turns: Record<Side, number>;        // the turn each team is on this half (0 = not started)
    acting: Side | null;                // whose turn it is
    kicking: Side | null;               // who kicks this drive
    firstKicker: Side | null;           // who kicked the first half
    score: Record<Side, number>;
    weather: Weather | null;
    fanFactor: Partial<Record<Side, number>>;
    kickoff: KickoffEvent | null;       // this drive's kick-off event
    conceded: Side | null;
    mvp: Partial<Record<Side, true>>;
    advanced: Partial<Record<Side, true>>;
    postFans: Partial<Record<Side, number>>;
    turnsPerHalf: number;
}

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
export function tableState(log: LoggedEvent[], ruleset: RulesetId): TableState & { stamped: LoggedEvent[] } {
    const tph = rulesOf({ ruleset }).turnsPerHalf;
    const s: TableState = {
        step: 'fans', half: 1, turns: { home: 0, away: 0 }, acting: null, kicking: null, firstKicker: null,
        score: { home: 0, away: 0 }, weather: null, fanFactor: {}, kickoff: null, conceded: null, mvp: {}, advanced: {}, postFans: {}, turnsPerHalf: tph,
    };
    const halfOver = () => s.turns.home >= tph && s.turns.away >= tph;
    const endDrive = (nextKicker: Side) => {
        s.acting = null; s.kickoff = null;
        if (halfOver()) { endHalf(); return; }
        s.kicking = nextKicker; s.step = 'kickoff';
    };
    const endHalf = () => {
        s.acting = null; s.kickoff = null;
        if (s.half >= 2) { s.half = 3; s.step = 'postgame'; return; }
        s.half = 2; s.turns = { home: 0, away: 0 };
        s.kicking = s.firstKicker ? otherSide(s.firstKicker) : null;
        s.step = 'halfTime';
    };
    const stamped: LoggedEvent[] = [];
    for (const ev of standing(log)) {
        const b = ev.body;
        stamped.push({ ...ev, half: Math.min(s.half, 2), turn: s.acting ? s.turns[s.acting] : 0 });
        switch (b.k) {
            case 'fans':
                s.fanFactor[b.side] = b.d3 + b.dedicated;
                if (s.fanFactor.home !== undefined && s.fanFactor.away !== undefined && s.step === 'fans') s.step = 'weather';
                break;
            case 'weather':
                s.weather = weatherFor(b.dice[0] + b.dice[1]);
                if (s.step === 'fans' || s.step === 'weather') s.step = 'pregame';
                break;
            case 'toss':
                s.firstKicker = b.kicking; s.kicking = b.kicking;
                if (s.half === 1 && s.turns.home === 0 && s.turns.away === 0) s.step = 'kickoff';
                break;
            case 'kickoff': {
                const ev2 = kickoffFor(ruleset, b.dice[0] + b.dice[1]);
                s.kickoff = ev2;
                if (s.step === 'halfTime' || s.step === 'toss' || s.step === 'pregame' || s.step === 'kickoff') {
                    s.step = 'play';
                    const recv = s.kicking ? otherSide(s.kicking) : 'home';
                    s.acting = recv;
                    s.turns[recv] += 1;
                }
                break;
            }
            case 'endTurn': {
                if (s.step !== 'play' || !s.acting) break;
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
            case 'advance': s.advanced[b.side] = true; break;
            case 'postFans': s.postFans[b.side] = b.die; break;
            case 'concede':
                s.conceded = b.side; s.acting = null; s.half = 3; s.step = 'postgame';
                break;
            case 'clock':
                s.half = b.half; s.turns = { ...b.turns }; s.acting = b.acting;
                s.step = b.half >= 3 ? 'postgame' : b.acting ? 'play' : 'kickoff';
                break;
            default: break;
        }
    }
    if (s.step === 'postgame' && (SIDES.every(x => s.mvp[x]) || SIDES.every(x => s.advanced[x])) && SIDES.every(x => s.postFans[x] !== undefined)) s.step = 'done';
    return { ...s, stamped };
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
    const push = (body: TableEvent) => out.push({ id: out.length + 1, author: 'the referee', at: 0, body, half: Math.min(half, 2), turn });
    for (const e of events) {
        switch (e.e) {
            case 'turnStart': half = e.half; turn = e.turn; break;
            case 'halfTime': turn = 0; break;
            case 'weather': push({ k: 'note', text: `Weather: ${e.weather}.` }); break;
            case 'kickoffEvent': push({ k: 'note', text: `Kick-off: ${e.event}.`, dice: [...e.dice] }); break;
            case 'knockedDown': lastHit = { by: e.by, how: e.by ? 'block' : 'other' }; break;
            case 'foul': lastHit = { by: e.player, how: 'foul' }; break;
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
            case 'touchdown': push({ k: 'td', side: e.coach, ...who(e.player) }); break;
            case 'pass': pass = e.result === 'fumble' ? null : { player: e.player, side: sideOf(e.player) }; break;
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
            default: break;
        }
        if (e.e === 'turnEnd') lastHit = null;
    }
    return out;
}

// ── the report ──────────────────────────────────────────────────────────

export interface PlayerSpp { name: string; td: number; cas: number; comp: number; int: number; defl: number; ttm: number; mvp: number; spp: number }
export interface Injury { side: Side; player?: string; name: string; result: Casualty }
export interface GameReport {
    score: Record<Side, number>;
    cas: Record<Side, number>;              // casualties caused (any way)
    spp: Record<Side, Record<string, PlayerSpp>>;   // by team player id (or `?name` for players off the roster)
    injuries: Injury[];
    mvp: Partial<Record<Side, string>>;     // names
    conceded: Side | null;
    winner: Side | null;
    fanFactor: Partial<Record<Side, number>>;
    /** 10k × (fan attendance / 2 + own TDs), rounded down to 10k; none for a team that conceded. */
    winnings: Record<Side, number> | null;
    /** +1, −1 or 0 per team, once both post-game D6 are in. */
    dedicatedFans: Partial<Record<Side, number>>;
    /** Sevens: the skills gained after the game, and the players who had an offer. */
    advances: { side: Side; player?: string; name: string; skill: string; cat: SkillPick }[];
    drafted: { side: Side; player?: string; name: string; die: number; skills: number; offer: boolean; kept: boolean }[];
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
    for (const b of evs) {
        switch (b.k) {
            case 'td': r.score[b.side] += 1; add(b.side, b.player, b.name, 'td', V.td); break;
            case 'cas':
                r.cas[b.side] += 1;
                if (b.how === 'block') add(b.side, b.player, b.name, 'cas', V.cas);
                r.injuries.push({ side: otherSide(b.side), ...(b.victim ? { player: b.victim } : {}), name: b.victimName ?? b.victim ?? 'A player', result: b.result });
                break;
            case 'completion': add(b.side, b.player, b.name, 'comp', V.comp); break;
            case 'interception': add(b.side, b.player, b.name, 'int', V.int); break;
            case 'deflection': add(b.side, b.player, b.name, 'defl', V.defl); break;
            case 'ttm': add(b.side, b.player, b.name, 'ttm', V.ttm); break;
            case 'mvp': if (!sevens) { add(b.side, b.player, b.name, 'mvp', V.mvp); r.mvp[b.side] = b.name ?? b.player; } break;
            case 'advance': r.advances.push({ side: b.side, ...(b.player ? { player: b.player } : {}), name: b.name ?? b.player ?? '?', skill: b.skill.trim(), cat: b.cat }); break;
            case 'drafted': r.drafted.push({ side: b.side, ...(b.player ? { player: b.player } : {}), name: b.name ?? b.player ?? '?', die: b.die, skills: b.skills, offer: b.die <= b.skills, kept: b.die > b.skills || b.kept }); break;
            case 'fans': r.fanFactor[b.side] = b.d3 + b.dedicated; break;
            case 'concede': r.conceded = b.side; break;
            case 'postFans': postFans[b.side] = b.die; break;
            default: break;
        }
    }
    r.winner = r.conceded ? otherSide(r.conceded) : r.score.home > r.score.away ? 'home' : r.score.away > r.score.home ? 'away' : null;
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
    matchId: string | null;
    /** App games: the match has ended (the post-game can start). */
    matchOver: boolean;
    teams: Record<Side, Team>;
    coaches: Record<Side, string>;
    log: LoggedEvent[];            // stamped with half and turn
    state: TableState | null;      // table games only
    report: GameReport;
    submittedBy: string | null; confirmedBy: string | null; dispute: string | null;
    /** The viewer's part: the side he coaches, or commissioner, or watching. */
    me: { side: Side | null; commissioner: boolean };
}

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
        case 'cas': return `${b.victimName ?? b.victim ?? 'A player'} ${b.how === 'crowd' ? 'is hurt by the crowd' : b.how === 'foul' ? `is fouled${b.name || b.player ? ` by ${P(b)}` : ''}` : `is taken out${b.name || b.player ? ` by ${P(b)}` : ''}`}: ${CAS[b.result]}.`;
        case 'completion': return `${P(b)} completes a pass.`;
        case 'interception': return `${P(b)} intercepts!`;
        case 'deflection': return `${P(b)} deflects a pass.`;
        case 'ttm': return `${P(b)} lands a superb throw.`;
        case 'ko': return `${b.victimName ?? b.victim ?? 'A player'} is knocked out.`;
        case 'sentOff': return `${P(b)} is sent off!`;
        case 'note': return b.text + (b.dice?.length && !/\(\d/.test(b.text) ? ` [${b.dice.join(', ')}]` : '');
        case 'mvp': return `MVP for ${T(b.side)}: ${P(b)}.`;
        case 'postFans': return `${T(b.side)} roll ${b.die} for their dedicated fans.`;
        case 'advance': return `${P(b)} (${T(b.side)}) learns ${b.skill} (${b.cat === 'primary' ? 'Primary' : 'Secondary'}).`;
        case 'drafted': return b.die > b.skills ? `No offer for ${P(b)} (rolled ${b.die}).` : b.kept ? `${P(b)} had an offer (rolled ${b.die}): ${T(b.side)} pay him to stay.` : `${P(b)} had an offer (rolled ${b.die}) and leaves for a professional team!`;
        case 'concede': return `${T(b.side)} concede.`;
        case 'void': return 'Struck out an entry.';
        case 'clock': return `Clock set: half ${b.half}, turns ${b.turns.home}/${b.turns.away}.`;
    }
}
