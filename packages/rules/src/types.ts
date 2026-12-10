// Core data types. Everything here is plain JSON: no classes, no functions,
// no object references (players are referred to by id). A MatchState can be
// stored, sent and restored at any point — including mid-decision.

export type Coach = 'home' | 'away';
export const other = (c: Coach): Coach => (c === 'home' ? 'away' : 'home');

export interface Sq { x: number; y: number }

export type PlayerState = 'standing' | 'prone' | 'stunned' | 'reserve' | 'ko' | 'cas' | 'sentOff';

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
    /** Bone Head / Really Stupid / Animal Savagery failed: no tackle zone, no assists until he next activates. */
    distracted: boolean;
    /** Eye Gouge: pushed back by an Eye Gouger, he gives no assists until he next activates. */
    gouged?: boolean;
    /** Shadowing: times used this turn (up to his MA). */
    shadowed?: number;
    /** Loner (N+): the roll a team re-roll needs (default 4). */
    loner?: number;
    /** Hired free for this match to make up the numbers. */
    journeyman?: boolean;
    /** Sevens: the team's Veteran (a Lineman, MA −1 already applied) and whether his once-a-game re-roll is spent. */
    veteran?: boolean;
    veteranUsed?: boolean;
    usedPro: boolean;         // Pro is once per activation
    /** Kick-off "Dodgy Snack": stats to restore when the drive ends. */
    restore?: { ma: number; av: number };
    /** Sweltering Heat: collapsed at the end of the last drive, sits this one out in the reserves. */
    heat?: boolean;
    playedThisDrive: boolean; // for Secret Weapon
    /** How bad a casualty is: Badly Hurt, Seriously Hurt, Serious Injury, Lasting Injury, Dead. */
    casualty?: Casualty;
}

export type Casualty = 'bh' | 'sh' | 'si' | 'li' | 'dead';

export interface Ball { at: Sq | null; carrier: string | null }

// ── Procedure stack frames ───────────────────────────────────────────────
// Blood Bowl is a stack of nested decisions (turn → activation → move step →
// dodge → reroll offer…). Each frame is a small serialisable record; the
// engine in procedures.ts advances the top frame until one needs a coach.

export type ActivationKind = 'move' | 'block' | 'blitz' | 'pass' | 'handoff' | 'foul' | 'ttm' | 'secure';
export type Weather = 'Sweltering Heat' | 'Very Sunny' | 'Perfect Conditions' | 'Pouring Rain' | 'Blizzard';
/** Actions a team may declare only once per turn. */
export type OncePerTurn = 'blitz' | 'pass' | 'handoff' | 'foul' | 'ttm' | 'secure';

export interface TurnFrame {
    kind: 'turn'; coach: Coach; ended: boolean;
    /** Kick-off "Charge!": a free turn of Move / Blitz for this many players; it is not a game turn. */
    charge?: number;
}
export interface ActivationFrame {
    kind: 'activation'; playerId: string; as: ActivationKind;
    phase: 'start' | 'traits' | 'savage' | 'standing' | 'standRoll' | 'jumpUp' | 'act';
    blockDone: boolean;          // blitz/block: the block has been thrown
    done: boolean;               // pass / hand-off / foul / TTM: the action itself has happened
    handedOff?: boolean;         // Give and Go: hand-off made, may keep moving
    savageTargets?: string[];    // Animal Savagery: team-mates he may lash out at
    /** Something has happened in this action that can't be taken back (a trait roll, standing up): no cancelling. */
    committed?: boolean;
    /** Bone Head / Really Stupid distraction he carried in, restored if the action is cancelled. */
    wasDistracted?: boolean;
}
export interface StepFrame {
    kind: 'step'; playerId: string; from: Sq; to: Sq;
    phase: 'start' | 'rush' | 'preDodge' | 'dodge' | 'enter' | 'pickup';
    needDodge: boolean;
}
export type RollTest = 'rush' | 'dodge' | 'pickup' | 'catch' | 'standUp' | 'landing' | 'trait' | 'pro';
export interface RollFrame {
    kind: 'roll'; test: RollTest; playerId: string;
    target: number; mod: number;         // success: d6 !== 1 && (d6 === 6 || d6 + mod >= target)
    phase: 'roll' | 'offer';
    rolls: number[];
    noSkillReroll: boolean;              // e.g. Tackle cancels Dodge
    rerolled: boolean;                   // only one reroll of any kind per roll
    rerollSource: string | null;         // 'team' or the skill used
    offer?: 'Pro' | 'Veteran' | 'team' | null;   // which reroll the coach is being offered
    from?: Sq;                           // dodge: the square being left (Diving Tackle)
    divers?: string[];                   // dodge: opponents who may Diving Tackle
    dived?: boolean;
    breakTackle?: boolean;               // Break Tackle bonus already folded in
    trait?: 'Bone Head' | 'Really Stupid' | 'Animal Savagery' | 'Unchannelled Fury' | 'Loner';
    secure?: boolean;                    // pickup: the Secure the Ball roll (2+, no Sure Hands)
}
export type BlockFace = 'ATT_DOWN' | 'BOTH_DOWN' | 'PUSH' | 'STUMBLE' | 'POW';
export interface BlockFrame {
    kind: 'block'; attId: string; defId: string; blitz: boolean;
    phase: 'pay' | 'paid' | 'roll' | 'offer' | 'choose' | 'vetOffer' | 'resolve' | 'pushed' | 'followed' | 'done';
    dice: BlockFace[]; chooser: Coach; chosen: BlockFace | null;
    rerolled: boolean; defFrom: Sq | null; knockDef: boolean;
    second?: boolean;            // Frenzy's second block
    faChecked?: boolean;         // Foul Appearance: the D6 before the dice has been rolled
    multi?: boolean;             // Multiple Block: one of two blocks at ST −2, no follow-up
    stab?: boolean;              // Stab / Projectile Vomit instead of block dice
    vomit?: boolean;
}
export interface PushFrame {
    kind: 'push'; pusherAt: Sq; targetId: string;
    phase: 'start' | 'choose' | 'move' | 'chained';
    options: Sq[]; to: Sq | null; chooser: Coach;
    /** The blocker (not set on a chain push): Eye Gouge. */
    byId?: string;
    /** Side Step: the pushed player's coach picks any free square next to him. */
    sideStep?: boolean;
}
export interface FollowUpFrame { kind: 'followUp'; attId: string; to: Sq }
export interface KnockDownFrame {
    kind: 'knockDown'; playerId: string; byId: string | null; phase: 'start' | 'bounce';
    quiet?: boolean;                     // never a turnover (e.g. a thrown team-mate without the ball)
    armourMod?: number;                  // fouls: assists and Dirty Player
    foul?: boolean;
    /** Lone Fouler: a foul with no assists on either side may re-roll a failed armour roll. */
    loneFouler?: boolean;
    /** Arm Bar: he fell dodging away from an Arm Bar player: +1 on armour or injury. */
    armBar?: string;
}
export interface BounceFrame {
    kind: 'bounce'; from: Sq; phase: 'start' | 'catch' | 'land'; catcherId: string | null;
    throwIn: boolean;                    // ball left the pitch at `from`: the crowd throws it back
    catchMod?: number;                   // 'land': extra modifier on the first catch (e.g. -1 inaccurate pass)
    kickoff?: Coach;                     // a kicked ball (value: the kicking team): off the pitch or in the kicker's half = touchback
    /** A pass, throw-in or kick-off landing (not a bounce): a Diving Catch player beside the square may try for it. */
    dc?: boolean;
    /** An accurate pass arriving in its target square: +1 to a Diving Catch player's catch there. */
    aimed?: boolean;
}
export type PassResult = 'accurate' | 'inaccurate' | 'fumble';
export interface PassFrame {
    kind: 'pass'; passerId: string; to: Sq; target: number; rangeLabel: string;
    phase: 'roll' | 'offer' | 'flight' | 'intercept' | 'land' | 'done';
    rolls: number[]; result: PassResult | null;
    passSkillUsed: boolean; teamRerollUsed: boolean; offer: 'Pass' | 'Veteran' | 'team' | null;
    vetUsed?: boolean;                   // the Veteran's once-a-game re-roll went on this pass
    landing: Sq | null; interceptors: string[];
}
/** Pushed below a pass / hand-off / thrown carrier: once the ball settles, a turnover unless `team` holds it. */
export interface PossessionFrame { kind: 'possession'; team: Coach; always?: boolean }
export interface TtmFrame {
    kind: 'ttm'; throwerId: string; missileId: string; to: Sq;
    phase: 'hungry' | 'throw' | 'fly' | 'land' | 'landed';
    quality: 'superb' | 'subpar' | 'fumble' | null;
    at: Sq | null; hadBall: boolean;
}

export interface TossFrame { kind: 'toss'; winner: Coach }
/** 'quickSnap' and 'alertDefence' move chosen players one square each; 'solidDefence' sets some up again. */
export type SetupMode = 'setup' | 'solidDefence' | 'quickSnap' | 'alertDefence';
export interface SetupFrame {
    kind: 'setup'; coach: Coach; mode: SetupMode;
    limit?: number;                      // solid defence / quick snap: how many players may move
    moved: string[];
    origins?: Record<string, Sq | null>; // where each player started (quick snap: one square from here)
}
export type KickoffEvent =
    | 'Get the Ref' | 'Time-Out' | 'Solid Defence' | 'Alert Defence' | 'High Kick' | 'Cheering Fans' | 'Brilliant Coaching'
    | 'Changing Weather' | 'Quick Snap' | 'Charge!' | 'Dodgy Snack' | 'Pitch Invasion';
export interface KickFrame {
    kind: 'kick'; kicker: Coach;
    phase: 'aim' | 'event' | 'land' | 'highKick' | 'caught' | 'touchback';
    aim: Sq | null; spot: Sq | null; event: KickoffEvent | null; highKick: boolean;
}
export interface ApothecaryFrame {
    kind: 'apothecary'; playerId: string; result: 'ko' | 'cas';
    /** Where he went down (Classic: a patched-up KO is Stunned there), and whether the crowd did it. */
    at?: Sq | null; crowd?: boolean;
}
/**
 * A fouler the referee caught: Argue the Call, then perhaps a Bribe. He stays in his square until it is settled.
 * `secretWeapon`: the end of a drive he played in — only a Bribe can keep him (no turnover either way).
 */
export interface SentOffFrame { kind: 'sentOff'; playerId: string; phase: 'argue' | 'bribe'; secretWeapon?: boolean }
/** The rest of a drive's start (KO recovery, set-ups, the kick), waiting under Secret Weapon bribe decisions. */
export interface DriveFrame { kind: 'drive'; kicker: Coach }
export type Frame =
    | TurnFrame | ActivationFrame | StepFrame | RollFrame | BlockFrame
    | PushFrame | FollowUpFrame | KnockDownFrame | BounceFrame
    | PassFrame | PossessionFrame | TtmFrame
    | TossFrame | SetupFrame | KickFrame | ApothecaryFrame | SentOffFrame | DriveFrame;

export interface TeamInfo {
    name: string; rerolls: number; apothecary: boolean; cheerleaders?: number; assistantCoaches?: number; fanFactor?: number;
    /** Team special rules that act in play, e.g. 'Bribery and Corruption'. */
    specialRules?: string[];
}

/** 'bb7' Sevens, 'bb11' Classic, 'bb7-v1' Sevens as the v1 app played it (matches created before rulesets). */
export type RulesetId = 'bb7' | 'bb11' | 'bb7-v1';

export interface MatchState {
    v: 1;
    /** 'bb7' Sevens, 'bb11' Classic (11-a-side). */
    ruleset: RulesetId;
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
    used: Record<OncePerTurn, boolean>;
    turnover: boolean;
    scoredBy: Coach | null;            // set by a touchdown until the drive is reset
    players: Record<string, Player>;
    ball: Ball;
    stack: Frame[];
    /** Return register: a popped child frame leaves its result here for its parent. */
    ret: 'pass' | 'fail' | 'touchback' | null;
    status: 'play' | 'over';
    conceded?: Coach | null;           // who gave up, if the match ended that way
    seq: number;                       // number of actions applied
    kicker: Coach | null;              // the current drive
    weather: Weather | null;
    fansBonus: Coach | 'both' | null;  // Cheering Fans: +1 assist on that team's next block
    apothecaryUsed: Record<Coach, boolean>;
    /** Brilliant Coaching re-rolls: lost at the end of the drive if unused (spent before the team's own). */
    driveRerolls?: Record<Coach, number>;
    /** Bribes in hand: bought as inducements, or from Get the Ref. */
    bribes?: Record<Coach, number>;
    /** Bribery and Corruption: the once-per-game re-roll of a 1 when arguing the call has been used. */
    corruptionUsed?: Record<Coach, boolean>;
    /** Classic: a team that rolled a 1 when arguing the call may not argue again this game. */
    noArguing?: Record<Coach, boolean>;
    diver: string | null;              // Diving Tackle: lands in the vacated square once the dodger moves
}

// ── Actions (what a coach sends) ─────────────────────────────────────────
export type Action =
    | { t: 'activate'; player: string; as: ActivationKind }
    | { t: 'endTurn' }
    | { t: 'step'; to: Sq }
    | { t: 'block'; target: string }
    /** Multiple Block: block two players he marks, one after the other, at ST −2, no follow-up. */
    | { t: 'multiBlock'; targets: [string, string] }
    | { t: 'endActivation' }
    /** Take back the action just declared, while nothing has happened yet: the player hasn't acted after all. */
    | { t: 'cancelActivation' }
    | { t: 'reroll'; use: boolean }
    | { t: 'chooseDie'; i: number }
    | { t: 'pushTo'; to: Sq }
    | { t: 'followUp'; yes: boolean }
    | { t: 'throw'; to: Sq }
    | { t: 'intercept'; player: string | null }
    | { t: 'handoff'; to: string }
    | { t: 'foul'; target: string }
    | { t: 'throwMate'; missile: string; to: Sq }
    | { t: 'tossChoice'; kick: boolean }
    | { t: 'setupMove'; player: string; to: Sq | null }
    | { t: 'setupAuto' }
    | { t: 'setupDone' }
    | { t: 'kick'; to: Sq }
    | { t: 'touchback'; player: string }
    | { t: 'highKick'; player: string | null }
    | { t: 'divingTackle'; player: string | null }
    | { t: 'lashOut'; target: string }
    | { t: 'apothecary'; use: boolean }
    | { t: 'argue'; use: boolean }
    | { t: 'bribe'; use: boolean }
    | { t: 'stab'; target: string }
    | { t: 'vomit'; target: string }
    /** Either coach, at any moment before full time: the match ends and the other side wins. */
    | { t: 'concede' };

// ── Events (what happened) — drive the log, animations and match stats ──
export type GameEvent =
    | { e: 'turnStart'; coach: Coach; half: number; turn: number }
    | { e: 'turnEnd'; coach: Coach; turnover: boolean }
    | { e: 'activate'; player: string; as: ActivationKind }
    | { e: 'cancelActivation'; player: string; as: ActivationKind }
    | { e: 'standUp'; player: string }
    | { e: 'move'; player: string; from: Sq; to: Sq }
    | { e: 'roll'; test: RollTest; player: string; die: number; target: number; mod: number; ok: boolean; reroll?: 'team' | string; trait?: string; secure?: true }
    | { e: 'blockDice'; att: string; def: string; dice: BlockFace[]; chooser: Coach }
    | { e: 'blockChoice'; face: BlockFace }
    | { e: 'push'; player: string; from: Sq; to: Sq | null }
    | { e: 'followUp'; player: string; to: Sq }
    | { e: 'knockedDown'; player: string; by: string | null; at?: Sq }
    | { e: 'armour'; player: string; dice: [number, number]; mod: number; broken: boolean }
    | { e: 'injury'; player: string; dice: [number, number]; mod: number; result: 'stunned' | 'ko' | 'cas'; crowd?: boolean; at?: Sq }
    | { e: 'ballBounce'; from: Sq; to: Sq; die: number }
    | { e: 'throwIn'; from: Sq; to: Sq }
    | { e: 'ballLands'; at: Sq }
    | { e: 'pickUp'; player: string }
    | { e: 'catch'; player: string }
    | { e: 'teamReroll'; coach: Coach }
    | { e: 'turnover'; coach: Coach; reason: string }
    | { e: 'touchdown'; player: string; coach: Coach }
    | { e: 'pass'; player: string; to: Sq; range: string; die: number; target: number; result: PassResult; reroll?: string }
    | { e: 'scatter'; from: Sq; to: Sq; die: number }
    | { e: 'intercept'; player: string; die: number; target: number; ok: boolean }
    | { e: 'handoff'; player: string; to: string }
    | { e: 'foul'; player: string; target: string }
    | { e: 'sentOff'; player: string; secretWeapon?: boolean }
    | { e: 'argue'; player: string; die: number; ok: boolean; banned: boolean }
    | { e: 'bribe'; player: string; die: number; ok: boolean; secretWeapon?: boolean }
    | { e: 'casualty'; player: string; result: Casualty; die?: number }
    | { e: 'alwaysHungry'; player: string; die: number; eatDie?: number; eaten?: boolean; missile: string }
    | { e: 'throwMate'; player: string; missile: string; to: Sq; die: number; target: number; result: 'superb' | 'subpar' | 'fumble' }
    | { e: 'crashLanding'; missile: string; onto: string }
    | { e: 'toss'; winner: Coach; kick?: boolean }
    | { e: 'kick'; kicker: Coach; aim: Sq; spot: Sq; dir: number; dist: number }
    | { e: 'kickoffEvent'; event: KickoffEvent; dice: [number, number]; detail: string }
    | { e: 'weather'; weather: Weather }
    | { e: 'heat'; die: number; players: string[] }
    | { e: 'touchback'; player?: string }
    | { e: 'koRecovery'; player: string; die: number; ok: boolean }
    | { e: 'trait'; player: string; trait: string; die: number; target: number; ok: boolean }
    | { e: 'lashOut'; player: string; target: string }
    | { e: 'skill'; player: string; skill: string; detail?: string }
    | { e: 'apothecary'; player: string; result: 'ko' | 'cas'; die?: number; now?: Casualty | 'stunned' | 'reserve' }
    | { e: 'regeneration'; player: string; die: number; ok: boolean }
    | { e: 'stab'; player: string; target: string }
    | { e: 'vomit'; player: string; target: string; die: number; ok: boolean }
    | { e: 'driveStart'; kicker: Coach; half: number }
    | { e: 'journeyman'; player: string }
    | { e: 'halfTime' }
    | { e: 'conceded'; coach: Coach }
    | { e: 'gameOver'; score: Record<Coach, number> };

export interface Awaiting { coach: Coach; prompt: Frame['kind'] }
