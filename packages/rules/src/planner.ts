// Read-only helpers for the UI: where can a player go, by which route, with
// which rolls and what chance; how many block dice and who picks. Nothing here
// rolls dice or changes state — the coach still sends one `step` at a time.

import { adjacent, armsMod, assists, DIRS, handMod, learnt, disturbance, has, isChomped, longLegs, rulesOf, markers, maxRush, playerAt, rushMod, sqEq, standCost, teamRerollReady, weatherMod } from './board.js';
import { blockOdds } from './odds.js';
import { other, type Coach, type MatchState, type Player, type Sq } from './types.js';

export interface PlannedRoll {
    at: Sq;
    /** `tentacles`: a marker's roll to hold him (`target` is what holds him; `p` the chance he gets away). */
    test: 'rush' | 'dodge' | 'pickup' | 'tentacles' | 'jump';
    target: number;
    mod: number;
    /** Chance of passing, including a skill reroll (Dodge, Sure Feet, Sure Hands) if one applies. */
    p: number;
}
export interface MoveOption {
    to: Sq;
    path: Sq[];             // squares entered, in order (excludes the start); a hop's landing square twice, one for each square of movement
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

/**
 * A step of a route being worked out. Routes share their earlier steps (`from`), and a step holds only what comparing
 * routes needs; the squares and rolls of a route are written out at the end, for the routes that are kept.
 */
interface Node { x: number; y: number; cell: number; prob: number; from: Node | null; rolls: PlannedRoll[] | null; skills: number; carrying: boolean; dir: number; turns: number; wander: number; len: number; hop?: boolean }

const EPS = 1e-12;
/**
 * Safer first. Among equally safe routes of the same length: the one that wanders least (counting each diagonal
 * step as two, so no needless diagonals and no step away from where it ends up), then the one with fewer turns.
 */
const better = (prob: number, len: number, wander: number, turns: number, b: Node | undefined) => {
    if (!b || prob > b.prob + EPS) return true;
    if (Math.abs(prob - b.prob) > EPS || len !== b.len) return false;
    return wander < b.wander || (wander === b.wander && turns < b.turns);
};

/** Skills a route can use once (bits of Node.skills). */
const DODGE = 1, SURE_FEET = 2, SURE_HANDS = 4, BREAK_TACKLE = 8;
/** `chance` with one more go at it. */
const again = (chance: number) => chance + (1 - chance) * chance;

/**
 * Every square the player can reach this activation, each with its safest route.
 * Works for a player who has not been activated yet (a prone player pays 3 MA
 * to stand) as well as one already moving.
 *
 * `hops`: Pogo and Leap count as well (the computer coach's routes; the app offers those moves on their own).
 *
 * The computer coach asks for this hundreds of times a turn, so nothing is allocated for a step until it is known to be
 * the best way there so far. `test/planner-speed.test.ts` holds it to the plain version's answers.
 */
export function moveOptions(state: MatchState, playerId: string, opts: { secure?: boolean; hops?: boolean } = {}): Record<string, MoveOption> {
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
    const W = rulesOf(state).cols, H = rulesOf(state).rows;

    // Who stands where, and what marks each square, worked out once (every square is visited many times).
    const blocked = new Uint8Array(W * H);
    const marks = new Uint8Array(W * H), crowding = new Uint8Array(W * H), tackle = new Uint8Array(W * H), tails = new Uint8Array(W * H);
    const grip = new Uint8Array(W * H);                            // the strongest Tentacles on the square (0: none)
    const tentacles = (state.rules ?? 1) >= 4;
    for (const id in state.players) {
        const q = state.players[id]!;
        if (!q.at) continue;
        if (q.id !== p.id) blocked[q.at.y * W + q.at.x] = 1;
        if (q.team !== enemy || q.state !== 'standing' || q.distracted) continue;
        const big = !has(q, 'Titchy'), tk = has(q, 'Tackle'), tail = has(q, 'Prehensile Tail'), tent = tentacles && has(q, 'Tentacles');
        for (const d of DIRS) {
            const x: number = q.at.x + d.x, y: number = q.at.y + d.y;
            if (x < 0 || y < 0 || x >= W || y >= H) continue;
            const c = y * W + x;
            marks[c]!++;
            if (big) crowding[c]!++;
            if (tk) tackle[c] = 1;
            if (tail) tails[c]!++;
            if (tent) grip[c] = Math.max(grip[c]!, q.st);
        }
    }

    const hasDodge = has(p, 'Dodge'), hasBreak = has(p, 'Break Tackle'), sureFeet = has(p, 'Sure Feet'), sureHands = has(p, 'Sure Hands');
    const stunty = has(p, 'Stunty'), titchy = (has(p, 'Titchy') ? 1 : 0) + (learnt(state, p, 'Two Heads') ? 1 : 0), breakBy = p.st >= 5 ? 2 : 1;
    const ballCell = loose && !has(p, 'No Ball') ? loose.y * W + loose.x : -1;
    const rushBy = rushMod(state, p), pRush = rollChance(2, rushBy);
    const handBy = ballCell < 0 ? 0 : handMod(state, p, weatherMod(state, 'ball') - (secure ? 0 : marks[ballCell]!)), handOn = secure ? 2 : p.ag;
    const pHands = rollChance(handOn, handBy);
    // the dodge's chance by modifier, filled in as they come up (−16 … +3)
    const dodgeP: number[] = [];
    const dodge = (mod: number) => (dodgeP[mod + 16] ??= rollChance(p.ag, mod));

    const hop = opts.hops ? hopper(state, p, marks) : null, landing: Node[][] = [];     // (hops land a layer later)
    const start = p.at.y * W + p.at.x;
    const usedSkill = (k: string, bit: number) => (p.usedThisTurn.includes(k) ? bit : 0);
    let layer: Node[] = [{
        x: p.at.x, y: p.at.y, cell: start, prob: 1, from: null, rolls: null, carrying: state.ball.carrier === p.id, dir: -1, turns: 0, wander: 0, len: 0,
        skills: usedSkill('Dodge', DODGE) | usedSkill('Sure Feet', SURE_FEET) | usedSkill('Sure Hands', SURE_HANDS) | usedSkill('Break Tackle', BREAK_TACKLE),
    }];
    const best: (Node | undefined)[] = new Array(W * H);
    const reached: number[] = [];                                  // squares in the order they were first reached

    for (let k = 1; k <= allowance; k++) {
        // Keep the best route per square *and* heading, so a straight line can win the tie later on.
        const next: Node[] = [], slot = new Int32Array(W * H * 9);
        const rush = used + k - 1 >= p.ma;
        for (const cand of landing[k] ?? []) {
            const at = slot[cand.cell * 9 + cand.dir]!;
            if (!better(cand.prob, cand.len, cand.wander, cand.turns, at ? next[at - 1] : undefined)) continue;
            if (at) next[at - 1] = cand; else { next.push(cand); slot[cand.cell * 9 + cand.dir] = next.length; }
        }
        for (const node of layer) {
            if (secure && node.carrying) continue;                 // the ball secured: his activation is over
            const marked = marks[node.cell]! > 0, held = grip[node.cell]!;
            const hold = held ? Math.min(6, Math.max(2, 6 - held + p.st)) : 0;
            const pGrip = held ? 1 - (7 - hold) / 6 : 1;
            // over the square between, to one two away: two squares of movement, an Agility test, no dodge
            if (hop && k + 1 <= allowance) for (const cell of ring(W, H)[node.cell]!) {
                if (blocked[cell]) continue;
                const x = cell % W, y = (cell - x) / W, to = { x, y }, rolls: PlannedRoll[] = [], pj = hop.p(node.cell, cell);
                let prob = node.prob * pj, skills = node.skills;
                if (held && !hop.pogo) { prob *= pGrip; rolls.push({ at: to, test: 'tentacles', target: hold, mod: 0, p: pGrip }); }
                for (const late of [used + k - 1 >= p.ma, used + k >= p.ma]) if (late) {
                    let rp = pRush;
                    if (sureFeet && !(skills & SURE_FEET)) { rp = again(rp); skills |= SURE_FEET; }
                    prob *= rp; rolls.push({ at: to, test: 'rush', target: 2, mod: rushBy, p: rp });
                }
                rolls.push({ at: to, test: 'jump', target: p.ag, mod: 0, p: pj });
                const picks = cell === ballCell && !node.carrying;
                if (picks) {
                    let hp = pHands;
                    if (!secure && sureHands && !(skills & SURE_HANDS)) { hp = again(hp); skills |= SURE_HANDS; }
                    prob *= hp; rolls.push({ at: to, test: 'pickup', target: handOn, mod: handBy, p: hp });
                }
                const dir = (Math.sign(y - node.y) + 1) * 3 + Math.sign(x - node.x) + 1;
                (landing[k + 1] ??= []).push({ x, y, cell, prob, from: node, rolls, skills, carrying: node.carrying || picks, dir, turns: node.turns + (node.dir >= 0 && node.dir !== dir ? 1 : 0), wander: node.wander + 3, len: k + 1, hop: true });
            }
            for (const d of DIRS) {
                const x = node.x + d.x, y = node.y + d.y;
                if (x < 0 || y < 0 || x >= W || y >= H) continue;
                const cell = y * W + x;
                if (blocked[cell]) continue;
                let prob = node.prob, skills = node.skills, rp = 0, dp = 0, hp = 0, mod = 0;
                if (held) prob *= pGrip;
                if (rush) {
                    rp = pRush;
                    if (sureFeet && !(skills & SURE_FEET)) { rp = again(rp); skills |= SURE_FEET; }
                    prob *= rp;
                }
                if (marked) {
                    // −1 per marker where he lands (Stunty ignores those), −1 per Prehensile Tail on the square he leaves (as dodgeMod)
                    mod = titchy - (stunty ? 0 : crowding[cell]!) - tails[node.cell]!;
                    dp = dodge(mod);
                    if (hasDodge && !tackle[node.cell] && !(skills & DODGE)) { dp = again(dp); skills |= DODGE; }
                    // Break Tackle (once per turn): +1, or +2 at ST 5+.
                    if (hasBreak && !(skills & BREAK_TACKLE)) {
                        const strong = dodge(mod + breakBy);
                        if (strong > dodge(mod)) { dp = Math.max(dp, strong); skills |= BREAK_TACKLE; }
                    }
                    prob *= dp;
                }
                const picks = cell === ballCell && !node.carrying;
                if (picks) {
                    hp = pHands;
                    if (!secure && sureHands && !(skills & SURE_HANDS)) { hp = again(hp); skills |= SURE_HANDS; }
                    prob *= hp;
                }
                const dir = (d.y + 1) * 3 + d.x + 1;
                const turns = node.turns + (node.dir >= 0 && node.dir !== dir ? 1 : 0);
                const wander = node.wander + (d.x && d.y ? 2 : 1);
                const at = slot[cell * 9 + dir]!;                  // 1 + its place in `next`, 0 = nobody yet
                if (!better(prob, k, wander, turns, at ? next[at - 1] : undefined)) continue;
                let rolls: PlannedRoll[] | null = null;
                if (held || rush || marked || picks) {
                    rolls = [];
                    const to = { x, y };
                    if (held) rolls.push({ at: to, test: 'tentacles', target: hold, mod: 0, p: pGrip });
                    if (rush) rolls.push({ at: to, test: 'rush', target: 2, mod: rushBy, p: rp });
                    if (marked) rolls.push({ at: to, test: 'dodge', target: p.ag, mod, p: dp });
                    if (picks) rolls.push({ at: to, test: 'pickup', target: handOn, mod: handBy, p: hp });
                }
                const cand: Node = { x, y, cell, prob, from: node, rolls, skills, carrying: node.carrying || picks, dir, turns, wander, len: k };
                if (at) next[at - 1] = cand;
                else { next.push(cand); slot[cell * 9 + dir] = next.length; }
            }
        }
        for (const node of next) {
            const b = best[node.cell];
            if (!better(node.prob, node.len, node.wander, node.turns, b)) continue;
            if (!b) reached.push(node.cell);
            best[node.cell] = node;
        }
        layer = next;
    }

    const out: Record<string, MoveOption> = {};
    for (const cell of reached) {
        if (cell === start) continue;
        const n = best[cell]!;
        const path: Sq[] = new Array(n.len), steps: PlannedRoll[][] = [];
        for (let s: Node = n; s.from; s = s.from) {
            path[s.len - 1] = { x: s.x, y: s.y };
            if (s.hop) path[s.len - 2] = { x: s.x, y: s.y };
            if (s.rolls) steps.push(s.rolls);
        }
        const rolls = steps.reverse().flat();
        let slip = 1, all = 1;                                     // slip: no re-roll against Tentacles
        const ps: number[] = [];
        for (const r of rolls) if (r.test === 'tentacles') slip *= r.p; else { ps.push(r.p); all *= r.p; }
        let withReroll = all;
        if (teamReroll && ps.length) {
            withReroll = all + ps.reduce((acc, pi, i) =>
                acc + (1 - pi) * pi * ps.reduce((a, pj, j) => (j === i ? a : a * pj), 1), 0);
        }
        out[`${n.x},${n.y}`] = {
            to: { x: n.x, y: n.y }, path, rolls, p: all * slip, pReroll: withReroll * slip,
            rush: rolls.some(r => r.test === 'rush'),
            marked: marks[cell]! > 0,
        };
    }
    return out;
}

/** What stands on and marks each square for one side's moves (by cell, y × columns + x), worked out once per board. */
export interface Zones { W: number; H: number; taken: Uint8Array; marks: Uint8Array; crowding: Uint8Array; tackle: Uint8Array; tails: Uint8Array; grip: Uint8Array }

export function zonesFor(state: MatchState, team: Coach): Zones {
    const W = rulesOf(state).cols, H = rulesOf(state).rows, n = W * H, enemy = other(team);
    const z: Zones = { W, H, taken: new Uint8Array(n), marks: new Uint8Array(n), crowding: new Uint8Array(n), tackle: new Uint8Array(n), tails: new Uint8Array(n), grip: new Uint8Array(n) };
    const tentacles = (state.rules ?? 1) >= 4;
    for (const id in state.players) {
        const q = state.players[id]!;
        if (!q.at) continue;
        z.taken[q.at.y * W + q.at.x] = 1;
        if (q.team !== enemy || q.state !== 'standing' || q.distracted) continue;
        const big = !has(q, 'Titchy'), tk = has(q, 'Tackle'), tail = has(q, 'Prehensile Tail'), tent = tentacles && has(q, 'Tentacles');
        for (const d of DIRS) {
            const x: number = q.at.x + d.x, y: number = q.at.y + d.y;
            if (x < 0 || y < 0 || x >= W || y >= H) continue;
            const c = y * W + x;
            z.marks[c]!++;
            if (big) z.crowding[c]!++;
            if (tk) z.tackle[c] = 1;
            if (tail) z.tails[c]!++;
            if (tent) z.grip[c] = Math.max(z.grip[c]!, q.st);
        }
    }
    return z;
}

/** How likely a player is to get to each square, by cell (y × W + x): `p` as MoveOption.p (0: out of reach), `pReroll`, steps and rushes. */
export interface Reach { W: number; H: number; p: Float64Array; pReroll: Float64Array; len: Uint8Array; rush: Uint8Array }

/**
 * moveOptions without the routes: only how likely he gets to each square, for looking at many boards quickly. It keeps the
 * safest way to each square after each number of steps, whatever the heading, so where a once-a-turn skill could be spent
 * in two places it can come out a shade under moveOptions, never over (`test/planner-speed.test.ts`).
 */
export function reachOf(state: MatchState, playerId: string, zones?: Zones): Reach {
    const p = state.players[playerId]!;
    const z = zones ?? zonesFor(state, p.team), { W, H } = z, n = W * H;
    const out: Reach = { W, H, p: new Float64Array(n), pReroll: new Float64Array(n), len: new Uint8Array(n), rush: new Uint8Array(n) };
    if (!p.at || (p.state !== 'standing' && p.state !== 'prone') || (p.rooted && p.state === 'standing') || isChomped(p) || has(p, 'Ball & Chain')) return out;
    const used = p.state === 'prone' ? standCost(p) : p.moveUsed, allowance = p.ma + maxRush(p) - used;
    const teamReroll = teamRerollReady(state, p.team), loose = state.ball.carrier === null ? state.ball.at : null;
    const hasDodge = has(p, 'Dodge'), hasBreak = has(p, 'Break Tackle'), sureFeet = has(p, 'Sure Feet'), sureHands = has(p, 'Sure Hands');
    const stunty = has(p, 'Stunty'), titchy = (has(p, 'Titchy') ? 1 : 0) + (learnt(state, p, 'Two Heads') ? 1 : 0), breakBy = p.st >= 5 ? 2 : 1;
    const ballCell = loose && !has(p, 'No Ball') ? loose.y * W + loose.x : -1;
    const pRush = rollChance(2, rushMod(state, p));
    const pHands = ballCell < 0 ? 0 : rollChance(p.ag, handMod(state, p, weatherMod(state, 'ball') - z.marks[ballCell]!));
    const dodgeP: number[] = [];
    const dodge = (mod: number) => (dodgeP[mod + 16] ??= rollChance(p.ag, mod));
    const usedSkill = (k: string, bit: number) => (p.usedThisTurn.includes(k) ? bit : 0);
    const start = p.at.y * W + p.at.x;
    // the layer being left and the one being entered: chance, sum of the chances to fail (for the re-roll), skills spent (16: has the ball)
    const hop = HOPS.on ? hopper(state, p, z.marks) : null, far = hop && ring(W, H);
    let landed: { c: number; pr: number; m: number; sk: number; rush: number }[] = [];
    let { prob, miss, spent, rushed, prob2, miss2, spent2, rushed2 } = scratch(n);
    const near = nearby(W, H);
    let cells = [start];
    const sure = new Float64Array(n);            // the best chance of being there in fewer steps
    const spentBy = new Uint8Array(n);
    sure[start] = prob[start] = 1;
    miss[start] = rushed[start] = 0;
    spentBy[start] = spent[start] = usedSkill('Dodge', DODGE) | usedSkill('Sure Feet', SURE_FEET) | usedSkill('Sure Hands', SURE_HANDS) | usedSkill('Break Tackle', BREAK_TACKLE) | (state.ball.carrier === p.id ? 16 : 0);
    for (let k = 1; k <= allowance; k++) {
        const next: number[] = [], rush = used + k - 1 >= p.ma;
        // (hops begun a step earlier come down now)
        const down = landed; landed = [];
        for (const { c, pr, m, sk, rush: r } of down) {
            if (pr <= prob2[c]! + EPS || (pr <= sure[c]! + EPS && !(spentBy[c]! & ~sk))) continue;
            if (!prob2[c]) next.push(c);
            prob2[c] = pr; miss2[c] = m; spent2[c] = sk; rushed2[c] = r;
        }
        for (const from of cells) {
            const marked = z.marks[from]! > 0, held = z.grip[from]!;
            const base = prob[from]! * (held ? 1 - (7 - Math.min(6, Math.max(2, 6 - held + p.st))) / 6 : 1);
            if (hop && k + 1 <= allowance) for (const c of far![from]!) {
                if (z.taken[c] && c !== start) continue;
                const pj = hop.p(from, c), late = rush ? 2 : used + k >= p.ma ? 1 : 0;
                let pr = (hop.pogo ? prob[from]! : base) * pj, m = miss[from]! + 1 - pj, sk = spent[from]!;
                for (let i = 0; i < late; i++) {
                    let r = pRush;
                    if (sureFeet && !(sk & SURE_FEET)) { r = again(r); sk |= SURE_FEET; }
                    pr *= r; m += 1 - r;
                }
                if (c === ballCell && !(sk & 16)) {
                    let r = pHands;
                    if (sureHands && !(sk & SURE_HANDS)) { r = again(r); sk |= SURE_HANDS; }
                    pr *= r; m += 1 - r; sk |= 16;
                }
                if (pr > sure[c]! + EPS) landed.push({ c, pr, m, sk, rush: rushed[from]! || late ? 1 : 0 });
            }
            const round = near[from]!, free = base >= 1;      // (nothing beats a square already certain)
            for (let i = 0; i < round.length; i++) {
                const c = round[i]!;
                if (z.taken[c] && c !== start) continue;
                if (free && sure[c]! >= base) continue;
                let pr = base, m = miss[from]!, sk = spent[from]!;
                if (rush) {
                    let r = pRush;
                    if (sureFeet && !(sk & SURE_FEET)) { r = again(r); sk |= SURE_FEET; }
                    pr *= r; m += 1 - r;
                }
                if (marked) {
                    const mod = titchy - (stunty ? 0 : z.crowding[c]!) - z.tails[from]!;
                    let r = dodge(mod);
                    if (hasDodge && !z.tackle[from] && !(sk & DODGE)) { r = again(r); sk |= DODGE; }
                    if (hasBreak && !(sk & BREAK_TACKLE)) {
                        const strong = dodge(mod + breakBy);
                        if (strong > dodge(mod)) { r = Math.max(r, strong); sk |= BREAK_TACKLE; }
                    }
                    pr *= r; m += 1 - r;
                }
                if (c === ballCell && !(sk & 16)) {
                    let r = pHands;
                    if (sureHands && !(sk & SURE_HANDS)) { r = again(r); sk |= SURE_HANDS; }
                    pr *= r; m += 1 - r; sk |= 16;
                }
                // (as likely in fewer steps before, with no more skills spent: coming here later adds nothing)
                if (pr <= prob2[c]! + EPS || (pr <= sure[c]! + EPS && !(spentBy[c]! & ~sk))) continue;
                if (!prob2[c]) next.push(c);
                prob2[c] = pr; miss2[c] = m; spent2[c] = sk; rushed2[c] = rushed[from]! || rush ? 1 : 0;
            }
        }
        for (const c of next) if (c !== start && prob2[c]! > out.p[c]! + EPS) {
            out.p[c] = prob2[c]!; out.pReroll[c] = teamReroll ? prob2[c]! * (1 + miss2[c]!) : prob2[c]!; out.len[c] = k; out.rush[c] = rushed2[c]!;
        }
        for (const c of next) if (prob2[c]! > sure[c]!) { sure[c] = prob2[c]!; spentBy[c] = spent2[c]!; }
        for (const c of cells) prob[c] = 0;
        [prob, prob2] = [prob2, prob]; [miss, miss2] = [miss2, miss]; [spent, spent2] = [spent2, spent]; [rushed, rushed2] = [rushed2, rushed];
        cells = next;
    }
    for (const c of cells) prob[c] = 0;           // left clean for the next call
    return out;
}

/** Whether Pogo and Leap count in how far a player gets (reachOf). */
export const HOPS = { on: true };
/** How well he hops from one square to another two away: Pogo whatever marks him; Leap by the markers (board.ts, jumpMod). Null: he can't. */
function hopper(state: MatchState, p: Player, marks: Uint8Array): { pogo: boolean; p: (from: number, to: number) => number } | null {
    if (has(p, 'Pogo')) { const pj = rollChance(p.ag, 0); return { pogo: true, p: () => pj }; }
    if (!has(p, 'Leap')) return null;
    const legs = longLegs(state, p) ? 1 : 0;
    return { pogo: false, p: (from, to) => { const m = -Math.max(marks[from]!, marks[to]!); return rollChance(p.ag, (m < -1 ? m + 1 : m) + legs); } };
}
/** The squares two away from each square, by cell. */
const rings = new Map<number, number[][]>();
function ring(W: number, H: number): number[][] {
    let l = rings.get(W * 1000 + H);
    if (!l) rings.set(W * 1000 + H, l = Array.from({ length: W * H }, (_, c) => {
        const x0 = c % W, y0 = Math.floor(c / W), out: number[] = [];
        for (let y = y0 - 2; y <= y0 + 2; y++) for (let x = x0 - 2; x <= x0 + 2; x++) if (Math.max(Math.abs(x - x0), Math.abs(y - y0)) === 2 && x >= 0 && y >= 0 && x < W && y < H) out.push(y * W + x);
        return out;
    }));
    return l;
}

/** Working space for reachOf, kept between calls (it leaves `prob` and `prob2` all zero). */
let space: { n: number; prob: Float64Array; miss: Float64Array; spent: Uint8Array; rushed: Uint8Array; prob2: Float64Array; miss2: Float64Array; spent2: Uint8Array; rushed2: Uint8Array } | null = null;
function scratch(n: number) {
    if (space?.n !== n) space = { n, prob: new Float64Array(n), miss: new Float64Array(n), spent: new Uint8Array(n), rushed: new Uint8Array(n), prob2: new Float64Array(n), miss2: new Float64Array(n), spent2: new Uint8Array(n), rushed2: new Uint8Array(n) };
    return space;
}
/** The squares round each square, by cell, for a pitch this size (in the order of DIRS). */
const around = new Map<number, number[][]>();
function nearby(W: number, H: number): number[][] {
    let l = around.get(W * 1000 + H);
    if (!l) around.set(W * 1000 + H, l = Array.from({ length: W * H }, (_, c) => DIRS.map(d => ({ x: c % W + d.x, y: Math.floor(c / W) + d.y })).filter(q => q.x >= 0 && q.y >= 0 && q.x < W && q.y < H).map(q => q.y * W + q.x)));
    return l;
}

/** No route at all: he acts from where he is (once he has got up). */
export function stay(state: MatchState, p: Player): MoveOption {
    return { to: { ...p.at! }, path: [], rolls: [], p: 1, pReroll: 1, rush: false, marked: markers(state, p.at!, other(p.team)).length > 0 };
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
    // Beside his man already (a prone blitzer gets up and hits him from there): never a dodge away and round first. A coach who
    // wants another square walks him there himself.
    const ways = kind === 'blitz' && adjacent(p.at, t.at) ? [stay(state, p)] : Object.values(opts);
    for (const o of ways) {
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
    // Accurate: +1 on a Quick or a Short pass of the ball
    const accurate = learnt(state, p, 'Accurate') && (range.label === 'Quick' || range.label === 'Short') && !isBombThrow(state, p) ? 1 : 0;
    const dp = disturbance(state, p);
    const mods = range.mod + tz + dp - cannon - accurate - weatherMod(state, 'pass');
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
        const c = rollChance(recv.ag, weatherMod(state, 'ball') - markedMod(state, recv, to) - disturbance(state, recv) + armsMod(state, recv));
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
        - weatherMod(state, 'ball') - (longLegs(state, i) ? 2 : 0) - (state.stack.some(f => f.kind === 'pass' && f.bomb) ? 0 : armsMod(state, i));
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
