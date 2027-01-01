// Between two seasons (BB2025 rulebook, "Off-season and re-drafting"; Spike! Journal 22 for Sevens): the men rest, some
// Sevens players are called away, and the coach builds the team anew on a fresh budget, paying each old hand his value
// and an agent's fee. Two ledger entries: `offseason` (the dice, rolled by the server) and `redraft` (the coach's
// choices), then a `hire` for each new man.

import { foldTeam, gp, type EntryBody, type FormatId, type Team, type TeamEntry, type TeamPlayer } from './ledger.js';
import { DRAFT, rosterFaults, tooFew } from './enrol.js';
import { position, prices } from './races.js';

/** The games of the season gone by. */
export interface Season { games: number; wins: number; draws: number }
/** What a coach wants of the new draft. */
export interface RedraftPlan {
    keep: string[];
    hires: { position: string; name: string; sprite: number }[];
    rerolls: number; apothecary: boolean; assistantCoaches: number; cheerleaders: number; fans: number;
}
const CAP: Record<FormatId, number> = { bb7: 750_000, bb11: 1_300_000 };
/** Paid on top of a player's value, for each season he has been through. */
export const AGENT_FEE = 20_000;

export function redraftBudget(treasury: number, s: Season, format: FormatId): number {
    const bonus = format === 'bb7' ? s.wins * 10_000 : s.games * 20_000 + s.wins * 20_000 + s.draws * 10_000;
    return Math.min(CAP[format], DRAFT[format].budget + treasury + bonus);
}

/** The off-season's dice: niggling injuries healed, hatreds forgotten, and in Sevens the men called up to the first team. */
export function rollOffseason(t: Team, s: Season, format: FormatId, d6: () => number): Extract<EntryBody, { kind: 'offseason' }> {
    const healed: string[] = [], calm: { pid: string; skill: string }[] = [], called: string[] = [];
    for (const p of t.players) {
        for (let i = 0; i < (p.niggling ?? 0); i++) if (d6() + (t.apothecary ? 1 : 0) >= 4) healed.push(p.pid);
        for (const skill of p.extra) if (skill.startsWith('Hatred') && d6() >= 4) calm.push({ pid: p.pid, skill });
        if (format === 'bb7' && p.extra.length && d6() === 1) called.push(p.pid);
    }
    return { kind: 'offseason', format, budget: redraftBudget(t.treasury, s, format), season: s, healed, calm, called };
}

export const rehireCost = (p: TeamPlayer) => p.cost + (p.seasons ?? 0) * AGENT_FEE;
export function redraftCost(t: Team, plan: RedraftPlan, format: FormatId): number {
    const c = prices(t.race, format);
    return t.players.filter(p => plan.keep.includes(p.pid)).reduce((s, p) => s + rehireCost(p), 0)
        + plan.hires.reduce((s, h) => s + (position(t.race, h.position)?.cost ?? 0), 0)
        + plan.rerolls * c.reroll + (plan.apothecary ? c.apothecary : 0) + plan.assistantCoaches * c.assistantCoach + plan.cheerleaders * c.cheerleader
        + Math.max(0, plan.fans - 1) * c.dedicatedFan;
}

/** The ledger entries a plan makes; new men are numbered on from `hired`, the hires the team has ever made. */
export function redraftEntries(t: Team, plan: RedraftPlan, hired: number): EntryBody[] {
    const { format, budget } = t.redraft!, spent = redraftCost(t, plan, format);
    const { rerolls, apothecary, assistantCoaches, cheerleaders, fans } = plan;
    return [
        { kind: 'redraft', format, budget, spent, keep: plan.keep, rerolls, apothecary, assistantCoaches, cheerleaders, fans },
        ...plan.hires.map((h, i): EntryBody => ({ kind: 'hire', pid: `p${hired + i + 1}`, position: h.position, name: h.name, sprite: h.sprite })),
    ];
}
/** The team a plan makes. */
export function redraftedTeam(t: Team, past: TeamEntry[], plan: RedraftPlan): Team {
    const hired = past.filter(e => e.body.kind === 'hire').length;
    return foldTeam(t.id, t.owner, [...past, ...redraftEntries(t, plan, hired).map((body): TeamEntry => ({ id: 0, teamId: t.id, body, author: '', source: 'redraft', at: 0 }))]);
}
/** What stands against a plan: nothing, or it can't be signed. */
export function redraftFaults(t: Team, past: TeamEntry[], plan: RedraftPlan): string[] {
    if (!t.redraft) return ['The off-season hasn’t come yet.'];
    const { format, budget } = t.redraft, over = redraftCost(t, plan, format) - budget, n = redraftedTeam(t, past, plan), few = tooFew(n, format);
    return [...(over > 0 ? [`${gp(over)} over the budget.`] : []), ...(few ? [few] : []), ...rosterFaults(n, format, true)];
}
/** A plan from a client, checked for shape; null if it makes no sense. */
export function validPlan(t: Team, b: unknown): RedraftPlan | null {
    const p = b as RedraftPlan, n = (v: unknown, lo = 0) => Number.isInteger(v) && (v as number) >= lo && (v as number) <= 20;
    if (!p || typeof p !== 'object' || !Array.isArray(p.keep) || !Array.isArray(p.hires) || p.hires.length > 20) return null;
    if (new Set(p.keep).size < p.keep.length || !p.keep.every(k => t.players.some(x => x.pid === k))) return null;
    if (!p.hires.every(h => h && position(t.race, h.position) && typeof h.name === 'string' && h.name.trim() && h.name.length <= 40 && Number.isInteger(h.sprite) && h.sprite >= 0)) return null;
    if (!n(p.rerolls) || !n(p.assistantCoaches) || !n(p.cheerleaders) || !n(p.fans, 1) || typeof p.apothecary !== 'boolean') return null;
    return { keep: [...p.keep], hires: p.hires.map(h => ({ position: h.position, name: h.name.trim(), sprite: h.sprite })), rerolls: p.rerolls, apothecary: p.apothecary, assistantCoaches: p.assistantCoaches, cheerleaders: p.cheerleaders, fans: p.fans };
}
