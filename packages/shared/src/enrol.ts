// How a team came to be, read from its ledger, and which leagues take it.
//
// The budget binds the draft, not the team a season makes of it: won fans, earned skills, new hires and dead men don't
// make a team "over the budget". So the draft is everything written before the team's first league game, and it is
// judged by the book (Spike! Journal 22 for Sevens, the BB2025 rulebook for Classic). What is changed by hand later is
// listed for the coaches to see, never forbidden.

import { foldTeam, gp, revokedBy, type EntryBody, type FormatId, type Team, type TeamEntry } from './ledger.js';
import { position, prices, RACES, STAFF_LIMITS } from './races.js';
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
    /** It has played in a league. */
    played: boolean;
    /** It has played since it was drafted or redrafted: a new season asks for a redraft. */
    due: boolean;
    /** Times redrafted; and whether the coach is in the middle of one. */
    redrafts: number; redrafting: boolean;
    /** Changed by hand since its first league game (after a redraft: since the first one after it). */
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

/**
 * What buying costs once the draft is done: a player his hiring fee, staff its price, a re-roll in Classic twice what it
 * cost at the draft (Sevens: the same). Fans can't be bought. `was`: the team before.
 */
export function laterPrice(was: Team, b: EntryBody, format: FormatId): number {
    if (b.kind === 'hire') return position(was.race, b.position)?.cost ?? 0;
    if (b.kind !== 'staff') return 0;
    const c = prices(was.race, format), up = (k: 'rerolls' | 'assistantCoaches' | 'cheerleaders') => Math.max(0, (b[k] ?? 0) - was[k]);
    return up('rerolls') * c.reroll * (format === 'bb11' ? 2 : 1) + up('assistantCoaches') * c.assistantCoach + up('cheerleaders') * c.cheerleader + (b.apothecary && !was.apothecary ? c.apothecary : 0);
}

/** The coach's own hand in things from entry `from` up to `to`: gifts, and hires nobody paid for. */
function handChanges(t0: Team, entries: TeamEntry[], format: FormatId, from: number, to = entries.length): string[] {
    let bought = 0, paid = 0, given = 0, skills = 0, stats = 0, value = 0, fans = 0;
    for (let i = from; i < to; i++) {
        const { body: b, source } = entries[i]!;
        if (source !== 'manual') continue;
        if (b.kind === 'hire' || b.kind === 'staff') {
            const was = foldTeam(t0.id, t0.owner, entries.slice(0, i));
            bought += laterPrice(was, b, format); paid += b.paid ?? 0;
            if (b.kind === 'staff') fans += Math.max(0, (b.fans ?? 0) - was.fans);
        }
        else if (b.kind === 'treasury') { if (b.delta < 0) paid -= b.delta; else given += b.delta; }
        else if (b.kind === 'skill' && b.add) skills += 1;
        else if (b.kind === 'stat') stats += 1;
        else if (b.kind === 'value') value += 1;
    }
    return [
        ...(skills ? [`${count(skills, 'skill')} given by hand`] : []),
        ...(stats ? [`${count(stats, 'characteristic')} changed by hand`] : []),
        ...(value ? [`the value of players changed by hand ${value === 1 ? 'once' : `${value} times`}`] : []),
        ...(fans ? [`${count(fans, 'dedicated fan')} added by hand`] : []),
        ...(given ? [`${gp(given)} added to the treasury by hand`] : []),
        ...(bought > paid ? [`${gp(bought - paid)} of hires not taken from the treasury`] : []),
    ];
}

/** How the team was drafted (or last redrafted) and what has become of it. */
export function teamRecord(id: string, owner: string, all: TeamEntry[]): TeamRecord {
    const entries = standingEntries(all), at = (n: number) => foldTeam(id, owner, entries.slice(0, n));
    const league = (from: number) => { const i = entries.findIndex((e, k) => k >= from && e.source.startsWith('league:')); return i < 0 ? entries.length : i; };
    const r = entries.map(e => e.body.kind).lastIndexOf('redraft'), redrafts = entries.filter(e => e.body.kind === 'redraft').length;
    const first = league(Math.max(0, r)), playedSince = first < entries.length, played = playedSince || redrafts > 0;
    const t = at(first), redrafting = !!at(entries.length).redraft;
    const common = { played, due: playedSince, redrafts, redrafting };
    const b = r >= 0 ? entries[r]!.body : null;
    if (b?.kind === 'redraft') {
        const other: FormatId = b.format === 'bb7' ? 'bb11' : 'bb7', few = tooFew(t, b.format);
        const own = [...(few ? [few] : []), ...rosterFaults(t, b.format, true), ...handChanges(t, entries, b.format, r + 1, first).map(x => `Since the redraft: ${x}.`)];
        const faults = { [b.format]: own, [other]: [`Redrafted for ${b.format === 'bb7' ? 'Sevens' : 'Classic'}.`] } as Record<FormatId, string[]>;
        return { kind: own.length ? 'open' : 'evolved', format: b.format, spent: b.spent, budget: b.budget, faults, ...common, byHand: handChanges(t, entries, b.format, first) };
    }
    const faults = { bb7: draftFaults(t, 'bb7'), bb11: draftFaults(t, 'bb11') };
    const good = (f: FormatId) => !faults[f].length && !tooFew(t, f);
    // an eleven can be either: a rich one by Classic's rules is a Classic team, a cheaper one a Sevens team over its budget
    const classic = t.players.length > DRAFT.bb7.max || (good('bb11') && draftCost(t, 'bb11') > (DRAFT.bb7.budget + DRAFT.bb11.budget) / 2);
    const format: FormatId = !good('bb7') && classic ? 'bb11' : 'bb7';
    const unfinished = !played && !faults[format].length && !!tooFew(t, format);
    for (const f of ['bb7', 'bb11'] as const) { const s = tooFew(t, f); if (s) faults[f].unshift(s); }
    return {
        kind: unfinished ? 'draft' : faults[format].length ? 'open' : played ? 'evolved' : 'new',
        format, spent: draftCost(t, format), budget: DRAFT[format].budget, faults, ...common, byHand: played ? handChanges(t, entries, format, first) : [],
    };
}

/** Why a league doesn't take this team, or null if it does. `back`: it was in this very league before. */
export function entryRefusal(r: TeamRecord, format: FormatId, entry: LeagueEntry, back = false): string | null {
    if (r.redrafting) return 'Its redraft isn’t finished.';
    if (entry === 'open' || back) return null;
    if (entry === 'new' && r.played) return 'It has played league games already: this league takes new teams only.';
    const f = r.faults[format];
    if (f.length) return f.join(' ');
    return r.due ? 'It has played a season: redraft it for the next one first, on its own page.' : null;
}

export const TEAM_KIND: Record<TeamKind, { name: string; note: string }> = {
    draft: { name: 'Draft unfinished', note: 'Not enough players to take the field yet.' },
    new: { name: 'New team', note: 'Drafted by the rules, and yet to play in a league.' },
    evolved: { name: 'Evolved team', note: 'Drafted by the rules; its league games have changed it since.' },
    open: { name: 'Open play only', note: 'Not drafted by the rules: for friendlies and open leagues.' },
};
export const LEAGUE_ENTRY: Record<LeagueEntry, { name: string; note: string }> = {
    new: { name: 'New teams', note: 'Freshly drafted within the budget: everyone starts level.' },
    rules: { name: 'By the rules', note: 'New teams within the budget, and teams from earlier leagues once redrafted for the new season.' },
    open: { name: 'Open', note: 'Any team at all, whatever it cost and however it was made.' },
};
