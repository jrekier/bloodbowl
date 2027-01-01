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
    /** Take Root: rooted to the spot until the drive ends or he goes down. */
    rooted?: boolean;
    /** Shadowing: times used this turn (up to his MA). */
    shadowed?: number;
    /** Loner (N+): the roll a team re-roll needs (default 4). */
    loner?: number;
    /** Hired free for this match to make up the numbers. */
    journeyman?: boolean;
    /** Sevens: the team's Veteran (a Lineman, MA −1 already applied) and whether his once-a-game re-roll is spent. */
    veteran?: boolean;
    veteranUsed?: boolean;
    /** Team Captain: plays with Pro (given free). */
    captain?: boolean;
    usedPro: boolean;         // Pro is once per activation
    /** Kick-off "Dodgy Snack": stats to restore when the drive ends. */
    restore?: { ma: number; av: number };
    /** Sweltering Heat: collapsed at the end of the last drive, sits this one out in the reserves. */
    heat?: boolean;
    playedThisDrive: boolean; // for Secret Weapon
    /** Bloodlust failed: he must bite a Thrall before he passes, hands off or scores, or as his activation ends. */
    thirsty?: boolean;
    /** Monstrous Mouth: the players who have Chomped him and still mark him; he can't leave his square on his own. */
    chomped?: string[];
    /** How bad a casualty is: Badly Hurt, Seriously Hurt, Serious Injury, Lasting Injury, Dead. */
    casualty?: Casualty;
    /** Zapped by a Sports-Wizard: a Frog until the end of the drive; his own profile to restore. */
    frog?: { ma: number; st: number; ag: number; pa: number | null; av: number; skills: string[] };
    /** Sevens Desperate Measure "You Dope!": +1 ST or AG for the game; may pass out at the end of each drive he plays. */
    doped?: boolean;
    /** Sevens Desperate Measure "Hangover": sits out the first drive. */
    hangover?: boolean;
    /** Hired for this match only: a Mercenary (Loner 4+), or a Riotous Rookie. */
    mercenary?: boolean;
    /** Masters of Undeath: raised from an opponent killed in this match (`from` is the dead player's id). */
    raised?: string;
    /** You Dope!: passed out at the end of the drive, no recovery roll before the next one. */
    passedOut?: boolean;
}

export type Casualty = 'bh' | 'sh' | 'si' | 'li' | 'dead';

export interface Ball { at: Sq | null; carrier: string | null }

// ── Procedure stack frames ───────────────────────────────────────────────
// Blood Bowl is a stack of nested decisions (turn → activation → move step →
// dodge → reroll offer…). Each frame is a small serialisable record; the
// engine in procedures.ts advances the top frame until one needs a coach.

export type ActivationKind = 'move' | 'block' | 'blitz' | 'pass' | 'handoff' | 'foul' | 'ttm' | 'ktm' | 'secure' | 'bomb' | 'punt' | 'gaze' | 'chain';
export type Weather = 'Sweltering Heat' | 'Very Sunny' | 'Perfect Conditions' | 'Pouring Rain' | 'Blizzard';
/** Actions a team may declare only once per turn. */
/** (`punt` is missing, so false, in matches saved before Punt.) */
export type OncePerTurn = 'blitz' | 'pass' | 'handoff' | 'foul' | 'ttm' | 'ktm' | 'secure' | 'bomb' | 'punt';

export interface TurnFrame {
    kind: 'turn'; coach: Coach; ended: boolean;
    /** Kick-off "Charge!": a free turn of Move / Blitz for this many players; it is not a game turn. */
    charge?: number;
    /** The last action declared this turn (Razzle-dazzle: that player may take a second one). */
    last?: { player: string; as: ActivationKind };
    /** Sports Espionage has been offered for this turn's turnover. */
    espionage?: boolean;
}
export interface ActivationFrame {
    kind: 'activation'; playerId: string; as: ActivationKind;
    phase: 'start' | 'traits' | 'savage' | 'standing' | 'rootRoll' | 'standRoll' | 'jumpUp' | 'animosity' | 'act' | 'lust' | 'bite' | 'rage';
    blockDone: boolean;          // blitz/block: the block has been thrown
    done: boolean;               // pass / hand-off / foul / TTM: the action itself has happened
    handedOff?: boolean;         // Give and Go: hand-off made, may keep moving
    savageTargets?: string[];    // Animal Savagery: team-mates he may lash out at
    /** Something has happened in this action that can't be taken back (a trait roll, standing up): no cancelling. */
    committed?: boolean;
    /** Bone Head / Really Stupid distraction he carried in, restored if the action is cancelled. */
    wasDistracted?: boolean;
    /** Sevens Desperate Measure played with this action: Grudge Match (a foul he can't be sent off for), Set Piece (a 2+ pass and catch), Razzle-dazzle (his second action). */
    dm?: Measure;
    /** Pogo: used this activation. */
    pogoed?: boolean;
    /** Hit and Run: his free square after the block has been taken. */
    hitAndRun?: boolean;
    /** Animosity: the pass or hand-off waiting on his D6 (a 1 and he refuses, his activation over). */
    animosity?: Action;
    /** Squig Rage: rolled for this activation / his roll failed and he must throw a Block / no one to block (`savage` phase: pick a team-mate, or nobody). */
    raged?: boolean; mustBlock?: boolean; raging?: boolean;
    /** Jump Up got him up for a Block Action: no Special Action in its place. */
    jumpedUp?: boolean;
    /** Fumblerooski: he leaves the ball in the square he moves out of next. */
    leaveBall?: boolean;
    /** Quick Foul: he has fouled and may move on, but not foul again. */
    fouled?: boolean;
    /** Animosity: the D6 has been passed for the action now being made. */
    animosityOk?: boolean;
}
export interface StepFrame {
    kind: 'step'; playerId: string; from: Sq; to: Sq;
    phase: 'start' | 'rush' | 'preDodge' | 'dodge' | 'leap' | 'leapt' | 'enter' | 'banana' | 'entered' | 'pickup';
    needDodge: boolean;
    /** Pogo: a jump over the square between, two squares in one go (an Agility test, no dodge, no negative modifiers). */
    pogo?: boolean;
    /** Pogo: rushes still to roll for it. */
    rushLeft?: number;
    /** Hit and Run: a free square (no Move Allowance, no rush, no dodge). */
    free?: boolean;
    /** A Jump over a Prone or Stunned player, or a Leap over any square: two squares, an Agility test with the markers'
     *  modifier (Leap takes one off it, to no better than −1), no dodge. */
    jump?: boolean;
    /** Tentacles have been rolled for on this step. */
    tentacled?: boolean;
    /** On the Ball: a move in the other side's turn (no turnover if he falls). */
    otb?: boolean;
}
export type RollTest = 'rush' | 'dodge' | 'pickup' | 'catch' | 'standUp' | 'landing' | 'trait' | 'pro' | 'jump';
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
    trait?: 'Bone Head' | 'Really Stupid' | 'Animal Savagery' | 'Unchannelled Fury' | 'Loner' | 'Steady Footing' | 'Take Root' | 'Animosity' | 'Bloodlust' | 'Squig Rage';
    swoop?: boolean;                     // landing: Swoop may re-roll it
    secure?: boolean;                    // pickup: the Secure the Ball roll (2+, no Sure Hands)
}
export type BlockFace = 'ATT_DOWN' | 'BOTH_DOWN' | 'PUSH' | 'STUMBLE' | 'POW';
export interface BlockFrame {
    kind: 'block'; attId: string; defId: string; blitz: boolean;
    phase: 'pay' | 'paid' | 'trick' | 'trickBall' | 'dumpOff' | 'roll' | 'offer' | 'choose' | 'vetOffer' | 'resolve' | 'pushed' | 'followed' | 'done';
    dice: BlockFace[]; chooser: Coach; chosen: BlockFace | null;
    rerolled: boolean; defFrom: Sq | null; knockDef: boolean;
    second?: boolean;            // Frenzy's second block
    faChecked?: boolean;         // Foul Appearance: the D6 before the dice has been rolled
    multi?: boolean;             // Multiple Block: one of two blocks at ST −2, no follow-up
    stab?: boolean;              // Stab / Projectile Vomit / Breathe Fire instead of block dice
    vomit?: boolean;
    breathe?: boolean;
    saw?: boolean;               // Chainsaw Attack
    chomp?: boolean;             // Monstrous Mouth
    gaze?: boolean;              // Hypnotic Gaze
    /** Thrown by a Ball & Chain player moving into him: no Foul Appearance, no Trickster, no follow-up. */
    chain?: boolean;
    /** Trickster has been offered for this block. */
    trickAsked?: boolean;
    /** A loose ball a pushed player landed on: it bounces once the follow-up has been decided. */
    pendingBounce?: Sq;
    /** Dump-off has been offered for this block. */
    dumpChecked?: boolean;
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
export interface FollowUpFrame {
    kind: 'followUp'; attId: string; to: Sq;
    /** Taunt: the pushed player's coach decides first whether the blocker must follow up. */
    taunt?: string;
}
export interface KnockDownFrame {
    kind: 'knockDown'; playerId: string; byId: string | null; phase: 'start' | 'bounce' | 'steadyRoll' | 'safeHands' | 'sabotage';
    quiet?: boolean;                     // never a turnover (e.g. a thrown team-mate without the ball)
    armourMod?: number;                  // fouls: assists and Dirty Player
    foul?: boolean;
    /** Lone Fouler: a foul with no assists on either side may re-roll a failed armour roll. */
    loneFouler?: boolean;
    /** Arm Bar: he fell dodging away from an Arm Bar player: +1 on armour or injury. */
    armBar?: string;
    /** Lethal Flight: the thrown team-mate who landed on him, +1 on armour or injury. */
    flight?: string;
    /** Who did it with a Special Action (Violent Innovator). */
    special?: string;
    /** Saboteur: he is asked / his weapon went off / it didn't. */
    sabotage?: 'ask' | 'bang' | 'done';
    /** Hit by an exploding bomb while already down: an armour roll only (no fall, no turnover). */
    blast?: boolean;
    /** He fell over (failed rush, dodge or jump): the turnover's reason, and the squares the step would have used. */
    fell?: { reason: string; squares: number };
    /** Steady Footing has been rolled for this knock-down. */
    steady?: boolean;
    /** Safe Pair of Hands: he is asked where to put the ball down / has put it down. */
    safeHands?: 'ask' | 'done';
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
    /** Set Piece (Sevens Desperate Measure): the receiver catches on a 2+ whatever his Agility. */
    setPiece?: boolean;
}
export type PassResult = 'accurate' | 'inaccurate' | 'fumble';
export interface PassFrame {
    kind: 'pass'; passerId: string; to: Sq; target: number; rangeLabel: string;
    /** 'aim': a bomb just caught, its catcher must throw it again (pick a target). */
    phase: 'aim' | 'roll' | 'offer' | 'flight' | 'intercept' | 'land' | 'done';
    rolls: number[]; result: PassResult | null;
    /** A Bombardier's bomb is thrown, not the ball. */
    bomb?: boolean;
    passSkillUsed: boolean; teamRerollUsed: boolean; offer: 'Pass' | 'Veteran' | 'Pro' | 'team' | null;
    proUsed?: boolean;                   // Pro's re-roll went on this pass
    vetUsed?: boolean;                   // the Veteran's once-a-game re-roll went on this pass
    setPiece?: boolean;                  // Set Piece: accurate on a 2+, caught on a 2+
    landing: Sq | null; interceptors: string[];
    /** On the Ball has been offered to the other side for this pass. */
    otb?: boolean;
    /** Dump-off: a Quick Pass in the other side's turn; it can't cause a turnover. */
    dumpOff?: boolean;
    /** Hail Mary Pass: any square, rolled as a Long Bomb, never better than inaccurate, no interception. */
    hail?: boolean;
}
/** Ball & Chain: one square of a Ball & Chain move (the throw-in template facing `dir`, a D6 for the square). */
export interface ChainFrame {
    kind: 'chain'; playerId: string; dir: Sq; to: Sq | null; phase: 'start' | 'rush' | 'enter' | 'after';
    /** He rolled a 1 to Rush: he falls once the square is dealt with. */
    tripped?: boolean;
    /** A Prone or Stunned player being pushed aside: then an Armour roll. */
    struck?: string;
}
/**
 * On the Ball: after a pass is aimed (each of the other side's players with the Skill, one at a time) or after the
 * kick deviates (one Open player of the receiving team), a move of up to 3 squares — no Rush; at kick-off not into
 * the kicking team's half. Someone falling over ends it for everyone.
 */
export interface OnTheBallFrame {
    kind: 'onTheBall'; team: Coach; context: 'pass' | 'kick';
    playerId: string | null; left: number; used: string[];
    /** His movement before (it's restored after: the move isn't his activation). */
    saved?: number;
    /** Kick-off: the kicking team (whose half he can't enter) and where the ball will come down. */
    kicker?: Coach; ball?: Sq;
}
/** A bomb at rest or caught: whoever stands where it lands tries to catch it, else it explodes there. */
export interface BombFrame {
    kind: 'bomb'; at: Sq; phase: 'land' | 'catch' | 'explode'; catcherId: string | null;
    /** -1 for an inaccurate throw. */
    catchMod: number;
    /** Who threw it last. */
    by?: string;
}
/** Pushed below a pass / hand-off / thrown carrier: once the ball settles, a turnover unless `team` holds it. */
/** After the ball moved: a turnover unless `team` has it. `punt`: only if the other side has it (on the ground is fine). */
export interface PossessionFrame { kind: 'possession'; team: Coach; always?: boolean; punt?: boolean }
export interface TtmFrame {
    kind: 'ttm'; throwerId: string; missileId: string; to: Sq;
    phase: 'hungry' | 'throw' | 'swoop' | 'fly' | 'scatter' | 'bullseye' | 'land' | 'landed';
    /** Bullseye: the scatters one at a time, `next` the square of the one just rolled; one of them may be rolled again. */
    scatter?: { at: Sq; left: number; out?: boolean; next?: Sq; used?: boolean };
    /** Swoop: the way he faces (null: he scatters as usual). */
    swoop?: Sq | null;
    quality: 'superb' | 'subpar' | 'fumble' | null;
    at: Sq | null; hadBall: boolean;
    /** A Kick Team-mate (BB2025): as a throw, but a fumble hurts the kicked player (Stunned counts as KO). */
    kick?: boolean;
}

/** Pile Driver: his man is down; a free Foul on him, and then he lies down himself. */
export interface PileFrame { kind: 'pile'; playerId: string; targetId: string; phase: 'ask' | 'down' }

/** `extra`: the roll-off for extra time (BB2025 p.83): no weather, no new half for the inducements, re-rolls as they are. */
export interface TossFrame { kind: 'toss'; winner: Coach; extra?: true }
/**
 * 'quickSnap' and 'alertDefence' move chosen players one square each; 'solidDefence' sets some up again; 'swarming'
 * (after both set-ups) puts up to D3 more Linemen from the reserves on the pitch (`limit` is rolled when it starts).
 */
export type SetupMode = 'setup' | 'solidDefence' | 'quickSnap' | 'alertDefence' | 'swarming';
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
    phase: 'aim' | 'otb' | 'event' | 'land' | 'highKick' | 'caught' | 'touchback';
    aim: Sq | null; spot: Sq | null; event: KickoffEvent | null; highKick: boolean;
}
export interface ApothecaryFrame {
    kind: 'apothecary'; playerId: string; result: 'ko' | 'cas';
    /** Where he went down (Classic: a patched-up KO is Stunned there), and whether the crowd did it. */
    at?: Sq | null; crowd?: boolean;
    /** Who caused it with a Block (Plague Ridden). */
    by?: string;
}
/**
 * A fouler the referee caught: Argue the Call, then perhaps a Bribe. He stays in his square until it is settled.
 * `secretWeapon`: the end of a drive he played in — only a Bribe can keep him (no turnover either way).
 */
export interface SentOffFrame { kind: 'sentOff'; playerId: string; phase: 'argue' | 'bribe'; secretWeapon?: boolean }
/** The rest of a drive's start (KO recovery, set-ups, the kick), waiting under Secret Weapon bribe decisions. */
export interface DriveFrame { kind: 'drive'; kicker: Coach }

// ── Inducements ──────────────────────────────────────────────────────────
/** Prayers to Nuffle (BB2025: D16; Sevens: a D8 table of eight of them). */
export type Prayer =
    | 'Treacherous Trapdoor' | 'Friends with the Ref' | 'Stiletto' | 'Iron Man' | 'Knuckle Dusters' | 'Bad Habits'
    | 'Greasy Cleats' | 'Blessing of Nuffle' | 'Moles Under the Pitch' | 'Perfect Passing' | 'Dazzling Catching'
    | 'Fan Interaction' | 'Fouling Frenzy' | 'Throw a Rock' | 'Under Scrutiny' | 'Intensive Training';
/** Sevens Desperate Measures (D8). */
export type Measure =
    | 'You Dope!' | 'Razzle-dazzle' | 'Hangover' | 'Grudge Match' | 'Set Piece' | 'Sports Espionage' | 'Discarded Banana Skin' | 'Magic Scroll';
/** Inducements bought for a match (TeamDef.inducements): how many of each. Bribes and Mercenaries are given elsewhere. */
export interface Induced {
    prayers?: number; cheerleaders?: number; assistantCoaches?: number; mascot?: number; weatherMage?: number; kegs?: number;
    extraTraining?: number; mortuaryAssistant?: number; plagueDoctor?: number; riotousRookies?: number; wanderingApothecaries?: number;
    chef?: number; biasedReferee?: number; bugman?: number; wizard?: number; desperateMeasures?: number;
    /** Debug (Practice with ?debug): these Prayers and Desperate Measures instead of rolling for them. Part of the setup, so replays match. */
    debugPrayers?: Prayer[]; debugMeasures?: Measure[];
}
/** What a team's inducements leave it with during the match. */
export interface TeamExtras {
    /** Prayers to Nuffle in force for the game. */
    prayers: Prayer[];
    /** Desperate Measures still to use. */
    measures: Measure[];
    /** +1 each to KO recovery: Blitzer's Best Kegs, Bugman's XXXX. */
    kegs: number;
    /** Team Mascot: owned, and its re-roll still there this half. */
    mascot: boolean; mascotLeft: boolean;
    weatherMage: boolean;
    /** Sports-Wizard spells still to cast (bought, or a Magic Scroll). */
    wizard: number;
    wandering: number;
    mortuary: boolean; plagueDoctor: boolean; chef: boolean; biasedRef: boolean;
    /** Josef Bugman's Dwarven Wisdom (once per game), still to use. */
    bugman: boolean;
    /** Prayer "Throw a Rock", still to use. */
    rock: boolean;
    /**
     * What was rolled before the game, in order, for the screen to show: each roll's results (duplicates that were
     * re-rolled first, the one that stood last) and what it did.
     */
    rolls?: NuffleRoll[];
}
export interface NuffleRoll { table: 'prayer' | 'measure'; results: string[]; detail: string }
/** Before the toss: a Prayer or Desperate Measure that needs the coach to pick. */
export interface PregameChoice { coach: Coach; what: 'Iron Man' | 'Knuckle Dusters' | 'Intensive Training' | 'Hangover'; player?: string }
export interface PregameFrame { kind: 'pregame'; queue: PregameChoice[] }
/** After both set-ups, before the kick: Josef Bugman's Dwarven Wisdom, You Dope!. Coaches still to be asked, kicker first. */
export interface PreKickFrame { kind: 'preKick'; order: Coach[] }
/** A Desperate Measure the coach may play now. Banana Skin: on the opponent who just stepped next to his player. */
export interface OfferFrame { kind: 'offer'; coach: Coach; what: 'Sports Espionage' | 'Discarded Banana Skin'; playerId?: string }
/** Weather Mage: the weather roll made, the coach picks a modifier (−2…+2). */
export interface MageFrame { kind: 'mage'; coach: Coach; dice: [number, number] }

export type Frame =
    | TurnFrame | ActivationFrame | StepFrame | RollFrame | BlockFrame
    | PushFrame | FollowUpFrame | KnockDownFrame | BounceFrame
    | PassFrame | BombFrame | PossessionFrame | TtmFrame
    | TossFrame | SetupFrame | KickFrame | ApothecaryFrame | SentOffFrame | DriveFrame
    | ChainFrame | PregameFrame | PreKickFrame | OfferFrame | MageFrame | OnTheBallFrame | PileFrame;

/**
 * One square of a team's own set-up: `x` across the pitch, `d` rows behind its line of scrimmage (0 = on the line),
 * so the same formation reads the same for home and away.
 */
export interface FormationSpot { x: number; d: number }
/** A team's own Kicking and Receiving set-ups for this match: which player stands where. */
export interface TeamFormations { kick?: (FormationSpot & { player: string })[]; receive?: (FormationSpot & { player: string })[] }

export interface TeamInfo {
    name: string; rerolls: number; apothecary: boolean; cheerleaders?: number; assistantCoaches?: number; fanFactor?: number;
    /** The coach's saved formations (the formation button uses them; gaps are filled from the default). */
    formations?: TeamFormations;
    /** Team special rules that act in play, e.g. 'Bribery and Corruption'. */
    specialRules?: string[];
    /** Masters of Undeath: the Lineman a dead opponent comes back as. */
    /** Plague Ridden: the Lineman a player killed by a Block comes back as. */
    plagueAs?: { position: string; ma: number; st: number; ag: number; pa: number | null; av: number; skills: string[] };
    raiseAs?: { position: string; ma: number; st: number; ag: number; pa: number | null; av: number; skills: string[] };
}

/** 'bb7' Sevens, 'bb11' Classic, 'bb7-v1' Sevens as the v1 app played it (matches created before rulesets). */
export type RulesetId = 'bb7' | 'bb11' | 'bb7-v1';

export interface MatchState {
    v: 1;
    /** 'bb7' Sevens, 'bb11' Classic (11-a-side). */
    ruleset: RulesetId;
    /** PRNG state. Server-only: stripped from every view sent to a client. */
    rng: [number, number, number, number];
    /** 3 is extra time, played only when the game must have a winner (`mustWin`) and is tied after two halves. */
    half: 1 | 2 | 3;
    /** A play-off game: a draw goes to extra time, then to penalties (BB2025 p.83). */
    mustWin?: boolean;
    /** Who won, when the score can't say: a penalty shoot-out. */
    winner?: Coach;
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
    /** The die of the last Jump / Leap / Pogo test, read once by the step (a natural 1 falls in his own square). */
    jumpDie?: number;
    status: 'play' | 'over';
    conceded?: Coach | null;           // who gave up, if the match ended that way
    seq: number;                       // number of actions applied
    kicker: Coach | null;              // the current drive
    weather: Weather | null;
    fansBonus: Coach | 'both' | null;  // Cheering Fans: +1 assist on that team's next block
    apothecaryUsed: Record<Coach, boolean>;
    /** Brilliant Coaching re-rolls: lost at the end of the drive if unused (spent before the team's own). */
    driveRerolls?: Record<Coach, number>;
    /** Leader: the re-roll each team's Leader brought for this half, until it is used; and the half it was given for. */
    leader?: Record<Coach, boolean>;
    leaderHalf?: number;
    /** Bribes in hand: bought as inducements, or from Get the Ref. */
    bribes?: Record<Coach, number>;
    /** Bribery and Corruption: the once-per-game re-roll of a 1 when arguing the call has been used. */
    corruptionUsed?: Record<Coach, boolean>;
    /** Masters of Undeath: the once-a-game Raise the Dead has been used. */
    /** Plague Ridden: used this game. */
    plagueUsed?: Partial<Record<Coach, boolean>>;
    undeathUsed?: Partial<Record<Coach, boolean>>;
    /** The setup's `rules` (which rules the match was started under; none = 1). */
    rules?: number;
    /** Classic: a team that rolled a 1 when arguing the call may not argue again this game. */
    noArguing?: Record<Coach, boolean>;
    diver: string | null;              // Diving Tackle: lands in the vacated square once the dodger moves
    /** Inducements in play (none when neither team bought any). */
    extras?: Record<Coach, TeamExtras>;
}

// ── Actions (what a coach sends) ─────────────────────────────────────────
export type Action =
    | { t: 'activate'; player: string; as: ActivationKind; dm?: Measure }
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
    /** A pass; a bomb thrown with the Throw Bomb action; or the bomb just caught, thrown on at once. */
    /** `hail`: a Hail Mary Pass. */
    | { t: 'throw'; to: Sq; hail?: true }
    | { t: 'intercept'; player: string | null }
    | { t: 'handoff'; to: string }
    /** Punt: kick the ball, the throw-in template facing `dir` (one square towards an End Zone or a sideline). */
    | { t: 'punt'; dir: Sq }
    /** Dump-off: a Quick Pass to `to` before the block is resolved (null: no). */
    | { t: 'dumpOff'; to: Sq | null }
    /** `saw`: with a Chainsaw (a D6 first: on a 1 it kicks back; else +3 to the Armour roll). */
    | { t: 'foul'; target: string; saw?: true }
    | { t: 'throwMate'; missile: string; to: Sq }
    | { t: 'tossChoice'; kick: boolean }
    | { t: 'setupMove'; player: string; to: Sq | null }
    | { t: 'setupAuto' }
    | { t: 'setupDone' }
    | { t: 'kick'; to: Sq }
    | { t: 'touchback'; player: string }
    | { t: 'highKick'; player: string | null }
    | { t: 'divingTackle'; player: string | null }
    /** Animal Savagery, or Squig Rage (which may be turned down: null, and he is Distracted). */
    | { t: 'lashOut'; target: string | null }
    /** Bloodlust: bite an adjacent Thrall Lineman; null (only as his activation ends): nobody. */
    | { t: 'bite'; target: string | null }
    /** Bloodlust failed on a Block Action: make it a Move Action instead. */
    | { t: 'toMove' }
    /** Fumblerooski: leave the ball in the square he moves out of next (or think better of it). */
    | { t: 'leaveBall'; on: boolean }
    | { t: 'saw'; target: string }
    | { t: 'chomp'; target: string }
    | { t: 'gaze'; target: string }
    /** Ball & Chain: one square, the throw-in template facing `dir`. */
    | { t: 'chain'; dir: Sq }
    /** Swoop: the throw-in template facing `dir`, or null to scatter as usual. */
    | { t: 'swoop'; dir: Sq | null }
    /** Trickster: to another free square beside the player attacking him, or null to stay. */
    | { t: 'trickster'; to: Sq | null }
    | { t: 'apothecary'; use: boolean }
    | { t: 'argue'; use: boolean }
    | { t: 'bribe'; use: boolean }
    | { t: 'stab'; target: string }
    /** Breathe Fire, in place of a Block (or a Blitz's Block). */
    | { t: 'breathe'; target: string }
    /** Brawler (one Both Down) or Hatred (one Player Down against its keyword): re-roll that one block die. */
    | { t: 'rerollDie'; skill: 'Brawler' | 'Hatred' | 'Pro'; i: number }
    /** Pogo: jump to a square two away, over whatever is between. */
    | { t: 'pogo'; to: Sq }
    | { t: 'otb'; player: string | null }
    | { t: 'otbStep'; to: Sq }
    | { t: 'otbStop' }
    | { t: 'jump'; to: Sq }
    | { t: 'safeHands'; to: Sq }
    /** Saboteur: try to set the weapon off as he goes down. */
    | { t: 'saboteur'; use: boolean }
    /** Pile Driver: the free Foul on the man he knocked down. */
    | { t: 'pileDriver'; use: boolean }
    /** Hit and Run: the free square after a Block or Stab, ending away from every opponent. */
    | { t: 'hitAndRun'; to: Sq }
    /** Taunt: the pushed player's coach makes the blocker follow up (yes), or leaves it to him (no). */
    | { t: 'taunt'; yes: boolean }
    | { t: 'vomit'; target: string }
    // ── inducements ──
    /** Before the toss: the player a Prayer or Desperate Measure goes to (Iron Man, Knuckle Dusters, Hangover). */
    | { t: 'choosePlayer'; player: string }
    /** Intensive Training: the skill. */
    | { t: 'chooseSkill'; skill: string }
    /** Before the kick: Josef Bugman's Dwarven Wisdom (set D3 players up again). */
    | { t: 'bugman' }
    /** Before the kick: You Dope! on one of his players. */
    | { t: 'youDope'; player: string; stat: 'st' | 'ag' }
    | { t: 'preKickDone' }
    /** Play the Desperate Measure on offer (Sports Espionage, Discarded Banana Skin), or not. */
    | { t: 'measure'; use: boolean }
    /** At the start of his turn: the Weather Mage's roll, then its modifier. */
    | { t: 'weatherMage' }
    | { t: 'weatherMod'; mod: number }
    /** At the start of his turn: the Prayer "Throw a Rock". */
    | { t: 'throwRock' }
    /** At the start of his turn (that is, between turns): the Sports-Wizard's spell. */
    | { t: 'fireball'; at: Sq }
    | { t: 'zap'; target: string }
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
    | { e: 'roll'; test: RollTest; player: string; die: number; target: number; mod: number; ok: boolean; reroll?: 'team' | string; trait?: string; secure?: true;
        /** A skill bonus weighed on a failed roll (Break Tackle): `used` if it turned the roll into a success, else kept for later. */
        bonus?: { skill: string; amount: number; used: boolean } }
    | { e: 'blockDice'; att: string; def: string; dice: BlockFace[]; chooser: Coach }
    | { e: 'blockChoice'; face: BlockFace }
    | { e: 'push'; player: string; from: Sq; to: Sq | null }
    | { e: 'followUp'; player: string; to: Sq }
    | { e: 'knockedDown'; player: string; by: string | null; at?: Sq }
    | { e: 'armour'; player: string; dice: [number, number]; mod: number; broken: boolean }
    | { e: 'injury'; player: string; dice: [number, number]; mod: number; result: 'stunned' | 'ko' | 'cas'; crowd?: boolean; at?: Sq }
    | { e: 'ballBounce'; from: Sq; to: Sq; die: number }
    | { e: 'throwIn'; from: Sq; to: Sq }
    | { e: 'punt'; player: string; dir: Sq; dirDie: number; distDie: number; to: Sq; out: boolean }
    | { e: 'ballLands'; at: Sq }
    /** A bomb went off: who stood in the square, and who beside it was hit (4+) or missed. `crowd`: it left the pitch. */
    | { e: 'explosion'; at: Sq; hit: string[]; missed: string[]; dice: number[]; crowd?: boolean }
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
    | { e: 'casualty'; player: string; result: Casualty; die?: number; decay?: true }   // decay: +1 on the die (Decay)
    | { e: 'alwaysHungry'; player: string; die: number; eatDie?: number; eaten?: boolean; missile: string }
    | { e: 'throwMate'; player: string; missile: string; to: Sq; die: number; target: number; result: 'superb' | 'subpar' | 'fumble'; kick?: boolean }
    | { e: 'crashLanding'; missile: string; onto: string }
    | { e: 'toss'; winner: Coach; kick?: boolean; extra?: true; rolls?: [number, number] }
    | { e: 'kick'; kicker: Coach; aim: Sq; spot: Sq; dir: number; dist: number; d6s?: number[]; kicker3?: string }   // kicker3: a player with Kick took it, the distance dice are D3s; d6s: the distance dice (one, or two when the lower counts)
    | { e: 'kickoffEvent'; event: KickoffEvent; dice: [number, number]; detail: string; drift?: number[] }   // drift: the D8s of a ball blown further (Changing Weather)
    | { e: 'weather'; weather: Weather }
    | { e: 'heat'; die: number; players: string[] }
    | { e: 'touchback'; player?: string }
    | { e: 'koRecovery'; player: string; die: number; ok: boolean; mod?: number }
    | { e: 'trait'; player: string; trait: string; die: number; target: number; ok: boolean }
    | { e: 'lashOut'; player: string; target: string }
    | { e: 'skill'; player: string; skill: string; detail?: string }
    | { e: 'apothecary'; player: string; result: 'ko' | 'cas'; die?: number; now?: Casualty | 'stunned' | 'reserve'; first?: Casualty; second?: Casualty }   // first, second: the two Casualty Rolls (classic)
    | { e: 'regeneration'; player: string; die: number; ok: boolean }
    | { e: 'stab'; player: string; target: string }
    | { e: 'vomit'; player: string; target: string; die: number; ok: boolean }
    /** Breathe Fire: the D6 (and −1 against ST 5+): `self` he's Knocked Down, `none`, `prone` the target is Placed Prone, `down` Knocked Down (a natural 6). */
    | { e: 'breathe'; player: string; target: string; die: number; mod: number; result: 'self' | 'none' | 'prone' | 'down' }
    | { e: 'driveStart'; kicker: Coach; half: number }
    | { e: 'journeyman'; player: string }
    /** Masters of Undeath: `from` (an opponent just killed) rises as `player`, in the reserves. */
    | { e: 'raised'; player: string; from: string; plague?: true }
    | { e: 'saw'; player: string; target: string; die: number; ok: boolean }
    | { e: 'chomp'; player: string; target: string; die: number; ok: boolean }
    | { e: 'gaze'; player: string; target: string; die: number; ok: boolean }
    /** Bloodlust: whom he bit (null: nobody, a turnover). */
    | { e: 'bite'; player: string; target: string | null }
    | { e: 'chain'; player: string; dir: Sq; die: number; to: Sq }
    /** Tentacles: `player` tries to hold `target` (D6 + his ST − theirs, 6+). */
    | { e: 'tentacles'; player: string; target: string; die: number; total: number; held: boolean }
    /** Anything an inducement does: a Prayer rolled, the Chef's pinch, a spell… */
    | { e: 'inducement'; coach: Coach; what: string; detail: string; player?: string; good?: boolean }
    | { e: 'halfTime' }
    | { e: 'conceded'; coach: Coach }
    | { e: 'gameOver'; score: Record<Coach, number>; winner?: Coach }
    | { e: 'extraTime' }
    | { e: 'penalties'; rolls: [number, number][]; winner: Coach };

export interface Awaiting { coach: Coach; prompt: Frame['kind'] }
