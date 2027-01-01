// A team is its history. Nothing about a team is ever edited in place: every
// change (hiring, a skill, a new name, gold in the treasury) is an entry with an
// author, and the team as it stands is the fold of its entries. Undoing a change
// is another entry. Leagues build on this: post-game updates and commissioner
// fixes are entries too (see docs/design.md, "Leagues & team management").

import { rulesOf, setupDepth, type RulesetId, type TeamDef } from '@bb/rules';
import { FAVOUR_RULE, FAVOURS, position, prices, RACE_NAMES, RACES, REROLL_COST, STAFF_COSTS, STAFF_LIMITS } from './races.js';
import { rosterFaults, tooFew } from './enrol.js';
import { journeymanDef, type RGB, type Roster } from './rosters.js';
import { better, clampStat, STAT_KEYS, STAT_LABEL, type StatKey } from './stats.js';

export type EntryBody =
    | { kind: 'create'; race: string; name: string; colour: RGB; awayColour: RGB }
    | { kind: 'rename'; name: string }
    | { kind: 'colours'; colour: RGB; awayColour: RGB }
    | { kind: 'hire'; pid: string; position: string; name: string; sprite: number; /** Taken from the treasury (hired after the draft). */ paid?: number }
    | { kind: 'fire'; pid: string }
    | { kind: 'renamePlayer'; pid: string; name: string }
    | { kind: 'skill'; pid: string; skill: string; add: boolean }
    /** A characteristic changed: an advancement or an injury. `delta` applies to the stored number (AG/PA: −1 is better). */
    | { kind: 'stat'; pid: string; stat: StatKey; delta: number }
    /** The player's value changed (advancements raise it): counts in team value. */
    | { kind: 'value'; pid: string; delta: number }
    /** Sevens: this Lineman is the team's Veteran (MA −1, a re-roll once a game); the previous one, if any, steps down. */
    | { kind: 'veteran'; pid: string }
    /** Team Captain (Humans, Orcs): this player is the captain (Pro for free); the previous one, if any, steps down. */
    | { kind: 'captain'; pid: string }
    /** "Favoured of…" (Chaos Chosen): the god the team follows; a later entry changes it. */
    | { kind: 'favour'; god: string }
    | { kind: 'staff'; rerolls?: number; apothecary?: boolean; assistantCoaches?: number; cheerleaders?: number; fans?: number; paid?: number }
    | { kind: 'treasury'; delta: number }
    /** Star Player Points earned (a league game) or spent (an advancement): `delta` is added to the player's SPP. */
    | { kind: 'spp'; pid: string; delta: number }
    /**
     * The coach's own Kicking or Receiving set-up for a format: who stands where, `d` rows behind the line of scrimmage
     * (0 = on it). No spots: back to the default formation. The formation button in a match uses it.
     */
    | { kind: 'formation'; format: FormatId; role: FormationRole; spots: Spot[] }
    /** Hurt in a game: he misses the next one (`si`: a niggling injury too; `li`: the coach lowers a characteristic). */
    | { kind: 'injury'; pid: string; result: 'sh' | 'si' | 'li' }
    /** He has sat out the game he had to miss: fit again. */
    | { kind: 'recover'; pid: string }
    /** Killed in a game: off the roster, remembered among the fallen. `by`: who did it. */
    | { kind: 'death'; pid: string; by?: string }
    /** A season over (shared/redraft.ts): the dice of the off-season, and the gold for the new draft. Written by the server. */
    | { kind: 'offseason'; format: FormatId; budget: number; season: { games: number; wins: number; draws: number }; healed: string[]; calm: { pid: string; skill: string }[]; called: string[] }
    /** The team built anew for the next season: who stays, the staff; what is left of the budget is the treasury. New men follow as `hire`s. */
    | { kind: 'redraft'; format: FormatId; budget: number; spent: number; keep: string[]; rerolls: number; apothecary: boolean; assistantCoaches: number; cheerleaders: number; fans: number }
    | { kind: 'retire' }
    | { kind: 'restore' }
    /** Take back an earlier entry (a misclick). Taking back a `revoke` puts the entry back. */
    | { kind: 'revoke'; id: number };

/** The formats a team keeps formations for: Sevens and Classic. */
export type FormatId = 'bb7' | 'bb11';
export type FormationRole = 'kick' | 'receive';
/** A player's square in a saved formation. */
export interface Spot { pid: string; x: number; d: number }
export type Formations = Partial<Record<FormatId, Partial<Record<FormationRole, Spot[]>>>>;

export interface TeamEntry {
    id: number;
    teamId: string;
    body: EntryBody;
    author: string;          // username
    reason?: string;
    source: string;          // 'manual' | 'match:<id>' | 'league:<id>' | 'redraft'
    at: number;              // ms
}

export interface TeamPlayer {
    pid: string; name: string; position: string; sprite: number;
    ma: number; st: number; ag: number; pa: number | null; av: number;
    skills: string[];        // the position's own skills, then extras
    extra: string[];         // skills added on top of the position's
    cost: number;            // the position's cost plus any value entries
    veteran?: boolean;       // Sevens: the team's Veteran (his MA −1 is in `ma`)
    captain?: boolean;       // Team Captain: plays with Pro (not in `skills`, not in value)
    spp?: number;            // Star Player Points (league games)
    missNext?: boolean;      // hurt: he misses the next league game
    niggling?: number;       // niggling injuries (Classic)
    seasons?: number;        // seasons he has been through with the team
}

/** A player killed in a game. */
export interface Fallen extends TeamPlayer { by?: string; at: number }

export interface Team {
    id: string;
    owner: string;
    race: string;
    name: string;
    colour: RGB;
    awayColour: RGB;
    players: TeamPlayer[];
    rerolls: number;
    apothecary: boolean;
    assistantCoaches: number;
    cheerleaders: number;
    fans: number;
    treasury: number;
    /** Saved Kicking and Receiving set-ups, per format. */
    formations: Formations;
    /** "Favoured of…": the god chosen, if the team has that rule. */
    favour?: string;
    /** The players killed in league games, in order. */
    fallen?: Fallen[];
    /** In a game's snapshot (`fitTeam`): who sits this one out. They are not in `players`. */
    out?: { pid: string; name: string }[];
    /** Between seasons: the gold for the redraft the coach has yet to do. */
    redraft?: { format: FormatId; budget: number };
    retired: boolean;
    created: number;
    updated: number;
}

const clampInt = (n: unknown, lo = 0, hi = 99) => Math.max(lo, Math.min(hi, Math.floor(Number(n) || 0)));

/** Entries taken back, and by which `revoke` (read from the end: a later word wins). */
export function revokedBy(entries: TeamEntry[]): Map<number, number> {
    const out = new Map<number, number>();
    for (let i = entries.length - 1; i >= 0; i--) {
        const e = entries[i]!;
        if (out.has(e.id)) continue;
        if (e.body.kind === 'revoke' && !out.has(e.body.id)) out.set(e.body.id, e.id);
    }
    return out;
}

/** Players off the roster, and out of the saved formations. */
function leave(t: Team, gone: (p: { pid: string }) => boolean) {
    t.players = t.players.filter(p => !gone(p));
    for (const f of Object.values(t.formations)) for (const r of ['kick', 'receive'] as const) if (f[r]) f[r] = f[r]!.filter(q => !gone(q));
}

/** The team as it stands after its entries, oldest first. */
export function foldTeam(id: string, owner: string, entries: TeamEntry[]): Team {
    const t: Team = {
        id, owner, race: 'humans', name: 'Unnamed', colour: [200, 30, 30], awayColour: [230, 230, 230], players: [],
        rerolls: 0, apothecary: false, assistantCoaches: 0, cheerleaders: 0, fans: 1, treasury: 0, formations: {}, retired: false,
        created: entries[0]?.at ?? 0, updated: entries[entries.length - 1]?.at ?? 0,
    };
    const revoked = revokedBy(entries.filter(e => e.id > 0));
    for (const { id: eid, body: b, at } of entries) {
        if (eid > 0 && revoked.has(eid)) continue;
        switch (b.kind) {
            case 'create': t.race = b.race; t.name = b.name; t.colour = b.colour; t.awayColour = b.awayColour; break;
            case 'rename': t.name = b.name; break;
            case 'colours': t.colour = b.colour; t.awayColour = b.awayColour; break;
            case 'hire': {
                const pd = position(t.race, b.position);
                if (!pd) break;
                t.players.push({ pid: b.pid, name: b.name, position: pd.pos, sprite: b.sprite, ma: pd.ma, st: pd.st, ag: pd.ag, pa: pd.pa, av: pd.av,
                    skills: [...pd.skills], extra: [], cost: pd.cost });
                if (b.paid) t.treasury = Math.max(0, t.treasury - b.paid);
                break;
            }
            case 'injury': {
                const p = t.players.find(x => x.pid === b.pid);
                if (!p) break;
                p.missNext = true;
                if (b.result === 'si') p.niggling = (p.niggling ?? 0) + 1;
                break;
            }
            case 'recover': { const p = t.players.find(x => x.pid === b.pid); if (p) delete p.missNext; break; }
            case 'fire': case 'death':
                if (b.kind === 'death') { const p = t.players.find(x => x.pid === b.pid); if (p) (t.fallen ??= []).push({ ...p, ...(b.by ? { by: b.by } : {}), at }); }
                leave(t, p => p.pid === b.pid);
                break;
            case 'offseason':
                leave(t, p => b.called.includes(p.pid));
                for (const p of t.players) {
                    p.seasons = (p.seasons ?? 0) + 1;
                    delete p.missNext;
                    const n = (p.niggling ?? 0) - b.healed.filter(x => x === p.pid).length;
                    if (n > 0) p.niggling = n; else delete p.niggling;
                    for (const c of b.calm) if (c.pid === p.pid) { p.skills = p.skills.filter(s => s !== c.skill); p.extra = p.extra.filter(s => s !== c.skill); }
                }
                t.redraft = { format: b.format, budget: b.budget };
                break;
            case 'redraft':
                leave(t, p => !b.keep.includes(p.pid));
                Object.assign(t, { rerolls: b.rerolls, apothecary: b.apothecary, assistantCoaches: b.assistantCoaches, cheerleaders: b.cheerleaders, fans: b.fans, treasury: Math.max(0, b.budget - b.spent) });
                delete t.redraft;
                break;
            case 'renamePlayer': { const p = t.players.find(x => x.pid === b.pid); if (p) p.name = b.name; break; }
            case 'skill': {
                const p = t.players.find(x => x.pid === b.pid);
                if (!p) break;
                if (b.add && !p.skills.includes(b.skill)) { p.skills.push(b.skill); p.extra.push(b.skill); }
                if (!b.add) { p.skills = p.skills.filter(s => s !== b.skill); p.extra = p.extra.filter(s => s !== b.skill); }
                break;
            }
            case 'stat': {
                const p = t.players.find(x => x.pid === b.pid);
                if (!p || !STAT_KEYS.includes(b.stat)) break;
                const d = Math.trunc(Number(b.delta) || 0);
                if (b.stat === 'pa') { if (p.pa !== null) p.pa = clampStat('pa', p.pa + d); }
                else p[b.stat] = clampStat(b.stat, p[b.stat] + d);
                break;
            }
            case 'value': {
                const p = t.players.find(x => x.pid === b.pid);
                if (p) p.cost = Math.max(0, p.cost + Math.trunc(Number(b.delta) || 0));
                break;
            }
            case 'veteran': {
                const p = t.players.find(x => x.pid === b.pid);
                if (!p || p.veteran) break;
                for (const o of t.players) if (o.veteran) { o.veteran = false; o.ma += 1; }   // one Veteran at a time
                p.veteran = true; p.ma = Math.max(1, p.ma - 1);
                break;
            }
            case 'captain': {
                const p = t.players.find(x => x.pid === b.pid);
                if (!p) break;
                for (const o of t.players) delete o.captain;   // one captain at a time
                p.captain = true;
                break;
            }
            case 'favour': t.favour = b.god; break;
            case 'staff':
                if (b.rerolls !== undefined) t.rerolls = clampInt(b.rerolls);
                if (b.apothecary !== undefined) t.apothecary = !!b.apothecary;
                if (b.assistantCoaches !== undefined) t.assistantCoaches = clampInt(b.assistantCoaches);
                if (b.cheerleaders !== undefined) t.cheerleaders = clampInt(b.cheerleaders);
                if (b.fans !== undefined) t.fans = clampInt(b.fans);
                if (b.paid) t.treasury = Math.max(0, t.treasury - b.paid);
                break;
            case 'treasury': t.treasury = Math.max(0, t.treasury + Math.floor(Number(b.delta) || 0)); break;
            case 'spp': { const p = [...t.players, ...(t.fallen ?? [])].find(x => x.pid === b.pid); if (p) p.spp = Math.max(0, (p.spp ?? 0) + Math.trunc(Number(b.delta) || 0)); break; }
            case 'formation': {
                const spots = b.spots.filter(q => t.players.some(p => p.pid === q.pid)).map(q => ({ pid: q.pid, x: q.x, d: q.d }));
                const f = (t.formations[b.format] ??= {});
                if (spots.length) f[b.role] = spots; else delete f[b.role];
                break;
            }
            case 'retire': t.retired = true; break;
            case 'restore': t.retired = false; break;
        }
    }
    return t;
}

/** Gold spent drafting: players, re-rolls and staff (dedicated fans beyond the first included). */
export function teamCost(t: Team) {
    // what the draft paid: the position's price, not what advancements have added since
    return t.players.reduce((s, p) => s + (position(t.race, p.position)?.cost ?? p.cost), 0) + t.rerolls * REROLL_COST + (t.apothecary ? STAFF_COSTS.apothecary : 0)
        + t.assistantCoaches * STAFF_COSTS.assistantCoach + t.cheerleaders * STAFF_COSTS.cheerleader
        + Math.max(0, t.fans - STAFF_LIMITS.fanFactorMin) * STAFF_COSTS.dedicatedFan;
}

/** Team Value: players, re-rolls and sideline staff at their format's prices (not fans, not treasury). */
export function teamValue(t: Team, format: RulesetId = 'bb7') {
    const c = prices(t.race, format);
    return t.players.reduce((s, p) => s + p.cost, 0) + t.rerolls * c.reroll + (t.apothecary ? c.apothecary : 0)
        + t.assistantCoaches * c.assistantCoach + t.cheerleaders * c.cheerleader;
}

/** The team as it can take the pitch now: without the players who miss this game (they are listed in `out`). */
export function fitTeam(t: Team): Team {
    const out = t.players.filter(p => p.missNext).map(p => ({ pid: p.pid, name: p.name }));
    return { ...t, players: t.players.filter(p => !p.missNext), ...(out.length ? { out } : {}) };
}

/** What the team as it stands has against the rules of its format. Shown, never enforced: the coaches decide. (The draft's own faults: `teamRecord`.) */
export function teamWarnings(t: Team, format: FormatId = 'bb7'): string[] {
    const race = RACES[t.race];
    if (!race) return ['Unknown race.'];
    const few = tooFew(t, format), w = [...(few ? [few] : []), ...rosterFaults(t, format)];
    if (format === 'bb7' && t.players.some(p => position(t.race, p.position)?.lineman) && !t.players.some(p => p.veteran))
        w.push('No Veteran yet: a Sevens team names one Lineman (MA −1, a re-roll once a game).');
    if (race.specialRules.includes(FAVOUR_RULE) && !t.favour) w.push(`No god chosen yet: the team is Favoured of ${FAVOURS.join(', ').replace(/, (\w+)$/, ' or $1')}.`);
    if (race.specialRules.includes('Team Captain') && t.players.length && !t.players.some(p => p.captain))
        w.push('No Team Captain yet: name one player who isn’t a Big Guy (he plays with Pro, free).');
    return w;
}

export const gp = (n: number) => `${Math.round(n / 1000).toLocaleString('en')}k`;

/** What the match screen needs to draw the team: names, kit, sprites. */
export function teamRoster(t: Team): Roster {
    return {
        key: t.race, name: t.name, race: t.race, colour: t.colour, awayColour: t.awayColour, rerolls: t.rerolls, apothecary: t.apothecary,
        specialRules: teamRules(t),
        players: t.players.map(p => {
            const pd = position(t.race, p.position);
            const sprite = pd?.sprites[p.sprite % pd.sprites.length] ?? RACES.humans!.positions[1]!.sprites[0]!;
            return { name: p.name, pos: p.position, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa, av: p.av, skills: p.skills, sprite, ...(pd?.loner ? { loner: pd.loner } : {}), ...(p.veteran ? { veteran: true } : {}), ...(p.captain ? { captain: true } : {}) };
        }),
    };
}

/** The team's special rules: the race's, with "Favoured of…" made the god it chose (left out until it chooses). */
export function teamRules(t: Team): string[] {
    return (RACES[t.race]?.specialRules ?? []).flatMap(r => r !== FAVOUR_RULE ? [r] : t.favour ? [`Favoured of ${t.favour}`] : []);
}

/** What the rules engine plays with. */
export function teamDef(t: Team): TeamDef {
    return {
        name: t.name, rerolls: t.rerolls, apothecary: t.apothecary,
        cheerleaders: t.cheerleaders, assistantCoaches: t.assistantCoaches, fanFactor: t.fans,
        specialRules: teamRules(t),
        players: t.players.map(p => ({
            name: p.name, position: p.position, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa, av: p.av, skills: [...p.skills], ...(p.veteran ? { veteran: true } : {}),
            ...(position(t.race, p.position)?.loner ? { loner: position(t.race, p.position)!.loner } : {}),
            ...(p.captain ? { captain: true } : {}),
        })),
        ...(journeymanDef(t.race) ? { journeyman: journeymanDef(t.race) } : {}),
        ...(Object.keys(t.formations).length ? { formations: formationDefs(t) } : {}),
    };
}

/** The saved formations with players as indexes into `teamDef(t).players`, as the rules engine takes them. */
function formationDefs(t: Team): NonNullable<TeamDef['formations']> {
    const out: NonNullable<TeamDef['formations']> = {};
    for (const [format, f] of Object.entries(t.formations) as [FormatId, Partial<Record<FormationRole, Spot[]>>][]) {
        for (const role of ['kick', 'receive'] as const) {
            const spots = (f[role] ?? []).map(q => ({ player: t.players.findIndex(p => p.pid === q.pid), x: q.x, d: q.d })).filter(q => q.player >= 0);
            if (spots.length) (out[format] ??= {})[role] = spots;
        }
    }
    return out;
}

export const FORMAT_NAME: Record<FormatId, string> = { bb7: 'Sevens', bb11: 'Classic' };
export const ROLE_NAME: Record<FormationRole, string> = { kick: 'kicking', receive: 'receiving' };

export const raceName = (key: string) => RACE_NAMES[key] ?? key;

/** A one-line description of an entry, for the team's history. */
export function describeEntry(e: TeamEntry, t?: Team): string {
    const b = e.body;
    const who = (pid: string) => [...(t?.players ?? []), ...(t?.fallen ?? [])].find(p => p.pid === pid)?.name ?? 'a player';
    switch (b.kind) {
        case 'create': return `Founded ${b.name} (${raceName(b.race)}).`;
        case 'rename': return `Renamed the team ${b.name}.`;
        case 'colours': return 'Changed the team colours.';
        case 'hire': return `Hired ${b.name}, ${b.position}${b.paid ? `, for ${gp(b.paid)}` : ''}.`;
        case 'fire': return `Let ${who(b.pid)} go.`;
        case 'injury': return `${who(b.pid)} is hurt: he misses the next game${b.result === 'si' ? ', and has a niggling injury' : b.result === 'li' ? ', and a lasting injury lowers a characteristic' : ''}.`;
        case 'recover': return `${who(b.pid)} is fit again.`;
        case 'death': return `${who(b.pid)} was killed${b.by ? ` by ${b.by}` : ''}.`;
        case 'renamePlayer': return `Renamed a player ${b.name}.`;
        case 'skill': return `${b.add ? 'Gave' : 'Took'} ${b.skill} ${b.add ? 'to' : 'from'} ${who(b.pid)}.`;
        case 'stat': {
            const up = b.delta * better(b.stat) > 0, n = Math.abs(b.delta);
            return `${who(b.pid)}: ${up ? '+' : '−'}${n} ${STAT_LABEL[b.stat]}${up ? '' : ' (injury)'}.`;
        }
        case 'value': return `${who(b.pid)}: value ${b.delta >= 0 ? '+' : '−'}${gp(Math.abs(b.delta))}.`;
        case 'veteran': return `Made ${who(b.pid)} the team's Veteran.`;
        case 'captain': return `Made ${who(b.pid)} the Team Captain.`;
        case 'favour': return `Now Favoured of ${b.god}.`;
        case 'staff': {
            const parts: string[] = [];
            if (b.rerolls !== undefined) parts.push(`re-rolls ${b.rerolls}`);
            if (b.apothecary !== undefined) parts.push(b.apothecary ? 'hired an apothecary' : 'no apothecary');
            if (b.assistantCoaches !== undefined) parts.push(`assistant coaches ${b.assistantCoaches}`);
            if (b.cheerleaders !== undefined) parts.push(`cheerleaders ${b.cheerleaders}`);
            if (b.fans !== undefined) parts.push(`dedicated fans ${b.fans}`);
            return `Staff: ${parts.join(', ')}${b.paid ? ` (paid ${gp(b.paid)})` : ''}.`;
        }
        case 'treasury': return `${b.delta >= 0 ? '+' : '−'}${gp(Math.abs(b.delta))} to the treasury.`;
        case 'spp': return `${who(b.pid)}: ${b.delta >= 0 ? '+' : '−'}${Math.abs(b.delta)} SPP.`;
        case 'formation': return b.spots.length
            ? `Set the ${FORMAT_NAME[b.format]} ${ROLE_NAME[b.role]} formation (${b.spots.length} player${b.spots.length === 1 ? '' : 's'}).`
            : `Back to the default ${FORMAT_NAME[b.format]} ${ROLE_NAME[b.role]} formation.`;
        case 'offseason': return `The season is over: ${b.season.games} game${b.season.games === 1 ? '' : 's'}, ${b.season.wins} won. ${gp(b.budget)} for the redraft.${b.called.length ? ` Called up to the first team: ${b.called.length} player${b.called.length === 1 ? '' : 's'}.` : ''}`;
        case 'redraft': return `Redrafted for a new season: ${b.keep.length} player${b.keep.length === 1 ? '' : 's'} kept, ${gp(b.spent)} of ${gp(b.budget)} spent.`;
        case 'revoke': return 'Took back an earlier change.';
        case 'retire': return 'Retired the team.';
        case 'restore': return 'Brought the team back.';
    }
}

/** Two kit colours the same (the home and away kits must differ). */
export const sameColour = (a: RGB, b: RGB) => a.every((v, i) => v === b[i]);

const badPay = (paid: unknown, t: Team) => (paid === undefined ? null : !Number.isInteger(paid) || (paid as number) < 0 ? 'Bad price.' : (paid as number) > t.treasury ? 'Not enough gold in the treasury.' : null);

/** Check an entry from a client before it goes in the ledger: shape and data only, never the rules. */
export function validEntry(b: unknown, t: Team | null): string | null {
    const e = b as EntryBody;
    if (!e || typeof e !== 'object' || typeof e.kind !== 'string') return 'Malformed entry.';
    const name = (s: unknown) => typeof s === 'string' && s.trim().length > 0 && s.length <= 40;
    const rgb = (c: unknown) => Array.isArray(c) && c.length === 3 && c.every(n => Number.isInteger(n) && n >= 0 && n <= 255);
    if (e.kind === 'create') {
        if (!(!t && RACES[e.race] && name(e.name) && rgb(e.colour) && rgb(e.awayColour))) return 'Bad team.';
        return sameColour(e.colour, e.awayColour) ? 'The home and away kits must be different colours.' : null;
    }
    if (!t) return 'No such team.';
    const hasP = (pid: unknown) => t.players.some(p => p.pid === pid);
    switch (e.kind) {
        case 'rename': return name(e.name) ? null : 'Bad name.';
        case 'colours':
            if (!(rgb(e.colour) && rgb(e.awayColour))) return 'Bad colours.';
            return sameColour(e.colour, e.awayColour) ? 'The home and away kits must be different colours.' : null;
        case 'hire': return position(t.race, e.position) && name(e.name) && Number.isInteger(e.sprite) && e.sprite >= 0 ? badPay(e.paid, t) : 'Bad hire.';
        case 'fire': return hasP(e.pid) ? null : 'No such player.';
        case 'injury': return hasP(e.pid) && ['sh', 'si', 'li'].includes(e.result) ? null : 'Bad injury.';
        case 'recover': return t.players.some(p => p.pid === e.pid && p.missNext) ? null : 'He is fit already.';
        case 'death': return hasP(e.pid) && (e.by === undefined || name(e.by)) ? null : 'No such player.';
        case 'renamePlayer': return hasP(e.pid) && name(e.name) ? null : 'Bad name.';
        case 'skill': return hasP(e.pid) && typeof e.skill === 'string' && e.skill.length > 0 && e.skill.length <= 40 && typeof e.add === 'boolean' ? null : 'Bad skill.';
        case 'stat': {
            const p = t.players.find(x => x.pid === e.pid);
            if (!p) return 'No such player.';
            if (!STAT_KEYS.includes(e.stat) || !Number.isInteger(e.delta) || e.delta === 0 || Math.abs(e.delta) > 3) return 'Bad stat change.';
            return e.stat === 'pa' && p.pa === null ? 'This player has no PA.' : null;
        }
        case 'value': return hasP(e.pid) && Number.isInteger(e.delta) && e.delta !== 0 && Math.abs(e.delta) <= 1_000_000 ? null : 'Bad value.';
        case 'veteran': {
            const p = t.players.find(x => x.pid === e.pid);
            if (!p) return 'No such player.';
            return position(t.race, p.position)?.lineman ? null : 'Only a Lineman can be the Veteran.';
        }
        case 'captain': {
            const p = t.players.find(x => x.pid === e.pid);
            if (!p) return 'No such player.';
            if (!RACES[t.race]?.specialRules.includes('Team Captain')) return 'This team has no Team Captain rule.';
            return p.skills.some(k => k.startsWith('Loner')) ? 'A Big Guy cannot be the Team Captain.' : null;
        }
        case 'favour':
            if (!RACES[t.race]?.specialRules.includes(FAVOUR_RULE)) return 'This team has no Favoured of… rule.';
            return (FAVOURS as readonly string[]).includes(e.god) ? null : 'Not one of the gods on offer.';
        case 'staff': return ['rerolls', 'assistantCoaches', 'cheerleaders', 'fans'].every(k => (e as Record<string, unknown>)[k] === undefined || Number.isInteger((e as Record<string, unknown>)[k]))
            && (e.apothecary === undefined || typeof e.apothecary === 'boolean') ? badPay(e.paid, t) : 'Bad staff.';
        case 'treasury': return Number.isInteger(e.delta) && Math.abs(e.delta) <= 10_000_000 ? null : 'Bad amount.';
        case 'spp': return hasP(e.pid) && Number.isInteger(e.delta) && e.delta !== 0 && Math.abs(e.delta) <= 200 ? null : 'Bad SPP.';
        case 'formation': {
            if (!(e.format === 'bb7' || e.format === 'bb11') || !(e.role === 'kick' || e.role === 'receive') || !Array.isArray(e.spots)) return 'Bad formation.';
            const r = rulesOf({ ruleset: e.format }), depth = setupDepth(e.format);
            if (e.spots.length > r.onPitch) return `No more than ${r.onPitch} players in a formation.`;
            const ok = (q: Spot) => q && hasP(q.pid) && Number.isInteger(q.x) && Number.isInteger(q.d) && q.x >= 0 && q.x < r.cols && q.d >= 0 && q.d < depth;
            if (!e.spots.every(ok)) return 'Bad formation.';
            if (new Set(e.spots.map(q => q.pid)).size < e.spots.length || new Set(e.spots.map(q => `${q.x},${q.d}`)).size < e.spots.length) return 'Bad formation.';
            return null;      // the set-up rules (the line, the wide zones) are the coach's business: a match falls back to the default
        }
        case 'retire': case 'restore': return null;
        case 'revoke': return Number.isInteger(e.id) && e.id > 0 ? null : 'Take back which change?';
        default: return 'Unknown entry.';
    }
}
