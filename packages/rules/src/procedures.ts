// The procedure stack. Each frame kind has three functions:
//   step(state, frame, ctx)   advance; returns 'await' when a coach must decide
//   legal(state, frame)       who is being asked and which actions are allowed
//   handle(state, frame, a)   apply one of those actions
// Frames talk to their parent through state.ret ('pass' | 'fail') and by
// leaving data on themselves. Nothing here holds a function or an object
// reference, so the whole stack serialises as JSON.

import {
    BB7, DIRS, adjacent, assists, endZoneRow, has, isStanding, markers,
    neighbours, onPitch, playerAt, sqEq,
} from './board.js';
import { roll, type Ctx } from './rng.js';
import {
    other, type Action, type ActivationFrame, type BlockFace, type BlockFrame, type BounceFrame,
    type Coach, type FollowUpFrame, type Frame, type KnockDownFrame, type MatchState,
    type Player, type PushFrame, type RollFrame, type RollTest, type Sq, type StepFrame, type TurnFrame,
} from './types.js';

type StepResult = 'await' | 'go';
export interface Legal { coach: Coach; actions: Action[] }

interface Proc<F extends Frame> {
    step(state: MatchState, f: F, ctx: Ctx): StepResult;
    legal(state: MatchState, f: F): Legal | null;
    handle(state: MatchState, f: F, a: Action, ctx: Ctx): void;
}

// ── stack helpers ────────────────────────────────────────────────────────

const pushFrame = (s: MatchState, f: Frame) => { s.stack.push(f); };
const popFrame = (s: MatchState, f: Frame) => {
    if (s.stack[s.stack.length - 1] !== f) throw new Error(`popping ${f.kind} but it is not on top`);
    s.stack.pop();
};
const P = (s: MatchState, id: string): Player => {
    const p = s.players[id];
    if (!p) throw new Error(`no player ${id}`);
    return p;
};
const takeRet = (s: MatchState) => { const r = s.ret; s.ret = null; return r; };

function turnover(s: MatchState, ctx: Ctx, reason: string) {
    if (s.turnover) return;
    s.turnover = true;
    ctx.events.push({ e: 'turnover', coach: s.active, reason });
}

function placeAt(s: MatchState, p: Player, to: Sq) {
    p.at = { ...to };
    if (s.ball.carrier === p.id) s.ball.at = { ...to };
}

const looseBallAt = (s: MatchState, sq: Sq) => s.ball.carrier === null && sqEq(s.ball.at, sq);

const success = (d: number, target: number, mod: number) => d !== 1 && (d === 6 || d + mod >= target);

function newRoll(test: RollTest, p: Player, target: number, mod: number, noSkillReroll = false): RollFrame {
    return { kind: 'roll', test, playerId: p.id, target, mod, phase: 'roll', rolls: [], noSkillReroll, rerolled: false, rerollSource: null };
}

const teamRerollAvailable = (s: MatchState, team: Coach) =>
    team === s.active && s.rerolls[team] > 0 && !s.rerollUsed[team];

function useTeamReroll(s: MatchState, ctx: Ctx, team: Coach) {
    s.rerolls[team] -= 1;
    s.rerollUsed[team] = true;
    ctx.events.push({ e: 'teamReroll', coach: team });
}

// ── turn / drive / half bookkeeping ─────────────────────────────────────

export function startTurn(s: MatchState, ctx: Ctx, coach: Coach) {
    s.active = coach;
    s.turn[coach] += 1;
    ctx.events.push({ e: 'turnStart', coach, half: s.half, turn: s.turn[coach] });
    pushFrame(s, { kind: 'turn', coach, ended: false });
}

/** Placeholder kickoff (milestone 1): players back to their slots, ball in the receiver's half. */
export function resetDrive(s: MatchState, receiver: Coach) {
    for (const p of Object.values(s.players)) {
        if (p.state === 'ko' || p.state === 'cas') continue;
        p.at = p.slot ? { ...p.slot } : null;
        p.state = p.slot ? 'standing' : 'reserve';
        p.acted = false; p.moveUsed = 0; p.stunnedThisTurn = false; p.usedThisTurn = [];
    }
    s.ball = { at: receiver === 'home' ? { x: 5, y: 15 } : { x: 5, y: 4 }, carrier: null };
}

function checkTouchdown(s: MatchState, ctx: Ctx): boolean {
    if (s.scoredBy) return true;
    const c = s.ball.carrier ? s.players[s.ball.carrier] : undefined;
    if (!c || !isStanding(c) || c.at!.y !== endZoneRow(c.team)) return false;
    s.score[c.team] += 1;
    s.scoredBy = c.team;
    ctx.events.push({ e: 'touchdown', player: c.id, coach: c.team });
    return true;
}

function endTurn(s: MatchState, ctx: Ctx, f: TurnFrame) {
    const coach = f.coach;
    ctx.events.push({ e: 'turnEnd', coach, turnover: s.turnover });
    popFrame(s, f);
    for (const p of Object.values(s.players)) {
        if (p.team === coach) {
            if (p.state === 'stunned' && !p.stunnedThisTurn) p.state = 'prone';
            p.acted = false; p.moveUsed = 0; p.usedThisTurn = [];
        }
        p.stunnedThisTurn = false;
    }
    s.turnover = false;
    s.rerollUsed[coach] = false;
    s.blitzUsed = false;

    const scorer = s.scoredBy;
    s.scoredBy = null;
    const halfOver = s.turn.home >= BB7.turnsPerHalf && s.turn.away >= BB7.turnsPerHalf;
    if (halfOver) {
        if (s.half === 2) {
            s.status = 'over';
            ctx.events.push({ e: 'gameOver', score: { ...s.score } });
            return;
        }
        s.half = 2;
        s.turn = { home: 0, away: 0 };
        ctx.events.push({ e: 'halfTime' });
        const receiver = other(s.receivingFirst);
        resetDrive(s, receiver);
        startTurn(s, ctx, receiver);
        return;
    }
    if (scorer) {
        resetDrive(s, other(scorer));
        startTurn(s, ctx, other(scorer));
        return;
    }
    startTurn(s, ctx, other(coach));
}

// ── Turn ─────────────────────────────────────────────────────────────────

const Turn: Proc<TurnFrame> = {
    step(s, f, ctx) {
        checkTouchdown(s, ctx);
        if (f.ended || s.turnover || s.scoredBy) { endTurn(s, ctx, f); return 'go'; }
        return 'await';
    },
    legal(s, f) {
        const actions: Action[] = [];
        const enemiesStanding = Object.values(s.players).filter(e => e.team !== f.coach && isStanding(e));
        for (const p of Object.values(s.players)) {
            if (p.team !== f.coach || p.at === null || p.acted) continue;
            if (p.state !== 'standing' && p.state !== 'prone') continue;
            actions.push({ t: 'activate', player: p.id, as: 'move' });
            if (p.state === 'standing' && enemiesStanding.some(e => adjacent(e.at!, p.at!)))
                actions.push({ t: 'activate', player: p.id, as: 'block' });
            if (!s.blitzUsed && enemiesStanding.length > 0)
                actions.push({ t: 'activate', player: p.id, as: 'blitz' });
        }
        actions.push({ t: 'endTurn' });
        return { coach: f.coach, actions };
    },
    handle(s, f, a, ctx) {
        if (a.t === 'endTurn') { f.ended = true; return; }
        if (a.t !== 'activate') return;
        const p = P(s, a.player);
        p.acted = true;
        p.moveUsed = 0;
        if (a.as === 'blitz') s.blitzUsed = true;
        ctx.events.push({ e: 'activate', player: p.id, as: a.as });
        pushFrame(s, { kind: 'activation', playerId: p.id, as: a.as, phase: 'start', blockDone: false });
    },
};

// ── Activation ───────────────────────────────────────────────────────────

const Activation: Proc<ActivationFrame> = {
    step(s, f, ctx) {
        const p = P(s, f.playerId);
        if (s.turnover || checkTouchdown(s, ctx) || p.at === null) { popFrame(s, f); return 'go'; }
        if (f.phase === 'start') {
            if (p.state === 'prone') {
                if (p.ma >= 3) {
                    p.state = 'standing'; p.moveUsed = 3;
                    ctx.events.push({ e: 'standUp', player: p.id });
                } else {
                    f.phase = 'standing';
                    pushFrame(s, newRoll('standUp', p, 4, 0));
                    return 'go';
                }
            }
            f.phase = 'act';
            return 'go';
        }
        if (f.phase === 'standing') {
            if (takeRet(s) === 'fail') { popFrame(s, f); return 'go'; }
            p.state = 'standing'; p.moveUsed = p.ma;
            ctx.events.push({ e: 'standUp', player: p.id });
            f.phase = 'act';
            return 'go';
        }
        if (p.state !== 'standing' || (f.as === 'block' && f.blockDone)) { popFrame(s, f); return 'go'; }
        return 'await';
    },
    legal(s, f) {
        const p = P(s, f.playerId);
        const actions: Action[] = [];
        const canStillMove = p.moveUsed < p.ma + BB7.maxRush;
        if ((f.as === 'move' || f.as === 'blitz') && canStillMove) {
            for (const n of neighbours(p.at!)) if (!playerAt(s, n)) actions.push({ t: 'step', to: n });
        }
        if (!f.blockDone && (f.as === 'block' || (f.as === 'blitz' && canStillMove))) {
            for (const e of markers(s, p.at!, other(p.team))) actions.push({ t: 'block', target: e.id });
        }
        actions.push({ t: 'endActivation' });
        return { coach: p.team, actions };
    },
    handle(s, f, a) {
        const p = P(s, f.playerId);
        if (a.t === 'endActivation') { popFrame(s, f); return; }
        if (a.t === 'step') {
            pushFrame(s, { kind: 'step', playerId: p.id, from: { ...p.at! }, to: a.to, phase: 'start', needDodge: false });
            return;
        }
        if (a.t === 'block') {
            f.blockDone = true;
            pushFrame(s, {
                kind: 'block', attId: p.id, defId: a.target, blitz: f.as === 'blitz',
                phase: f.as === 'blitz' ? 'pay' : 'roll', dice: [], chooser: p.team, chosen: null,
                rerolled: false, defFrom: null, knockDef: false,
            });
        }
    },
};

// ── Step (one square of movement) ───────────────────────────────────────

function fall(s: MatchState, ctx: Ctx, f: StepFrame, p: Player, reason: string) {
    placeAt(s, p, f.to);
    ctx.events.push({ e: 'move', player: p.id, from: f.from, to: f.to });
    popFrame(s, f);
    turnover(s, ctx, reason);
    if (looseBallAt(s, f.to)) pushFrame(s, { kind: 'bounce', from: { ...f.to }, phase: 'start', catcherId: null, throwIn: false });
    pushFrame(s, { kind: 'knockDown', playerId: p.id, byId: null, phase: 'start' });
}

const Step: Proc<StepFrame> = {
    step(s, f, ctx) {
        const p = P(s, f.playerId);
        const enemy = other(p.team);
        switch (f.phase) {
            case 'start': {
                f.needDodge = markers(s, f.from, enemy).length > 0;
                if (p.moveUsed >= p.ma) {
                    f.phase = 'rush';
                    pushFrame(s, newRoll('rush', p, 2, 0));
                } else f.phase = 'preDodge';
                return 'go';
            }
            case 'rush':
                if (takeRet(s) === 'fail') { fall(s, ctx, f, p, 'failed rush'); return 'go'; }
                f.phase = 'preDodge';
                return 'go';
            case 'preDodge': {
                if (!f.needDodge) { f.phase = 'enter'; return 'go'; }
                const tz = markers(s, f.to, enemy).length;
                const tackled = markers(s, f.from, enemy).some(e => has(e, 'Tackle'));
                f.phase = 'dodge';
                pushFrame(s, newRoll('dodge', p, p.ag, -tz, tackled));
                return 'go';
            }
            case 'dodge':
                if (takeRet(s) === 'fail') { fall(s, ctx, f, p, 'failed dodge'); return 'go'; }
                f.phase = 'enter';
                return 'go';
            case 'enter': {
                placeAt(s, p, f.to);
                p.moveUsed += 1;
                ctx.events.push({ e: 'move', player: p.id, from: f.from, to: f.to });
                if (looseBallAt(s, f.to)) {
                    f.phase = 'pickup';
                    pushFrame(s, newRoll('pickup', p, p.ag, -markers(s, f.to, enemy).length));
                    return 'go';
                }
                popFrame(s, f);
                return 'go';
            }
            case 'pickup':
                if (takeRet(s) === 'pass') {
                    s.ball.carrier = p.id;
                    ctx.events.push({ e: 'pickUp', player: p.id });
                    popFrame(s, f);
                } else {
                    popFrame(s, f);
                    turnover(s, ctx, 'failed pick-up');
                    pushFrame(s, { kind: 'bounce', from: { ...f.to }, phase: 'start', catcherId: null, throwIn: false });
                }
                return 'go';
        }
    },
    legal: () => null,
    handle: () => {},
};

// ── Roll (any single-die agility-style test, with rerolls) ──────────────

const SKILL_REROLL: Partial<Record<RollTest, string>> = {
    dodge: 'Dodge', rush: 'Sure Feet', pickup: 'Sure Hands', catch: 'Catch',
};

const Roll: Proc<RollFrame> = {
    step(s, f, ctx) {
        if (f.phase === 'offer') return 'await';
        const p = P(s, f.playerId);
        const d = roll(s, ctx);
        const ok = success(d, f.target, f.mod);
        f.rolls.push(d);
        ctx.events.push({
            e: 'roll', test: f.test, player: p.id, die: d, target: f.target, mod: f.mod, ok,
            ...(f.rerollSource ? { reroll: f.rerollSource } : {}),
        });
        if (ok) { s.ret = 'pass'; popFrame(s, f); return 'go'; }
        if (!f.rerolled) {
            const skill = SKILL_REROLL[f.test];
            if (skill && has(p, skill) && !f.noSkillReroll && !p.usedThisTurn.includes(skill)) {
                p.usedThisTurn.push(skill);
                f.rerolled = true;
                f.rerollSource = skill;
                return 'go';                    // roll again
            }
            if (teamRerollAvailable(s, p.team)) { f.phase = 'offer'; return 'await'; }
        }
        s.ret = 'fail';
        popFrame(s, f);
        return 'go';
    },
    legal(s, f) {
        if (f.phase !== 'offer') return null;
        return { coach: P(s, f.playerId).team, actions: [{ t: 'reroll', use: true }, { t: 'reroll', use: false }] };
    },
    handle(s, f, a, ctx) {
        if (a.t !== 'reroll') return;
        if (a.use) {
            useTeamReroll(s, ctx, P(s, f.playerId).team);
            f.rerolled = true;
            f.rerollSource = 'team';
            f.phase = 'roll';
        } else {
            s.ret = 'fail';
            popFrame(s, f);
        }
    },
};

// ── Knock down: armour, injury, loose ball ──────────────────────────────

function injuryResult(p: Player, total: number): 'stunned' | 'ko' | 'cas' {
    const stunty = has(p, 'Stunty');
    let r: 'stunned' | 'ko' | 'cas' =
        stunty ? (total <= 6 ? 'stunned' : total <= 8 ? 'ko' : 'cas')
               : (total <= 7 ? 'stunned' : total <= 9 ? 'ko' : 'cas');
    if (r === 'ko' && has(p, 'Thick Skull') && total === (stunty ? 7 : 8)) r = 'stunned';
    return r;
}

function applyInjury(s: MatchState, p: Player, r: 'stunned' | 'ko' | 'cas', crowd: boolean) {
    if (r === 'stunned') {
        if (crowd) { p.at = null; p.state = 'reserve'; }
        else { p.state = 'stunned'; p.stunnedThisTurn = true; }
    } else {
        p.at = null; p.state = r;
    }
    if (p.at === null && s.ball.carrier === p.id) s.ball.carrier = null;
}

const KnockDown: Proc<KnockDownFrame> = {
    step(s, f, ctx) {
        const p = P(s, f.playerId);
        const by = f.byId ? P(s, f.byId) : null;
        const square = { ...p.at! };
        const hadBall = s.ball.carrier === p.id;
        p.state = 'prone';
        if (hadBall) { s.ball.carrier = null; s.ball.at = square; }
        ctx.events.push({ e: 'knockedDown', player: p.id, by: f.byId });

        let mb = by && has(by, 'Mighty Blow') ? 1 : 0;
        const a1 = roll(s, ctx), a2 = roll(s, ctx);
        let armourMod = 0;
        if (mb && a1 + a2 < p.av && a1 + a2 + mb >= p.av) { armourMod = mb; mb = 0; }
        const broken = a1 + a2 + armourMod >= p.av;
        ctx.events.push({ e: 'armour', player: p.id, dice: [a1, a2], mod: armourMod, broken });
        if (broken) {
            const i1 = roll(s, ctx), i2 = roll(s, ctx);
            const result = injuryResult(p, i1 + i2 + mb);
            ctx.events.push({ e: 'injury', player: p.id, dice: [i1, i2], mod: mb, result });
            applyInjury(s, p, result, false);
        }
        popFrame(s, f);
        if (p.team === s.active) turnover(s, ctx, 'player knocked down');
        if (hadBall) pushFrame(s, { kind: 'bounce', from: square, phase: 'start', catcherId: null, throwIn: false });
        return 'go';
    },
    legal: () => null,
    handle: () => {},
};

// ── Ball: bounce, throw-in, catch ───────────────────────────────────────

function throwInLanding(s: MatchState, ctx: Ctx, exit: Sq): Sq {
    // `exit` is the last on-pitch square. Throw towards the pitch: d6 picks
    // one of three directions, 2d6 the distance; repeat if it leaves again.
    let from = exit;
    for (let guard = 0; guard < 20; guard++) {
        const inward: Sq =
            from.x === 0 ? { x: 1, y: 0 } : from.x === BB7.cols - 1 ? { x: -1, y: 0 }
            : from.y === 0 ? { x: 0, y: 1 } : { x: 0, y: -1 };
        const side = inward.x === 0 ? { x: 1, y: 0 } : { x: 0, y: 1 };
        const d = roll(s, ctx);
        const dir = d <= 2 ? { x: inward.x - side.x, y: inward.y - side.y }
                  : d <= 4 ? inward : { x: inward.x + side.x, y: inward.y + side.y };
        const dist = roll(s, ctx) + roll(s, ctx);
        let at = from;
        let out = false;
        for (let i = 0; i < dist; i++) {
            const nx = { x: at.x + dir.x, y: at.y + dir.y };
            if (!onPitch(nx)) { out = true; break; }
            at = nx;
        }
        ctx.events.push({ e: 'throwIn', from, to: at });
        if (!out) return at;
        from = at;
    }
    return from;
}

function arrive(s: MatchState, ctx: Ctx, f: BounceFrame, to: Sq): StepResult {
    s.ball.at = { ...to };
    s.ball.carrier = null;
    const occ = playerAt(s, to);
    if (occ && isStanding(occ)) {
        f.phase = 'catch';
        f.catcherId = occ.id;
        f.from = { ...to };
        pushFrame(s, newRoll('catch', occ, occ.ag, -markers(s, to, other(occ.team)).length));
        return 'go';
    }
    if (occ) { f.from = { ...to }; f.throwIn = false; return 'go'; }   // bounces off a prone player
    ctx.events.push({ e: 'ballLands', at: { ...to } });
    popFrame(s, f);
    return 'go';
}

const Bounce: Proc<BounceFrame> = {
    step(s, f, ctx) {
        if (f.phase === 'catch') {
            if (takeRet(s) === 'pass') {
                s.ball.carrier = f.catcherId;
                ctx.events.push({ e: 'catch', player: f.catcherId! });
                popFrame(s, f);
                return 'go';
            }
            f.phase = 'start'; f.catcherId = null;
            return 'go';                          // failed catch: bounce again from here
        }
        if (f.throwIn) {
            f.throwIn = false;
            return arrive(s, ctx, f, throwInLanding(s, ctx, f.from));
        }
        const d = roll(s, ctx, 8);
        const dir = DIRS[d - 1]!;
        const to = { x: f.from.x + dir.x, y: f.from.y + dir.y };
        ctx.events.push({ e: 'ballBounce', from: f.from, to, die: d });
        if (!onPitch(to)) return arrive(s, ctx, f, throwInLanding(s, ctx, f.from));
        return arrive(s, ctx, f, to);
    },
    legal: () => null,
    handle: () => {},
};

// ── Block ────────────────────────────────────────────────────────────────

const FACES: BlockFace[] = ['ATT_DOWN', 'BOTH_DOWN', 'PUSH', 'PUSH', 'STUMBLE', 'POW'];

const Block: Proc<BlockFrame> = {
    step(s, f, ctx) {
        const att = P(s, f.attId), def = P(s, f.defId);
        switch (f.phase) {
            case 'pay':            // a blitz pays one square of movement for the block
                if (att.moveUsed >= att.ma) { f.phase = 'paid'; pushFrame(s, newRoll('rush', att, 2, 0)); }
                else { att.moveUsed += 1; f.phase = 'roll'; }
                return 'go';
            case 'paid':
                if (takeRet(s) === 'fail') {
                    popFrame(s, f);
                    pushFrame(s, { kind: 'knockDown', playerId: att.id, byId: null, phase: 'start' });
                    return 'go';
                }
                att.moveUsed += 1; f.phase = 'roll';
                return 'go';
            case 'roll': {
                const sa = att.st + assists(s, att.team, def, att, def);
                const sd = def.st + assists(s, def.team, att, att, def);
                const n = sa === sd ? 1 : sa > sd ? (sa > 2 * sd ? 3 : 2) : (sd > 2 * sa ? 3 : 2);
                f.chooser = sd > sa ? def.team : att.team;
                f.dice = Array.from({ length: n }, () => FACES[roll(s, ctx) - 1]!);
                ctx.events.push({ e: 'blockDice', att: att.id, def: def.id, dice: [...f.dice], chooser: f.chooser });
                const canReroll = !f.rerolled && teamRerollAvailable(s, att.team);
                f.phase = canReroll && f.chooser !== att.team ? 'offer' : 'choose';
                return 'await';
            }
            case 'offer':
            case 'choose':
                return 'await';
            case 'resolve': {
                const face = f.chosen!;
                if (face === 'ATT_DOWN') {
                    popFrame(s, f);
                    pushFrame(s, { kind: 'knockDown', playerId: att.id, byId: def.id, phase: 'start' });
                    return 'go';
                }
                if (face === 'BOTH_DOWN') {
                    popFrame(s, f);
                    if (!has(att, 'Block')) pushFrame(s, { kind: 'knockDown', playerId: att.id, byId: def.id, phase: 'start' });
                    if (!has(def, 'Block')) pushFrame(s, { kind: 'knockDown', playerId: def.id, byId: att.id, phase: 'start' });
                    return 'go';
                }
                f.knockDef = face === 'POW' || (face === 'STUMBLE' && !(has(def, 'Dodge') && !has(att, 'Tackle')));
                f.defFrom = { ...def.at! };
                f.phase = 'pushed';
                pushFrame(s, {
                    kind: 'push', pusherAt: { ...att.at! }, targetId: def.id,
                    phase: 'start', options: [], to: null, chooser: att.team,
                });
                return 'go';
            }
            case 'pushed':
                f.phase = 'followed';
                if (f.defFrom && !playerAt(s, f.defFrom) && att.at && isStanding(att))
                    pushFrame(s, { kind: 'followUp', attId: att.id, to: { ...f.defFrom } });
                return 'go';
            case 'followed':
            case 'done':
                popFrame(s, f);
                if (f.knockDef && def.at !== null && def.state === 'standing')
                    pushFrame(s, { kind: 'knockDown', playerId: def.id, byId: att.id, phase: 'start' });
                return 'go';
        }
    },
    legal(s, f) {
        const att = P(s, f.attId);
        if (f.phase === 'offer')
            return { coach: att.team, actions: [{ t: 'reroll', use: true }, { t: 'reroll', use: false }] };
        if (f.phase !== 'choose') return null;
        const actions: Action[] = f.dice.map((_, i) => ({ t: 'chooseDie', i }) as Action);
        if (f.chooser === att.team && !f.rerolled && teamRerollAvailable(s, att.team))
            actions.push({ t: 'reroll', use: true });
        return { coach: f.chooser, actions };
    },
    handle(s, f, a, ctx) {
        const att = P(s, f.attId);
        if (a.t === 'reroll') {
            if (a.use) { useTeamReroll(s, ctx, att.team); f.rerolled = true; f.phase = 'roll'; }
            else f.phase = 'choose';
            return;
        }
        if (a.t === 'chooseDie') {
            f.chosen = f.dice[a.i]!;
            ctx.events.push({ e: 'blockChoice', face: f.chosen });
            f.phase = 'resolve';
        }
    },
};

// ── Push (with chain pushes and the crowd) ──────────────────────────────

const sign = (n: number) => (n > 0 ? 1 : n < 0 ? -1 : 0);

function pushCandidates(from: Sq, t: Sq): Sq[] {
    const d = { x: sign(t.x - from.x), y: sign(t.y - from.y) };
    if (d.x !== 0 && d.y !== 0) return [{ x: t.x + d.x, y: t.y + d.y }, { x: t.x + d.x, y: t.y }, { x: t.x, y: t.y + d.y }];
    if (d.x === 0) return [-1, 0, 1].map(o => ({ x: t.x + o, y: t.y + d.y }));
    return [-1, 0, 1].map(o => ({ x: t.x + d.x, y: t.y + o }));
}

function finishPush(s: MatchState, ctx: Ctx, f: PushFrame) {
    const target = P(s, f.targetId);
    const from = { ...target.at! };
    const to = f.to!;
    popFrame(s, f);
    if (!onPitch(to)) {
        ctx.events.push({ e: 'push', player: target.id, from, to: null });
        const hadBall = s.ball.carrier === target.id;
        const i1 = roll(s, ctx), i2 = roll(s, ctx);
        const result = injuryResult(target, i1 + i2);
        ctx.events.push({ e: 'injury', player: target.id, dice: [i1, i2], mod: 0, result, crowd: true });
        applyInjury(s, target, result, true);
        target.at = null;
        if (target.team === s.active) turnover(s, ctx, 'pushed into the crowd');
        if (hadBall) {
            s.ball.carrier = null; s.ball.at = from;
            pushFrame(s, { kind: 'bounce', from, phase: 'start', catcherId: null, throwIn: true });
        }
        return;
    }
    const ballWasHere = looseBallAt(s, to);
    placeAt(s, target, to);
    ctx.events.push({ e: 'push', player: target.id, from, to: { ...to } });
    if (ballWasHere) pushFrame(s, { kind: 'bounce', from: { ...to }, phase: 'start', catcherId: null, throwIn: false });
}

const Push: Proc<PushFrame> = {
    step(s, f, ctx) {
        const target = P(s, f.targetId);
        if (f.phase === 'start') {
            const c = pushCandidates(f.pusherAt, target.at!);
            const empty = c.filter(q => onPitch(q) && !playerAt(s, q));
            const off = c.filter(q => !onPitch(q));
            f.options = empty.length ? empty : off.length ? off : c;
            if (f.options.length === 1) { f.to = f.options[0]!; f.phase = 'move'; return 'go'; }
            f.phase = 'choose';
            return 'await';
        }
        if (f.phase === 'choose') return 'await';
        if (f.phase === 'move' && onPitch(f.to!)) {
            const occ = playerAt(s, f.to!);
            if (occ) {
                f.phase = 'chained';
                pushFrame(s, { kind: 'push', pusherAt: { ...target.at! }, targetId: occ.id, phase: 'start', options: [], to: null, chooser: f.chooser });
                return 'go';
            }
        }
        finishPush(s, ctx, f);
        return 'go';
    },
    legal(_s, f) {
        if (f.phase !== 'choose') return null;
        return { coach: f.chooser, actions: f.options.map(to => ({ t: 'pushTo', to }) as Action) };
    },
    handle(_s, f, a) {
        if (a.t === 'pushTo') { f.to = a.to; f.phase = 'move'; }
    },
};

// ── Follow-up ────────────────────────────────────────────────────────────

const FollowUp: Proc<FollowUpFrame> = {
    step: () => 'await',
    legal(s, f) {
        return { coach: P(s, f.attId).team, actions: [{ t: 'followUp', yes: true }, { t: 'followUp', yes: false }] };
    },
    handle(s, f, a, ctx) {
        if (a.t !== 'followUp') return;
        const att = P(s, f.attId);
        if (a.yes && !playerAt(s, f.to)) {
            placeAt(s, att, f.to);
            ctx.events.push({ e: 'followUp', player: att.id, to: { ...f.to } });
        }
        popFrame(s, f);
    },
};

// ── dispatch ─────────────────────────────────────────────────────────────

export const PROCS: { [K in Frame['kind']]: Proc<Extract<Frame, { kind: K }>> } = {
    turn: Turn, activation: Activation, step: Step, roll: Roll, block: Block,
    push: Push, followUp: FollowUp, knockDown: KnockDown, bounce: Bounce,
};

export function procFor(f: Frame): Proc<Frame> {
    return PROCS[f.kind] as unknown as Proc<Frame>;
}

export function run(s: MatchState, ctx: Ctx) {
    for (let guard = 0; guard < 10_000; guard++) {
        if (s.status === 'over') return;
        const top = s.stack[s.stack.length - 1];
        if (!top) return;
        if (procFor(top).step(s, top, ctx) === 'await') return;
    }
    throw new Error('procedure stack did not settle');
}
