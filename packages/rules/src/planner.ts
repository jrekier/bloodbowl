// Read-only helpers for the UI: where can a player go, by which route, with
// which rolls and what chance; how many block dice and who picks. Nothing here
// rolls dice or changes state — the coach still sends one `step` at a time.

import { adjacent, assists, disturbance, has, isChomped, longLegs, tentacler, rulesOf, markers, maxRush, neighbours, playerAt, rushMod, sqEq, standCost, teamRerollReady, weatherMod } from './board.js';
import { blockOdds } from './odds.js';
import { other, type Coach, type MatchState, type Player, type Sq } from './types.js';

export interface PlannedRoll {
    at: Sq;
    /** `tentacles`: a marker's roll to hold him (`target` is what holds him; `p` the chance he gets away). */
    test: 'rush' | 'dodge' | 'pickup' | 'tentacles';
    target: number;
    mod: number;
    /** Chance of passing, including a skill reroll (Dodge, Sure Feet, Sure Hands) if one applies. */
    p: number;
}
export interface MoveOption {
    to: Sq;
    path: Sq[];             // squares entered, in order (excludes the start)
    rolls: PlannedRoll[];
    p: number;              // chance the whole route succeeds, no team reroll
    pReroll: number;        // … if the team reroll is spent on the first failure (equals p when none is available)
    rush: boolean;          // route needs at least one rush
    marked: boolean;        // destination is in an enemy tackle zone
}

/** Chance of a d6 test passing: 1 always fails, 6 always passes. */
export function rollChance(target: number, mod: number): number {
    let ok = 0;
    for (let d = 1; d <= 6; d++) if (d !== 1 && (d === 6 || d + mod >= target)) ok++;
    return ok / 6;
}

export const sqKey = (s: Sq) => `${s.x},${s.y}`;

interface Node { at: Sq; prob: number; path: Sq[]; rolls: PlannedRoll[]; skills: string[]; carrying: boolean; dir: number; turns: number; wander: number }

const EPS = 1e-12;
/**
 * Safer first. Among equally safe routes of the same length: the one that wanders least (counting each diagonal
 * step as two, so no needless diagonals and no step away from where it ends up), then the one with fewer turns.
 */
const better = (a: Node, b: Node | undefined) => {
    if (!b || a.prob > b.prob + EPS) return true;
    if (Math.abs(a.prob - b.prob) > EPS || a.path.length !== b.path.length) return false;
    return a.wander < b.wander || (a.wander === b.wander && a.turns < b.turns);
};

/**
 * Every square the player can reach this activation, each with its safest route.
 * Works for a player who has not been activated yet (a prone player pays 3 MA
 * to stand) as well as one already moving.
 */
export function moveOptions(state: MatchState, playerId: string, opts: { secure?: boolean } = {}): Record<string, MoveOption> {
    const p = state.players[playerId];
    if (!p || !p.at || (p.state !== 'standing' && p.state !== 'prone')) return {};
    if (p.rooted && p.state === 'standing') return {};            // Take Root: Rooted, he can't move
    if (isChomped(p) || has(p, 'Ball & Chain')) return {};        // Chomped, or he goes where the chain takes him
    // Secure the Ball (declared, or being planned): the pick-up is a flat 2+ with no Sure Hands, and he stops there
    const secure = opts.secure ?? state.stack.some(f => f.kind === 'activation' && f.playerId === playerId && f.as === 'secure');
    const enemy = other(p.team);
    const used = p.state === 'prone' ? standCost(p) : p.moveUsed;
    const allowance = p.ma + maxRush(p) - used;
    const teamReroll = teamRerollReady(state, p.team);
    const loose = state.ball.carrier === null ? state.ball.at : null;
    // Who stands where, and who marks each square, worked out once (the planner visits every square many times).
    const W = rulesOf(state).cols, H = rulesOf(state).rows;
    const occupant: (Player | undefined)[] = new Array(W * H);
    const marks: Player[][] = Array.from({ length: W * H }, () => []);
    for (const q of Object.values(state.players)) {
        if (!q.at) continue;
        occupant[q.at.y * W + q.at.x] = q;
        if (q.team === enemy && q.state === 'standing' && !q.distracted) for (const n of neighbours(state, q.at)) marks[n.y * W + n.x]!.push(q);
    }
    const markersAt = (q: Sq) => marks[q.y * W + q.x]!;

    let layer = new Map<string, Node>([[sqKey(p.at), {
        at: p.at, prob: 1, path: [], rolls: [], skills: [...p.usedThisTurn], carrying: state.ball.carrier === p.id, dir: -1, turns: 0, wander: 0,
    }]]);
    const best = new Map<string, Node>();

    for (let k = 1; k <= allowance; k++) {
        const next = new Map<string, Node>();
        for (const node of layer.values()) {
            if (secure && node.carrying) continue;                 // the ball secured: his activation is over
            const fromMarkers = markersAt(node.at);
            const tackled = fromMarkers.some(e => has(e, 'Tackle'));
            for (const to of neighbours(state, node.at)) {
                const occ = occupant[to.y * W + to.x];
                if (occ && occ.id !== p.id) continue;
                const rolls: PlannedRoll[] = [];
                const skills = [...node.skills];
                const add = (test: PlannedRoll['test'], target: number, mod: number, skill: string | null) => {
                    let chance = rollChance(target, mod);
                    if (skill && has(p, skill) && !skills.includes(skill)) {
                        chance = chance + (1 - chance) * chance;
                        skills.push(skill);
                    }
                    rolls.push({ at: to, test, target, mod, p: chance });
                };
                const grabs = fromMarkers.length ? tentacler(state, node.at, p) : null;
                if (grabs) {
                    const hold = Math.min(6, Math.max(2, 6 - grabs.st + p.st));
                    rolls.push({ at: to, test: 'tentacles', target: hold, mod: 0, p: 1 - (7 - hold) / 6 });
                }
                if (used + k - 1 >= p.ma) add('rush', 2, rushMod(state, p), 'Sure Feet');
                if (fromMarkers.length > 0) {
                    // −1 per marker where he lands (Stunty ignores those), −1 per Prehensile Tail on the square he leaves (as dodgeMod)
                    const mod = (has(p, 'Titchy') ? 1 : 0) - (has(p, 'Stunty') ? 0 : markersAt(to).filter(e => !has(e, 'Titchy')).length)
                        - fromMarkers.filter(e => has(e, 'Prehensile Tail')).length;
                    add('dodge', p.ag, mod, tackled ? null : 'Dodge');
                    // Break Tackle (once per turn): +1, or +2 at ST 5+.
                    if (has(p, 'Break Tackle') && !skills.includes('Break Tackle')) {
                        const r = rolls[rolls.length - 1]!;
                        const better = rollChance(p.ag, mod + (p.st >= 5 ? 2 : 1));
                        if (better > rollChance(p.ag, mod)) { r.p = Math.max(r.p, better); skills.push('Break Tackle'); }
                    }
                }
                let carrying = node.carrying;
                if (!carrying && loose && sqEq(loose, to) && !has(p, 'No Ball')) {
                    if (secure) add('pickup', 2, weatherMod(state, 'ball'), null);
                    else add('pickup', p.ag, weatherMod(state, 'ball') - markersAt(to).length, 'Sure Hands');
                    carrying = true;
                }
                const prob = rolls.reduce((acc, r) => acc * r.p, node.prob);
                const dir = (to.y - node.at.y + 1) * 3 + (to.x - node.at.x + 1);
                const turns = node.turns + (node.dir >= 0 && node.dir !== dir ? 1 : 0);
                // Keep the best route per square *and* heading, so a straight line can win the tie later on.
                const key = `${sqKey(to)}|${dir}`;
                const wander = node.wander + Math.abs(to.x - node.at.x) + Math.abs(to.y - node.at.y);
                const cand: Node = { at: to, prob, path: [...node.path, to], rolls: [...node.rolls, ...rolls], skills, carrying, dir, turns, wander };
                if (better(cand, next.get(key))) next.set(key, cand);
            }
        }
        for (const node of next.values()) {
            const key = sqKey(node.at);
            if (better(node, best.get(key))) best.set(key, node);
        }
        layer = next;
    }
    best.delete(sqKey(p.at));

    const out: Record<string, MoveOption> = {};
    for (const [key, n] of best) {
        const slip = n.rolls.reduce((a, r) => (r.test === 'tentacles' ? a * r.p : a), 1);        // no re-roll against Tentacles
        const ps = n.rolls.filter(r => r.test !== 'tentacles').map(r => r.p);
        const all = ps.reduce((a, b) => a * b, 1);
        let withReroll = all;
        if (teamReroll && ps.length) {
            withReroll = all + ps.reduce((acc, pi, i) =>
                acc + (1 - pi) * pi * ps.reduce((a, pj, j) => (j === i ? a : a * pj), 1), 0);
        }
        out[key] = {
            to: n.at, path: n.path, rolls: n.rolls, p: all * slip, pReroll: withReroll * slip,
            rush: n.rolls.some(r => r.test === 'rush'),
            marked: markersAt(n.at).length > 0,
        };
    }
    return out;
}

/**
 * The best square to come at a target from, for a blitz, a foul or a hand-off: among the squares next to him the
 * player can reach this activation, the one that scores best on
 *  - the chance of getting there (and, on a blitz, of the rush the block itself may need),
 *  - on a blitz, the block's real odds from that square (defensive assists depend on where the blitzer stands),
 *  - how exposed it leaves him: every other enemy marking that square,
 * then the shorter route. `opts` defaults to moveOptions for the player; `used` is the movement already spent.
 */
export function bestApproach(state: MatchState, playerId: string, targetId: string, kind: 'blitz' | 'foul' | 'handoff',
    opts: Record<string, MoveOption> = moveOptions(state, playerId), used?: number): { option: MoveOption; dice?: { n: 1 | 2 | 3; chooser: Coach }; score: number } | null {
    const p = state.players[playerId], t = state.players[targetId];
    if (!p?.at || !t?.at) return null;
    const spent = used ?? (p.state === 'prone' ? standCost(p) : p.moveUsed);
    const enemy = other(p.team);
    let best: { option: MoveOption; dice?: { n: 1 | 2 | 3; chooser: Coach }; score: number } | null = null;
    for (const o of Object.values(opts)) {
        if (!adjacent(o.to, t.at)) continue;
        const exposed = markers(state, o.to, enemy).filter(e => e.id !== targetId).length;
        let score: number, dice: { n: 1 | 2 | 3; chooser: Coach } | undefined;
        if (kind === 'blitz') {
            const steps = spent + o.path.length;
            if (steps >= p.ma + maxRush(p)) continue;                          // no movement left for the block
            const pRush = steps + 1 > p.ma ? (1 - (1 - rollChance(2, rushMod(state, p))) ** (has(p, 'Sure Feet') ? 2 : 1)) : 1;
            const moved: MatchState = { ...state, players: { ...state.players, [p.id]: { ...p, at: o.to } } };
            dice = blockDice(moved, p.id, t.id, has(p, 'Horns') ? p.st + 1 : undefined);
            const odds = blockOdds(moved.players[p.id]!, t, dice.n, dice.chooser, state.ball.carrier);
            const pGet = o.p * pRush;
            score = pGet * ((1 - odds.pAttDown) + odds.pDefDown) - (1 - pGet) * 0.5 - exposed * 0.06;
        } else {
            score = o.p - exposed * (kind === 'handoff' ? 0.12 : 0.08);
        }
        score -= o.path.length * 0.001;
        if (!best || score > best.score + 1e-9) best = { option: o, dice, score };
    }
    return best;
}

/** Number of block dice and who chooses, with assists (and Cheering Fans), for att blocking def from where they stand. */
export function blockDice(state: MatchState, attId: string, defId: string, attSt?: number): { n: 1 | 2 | 3; chooser: Coach } {
    const att = state.players[attId] as Player, def = state.players[defId] as Player;
    if (att.team === def.team) {          // a Ball & Chain player running into a team-mate: no assists, his own coach picks
        const a = attSt ?? att.st, d = def.st;
        return { n: a === d ? 1 : a > 2 * d || d > 2 * a ? 3 : 2, chooser: att.team };
    }
    const fans = (t: Coach) => (state.fansBonus === t || state.fansBonus === 'both' ? 1 : 0);
    const sa = (attSt ?? att.st) + assists(state, att.team, def, att, def) + fans(att.team);
    const sd = def.st + assists(state, def.team, att, att, def);
    const n = sa === sd ? 1 : sa > sd ? (sa > 2 * sd ? 3 : 2) : (sd > 2 * sa ? 3 : 2);
    return { n, chooser: sd > sa ? def.team : att.team };
}

// ── Passing geometry and previews ─────────────────────────────────────────

export type PassRange = 'Quick' | 'Short' | 'Long' | 'Long Bomb';
export const MAX_PASS = 13;
export const MAX_TTM = 6;

/** v1 range: whole-square Euclidean distance; ≤3 Quick, ≤6 Short, ≤9 Long, else Long Bomb. */
export function passDistance(a: Sq, b: Sq): number {
    return Math.floor(Math.hypot(a.x - b.x, a.y - b.y));
}
export function passRange(dist: number): { label: PassRange; mod: number } {
    return dist <= 3 ? { label: 'Quick', mod: 0 } : dist <= 6 ? { label: 'Short', mod: 1 }
         : dist <= 9 ? { label: 'Long', mod: 2 } : { label: 'Long Bomb', mod: 3 };
}

function ptSegDist(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
    const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
    if (len < 1e-10) return Math.hypot(px - ax, py - ay);
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len));
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Standing opponents whose square touches the 2-square-wide corridor from thrower to landing (v1 geometry). */
export function interceptors(state: MatchState, passerId: string, to: Sq): string[] {
    const p = state.players[passerId];
    if (!p?.at) return [];
    const ax = p.at.x + 0.5, ay = p.at.y + 0.5, bx = to.x + 0.5, by = to.y + 0.5;
    const dx = bx - ax, dy = by - ay;
    // Cloud Burster (a pass, not a bomb): no one may try, but those with Very Long Legs
    const burst = has(p, 'Cloud Burster') && (state.rules ?? 1) >= 4 && !isBombThrow(state, p);
    return Object.values(state.players).filter(e => {
        if (burst && !longLegs(state, e)) return false;
        if (has(e, 'No Ball') && (state.rules ?? 1) >= 4) return false;
        if (e.team === p.team || e.state !== 'standing' || !e.at) return false;
        if (e.distracted && (state.rules ?? 1) >= 4) return false;          // no Tackle Zone, no interception
        if (sqEq(e.at, p.at) || sqEq(e.at, to)) return false;
        const cx = e.at.x + 0.5, cy = e.at.y + 0.5;
        const proj = (cx - ax) * dx + (cy - ay) * dy;
        if (proj <= 0 || proj >= dx * dx + dy * dy) return false;
        const pts: [number, number][] = [[e.at.x, e.at.y], [e.at.x + 1, e.at.y], [e.at.x, e.at.y + 1], [e.at.x + 1, e.at.y + 1], [cx, cy]];
        return pts.some(([px, py]) => ptSegDist(px, py, ax, ay, bx, by) < 1.0);
    }).map(e => e.id);
}

/** Target number for a pass (natural 6 always accurate, natural 1 always a fumble). */
export function passTarget(state: MatchState, passerId: string, to: Sq, hail = false) {
    const p = state.players[passerId] as Player;
    const dist = passDistance(p.at!, to);
    const range = passRange(hail ? MAX_PASS : dist);      // a Hail Mary Pass is always rolled as a Long Bomb
    // Nerves of Steel: no modifier for being marked (passes; a bomb is a Throw Bomb, not a pass)
    const tz = has(p, 'Nerves of Steel') && !isBombThrow(state, p) ? 0 : markers(state, p.at!, other(p.team)).length;
    // Cannoneer: +1 on a Long Pass or a Long Bomb
    const cannon = has(p, 'Cannoneer') && (range.label === 'Long' || range.label === 'Long Bomb') ? 1 : 0;
    const dp = disturbance(state, p);
    const mods = range.mod + tz + dp - cannon - weatherMod(state, 'pass');
    return { dist, range: range.label, target: Math.max(2, Math.min((p.pa ?? 6) + mods, 6)), tz, mods };
}

export interface PassPreview {
    dist: number; range: PassRange; target: number;
    pAccurate: number; pFumble: number; pInaccurate: number;
    /** With the Pass skill reroll (if he has it) or a team reroll, used on a fumble or inaccurate throw. */
    pAccurateReroll: number;
    interceptors: string[];
    receiver: string | null;
    /** Chance the receiver then catches an accurate pass, including Catch. */
    pCatch: number | null;
}

/**
 * Is this pass roll a Fumbled Pass? A natural 1 (unless Safe Pass keeps it, and never on a bomb), and since the Nov 2026
 * errata (match rules 3) any roll that ends up below 1 after the modifiers.
 */
export function passFumbles(state: MatchState, p: Player, d: number, mods: number, bomb = false): boolean {
    if (d === 1) return bomb || !has(p, 'Safe Pass');
    return (state.rules ?? 1) >= 3 && d - mods < 1;
}

export function passPreview(state: MatchState, passerId: string, to: Sq, hail = false): PassPreview {
    const p = state.players[passerId] as Player;
    const { dist, range, target, mods } = passTarget(state, passerId, to, hail);
    let acc = 0, fum = 0;
    for (let d = 1; d <= 6; d++) {
        if (passFumbles(state, p, d, mods)) fum += 1 / 6;
        else if (!hail && d !== 1 && (d === 6 || d >= target)) acc += 1 / 6;
    }
    const canReroll = has(p, 'Pass') || teamRerollReady(state, p.team);
    const recv = playerAt(state, to);
    const receiver = recv && recv.state === 'standing' ? recv.id : null;
    let pCatch: number | null = null;
    if (recv && receiver) {
        const c = rollChance(recv.ag, weatherMod(state, 'ball') - markedMod(state, recv, to) - disturbance(state, recv));
        pCatch = has(recv, 'Catch') ? c + (1 - c) * c : c;
    }
    return {
        dist, range, target, pAccurate: acc, pFumble: fum, pInaccurate: 1 - acc - fum,
        pAccurateReroll: canReroll ? acc + (1 - acc) * acc : acc,
        interceptors: hail ? [] : interceptors(state, passerId, to), receiver, pCatch,
    };
}

export interface TtmPreview { dist: number; range: 'Quick' | 'Short'; target: number; pSuperb: number; pFumble: number }

export function ttmPreview(state: MatchState, throwerId: string, to: Sq): TtmPreview {
    const p = state.players[throwerId] as Player;
    const dist = passDistance(p.at!, to);
    const mods = (dist <= 3 ? 0 : 1) + markers(state, p.at!, other(p.team)).length + disturbance(state, p) - weatherMod(state, 'pass')
        - (has(p, 'Strong Arm') ? 1 : 0);
    let sup = 0, fum = 0;
    for (let d = 1; d <= 6; d++) {
        const fumble = d === 1 || d - mods <= 1;
        if (fumble) fum += 1 / 6;
        else if (d === 6 || d >= (p.pa ?? 6) + mods) sup += 1 / 6;
    }
    return { dist, range: dist <= 3 ? 'Quick' : 'Short', target: (p.pa ?? 6) + mods, pSuperb: sup, pFumble: fum };
}

/** Chance an opponent intercepts: AG + 3 (accurate) or + 2 (inaccurate), +1 per marker, +1 Stunty, −2 Very Long Legs, natural 6 always. */
export function interceptChance(state: MatchState, playerId: string, accurate: boolean): { target: number; p: number } {
    const i = state.players[playerId] as Player;
    const mods = (accurate ? 3 : 2) + markers(state, i.at!, other(i.team)).length + disturbance(state, i) + (has(i, 'Stunty') ? 1 : 0)
        - weatherMod(state, 'ball') - (longLegs(state, i) ? 2 : 0);
    const target = Math.max(2, Math.min(i.ag + mods, 6));
    return { target, p: (7 - target) / 6 };
}

/** Catching the ball: −1 per player marking him, unless he has Nerves of Steel. */
export function markedMod(state: MatchState, p: Player, at: Sq): number {
    return has(p, 'Nerves of Steel') ? 0 : markers(state, at, other(p.team)).length;
}
/** Is this player throwing a bomb right now (declared Throw Bomb, or throwing one on)? */
function isBombThrow(state: MatchState, p: Player): boolean {
    return state.stack.some(f => (f.kind === 'activation' && f.playerId === p.id && f.as === 'bomb') || (f.kind === 'pass' && f.passerId === p.id && !!f.bomb));
}
