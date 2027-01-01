// How a team came to be, read from its ledger, and which leagues take it.
//
// The budget binds the draft, not the team a season makes of it: won fans, earned skills, new hires and dead men don't
// make a team "over the budget". So the draft is everything written before the team's first league game, and it is
// judged by the book (Spike! Journal 22 for Sevens, the BB2025 rulebook for Classic). What is changed by hand later is
// listed for the coaches to see, never forbidden.

import { foldTeam, gp, revokedBy, type FormatId, type Team, type TeamEntry } from './ledger.js';
import { position, prices, RACES, REROLL_COST, STAFF_COSTS, STAFF_LIMITS } from './races.js';
import { STAT_KEYS } from './stats.js';

/** What a draft may hold, by format. */
export const DRAFT = {
    bb7: { budget: 600_000, min: 7, max: 11, rerolls: STAFF_LIMITS.rerolls, assistantCoaches: STAFF_LIMITS.assistantCoaches, cheerleaders: STAFF_LIMITS.cheerleaders, fans: STAFF_LIMITS.fanFactor, fansLater: STAFF_LIMITS.fanFactor },
    bb11: { budget: 1_000_000, min: 11, max: 16, rerolls: 8, assistantCoaches: 6, cheerleaders: 6, fans: 3, fansLater: 7 },
} as const satisfies Record<FormatId, unknown>;
/** Sevens: at most this many players without the Lineman keyword. */
export const SEVENS_POSITIONALS = 4;

/**
 * `draft`: not finished yet. `new`: drafted by the rules, no league game played. `evolved`: drafted by the rules, and
 * changed by its league games since. `open`: drafted over the budget, or changed by hand before it ever played.
 */
export type TeamKind = 'draft' | 'new' | 'evolved' | 'open';
/** Which teams a league takes: freshly drafted ones, any drafted by the rules, or any at all. */
export type LeagueEntry = 'new' | 'rules' | 'open';
export const LEAGUE_ENTRIES: LeagueEntry[] = ['new', 'rules', 'open'];

export interface TeamRecord {
    kind: TeamKind;
    /** The format it was drafted for. */
    format: FormatId;
    /** What the draft cost, out of what. */
    spent: number; budget: number;
    /** What the draft has against each format's rules (nothing: it is by the book). */
    faults: Record<FormatId, string[]>;
    /** It lacks only players: the draft isn't finished. */
    unfinished: boolean;
    /** It has played in a league. */
    played: boolean;
    /** Changed by hand since its first league game. */
    byHand: string[];
}

/** What a draft costs in a format: players, re-rolls, staff, and fans beyond the first. */
export function draftCost(t: Team, format: FormatId): number {
    const c = prices(t.race, format);
    return t.players.reduce((s, p) => s + (position(t.race, p.position)?.cost ?? p.cost), 0) + t.rerolls * c.reroll + (t.apothecary ? c.apothecary : 0)
        + t.assistantCoaches * c.assistantCoach + t.cheerleaders * c.cheerleader + Math.max(0, t.fans - 1) * c.dedicatedFan;
}

/** What a team's roster has against the rules of a format: how many of whom, and the staff. */
export function rosterFaults(t: Team, format: FormatId, drafting = false): string[] {
    const w: string[] = [], race = RACES[t.race], D = DRAFT[format], name = format === 'bb7' ? 'Sevens' : 'Classic';
    if (!race) return ['Unknown race.'];
    if (t.players.length > D.max) w.push(`${t.players.length} players: a ${name} team has at most ${D.max}.`);
    const is = (f: (d: NonNullable<ReturnType<typeof position>>) => unknown) => t.players.filter(p => { const d = position(t.race, p.position); return d && f(d); }).length;
    for (const pd of race.positions) {
        const n = t.players.filter(p => p.position === pd.pos).length;
        if (n > pd.limit) w.push(`${n} × ${pd.pos}: the roster allows ${pd.limit}.`);
    }
    const positionals = is(d => !d.lineman);
    if (format === 'bb7' && positionals > SEVENS_POSITIONALS) w.push(`${positionals} players who aren’t Linemen: a Sevens team has at most ${SEVENS_POSITIONALS}.`);
    if (t.rerolls > D.rerolls) w.push(`${t.rerolls} re-rolls: at most ${D.rerolls}.`);
    if (t.assistantCoaches > D.assistantCoaches) w.push(`${t.assistantCoaches} assistant coaches: at most ${D.assistantCoaches}.`);
    if (t.cheerleaders > D.cheerleaders) w.push(`${t.cheerleaders} cheerleaders: at most ${D.cheerleaders}.`);
    const fans = drafting ? D.fans : D.fansLater;
    if (t.fans > fans) w.push(`${t.fans} dedicated fans: at most ${fans}${drafting && fans < D.fansLater ? ' at the draft' : ''}.`);
    if (t.apothecary && race.noApothecary) w.push('An apothecary: this team may not hire one.');
    const small = is(d => d.skills.includes('Insignificant'));
    if (small > t.players.length - small) w.push(`${small} Insignificant players: no more than the others (${t.players.length - small}).`);
    if (race.bigGuys !== undefined) {
        const big = is(d => d.bigGuy);
        if (big > race.bigGuys) w.push(`${big} Big Guys: the roster allows ${race.bigGuys === 1 ? 'a single one' : race.bigGuys} between them.`);
    }
    return w;
}
export const tooFew = (t: Team, format: FormatId): string | null => (t.players.length >= DRAFT[format].min ? null
    : `Only ${t.players.length} player${t.players.length === 1 ? '' : 's'}: a ${format === 'bb7' ? 'Sevens' : 'Classic'} team needs at least ${DRAFT[format].min}.`);

/** Players who aren't as their position comes: skills, characteristics or value changed. */
function changedPlayers(t: Team) {
    return t.players.filter(p => {
        const d = position(t.race, p.position);
        if (!d) return false;
        return p.cost !== d.cost || !!p.spp || p.skills.length !== d.skills.length || p.skills.some(s => !d.skills.includes(s))
            || STAT_KEYS.some(k => p[k] !== (k === 'ma' && p.veteran ? Math.max(1, d.ma - 1) : d[k]));
    }).length;
}
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What is wrong with a draft in this format, but for too few players. */
function draftFaults(t: Team, format: FormatId): string[] {
    const w: string[] = [], D = DRAFT[format], spent = draftCost(t, format);
    if (spent > D.budget) w.push(`Drafted for ${gp(spent)}: ${gp(spent - D.budget)} over the ${gp(D.budget)} budget.`);
    else if (spent + t.treasury > D.budget) w.push(`${gp(t.treasury)} in the treasury, but the draft left only ${gp(D.budget - spent)}.`);
    w.push(...rosterFaults(t, format, true));
    const n = changedPlayers(t);
    if (n) w.push(`${count(n, 'player')} changed by hand before the first league game (skills, characteristics or value).`);
    return w;
}

/** Entries still standing: neither taken back nor a taking back. */
function standingEntries(entries: TeamEntry[]): TeamEntry[] {
    const gone = revokedBy(entries.filter(e => e.id > 0));
    return entries.filter(e => e.body.kind !== 'revoke' && !(e.id > 0 && gone.has(e.id)));
}

/** The team's own hand in things since its first league game: gifts, and hires nobody paid for. */
function handChanges(t0: Team, entries: TeamEntry[]): string[] {
    const fold = (n: number) => foldTeam(t0.id, t0.owner, entries.slice(0, n));
    const first = entries.findIndex(e => e.source !== 'manual');
    let bought = 0, paid = 0, given = 0, skills = 0, stats = 0, value = 0, fans = 0;
    entries.forEach(({ body: b, source }, i) => {
        if (source !== 'manual' || i < first) return;
        if (b.kind === 'hire') bought += position(t0.race, b.position)?.cost ?? 0;
        else if (b.kind === 'staff') {
            const was = fold(i), now = fold(i + 1), up = (k: 'rerolls' | 'assistantCoaches' | 'cheerleaders' | 'fans') => Math.max(0, now[k] - was[k]);
            bought += up('rerolls') * REROLL_COST + up('assistantCoaches') * STAFF_COSTS.assistantCoach + up('cheerleaders') * STAFF_COSTS.cheerleader + (now.apothecary && !was.apothecary ? STAFF_COSTS.apothecary : 0);
            fans += up('fans');
        }
        else if (b.kind === 'treasury') { if (b.delta < 0) paid -= b.delta; else given += b.delta; }
        else if (b.kind === 'skill' && b.add) skills += 1;
        else if (b.kind === 'stat') stats += 1;
        else if (b.kind === 'value') value += 1;
    });
    return [
        ...(skills ? [`${count(skills, 'skill')} given by hand`] : []),
        ...(stats ? [`${count(stats, 'characteristic')} changed by hand`] : []),
        ...(value ? [`the value of players changed by hand ${value === 1 ? 'once' : `${value} times`}`] : []),
        ...(fans ? [`${count(fans, 'dedicated fan')} added by hand`] : []),
        ...(given ? [`${gp(given)} added to the treasury by hand`] : []),
        ...(bought > paid ? [`${gp(bought - paid)} of hires not taken from the treasury`] : []),
    ];
}

/** How the team was drafted and what has become of it. */
export function teamRecord(id: string, owner: string, all: TeamEntry[]): TeamRecord {
    const entries = standingEntries(all);
    const first = entries.findIndex(e => e.source !== 'manual'), played = first >= 0;
    const t = foldTeam(id, owner, played ? entries.slice(0, first) : entries);
    const faults = { bb7: draftFaults(t, 'bb7'), bb11: draftFaults(t, 'bb11') };
    const good = (f: FormatId) => !faults[f].length && !tooFew(t, f);
    // an eleven can be either: a rich one by Classic's rules is a Classic team, a cheaper one a Sevens team over its budget
    const classic = t.players.length > DRAFT.bb7.max || (good('bb11') && draftCost(t, 'bb11') > (DRAFT.bb7.budget + DRAFT.bb11.budget) / 2);
    const format: FormatId = !good('bb7') && classic ? 'bb11' : 'bb7';
    const short = tooFew(t, format), unfinished = !played && !faults[format].length && !!short;
    for (const f of ['bb7', 'bb11'] as const) { const s = tooFew(t, f); if (s) faults[f].unshift(s); }
    return {
        kind: unfinished ? 'draft' : faults[format].length ? 'open' : played ? 'evolved' : 'new',
        format, spent: draftCost(t, format), budget: DRAFT[format].budget, faults, unfinished, played, byHand: played ? handChanges(t, entries) : [],
    };
}

/** Why a league doesn't take this team, or null if it does. */
export function entryRefusal(r: TeamRecord, format: FormatId, entry: LeagueEntry): string | null {
    if (entry === 'open') return null;
    const f = r.faults[format];
    if (f.length) return f.join(' ');
    return entry === 'new' && r.played ? 'It has played league games already: this league takes new teams only.' : null;
}

export const TEAM_KIND: Record<TeamKind, { name: string; note: string }> = {
    draft: { name: 'Draft unfinished', note: 'Not enough players to take the field yet.' },
    new: { name: 'New team', note: 'Drafted by the rules, and yet to play in a league.' },
    evolved: { name: 'Evolved team', note: 'Drafted by the rules; its league games have changed it since.' },
    open: { name: 'Open play only', note: 'Not drafted by the rules: for friendlies and open leagues.' },
};
export const LEAGUE_ENTRY: Record<LeagueEntry, { name: string; note: string }> = {
    new: { name: 'New teams', note: 'Freshly drafted within the budget: everyone starts level.' },
    rules: { name: 'By the rules', note: 'New teams, and teams that grew in earlier leagues from a draft within the budget.' },
    open: { name: 'Open', note: 'Any team at all, whatever it cost and however it was made.' },
};
