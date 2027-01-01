// The procedure stack. Each frame kind has three functions:
//   step(state, frame, ctx)   advance; returns 'await' when a coach must decide
//   legal(state, frame)       who is being asked and which actions are allowed
//   handle(state, frame, a)   apply one of those actions
// Frames talk to their parent through state.ret ('pass' | 'fail') and by
// leaving data on themselves. Nothing here holds a function or an object
// reference, so the whole stack serialises as JSON.

import {
    rulesOf, DIRS, adjacent, armsMod, assists, handMod, leaderReady, learnt, blizzardPasses, canSecureTheBall, dodgeMod, weatherMod, endZoneRow, has, hasRule, isStanding, kickTargetOk, markers, maxRush,
    neighbours, onPitch, playerAt, rushMod, sqEq, teamRerollReady, disturbance, animosityTo, bloodlust, isBigGuy, isChomped, restrained, tentacler, thralls, isTroll, isRooted, jumpSquares, jumpMod, onTheBallPlayers, kickTargetOk as kickOk,
} from './board.js';
import {
    apothecariesLeft, bananaFor, handleTurnStart, hasMeasure, prayer, spendApothecary, spendMeasure, startHalf, trapdoors, turnStartActions,
} from './inducements.js';
import { roll, type Ctx } from './rng.js';
import { MAX_PASS, MAX_TTM, blockDice, interceptChance, interceptors, markedMod, passDistance, passFumbles, passTarget } from './planner.js';
import { startDrive } from './kickoff.js';
import {
    other, type Action, type ActivationFrame, type ApothecaryFrame, type BlockFace, type BlockFrame, type BounceFrame,
    type Coach, type FollowUpFrame, type Frame, type KnockDownFrame, type MatchState, type OncePerTurn,
    type BombFrame, type PassFrame, type Player, type PossessionFrame, type PushFrame, type RollFrame, type RollTest,
    type Sq, type StepFrame, type TtmFrame, type ChainFrame, type OnTheBallFrame, type PileFrame, type TurnFrame, type Casualty, type SentOffFrame, type Measure,
} from './types.js';

export type StepResult = 'await' | 'go';
export interface Legal { coach: Coach; actions: Action[] }

export interface Proc<F extends Frame> {
    step(state: MatchState, f: F, ctx: Ctx): StepResult;
    legal(state: MatchState, f: F): Legal | null;
    handle(state: MatchState, f: F, a: Action, ctx: Ctx): void;
}

// ── stack helpers ────────────────────────────────────────────────────────

export const pushFrame = (s: MatchState, f: Frame) => { s.stack.push(f); };
export const popFrame = (s: MatchState, f: Frame) => {
    if (s.stack[s.stack.length - 1] !== f) throw new Error(`popping ${f.kind} but it is not on top`);
    s.stack.pop();
};
const P = (s: MatchState, id: string): Player => {
    const p = s.players[id];
    if (!p) throw new Error(`no player ${id}`);
    return p;
};
export const takeRet = (s: MatchState) => { const r = s.ret; s.ret = null; return r; };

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

const teamRerollAvailable = teamRerollReady;

/**
 * Spend a team reroll for this player. Loner (4+) may waste it: returns whether the reroll happens.
 * A Team Mascot's re-roll goes first: a D6, 4+ it works; on 1–3 it is lost and one of the team's own is used instead.
 */
function spendTeamReroll(s: MatchState, ctx: Ctx, p: Player): boolean {
    const X = s.extras?.[p.team];
    let mascot = false;
    if (X?.mascotLeft) {
        X.mascotLeft = false;
        const d = roll(s, ctx);
        mascot = d >= 4;
        ctx.events.push({ e: 'inducement', coach: p.team, what: 'Team Mascot', detail: `rolled ${d}: ${mascot ? "the mascot's re-roll" : s.rerolls[p.team] > 0 ? 'the mascot fumbles it, a team re-roll instead' : 'the mascot fumbles it'}.`, good: mascot });
        if (!mascot && s.rerolls[p.team] <= 0 && !leaderReady(s, p.team)) return false;
    }
    // the Leader's goes before the team's own: it may be lost with him
    if (!mascot && leaderReady(s, p.team)) {
        s.leader![p.team] = false;
        ctx.events.push({ e: 'skill', player: Object.values(s.players).find(x => x.team === p.team && x.at && has(x, 'Leader'))!.id, skill: 'Leader', detail: 'his re-roll for the half' });
    } else if (!mascot) {
        s.rerolls[p.team] -= 1;
        if (s.driveRerolls?.[p.team]) s.driveRerolls[p.team] -= 1;     // the drive's Brilliant Coaching re-roll goes first
    }
    s.rerollUsed[p.team] = true;
    ctx.events.push({ e: 'teamReroll', coach: p.team });
    if (!has(p, 'Loner')) return true;
    const need = p.loner ?? 4;                    // Loner (N+): journeymen 5+ in Sevens, an Ogre 3+…
    const d = roll(s, ctx);
    ctx.events.push({ e: 'trait', player: p.id, trait: 'Loner', die: d, target: need, ok: d >= need });
    return d >= need;
}

// ── turn / drive / half bookkeeping ─────────────────────────────────────

export function startTurn(s: MatchState, ctx: Ctx, coach: Coach) {
    s.active = coach;
    s.turn[coach] += 1;
    ctx.events.push({ e: 'turnStart', coach, half: s.half, turn: s.turn[coach] });
    pushFrame(s, { kind: 'turn', coach, ended: false });
}

/** Test shortcut only: players back to fixed slots, ball on the ground in the receiver's half. */
export function resetDrive(s: MatchState, receiver: Coach) {
    for (const p of Object.values(s.players)) {
        if (p.state === 'ko' || p.state === 'cas' || p.state === 'sentOff') continue;
        p.at = p.slot ? { ...p.slot } : null;
        p.state = p.slot ? 'standing' : 'reserve';
        p.acted = false; p.moveUsed = 0; p.stunnedThisTurn = false; p.usedThisTurn = [];
    }
    s.ball = { at: receiver === 'home' ? { x: 5, y: rulesOf(s).rows - 5 } : { x: 5, y: 4 }, carrier: null };
}

export function checkTouchdown(s: MatchState, ctx: Ctx): boolean {
    if (s.scoredBy) return true;
    const c = s.ball.carrier ? s.players[s.ball.carrier] : undefined;
    if (!c || !isStanding(c) || c.thirsty || c.at!.y !== endZoneRow(s, c.team)) return false;
    s.score[c.team] += 1;
    s.scoredBy = c.team;
    ctx.events.push({ e: 'touchdown', player: c.id, coach: c.team });
    return true;
}

/** Declared only once a turn (a Move, a Block and the Special Actions of a trait aren't). */
const onceATurn = (as: ActivationFrame['as']): as is OncePerTurn => as !== 'move' && as !== 'block' && as !== 'gaze' && as !== 'chain';

function cleanUpTeam(s: MatchState, coach: Coach) {
    for (const p of Object.values(s.players)) {
        if (p.team === coach) {
            if (p.state === 'stunned' && !p.stunnedThisTurn) p.state = 'prone';
            p.acted = false; p.moveUsed = 0; p.usedThisTurn = [];
        }
        p.stunnedThisTurn = false;
        delete p.shadowed;
    }
    s.turnover = false;
    s.used = { blitz: false, pass: false, handoff: false, foul: false, ttm: false, ktm: false, secure: false, bomb: false, punt: false };
}

/**
 * Pick-me-up: at the end of the other side's turn, a D6 for each Prone player within 3 squares of a Standing (not
 * Distracted) team-mate with it; on a 5+ he's up. One stood up this way helps nobody else this turn.
 */
function pickMeUp(s: MatchState, ctx: Ctx, team: Coach) {
    const mates = Object.values(s.players).filter(p => p.team === team && p.at);
    const helpers = mates.filter(p => isStanding(p) && !p.distracted && has(p, 'Pick-me-up'));
    for (const p of mates) {
        if (p.state !== 'prone') continue;
        const h = helpers.find(q => Math.max(Math.abs(q.at!.x - p.at!.x), Math.abs(q.at!.y - p.at!.y)) <= 3);
        if (!h) continue;
        const d = roll(s, ctx);
        ctx.events.push({ e: 'skill', player: h.id, skill: 'Pick-me-up', detail: `rolled ${d} for ${p.name}${d >= 5 ? '' : ', who stays down'}` });
        if (d >= 5) { p.state = 'standing'; ctx.events.push({ e: 'standUp', player: p.id }); }
    }
}

function endTurn(s: MatchState, ctx: Ctx, f: TurnFrame) {
    const coach = f.coach;
    popFrame(s, f);
    if (f.charge !== undefined) {               // kick-off Charge!: not a real turn
        for (const p of Object.values(s.players)) if (p.team === coach) { p.acted = false; p.moveUsed = 0; p.usedThisTurn = []; }
        s.turnover = false;
        s.used = { blitz: false, pass: false, handoff: false, foul: false, ttm: false, ktm: false, secure: false, bomb: false, punt: false };
        return;
    }
    ctx.events.push({ e: 'turnEnd', coach, turnover: s.turnover });
    cleanUpTeam(s, coach);
    s.rerollUsed[coach] = false;

    const scorer = s.scoredBy;
    s.scoredBy = null;
    const halfOver = s.turn.home >= rulesOf(s).turnsPerHalf && s.turn.away >= rulesOf(s).turnsPerHalf;
    if (halfOver) {
        const tied = s.score.home === s.score.away;
        if (s.half === 2 && s.mustWin && tied) {
            // Extra time (BB2025 p.83): one more period, the coaches roll off for the kick, team re-rolls aren't replenished
            s.half = 3;
            s.turn = { home: 0, away: 0 };
            delete s.driveRerolls;
            ctx.events.push({ e: 'extraTime' });
            let h = 0, a = 0;
            while (h === a) { h = roll(s, ctx); a = roll(s, ctx); }
            const winner: Coach = h > a ? 'home' : 'away';
            ctx.events.push({ e: 'toss', winner, extra: true, rolls: [h, a] });
            pushFrame(s, { kind: 'toss', winner, extra: true });
            return;
        }
        if (s.half >= 2) {
            if (s.half === 3 && tied) {
                // Penalties: five roll-offs, ties rolled again, no re-rolls; the coach who wins the most wins the game
                const rolls: [number, number][] = [];
                let won = 0;
                for (let i = 0; i < 5; i++) {
                    let h = 0, a = 0;
                    while (h === a) { h = roll(s, ctx); a = roll(s, ctx); }
                    rolls.push([h, a]);
                    if (h > a) won++;
                }
                s.winner = won >= 3 ? 'home' : 'away';
                ctx.events.push({ e: 'penalties', rolls, winner: s.winner });
            }
            s.status = 'over';
            ctx.events.push({ e: 'gameOver', score: { ...s.score }, ...(s.winner ? { winner: s.winner } : {}) });
            return;
        }
        s.half = 2;
        s.turn = { home: 0, away: 0 };
        s.rerolls = { home: s.teams.home.rerolls, away: s.teams.away.rerolls };
        delete s.driveRerolls;
        ctx.events.push({ e: 'halfTime' });
        startHalf(s, ctx);
        startDrive(s, ctx, s.receivingFirst);   // whoever received first kicks the second half
        return;
    }
    if (scorer) { startDrive(s, ctx, scorer); return; }
    pickMeUp(s, ctx, other(coach));
    startTurn(s, ctx, other(coach));
}

// ── Turn ─────────────────────────────────────────────────────────────────

const Turn: Proc<TurnFrame> = {
    step(s, f, ctx) {
        checkTouchdown(s, ctx);
        // Sports Espionage: after a turnover, two more re-rolls (offered once per turnover)
        if (s.turnover && !s.scoredBy && !f.espionage && f.charge === undefined && hasMeasure(s, f.coach, 'Sports Espionage')) {
            f.espionage = true;
            pushFrame(s, { kind: 'offer', coach: f.coach, what: 'Sports Espionage' });
            return 'go';
        }
        if (f.ended || s.turnover || s.scoredBy || (f.charge !== undefined && f.charge <= 0)) { endTurn(s, ctx, f); return 'go'; }
        return 'await';
    },
    legal(s, f) {
        const actions: Action[] = [];
        const enemiesStanding = Object.values(s.players).filter(e => e.team !== f.coach && isStanding(e));
        const charge = f.charge !== undefined;
        for (const p of Object.values(s.players)) {
            if (p.team !== f.coach || p.at === null || p.acted) continue;
            if (p.state !== 'standing' && p.state !== 'prone') continue;
            if (has(p, 'Ball & Chain')) {        // the only action he may declare
                if (!charge && p.state === 'standing') actions.push({ t: 'activate', player: p.id, as: 'chain' });
                continue;
            }
            actions.push({ t: 'activate', player: p.id, as: 'move' });
            if (!charge && (p.state === 'standing' || has(p, 'Jump Up')) && enemiesStanding.some(e => adjacent(e.at!, p.at!)))
                actions.push({ t: 'activate', player: p.id, as: 'block' });
            if (!s.used.blitz && enemiesStanding.length > 0)
                actions.push({ t: 'activate', player: p.id, as: 'blitz' });
            if (charge) continue;
            if (!s.used.pass && p.pa !== null && !has(p, 'My Ball'))
                actions.push({ t: 'activate', player: p.id, as: 'pass' });
            if (!s.used.handoff && !has(p, 'My Ball'))
                actions.push({ t: 'activate', player: p.id, as: 'handoff' });
            if (!s.used.foul && Object.values(s.players).some(e => e.team !== f.coach && e.at && (e.state === 'prone' || e.state === 'stunned')))
                actions.push({ t: 'activate', player: p.id, as: 'foul' });
            if (!s.used.ttm && p.state === 'standing' && has(p, 'Throw Team-Mate')
                && Object.values(s.players).some(m => m.team === f.coach && m.id !== p.id && isStanding(m) && has(m, 'Right Stuff')))
                actions.push({ t: 'activate', player: p.id, as: 'ttm' });
            // Kick Team-mate: one a turn, apart from the team's Throw Team-mate
            if (!s.used.ktm && p.state === 'standing' && has(p, 'Kick Team-Mate')
                && Object.values(s.players).some(m => m.team === f.coach && m.id !== p.id && isStanding(m) && has(m, 'Right Stuff')))
                actions.push({ t: 'activate', player: p.id, as: 'ktm' });
            // Punt: one a turn; he may move first, so a Prone player may declare it too
            if (!s.used.punt && has(p, 'Punt'))
                actions.push({ t: 'activate', player: p.id, as: 'punt' });
            // Hypnotic Gaze: he may move first, so a Prone player may declare it too
            if (has(p, 'Hypnotic Gaze') && enemiesStanding.length > 0)
                actions.push({ t: 'activate', player: p.id, as: 'gaze' });
            if (canSecureTheBall(s, p))
                actions.push({ t: 'activate', player: p.id, as: 'secure' });
            // Bombardier: one Throw Bomb a turn, with no Move first, so he must already be on his feet
            if (!s.used.bomb && p.state === 'standing' && p.pa !== null && has(p, 'Bombardier'))
                actions.push({ t: 'activate', player: p.id, as: 'bomb' });
        }
        if (!charge) actions.push(...measureActivations(s, f), ...turnStartActions(s, f));
        actions.push({ t: 'endTurn' });
        return { coach: f.coach, actions };
    },
    handle(s, f, a, ctx) {
        if (a.t === 'endTurn') { f.ended = true; return; }
        if (handleTurnStart(s, f, a, ctx)) return;
        if (a.t !== 'activate') return;
        const p = P(s, a.player);
        p.acted = true;
        p.moveUsed = 0;
        p.usedPro = false;
        if (f.charge !== undefined) f.charge -= 1;
        if (onceATurn(a.as)) s.used[a.as] = true;
        ctx.events.push({ e: 'activate', player: p.id, as: a.as });
        if (a.dm) spendMeasure(s, ctx, f.coach, a.dm, MEASURE_USE[a.dm] ?? '', p.id);
        f.last = a.dm === 'Razzle-dazzle' ? undefined : { player: p.id, as: a.as };
        pushFrame(s, { kind: 'activation', playerId: p.id, as: a.as, phase: 'start', blockDone: false, done: false, ...(a.dm ? { dm: a.dm } : {}) });
    },
};

const MEASURE_USE: Partial<Record<Measure, string>> = {
    'Razzle-dazzle': 'a second action!', 'Grudge Match': 'a foul the referee will never see.', 'Set Piece': 'a rehearsed pass: 2+ to throw, 2+ to catch.',
};
/** Actions that carry a Move: a Razzle-dazzle pairs one of them with a Block. */
const MOVING: ActivationFrame['as'][] = ['move', 'blitz', 'pass', 'handoff', 'foul', 'ttm', 'ktm', 'secure', 'punt'];

/**
 * Sevens Desperate Measures played as an action is declared: Grudge Match (a Foul, even after the team's one this turn),
 * Set Piece (a Pass), Razzle-dazzle (the player who just acted takes a second action: a Block after a moving one,
 * a moving one after a Block).
 */
function measureActivations(s: MatchState, f: TurnFrame): Action[] {
    if (!s.extras?.[f.coach]?.measures.length) return [];
    const out: Action[] = [];
    const foulTarget = (p: Player) => Object.values(s.players).some(e => e.team !== f.coach && e.at && (e.state === 'prone' || e.state === 'stunned'));
    const fresh = Object.values(s.players).filter(p => p.team === f.coach && p.at && !p.acted && (p.state === 'standing' || p.state === 'prone') && !has(p, 'Ball & Chain'));
    if (hasMeasure(s, f.coach, 'Grudge Match')) for (const p of fresh) if (foulTarget(p)) out.push({ t: 'activate', player: p.id, as: 'foul', dm: 'Grudge Match' });
    if (hasMeasure(s, f.coach, 'Set Piece') && !s.used.pass) for (const p of fresh) if (p.pa !== null && !has(p, 'My Ball')) out.push({ t: 'activate', player: p.id, as: 'pass', dm: 'Set Piece' });
    const last = f.last && s.players[f.last.player];
    if (hasMeasure(s, f.coach, 'Razzle-dazzle') && last && isStanding(last) && !has(last, 'Ball & Chain') && !s.turnover) {
        const enemies = Object.values(s.players).filter(e => e.team !== f.coach && isStanding(e));
        const second: ActivationFrame['as'][] = f.last!.as === 'block'
            ? MOVING.filter(k => (k === 'move' || !s.used[k as OncePerTurn])
                && (k !== 'punt' || has(last, 'Punt'))
                && (k !== 'pass' || last.pa !== null) && ((k !== 'pass' && k !== 'handoff') || !has(last, 'My Ball')) && (k !== 'blitz' || enemies.length > 0)
                && (k !== 'foul' || foulTarget(last)) && (k !== 'secure' || canSecureTheBall(s, last))
                && (k !== 'ttm' || has(last, 'Throw Team-Mate')) && (k !== 'ktm' || has(last, 'Kick Team-Mate')))
            : MOVING.includes(f.last!.as) && enemies.some(e => adjacent(e.at!, last.at!)) ? ['block'] : [];
        for (const as of second) out.push({ t: 'activate', player: last.id, as, dm: 'Razzle-dazzle' });
    }
    return out;
}

// ── Activation ───────────────────────────────────────────────────────────

/**
 * A declared action may be taken back while nothing has happened in it: no trait roll, not stood up, not a square
 * moved, no block, pass, hand-off, foul or throw. (Standing up shows in moveUsed.)
 */
export function cancellable(s: MatchState, f: ActivationFrame): boolean {
    const p = s.players[f.playerId];
    return !!p && f.phase === 'act' && !f.committed && !f.blockDone && !f.done && !f.handedOff && !f.fouled && p.moveUsed === 0 && !s.turnover;
}

const TRAITS = ['Bone Head', 'Really Stupid', 'Animal Savagery', 'Unchannelled Fury'] as const;

function traitTarget(s: MatchState, p: Player, trait: typeof TRAITS[number], as: ActivationFrame['as']): number {
    if (trait === 'Bone Head') return 2;
    if (trait === 'Really Stupid')
        return Object.values(s.players).some(m => m.team === p.team && m.id !== p.id && isStanding(m) && !m.distracted
            && !has(m, 'Really Stupid') && adjacent(m.at!, p.at!)) ? 2 : 4;
    // Animal Savagery and Unchannelled Fury: a D6, +2 for a Block or a Blitz, 4+ to act
    return as === 'block' || as === 'blitz' ? 2 : 4;
}

/** Punt: the throw-in template faces an End Zone or a sideline. */
const PUNT_DIRS: Sq[] = [{ x: 0, y: -1 }, { x: 0, y: 1 }, { x: -1, y: 0 }, { x: 1, y: 0 }];

/**
 * Punt: a D6 on the throw-in template facing `dir` for the direction (1–2 and 5–6 the diagonals), a D6 for how far.
 * It flies over everyone to where it comes down: caught by whoever stands there, or it bounces. Into the crowd: thrown
 * in, and a turnover. On the ground: no turnover; in the other side's hands: a turnover.
 */
function punt(s: MatchState, ctx: Ctx, p: Player, face: Sq) {
    if (!PUNT_DIRS.some(d => d.x === face.x && d.y === face.y)) return;
    const side = face.x === 0 ? { x: 1, y: 0 } : { x: 0, y: 1 };
    const dirDie = roll(s, ctx);
    const dir = dirDie <= 2 ? { x: face.x - side.x, y: face.y - side.y } : dirDie <= 4 ? face : { x: face.x + side.x, y: face.y + side.y };
    const distDie = roll(s, ctx);
    let at = { ...p.at! }, out = false;
    for (let i = 0; i < distDie; i++) {
        const nx = { x: at.x + dir.x, y: at.y + dir.y };
        if (!onPitch(s, nx)) { out = true; break; }
        at = nx;
    }
    ctx.events.push({ e: 'punt', player: p.id, dir: face, dirDie, distDie, to: { ...at }, out });
    s.ball = { at: { ...at }, carrier: null };
    if (out) {
        pushFrame(s, { kind: 'possession', team: p.team, always: true });
        pushFrame(s, { kind: 'bounce', from: at, phase: 'start', catcherId: null, throwIn: true });
        return;
    }
    pushFrame(s, { kind: 'possession', team: p.team, punt: true });
    pushFrame(s, { kind: 'bounce', from: at, phase: 'land', catcherId: null, throwIn: false, catchMod: 0 });
}

/** Dump-off: the squares within Quick range (3) he may throw to. */
function dumpOffTargets(s: MatchState, p: Player): Sq[] {
    return has(p, 'My Ball') ? [] : throwTargets(s, p).flatMap(a => a.t === 'throw' && !a.hail && passDistance(p.at!, a.to) <= 3 ? [a.to] : []);
}

/**
 * Animosity: is this pass or hand-off aimed at a team-mate he must roll for? (all): any standing team-mate (Chaos
 * Renegades); (Goblin): only one with that keyword (Underworld Denizens).
 */
function animosityMate(s: MatchState, p: Player, to: Sq | string): boolean {
    const m = typeof to === 'string' ? s.players[to]
        : Object.values(s.players).find(q => q.at && q.at.x === to.x && q.at.y === to.y);
    return !!m && m.id !== p.id && m.team === p.team && isStanding(m) && animosityTo(p, m);
}

/** Every square this player may throw to (a pass, or a bomb). */
function throwTargets(s: MatchState, p: Player): Action[] {
    const out: Action[] = [];

    for (let x = 0; x < rulesOf(s).cols; x++) for (let y = 0; y < rulesOf(s).rows; y++) {
        const d = passDistance(p.at!, { x, y });
        if (d >= 1 && d <= (blizzardPasses(s) ? 6 : MAX_PASS) && !(x === p.at!.x && y === p.at!.y)) out.push({ t: 'throw', to: { x, y } });
    }
    // Hail Mary Pass: any square of the pitch (a Long Bomb, so not in a Blizzard)
    if (has(p, 'Hail Mary Pass') && !blizzardPasses(s))
        for (let x = 0; x < rulesOf(s).cols; x++) for (let y = 0; y < rulesOf(s).rows; y++)
            if (!(x === p.at!.x && y === p.at!.y)) out.push({ t: 'throw', to: { x, y }, hail: true });
    return out;
}

/**
 * His activation is over. A Vampire whose Bloodlust failed must now bite a Thrall beside him (his coach picks), or it's
 * a turnover: he is Distracted and drops the ball.
 */
function leave(s: MatchState, ctx: Ctx, f: ActivationFrame, p: Player) {
    if (p.thirsty && f.phase !== 'bite' && thralls(s, p).length) { f.phase = 'bite'; return; }
    popFrame(s, f);
    if (p.thirsty) unfed(s, ctx, p);
}
function unfed(s: MatchState, ctx: Ctx, p: Player) {
    delete p.thirsty;
    ctx.events.push({ e: 'bite', player: p.id, target: null });
    if (p.at) p.distracted = true;
    const carried = s.ball.carrier === p.id;
    turnover(s, ctx, `${p.name}'s Bloodlust went unfed`);
    if (carried) { s.ball = { at: { ...p.at! }, carrier: null }; pushFrame(s, { kind: 'bounce', from: { ...p.at! }, phase: 'start', catcherId: null, throwIn: false }); }
}
/** The bite: an Injury Roll for the Thrall, a Casualty never worse than Badly Hurt; a turnover only if he held the ball. */
function bite(s: MatchState, ctx: Ctx, p: Player, id: string) {
    const m = P(s, id);
    delete p.thirsty;
    ctx.events.push({ e: 'bite', player: p.id, target: m.id });
    const at = { ...m.at! }, carried = s.ball.carrier === m.id;
    const i1 = roll(s, ctx), i2 = roll(s, ctx);
    const result = injuryResult(m, i1 + i2);
    ctx.events.push({ e: 'injury', player: m.id, dice: [i1, i2], mod: 0, result, at });
    if (carried) {
        s.ball = { at, carrier: null };
        turnover(s, ctx, `${m.name} had the ball`);
        pushFrame(s, { kind: 'bounce', from: at, phase: 'start', catcherId: null, throwIn: false });
    }
    applyInjury(s, ctx, m, result, false, 10, { badly: true });
}
/** Squig Rage on a 1–2: he must Block someone he marks; else knock down a team-mate beside him, or stand Distracted. */
function rage(s: MatchState, ctx: Ctx, f: ActivationFrame, p: Player) {
    const foes = Object.values(s.players).filter(e => e.team !== p.team && isStanding(e) && adjacent(e.at!, p.at!));
    if (onceATurn(f.as) && !f.dm) s.used[f.as] = false;            // the roll comes before he declares anything
    if (foes.length && (p.state === 'standing' || has(p, 'Jump Up'))) {
        ctx.events.push({ e: 'skill', player: p.id, skill: 'Squig Rage', detail: 'he must throw a Block' });
        f.as = 'block'; f.mustBlock = true; f.phase = 'standing';
        return;
    }
    const mates = Object.values(s.players).filter(m => m.team === p.team && m.id !== p.id && isStanding(m) && adjacent(m.at!, p.at!));
    if (mates.length) { f.phase = 'savage'; f.raging = true; f.savageTargets = mates.map(m => m.id); return; }
    p.distracted = true;
    ctx.events.push({ e: 'skill', player: p.id, skill: 'Squig Rage', detail: 'no one to bite: he is Distracted' });
    popFrame(s, f);
}

const Activation: Proc<ActivationFrame> = {
    step(s, f, ctx) {
        const p = P(s, f.playerId);
        if (f.phase === 'bite') { if (p.thirsty) return 'await'; popFrame(s, f); return 'go'; }
        if (s.turnover || checkTouchdown(s, ctx) || p.at === null) { leave(s, ctx, f, p); return 'go'; }
        if (f.phase === 'start') {
            if (p.distracted) f.wasDistracted = true;
            p.distracted = false;
            delete p.gouged;
            if (has(p, 'Squig Rage') && !f.raged && !restrained(s, p)) {
                f.raged = true; f.phase = 'rage'; f.committed = true;
                const r = newRoll('trait', p, 3, 0, true);
                r.trait = 'Squig Rage';
                pushFrame(s, r);
                return 'go';
            }
            const lust = bloodlust(p);
            if (lust) {                                  // Bloodlust: +1 for a Block or a Blitz
                f.phase = 'lust'; f.committed = true;
                const r = newRoll('trait', p, lust, f.as === 'block' || f.as === 'blitz' ? 1 : 0, true);
                r.trait = 'Bloodlust';
                pushFrame(s, r);
                return 'go';
            }
            const trait = TRAITS.find(t => has(p, t));
            if (trait) {
                f.phase = 'traits';
                f.committed = true;
                const r = newRoll('trait', p, traitTarget(s, p, trait, f.as), 0, true);
                r.trait = trait;
                pushFrame(s, r);
                return 'go';
            }
            f.phase = 'standing';
            return 'go';
        }
        if (f.phase === 'rage') {
            if (takeRet(s) === 'pass') f.phase = 'standing'; else rage(s, ctx, f, p);
            return 'go';
        }
        if (f.phase === 'lust') {
            f.phase = 'standing';
            if (takeRet(s) === 'fail') {
                p.thirsty = true;
                ctx.events.push({ e: 'skill', player: p.id, skill: 'Bloodlust', detail: 'he must bite a Thrall before his activation is over' });
            }
            return 'go';
        }
        if (f.phase === 'traits') {
            if (takeRet(s) === 'pass') { f.phase = 'standing'; return 'go'; }
            if (has(p, 'Animal Savagery')) {
                const mates = Object.values(s.players).filter(m => m.team === p.team && m.id !== p.id && isStanding(m) && adjacent(m.at!, p.at!));
                if (mates.length) { f.phase = 'savage'; f.savageTargets = mates.map(m => m.id); return 'await'; }
            }
            // Unchannelled Fury: nothing happens, the activation ends. Bone Head / Really Stupid: no tackle zone either.
            if (!has(p, 'Unchannelled Fury')) p.distracted = true;
            leave(s, ctx, f, p);
            return 'go';
        }
        if (f.phase === 'savage') return 'await';
        if (f.phase === 'standing' && p.state === 'standing' && has(p, 'Take Root') && !isRooted(p)) {
            // Take Root: after declaring, a D6; on a 1 he is Rooted (he still takes his action, but can't move)
            f.phase = 'rootRoll'; f.committed = true;
            const r = newRoll('trait', p, 2, 0, true);
            r.trait = 'Take Root';
            pushFrame(s, r);
            return 'go';
        }
        if (f.phase === 'rootRoll') {
            if (takeRet(s) === 'fail') {
                p.rooted = true;
                ctx.events.push({ e: 'skill', player: p.id, skill: 'Take Root', detail: 'he is Rooted' });
            }
            f.phase = 'standing';
        }
        if (f.phase === 'animosity') {
            const a = f.animosity!;
            delete f.animosity;
            f.phase = 'act';
            if (takeRet(s) === 'fail') {
                ctx.events.push({ e: 'skill', player: p.id, skill: 'Animosity', detail: 'he refuses, his activation over' });
                leave(s, ctx, f, p);
                return 'go';
            }
            f.animosityOk = true;
            Activation.handle(s, f, a, ctx);
            delete f.animosityOk;
            return 'go';
        }
        if (f.phase === 'standing') {
            f.phase = 'act';
            if (p.state === 'prone' && has(p, 'Jump Up')) {
                f.committed = true;
                if (f.as === 'block') {
                    // a Block from the ground: an Agility test at +1; fail and he stays down, his activation over
                    f.phase = 'jumpUp';
                    pushFrame(s, newRoll('standUp', p, p.ag, 1));
                    return 'go';
                }
                p.state = 'standing';                              // up for free: no movement spent
                ctx.events.push({ e: 'standUp', player: p.id });
                ctx.events.push({ e: 'skill', player: p.id, skill: 'Jump Up' });
                return 'go';
            }
            if (p.state === 'prone') {
                if (p.ma >= 3) {
                    p.state = 'standing'; p.moveUsed = 3;
                    ctx.events.push({ e: 'standUp', player: p.id });
                } else {
                    f.phase = 'standRoll';
                    // Timmm-ber!: +1 for each Open, Standing team-mate beside him (a natural 1 still fails)
                    const timber = has(p, 'Timmm-ber!') ? Object.values(s.players).filter(m => m.team === p.team && m.id !== p.id
                        && isStanding(m) && adjacent(m.at!, p.at!) && !markers(s, m.at!, other(p.team)).length).length : 0;
                    if (timber) ctx.events.push({ e: 'skill', player: p.id, skill: 'Timmm-ber!', detail: `+${timber}` });
                    pushFrame(s, newRoll('standUp', p, 4, timber));
                }
            }
            return 'go';
        }
        if (f.phase === 'jumpUp') {
            f.phase = 'act';
            if (takeRet(s) === 'fail') { leave(s, ctx, f, p); return 'go'; }
            p.state = 'standing'; f.jumpedUp = true;
            ctx.events.push({ e: 'standUp', player: p.id });
            ctx.events.push({ e: 'skill', player: p.id, skill: 'Jump Up' });
            return 'go';
        }
        if (f.phase === 'standRoll') {
            f.phase = 'act';
            if (takeRet(s) === 'fail') { leave(s, ctx, f, p); return 'go'; }
            p.state = 'standing'; p.moveUsed = p.ma;
            ctx.events.push({ e: 'standUp', player: p.id });
            return 'go';
        }
        if (p.state !== 'standing' || (f.as === 'block' && f.blockDone && !hitAndRunSquares(s, f, p).length) || f.done) { leave(s, ctx, f, p); return 'go'; }
        if (f.as === 'secure' && s.ball.carrier === p.id) { leave(s, ctx, f, p); return 'go'; }   // secured: his activation ends
        return 'await';
    },
    legal(s, f) {
        const p = P(s, f.playerId);
        if (f.phase === 'savage')
            return { coach: p.team, actions: [...(f.savageTargets ?? []).map(id => ({ t: 'lashOut', target: id }) as Action), ...(f.raging ? [{ t: 'lashOut', target: null } as Action] : [])] };
        const prey = p.thirsty ? thralls(s, p) : [];
        if (f.phase === 'bite') return { coach: p.team, actions: [...prey.map(m => ({ t: 'bite', target: m.id }) as Action), { t: 'bite', target: null }] };
        if (f.mustBlock && !f.blockDone) {                  // Squig Rage: a Block, nothing else
            const foes = markers(s, p.at!, other(p.team), undefined, true).map(e => ({ t: 'block', target: e.id }) as Action);
            if (foes.length) return { coach: p.team, actions: foes };
        }
        const actions: Action[] = [];
        const canStillMove = p.moveUsed < p.ma + maxRush(p);
        const free = canStillMove && !isRooted(p) && !isChomped(p);
        if (f.as !== 'block' && f.as !== 'bomb' && f.as !== 'chain' && free) {
            for (const n of neighbours(s, p.at!)) if (!playerAt(s, n)) actions.push({ t: 'step', to: n });
            // Jump over a Prone / Stunned player (or Leap over any square): two squares of movement, as often as he likes
            if (p.moveUsed + 2 <= p.ma + maxRush(p)) for (const q of jumpSquares(s, p)) actions.push({ t: 'jump', to: q });
            // Pogo: over the square between to an empty square two away (two squares of movement), as often as he likes
            if (has(p, 'Pogo') && p.moveUsed + 2 <= p.ma + maxRush(p))
                for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) {
                    if (Math.max(Math.abs(dx), Math.abs(dy)) !== 2) continue;
                    const q = { x: p.at!.x + dx, y: p.at!.y + dy };
                    if (onPitch(s, q) && !playerAt(s, q)) actions.push({ t: 'pogo', to: q });
                }
        }
        if (!f.blockDone && f.as === 'block' && has(p, 'Multiple Block')) {
            const marked = markers(s, p.at!, other(p.team), undefined, true).filter(e => e.state === 'standing');
            for (let i = 0; i < marked.length; i++) for (let j = i + 1; j < marked.length; j++)
                actions.push({ t: 'multiBlock', targets: [marked[i]!.id, marked[j]!.id] });
        }
        if (!f.blockDone && (f.as === 'block' || (f.as === 'blitz' && canStillMove))) {
            for (const e of markers(s, p.at!, other(p.team), undefined, true)) {
                actions.push({ t: 'block', target: e.id });
                if (has(p, 'Stab')) actions.push({ t: 'stab', target: e.id });
                if (has(p, 'Breathe Fire')) actions.push({ t: 'breathe', target: e.id });
                if (has(p, 'Projectile Vomit')) actions.push({ t: 'vomit', target: e.id });
                if (has(p, 'Chainsaw') && !f.jumpedUp) actions.push({ t: 'saw', target: e.id });
                if (has(p, 'Monstrous Mouth') && !f.jumpedUp && !e.chomped?.includes(p.id)) actions.push({ t: 'chomp', target: e.id });
            }
        }
        if (f.as === 'gaze' && !f.done) for (const e of markers(s, p.at!, other(p.team), undefined, true)) actions.push({ t: 'gaze', target: e.id });
        if (f.as === 'chain' && canStillMove) for (const dir of PUNT_DIRS) actions.push({ t: 'chain', dir });
        const carrying = s.ball.carrier === p.id;
        // Bloodlust failed: a bite comes before a pass, a hand-off or a touchdown; a Block may be made a Move
        if (p.thirsty) {
            if (carrying && (f.as === 'pass' || f.as === 'handoff' || p.at!.y === endZoneRow(s, p.team))) for (const m of prey) actions.push({ t: 'bite', target: m.id });
            if (f.as === 'block' && !f.blockDone) actions.push({ t: 'toMove' });
        }
        if (carrying && has(p, 'Fumblerooski') && f.as !== 'block' && f.as !== 'secure' && free && !f.done) actions.push({ t: 'leaveBall', on: !f.leaveBall });
        if ((f.as === 'pass' && carrying && !p.thirsty && !has(p, 'My Ball')) || (f.as === 'bomb' && !f.done)) actions.push(...throwTargets(s, p));
        if (f.as === 'punt' && carrying && !f.done && !has(p, 'My Ball')) for (const dir of PUNT_DIRS) actions.push({ t: 'punt', dir });
        if (f.as === 'handoff' && carrying && !f.handedOff && !p.thirsty) {
            for (const m of Object.values(s.players))
                if (m.team === p.team && m.id !== p.id && isStanding(m) && adjacent(m.at!, p.at!)) actions.push({ t: 'handoff', to: m.id });
        }
        if (f.as === 'foul' && !f.fouled) {
            for (const e of Object.values(s.players))
                if (e.team !== p.team && e.at && (e.state === 'prone' || e.state === 'stunned') && adjacent(e.at, p.at!)) {
                    actions.push({ t: 'foul', target: e.id });
                    if (has(p, 'Chainsaw')) actions.push({ t: 'foul', target: e.id, saw: true });
                }
        }
        if (f.as === 'ttm' || f.as === 'ktm') {
            for (const m of Object.values(s.players)) {
                if (m.team !== p.team || m.id === p.id || !isStanding(m) || !has(m, 'Right Stuff') || !adjacent(m.at!, p.at!)) continue;
                for (let x = 0; x < rulesOf(s).cols; x++) for (let y = 0; y < rulesOf(s).rows; y++) {
                    const d = passDistance(p.at!, { x, y });
                    if (d >= 1 && d <= MAX_TTM) actions.push({ t: 'throwMate', missile: m.id, to: { x, y } });
                }
            }
        }
        if (!isRooted(p) && !isChomped(p)) for (const q of hitAndRunSquares(s, f, p)) actions.push({ t: 'hitAndRun', to: q });
        if (cancellable(s, f)) actions.push({ t: 'cancelActivation' });
        actions.push({ t: 'endActivation' });
        return { coach: p.team, actions };
    },
    handle(s, f, a, ctx) {
        const p = P(s, f.playerId);
        if (a.t === 'cancelActivation') {
            // as if never declared: he may act again, and a Blitz / Pass / Hand-off / Foul / TTM is free again this turn
            popFrame(s, f);
            p.acted = false; p.moveUsed = 0;
            if (f.wasDistracted) p.distracted = true;
            if (onceATurn(f.as)) s.used[f.as] = false;
            const turn = s.stack[s.stack.length - 1];
            if (turn?.kind === 'turn' && turn.charge !== undefined) turn.charge += 1;
            ctx.events.push({ e: 'cancelActivation', player: p.id, as: f.as });
            return;
        }
        if (a.t === 'bite') {
            if (f.phase !== 'bite') { if (a.target) bite(s, ctx, p, a.target); return; }
            popFrame(s, f);
            if (a.target) bite(s, ctx, p, a.target); else unfed(s, ctx, p);
            return;
        }
        if (a.t === 'toMove') { f.as = 'move'; return; }
        if (a.t === 'leaveBall') { if (a.on) f.leaveBall = true; else delete f.leaveBall; return; }
        if (a.t === 'chain') {
            f.committed = true;
            pushFrame(s, { kind: 'chain', playerId: p.id, dir: a.dir, to: null, phase: 'start' });
            return;
        }
        if (a.t === 'lashOut') {
            if (!a.target) {                                 // Squig Rage: he spares his team-mates
                p.distracted = true;
                ctx.events.push({ e: 'skill', player: p.id, skill: 'Squig Rage', detail: 'he spares his team-mates and stands Distracted' });
                popFrame(s, f);
                return;
            }
            if (f.raging && onceATurn(f.as) && !f.dm) s.used[f.as] = true;       // he carries on with what he meant to do
            // Animal Savagery, Squig Rage: he lashes out at a team-mate, then carries on.
            const m = P(s, a.target);
            ctx.events.push({ e: 'lashOut', player: p.id, target: m.id });
            f.phase = 'standing';
            f.savageTargets = undefined;
            if (s.ball.carrier === m.id) pushFrame(s, { kind: 'possession', team: p.team });
            pushFrame(s, { kind: 'knockDown', playerId: m.id, byId: p.id, phase: 'start', quiet: true });
            return;
        }
        if (a.t === 'endActivation') {
            leave(s, ctx, f, p);
            // Secure the Ball: the move must finish on the ball
            if (f.as === 'secure' && s.ball.carrier !== p.id) turnover(s, ctx, 'did not reach the ball to secure it');
            return;
        }
        if (a.t === 'step') {
            pushFrame(s, { kind: 'step', playerId: p.id, from: { ...p.at! }, to: a.to, phase: 'start', needDodge: false });
            return;
        }
        if (a.t === 'hitAndRun') {
            f.hitAndRun = true;
            ctx.events.push({ e: 'skill', player: p.id, skill: 'Hit and Run', detail: 'a free step clear' });
            pushFrame(s, { kind: 'step', playerId: p.id, from: { ...p.at! }, to: a.to, phase: 'start', needDodge: false, free: true });
            return;
        }
        if (a.t === 'jump') {
            f.committed = true;
            ctx.events.push({ e: 'skill', player: p.id, skill: has(p, 'Leap') ? 'Leap' : 'Jump', detail: `for (${a.to.x},${a.to.y})` });
            pushFrame(s, { kind: 'step', playerId: p.id, from: { ...p.at! }, to: a.to, phase: 'start', needDodge: false, jump: true });
            return;
        }
        if (a.t === 'pogo') {
            f.pogoed = true; f.committed = true;
            ctx.events.push({ e: 'skill', player: p.id, skill: 'Pogo', detail: `bounds for (${a.to.x},${a.to.y})` });
            pushFrame(s, { kind: 'step', playerId: p.id, from: { ...p.at! }, to: a.to, phase: 'start', needDodge: false, pogo: true });
            return;
        }
        if ((a.t === 'throw' || a.t === 'handoff') && f.as !== 'bomb' && !f.animosityOk && animosityMate(s, p, a.to)) {
            // Animosity: a D6 before a pass or hand-off to a team-mate; on a 1 he refuses and his activation ends
            f.animosity = a; f.phase = 'animosity'; f.committed = true;
            const r = newRoll('trait', p, 2, 0, true);
            r.trait = 'Animosity';
            pushFrame(s, r);
            return;
        }
        if (a.t === 'throw') {
            f.done = true;
            const { target, range } = passTarget(s, p.id, a.to, a.hail);
            const setPiece = f.dm === 'Set Piece';
            pushFrame(s, {
                kind: 'pass', passerId: p.id, to: a.to, target: setPiece ? 2 : target, rangeLabel: range, phase: 'roll', rolls: [], result: null,
                passSkillUsed: false, teamRerollUsed: false, offer: null, landing: null, interceptors: [], ...(setPiece ? { setPiece } : {}),
                ...(f.as === 'bomb' ? { bomb: true } : {}), ...(a.hail ? { hail: true, rangeLabel: 'Hail Mary' } : {}),
            });
            return;
        }
        if (a.t === 'handoff') {
            if (has(p, 'Give and Go')) f.handedOff = true; else f.done = true;
            const r = P(s, a.to);
            s.ball = { at: { ...r.at! }, carrier: null };
            ctx.events.push({ e: 'handoff', player: p.id, to: r.id });
            pushFrame(s, { kind: 'possession', team: p.team });
            pushFrame(s, { kind: 'bounce', from: { ...r.at! }, phase: 'land', catcherId: null, throwIn: false, catchMod: 0 });
            return;
        }
        if (a.t === 'punt') {
            f.done = true;
            punt(s, ctx, p, a.dir);
            return;
        }
        if (a.t === 'foul') {
            // Quick Foul: his activation goes on, with what movement he has left
            if (learnt(s, p, 'Quick Foul')) f.fouled = true; else f.done = true;
            foul(s, ctx, p, P(s, a.target), !!a.saw);
            return;
        }
        if (a.t === 'throwMate') {
            f.done = true;
            pushFrame(s, {
                kind: 'ttm', throwerId: p.id, missileId: a.missile, to: a.to,
                phase: has(p, 'Always Hungry') ? 'hungry' : 'throw', quality: null, at: null, hadBall: false,
                ...(f.as === 'ktm' ? { kick: true } : {}),
            });
            return;
        }
        if (a.t === 'multiBlock') {
            f.blockDone = true;
            ctx.events.push({ e: 'skill', player: p.id, skill: 'Multiple Block', detail: `${P(s, a.targets[0]).name} and ${P(s, a.targets[1]).name}, at ST ${p.st - 2}` });
            for (const target of [a.targets[1], a.targets[0]])         // the first named is resolved first
                pushFrame(s, {
                    kind: 'block', attId: p.id, defId: target, blitz: false, phase: 'roll', dice: [], chooser: p.team, chosen: null,
                    rerolled: false, defFrom: null, knockDef: false, multi: true,
                });
            return;
        }
        if (a.t === 'gaze') {
            f.done = true;
            pushFrame(s, {
                kind: 'block', attId: p.id, defId: a.target, blitz: false, phase: 'roll', dice: [], chooser: p.team, chosen: null,
                rerolled: false, defFrom: null, knockDef: false, gaze: true,
            });
            return;
        }
        if (a.t === 'block' || a.t === 'stab' || a.t === 'vomit' || a.t === 'breathe' || a.t === 'saw' || a.t === 'chomp') {
            f.blockDone = true;
            if (a.t === 'breathe' || a.t === 'saw') f.done = true;           // Breathe Fire and the Chainsaw end his activation, even a Blitz's
            pushFrame(s, {
                kind: 'block', attId: p.id, defId: a.target, blitz: f.as === 'blitz',
                phase: f.as === 'blitz' ? 'pay' : 'roll', dice: [], chooser: p.team, chosen: null,
                rerolled: false, defFrom: null, knockDef: false, stab: a.t === 'stab', vomit: a.t === 'vomit', ...(a.t === 'breathe' ? { breathe: true } : {}),
                ...(a.t === 'saw' ? { saw: true } : {}), ...(a.t === 'chomp' ? { chomp: true } : {}),
            });
        }
    },
};

/** A Foul: assists on both sides, then the armour roll. `saw`: with the Chainsaw, whose own D6 kicks back on a 1. */
function foul(s: MatchState, ctx: Ctx, p: Player, t: Player, saw = false) {
    const off = assists(s, p.team, t, p, t, false), def = assists(s, t.team, p, p, t, false);
    ctx.events.push({ e: 'foul', player: p.id, target: t.id });
    if (saw) {
        const d = roll(s, ctx);
        ctx.events.push({ e: 'saw', player: p.id, target: t.id, die: d, ok: d >= 2 });
        if (d === 1) { pushFrame(s, { kind: 'knockDown', playerId: p.id, byId: null, phase: 'start' }); return; }
    }
    pushFrame(s, {
        kind: 'knockDown', playerId: t.id, byId: p.id, phase: 'start', foul: true, armourMod: off - def + (saw ? 3 : 0),
        ...(has(p, 'Lone Fouler') && off === 0 && def === 0 ? { loneFouler: true } : {}),
    });
}

/**
 * Pile Driver: once the man he knocked down in his Block has been dealt with, and if he is still beside him and on his
 * feet, a free Foul (it isn't the team's one); then he is Placed Prone and his activation is over.
 */
const Pile: Proc<PileFrame> = {
    step(s, f, ctx) {
        const p = P(s, f.playerId), t = P(s, f.targetId);
        if (f.phase === 'ask') {
            if (!s.turnover && isStanding(p) && !p.distracted && t.at && (t.state === 'prone' || t.state === 'stunned') && adjacent(p.at!, t.at)) return 'await';
            popFrame(s, f);
            return 'go';
        }
        popFrame(s, f);
        const act = s.stack.find((x): x is ActivationFrame => x.kind === 'activation' && x.playerId === p.id);
        if (act) { act.blockDone = true; act.done = true; }
        if (!isStanding(p)) return 'go';
        p.state = 'prone';
        if (s.ball.carrier === p.id) {
            s.ball = { at: { ...p.at! }, carrier: null };
            turnover(s, ctx, 'lay down with the ball');
            pushFrame(s, { kind: 'bounce', from: { ...p.at! }, phase: 'start', catcherId: null, throwIn: false });
        }
        placedProne(s, ctx, p);
        return 'go';
    },
    legal: (s, f) => (f.phase === 'ask' ? { coach: P(s, f.playerId).team, actions: [{ t: 'pileDriver', use: true }, { t: 'pileDriver', use: false }] } : null),
    handle(s, f, a, ctx) {
        if (a.t !== 'pileDriver') return;
        if (!a.use) { popFrame(s, f); return; }
        const p = P(s, f.playerId), t = P(s, f.targetId);
        f.phase = 'down';
        ctx.events.push({ e: 'skill', player: p.id, skill: 'Pile Driver', detail: `comes down on ${t.name}` });
        foul(s, ctx, p, t);
    },
};
/** Waits under the knock-down of the man `att` has just floored with a Block. */
function pileDriver(s: MatchState, f: BlockFrame, att: Player, def: Player) {
    if (learnt(s, att, 'Pile Driver') && !f.chain && att.team === s.active && def.team !== att.team) pushFrame(s, { kind: 'pile', playerId: att.id, targetId: def.id, phase: 'ask' });
}
/** Violent Innovator: a casualty he caused with a Special Action counts as his (read from the events by league play). */
function innovates(s: MatchState, ctx: Ctx, by: string | undefined, victim: Player, result: Hurt['result']) {
    const p = by ? s.players[by] : undefined;
    if (p && result === 'cas' && p.team !== victim.team && learnt(s, p, 'Violent Innovator')) ctx.events.push({ e: 'skill', player: p.id, skill: 'Violent Innovator', detail: 'the casualty counts as his' });
}

/**
 * Treacherous Trapdoor (a Prayer of either side's): a player who comes onto a trapdoor square falls through on a 1, as
 * if pushed into the crowd (a turnover if he's on the moving side); a ball he held bounces from the trapdoor.
 */
function trapdoor(s: MatchState, ctx: Ctx, p: Player): boolean {
    if (!p.at || !(prayer(s, 'home', 'Treacherous Trapdoor') || prayer(s, 'away', 'Treacherous Trapdoor'))) return false;
    if (!trapdoors(s).some(q => sqEq(q, p.at))) return false;
    const d = roll(s, ctx);
    const owner: Coach = prayer(s, 'home', 'Treacherous Trapdoor') ? 'home' : 'away';
    ctx.events.push({ e: 'inducement', coach: owner, what: 'Prayer: Treacherous Trapdoor', detail: `${p.name} steps on the trapdoor: rolled ${d}${d === 1 ? ' — he falls through!' : ' — it holds.'}`, player: p.id, good: d === 1 });
    if (d !== 1) return false;
    const at = { ...p.at };
    const hadBall = s.ball.carrier === p.id;
    const i1 = roll(s, ctx), i2 = roll(s, ctx);
    const result = injuryResult(p, i1 + i2);
    ctx.events.push({ e: 'injury', player: p.id, dice: [i1, i2], mod: 0, result, crowd: true });
    if (p.team === s.active) turnover(s, ctx, 'fell through a trapdoor');
    if (hadBall) { s.ball.carrier = null; s.ball.at = at; pushFrame(s, { kind: 'bounce', from: at, phase: 'start', catcherId: null, throwIn: false }); }
    applyInjury(s, ctx, p, result, true, i1 + i2);
    p.at = null;
    return true;
}

// ── Step (one square of movement) ───────────────────────────────────────

/** Diving Tackle: the diver drops into the square the dodger just left. */
function landDiver(s: MatchState, ctx: Ctx, from: Sq) {
    if (!s.diver) return;
    const d = s.players[s.diver];
    s.diver = null;
    if (!d?.at) return;
    d.at = { ...from }; d.state = 'prone';
    ctx.events.push({ e: 'skill', player: d.id, skill: 'Diving Tackle' });
    if ((s.rules ?? 1) < 4) return;
    if (s.ball.carrier === d.id) s.ball = { at: { ...from }, carrier: null };        // Placed Prone: he drops it
}
/** A loose ball under the diver (his own, or one left there by Fumblerooski) bounces. */
function ballUnder(s: MatchState, at: Sq) {
    if (playerAt(s, at)?.state === 'prone' && looseBallAt(s, at)) pushFrame(s, { kind: 'bounce', from: { ...at }, phase: 'start', catcherId: null, throwIn: false });
}

/**
 * Shadowing: an opponent marking the square a player just dodged out of rolls a D6 and, on 4+, steps into it
 * (as many times a turn as his MA). Applied automatically.
 */
function shadow(s: MatchState, ctx: Ctx, mover: Player, from: Sq) {
    if (playerAt(s, from) || looseBallAt(s, from)) return;
    const sh = markers(s, from, other(mover.team), mover.id).find(e => has(e, 'Shadowing') && (e.shadowed ?? 0) < e.ma);
    if (!sh) return;
    sh.shadowed = (sh.shadowed ?? 0) + 1;
    const d = roll(s, ctx);
    ctx.events.push({ e: 'skill', player: sh.id, skill: 'Shadowing', detail: d >= 4 ? `rolled ${d}: he follows ${mover.name}` : `rolled ${d}: ${mover.name} slips away` });
    if (d < 4) return;
    const was = { ...sh.at! };
    placeAt(s, sh, from);
    ctx.events.push({ e: 'move', player: sh.id, from: was, to: { ...from } });
}

/** Fumblerooski: he moves off and the ball stays where he was (no roll, no bounce, no turnover). */
function dropBehind(s: MatchState, ctx: Ctx, p: Player, from: Sq) {
    const act = s.stack.find((x): x is ActivationFrame => x.kind === 'activation' && x.playerId === p.id);
    if (!act?.leaveBall || s.ball.carrier !== p.id) return;
    delete act.leaveBall;
    s.ball = { at: { ...from }, carrier: null };
    ctx.events.push({ e: 'skill', player: p.id, skill: 'Fumblerooski', detail: `leaves the ball at (${from.x},${from.y})` });
}
/** Tentacles: a D6 + his Strength − the mover's, 6 or more (or a natural 6) and the mover stays put, his activation over. */
function held(s: MatchState, ctx: Ctx, f: StepFrame, p: Player): boolean {
    const t = tentacler(s, f.from, p);
    if (!t) return false;
    const d = roll(s, ctx), total = d + t.st - p.st;
    const caught = d === 6 || (d !== 1 && total >= 6);
    ctx.events.push({ e: 'tentacles', player: t.id, target: p.id, die: d, total, held: caught });
    if (!caught) return false;
    popFrame(s, f);
    const under = s.stack[s.stack.length - 1];
    if (under?.kind === 'activation') under.done = true;
    else if (under?.kind === 'onTheBall') under.left = 0;
    return true;
}

function fall(s: MatchState, ctx: Ctx, f: StepFrame, p: Player, reason: string, stayed = false) {
    // Arm Bar: falling while dodging away from his tackle zone
    const armBar = reason === 'failed dodge' ? markers(s, f.from, other(p.team), p.id).find(e => has(e, 'Arm Bar'))?.id : undefined;
    if (!stayed) {
        dropBehind(s, ctx, p, f.from);
        placeAt(s, p, f.to);
        ctx.events.push({ e: 'move', player: p.id, from: f.from, to: f.to });
        landDiver(s, ctx, f.from);
        if (reason === 'failed dodge') shadow(s, ctx, p, f.from);
    }
    popFrame(s, f);
    if (!stayed) ballUnder(s, f.from);
    // the turnover comes now, unless Steady Footing may yet keep him up (then the knock-down calls it);
    // never for a player moving in the other side's turn (On the Ball)
    if (!has(p, 'Steady Footing') && !f.otb && p.team === s.active) turnover(s, ctx, reason);
    if (!stayed && looseBallAt(s, f.to)) pushFrame(s, { kind: 'bounce', from: { ...f.to }, phase: 'start', catcherId: null, throwIn: false });
    pushFrame(s, { kind: 'knockDown', playerId: p.id, byId: null, phase: 'start', fell: { reason, squares: stayed ? 0 : f.pogo || f.jump ? 2 : 1 }, ...(armBar ? { armBar } : {}), ...(f.otb ? { quiet: true } : {}) });
}

const Step: Proc<StepFrame> = {
    step(s, f, ctx) {
        const p = P(s, f.playerId);
        const enemy = other(p.team);
        switch (f.phase) {
            case 'start': {
                if (f.free) { f.phase = 'enter'; return 'go'; }      // Hit and Run: no rush, no dodge
                // Tentacles: against a Dodge, a Jump or a Leap (not a Pogo), before anything else is rolled
                if (!f.pogo && !f.tentacled) { f.tentacled = true; if (held(s, ctx, f, p)) return 'go'; }
                if (f.pogo || f.jump) {
                    // two squares of movement: a rush for each beyond his MA, then the jump (no dodge for leaving)
                    if (f.rushLeft === undefined) f.rushLeft = Math.max(0, p.moveUsed + 2 - p.ma);
                    if (f.rushLeft > 0) { f.rushLeft -= 1; f.phase = 'rush'; pushFrame(s, newRoll('rush', p, 2, rushMod(s, p))); }
                    else f.phase = 'leap';
                    return 'go';
                }
                f.needDodge = markers(s, f.from, enemy).length > 0;
                if (p.moveUsed >= p.ma) {
                    f.phase = 'rush';
                    pushFrame(s, newRoll('rush', p, 2, rushMod(s, p)));
                } else f.phase = 'preDodge';
                return 'go';
            }
            case 'rush':
                if (takeRet(s) === 'fail') { fall(s, ctx, f, p, 'failed rush'); return 'go'; }
                f.phase = f.pogo || f.jump ? 'start' : 'preDodge';
                return 'go';
            case 'leap':
                // Pogo: an Agility test with every negative modifier ignored; a Jump or Leap: the markers' modifier
                f.phase = 'leapt';
                pushFrame(s, newRoll('jump', p, p.ag, f.pogo ? 0 : jumpMod(s, p, f.from, f.to)));
                return 'go';
            case 'leapt': {
                const die = s.jumpDie; delete s.jumpDie;
                // failed: he lands and falls over; on a natural 1 he never leaves his square
                if (takeRet(s) === 'fail') { fall(s, ctx, f, p, 'failed jump', die === 1); return 'go'; }
                f.phase = 'enter';
                return 'go';
            }
            case 'preDodge': {
                if (!f.needDodge) { f.phase = 'enter'; return 'go'; }
                const marks = markers(s, f.from, enemy);
                const tackled = marks.some(e => has(e, 'Tackle'));
                f.phase = 'dodge';
                const r = newRoll('dodge', p, p.ag, dodgeMod(s, p, f.from, f.to), tackled);
                r.from = { ...f.from };
                r.divers = marks.filter(e => has(e, 'Diving Tackle')).map(e => e.id);
                pushFrame(s, r);
                return 'go';
            }
            case 'dodge':
                if (takeRet(s) === 'fail') { fall(s, ctx, f, p, 'failed dodge'); return 'go'; }
                f.phase = 'enter';
                return 'go';
            case 'enter': {
                dropBehind(s, ctx, p, f.from);
                placeAt(s, p, f.to);
                p.moveUsed += f.free ? 0 : f.pogo || f.jump ? 2 : 1;
                ctx.events.push({ e: 'move', player: p.id, from: f.from, to: f.to });
                landDiver(s, ctx, f.from);
                if (f.needDodge) shadow(s, ctx, p, f.from);
                ballUnder(s, f.from);
                // fell through: the step is over, but the trapdoor may have put prompts on top of it (the ball's bounce, an
                // apothecary), which play out next — take the step out from under them
                if (trapdoor(s, ctx, p)) { s.stack.splice(s.stack.indexOf(f), 1); return 'go'; }
                // Discarded Banana Skin: the other coach may trip him up as he steps next to one of theirs
                const banana = bananaFor(s, p, f.from);
                if (banana) { f.phase = 'banana'; pushFrame(s, { kind: 'offer', coach: banana, what: 'Discarded Banana Skin', playerId: p.id }); return 'go'; }
                f.phase = 'entered';
                return 'go';
            }
            case 'banana':
                if (p.state === 'prone') {
                    // Placed Prone: no armour roll; a turnover only if he had the ball
                    popFrame(s, f);
                    if (s.ball.carrier === p.id) {
                        s.ball.carrier = null;
                        turnover(s, ctx, 'slipped on a banana skin with the ball');
                        pushFrame(s, { kind: 'bounce', from: { ...p.at! }, phase: 'start', catcherId: null, throwIn: false });
                    } else if (looseBallAt(s, p.at!)) pushFrame(s, { kind: 'bounce', from: { ...p.at! }, phase: 'start', catcherId: null, throwIn: false });
                    return 'go';
                }
                f.phase = 'entered';
                return 'go';
            case 'entered': {
                if (looseBallAt(s, f.to)) {
                    if (has(p, 'No Ball')) {            // can't take the ball: it bounces away
                        popFrame(s, f);
                        pushFrame(s, { kind: 'bounce', from: { ...f.to }, phase: 'start', catcherId: null, throwIn: false });
                        return 'go';
                    }
                    f.phase = 'pickup';
                    const act = s.stack.find((x): x is ActivationFrame => x.kind === 'activation' && x.playerId === p.id);
                    if (act?.as === 'secure') {
                        // Secure the Ball: a 2+ whatever his Agility or the markers; Sure Hands may not re-roll it, Pro or a team re-roll may
                        const r = newRoll('pickup', p, 2, handMod(s, p, weatherMod(s, 'ball')), true);   // NAF: Pouring Rain applies
                        r.secure = true;
                        pushFrame(s, r);
                        return 'go';
                    }
                    pushFrame(s, newRoll('pickup', p, p.ag, handMod(s, p, weatherMod(s, 'ball') - markers(s, f.to, enemy).length)));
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

// ── Roll (any single-die test, with rerolls) ─────────────────────────────
// Order on a failure: a skill reroll (Dodge, Sure Feet, Sure Hands, Catch) if
// it applies; otherwise the coach is offered Pro (once per activation, 3+),
// then a team reroll (Loner: 4+ or it is wasted). One reroll per roll.
// Break Tackle adds +1 (+2 at ST 5+) to a failed dodge, once per turn.
// Diving Tackle: after a successful dodge, a marking opponent with it may
// apply −2 by diving into the square being left.

const SKILL_REROLL: Partial<Record<RollTest, string>> = {
    dodge: 'Dodge', rush: 'Sure Feet', pickup: 'Sure Hands', catch: 'Catch',
};

/** Sevens Veteran: once a game, a failed pick-up or catch (passes and his own blocks are handled where they happen). */
const vetCanReroll = (p: Player, test?: RollTest) => !!p.veteran && !p.veteranUsed && (test === undefined || test === 'pickup' || test === 'catch');

/** Pro: once an activation, for the active coach's player. */
const proCanReroll = (s: MatchState, p: Player) => has(p, 'Pro') && !p.usedPro && p.team === s.active;

function rollFailed(s: MatchState, f: RollFrame, p: Player): StepResult {
    if (!f.rerolled) {
        const skill = f.swoop ? 'Swoop' : SKILL_REROLL[f.test];
        if (skill && has(p, skill) && !f.noSkillReroll && !p.usedThisTurn.includes(skill)) {
            p.usedThisTurn.push(skill);
            f.rerolled = true; f.rerollSource = skill;
            return 'go';                                // roll again
        }
        if (vetCanReroll(p, f.test)) { f.offer = 'Veteran'; f.phase = 'offer'; return 'await'; }
        if (proCanReroll(s, p)) { f.offer = 'Pro'; f.phase = 'offer'; return 'await'; }
        if (teamRerollAvailable(s, p.team)) { f.offer = 'team'; f.phase = 'offer'; return 'await'; }
    }
    s.ret = 'fail';
    popFrame(s, f);
    return 'go';
}

const Roll: Proc<RollFrame> = {
    step(s, f, ctx) {
        if (f.phase === 'offer' || (f.phase as string) === 'diving') return 'await';
        const p = P(s, f.playerId);
        const d = roll(s, ctx);
        let ok = success(d, f.target, f.mod);
        f.rolls.push(d);
        if (f.test === 'jump') s.jumpDie = d;
        // Break Tackle is only spent when it turns the dodge into a success; otherwise it's kept for a later dodge
        // this turn. Either way the roll's log line shows it was weighed.
        let bonus: { skill: string; amount: number; used: boolean } | undefined;
        if (!ok && f.test === 'dodge' && d !== 1 && has(p, 'Break Tackle') && !p.usedThisTurn.includes('Break Tackle')) {
            const amount = p.st >= 5 ? 2 : 1;
            bonus = { skill: 'Break Tackle', amount, used: d + f.mod + amount >= f.target };
            if (bonus.used) { p.usedThisTurn.push('Break Tackle'); ok = true; }
        }
        ctx.events.push({
            e: 'roll', test: f.test, player: p.id, die: d, target: f.target, mod: f.mod, ok,
            ...(f.rerollSource ? { reroll: f.rerollSource } : {}),
            ...(f.trait ? { trait: f.trait } : {}),
            ...(f.secure ? { secure: true as const } : {}),
            ...(bonus ? { bonus } : {}),
        });
        if (ok && f.test === 'dodge' && !f.dived && d !== 6 && f.divers?.length
            && !success(d, f.target, f.mod - 2 + (bonus?.used ? bonus.amount : 0))) {
            (f as { phase: string }).phase = 'diving';
            return 'await';
        }
        if (ok) { s.ret = 'pass'; popFrame(s, f); return 'go'; }
        return rollFailed(s, f, p);
    },
    legal(s, f) {
        const p = P(s, f.playerId);
        if ((f.phase as string) === 'diving')
            return { coach: other(p.team), actions: [...(f.divers ?? []).map(id => ({ t: 'divingTackle', player: id }) as Action), { t: 'divingTackle', player: null }] };
        if (f.phase !== 'offer') return null;
        return { coach: p.team, actions: [{ t: 'reroll', use: true }, { t: 'reroll', use: false }] };
    },
    handle(s, f, a, ctx) {
        const p = P(s, f.playerId);
        if (a.t === 'divingTackle') {
            f.phase = 'roll';
            f.dived = true;
            if (!a.player) { s.ret = 'pass'; popFrame(s, f); return; }
            f.mod -= 2;
            s.diver = a.player;
            // The roll already made now fails at −2: rerolls as for any failure.
            const r = rollFailed(s, f, p);
            if (r === 'go' && f.phase === 'roll' && s.stack[s.stack.length - 1] === f) return;   // skill reroll: roll again
            return;
        }
        if (a.t !== 'reroll') return;
        if (!a.use) {
            // turned one down: the next one he could use, if any
            if (f.offer === 'Veteran' && proCanReroll(s, p)) { f.offer = 'Pro'; return; }
            if ((f.offer === 'Veteran' || f.offer === 'Pro') && teamRerollAvailable(s, p.team)) { f.offer = 'team'; return; }
            s.ret = 'fail'; popFrame(s, f); return;
        }
        f.rerolled = true;
        f.phase = 'roll';
        if (f.offer === 'Veteran') {
            p.veteranUsed = true;
            ctx.events.push({ e: 'skill', player: p.id, skill: 'Veteran', detail: 'his once-a-game re-roll' });
            f.rerollSource = 'Veteran';
            return;
        }
        if (f.offer === 'Pro') {
            p.usedPro = true;
            const d = roll(s, ctx);
            ctx.events.push({ e: 'skill', player: p.id, skill: 'Pro', detail: `rolled ${d}${d >= 3 ? ' — reroll' : ' — no luck'}` });
            if (d < 3) { s.ret = 'fail'; popFrame(s, f); return; }
            f.rerollSource = 'Pro';
            return;
        }
        if (!spendTeamReroll(s, ctx, p)) { s.ret = 'fail'; popFrame(s, f); return; }
        f.rerollSource = 'team';
    },
};

// ── Injuries: armour, injury, Regeneration, apothecary ──────────────────

export function injuryResult(p: Player, total: number): 'stunned' | 'ko' | 'cas' {
    const stunty = has(p, 'Stunty');
    let r: 'stunned' | 'ko' | 'cas' =
        stunty ? (total <= 6 ? 'stunned' : total <= 8 ? 'ko' : 'cas')
               : (total <= 7 ? 'stunned' : total <= 9 ? 'ko' : 'cas');
    if (r === 'ko' && has(p, 'Thick Skull') && total === (stunty ? 7 : 8)) r = 'stunned';
    return r;
}

/** Decay: +1 to every Casualty Roll made against him (Sevens makes none, so it does nothing there). */
const decay = (p: Player) => (has(p, 'Decay') ? 1 : 0);

/**
 * How bad a casualty is. Sevens reads it off the injury roll (no Casualty Roll); Classic rolls a D16
 * (a Stunty player's 9 is Badly Hurt without a roll).
 */
function casualtyFor(s: MatchState, ctx: Ctx, p: Player, total: number): { result: Casualty; die?: number; decay?: true } {
    const stunty = has(p, 'Stunty');
    if (rulesOf(s).injury === 'sevens') {
        const base = stunty ? 9 : 10;
        return { result: total <= base + (stunty ? 1 : 0) ? 'bh' : total === base + (stunty ? 2 : 1) ? 'sh' : 'dead' };
    }
    if (stunty && total === 9) return { result: 'bh' };
    const die = roll(s, ctx, 16);
    return { result: casualtyD16(die + decay(p)), die, ...(decay(p) ? { decay: true as const } : {}) };
}
/**
 * Masters of Undeath: once a game, an opponent with ST 4 or less (not Stunty) who is Dead for good comes back as one
 * of the team's Linemen, in its Reserves box, for the rest of the match.
 */
function raiseTheDead(s: MatchState, ctx: Ctx, victim: Player, by?: string) {
    if (victim.casualty !== 'dead' || has(victim, 'Stunty') || victim.raised) return;
    const c: Coach = victim.team === 'home' ? 'away' : 'home';
    // Plague Ridden: once a game too, an opponent his Block killed (not a Big Guy, nor one with Decay or Regeneration)
    const killer = by ? s.players[by] : undefined;
    const plague = killer?.team === c && has(killer, 'Plague Ridden') && !s.plagueUsed?.[c]
        && !isBigGuy(s, victim) && !has(victim, 'Decay') && !has(victim, 'Regeneration') ? s.teams[c].plagueAs : undefined;
    const undead = victim.st <= 4 && !s.undeathUsed?.[c] ? s.teams[c].raiseAs : undefined;
    const as = undead ?? plague;
    if (!as) return;
    if (undead) (s.undeathUsed ??= {})[c] = true; else (s.plagueUsed ??= {})[c] = true;
    let n = Object.values(s.players).filter(p => p.team === c).length + 1;
    while (s.players[`${c[0]}${n}`]) n++;
    const id = `${c[0]}${n}`;
    s.players[id] = {
        id, team: c, name: `${victim.name} (risen)`, position: as.position, ma: as.ma, st: as.st, ag: as.ag, pa: as.pa, av: as.av, skills: [...as.skills],
        at: null, state: 'reserve', slot: null, acted: false, moveUsed: 0, stunnedThisTurn: false, usedThisTurn: [], distracted: false, usedPro: false,
        playedThisDrive: false, raised: victim.id,
    };
    ctx.events.push({ e: 'raised', player: id, from: victim.id, ...(undead ? {} : { plague: true as const }) });
}
export const casualtyD16 = (d: number): Casualty => (d <= 8 ? 'bh' : d <= 10 ? 'sh' : d <= 12 ? 'si' : d <= 14 ? 'li' : 'dead');
const CAS_ORDER: Casualty[] = ['bh', 'sh', 'si', 'li', 'dead'];

/**
 * Apply an injury result. Callers must already have popped their own frame:
 * this may push an apothecary prompt for the player's coach. `total` is the injury roll (with modifiers).
 */
function applyInjury(s: MatchState, ctx: Ctx, p: Player, r: 'stunned' | 'ko' | 'cas', crowd: boolean, total = 10,
    opts: { badly?: boolean; by?: string } = {}) {
    if (s.ball.carrier === p.id && r !== 'stunned') s.ball.carrier = null;
    if (r === 'stunned') {
        if (crowd) { p.at = null; p.state = 'reserve'; }
        else { p.state = 'stunned'; p.stunnedThisTurn = true; }
        return;
    }
    const at = p.at ? { ...p.at } : null;
    p.at = null; p.state = r;
    if (r === 'cas' && p.frog) {
        // a Frog's casualty is always Badly Hurt, and no apothecary will touch him
        p.casualty = 'bh';
        ctx.events.push({ e: 'casualty', player: p.id, result: 'bh' });
        return;
    }
    if (p.frog) return;
    if (r === 'cas' && has(p, 'Regeneration')) {
        let d = roll(s, ctx);
        ctx.events.push({ e: 'regeneration', player: p.id, die: d, ok: d >= 4 });
        // Mortuary Assistant / Plague Doctor: once a game, a failed Regeneration roll again
        const X = s.extras?.[p.team];
        if (d < 4 && X && (X.mortuary || X.plagueDoctor)) {
            const who = X.mortuary ? 'Mortuary Assistant' : 'Plague Doctor';
            if (X.mortuary) X.mortuary = false; else X.plagueDoctor = false;
            ctx.events.push({ e: 'inducement', coach: p.team, what: who, detail: `${p.name}'s Regeneration is tried again.`, player: p.id, good: true });
            d = roll(s, ctx);
            ctx.events.push({ e: 'regeneration', player: p.id, die: d, ok: d >= 4 });
        }
        if (d >= 4) { p.state = 'reserve'; return; }
    }
    if (r === 'cas') {
        const c: ReturnType<typeof casualtyFor> = opts.badly ? { result: 'bh' } : casualtyFor(s, ctx, p, total);
        p.casualty = c.result;
        ctx.events.push({ e: 'casualty', player: p.id, result: c.result, ...(c.die ? { die: c.die } : {}), ...(c.decay ? { decay: true } : {}) });
    }
    if (apothecariesLeft(s, p.team) > 0)
        pushFrame(s, { kind: 'apothecary', playerId: p.id, result: r, ...(rulesOf(s).apothecary === 'standard' ? { at, crowd } : {}), ...(opts.by ? { by: opts.by } : {}) });
    else raiseTheDead(s, ctx, p, opts.by);
}

const Apothecary: Proc<ApothecaryFrame> = {
    step: () => 'await',
    legal: (s, f) => ({ coach: P(s, f.playerId).team, actions: [{ t: 'apothecary', use: true }, { t: 'apothecary', use: false }] }),
    handle(s, f, a, ctx) {
        if (a.t !== 'apothecary') return;
        const p = P(s, f.playerId);
        popFrame(s, f);
        if (!a.use) { raiseTheDead(s, ctx, p, f.by); return; }
        const who = spendApothecary(s, p.team);
        if (who) ctx.events.push({ e: 'inducement', coach: p.team, what: who[0]!.toUpperCase() + who.slice(1), detail: `sees to ${p.name}.`, player: p.id, good: true });
        if (rulesOf(s).apothecary === 'reserves') {
            // Sevens: patched up, back to the reserves.
            p.state = 'reserve'; delete p.casualty;
            ctx.events.push({ e: 'apothecary', player: p.id, result: f.result });
            return;
        }
        if (f.result === 'ko') {
            // Classic: a KO'd player is Stunned where he fell (the crowd's victims go to the reserves).
            if (f.at && !f.crowd && !playerAt(s, f.at)) { p.at = { ...f.at }; p.state = 'stunned'; p.stunnedThisTurn = true; }
            else p.state = 'reserve';
            ctx.events.push({ e: 'apothecary', player: p.id, result: 'ko', now: p.state === 'stunned' ? 'stunned' : 'reserve' });
            return;
        }
        // Classic casualty: a second Casualty Roll, the better of the two kept; Badly Hurt goes to the reserves.
        const first = p.casualty ?? 'bh';
        let best = first, die: number | undefined, second: Casualty | undefined;
        if (best !== 'bh') {
            die = roll(s, ctx, 16);
            second = casualtyD16(die + decay(p));
            if (CAS_ORDER.indexOf(second) < CAS_ORDER.indexOf(best)) best = second;
        }
        p.casualty = best;
        if (best === 'bh') { p.state = 'reserve'; delete p.casualty; }
        ctx.events.push({ e: 'apothecary', player: p.id, result: 'cas', ...(die ? { die, first, second } : {}), now: best === 'bh' ? 'reserve' : best });
        raiseTheDead(s, ctx, p, f.by);
    },
};

/**
 * Armour roll and, if broken, injury roll. Reports doubles on each pair (fouls: the referee).
 * `reroll`: a skill that may re-roll a failed armour roll (Lone Fouler); only the dice that stand count for doubles.
 */
type Hurt = { doubles: boolean; armourDoubles: boolean; broken: boolean; result: 'stunned' | 'ko' | 'cas' | null; total: number };
function armourAndInjury(
    s: MatchState, ctx: Ctx, p: Player,
    opts: { bonus?: number; base?: number; crowd?: boolean; reroll?: { player: string; skill: string }; claws?: string } = {},
): Hurt {
    let bonus = opts.bonus ?? 0;
    // Iron Hard Skin: no modifiers of the opposition's on his Armour roll (assists, Dirty Player, Mighty Blow…), no Claws
    const ihs = has(p, 'Iron Hard Skin');
    const base = ihs ? 0 : opts.base ?? 0;
    const claws = !!opts.claws && !ihs;
    // a +1 that can go either way goes on armour only when it makes the difference
    const onArmour = (t: number) => (!ihs && bonus && t + base < p.av && t + base + bonus >= p.av ? bonus : 0);
    // Claws: a natural 8+ breaks armour, whatever its value
    const breaks = (t: number, extra: number) => t + base + extra >= p.av || (claws && t >= 8);
    let a1 = roll(s, ctx), a2 = roll(s, ctx);
    let armourBonus = onArmour(a1 + a2);
    let broken = breaks(a1 + a2, armourBonus);
    if (!broken && opts.reroll) {
        ctx.events.push({ e: 'armour', player: p.id, dice: [a1, a2], mod: base, broken });
        ctx.events.push({ e: 'skill', player: opts.reroll.player, skill: opts.reroll.skill, detail: 're-rolls the armour roll' });
        a1 = roll(s, ctx); a2 = roll(s, ctx);
        armourBonus = onArmour(a1 + a2);
        broken = breaks(a1 + a2, armourBonus);
    }
    if (claws && broken && a1 + a2 + base + armourBonus < p.av) ctx.events.push({ e: 'skill', player: opts.claws!, skill: 'Claws', detail: `${a1 + a2} breaks AV ${p.av}+` });
    if (ihs && ((opts.base ?? 0) !== 0 || opts.bonus || opts.claws)) ctx.events.push({ e: 'skill', player: p.id, skill: 'Iron Hard Skin', detail: 'no modifiers on his armour' });
    if (armourBonus) bonus = 0;
    ctx.events.push({ e: 'armour', player: p.id, dice: [a1, a2], mod: base + armourBonus, broken });
    const armourDoubles = a1 === a2;
    if (!broken) return { doubles: armourDoubles, armourDoubles, broken, result: null, total: 0 };
    const i1 = roll(s, ctx), i2 = roll(s, ctx);
    const total = i1 + i2 + bonus;
    const result = injuryResult(p, total);
    ctx.events.push({ e: 'injury', player: p.id, dice: [i1, i2], mod: bonus, result, ...(p.at ? { at: { ...p.at } } : {}) });
    return { doubles: armourDoubles || i1 === i2, armourDoubles, broken, result, total };
}

/** A Ball & Chain player who goes down, or is Placed Prone: straight to an Injury Roll, Stunned counting as KO'd. */
function chainInjury(s: MatchState, ctx: Ctx, p: Player, bonus = 0): Hurt {
    const i1 = roll(s, ctx), i2 = roll(s, ctx), total = i1 + i2 + bonus;
    const rolled = injuryResult(p, total), result = rolled === 'stunned' ? 'ko' : rolled;
    ctx.events.push({ e: 'injury', player: p.id, dice: [i1, i2], mod: bonus, result, ...(p.at ? { at: { ...p.at } } : {}) });
    return { doubles: false, armourDoubles: false, broken: true, result, total };
}
/** Placed Prone: nothing more, unless he swings a Ball & Chain. */
function placedProne(s: MatchState, ctx: Ctx, p: Player) {
    if (!has(p, 'Ball & Chain')) return;
    const h = chainInjury(s, ctx, p);
    applyInjury(s, ctx, p, h.result!, false, h.total);
}

const KnockDown: Proc<KnockDownFrame> = {
    step(s, f, ctx) {
        const p = P(s, f.playerId);
        // Steady Footing: knocked down or falling over in his own activation, a 6 keeps him on his feet (no turnover)
        if (f.phase === 'start' && !f.steady && !f.foul && !f.blast && has(p, 'Steady Footing')
            && s.stack.some(x => x.kind === 'activation' && x.playerId === p.id)) {
            f.steady = true; f.phase = 'steadyRoll';
            const r = newRoll('trait', p, 6, 0);
            r.trait = 'Steady Footing';
            pushFrame(s, r);
            return 'go';
        }
        if (f.phase === 'steadyRoll') {
            if (takeRet(s) === 'pass') {
                popFrame(s, f);
                if (f.fell) p.moveUsed += f.fell.squares;
                ctx.events.push({ e: 'skill', player: p.id, skill: 'Steady Footing', detail: 'he keeps his feet' });
                return 'go';
            }
            f.phase = 'start';
        }
        if (f.phase === 'safeHands' || f.phase === 'sabotage') return 'await';
        // Safe Pair of Hands: going down with the ball, he may first put it in an empty square beside him (no bounce)
        if (!f.safeHands && !f.foul && !f.blast && s.ball.carrier === p.id && has(p, 'Safe Pair of Hands') && !has(p, 'My Ball') && safeSquares(s, p).length) {
            f.safeHands = 'ask'; f.phase = 'safeHands';
            return 'await';
        }
        const by = f.byId ? P(s, f.byId) : null;
        // Saboteur: floored by an opponent's Block, before the armour roll he may try to set his weapon off
        if (!f.sabotage && !f.foul && !f.blast && by && by.team === s.active && by.team !== p.team && isStanding(by) && learnt(s, p, 'Saboteur')) {
            f.sabotage = 'ask'; f.phase = 'sabotage';
            return 'await';
        }
        const square = { ...p.at! };
        const hadBall = s.ball.carrier === p.id;
        if (!f.foul && !f.blast) {
            p.state = 'prone';
            ctx.events.push({ e: 'knockedDown', player: p.id, by: f.flight ?? f.byId, at: square });
        }
        if (hadBall) { s.ball.carrier = null; s.ball.at = square; }
        if (f.sabotage === 'bang' && by) {
            // it goes off: the blocker is Knocked Down too (a turnover only if he had the ball), and he is Knocked Out himself
            popFrame(s, f);
            if (hadBall) pushFrame(s, { kind: 'bounce', from: square, phase: 'start', catcherId: null, throwIn: false });
            pushFrame(s, { kind: 'knockDown', playerId: by.id, byId: null, phase: 'start', quiet: s.ball.carrier !== by.id });
            applyInjury(s, ctx, p, 'ko', false);
            return 'go';
        }
        // +1 that may go on armour or injury: Mighty Blow on a block, Dirty Player on a foul, Arm Bar on a fall when dodging.
        const bonus = by && has(by, f.foul ? 'Dirty Player' : 'Mighty Blow') ? 1 : f.armBar || f.flight ? 1 : 0;
        if (f.flight) ctx.events.push({ e: 'skill', player: f.flight, skill: 'Lethal Flight' });
        if (f.armBar) ctx.events.push({ e: 'skill', player: f.armBar, skill: 'Arm Bar' });
        const reroll = f.loneFouler && by ? { player: by.id, skill: 'Lone Fouler' } : undefined;
        // Claws: only for the player throwing the block
        const claws = !f.foul && by && by.team === s.active && has(by, 'Claws') ? by.id : undefined;
        // a Chainsaw does its own damage when its owner goes down: +3 to his Armour roll
        const saw = !f.foul && !f.blast && has(p, 'Chainsaw') ? 3 : 0;
        const { doubles, armourDoubles, broken, result, total } = !f.foul && !f.blast && has(p, 'Ball & Chain') ? chainInjury(s, ctx, p, bonus)
            : armourAndInjury(s, ctx, p, { bonus, base: (f.armourMod ?? 0) + saw, reroll, claws });
        popFrame(s, f);
        if (p.team === s.active && !f.quiet && !f.foul && !f.blast) turnover(s, ctx, f.fell?.reason ?? 'player knocked down');
        if (hadBall) pushFrame(s, { kind: 'bounce', from: square, phase: 'start', catcherId: null, throwIn: false });
        // Sneaky Git: doubles on an armour roll that doesn't break armour don't catch the referee's eye.
        const sneaky = !!by && f.foul && doubles && armourDoubles && !broken && has(by, 'Sneaky Git');
        if (sneaky) ctx.events.push({ e: 'skill', player: by!.id, skill: 'Sneaky Git', detail: 'the referee looks the other way' });
        if (f.foul && by && by.at && refSees(s, ctx, by, doubles && !sneaky, broken)) {
            // The referee spots it. v1: off he goes. Current rules: he may Argue the Call, then try a Bribe.
            if (rulesOf(s).argue) pushFrame(s, { kind: 'sentOff', playerId: by.id, phase: 'argue' });
            else sendOff(s, ctx, by);
        }
        innovates(s, ctx, f.special, p, result);
        if (result) applyInjury(s, ctx, p, result, false, total, by && !f.foul ? { by: by.id } : {});
        return 'go';
    },
    legal(s, f) {
        const p = P(s, f.playerId);
        if (f.phase === 'sabotage') return { coach: p.team, actions: [{ t: 'saboteur', use: true }, { t: 'saboteur', use: false }] };
        if (f.phase !== 'safeHands') return null;
        return { coach: p.team, actions: safeSquares(s, p).map(to => ({ t: 'safeHands', to }) as Action) };
    },
    handle(s, f, a, ctx) {
        if (a.t === 'saboteur') {
            f.phase = 'start'; f.sabotage = 'done';
            if (!a.use) return;
            const d = roll(s, ctx);
            if (d >= 4) f.sabotage = 'bang';
            ctx.events.push({ e: 'skill', player: f.playerId, skill: 'Saboteur', detail: `rolled ${d}: ${d >= 4 ? 'it goes off! Both go down, and he is Knocked Out' : 'nothing happens'}` });
            return;
        }
        if (a.t !== 'safeHands') return;
        const p = P(s, f.playerId);
        s.ball = { at: { ...a.to }, carrier: null };
        f.safeHands = 'done'; f.phase = 'start';
        ctx.events.push({ e: 'skill', player: p.id, skill: 'Safe Pair of Hands', detail: `puts the ball down at (${a.to.x},${a.to.y})` });
    },
};

export const OnTheBall: Proc<OnTheBallFrame> = {
    step(s, f, ctx) {
        if (f.playerId) {
            const p = P(s, f.playerId);
            // he fell (it ends for everyone), or has no squares left
            if (p.state !== 'standing' || !p.at) { endOtb(s, f, true); return 'go'; }
            if (f.left <= 0) { endOtb(s, f, f.context === 'kick'); return 'go'; }
            return 'await';
        }
        if (!onTheBallPlayers(s, f.team, f.context, f.used).length) { popFrame(s, f); return 'go'; }
        return 'await';
    },
    legal(s, f) {
        if (!f.playerId)
            return { coach: f.team, actions: [...onTheBallPlayers(s, f.team, f.context, f.used).map(p => ({ t: 'otb', player: p.id }) as Action), { t: 'otb', player: null }] };
        return { coach: f.team, actions: [...otbSquares(s, f).map(to => ({ t: 'otbStep', to }) as Action), { t: 'otbStop' }] };
    },
    handle(s, f, a, ctx) {
        if (a.t === 'otb') {
            if (!a.player) { popFrame(s, f); return; }
            const p = P(s, a.player);
            f.playerId = p.id; f.used.push(p.id); f.saved = p.moveUsed; p.moveUsed = 0;
            f.left = Math.min(3, p.ma);                                     // no Rush
            ctx.events.push({ e: 'skill', player: p.id, skill: 'On the Ball', detail: f.context === 'kick' ? 'moves before the ball lands' : 'moves before the pass' });
            return;
        }
        if (a.t === 'otbStop') { endOtb(s, f, f.context === 'kick'); return; }
        if (a.t === 'otbStep' && f.playerId) {
            const p = P(s, f.playerId);
            f.left -= 1;
            pushFrame(s, { kind: 'step', playerId: p.id, from: { ...p.at! }, to: a.to, phase: 'start', needDodge: false, otb: true });
        }
    },
};

/** His move is over: his movement as it was; at kick-off (one player) or after a fall, On the Ball is over too. */
function endOtb(s: MatchState, f: OnTheBallFrame, all: boolean) {
    const p = f.playerId ? s.players[f.playerId] : undefined;
    if (p && f.saved !== undefined) p.moveUsed = f.saved;
    f.playerId = null; f.saved = undefined; f.left = 0;
    if (all) popFrame(s, f);
}

/** Where the On the Ball player may step: an empty square (not the ball's, not across into their half at kick-off). */
function otbSquares(s: MatchState, f: OnTheBallFrame): Sq[] {
    const p = P(s, f.playerId!);
    return neighbours(s, p.at!).filter(q => !playerAt(s, q)
        && !(f.ball && sqEq(q, f.ball)) && !(f.context === 'kick' && f.kicker && !kickOk(s, f.kicker, q)));
}

/** Safe Pair of Hands: the empty squares beside him where he may put the ball down. */
function safeSquares(s: MatchState, p: Player): Sq[] {
    return neighbours(s, p.at!).filter(q => !playerAt(s, q));
}

/**
 * Does the referee send the fouler off? Doubles, as always (unless Sneaky Git); and against a team with the Prayer
 * "Under Scrutiny", any foul that breaks armour; and with a Biased Referee hired by the other side, a D6 5+ after any
 * foul (Close Scrutiny). Never on a Grudge Match foul.
 */
function refSees(s: MatchState, ctx: Ctx, by: Player, doubles: boolean, broken: boolean): boolean {
    const act = s.stack.find((x): x is ActivationFrame => x.kind === 'activation' && x.playerId === by.id);
    if (act?.dm === 'Grudge Match') {
        if (doubles || broken) ctx.events.push({ e: 'inducement', coach: by.team, what: 'Grudge Match', detail: 'the referee looks the other way.', player: by.id, good: true });
        return false;
    }
    if (doubles) return true;
    const them = other(by.team);
    if (broken && prayer(s, them, 'Under Scrutiny')) {
        ctx.events.push({ e: 'inducement', coach: them, what: 'Prayer: Under Scrutiny', detail: `the referee was watching ${by.name}.`, player: by.id, good: true });
        return true;
    }
    if (s.extras?.[them]?.biasedRef) {
        const d = roll(s, ctx);
        ctx.events.push({ e: 'inducement', coach: them, what: 'Biased Referee: Close Scrutiny', detail: `rolled ${d}: ${d >= 5 ? `he sends ${by.name} off!` : 'he lets it go.'}`, player: by.id, good: d >= 5 });
        return d >= 5;
    }
    return false;
}

/** The fouler leaves the pitch and the turn ends (a ball he carried bounces from his square). */
function sendOff(s: MatchState, ctx: Ctx, by: Player) {
    const at = { ...by.at! };
    const carried = s.ball.carrier === by.id;
    by.at = null; by.state = 'sentOff';
    ctx.events.push({ e: 'sentOff', player: by.id });
    turnover(s, ctx, 'the referee spotted the foul');
    if (carried) { s.ball = { at, carrier: null }; pushFrame(s, { kind: 'bounce', from: at, phase: 'start', catcherId: null, throwIn: false }); }
}

/** End of a drive: the Secret Weapon is sent off (no turnover — the drive is over). */
export function secretWeaponOff(ctx: Ctx, p: Player) {
    p.at = null; p.state = 'sentOff';
    ctx.events.push({ e: 'sentOff', player: p.id, secretWeapon: true });
}

/**
 * Argue the Call (D6: Sevens 5+, Classic 6, and in Classic a 1 stops the team arguing for the rest of the game):
 * success keeps him on the pitch but the turn still ends. Then, if still sent off, a Bribe (D6 2+): he stays and
 * there is no turnover; on a 1 the referee keeps the Bribe.
 */
const SentOff: Proc<SentOffFrame> = {
    step(s, f, ctx) {
        const p = P(s, f.playerId);
        if (f.secretWeapon) {
            if (s.bribes?.[p.team]) return 'await';
            popFrame(s, f); secretWeaponOff(ctx, p); return 'go';
        }
        if (f.phase === 'argue' && s.noArguing?.[p.team]) f.phase = 'bribe';
        if (f.phase === 'bribe' && !(s.bribes?.[p.team] ?? 0)) { popFrame(s, f); sendOff(s, ctx, p); return 'go'; }
        return 'await';
    },
    legal(s, f) {
        const p = P(s, f.playerId);
        if (f.phase === 'argue') return { coach: p.team, actions: [{ t: 'argue', use: true }, { t: 'argue', use: false }] };
        return { coach: p.team, actions: [{ t: 'bribe', use: true }, { t: 'bribe', use: false }] };
    },
    handle(s, f, a, ctx) {
        const p = P(s, f.playerId);
        const A = rulesOf(s).argue!;
        if (a.t === 'argue') {
            if (a.use) {
                let d = roll(s, ctx);
                if (d === 1 && hasRule(s, p.team, 'Bribery and Corruption') && !s.corruptionUsed?.[p.team]) {
                    // once a game, a team with friends in high places gets to argue that 1 again
                    s.corruptionUsed = { home: s.corruptionUsed?.home ?? false, away: s.corruptionUsed?.away ?? false, [p.team]: true };
                    ctx.events.push({ e: 'argue', player: p.id, die: d, ok: false, banned: false });
                    ctx.events.push({ e: 'skill', player: p.id, skill: 'Bribery and Corruption', detail: 're-rolls the 1' });
                    d = roll(s, ctx);
                }
                // Friends with the Ref (a Prayer): 5 or 6 works; a Biased Referee of their own: +1 (a 1 is still a 1)
                const from = prayer(s, p.team, 'Friends with the Ref') ? Math.min(A.from, 5) : A.from;
                const mod = s.extras?.[p.team]?.biasedRef ? 1 : 0;
                const ok = d !== 1 && d + mod >= from, banned = A.banOnOne && d === 1;
                if (banned) s.noArguing = { home: s.noArguing?.home ?? false, away: s.noArguing?.away ?? false, [p.team]: true };
                ctx.events.push({ e: 'argue', player: p.id, die: d, ok, banned });
                if (ok) { popFrame(s, f); turnover(s, ctx, 'the referee spotted the foul'); return; }
            }
            f.phase = 'bribe';
            return;
        }
        if (a.t !== 'bribe') return;
        popFrame(s, f);
        if (a.use && (s.bribes?.[p.team] ?? 0) > 0) {
            const d = roll(s, ctx);
            const ok = d >= 2;
            s.bribes![p.team] -= 1;                                    // spent either way (on a 1 the referee keeps it)
            ctx.events.push({ e: 'bribe', player: p.id, die: d, ok, ...(f.secretWeapon ? { secretWeapon: true } : {}) });
            if (ok) return;                                            // a Secret Weapon stays in the reserves for the next drive
        }
        if (f.secretWeapon) secretWeaponOff(ctx, p);
        else sendOff(s, ctx, p);
    },
};

// ── Ball: bounce, throw-in, catch ───────────────────────────────────────

function throwInLanding(s: MatchState, ctx: Ctx, exit: Sq): Sq {
    // `exit` is the last on-pitch square. Throw towards the pitch: d6 picks
    // one of three directions, 2D6 the distance (Sevens D6+2); repeat if it leaves again.
    let from = exit;
    for (let guard = 0; guard < 20; guard++) {
        const inward: Sq =
            from.x === 0 ? { x: 1, y: 0 } : from.x === rulesOf(s).cols - 1 ? { x: -1, y: 0 }
            : from.y === 0 ? { x: 0, y: 1 } : { x: 0, y: -1 };
        const side = inward.x === 0 ? { x: 1, y: 0 } : { x: 0, y: 1 };
        const d = roll(s, ctx);
        const dir = d <= 2 ? { x: inward.x - side.x, y: inward.y - side.y }
                  : d <= 4 ? inward : { x: inward.x + side.x, y: inward.y + side.y };
        const dist = rulesOf(s).throwIn === 'd6+2' ? roll(s, ctx) + 2 : roll(s, ctx) + roll(s, ctx);
        let at = from;
        let out = false;
        for (let i = 0; i < dist; i++) {
            const nx = { x: at.x + dir.x, y: at.y + dir.y };
            if (!onPitch(s, nx)) { out = true; break; }
            at = nx;
        }
        ctx.events.push({ e: 'throwIn', from, to: at });
        if (!out) return at;
        from = at;
    }
    return from;
}

const canCatch = (p: Player) => isStanding(p) && !has(p, 'No Ball');

function arrive(s: MatchState, ctx: Ctx, f: BounceFrame, to: Sq, catchMod = 0): StepResult {
    s.ball.at = { ...to };
    s.ball.carrier = null;
    const occ = playerAt(s, to);
    if (occ && canCatch(occ)) {
        f.phase = 'catch';
        f.catcherId = occ.id;
        f.from = { ...to };
        // Set Piece: the receiver ignores his Agility, a 2+ catch
        pushFrame(s, newRoll('catch', occ, f.setPiece && occ.team === s.active ? 2 : occ.ag, catchMod + armsMod(s, occ) + weatherMod(s, 'ball') - markedMod(s, occ, to) - disturbance(s, occ)));
        f.setPiece = false;
        return 'go';
    }
    if (occ) { f.from = { ...to }; f.throwIn = false; return 'go'; }   // bounces off a prone player (or a No Ball one)
    ctx.events.push({ e: 'ballLands', at: { ...to } });
    popFrame(s, f);
    return 'go';
}

/** Diving Catch: a ball landing in an empty square beside him (pass, throw-in, kick-off): he tries the catch from where he is. */
function divingCatch(s: MatchState, ctx: Ctx, f: BounceFrame, at: Sq): boolean {
    if (!onPitch(s, at) || playerAt(s, at)) return false;
    const dc = Object.values(s.players).find(p => p.at && has(p, 'Diving Catch') && canCatch(p) && !p.distracted && adjacent(p.at, at));
    if (!dc) return false;
    ctx.events.push({ e: 'skill', player: dc.id, skill: 'Diving Catch' });
    s.ball = { at: { ...dc.at! }, carrier: null };
    f.phase = 'catch'; f.catcherId = dc.id; f.from = { ...dc.at! }; f.throwIn = false;
    pushFrame(s, newRoll('catch', dc, dc.ag, armsMod(s, dc) + weatherMod(s, 'ball') - markedMod(s, dc, dc.at!) - disturbance(s, dc)));
    return true;
}
function throwIn(s: MatchState, ctx: Ctx, f: BounceFrame, exit: Sq): StepResult {
    const to = throwInLanding(s, ctx, exit);
    if (divingCatch(s, ctx, f, to)) return 'go';
    return arrive(s, ctx, f, to);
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
        if (f.phase === 'land') {          // a pass, hand-off or kick arriving: caught here, or it hits the ground and bounces
            f.phase = 'start';
            const occ = playerAt(s, f.from);
            if (occ && canCatch(occ)) return arrive(s, ctx, f, f.from, (f.catchMod ?? 0) + (f.aimed && has(occ, 'Diving Catch') ? 1 : 0));
            if (f.dc && divingCatch(s, ctx, f, f.from)) return 'go';
            s.ball = { at: { ...f.from }, carrier: null };
            return 'go';
        }
        if (f.throwIn) {
            f.throwIn = false;
            return throwIn(s, ctx, f, f.from);
        }
        const d = roll(s, ctx, 8);
        const dir = DIRS[d - 1]!;
        const to = { x: f.from.x + dir.x, y: f.from.y + dir.y };
        ctx.events.push({ e: 'ballBounce', from: f.from, to, die: d });
        if (f.kickoff && (!onPitch(s, to) || !kickTargetOk(s, f.kickoff, to))) {     // a kicked ball leaving play: touchback
            popFrame(s, f);
            s.ball = { at: null, carrier: null };
            s.ret = 'touchback';
            return 'go';
        }
        if (!onPitch(s, to)) return throwIn(s, ctx, f, f.from);
        return arrive(s, ctx, f, to);
    },
    legal: () => null,
    handle: () => {},
};

// ── Block ────────────────────────────────────────────────────────────────
// Skills: Block, Dodge/Tackle (Stumble), Wrestle (Both Down → both placed
// prone, no armour, no turnover), Juggernaut (blitzing: Both Down counts as
// Push; cancels Fend, Stand Firm, Wrestle), Stand Firm (not pushed), Fend (no
// follow-up), Frenzy (must follow up; second block if the target is still on
// his feet), Strip Ball (Push / Stumble on the carrier drops the ball),
// Dauntless, Mighty Blow. Stab and Projectile Vomit replace the dice.

const FACES: BlockFace[] = ['ATT_DOWN', 'BOTH_DOWN', 'PUSH', 'PUSH', 'STUMBLE', 'POW'];

/** Someone goes down where he stands without being knocked over (Stab, Vomit): drop the ball, maybe a turnover. */
function hurtInPlace(s: MatchState, ctx: Ctx, p: Player, { result, total }: Hurt, by?: string) {
    if (!result) return;
    const at = { ...p.at! };
    const hadBall = s.ball.carrier === p.id;
    if (hadBall) s.ball = { at, carrier: null };
    if (p.team === s.active) turnover(s, ctx, `${p.name} went down`);
    if (hadBall) pushFrame(s, { kind: 'bounce', from: at, phase: 'start', catcherId: null, throwIn: false });
    innovates(s, ctx, by, p, result);
    applyInjury(s, ctx, p, result, false, total);
}

const Block: Proc<BlockFrame> = {
    step(s, f, ctx) {
        const att = P(s, f.attId), def = P(s, f.defId);
        const juggernaut = f.blitz && has(att, 'Juggernaut');
        switch (f.phase) {
            case 'pay':            // a blitz pays one square of movement for the block
                if (att.moveUsed >= att.ma) { f.phase = 'paid'; pushFrame(s, newRoll('rush', att, 2, (s.rules ?? 1) >= 4 ? rushMod(s, att) : weatherMod(s, 'rush'))); }
                else { att.moveUsed += 1; f.phase = 'roll'; }
                return 'go';
            case 'dumpOff':
            case 'trick': return 'await';
            case 'trickBall':
                // Trickster put him on the ball: his try at picking it up is made (a miss is no turnover)
                f.phase = 'roll';
                if (takeRet(s) === 'pass') { s.ball.carrier = def.id; ctx.events.push({ e: 'pickUp', player: def.id }); }
                else pushFrame(s, { kind: 'bounce', from: { ...def.at! }, phase: 'start', catcherId: null, throwIn: false });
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
                // Multiple Block: both blocks are resolved in full, unless he's no longer on his feet for the second
                if (f.multi && (!att.at || !isStanding(att) || !def.at || !isStanding(def))) { popFrame(s, f); return 'go'; }
                // Trickster: before anything is rolled, he may be somewhere else beside his attacker
                if (!f.trickAsked && !f.chain && has(def, 'Trickster') && isStanding(def) && !def.distracted && trickSquares(s, att).length) {
                    f.trickAsked = true; f.phase = 'trick';
                    return 'await';
                }
                // Dump-off: right before the block (or Stab, Vomit, Breathe Fire) is resolved, a Quick Pass from the target
                if (!f.dumpChecked && !f.second && has(def, 'Dump-off') && s.ball.carrier === def.id && isStanding(def) && !def.distracted && def.team !== att.team
                    && def.pa !== null && dumpOffTargets(s, def).length) {
                    f.dumpChecked = true;
                    f.phase = 'dumpOff';
                    return 'await';
                }
                if (has(def, 'Foul Appearance') && !f.faChecked && !f.chain) {
                    // before any dice: a D6, and on a 1 he can't bring himself to do it — the action and his activation end
                    f.faChecked = true;
                    const d = roll(s, ctx);
                    ctx.events.push({ e: 'skill', player: def.id, skill: 'Foul Appearance', detail: d === 1 ? `${att.name} rolled 1 and recoils` : `${att.name} rolled ${d} and steels himself` });
                    if (d === 1) {
                        popFrame(s, f);
                        const act = s.stack[s.stack.length - 1];
                        if (act?.kind === 'activation') { act.blockDone = true; act.done = true; }
                        return 'go';
                    }
                }
                if (f.stab) {
                    popFrame(s, f);
                    ctx.events.push({ e: 'stab', player: att.id, target: def.id });
                    hurtInPlace(s, ctx, def, armourAndInjury(s, ctx, def), att.id);
                    return 'go';
                }
                if (f.gaze || f.chomp) {
                    popFrame(s, f);
                    const d = roll(s, ctx), ok = d >= 3;
                    ctx.events.push({ e: f.gaze ? 'gaze' : 'chomp', player: att.id, target: def.id, die: d, ok });
                    if (ok && f.gaze) def.distracted = true;
                    if (ok && f.chomp) def.chomped = [...(def.chomped ?? []), att.id];
                    return 'go';
                }
                if (f.saw) {
                    popFrame(s, f);
                    const d = roll(s, ctx);
                    ctx.events.push({ e: 'saw', player: att.id, target: def.id, die: d, ok: d >= 2 });
                    if (d === 1) pushFrame(s, { kind: 'knockDown', playerId: att.id, byId: null, phase: 'start' });      // kick-back
                    else hurtInPlace(s, ctx, def, armourAndInjury(s, ctx, def, { base: 3 }), att.id);
                    return 'go';
                }
                if (f.breathe) {
                    popFrame(s, f);
                    const d = roll(s, ctx), mod = def.st >= 5 ? -1 : 0, total = d + mod;
                    const result = d === 6 ? 'down' : total <= 1 ? 'self' : total <= 3 ? 'none' : 'prone';
                    ctx.events.push({ e: 'breathe', player: att.id, target: def.id, die: d, mod, result });
                    if (result === 'self') pushFrame(s, { kind: 'knockDown', playerId: att.id, byId: null, phase: 'start' });
                    else if (result === 'down') pushFrame(s, { kind: 'knockDown', playerId: def.id, byId: null, phase: 'start', special: att.id });
                    else if (result === 'prone') {
                        // Placed Prone: no armour roll; a ball he held bounces
                        def.state = 'prone';
                        if (s.ball.carrier === def.id) { s.ball = { at: { ...def.at! }, carrier: null }; pushFrame(s, { kind: 'bounce', from: { ...def.at! }, phase: 'start', catcherId: null, throwIn: false }); }
                        placedProne(s, ctx, def);
                    }
                    return 'go';
                }
                if (f.vomit) {
                    popFrame(s, f);
                    const d = roll(s, ctx);
                    ctx.events.push({ e: 'vomit', player: att.id, target: def.id, die: d, ok: d >= 2 });
                    const victim = d >= 2 ? def : att;
                    hurtInPlace(s, ctx, victim, armourAndInjury(s, ctx, victim), att.id);
                    return 'go';
                }
                // Horns: +1 ST for the blocks of a Blitz
                let attSt: number | undefined = f.blitz && has(att, 'Horns') ? att.st + 1 : undefined;
                if (attSt !== undefined) ctx.events.push({ e: 'skill', player: att.id, skill: 'Horns', detail: `ST ${attSt}` });
                if (f.multi) attSt = (attSt ?? att.st) - 2;
                if (has(att, 'Dauntless') && def.st > (attSt ?? att.st)) {
                    const d = roll(s, ctx), st0 = attSt ?? att.st;
                    const ok = d + st0 > def.st;
                    ctx.events.push({ e: 'skill', player: att.id, skill: 'Dauntless', detail: `rolled ${d} + ST ${st0} ${ok ? '— matches his strength' : '— not enough'}` });
                    if (ok) attSt = def.st;
                }
                const { n, chooser } = blockDice(s, att.id, def.id, attSt);
                if (s.fansBonus === att.team) s.fansBonus = null;
                else if (s.fansBonus === 'both') s.fansBonus = other(att.team);
                f.chooser = chooser;
                f.dice = Array.from({ length: n }, () => FACES[roll(s, ctx) - 1]!);
                ctx.events.push({ e: 'blockDice', att: att.id, def: def.id, dice: [...f.dice], chooser: f.chooser });
                const canReroll = !f.rerolled && teamRerollAvailable(s, att.team);
                f.phase = (canReroll || dieRerolls(s, f).length) && f.chooser !== att.team ? 'offer' : 'choose';
                return 'await';
            }
            case 'offer':
            case 'choose':
            case 'vetOffer':
                return 'await';
            case 'resolve': {
                let face = f.chosen!;
                if (face === 'BOTH_DOWN' && juggernaut) {
                    face = 'PUSH';
                    ctx.events.push({ e: 'skill', player: att.id, skill: 'Juggernaut', detail: 'Both Down counts as Push' });
                }
                if (face === 'ATT_DOWN') {
                    popFrame(s, f);
                    pushFrame(s, { kind: 'knockDown', playerId: att.id, byId: def.id, phase: 'start' });
                    return 'go';
                }
                if (face === 'BOTH_DOWN') {
                    popFrame(s, f);
                    const wrestler = (has(def, 'Wrestle') && !has(def, 'Block')) ? def : (has(att, 'Wrestle') && !has(att, 'Block')) ? att : null;
                    if (wrestler) {
                        ctx.events.push({ e: 'skill', player: wrestler.id, skill: 'Wrestle', detail: 'both placed prone' });
                        for (const p of [att, def]) {
                            p.state = 'prone';
                            if (s.ball.carrier === p.id) { s.ball = { at: { ...p.at! }, carrier: null }; pushFrame(s, { kind: 'bounce', from: { ...p.at! }, phase: 'start', catcherId: null, throwIn: false }); }
                        }
                        for (const p of [att, def]) placedProne(s, ctx, p);
                        return 'go';
                    }
                    if (!has(def, 'Block')) pileDriver(s, f, att, def);
                    if (!has(att, 'Block')) pushFrame(s, { kind: 'knockDown', playerId: att.id, byId: def.id, phase: 'start' });
                    if (!has(def, 'Block')) pushFrame(s, { kind: 'knockDown', playerId: def.id, byId: att.id, phase: 'start' });
                    return 'go';
                }
                f.knockDef = face === 'POW' || (face === 'STUMBLE' && !(has(def, 'Dodge') && !has(att, 'Tackle')));
                if (isRooted(def) || (has(def, 'Stand Firm') && !juggernaut)) {
                    ctx.events.push({ e: 'skill', player: def.id, skill: isRooted(def) ? 'Take Root' : 'Stand Firm', ...(isRooted(def) ? { detail: 'Rooted: he is not pushed back' } : {}) });
                    f.defFrom = null;
                    f.phase = 'followed';
                    return 'go';
                }
                f.defFrom = { ...def.at! };
                f.phase = 'pushed';
                pushFrame(s, {
                    kind: 'push', pusherAt: { ...att.at! }, targetId: def.id,
                    phase: 'start', options: [], to: null, chooser: att.team, byId: att.id,
                });
                return 'go';
            }
            case 'pushed': {
                f.phase = 'followed';
                // Strip Ball: the ball comes loose now, but bounces only after the follow-up
                if (!f.knockDef && def.at && s.ball.carrier === def.id && has(att, 'Strip Ball') && !has(def, 'Sure Hands')
                    && !(has(def, 'Monstrous Mouth') && (s.rules ?? 1) >= 4)) {
                    ctx.events.push({ e: 'skill', player: att.id, skill: 'Strip Ball' });
                    s.ball = { at: { ...def.at }, carrier: null };
                    f.pendingBounce = { ...def.at };
                }
                if (f.multi || f.chain || !f.defFrom || playerAt(s, f.defFrom) || !att.at || !isStanding(att) || isRooted(att) || isChomped(att)) return 'go';   // Multiple Block / Rooted: no follow-up
                if (has(def, 'Fend') && !juggernaut) { ctx.events.push({ e: 'skill', player: def.id, skill: 'Fend' }); return 'go'; }
                // Taunt: his coach may make the blocker follow him (a Frenzied blocker follows anyway)
                if (has(def, 'Taunt') && !has(att, 'Frenzy')) { pushFrame(s, { kind: 'followUp', attId: att.id, to: { ...f.defFrom }, taunt: def.id }); return 'go'; }
                if (has(att, 'Frenzy')) {
                    placeAt(s, att, f.defFrom);
                    ctx.events.push({ e: 'followUp', player: att.id, to: { ...f.defFrom } });
                    return 'go';
                }
                pushFrame(s, { kind: 'followUp', attId: att.id, to: { ...f.defFrom } });
                return 'go';
            }
            case 'followed':
            case 'done': {
                // the follow-up is settled: a loose ball the push landed on (or Strip Ball knocked free) bounces now,
                // before the defender goes down; then this block carries on
                if (f.pendingBounce) {
                    const from = f.pendingBounce;
                    delete f.pendingBounce;
                    pushFrame(s, { kind: 'bounce', from, phase: 'start', catcherId: null, throwIn: false });
                    return 'go';
                }
                popFrame(s, f);
                if (f.knockDef && def.at !== null && def.state === 'standing') {
                    pileDriver(s, f, att, def);
                    pushFrame(s, { kind: 'knockDown', playerId: def.id, byId: att.id, phase: 'start' });
                    return 'go';
                }
                // Frenzy: if he's still on his feet and next to us, hit him again.
                if (has(att, 'Frenzy') && !f.second && !f.multi && att.at && isStanding(att) && def.at && isStanding(def) && adjacent(att.at, def.at)
                    && (!f.blitz || att.moveUsed < att.ma + maxRush(att))) {
                    ctx.events.push({ e: 'skill', player: att.id, skill: 'Frenzy', detail: 'second block' });
                    pushFrame(s, {
                        kind: 'block', attId: att.id, defId: def.id, blitz: f.blitz, phase: f.blitz ? 'pay' : 'roll',
                        dice: [], chooser: att.team, chosen: null, rerolled: false, defFrom: null, knockDef: false, second: true,
                    });
                }
                return 'go';
            }
        }
    },
    legal(s, f) {
        const att = P(s, f.attId);
        if (f.phase === 'dumpOff') {
            const def = P(s, f.defId);
            return { coach: def.team, actions: [...dumpOffTargets(s, def).map(to => ({ t: 'dumpOff', to }) as Action), { t: 'dumpOff', to: null }] };
        }
        if (f.phase === 'trick')
            return { coach: P(s, f.defId).team, actions: [...trickSquares(s, att).map(to => ({ t: 'trickster', to }) as Action), { t: 'trickster', to: null }] };
        if (f.phase === 'vetOffer')
            return { coach: att.team, actions: [{ t: 'reroll', use: true }, { t: 'reroll', use: false }] };
        if (f.phase === 'offer')
            return { coach: att.team, actions: [...(!f.rerolled && teamRerollAvailable(s, att.team) ? [{ t: 'reroll', use: true } as Action] : []), ...dieRerolls(s, f), { t: 'reroll', use: false }] };
        if (f.phase !== 'choose') return null;
        const actions: Action[] = f.dice.map((_, i) => ({ t: 'chooseDie', i }) as Action);
        if (f.chooser === att.team && !f.rerolled && teamRerollAvailable(s, att.team))
            actions.push({ t: 'reroll', use: true });
        if (f.chooser === att.team) actions.push(...dieRerolls(s, f));
        return { coach: f.chooser, actions };
    },
    handle(s, f, a, ctx) {
        const att = P(s, f.attId);
        if (a.t === 'trickster') {
            f.phase = 'roll';
            if (!a.to) return;
            const def = P(s, f.defId), from = { ...def.at! };
            placeAt(s, def, a.to);
            delete def.chomped;
            ctx.events.push({ e: 'skill', player: def.id, skill: 'Trickster', detail: `gone, and back at (${a.to.x},${a.to.y})` });
            ctx.events.push({ e: 'move', player: def.id, from, to: { ...a.to } });
            if (looseBallAt(s, a.to) && !has(def, 'No Ball')) {
                f.phase = 'trickBall';
                pushFrame(s, newRoll('pickup', def, def.ag, handMod(s, def, weatherMod(s, 'ball') - markers(s, a.to, att.team).length)));
            }
            return;
        }
        if (a.t === 'dumpOff' && f.phase === 'dumpOff') {
            f.phase = 'roll';
            if (!a.to) return;
            const def = P(s, f.defId);
            if (!dumpOffTargets(s, def).some(q => q.x === a.to!.x && q.y === a.to!.y)) return;
            ctx.events.push({ e: 'skill', player: def.id, skill: 'Dump-off', detail: `a Quick Pass to (${a.to.x},${a.to.y})` });
            const { target, range } = passTarget(s, def.id, a.to);
            pushFrame(s, {
                kind: 'pass', passerId: def.id, to: a.to, target, rangeLabel: range, phase: 'roll', rolls: [], result: null,
                passSkillUsed: false, teamRerollUsed: false, offer: null, landing: null, interceptors: [], dumpOff: true,
            });
            return;
        }
        if (a.t === 'reroll' && f.phase === 'vetOffer') {
            if (!a.use) { f.phase = 'resolve'; return; }
            // the whole pool again (NAF clarification); the result picked is dropped
            att.veteranUsed = true; f.rerolled = true; f.chosen = null; f.phase = 'roll';
            ctx.events.push({ e: 'skill', player: att.id, skill: 'Veteran', detail: 'his once-a-game re-roll: the block dice again' });
            return;
        }
        if (a.t === 'reroll') {
            if (a.use) { f.rerolled = true; f.phase = spendTeamReroll(s, ctx, att) ? 'roll' : 'choose'; }
            else f.phase = 'choose';
            return;
        }
        if (a.t === 'rerollDie') {
            // Brawler / Hatred: that one die again; no other re-roll for this pool after it
            const was = f.dice[a.i]!;
            if (a.skill === 'Brawler') att.usedThisTurn.push('Brawler');      // once an activation
            if (a.skill === 'Pro') {
                // Pro: a D6 first; on 3+ that die is rolled again, otherwise the dice stand (and no other re-roll for this pool)
                att.usedPro = true;
                const d = roll(s, ctx);
                ctx.events.push({ e: 'skill', player: att.id, skill: 'Pro', detail: `rolled ${d}${d >= 3 ? ' — reroll' : ' — no luck'}` });
                f.rerolled = true;
                if (d < 3) { f.phase = 'choose'; return; }
            }
            f.dice[a.i] = FACES[roll(s, ctx) - 1]!;
            f.rerolled = true;
            ctx.events.push({ e: 'skill', player: att.id, skill: a.skill, detail: `${FACE_NAME[was]} re-rolled: ${FACE_NAME[f.dice[a.i]!]}` });
            ctx.events.push({ e: 'blockDice', att: att.id, def: f.defId, dice: [...f.dice], chooser: f.chooser });
            f.phase = 'choose';
            return;
        }
        if (a.t === 'chooseDie') {
            f.chosen = f.dice[a.i]!;
            ctx.events.push({ e: 'blockChoice', face: f.chosen });
            // Sevens Veteran: a result that would knock him down in his own block — his coach may re-roll the dice, once a game
            const juggernaut = f.blitz && has(att, 'Juggernaut');
            const def = P(s, f.defId);
            const wrestle = (has(def, 'Wrestle') && !has(def, 'Block')) || (has(att, 'Wrestle') && !has(att, 'Block'));
            const floored = f.chosen === 'ATT_DOWN' || (f.chosen === 'BOTH_DOWN' && !juggernaut && !wrestle && !has(att, 'Block'));
            f.phase = floored && !f.rerolled && !f.stab && !f.vomit && vetCanReroll(att) ? 'vetOffer' : 'resolve';
        }
    },
};

/** Trickster: the free squares beside the player attacking him. */
const trickSquares = (s: MatchState, att: Player) => (att.at ? neighbours(s, att.at).filter(q => !playerAt(s, q)) : []);

// ── Ball & Chain ─────────────────────────────────────────────────────────
// One square at a time: the throw-in template faces the way his coach picks and a D6 gives the square. No dodging. A
// Standing player there (either side's) is blocked; one on the ground is pushed aside and takes an Armour roll; the
// ball bounces. He moves in if the square is free after that. A 1 to Rush: he does all of it, then falls.

const Chain: Proc<ChainFrame> = {
    step(s, f, ctx) {
        const p = P(s, f.playerId);
        switch (f.phase) {
            case 'start': {
                const side = f.dir.x === 0 ? { x: 1, y: 0 } : { x: 0, y: 1 };
                const d = roll(s, ctx), k = d <= 2 ? -1 : d <= 4 ? 0 : 1;
                f.to = { x: p.at!.x + f.dir.x + side.x * k, y: p.at!.y + f.dir.y + side.y * k };
                ctx.events.push({ e: 'chain', player: p.id, dir: f.dir, die: d, to: { ...f.to } });
                f.phase = 'enter';
                if (p.moveUsed >= p.ma) { f.phase = 'rush'; pushFrame(s, newRoll('rush', p, 2, rushMod(s, p))); }
                return 'go';
            }
            case 'rush':
                if (takeRet(s) === 'fail') f.tripped = true;
                f.phase = 'enter';
                return 'go';
            case 'enter': {
                p.moveUsed += 1;
                f.phase = 'after';
                if (!onPitch(s, f.to!)) {                 // off the pitch: as if pushed into the crowd
                    popFrame(s, f);
                    const from = { ...p.at! };
                    const i1 = roll(s, ctx), i2 = roll(s, ctx);
                    const result = injuryResult(p, i1 + i2);
                    ctx.events.push({ e: 'push', player: p.id, from, to: null });
                    ctx.events.push({ e: 'injury', player: p.id, dice: [i1, i2], mod: 0, result, crowd: true });
                    const carried = s.ball.carrier === p.id;       // only if he hasn't No Ball, which every one on a roster has
                    turnover(s, ctx, 'swung himself into the crowd');
                    if (carried) { s.ball = { at: from, carrier: null }; pushFrame(s, { kind: 'bounce', from, phase: 'start', catcherId: null, throwIn: true }); }
                    applyInjury(s, ctx, p, result, true, i1 + i2);
                    p.at = null;
                    return 'go';
                }
                const q = playerAt(s, f.to!);
                if (q && isStanding(q)) {
                    pushFrame(s, {
                        kind: 'block', attId: p.id, defId: q.id, blitz: false, phase: 'roll', dice: [], chooser: p.team, chosen: null,
                        rerolled: false, defFrom: null, knockDef: false, chain: true,
                    });
                } else if (q) {
                    f.struck = q.id;
                    pushFrame(s, { kind: 'push', pusherAt: { ...p.at! }, targetId: q.id, phase: 'start', options: [], to: null, chooser: p.team });
                }
                return 'go';
            }
            case 'after': {
                if (f.struck) {
                    const q = P(s, f.struck);
                    delete f.struck;
                    if (q.at) pushFrame(s, { kind: 'knockDown', playerId: q.id, byId: null, phase: 'start', blast: true });
                    return 'go';
                }
                popFrame(s, f);
                if (!p.at || !isStanding(p)) return 'go';
                const free = !playerAt(s, f.to!), from = { ...p.at };
                const ball = free && looseBallAt(s, f.to!);
                if (free) {
                    placeAt(s, p, f.to!);
                    ctx.events.push({ e: 'move', player: p.id, from, to: { ...f.to! } });
                    if (trapdoor(s, ctx, p)) { if (ball) pushFrame(s, { kind: 'bounce', from: { ...f.to! }, phase: 'start', catcherId: null, throwIn: false }); return 'go'; }
                }
                if (f.tripped) pushFrame(s, { kind: 'knockDown', playerId: p.id, byId: null, phase: 'start', fell: { reason: 'failed rush', squares: 0 } });
                if (ball) pushFrame(s, { kind: 'bounce', from: { ...p.at }, phase: 'start', catcherId: null, throwIn: false });
                return 'go';
            }
        }
    },
    legal: () => null,
    handle: () => {},
};

/**
 * Hit and Run: after his Block or Stab (a Blitz's too), still on his feet, one free square that leaves him away from
 * every opponent (neither marking nor marked), once.
 */
function hitAndRunSquares(s: MatchState, f: ActivationFrame, p: Player): Sq[] {
    if (!has(p, 'Hit and Run') || f.hitAndRun || !f.blockDone || f.done || (f.as !== 'block' && f.as !== 'blitz') || p.state !== 'standing' || !p.at) return [];
    if (s.stack[s.stack.length - 1] !== f) return [];
    return neighbours(s, p.at).filter(q => !playerAt(s, q)
        && !Object.values(s.players).some(e => e.team !== p.team && e.at && adjacent(e.at, q)));
}

/**
 * The one-die re-rolls the blocker may still use on this pool: Brawler on a Both Down (a Block, not a Blitz), Hatred
 * (X) on a Player Down against a player with that keyword.
 */
const FACE_NAME: Record<BlockFace, string> = { ATT_DOWN: 'Player Down', BOTH_DOWN: 'Both Down', PUSH: 'Push', STUMBLE: 'Stumble', POW: 'POW' };
function dieRerolls(s: MatchState, f: BlockFrame): Action[] {
    if (f.rerolled) return [];
    const att = P(s, f.attId), def = P(s, f.defId);
    const brawler = has(att, 'Brawler') && !f.blitz && !att.usedThisTurn.includes('Brawler');
    const hatred = att.skills.some(k => k === 'Hatred (Troll)') && isTroll(def);
    const out: Action[] = [];
    const pro = proCanReroll(s, att);
    f.dice.forEach((face, i) => {
        if (pro) out.push({ t: 'rerollDie', skill: 'Pro', i });
        if (brawler && face === 'BOTH_DOWN' && !out.some(a => a.t === 'rerollDie' && a.skill === 'Brawler')) out.push({ t: 'rerollDie', skill: 'Brawler', i });
        if (hatred && face === 'ATT_DOWN' && !out.some(a => a.t === 'rerollDie' && a.skill === 'Hatred')) out.push({ t: 'rerollDie', skill: 'Hatred', i });
    });
    return out;
}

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
    if (!onPitch(s, to)) {
        ctx.events.push({ e: 'push', player: target.id, from, to: null });
        const hadBall = s.ball.carrier === target.id;
        const i1 = roll(s, ctx), i2 = roll(s, ctx);
        const result = injuryResult(target, i1 + i2);
        ctx.events.push({ e: 'injury', player: target.id, dice: [i1, i2], mod: 0, result, crowd: true });
        if (target.team === s.active) turnover(s, ctx, 'pushed into the crowd');
        if (hadBall) {
            s.ball.carrier = null; s.ball.at = from;
            pushFrame(s, { kind: 'bounce', from, phase: 'start', catcherId: null, throwIn: true });
        }
        applyInjury(s, ctx, target, result, true, i1 + i2);
        target.at = null;
        return;
    }
    const ballWasHere = looseBallAt(s, to);
    placeAt(s, target, to);
    ctx.events.push({ e: 'push', player: target.id, from, to: { ...to } });
    if (trapdoor(s, ctx, target)) { if (ballWasHere) bounceAfterFollowUp(s, to); return; }
    // Eye Gouge: no assists from him until he next activates
    const by = f.byId ? s.players[f.byId] : undefined;
    if (by && has(by, 'Eye Gouge')) { target.gouged = true; ctx.events.push({ e: 'skill', player: by.id, skill: 'Eye Gouge', detail: `${target.name} gives no assists until he next acts` }); }
    if (ballWasHere) bounceAfterFollowUp(s, to);
}

/** Pushed into the ball: it bounces, but only once the blocker's follow-up has been decided (no dice before that). */
function bounceAfterFollowUp(s: MatchState, from: Sq) {
    const block = [...s.stack].reverse().find((x): x is BlockFrame => x.kind === 'block');
    if (block) block.pendingBounce = { ...from };
    else pushFrame(s, { kind: 'bounce', from: { ...from }, phase: 'start', catcherId: null, throwIn: false });
}

const Push: Proc<PushFrame> = {
    step(s, f, ctx) {
        const target = P(s, f.targetId);
        if (f.phase === 'start') {
            // Grab (the blocker's, on this block's own push, not a chain): the target can't Side Step, Blitz or not
            const by = f.byId ? P(s, f.byId) : null;
            const grab = !!by && has(by, 'Grab');
            // Side Step: his own coach picks any free square next to him (if there is none, the usual push)
            if (has(target, 'Side Step') && !grab && (isStanding(target) || (s.rules ?? 1) < 4)) {
                const free = neighbours(s, target.at!).filter(q => !playerAt(s, q));
                if (free.length) {
                    ctx.events.push({ e: 'skill', player: target.id, skill: 'Side Step' });
                    f.options = free; f.chooser = target.team; f.sideStep = true;
                    if (free.length === 1) { f.to = free[0]!; f.phase = 'move'; return 'go'; }
                    f.phase = 'choose';
                    return 'await';
                }
            }
            const c = pushCandidates(f.pusherAt, target.at!);
            const empty = c.filter(q => onPitch(s, q) && !playerAt(s, q));
            const off = c.filter(q => !onPitch(s, q));
            f.options = empty.length ? empty : off.length ? off : c;
            // Grab, on a Block Action (not a Blitz): his coach may instead push the target into any free square next to him
            const blk = grab ? s.stack.find((x): x is BlockFrame => x.kind === 'block' && x.attId === by!.id) : undefined;
            if (grab && blk && !blk.blitz) {
                const extra = neighbours(s, target.at!).filter(q => !playerAt(s, q) && !f.options.some(o => sqEq(o, q)));
                if (extra.length) {
                    ctx.events.push({ e: 'skill', player: by!.id, skill: 'Grab', detail: 'any free square next to him' });
                    f.options = [...f.options, ...extra]; f.chooser = by!.team;
                }
            }
            if (f.options.length === 1) { f.to = f.options[0]!; f.phase = 'move'; return 'go'; }
            f.phase = 'choose';
            return 'await';
        }
        if (f.phase === 'choose') return 'await';
        if (f.phase === 'move' && onPitch(s, f.to!)) {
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
        if (f.taunt) return { coach: P(s, f.taunt).team, actions: [{ t: 'taunt', yes: true }, { t: 'taunt', yes: false }] };
        return { coach: P(s, f.attId).team, actions: [{ t: 'followUp', yes: true }, { t: 'followUp', yes: false }] };
    },
    handle(s, f, a, ctx) {
        if (a.t === 'taunt') {
            if (!a.yes) { delete f.taunt; return; }      // up to the blocker, as usual
            ctx.events.push({ e: 'skill', player: f.taunt!, skill: 'Taunt', detail: `${P(s, f.attId).name} must follow up` });
            delete f.taunt;
            a = { t: 'followUp', yes: true };
        }
        if (a.t !== 'followUp') return;
        const att = P(s, f.attId);
        const follow = a.yes && !playerAt(s, f.to);
        if (follow) {
            placeAt(s, att, f.to);
            ctx.events.push({ e: 'followUp', player: att.id, to: { ...f.to } });
        }
        popFrame(s, f);
        if (follow) trapdoor(s, ctx, att);
    },
};

// ── Pass ─────────────────────────────────────────────────────────────────
// v1 rules: natural 1 fumbles; 6 or ≥ target is accurate; anything else is
// inaccurate (ball scatters three times from the target). The Pass skill, then
// a team reroll, may retry a fumble or an inaccurate throw. Opponents in the
// corridor may try to intercept (defender's choice). Catch: −1 if inaccurate.

function scatterFrom(s: MatchState, ctx: Ctx, from: Sq, n: number): { at: Sq; out: boolean } {
    let at = { ...from };
    for (let i = 0; i < n; i++) {
        const d = roll(s, ctx, 8);
        const dir = DIRS[d - 1]!;
        const nx = { x: at.x + dir.x, y: at.y + dir.y };
        ctx.events.push({ e: 'scatter', from: at, to: nx, die: d });
        if (!onPitch(s, nx)) return { at, out: true };
        at = nx;
    }
    return { at, out: false };
}

const Pass: Proc<PassFrame> = {
    step(s, f, ctx) {
        const p = P(s, f.passerId);
        switch (f.phase) {
            case 'roll': {
                if (!f.otb && !f.bomb && !f.dumpOff && f.rolls.length === 0) {
                    f.otb = true;
                    const them = other(p.team);
                    if (onTheBallPlayers(s, them, 'pass').length) {
                        pushFrame(s, { kind: 'onTheBall', team: them, context: 'pass', playerId: null, left: 0, used: [] });
                        return 'go';
                    }
                } else if (f.otb === true && f.rolls.length === 0 && !f.setPiece && p.at) {
                    f.target = passTarget(s, p.id, f.to, f.hail).target;        // a Skink may have come to mark him
                }
                const d = roll(s, ctx);
                f.rolls.push(d);
                // a fumble: a natural 1, or (match rules 3) below 1 after the modifiers. Safe Pass's natural 1 is settled in flight.
                const mods = f.setPiece || !p.at ? 0 : passTarget(s, p.id, f.to, f.hail).mods;
                const below = d !== 1 && passFumbles(s, p, d, mods, !!f.bomb);
                f.result = d === 1 || below ? 'fumble' : d === 6 || d >= f.target ? 'accurate' : 'inaccurate';
                if (f.hail && f.result === 'accurate') f.result = 'inaccurate';
                const reroll = f.rolls.length > 1 ? (f.passSkillUsed ? 'Pass' : f.vetUsed ? 'Veteran' : f.proUsed ? 'Pro' : 'team') : undefined;
                ctx.events.push({ e: 'pass', player: p.id, to: f.to, range: f.rangeLabel, die: d, target: f.target, result: f.result, ...(reroll ? { reroll } : {}) });
                const rerolled = f.passSkillUsed || f.teamRerollUsed || f.vetUsed || f.proUsed;
                if (f.result !== 'accurate' && !rerolled && !(f.hail && f.result === 'inaccurate')) {
                    f.offer = has(p, 'Pass') ? 'Pass' : vetCanReroll(p) ? 'Veteran' : proCanReroll(s, p) ? 'Pro' : teamRerollAvailable(s, p.team) ? 'team' : null;
                    if (f.offer) { f.phase = 'offer'; return 'await'; }
                }
                f.phase = 'flight';
                return 'go';
            }
            case 'aim':
            case 'offer': return 'await';
            case 'flight': {
                if (f.bomb) return bombFlight(s, f, ctx);
                // Safe Pass: a natural 1 is no fumble — he keeps the ball, his activation ends, no turnover
                if (f.result === 'fumble' && f.rolls[f.rolls.length - 1] === 1 && has(p, 'Safe Pass')) {
                    popFrame(s, f);
                    ctx.events.push({ e: 'skill', player: p.id, skill: 'Safe Pass', detail: 'he keeps the ball' });
                    return 'go';
                }
                s.ball.carrier = null;
                if (f.result === 'fumble') {
                    s.ball.at = { ...p.at! };
                    popFrame(s, f);
                    if (!f.dumpOff) turnover(s, ctx, 'fumbled pass');
                    pushFrame(s, { kind: 'bounce', from: { ...p.at! }, phase: 'start', catcherId: null, throwIn: false });
                    return 'go';
                }
                let landing = f.to;
                if (f.result === 'inaccurate') {
                    const sc = scatterFrom(s, ctx, f.to, 3);
                    if (sc.out) {
                        s.ball.at = sc.at;
                        popFrame(s, f);
                        if (!f.dumpOff) pushFrame(s, { kind: 'possession', team: p.team });
                        pushFrame(s, { kind: 'bounce', from: sc.at, phase: 'start', catcherId: null, throwIn: true });
                        return 'go';
                    }
                    landing = sc.at;
                }
                f.landing = landing;
                s.ball.at = { ...landing };
                f.interceptors = f.hail ? [] : interceptors(s, p.id, landing);
                f.phase = f.interceptors.length ? 'intercept' : 'land';
                return f.interceptors.length ? 'await' : 'go';
            }
            case 'intercept': return 'await';
            case 'land':
            case 'done':
                popFrame(s, f);
                if (f.bomb) {
                    pushFrame(s, { kind: 'bomb', at: { ...f.landing! }, phase: 'land', catcherId: null, catchMod: f.result === 'accurate' ? 0 : -1, by: p.id });
                    return 'go';
                }
                if (!f.dumpOff) pushFrame(s, { kind: 'possession', team: p.team });
                pushFrame(s, { kind: 'bounce', from: { ...f.landing! }, phase: 'land', catcherId: null, throwIn: false, catchMod: f.result === 'accurate' ? 0 : -1,
                    dc: true, ...(f.result === 'accurate' ? { aimed: true } : {}), ...(f.setPiece ? { setPiece: true } : {}) });
                return 'go';
        }
    },
    legal(s, f) {
        const p = P(s, f.passerId);
        if (f.phase === 'aim') return { coach: p.team, actions: throwTargets(s, p) };
        if (f.phase === 'offer') return { coach: p.team, actions: [{ t: 'reroll', use: true }, { t: 'reroll', use: false }] };
        if (f.phase === 'intercept')
            return { coach: other(p.team), actions: [...f.interceptors.map(id => ({ t: 'intercept', player: id }) as Action), { t: 'intercept', player: null }] };
        return null;
    },
    handle(s, f, a, ctx) {
        const p = P(s, f.passerId);
        if (a.t === 'throw' && f.phase === 'aim') {
            // a caught bomb thrown on: the same throw, from where its catcher stands
            const { target, range } = passTarget(s, p.id, a.to, a.hail);
            if (a.hail) f.hail = true; else delete f.hail;
            Object.assign(f, { to: a.to, target, rangeLabel: a.hail ? 'Hail Mary' : range, phase: 'roll', rolls: [], result: null, passSkillUsed: false, teamRerollUsed: false, offer: null });
            return;
        }
        if (a.t === 'reroll') {
            if (a.use) {
                if (f.offer === 'Pass') f.passSkillUsed = true;
                else if (f.offer === 'Veteran') {
                    f.vetUsed = true; p.veteranUsed = true;
                    ctx.events.push({ e: 'skill', player: p.id, skill: 'Veteran', detail: 'his once-a-game re-roll' });
                } else if (f.offer === 'Pro') {
                    p.usedPro = true;
                    const d = roll(s, ctx);
                    ctx.events.push({ e: 'skill', player: p.id, skill: 'Pro', detail: `rolled ${d}${d >= 3 ? ' — reroll' : ' — no luck'}` });
                    if (d < 3) { f.offer = null; f.phase = 'flight'; return; }
                    f.proUsed = true;
                } else {
                    f.teamRerollUsed = true;
                    if (!spendTeamReroll(s, ctx, p)) { f.offer = null; f.phase = 'flight'; return; }
                }
                f.offer = null; f.phase = 'roll';
            } else if (f.offer === 'Pass' && vetCanReroll(p)) {
                f.offer = 'Veteran';
            } else if ((f.offer === 'Pass' || f.offer === 'Veteran') && proCanReroll(s, p)) {
                f.offer = 'Pro';
            } else if ((f.offer === 'Pass' || f.offer === 'Veteran' || f.offer === 'Pro') && teamRerollAvailable(s, p.team)) {
                f.offer = 'team';
            } else {
                f.offer = null; f.phase = 'flight';
            }
            return;
        }
        if (a.t === 'intercept') {
            if (a.player) {
                const i = P(s, a.player);
                const { target } = interceptChance(s, i.id, f.result === 'accurate');
                const d = roll(s, ctx);
                const ok = d !== 1 && (d === 6 || d >= target);
                ctx.events.push({ e: 'intercept', player: i.id, die: d, target, ok });
                if (ok && f.bomb) {
                    popFrame(s, f);
                    catchBomb(s, ctx, i);
                    return;
                }
                if (ok) {
                    s.ball = { at: { ...i.at! }, carrier: i.id };
                    popFrame(s, f);
                    if (!f.dumpOff) turnover(s, ctx, 'intercepted');
                    return;
                }
            }
            f.phase = 'land';
        }
    },
};

// ── Bombs (Bombardier) ───────────────────────────────────────────────────
// A bomb is thrown like a pass but is not the ball: a fumble, or a throw that lands on the ground, goes off where it
// is (it never bounces). Whoever stands where it lands tries to catch it; a catch must be thrown on at once. A bomb
// that leaves the pitch goes off in the crowd. An explosion hits whoever stands in its square and, on a D6 of 4+,
// each player next to it: a standing one is Knocked Down, a prone or stunned one only has an armour roll made.

function bombFlight(s: MatchState, f: PassFrame, ctx: Ctx): StepResult {
    const p = P(s, f.passerId);
    if (f.result === 'fumble') {
        popFrame(s, f);
        pushFrame(s, { kind: 'bomb', at: { ...p.at! }, phase: 'explode', catcherId: null, catchMod: 0, by: p.id });
        return 'go';
    }
    let landing = f.to;
    if (f.result === 'inaccurate') {
        const sc = scatterFrom(s, ctx, f.to, 3);
        if (sc.out) {
            popFrame(s, f);
            ctx.events.push({ e: 'explosion', at: sc.at, hit: [], missed: [], dice: [], crowd: true });
            return 'go';
        }
        landing = sc.at;
    }
    f.landing = landing;
    f.interceptors = f.hail ? [] : interceptors(s, p.id, landing);
    f.phase = f.interceptors.length ? 'intercept' : 'land';
    return f.interceptors.length ? 'await' : 'go';
}

/** A bomb caught or intercepted: its catcher throws it again, there and then. */
function catchBomb(s: MatchState, ctx: Ctx, c: Player) {
    ctx.events.push({ e: 'skill', player: c.id, skill: 'Bombardier', detail: 'catches the bomb and must throw it on' });
    pushFrame(s, {
        kind: 'pass', passerId: c.id, to: { ...c.at! }, target: 6, rangeLabel: 'Quick', phase: 'aim', rolls: [], result: null,
        passSkillUsed: false, teamRerollUsed: false, offer: null, landing: null, interceptors: [], bomb: true,
    });
}

const Bomb: Proc<BombFrame> = {
    step(s, f, ctx) {
        if (f.phase === 'land') {
            const occ = playerAt(s, f.at);
            if (occ && canCatch(occ)) {
                f.phase = 'catch'; f.catcherId = occ.id;
                pushFrame(s, newRoll('catch', occ, occ.ag, f.catchMod + weatherMod(s, 'ball') - markers(s, f.at, other(occ.team)).length - disturbance(s, occ)));
                return 'go';
            }
            f.phase = 'explode';
            return 'go';
        }
        if (f.phase === 'catch') {
            if (takeRet(s) === 'pass') { popFrame(s, f); catchBomb(s, ctx, P(s, f.catcherId!)); return 'go'; }
            f.phase = 'explode';                  // dropped: it goes off here, it does not bounce
            return 'go';
        }
        popFrame(s, f);
        const centre = playerAt(s, f.at);
        const hit: string[] = centre ? [centre.id] : [], missed: string[] = [], dice: number[] = [];
        for (const d of DIRS) {
            const q = playerAt(s, { x: f.at.x + d.x, y: f.at.y + d.y });
            if (!q) continue;
            const die = roll(s, ctx);
            dice.push(die);
            (die >= 4 ? hit : missed).push(q.id);
        }
        ctx.events.push({ e: 'explosion', at: { ...f.at }, hit, missed, dice });
        for (const id of [...hit].reverse()) {          // the first one hit is dealt with first
            const q = P(s, id);
            pushFrame(s, { kind: 'knockDown', playerId: id, byId: null, phase: 'start', ...(f.by ? { special: f.by } : {}), ...(q.state === 'standing' ? {} : { blast: true }) });
        }
        return 'go';
    },
    legal: () => null,
    handle: () => {},
};

const Possession: Proc<PossessionFrame> = {
    step(s, f, ctx) {
        popFrame(s, f);
        const c = s.ball.carrier ? s.players[s.ball.carrier] : undefined;
        const kept = c && c.team === f.team;
        if (f.punt) {                               // a Punt: on the ground is fine, in their hands is not
            if (c && !kept && !s.scoredBy) turnover(s, ctx, 'punted to the other side');
            return 'go';
        }
        if (f.always || (!kept && !s.scoredBy && !checkTouchdown(s, ctx))) turnover(s, ctx, f.always ? 'thrown into the crowd' : 'the ball was lost');
        return 'go';
    },
    legal: () => null,
    handle: () => {},
};

// ── Throw Team-Mate (v1 rules) and Kick Team-mate (BB2025, `kick`) ──────
// Always Hungry: on a 1 the thrower tries to eat the missile (another 1: eaten;
// otherwise it squirms free — a fumble). Throw: natural 1 or modified ≤ 1 fumbles
// (missile bounces once from the thrower), 6 or ≥ PA + mods is superb, else
// subpar; both scatter three times from the target. Landing is an AG test
// (−1 unless superb). Crowd: always a turnover. Failing to land is a turnover
// only if he had the ball. Landing on a player knocks that player down.

const Ttm: Proc<TtmFrame> = {
    step(s, f, ctx) {
        const t = P(s, f.throwerId), m = P(s, f.missileId);
        const enemy = other(t.team);
        switch (f.phase) {
            case 'hungry': {
                const d = roll(s, ctx);
                if (d !== 1) { ctx.events.push({ e: 'alwaysHungry', player: t.id, die: d, missile: m.id }); f.phase = 'throw'; return 'go'; }
                const e = roll(s, ctx);
                const eaten = e === 1;
                ctx.events.push({ e: 'alwaysHungry', player: t.id, die: d, eatDie: e, eaten, missile: m.id });
                if (eaten) {
                    const at = { ...m.at! };
                    const carried = s.ball.carrier === m.id;
                    m.at = null; m.state = 'cas';
                    popFrame(s, f);
                    turnover(s, ctx, `${m.name} was eaten`);
                    if (carried) { s.ball = { at, carrier: null }; pushFrame(s, { kind: 'bounce', from: at, phase: 'start', catcherId: null, throwIn: false }); }
                    return 'go';
                }
                f.quality = 'fumble';
                f.phase = 'fly';
                return 'go';
            }
            case 'throw': {
                const dist = passDistance(t.at!, f.to);
                const mods = (dist <= 3 ? 0 : 1) + markers(s, t.at!, enemy).length + disturbance(s, t) - weatherMod(s, 'pass')
                    - (has(t, 'Strong Arm') ? 1 : 0);
                const d = roll(s, ctx);
                const fumble = d === 1 || d - mods <= 1;
                f.quality = fumble ? 'fumble' : d === 6 || d >= (t.pa ?? 6) + mods ? 'superb' : 'subpar';
                ctx.events.push({ e: 'throwMate', player: t.id, missile: m.id, to: f.to, die: d, target: (t.pa ?? 6) + mods, result: f.quality, ...(f.kick ? { kick: true } : {}) });
                f.phase = 'fly';
                return 'go';
            }
            case 'swoop': case 'bullseye': return 'await';
            case 'scatter': {
                // Bullseye: one scatter at a time, until one of them has been rolled again
                const c = f.scatter!;
                if (c.out || c.left <= 0) { f.phase = 'fly'; return 'go'; }
                const d = roll(s, ctx, 8), dir = DIRS[d - 1]!, nx = { x: c.at.x + dir.x, y: c.at.y + dir.y };
                ctx.events.push({ e: 'scatter', from: c.at, to: nx, die: d });
                c.left -= 1;
                if (!c.used) { c.next = nx; f.phase = 'bullseye'; return 'await'; }
                if (onPitch(s, nx)) c.at = nx; else c.out = true;
                return 'go';
            }
            case 'fly': {
                // Swoop: thrown (not fumbled), he may glide instead of scattering; his coach picks the way he faces
                if (!f.kick && f.quality !== 'fumble' && has(m, 'Swoop') && f.swoop === undefined) { f.phase = 'swoop'; return 'await'; }
                f.hadBall = s.ball.carrier === m.id;
                if (f.kick && f.quality === 'fumble') {
                    // Kick Team-mate fumbled (Always Hungry's squirm included): no flight; an Injury Roll for the
                    // kicked player, Stunned counting as KO, so he always leaves the pitch. His ball bounces from his
                    // square; a turnover only if he had it (as for a failed landing).
                    popFrame(s, f);
                    const at = { ...m.at! };
                    const i1 = roll(s, ctx), i2 = roll(s, ctx);
                    const rolled = injuryResult(m, i1 + i2), result = rolled === 'stunned' ? 'ko' : rolled;
                    ctx.events.push({ e: 'skill', player: t.id, skill: 'Kick Team-Mate', detail: `fumbled: ${m.name} takes an Injury Roll (Stunned counts as KO)` });
                    ctx.events.push({ e: 'injury', player: m.id, dice: [i1, i2], mod: 0, result });
                    if (f.hadBall) {
                        s.ball = { at, carrier: null };
                        pushFrame(s, { kind: 'bounce', from: at, phase: 'start', catcherId: null, throwIn: false });
                        turnover(s, ctx, `${m.name} lost the ball`);
                    }
                    applyInjury(s, ctx, m, result, false, i1 + i2);
                    return 'go';
                }
                if (!f.swoop && !f.scatter && f.quality !== 'fumble' && learnt(s, t, 'Bullseye')) {
                    f.scatter = { at: { ...f.to }, left: f.quality === 'superb' ? 2 : 3 };
                    f.phase = 'scatter';
                    return 'go';
                }
                const start = f.quality === 'fumble' ? { ...t.at! } : f.to;
                const lethal = (id: string) => (learnt(s, m, 'Lethal Flight') && P(s, id).team !== m.team ? { flight: m.id } : {});
                m.at = null;                                 // in the air
                let sc = f.swoop ? glide(s, ctx, m, f.to, f.swoop) : f.scatter ? { at: f.scatter.at, out: !!f.scatter.out } : scatterFrom(s, ctx, start, f.quality === 'fumble' ? 1 : 3);
                if (!sc.out && f.quality !== 'fumble' && !onPitch(s, f.to)) sc = { at: sc.at, out: true };
                // Landing on someone: they go down, and he keeps bouncing until he finds space.
                const crashed: string[] = [];
                for (let guard = 0; !sc.out && guard < 20; guard++) {
                    const occ = playerAt(s, sc.at);
                    if (!occ) break;
                    if (!crashed.includes(occ.id)) { crashed.push(occ.id); ctx.events.push({ e: 'crashLanding', missile: m.id, onto: occ.id }); }
                    sc = scatterFrom(s, ctx, sc.at, 1);
                }
                popFrame(s, f);
                if (sc.out) {
                    const i1 = roll(s, ctx), i2 = roll(s, ctx);
                    const result = injuryResult(m, i1 + i2);
                    ctx.events.push({ e: 'push', player: m.id, from: sc.at, to: null });
                    ctx.events.push({ e: 'injury', player: m.id, dice: [i1, i2], mod: 0, result, crowd: true });
                    if (f.hadBall) { s.ball = { at: sc.at, carrier: null }; pushFrame(s, { kind: 'bounce', from: sc.at, phase: 'start', catcherId: null, throwIn: true }); }
                    turnover(s, ctx, 'thrown into the crowd');
                    applyInjury(s, ctx, m, result, true, i1 + i2);
                    m.at = null;
                    for (const id of crashed) pushFrame(s, { kind: 'knockDown', playerId: id, byId: null, phase: 'start', quiet: true, ...lethal(id) });
                    return 'go';
                }
                placeAt(s, m, sc.at);
                if (crashed.length) {
                    // He lands in a heap: placed prone, armour roll.
                    pushFrame(s, { kind: 'knockDown', playerId: m.id, byId: null, phase: 'start', quiet: !f.hadBall });
                    for (const id of crashed) pushFrame(s, { kind: 'knockDown', playerId: id, byId: null, phase: 'start', quiet: true, ...lethal(id) });
                    return 'go';
                }
                pushFrame(s, { kind: 'ttm', throwerId: t.id, missileId: m.id, to: f.to, phase: 'land', quality: f.quality, at: sc.at, hadBall: f.hadBall });
                const land = newRoll('landing', m, m.ag, (f.quality === 'superb' ? 0 : -1) - markers(s, sc.at, enemy).length);
                if (f.swoop) land.swoop = true;
                pushFrame(s, land);
                return 'go';
            }
            case 'land':
            case 'landed': {
                popFrame(s, f);
                if (takeRet(s) === 'fail') pushFrame(s, { kind: 'knockDown', playerId: m.id, byId: null, phase: 'start', quiet: !f.hadBall });
                return 'go';
            }
        }
    },
    legal(s, f) {
        if (f.phase === 'bullseye') return { coach: P(s, f.throwerId).team, actions: [{ t: 'reroll', use: true }, { t: 'reroll', use: false }] };
        if (f.phase !== 'swoop') return null;
        return { coach: P(s, f.throwerId).team, actions: [...PUNT_DIRS.map(dir => ({ t: 'swoop', dir }) as Action), { t: 'swoop', dir: null }] };
    },
    handle(s, f, a, ctx) {
        if (a.t === 'reroll' && f.scatter?.next) {
            const c = f.scatter, nx = c.next!;
            delete c.next;
            f.phase = 'scatter';
            if (a.use) { c.used = true; c.left += 1; ctx.events.push({ e: 'skill', player: f.throwerId, skill: 'Bullseye', detail: 'that scatter again' }); }
            else if (onPitch(s, nx)) c.at = nx; else c.out = true;
            return;
        }
        if (a.t === 'swoop') { f.swoop = a.dir; f.phase = 'fly'; }
    },
};

/** Swoop: from over the target square, a D6 on the throw-in template for the way and a D6 for how many squares. */
function glide(s: MatchState, ctx: Ctx, m: Player, from: Sq, face: Sq): { at: Sq; out: boolean } {
    const side = face.x === 0 ? { x: 1, y: 0 } : { x: 0, y: 1 };
    const d = roll(s, ctx), n = roll(s, ctx), k = d <= 2 ? -1 : d <= 4 ? 0 : 1;
    ctx.events.push({ e: 'skill', player: m.id, skill: 'Swoop', detail: `glides ${n} square${n > 1 ? 's' : ''} (rolled ${d} for the way)` });
    let at = { ...from };
    for (let i = 0; i < n; i++) {
        const nx = { x: at.x + face.x + side.x * k, y: at.y + face.y + side.y * k };
        if (!onPitch(s, nx)) return { at, out: true };
        at = nx;
    }
    return { at, out: false };
}

export { Turn, Chain, Activation, Step, Roll, Block, Push, FollowUp, KnockDown, Bounce, Pass, Bomb, Pile, Possession, Ttm, Apothecary, SentOff };
