// The inducement lists: what a team may buy for a match, at what price, how many — BB2025 Core Rules pp. 142-149 for
// Classic, Spike! Journal 22 for Sevens — and how the purchases go into the rules kernel's TeamDef.
// Prices as of the latest FAQ (Prayers to Nuffle went from 10,000 to 25,000 gp).

import { TRAINING_SKILLS, type Coach, type Induced, type Measure, type PlayerDef, type Prayer, type RulesetId, type TeamDef } from '@bb/rules';
import { teamRules, teamValue, type Team } from './ledger.js';
import { RACES } from './races.js';
import type { Profile } from './rosters.js';

export type InducementKey = Exclude<keyof Induced, 'debugPrayers' | 'debugMeasures'> | 'bribes' | 'mercenaries';
export interface InducementDef {
    key: InducementKey; name: string; max: number; cost: number;
    /** What it does, in a line. */
    text: string;
    /** A price or limit set by a team special rule ("Bribery and Corruption"). */
    because?: string;
}
/** Bought for one match: how many of each, and the Mercenaries hired. */
export interface Picks {
    n: Partial<Record<InducementKey, number>>; mercs: Merc[];
    /** Debug (Practice with ?debug): these Prayers and Desperate Measures instead of rolling. */
    debug?: { prayers?: Prayer[]; measures?: Measure[] };
}
export interface Merc { pos: string; skill?: string }
export const NO_PICKS: Picks = { n: {}, mercs: [] };

/** Races that may not hire an Apothecary (so no Wandering Apothecaries either). */
const NO_APOTHECARY = new Set(['necromantic', 'undead', 'shamblingundead', 'tombkings', 'nurgle']);

export interface TeamFacts { race: string; specialRules?: string[] }
const rulesOfTeam = (t: TeamFacts) => t.specialRules ?? RACES[t.race]?.specialRules ?? [];
const hasRule = (t: TeamFacts, re: RegExp) => rulesOfTeam(t).some(r => re.test(r));

/** Everything this team may buy for a match in this format. */
export function inducementList(ruleset: RulesetId, team: TeamFacts): InducementDef[] {
    const corrupt = hasRule(team, /^Bribery and Corruption$/);
    const undead = hasRule(team, /^Masters? of Undeath$/);
    const nurgle = hasRule(team, /^Favoured of Nurgle$/);
    const lowCost = hasRule(team, /^Low Cost Linemen$/);
    const halflings = team.race === 'halflings' || hasRule(team, /^Halfling Thimble Cup$/);
    const apo = !NO_APOTHECARY.has(team.race);
    const BC = corrupt ? 'Bribery and Corruption' : undefined;
    const out: (InducementDef | false)[] = ruleset === 'bb11' ? [
        { key: 'prayers', name: 'Prayers to Nuffle', max: 3, cost: 25_000, text: 'A roll each on the D16 Prayers table before the game (duplicates re-rolled); each lasts the game.' },
        { key: 'assistantCoaches', name: 'Part-time Assistant Coaches', max: 5, cost: 20_000, text: '+1 assistant coach each for the game (Brilliant Coaching).' },
        { key: 'cheerleaders', name: 'Temp Agency Cheerleaders', max: 5, cost: 5_000, text: '+1 cheerleader each for the game (Cheering Fans).' },
        { key: 'mascot', name: 'Team Mascot', max: 1, cost: 25_000, text: 'An extra team re-roll each half that works on a 4+ (on 1–3 use another); may re-roll a 1 for Cheering Fans.' },
        { key: 'weatherMage', name: 'Weather Mage', max: 1, cost: 25_000, text: 'Once, at the start of a turn: roll on the Weather table, ±2 of thy choosing.' },
        { key: 'kegs', name: "Blitzer's Best Kegs", max: 2, cost: 50_000, text: '+1 each to KO recovery rolls.' },
        { key: 'bribes', name: 'Bribes', max: corrupt ? 6 : 3, cost: corrupt ? 50_000 : 100_000, text: 'After a send-off (and any argument), a 2+ keeps the player on and there is no turnover.', ...(BC ? { because: BC } : {}) },
        { key: 'extraTraining', name: 'Extra Team Training', max: 8, cost: 100_000, text: 'One more team re-roll each.' },
        undead && { key: 'mortuaryAssistant', name: 'Mortuary Assistant', max: 1, cost: 100_000, text: 'Once a game, re-roll a failed Regeneration roll.', because: 'Masters of Undeath' },
        nurgle && { key: 'plagueDoctor', name: 'Plague Doctor', max: 1, cost: 100_000, text: 'Once a game, re-roll a failed Regeneration roll, or use him as an apothecary.', because: 'Favoured of Nurgle' },
        lowCost && { key: 'riotousRookies', name: 'Riotous Rookies', max: 1, cost: 150_000, text: '2D3+1 more journeymen for the game.', because: 'Low Cost Linemen' },
        apo && { key: 'wanderingApothecaries', name: 'Wandering Apothecaries', max: 2, cost: 100_000, text: 'Each is an apothecary for one use.' },
        { key: 'chef', name: 'Halfling Master Chef', max: 1, cost: halflings ? 100_000 : 300_000, text: 'Each half, 3D6: every 4+ is a re-roll for thee and one less for them.', ...(halflings ? { because: 'Halfling team' } : {}) },
        { key: 'biasedReferee', name: 'Biased Referee (Dodgy League Rep)', max: 1, cost: corrupt ? 80_000 : 120_000, text: 'Their fouls get the fouler sent off on a 5+ too; +1 to argue the call.', ...(BC ? { because: BC } : {}) },
        { key: 'bugman', name: 'Josef Bugman', max: 1, cost: 100_000, text: '+1 to KO recovery; once, after set-up, set D3 players up again.' },
        { key: 'mercenaries', name: 'Mercenaries', max: 3, cost: 30_000, text: 'A player of thy roster for this game at his price +30,000 (Loner 4+); a Primary skill +50,000.' },
        { key: 'wizard', name: 'Sports-Wizard', max: 1, cost: 150_000, text: 'Once, between turns: Fireball (each player in or next to a square, 4+ knocked down) or Zap! (a player becomes a frog).' },
    ] : [
        { key: 'cheerleaders', name: 'Temp Agency Cheerleaders', max: 2, cost: 15_000, text: '+1 cheerleader each for the game (Cheering Fans).' },
        { key: 'assistantCoaches', name: 'Part-time Assistant Coaches', max: 2, cost: 15_000, text: '+1 assistant coach each for the game (Brilliant Coaching).' },
        { key: 'kegs', name: "Blitzer's Best Kegs", max: 2, cost: 50_000, text: '+1 each to KO recovery rolls.' },
        { key: 'prayers', name: 'Prayers to Nuffle', max: 2, cost: 5_000, text: 'A roll each on the Sevens D8 Prayers table before the game (duplicates re-rolled).' },
        { key: 'extraTraining', name: 'Extra Team Training', max: 6, cost: 125_000, text: 'One more team re-roll each.' },
        { key: 'bribes', name: 'Bribes', max: 2, cost: corrupt ? 50_000 : 100_000, text: 'After a send-off (and any argument), a 2+ keeps the player on and there is no turnover.', ...(BC ? { because: BC } : {}) },
        apo && { key: 'wanderingApothecaries', name: 'Wandering Apothecary', max: 1, cost: 100_000, text: 'An apothecary for one use.' },
        undead && { key: 'mortuaryAssistant', name: 'Mortuary Assistant', max: 1, cost: 100_000, text: 'Once a game, re-roll a failed Regeneration roll.', because: 'Masters of Undeath' },
        nurgle && { key: 'plagueDoctor', name: 'Plague Doctor', max: 1, cost: 100_000, text: 'Once a game, re-roll a failed Regeneration roll, or use him as an apothecary.', because: 'Favoured of Nurgle' },
        { key: 'chef', name: 'Halfling Master Chef', max: 1, cost: halflings ? 100_000 : 300_000, text: 'Each half, 3D6: every 4+ is a re-roll for thee and one less for them.', ...(halflings ? { because: 'Halfling team' } : {}) },
        { key: 'desperateMeasures', name: 'Desperate Measures', max: 5, cost: 50_000, text: 'A roll each on the D8 Desperate Measures table (duplicates re-rolled), each to use once.' },
    ];
    return out.filter((d): d is InducementDef => !!d);
}

/** Not in the app yet, with the reason: shown under the list so nothing is silently missing. */
export const NOT_YET: Partial<Record<RulesetId, string>> = {
    bb11: 'Star Players (0-2) are not in the app yet.',
};

// ── Mercenaries ──────────────────────────────────────────────────────────

/** The positions a Mercenary may be hired from, at their roster price. */
export function mercenaryPositions(race: string, profiles?: Record<string, Profile>): { pos: string; cost: number; profile: Profile }[] {
    const ps = RACES[race]?.positions;
    if (ps) return ps.map(p => ({ pos: p.pos, cost: p.cost, profile: { ma: p.ma, st: p.st, ag: p.ag, pa: p.pa, av: p.av, skills: p.skills, cost: p.cost } }));
    return Object.entries(profiles ?? {}).filter(([, p]) => p.cost !== undefined).map(([pos, p]) => ({ pos, cost: p.cost!, profile: p }));
}
export const MERC_FEE = 30_000, MERC_SKILL = 50_000;
export const mercCost = (positionCost: number, skill?: string) => positionCost + MERC_FEE + (skill ? MERC_SKILL : 0);

// ── what it costs, and into the TeamDef ──────────────────────────────────

export function picksCost(list: InducementDef[], picks: Picks, race: string, profiles?: Record<string, Profile>): number {
    let total = 0;
    for (const d of list) if (d.key !== 'mercenaries') total += (picks.n[d.key] ?? 0) * d.cost;
    const pos = mercenaryPositions(race, profiles);
    for (const m of picks.mercs) total += mercCost(pos.find(p => p.pos === m.pos)?.cost ?? 0, m.skill);
    return total;
}

/** The team for the match: its own, plus what it bought (Bribes, the rest as `inducements`, Mercenaries as players). */
export function withInducements(def: TeamDef, list: InducementDef[], picks: Picks, race: string, profiles?: Record<string, Profile>): TeamDef {
    const ind: Induced = {};
    for (const d of list) {
        const n = Math.min(picks.n[d.key] ?? 0, d.max);
        if (n > 0 && d.key !== 'bribes' && d.key !== 'mercenaries') ind[d.key as Exclude<InducementKey, 'bribes' | 'mercenaries'>] = n;
    }
    if (picks.debug?.prayers?.length && list.some(d => d.key === 'prayers')) ind.debugPrayers = [...picks.debug.prayers];
    if (picks.debug?.measures?.length && list.some(d => d.key === 'desperateMeasures')) ind.debugMeasures = [...picks.debug.measures];
    const pos = mercenaryPositions(race, profiles);
    const mercs: PlayerDef[] = list.some(d => d.key === 'mercenaries') ? picks.mercs.slice(0, 3).flatMap((m, i) => {
        const p = pos.find(x => x.pos === m.pos)?.profile;
        if (!p) return [];
        const skills = [...p.skills.filter(k => k !== 'Loner'), 'Loner', ...(m.skill && !p.skills.includes(m.skill) ? [m.skill] : [])];
        return [{ name: `Mercenary ${i + 1}`, position: m.pos, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa ?? null, av: p.av, skills, loner: 4, mercenary: true }];
    }) : [];
    const bribes = list.some(d => d.key === 'bribes') ? Math.min(picks.n.bribes ?? 0, list.find(d => d.key === 'bribes')!.max) : 0;
    return {
        ...def,
        ...(bribes ? { bribes } : { bribes: 0 }),
        ...(Object.keys(ind).length ? { inducements: ind } : {}),
        players: [...def.players, ...mercs],
    };
}

/**
 * Petty cash (BB2025 pre-game sequence): the team with the higher Current Team Value may spend its Treasury first; the
 * other then gets the difference plus what the first spent, and may add up to 50,000 gp of its own Treasury. Equal
 * values: neither may spend Treasury. Returns what each side may spend, given what the favourite spends.
 */
export function pettyCash(tv: { home?: number; away?: number }, treasury: { home?: number; away?: number }, favouriteSpends = 0): { home: number; away: number; underdog: 'home' | 'away' | null } {
    const h = tv.home, a = tv.away;
    if (h === undefined || a === undefined || h === a) return { home: 0, away: 0, underdog: null };
    const under = h < a ? 'home' : 'away', over = under === 'home' ? 'away' : 'home';
    const diff = Math.abs(h - a);
    return {
        [over]: treasury[over] ?? 0,
        [under]: diff + favouriteSpends + Math.min(50_000, treasury[under] ?? 0),
        underdog: under,
    } as { home: number; away: number; underdog: 'home' | 'away' };
}

// ── before a league match in the app ─────────────────────────────────────

export interface PrepState {
    tv: Record<Coach, number>;
    underdog: Coach | null;
    lists: Record<Coach, InducementDef[]>;
    cost: Record<Coach, number>;
    /** What each side may spend, given what the favourite has spent. */
    budget: Record<Coach, number>;
    /** The part of each side's spending that comes out of its treasury (petty cash goes first). */
    fromTreasury: Record<Coach, number>;
    /** Whose coach is to choose now: the favourite (from its treasury), then the underdog. Null: ready to play. */
    due: Coach | null;
}
/** Where the inducements of a match stand. A side that can't afford anything isn't asked. */
export function prepState(teams: Record<Coach, Team>, picks: Partial<Record<Coach, Picks>>, ruleset: RulesetId): PrepState {
    const both = <T>(f: (c: Coach) => T): Record<Coach, T> => ({ home: f('home'), away: f('away') });
    const tv = both(c => teamValue(teams[c], ruleset)), treasury = both(c => teams[c].treasury);
    const lists = both(c => inducementList(ruleset, { race: teams[c].race, specialRules: teamRules(teams[c]) }));
    const cost = both(c => picksCost(lists[c], picks[c] ?? NO_PICKS, teams[c].race));
    const under = pettyCash(tv, treasury).underdog;
    if (!under) return { tv, underdog: null, lists, cost, budget: { home: 0, away: 0 }, fromTreasury: { home: 0, away: 0 }, due: null };
    const fav: Coach = under === 'home' ? 'away' : 'home';
    const cash = pettyCash(tv, treasury, cost[fav]);
    const budget = { home: cash.home, away: cash.away };
    const petty = Math.abs(tv.home - tv.away) + cost[fav];
    const canBuy = (c: Coach) => lists[c].some(d => d.key !== 'mercenaries' && d.cost <= budget[c]);
    const due = [fav, under].find(c => !picks[c] && canBuy(c)) ?? null;
    return { tv, underdog: under, lists, cost, budget, due, fromTreasury: both(c => (c === fav ? cost[c] : Math.max(0, cost[c] - petty))) };
}

/** A coach's choice as sent by his browser, checked against his list: null if anything in it isn't on offer. */
export function validPicks(raw: unknown, list: InducementDef[], race: string): Picks | null {
    const r = raw as { n?: unknown; mercs?: unknown } | null;
    if (!r || typeof r !== 'object' || !r.n || typeof r.n !== 'object' || !Array.isArray(r.mercs)) return null;
    const n: Picks['n'] = {};
    for (const [k, v] of Object.entries(r.n as Record<string, unknown>)) {
        if (v === 0 || v === undefined) continue;
        const d = list.find(x => x.key === k && x.key !== 'mercenaries');
        if (!d || !Number.isInteger(v) || (v as number) < 0 || (v as number) > d.max) return null;
        n[d.key] = v as number;
    }
    const most = list.find(d => d.key === 'mercenaries')?.max ?? 0, positions = mercenaryPositions(race);
    if (r.mercs.length > most) return null;
    const mercs: Merc[] = [];
    for (const m of r.mercs as { pos?: unknown; skill?: unknown }[]) {
        const p = positions.find(x => x.pos === m?.pos);
        if (!p || (m.skill !== undefined && !(TRAINING_SKILLS as readonly unknown[]).includes(m.skill))) return null;
        mercs.push({ pos: p.pos, ...(m.skill ? { skill: m.skill as string } : {}) });
    }
    return { n, mercs };
}

/** The computer's shopping: re-rolls first, then what it knows how to use, as far as the money goes. */
export function autoPicks(list: InducementDef[], budget: number, hasSecretWeapon = false): Picks {
    const order: InducementKey[] = [
        ...(hasSecretWeapon ? ['bribes' as const] : []), 'extraTraining', 'wanderingApothecaries', 'prayers', 'desperateMeasures', 'chef',
        'bribes', 'kegs', 'mascot', 'biasedReferee', 'bugman', 'assistantCoaches', 'cheerleaders', 'mortuaryAssistant', 'plagueDoctor',
    ];
    const n: Picks['n'] = {};
    let left = budget;
    for (const key of order) {
        const d = list.find(x => x.key === key);
        if (!d) continue;
        while ((n[key] ?? 0) < d.max && d.cost <= left) { n[key] = (n[key] ?? 0) + 1; left -= d.cost; }
    }
    return { n, mercs: [] };
}
