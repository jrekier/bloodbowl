// Core data types. Everything here is plain JSON: no classes, no functions,
// no object references (players are referred to by id). A MatchState can be
// stored, sent and restored at any point — including mid-decision.

export type Coach = 'home' | 'away';
export const other = (c: Coach): Coach => (c === 'home' ? 'away' : 'home');

export interface Sq { x: number; y: number }

export type PlayerState = 'standing' | 'prone' | 'stunned' | 'reserve' | 'ko' | 'cas';

export interface Player {
    id: string;
    team: Coach;
    name: string;
    position: string;
    ma: number;
    st: number;
    ag: number;          // target number, e.g. 3 means 3+
    pa: number | null;   // null = cannot pass
    av: number;          // target number, e.g. 9 means 9+
    skills: string[];
    at: Sq | null;       // null when off the pitch
    state: PlayerState;
    /** Square this player returns to when the drive is reset (placeholder kickoff). */
    slot: Sq | null;
    // ── per-turn bookkeeping ──
    acted: boolean;
    moveUsed: number;    // squares moved this activation, including rushes
    stunnedThisTurn: boolean;
    usedThisTurn: string[];   // once-per-turn skills already used (Dodge, Sure Feet, …)
}

export interface Ball { at: Sq | null; carrier: string | null }

// ── Procedure stack frames ───────────────────────────────────────────────
// Blood Bowl is a stack of nested decisions (turn → activation → move step →
// dodge → reroll offer…). Each frame is a small serialisable record; the
// engine in procedures.ts advances the top frame until one needs a coach.

export type ActivationKind = 'move' | 'block' | 'blitz';

export interface TurnFrame { kind: 'turn'; coach: Coach; ended: boolean }
export interface ActivationFrame {
    kind: 'activation'; playerId: string; as: ActivationKind;
    phase: 'start' | 'standing' | 'act'; blockDone: boolean;
}
export interface StepFrame {
    kind: 'step'; playerId: string; from: Sq; to: Sq;
    phase: 'start' | 'rush' | 'preDodge' | 'dodge' | 'enter' | 'pickup';
    needDodge: boolean;
}
export type RollTest = 'rush' | 'dodge' | 'pickup' | 'catch' | 'standUp';
export interface RollFrame {
    kind: 'roll'; test: RollTest; playerId: string;
    target: number; mod: number;         // success: d6 !== 1 && (d6 === 6 || d6 + mod >= target)
    phase: 'roll' | 'offer';
    rolls: number[];
    noSkillReroll: boolean;              // e.g. Tackle cancels Dodge
    rerolled: boolean;                   // only one reroll of any kind per roll
    rerollSource: string | null;         // 'team' or the skill used
}
export type BlockFace = 'ATT_DOWN' | 'BOTH_DOWN' | 'PUSH' | 'STUMBLE' | 'POW';
export interface BlockFrame {
    kind: 'block'; attId: string; defId: string; blitz: boolean;
    phase: 'pay' | 'paid' | 'roll' | 'offer' | 'choose' | 'resolve' | 'pushed' | 'followed' | 'done';
    dice: BlockFace[]; chooser: Coach; chosen: BlockFace | null;
    rerolled: boolean; defFrom: Sq | null; knockDef: boolean;
}
export interface PushFrame {
    kind: 'push'; pusherAt: Sq; targetId: string;
    phase: 'start' | 'choose' | 'move' | 'chained';
    options: Sq[]; to: Sq | null; chooser: Coach;
}
export interface FollowUpFrame { kind: 'followUp'; attId: string; to: Sq }
export interface KnockDownFrame { kind: 'knockDown'; playerId: string; byId: string | null; phase: 'start' | 'bounce' }
export interface BounceFrame {
    kind: 'bounce'; from: Sq; phase: 'start' | 'catch'; catcherId: string | null;
    throwIn: boolean;                    // ball left the pitch at `from`: the crowd throws it back
}

export type Frame =
    | TurnFrame | ActivationFrame | StepFrame | RollFrame | BlockFrame
    | PushFrame | FollowUpFrame | KnockDownFrame | BounceFrame;

export interface TeamInfo { name: string; rerolls: number }

export interface MatchState {
    v: 1;
    ruleset: 'bb7';
    /** PRNG state. Server-only: stripped from every view sent to a client. */
    rng: [number, number, number, number];
    half: 1 | 2;
    turn: Record<Coach, number>;       // turns started this half
    active: Coach;
    receivingFirst: Coach;
    score: Record<Coach, number>;
    teams: Record<Coach, TeamInfo>;
    rerolls: Record<Coach, number>;
    rerollUsed: Record<Coach, boolean>;
    blitzUsed: boolean;
    turnover: boolean;
    scoredBy: Coach | null;            // set by a touchdown until the drive is reset
    players: Record<string, Player>;
    ball: Ball;
    stack: Frame[];
    /** Return register: a popped child frame leaves its result here for its parent. */
    ret: 'pass' | 'fail' | null;
    status: 'play' | 'over';
    seq: number;                       // number of actions applied
}

// ── Actions (what a coach sends) ─────────────────────────────────────────
export type Action =
    | { t: 'activate'; player: string; as: ActivationKind }
    | { t: 'endTurn' }
    | { t: 'step'; to: Sq }
    | { t: 'block'; target: string }
    | { t: 'endActivation' }
    | { t: 'reroll'; use: boolean }
    | { t: 'chooseDie'; i: number }
    | { t: 'pushTo'; to: Sq }
    | { t: 'followUp'; yes: boolean };

// ── Events (what happened) — drive the log, animations and match stats ──
export type GameEvent =
    | { e: 'turnStart'; coach: Coach; half: number; turn: number }
    | { e: 'turnEnd'; coach: Coach; turnover: boolean }
    | { e: 'activate'; player: string; as: ActivationKind }
    | { e: 'standUp'; player: string }
    | { e: 'move'; player: string; from: Sq; to: Sq }
    | { e: 'roll'; test: RollTest; player: string; die: number; target: number; mod: number; ok: boolean; reroll?: 'team' | string }
    | { e: 'blockDice'; att: string; def: string; dice: BlockFace[]; chooser: Coach }
    | { e: 'blockChoice'; face: BlockFace }
    | { e: 'push'; player: string; from: Sq; to: Sq | null }
    | { e: 'followUp'; player: string; to: Sq }
    | { e: 'knockedDown'; player: string; by: string | null }
    | { e: 'armour'; player: string; dice: [number, number]; mod: number; broken: boolean }
    | { e: 'injury'; player: string; dice: [number, number]; mod: number; result: 'stunned' | 'ko' | 'cas'; crowd?: boolean }
    | { e: 'ballBounce'; from: Sq; to: Sq; die: number }
    | { e: 'throwIn'; from: Sq; to: Sq }
    | { e: 'ballLands'; at: Sq }
    | { e: 'pickUp'; player: string }
    | { e: 'catch'; player: string }
    | { e: 'teamReroll'; coach: Coach }
    | { e: 'turnover'; coach: Coach; reason: string }
    | { e: 'touchdown'; player: string; coach: Coach }
    | { e: 'halfTime' }
    | { e: 'gameOver'; score: Record<Coach, number> };

export interface Awaiting { coach: Coach; prompt: Frame['kind'] }
