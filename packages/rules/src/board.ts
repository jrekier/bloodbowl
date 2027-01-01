// Geometry and board queries. The pitch comes from the match's ruleset:
// Sevens (BB7) 11 × 20, Classic (BB11) 15 × 26.
// Coordinates: x = column 0..cols-1, y = row 0..rows-1.
// Home attacks towards y = 0 (scores in row 0); away towards y = rows-1.

import type { Coach, MatchState, Player, RulesetId, Sq } from './types.js';

export interface Ruleset {
    id: RulesetId;
    name: string;
    cols: number;
    rows: number;
    turnsPerHalf: number;
    maxRush: number;
    /** Players on the pitch per drive. */
    onPitch: number;
    /** Columns in each wide zone, and how many players each may hold at set-up. */
    wide: number;
    wideMax: number;
    /** Line of scrimmage row for each team; each sets up from it back to its end zone. */
    los: Record<Coach, number>;
    /** Only line-of-scrimmage players in the centre field (between the wide zones) count towards the three. */
    losCentreOnly: boolean;
    /** Kick-off deviation distance: Sevens rolls 2D6 and keeps the lower, Classic a D6. */
    kickDistance: 'low2d6' | 'd6';
    /** Throw-in distance: Sevens D6+2, Classic 2D6. */
    throwIn: 'd6+2' | '2d6';
    /** Kick-off table differences. */
    kickoff: {
        /** 4: Alert Defence (kicking players step one square, Sevens) or Solid Defence (set up again, Classic). */
        four: 'Alert Defence' | 'Solid Defence';
        /** How many players: D3 + this, for result 4, Quick Snap and Charge!. */
        fourPlus: number; snapPlus: number; chargePlus: number;
        /** Time-out: clocks go back if the kicking team's turn marker (or, v1, either team's) is on this turn or later. */
        timeOutFrom: number; timeOutBy: 'kicker' | 'either';
        /** Pitch Invasion: one random player (Sevens) or D3 (Classic). */
        invasion: 'one' | 'd3';
        /** High Kick only if the ball comes down in the receiving team's set-up area (Sevens: not in No Man's Land). */
        highKickInZone: boolean;
        /** Get the Ref: a Bribe each (current rules) or a re-roll each (v1). */
        getTheRef: 'bribe' | 'reroll';
        /** Cheerleaders, assistant coaches and Fan Factor added to the kick-off rolls; Brilliant Coaching re-roll lost at the end of the drive. */
        staff: boolean;
    };
    /** Injury table: Sevens names the casualty from the injury roll; Classic makes a D16 Casualty Roll. */
    injury: 'sevens' | 'standard';
    /** Apothecary: Classic patches a KO up Stunned in place and re-rolls a casualty; Sevens sends the player to the reserves. */
    apothecary: 'standard' | 'reserves';
    /** Argue the Call: the lowest D6 that overturns a send-off; whether a 1 stops a team arguing again. null: no arguing (v1). */
    argue: { from: number; banOnOne: boolean } | null;
    /** Journeymen hired free to make up the numbers: their Loner target (Sevens 5+, Classic 4+); null: none (v1). */
    journeymanLoner: number | null;
    /** BB2025 Secure the Ball: a once-a-turn action, move to the loose ball and pick it up on a 2+. false: not in v1. */
    secureTheBall: boolean;
    /** The weather table's effects on play (heat, sun, rain, blizzard). false: v1 only showed the weather. */
    weatherEffects: boolean;
}

const SEVENS_PITCH = { cols: 11, rows: 20, turnsPerHalf: 6, maxRush: 2, onPitch: 7, wide: 2, los: { home: 13, away: 6 } } as const;

export const RULESETS: Record<RulesetId, Ruleset> = {
    // Sevens (Spike! Journal 22). Each team sets up in its own 7 rows, No Man's Land (6 rows) between the lines;
    // at most 1 per wide zone, 3 in the centre field on the line.
    bb7: {
        id: 'bb7', name: 'Sevens', ...SEVENS_PITCH, wideMax: 1, losCentreOnly: true,
        kickDistance: 'low2d6', throwIn: 'd6+2',
        kickoff: { four: 'Alert Defence', fourPlus: 1, snapPlus: 1, chargePlus: 1, timeOutFrom: 5, timeOutBy: 'kicker', invasion: 'one', highKickInZone: true, getTheRef: 'bribe', staff: true },
        injury: 'sevens', apothecary: 'reserves', argue: { from: 5, banOnOne: false }, journeymanLoner: 5, secureTheBall: true, weatherEffects: true,
    },
    // Classic (BB2025): each half is 13 rows, the lines meet at the halfway line; wide zones 4 squares, at most 2 players each.
    bb11: {
        id: 'bb11', name: 'Classic', cols: 15, rows: 26, turnsPerHalf: 8, maxRush: 2, onPitch: 11, wide: 4, wideMax: 2, los: { home: 13, away: 12 }, losCentreOnly: true,
        kickDistance: 'd6', throwIn: '2d6',
        kickoff: { four: 'Solid Defence', fourPlus: 3, snapPlus: 3, chargePlus: 3, timeOutFrom: 6, timeOutBy: 'kicker', invasion: 'd3', highKickInZone: false, getTheRef: 'bribe', staff: true },
        injury: 'standard', apothecary: 'standard', argue: { from: 6, banOnOne: true }, journeymanLoner: 4, secureTheBall: true, weatherEffects: true,
    },
    // Sevens as the v1 app played it. Matches created before rulesets existed replay under it, so their stored
    // action logs stay valid; new matches name 'bb7' or 'bb11'.
    'bb7-v1': {
        id: 'bb7-v1', name: 'Sevens', ...SEVENS_PITCH, wideMax: 2, losCentreOnly: false,
        kickDistance: 'low2d6', throwIn: '2d6',
        kickoff: { four: 'Solid Defence', fourPlus: 3, snapPlus: 1, chargePlus: 1, timeOutFrom: 4, timeOutBy: 'either', invasion: 'one', highKickInZone: false, getTheRef: 'reroll', staff: false },
        injury: 'sevens', apothecary: 'reserves', argue: null, journeymanLoner: null, secureTheBall: false, weatherEffects: false,
    },
};
/** The Sevens ruleset (kept for callers that only ever play Sevens). */
export const BB7 = RULESETS.bb7;
/** Classic (11-a-side) is the only ruleset on the big pitch. */
export const isClassic = (s: HasRules) => rulesOf(s).id === 'bb11';

/** Anything that knows its ruleset: a match state, a view, a setup. A setup without one is a v1 Sevens match. */
export type HasRules = { ruleset?: RulesetId };
export const rulesOf = (s: HasRules): Ruleset => RULESETS[s.ruleset ?? 'bb7-v1'] ?? RULESETS['bb7-v1'];

export const sqEq = (a: Sq | null, b: Sq | null) => !!a && !!b && a.x === b.x && a.y === b.y;
export const onPitch = (s: HasRules, q: Sq) => { const r = rulesOf(s); return q.x >= 0 && q.x < r.cols && q.y >= 0 && q.y < r.rows; };
export const adjacent = (a: Sq, b: Sq) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) === 1;

export const DIRS: Sq[] = [
    { x: -1, y: -1 }, { x: 0, y: -1 }, { x: 1, y: -1 },
    { x: -1, y: 0 },                   { x: 1, y: 0 },
    { x: -1, y: 1 },  { x: 0, y: 1 },  { x: 1, y: 1 },
];

export const neighbours = (s: HasRules, q: Sq) => DIRS.map(d => ({ x: q.x + d.x, y: q.y + d.y })).filter(n => onPitch(s, n));

export const has = (p: Player, skill: string) => p.skills.includes(skill);

/** A skill the engine has played since match rules 5: a match started before goes on, and replays, without it. */
export const learnt = (s: MatchState, p: Player, skill: string) => (s.rules ?? 1) >= 5 && has(p, skill);

export function playerAt(state: MatchState, s: Sq): Player | undefined {
    for (const p of Object.values(state.players)) if (sqEq(p.at, s)) return p;
    return undefined;
}

export const isStanding = (p: Player) => p.state === 'standing' && p.at !== null;
export const onField = (p: Player) => p.at !== null;
/** Take Root: a Rooted player can't move, follow up, be pushed back or leave his square (it ends when he goes down). */
export const isRooted = (p: Player) => !!p.rooted && p.state === 'standing' && p.at !== null;

/**
 * Where this player may Jump (over an adjacent Prone or Stunned player, to an empty square next to that player but not
 * next to himself) or, with Leap, leap (over any adjacent square to any empty square two away). Pogo has its own action.
 */
export function jumpSquares(state: MatchState, p: Player): Sq[] {
    if (!p.at || has(p, 'Pogo')) return [];
    const leap = has(p, 'Leap');
    const out: Sq[] = [];
    for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== 2) continue;
        const q = { x: p.at.x + dx, y: p.at.y + dy };
        if (!onPitch(state, q) || playerAt(state, q)) continue;
        if (leap || Object.values(state.players).some(m => m.at && (m.state === 'prone' || m.state === 'stunned')
            && adjacent(m.at, p.at!) && adjacent(m.at, q))) out.push(q);
    }
    return out;
}

/** On the Ball: the players of `team` who may still use it (at kick-off: Open ones only, none marked). */
export function onTheBallPlayers(state: MatchState, team: Coach, context: 'pass' | 'kick', used: string[] = []): Player[] {
    const them = team === 'home' ? 'away' : 'home';
    return Object.values(state.players).filter(p => p.team === team && isStanding(p) && !p.distracted && has(p, 'On the Ball')
        && !used.includes(p.id) && (context === 'pass' || markers(state, p.at!, them).length === 0));
}

/** Monstrous Mouth: a Chomped player can't leave his square on his own while the one who bit him marks him (a push still moves him). */
export const isChomped = (p: Player) => !!p.chomped?.length && p.at !== null;
/** A Chomp ends for good the moment the biter no longer marks his man. */
export function settleChomps(s: MatchState) {
    for (const p of Object.values(s.players)) {
        if (!p.chomped) continue;
        p.chomped = p.chomped.filter(id => { const q = s.players[id]; return !!q && !!p.at && isStanding(q) && !q.distracted && adjacent(q.at!, p.at); });
        if (!p.chomped.length) delete p.chomped;
    }
}
/** Bloodlust (X+): the number he needs, 0 without it. */
export const bloodlust = (p: Player) => Number(p.skills.map(k => /^Bloodlust \((\d)\+\)$/.exec(k)?.[1]).find(Boolean) ?? 0);
/** The Thrall Linemen beside him a thirsty Vampire may bite, standing or not. */
export const thralls = (s: MatchState, p: Player) => !p.at ? [] : Object.values(s.players).filter(m =>
    m.team === p.team && m.id !== p.id && m.at && m.position === 'Thrall Lineman' && adjacent(m.at, p.at!));
/** Squig Restraint: a Standing team-mate with it within 3 squares, and he needn't roll for Squig Rage. */
export const restrained = (s: MatchState, p: Player) => Object.values(s.players).some(m => m.team === p.team && m.id !== p.id && isStanding(m)
    && has(m, 'Squig Restraint') && Math.max(Math.abs(m.at!.x - p.at!.x), Math.abs(m.at!.y - p.at!.y)) <= 3);
/** Tentacles: of those marking the square a player leaves, the one who'd hold him best (null: none). */
export function tentacler(s: MatchState, from: Sq, mover: Player): Player | null {
    if ((s.rules ?? 1) < 4 || has(mover, 'Ball & Chain')) return null;
    return markers(s, from, mover.team === 'home' ? 'away' : 'home').filter(e => has(e, 'Tentacles')).sort((a, b) => b.st - a.st)[0] ?? null;
}

/** Very Long Legs (from match rules 4): +1 to Jump and Leap, +2 to intercept. */
export const longLegs = (state: MatchState, p: Player) => has(p, 'Very Long Legs') && (state.rules ?? 1) >= 4;

/** The Jump / Leap test's modifier: the more marked of the square he leaves and the one he lands in (Very Long Legs: +1). */
export function jumpMod(state: MatchState, p: Player, from: Sq, to: Sq): number {
    const team = p.team === 'home' ? 'away' : 'home';
    const m = 0 - Math.max(markers(state, from, team).length, markers(state, to, team).length);
    return (has(p, 'Leap') && m < -1 ? m + 1 : m) + (longLegs(state, p) ? 1 : 0);
}

/** Standing players of `team` adjacent to square s (i.e. whose tackle zone covers it). */
/** Standing players of `team` next to square s. Distracted players exert no tackle zone unless includeDistracted. */
export function markers(state: MatchState, s: Sq, team: Coach, exceptId?: string, includeDistracted = false): Player[] {
    return Object.values(state.players).filter(p =>
        p.team === team && p.id !== exceptId && isStanding(p) && (includeDistracted || !p.distracted) && adjacent(p.at!, s));
}

/** How many rows a team sets up in (its line of scrimmage is row 0): Sevens 7, Classic 13. */
export const setupDepth = (ruleset: RulesetId) => { const r = rulesOf({ ruleset }); return r.rows - r.los.home; };

// ── Set-up geometry: each team sets up from its line of scrimmage back to its end zone;
// wide zones are the outer `wide` columns each side.
export const losRow = (s: HasRules, team: Coach) => rulesOf(s).los[team];
export const setupRows = (s: HasRules, team: Coach): [number, number] =>
    (team === 'home' ? [rulesOf(s).los.home, rulesOf(s).rows - 1] : [0, rulesOf(s).los.away]);
export const inSetupZone = (s: HasRules, team: Coach, q: Sq) => onPitch(s, q) && q.y >= setupRows(s, team)[0] && q.y <= setupRows(s, team)[1];
export const wideSide = (s: HasRules, q: Sq): 'left' | 'right' | null => { const r = rulesOf(s); return q.x < r.wide ? 'left' : q.x >= r.cols - r.wide ? 'right' : null; };
export const inWideZone = (s: HasRules, q: Sq) => wideSide(s, q) !== null;
/** A kick must land outside the kicking team's set-up zone. */
export const kickTargetOk = (s: HasRules, kicker: Coach, q: Sq) => onPitch(s, q) && !inSetupZone(s, kicker, q);

export const endZoneRow = (s: HasRules, team: Coach) => (team === 'home' ? 0 : rulesOf(s).rows - 1);

/** Assists for `forTeam` on a block against `target` (excluding the two blockers). */
/**
 * Assists for `forTeam` against `target`. `block`: a Block (Guard works there, not on a Foul).
 * Guard: he assists however many opponents mark him — unless, during his own team's turn, one of them has Defensive.
 * Eye Gouge: a player gouged since his last activation gives none.
 */
export function assists(state: MatchState, forTeam: Coach, target: Player, att: Player, def: Player, block = true): number {
    const enemy: Coach = forTeam === 'home' ? 'away' : 'home';
    return Object.values(state.players).filter(h => {
        if (h.team !== forTeam || h.id === att.id || h.id === def.id || !isStanding(h) || h.distracted || h.gouged) return false;
        if (!adjacent(h.at!, target.at!)) return false;
        // Marked by any enemy other than the player being blocked → no assist.
        const markedBy = markers(state, h.at!, enemy).filter(e => e.id !== target.id);
        if (markedBy.length === 0) return true;
        // Put the Boot In: he joins in a team-mate's Foul whoever marks him
        if (!block && forTeam === att.team && learnt(state, h, 'Put the Boot In')) return true;
        if (!block || !has(h, 'Guard')) return false;
        return !(state.active === h.team && markers(state, h.at!, enemy).some(e => has(e, 'Defensive')));
    }).length;
}

/** Squares of movement standing up costs (Jump Up: none). */
export const standCost = (p: Player) => (p.state === 'prone' && !has(p, 'Jump Up') ? Math.min(3, p.ma) : 0);

export const maxRush = (p: Player) => 2 + (has(p, 'Sprint') ? 1 : 0);

/** Dodge modifier into `to` from `from`: −1 per marker at `to` (Stunty ignores these), −1 per Prehensile Tail marking `from`. */
export function dodgeMod(s: MatchState, p: Player, from: Sq, to: Sq): number {
    const enemy: Coach = p.team === 'home' ? 'away' : 'home';
    // Titchy: +1 to his own dodges, and marking by a Titchy player costs nobody anything
    const tz = has(p, 'Stunty') ? 0 : markers(s, to, enemy).filter(e => !has(e, 'Titchy')).length;
    const tails = markers(s, from, enemy).filter(e => has(e, 'Prehensile Tail')).length;
    return (has(p, 'Titchy') ? 1 : 0) + (learnt(s, p, 'Two Heads') ? 1 : 0) - tz - tails;
}

/** A pick-up's modifier, `raw` being the weather's and the markers': Big Hand ignores what counts against him, Extra Arms adds 1. */
export const handMod = (s: MatchState, p: Player, raw: number) => (learnt(s, p, 'Big Hand') ? Math.max(0, raw) : raw) + armsMod(s, p);
/** Extra Arms: +1 to catch, pick up or intercept the ball. */
export const armsMod = (s: MatchState, p: Player) => (learnt(s, p, 'Extra Arms') ? 1 : 0);

/** Kick: the player who takes the kick-off with it, if one stands off the line of scrimmage and out of the wide zones. */
export const kickSpecialist = (s: MatchState, team: Coach): Player | null => Object.values(s.players).find(p => p.team === team && isStanding(p) && learnt(s, p, 'Kick')
    && p.at!.y !== losRow(s, team) && !inWideZone(s, p.at!)) ?? null;

/** Leader: his re-roll for the half is still there, and a player with the skill is on the pitch to call it. */
export const leaderReady = (s: MatchState, team: Coach) => !!s.leader?.[team]
    && Object.values(s.players).some(p => p.team === team && p.at !== null && has(p, 'Leader'));

/** Does this team play under a special rule (e.g. 'Bribery and Corruption')? */
export const hasRule = (s: MatchState, c: Coach, rule: string) => !!s.teams[c].specialRules?.includes(rule);

/** The Big Guys whose profile has no Loner (BB2025 keywords): the app keeps no keywords, so they go by their position. */
const BIG_GUYS = /\b(Troll|Treeman|Mummy|Tomb Guardian|Ogre Blocker|Ogre Runt Punter|Pump Wagon)\b/;
/**
 * A Big Guy: a player with Loner on his own profile (journeymen get theirs from the hire) or, from match rules 4 on,
 * one of the positions above.
 */
export const isBigGuy = (s: MatchState, p: Player) => !p.journeyman
    && (p.skills.includes('Loner') || ((s.rules ?? 1) >= 4 && BIG_GUYS.test(p.position) && !/Slayer/.test(p.position)));

/**
 * BB2025 Secure the Ball (Core Rules p.59): may this player declare it now? Once a turn; the ball loose on the pitch;
 * no Standing, non-Distracted opponent within 2 squares of it; not a Big Guy, not Unsteady (nor No Ball, who can't hold it).
 */
export function canSecureTheBall(s: MatchState, p: Player): boolean {
    const ball = s.ball.at;
    if (!rulesOf(s).secureTheBall || s.used.secure || !ball || s.ball.carrier || !p.at) return false;
    if (isBigGuy(s, p) || p.skills.includes('Unsteady') || p.skills.includes('No Ball')) return false;
    return !Object.values(s.players).some(e => e.team !== p.team && isStanding(e) && !e.distracted
        && Math.max(Math.abs(e.at!.x - ball.x), Math.abs(e.at!.y - ball.y)) <= 2);
}

/**
 * The weather's modifier to a roll (Core Rules, Weather Table): Pouring Rain −1 to pick up, catch or intercept the ball;
 * Very Sunny −1 to Passing Ability tests (passes, Throw Team-Mate); Blizzard −1 to Rush rolls (it fails on a 1 or 2).
 */
export function weatherMod(s: MatchState, roll: 'ball' | 'pass' | 'rush'): number {
    if (!rulesOf(s).weatherEffects) return 0;
    const w = s.weather;
    return (roll === 'ball' && w === 'Pouring Rain') || (roll === 'pass' && w === 'Very Sunny') || (roll === 'rush' && w === 'Blizzard') ? -1 : 0;
}
/** Blizzard: only Quick or Short passes. */
export const blizzardPasses = (s: MatchState) => rulesOf(s).weatherEffects && s.weather === 'Blizzard';

/** May this team use a team re-roll now? (Its turn, none used this turn, one left — the Team Mascot's counts.) */
export const teamRerollReady = (s: MatchState, team: Coach) =>
    team === s.active && !s.rerollUsed[team] && (s.rerolls[team] > 0 || !!s.extras?.[team]?.mascotLeft || leaderReady(s, team));

/** Rush modifier: the weather, Drunkard (−1), and Moles Under the Pitch (a Prayer of the other side's): −1. */
export function rushMod(s: MatchState, p: Player): number {
    const them: Coach = p.team === 'home' ? 'away' : 'home';
    return weatherMod(s, 'rush') - (s.extras?.[them]?.prayers.includes('Moles Under the Pitch') ? 1 : 0) - (has(p, 'Drunkard') ? 1 : 0);
}

/**
 * Disturbing Presence: −1 to an opponent's pass, team-mate throw, bomb, interception or catch for each player of the
 * other side with the skill within 3 squares of him (any on the pitch).
 */
export function disturbance(state: MatchState, p: Player): number {
    if (!p.at) return 0;
    let n = 0;
    for (const e of Object.values(state.players))
        if (e.team !== p.team && e.at && Math.max(Math.abs(e.at.x - p.at.x), Math.abs(e.at.y - p.at.y)) <= 3 && has(e, 'Disturbing Presence')) n++;
    return n;
}

/** The Goblin keyword (Hobgoblins and Night Goblins have it too; Snotlings and Gnoblars don't). */
const isGoblin = (p: Player) => /goblin/i.test(p.position);
/**
 * Animosity: does this player bear one against that team-mate? "Animosity" is the (all) form; "Animosity (Goblin)"
 * (Underworld Denizens' Skaven) counts only for team-mates with the keyword.
 */
export const animosityTo = (p: Player, mate: Player) => has(p, 'Animosity') || (has(p, 'Animosity (Goblin)') && isGoblin(mate));
/** Player keywords the app doesn't keep yet, read off the position: Troll (not a Troll Slayer). */
export const isTroll = (p: Player) => /\bTroll\b/.test(p.position) && !/Slayer/.test(p.position);
