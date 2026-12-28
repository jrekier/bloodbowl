// The top layers of the computer coach, read before any move is chosen.
//
// Match-up: what each player on the pitch is worth and what he is for. Gold cost is the starting point (a player we'd
// rather not lose is one that cost more to buy; skills he has earned on top of his position's add to it), then his
// role: linemen are the ones sent to stand in the way, take the hit and tie up an opponent; ball handlers and runners
// are kept out of contact; hitters go where the damage is; big guys anchor. Value is relative to his team's average,
// so a Skaven Clanrat is cheap to risk for Skaven and a Dwarf Lineman less so for Dwarfs than his price suggests.
//
// Drive: how many turns it takes to get the ball in from here, against the turns left in the half. The same numbers
// read correctly in Sevens (6 turns a half, 7 a side) and Classic (8 and 11), because everything is measured from the
// format's own numbers rather than fixed turn numbers.
//
// Everything is in touchdowns: a touchdown is 1, so a pass, a run, a block or a foul can be weighed against each other
// by expected value (chance of each outcome × what it's worth).

import { has, injuryResult, rulesOf, type Coach, type MatchState, type Player } from '@bb/rules';
import { RACES } from '@bb/shared';

/** Each position's price, from the race list. */
const PRICE = new Map<string, { cost: number; skills: string[] }>();
/** The line positions: the ones a team fields in numbers (0–16, or named Lineman). */
const LINE = new Set<string>();
for (const r of Object.values(RACES)) for (const p of r.positions) {
    if (!PRICE.has(p.pos)) PRICE.set(p.pos, { cost: p.cost, skills: p.skills });
    if (p.limit >= 10 || /lineman/i.test(p.pos)) LINE.add(p.pos);
}

const STRONG = new Set(['Block', 'Dodge', 'Guard', 'Mighty Blow', 'Tackle', 'Sure Hands', 'Catch', 'Pass', 'Stand Firm', 'Claws', 'Juggernaut', 'Wrestle', 'Side Step', 'Leap', 'Strip Ball', 'Dirty Player']);
const WEAK = new Set(['Loner', 'Bone Head', 'Really Stupid', 'Animal Savagery', 'Wild Animal', 'Take Root', 'No Hands', 'Secret Weapon', 'Stunty', 'Titchy']);

/** A rough price from the stat line, for positions not in the race list. */
export function estimateCost(p: Player): number {
    let c = 50000 + (p.ma - 6) * 7000 + (p.st - 3) * 22000 + (3 - p.ag) * 12000 + (p.av - 9) * 5000 + (p.pa !== null && p.pa <= 3 ? 5000 : 0);
    for (const k of p.skills) c += STRONG.has(k) ? 10000 : WEAK.has(k) ? -8000 : 4000;
    return Math.min(200000, Math.max(30000, c));
}

/** What he cost: his position's price (or an estimate), plus 20k for each skill he earned on top of it. */
export function costOf(p: Player): number {
    const base = PRICE.get(p.position);
    if (!base) return estimateCost(p);
    const earned = p.skills.filter(k => !base.skills.includes(k)).length;
    return base.cost + earned * 20000;
}

export type Role = 'line' | 'handler' | 'runner' | 'hitter' | 'big';

/** What he's for. */
export function roleOf(p: Player): Role {
    if (p.st >= 5 || has(p, 'Loner') || has(p, 'Secret Weapon')) return 'big';
    if (LINE.has(p.position) || /lineman/i.test(p.position)) return 'line';
    if (has(p, 'Pass') || has(p, 'Catch') || has(p, 'Sure Hands')) return 'handler';
    if (p.ma >= 8 || (has(p, 'Dodge') && p.ma >= 7 && p.st <= 2)) return 'runner';
    if (has(p, 'Block') || has(p, 'Mighty Blow') || has(p, 'Tackle') || has(p, 'Juggernaut') || has(p, 'Frenzy') || has(p, 'Claws')) return 'hitter';
    return 'line';
}

/** How readily he's spent standing in the way, next to what his price says: linemen are, ball players aren't. */
const ROLE_WEIGHT: Record<Role, number> = { line: 0.75, hitter: 1, big: 1.1, runner: 1.15, handler: 1.2 };

export interface Worth {
    cost: number;
    role: Role;
    /** His worth relative to his team's average player (1 = average), role included. Scales what risking him costs. */
    rel: number;
    /** What losing him for the rest of the match is worth, in touchdowns. */
    td: number;
}

/** Each player's worth, for both teams (worked out once per match, from the whole rosters). */
export function worths(s: MatchState): Map<string, Worth> {
    const R = rulesOf(s);
    const out = new Map<string, Worth>();
    for (const team of ['home', 'away'] as Coach[]) {
        const ps = Object.values(s.players).filter(p => p.team === team);
        if (!ps.length) continue;
        const raw = ps.map(p => ({ p, cost: costOf(p), role: roleOf(p) }));
        const avg = raw.reduce((a, r) => a + r.cost * ROLE_WEIGHT[r.role], 0) / raw.length;
        for (const r of raw) {
            const rel = (r.cost * ROLE_WEIGHT[r.role]) / avg;
            // an average player out for a whole match: about a third of a touchdown in Sevens (one of seven), less in Classic
            const td = rel * 0.35 * (7 / R.onPitch);
            out.set(r.p.id, { cost: r.cost, role: r.role, rel, td });
        }
    }
    return out;
}

/** Chance two dice add up to at least n. */
export function twoD6AtLeast(n: number): number {
    let k = 0;
    for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) if (a + b >= n) k++;
    return k / 36;
}

/**
 * What knocking him down costs his side, in touchdowns, with `gameShare` of the match still to play: the armour roll
 * (Mighty Blow, Claws from the hitter; hurt, below), then out of the match (casualty) or out for a while (KO, back about half the
 * time at a kick-off), plus a turn or two on the ground.
 */
export function downCost(def: Player, w: Worth, gameShare: number, hitter?: Player): number {
    return w.td * (hurt(def, hitter).lost * gameShare + 0.08);
}

/** Off (BB_OFF=hurt) the armour and injury rolls are the plain ones, to measure without. */
export const injuries = { on: true };
const hurts = new Map<string, { ko: number; cas: number; lost: number }>();
/**
 * What the armour and injury rolls do to him when he goes down, by the engine's rules: Claws, Mighty Blow (on whichever roll
 * needs it), Iron Hard Skin; Stunty and Thick Skull on the injury; Regeneration after it. `lost`: how much of him is gone, a
 * knock-out counted for 0.6 of a casualty (he may come round for the next drive).
 */
export function hurt(def: Player, hitter?: Player): { ko: number; cas: number; lost: number } {
    const on = injuries.on, ihs = on && has(def, 'Iron Hard Skin'), claws = on && !!hitter && has(hitter, 'Claws') && !ihs, mb = hitter && has(hitter, 'Mighty Blow') ? 1 : 0;
    const stunty = on && has(def, 'Stunty'), thick = on && has(def, 'Thick Skull'), regen = on && has(def, 'Regeneration');
    const key = [def.av, ihs, claws, mb, stunty, thick, regen, on].map(Number).join();
    let out = hurts.get(key);
    if (out) return out;
    let ko = 0, cas = 0;
    for (let a = 2; a <= 12; a++) {
        const pa = (6 - Math.abs(a - 7)) / 36, helped = !ihs && mb > 0 && a < def.av && a + mb >= def.av;
        if (!(a >= def.av || helped || (claws && a >= 8))) continue;
        const left = helped || !on ? 0 : mb;                     // (the plain odds put it on the armour only)
        for (let i = 2; i <= 12; i++) {
            const p = pa * ((6 - Math.abs(i - 7)) / 36), res = injuryResult({ ...def, skills: [...(stunty ? ['Stunty'] : []), ...(thick ? ['Thick Skull'] : [])] }, i + left);
            if (res === 'cas') cas += p; else if (res === 'ko') ko += p;
        }
    }
    out = { ko, cas, lost: ko * 0.6 + cas * (regen ? 0.55 : 1) };
    hurts.set(key, out);
    return out;
}

/** Where the drive stands: turns left to get it in, and the turns that would take. */
export interface Drive {
    /** Our turns left in this half after this one. */
    turnsAfter: number;
    /** A touchdown now leaves them this many turns to answer (their kick-off drive). */
    replyTurns: number;
}

/**
 * The chance they score back from a kick-off with t turns: next to none with one turn, rising with time. Sevens drives
 * are short (a small pitch), so the same t means more there.
 */
export function replyChance(s: MatchState, t: number): number {
    if (t <= 0) return 0;
    const sevens = rulesOf(s).onPitch <= 7;
    const per = sevens ? 0.14 : 0.1;
    return Math.min(0.65, t === 1 ? 0.04 : 0.04 + per * (t - 1));
}

/**
 * What a touchdown is worth to the side that scores it, from the score and how much of the match has been played
 * (0 at kick-off, 1 at the end). Early on every touchdown counts about the same. Late on it counts most when it
 * decides the result (level, or one behind) and least when the game is already won (two up) or when one score alone
 * won't change it (two behind). Their touchdowns are weighed the same way from their side (lead negated).
 */
export function scoreWorth(lead: number, played: number): number {
    const decisive = lead >= 2 ? 0.4 : lead === 1 ? 0.7 : lead >= -1 ? 1.3 : 0.8;
    const late = Math.min(1, Math.max(0, played)) ** 2;
    return 1 - late + late * decisive;
}
