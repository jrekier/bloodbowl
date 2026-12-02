// Read-only helpers for the UI: where can a player go, by which route, with
// which rolls and what chance; how many block dice and who picks. Nothing here
// rolls dice or changes state — the coach still sends one `step` at a time.

import { BB7, assists, has, markers, neighbours, playerAt, sqEq } from './board.js';
import { other, type Coach, type MatchState, type Player, type Sq } from './types.js';

export interface PlannedRoll {
    at: Sq;
    test: 'rush' | 'dodge' | 'pickup';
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

interface Node { at: Sq; prob: number; path: Sq[]; rolls: PlannedRoll[]; skills: string[]; carrying: boolean }

/**
 * Every square the player can reach this activation, each with its safest route.
 * Works for a player who has not been activated yet (a prone player pays 3 MA
 * to stand) as well as one already moving.
 */
export function moveOptions(state: MatchState, playerId: string): Record<string, MoveOption> {
    const p = state.players[playerId];
    if (!p || !p.at || (p.state !== 'standing' && p.state !== 'prone')) return {};
    const enemy = other(p.team);
    const used = p.state === 'prone' ? Math.min(3, p.ma) : p.moveUsed;
    const allowance = p.ma + BB7.maxRush - used;
    const teamReroll = p.team === state.active && state.rerolls[p.team] > 0 && !state.rerollUsed[p.team];
    const loose = state.ball.carrier === null ? state.ball.at : null;

    let layer = new Map<string, Node>([[sqKey(p.at), {
        at: p.at, prob: 1, path: [], rolls: [], skills: [...p.usedThisTurn], carrying: state.ball.carrier === p.id,
    }]]);
    const best = new Map<string, Node>();

    for (let k = 1; k <= allowance; k++) {
        const next = new Map<string, Node>();
        for (const node of layer.values()) {
            const fromMarkers = markers(state, node.at, enemy);
            const tackled = fromMarkers.some(e => has(e, 'Tackle'));
            for (const to of neighbours(node.at)) {
                const occ = playerAt(state, to);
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
                if (used + k - 1 >= p.ma) add('rush', 2, 0, 'Sure Feet');
                if (fromMarkers.length > 0) add('dodge', p.ag, (0 - markers(state, to, enemy).length), tackled ? null : 'Dodge');
                let carrying = node.carrying;
                if (!carrying && loose && sqEq(loose, to)) {
                    add('pickup', p.ag, (0 - markers(state, to, enemy).length), 'Sure Hands');
                    carrying = true;
                }
                const prob = rolls.reduce((acc, r) => acc * r.p, node.prob);
                const key = sqKey(to);
                const prev = next.get(key);
                if (!prev || prob > prev.prob + 1e-12) {
                    next.set(key, { at: to, prob, path: [...node.path, to], rolls: [...node.rolls, ...rolls], skills, carrying });
                }
            }
        }
        for (const [key, node] of next) {
            const b = best.get(key);
            if (!b || node.prob > b.prob + 1e-12) best.set(key, node);
        }
        layer = next;
    }
    best.delete(sqKey(p.at));

    const out: Record<string, MoveOption> = {};
    for (const [key, n] of best) {
        const ps = n.rolls.map(r => r.p);
        const all = ps.reduce((a, b) => a * b, 1);
        let withReroll = all;
        if (teamReroll && ps.length) {
            withReroll = all + ps.reduce((acc, pi, i) =>
                acc + (1 - pi) * pi * ps.reduce((a, pj, j) => (j === i ? a : a * pj), 1), 0);
        }
        out[key] = {
            to: n.at, path: n.path, rolls: n.rolls, p: all, pReroll: withReroll,
            rush: n.rolls.some(r => r.test === 'rush'),
            marked: markers(state, n.at, enemy).length > 0,
        };
    }
    return out;
}

/** Number of block dice and who chooses, with assists, for att blocking def from where they stand. */
export function blockDice(state: MatchState, attId: string, defId: string): { n: 1 | 2 | 3; chooser: Coach } {
    const att = state.players[attId] as Player, def = state.players[defId] as Player;
    const sa = att.st + assists(state, att.team, def, att, def);
    const sd = def.st + assists(state, def.team, att, att, def);
    const n = sa === sd ? 1 : sa > sd ? (sa > 2 * sd ? 3 : 2) : (sd > 2 * sa ? 3 : 2);
    return { n, chooser: sd > sa ? def.team : att.team };
}
