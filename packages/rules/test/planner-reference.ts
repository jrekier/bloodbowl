// moveOptions as it was before it was rewritten for speed (27 Dec 2026): plain and slow, kept as the answer sheet for
// planner-speed.test.ts. A rule that changes the planner has to be changed here too.

import { has, isChomped, tentacler, rulesOf, maxRush, neighbours, rushMod, sqEq, standCost, teamRerollReady, weatherMod } from '../src/board.js';
import { rollChance, sqKey, type MoveOption, type PlannedRoll } from '../src/planner.js';
import { other, type MatchState, type Player, type Sq } from '../src/types.js';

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
