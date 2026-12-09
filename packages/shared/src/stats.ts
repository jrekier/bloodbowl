// A player against his position's profile: which characteristics have gone up or down (advancements, injuries)
// and which skills he has on top of the position's. Used by the team pages and the match screen alike.

import { position } from './races.js';

export type StatKey = 'ma' | 'st' | 'ag' | 'pa' | 'av';
export const STAT_KEYS: StatKey[] = ['ma', 'st', 'ag', 'pa', 'av'];
export const STAT_LABEL: Record<StatKey, string> = { ma: 'MA', st: 'ST', ag: 'AG', pa: 'PA', av: 'AV' };
export interface Stats { ma: number; st: number; ag: number; pa: number | null; av: number }

/** AG and PA are target numbers (lower is better); MA, ST and AV are better higher. */
const lowerIsBetter = (k: StatKey) => k === 'ag' || k === 'pa';
/** The change to the stored number that makes this characteristic one step better. */
export const better = (k: StatKey) => (lowerIsBetter(k) ? -1 : 1);
const LIMITS: Record<StatKey, [number, number]> = { ma: [1, 9], st: [1, 8], ag: [1, 6], pa: [1, 6], av: [3, 12] };
export const clampStat = (k: StatKey, v: number) => Math.max(LIMITS[k][0], Math.min(LIMITS[k][1], v));
/** As printed on a roster: "3+" for AG/PA/AV, "–" for no PA. */
export const showStat = (k: StatKey, v: number | null) => (v === null ? '–' : k === 'ma' || k === 'st' ? `${v}` : `${v}+`);

/** 1 better than the position, −1 worse, 0 the same (or nothing to compare with). */
export function trend(k: StatKey, value: number | null, base: number | null | undefined): -1 | 0 | 1 {
    if (value === null || base === null || base === undefined || value === base) return 0;
    return (value - base) * better(k) > 0 ? 1 : -1;
}

export interface Changes {
    /** The position's profile, when the position is known for this race. */
    base: Stats | null;
    trend: Record<StatKey, -1 | 0 | 1>;
    /** Skills on top of the position's own. */
    extra: string[];
    /** Anything at all differs from a fresh player of this position. */
    any: boolean;
}

/**
 * How this player differs from a fresh player of his position. `profile` stands in for a position the race data
 * doesn't have (a league team of a race the app has no roster for).
 */
export function changes(race: string, pos: string, p: Stats & { skills: string[]; veteran?: boolean }, profile?: Stats & { skills: string[] }): Changes {
    const pd = position(race, pos) ?? profile;
    // the Veteran's MA −1 is part of being the Veteran, not an injury
    const base: Stats | null = pd ? { ma: pd.ma - (p.veteran ? 1 : 0), st: pd.st, ag: pd.ag, pa: pd.pa, av: pd.av } : null;
    const t = Object.fromEntries(STAT_KEYS.map(k => [k, base ? trend(k, p[k], base[k]) : 0])) as Record<StatKey, -1 | 0 | 1>;
    const extra = pd ? p.skills.filter(s => !pd.skills.includes(s)) : [];
    return { base, trend: t, extra, any: extra.length > 0 || STAT_KEYS.some(k => t[k] !== 0) };
}
