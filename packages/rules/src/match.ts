// Public API of the rules kernel.
//
//   newMatch(setup)                → { state, events }
//   legalActions(state, coach)     → Action[] this coach may send right now
//   apply(state, coach, action)    → { state, events }   (pure: input is not mutated)
//   awaiting(state)                → who the game is waiting for, or null when over
//   viewFor(state, who)            → what may be sent to a client (no PRNG state)
//   replay(setup, log)             → rebuild a match from its setup and action log
//
// A match is fully described by its setup (teams + seed) and the ordered list
// of { coach, action } it has received — that is what gets stored.

import { rulesOf } from './board.js';
import { startToss } from './kickoff.js';
import { resetDrive, startTurn } from './procedures.js';
import { procFor, run } from './registry.js';
import { roll, seedRng, type Ctx } from './rng.js';
import type { Action, Awaiting, Coach, FormationSpot, GameEvent, Induced, MatchState, Player, RulesetId, Sq, TeamFormations, TeamInfo } from './types.js';
import { startInducements } from './inducements.js';
import { pushFrame } from './procedures.js';

export interface PlayerDef {
    name: string; position: string;
    ma: number; st: number; ag: number; pa: number | null; av: number;
    skills?: string[];
    /** Loner (N+): the roll a team re-roll needs (default 4). */
    loner?: number;
    /** Sevens: the team's Veteran (his MA −1 already in `ma`). */
    veteran?: boolean;
    /** A Mercenary, hired for this match only (give him Loner 4+). */
    mercenary?: boolean;
    /** Team Captain: plays with Pro (given free, not on his sheet). */
    captain?: boolean;
}
export interface TeamDef {
    name: string; rerolls: number; apothecary?: boolean; players: PlayerDef[];
    /** Staff for the kick-off table (Cheering Fans, Brilliant Coaching, Pitch Invasion). Default 0, 0, 1. */
    cheerleaders?: number; assistantCoaches?: number; fanFactor?: number;
    /** Inducements: Bribes bought before the match. */
    bribes?: number;
    /** The other inducements bought for this match (Mercenaries come as players with `mercenary`). */
    inducements?: Induced;
    /** Team special rules, e.g. 'Bribery and Corruption' (the ones the engine knows act; the rest are ignored). */
    specialRules?: string[];
    /** The Lineman a team hires from, free, when it has fewer players than take the pitch (Sevens 7, Classic 11). */
    journeyman?: PlayerDef;
    /**
     * The coach's own Kicking and Receiving set-ups, per format: `player` is an index into `players`. The formation
     * button sets up from them, filling any gap (a player hurt or sent off) from the default formation.
     */
    formations?: Partial<Record<'bb7' | 'bb11', { kick?: TeamSpot[]; receive?: TeamSpot[] }>>;
}
export interface TeamSpot extends FormationSpot { player: number }
export interface MatchSetup {
    seed: string; home: TeamDef; away: TeamDef;
    /** 'bb7' Sevens, 'bb11' Classic; none = a v1 Sevens match ('bb7-v1'). */
    ruleset?: RulesetId;
    /**
     * Which rules the match was started under, for rules that change the order of play (none = 1). A stored match
     * replays from its log, so a new step in the sequence only comes in for matches started after it.
     * 2: Swarming (an extra set-up after both teams').
     * 3: a pass whose roll ends up below 1 after modifiers is a Fumbled Pass, not only a natural 1 (Nov 2026 errata).
     * 4: every Big Guy (not only one with Loner) may not Secure the Ball; a Distracted player may not intercept; Very Long Legs, Tentacles, Cloud Burster, and
     *    Monstrous Mouth against Strip Ball; a Blitz's Rush for the block takes every Rush modifier.
     * 5: Kick, Accurate, Leader, Bullseye, Big Hand, Extra Arms, Two Heads, Lethal Flight, Pile Driver, Put the Boot In, Quick Foul, Saboteur
     *    and Violent Innovator do what they say.
     */
    rules?: number;
    /** A play-off game: a draw after two halves goes to extra time, then to penalties (BB2025 p.83). */
    mustWin?: boolean;
}
/** What `rules` new matches get. */
export const RULES_VERSION = 5;
export interface LoggedAction { coach: Coach; action: Action }

export class IllegalAction extends Error {}

const teamInfo = (d: TeamDef, team: Coach, ruleset: RulesetId): TeamInfo => {
    // Extra Team Training, Temp Agency Cheerleaders and Part-time Assistant Coaches add to the team's own for the game
    const I = d.inducements ?? {};
    const cheer = (d.cheerleaders ?? 0) + (I.cheerleaders ?? 0), coaches = (d.assistantCoaches ?? 0) + (I.assistantCoaches ?? 0);
    return {
    name: d.name, rerolls: d.rerolls + (I.extraTraining ?? 0), apothecary: !!d.apothecary,
    ...(cheer ? { cheerleaders: cheer } : {}),
    ...(coaches ? { assistantCoaches: coaches } : {}),
    ...(d.fanFactor !== undefined ? { fanFactor: d.fanFactor } : {}),
    ...(d.specialRules?.length ? { specialRules: [...d.specialRules] } : {}),
    ...(ownFormations(d, team, ruleset) ? { formations: ownFormations(d, team, ruleset)! } : {}),
    ...(d.journeyman && d.specialRules?.some(r => UNDEATH.includes(r)) ? { raiseAs: {
        position: d.journeyman.position, ma: d.journeyman.ma, st: d.journeyman.st, ag: d.journeyman.ag, pa: d.journeyman.pa, av: d.journeyman.av,
        skills: [...(d.journeyman.skills ?? [])].filter(k => k !== 'Loner'),
    } } : {}),
    ...(d.journeyman && d.players.some(p => p.skills?.includes('Plague Ridden')) ? { plagueAs: {
        position: d.journeyman.position, ma: d.journeyman.ma, st: d.journeyman.st, ag: d.journeyman.ag, pa: d.journeyman.pa, av: d.journeyman.av,
        skills: [...(d.journeyman.skills ?? [])].filter(k => k !== 'Loner'),
    } } : {}),
    };
};
/** The team's saved formations for this format, with match player ids (players are `h1`, `h2`… in `players` order). */
function ownFormations(d: TeamDef, team: Coach, ruleset: RulesetId): TeamFormations | null {
    const f = d.formations?.[ruleset === 'bb11' ? 'bb11' : ruleset === 'bb7' ? 'bb7' : 'none' as 'bb7'];
    if (!f) return null;
    const ids = (spots?: TeamSpot[]) => spots?.filter(q => q.player >= 0 && q.player < d.players.length)
        .map(q => ({ player: `${team[0]}${q.player + 1}`, x: q.x, d: q.d }));
    const out: TeamFormations = {};
    if (f.kick?.length) out.kick = ids(f.kick);
    if (f.receive?.length) out.receive = ids(f.receive);
    return out.kick || out.receive ? out : null;
}
/** The rule's name in the rulebook, and as some team sheets spell it. */
export const UNDEATH = ['Masters of Undeath', 'Master of Undeath'];

/** Test shortcut formation (`quickStart`): not a legal BB7 set-up — lines touch at the middle. */
const FORMATION_HOME: Sq[] = [
    { x: 3, y: 10 }, { x: 5, y: 10 }, { x: 7, y: 10 },
    { x: 1, y: 12 }, { x: 5, y: 12 }, { x: 9, y: 12 }, { x: 5, y: 14 },
];
const mirror = (s: Sq, rows: number): Sq => ({ x: s.x, y: rows - 1 - s.y });

/**
 * The team's players, made up to the number that take the pitch with journeymen of its Lineman position (free,
 * for this match, with Loner) when the team is short and its ruleset hires them.
 */
export function lineUp(def: TeamDef, ruleset: RulesetId): (PlayerDef & { journeyman?: boolean })[] {
    const R = rulesOf({ ruleset });
    const short = R.onPitch - def.players.length;
    if (!def.journeyman || R.journeymanLoner === null || short <= 0) return def.players;
    const j = def.journeyman;
    const skills = [...(j.skills ?? []).filter(s => s !== 'Loner'), 'Loner'];
    return [...def.players, ...Array.from({ length: short }, (_, k) => ({
        ...j, name: short > 1 ? `Journeyman ${k + 1}` : 'Journeyman', skills, loner: R.journeymanLoner!, veteran: false, journeyman: true,
    }))];
}

function buildPlayers(team: Coach, def: TeamDef, rows: number, ruleset: RulesetId): Player[] {
    const formation = team === 'home' ? FORMATION_HOME : FORMATION_HOME.map(q => mirror(q, rows));
    return lineUp(def, ruleset).map((p, i) => {
        const slot = formation[i] ?? null;
        return {
            id: `${team[0]}${i + 1}`, team, name: p.name, position: p.position,
            ma: p.ma, st: p.st, ag: p.ag, pa: p.pa, av: p.av,
            skills: [...(p.skills ?? []), ...(p.captain && !p.skills?.includes('Pro') ? ['Pro'] : [])],
            at: slot ? { ...slot } : null, state: slot ? 'standing' : 'reserve', slot,
            acted: false, moveUsed: 0, stunnedThisTurn: false, usedThisTurn: [],
            distracted: false, usedPro: false, playedThisDrive: false,
            ...(p.loner ? { loner: p.loner } : {}), ...(p.veteran ? { veteran: true } : {}), ...(p.journeyman ? { journeyman: true } : {}),
            ...(p.mercenary ? { mercenary: true } : {}), ...(p.captain ? { captain: true } : {}),
        };
    });
}

export interface NewMatchOptions {
    /** Tests only: skip toss, set-up and kick-off; this team starts with the ball on the ground in its half. */
    quickStart?: boolean;
}

/**
 * A new match starts at the coin toss. With `quickStart` (tests) the first die is
 * the coin (1–3: home receives) and play begins at once from a fixed formation.
 */
export function newMatch(setup: MatchSetup, forced: number[] = [], opts: NewMatchOptions = {}): { state: MatchState; events: GameEvent[] } {
    const players: Record<string, Player> = {};
    const rs = setup.ruleset ?? 'bb7-v1';
    for (const p of [...buildPlayers('home', setup.home, rulesOf(setup).rows, rs), ...buildPlayers('away', setup.away, rulesOf(setup).rows, rs)]) players[p.id] = p;
    const state: MatchState = {
        v: 1, ruleset: setup.ruleset ?? 'bb7-v1', rng: seedRng(setup.seed), ...(setup.rules ? { rules: setup.rules } : {}),
        half: 1, turn: { home: 0, away: 0 }, active: 'home', receivingFirst: 'home',
        score: { home: 0, away: 0 },
        teams: {
            home: teamInfo(setup.home, 'home', rs),
            away: teamInfo(setup.away, 'away', rs),
        },
        rerolls: { home: 0, away: 0 },
        rerollUsed: { home: false, away: false },
        used: { blitz: false, pass: false, handoff: false, foul: false, ttm: false, ktm: false, secure: false, bomb: false, punt: false }, turnover: false, scoredBy: null,
        players, ball: { at: null, carrier: null },
        stack: [], ret: null, status: 'play', seq: 0,
        kicker: null, weather: null, fansBonus: null, apothecaryUsed: { home: false, away: false }, diver: null,
        ...(setup.mustWin ? { mustWin: true } : {}),
        ...(setup.home.bribes || setup.away.bribes ? { bribes: { home: setup.home.bribes ?? 0, away: setup.away.bribes ?? 0 } } : {}),
    };
    state.rerolls = { home: state.teams.home.rerolls, away: state.teams.away.rerolls };
    const ctx: Ctx = { events: [], forced: [...forced] };
    for (const p of Object.values(players)) if (p.journeyman) ctx.events.push({ e: 'journeyman', player: p.id });
    // Riotous Rookies, Prayers to Nuffle, Desperate Measures: before the toss (choices to make wait on a 'pregame' frame)
    const choices = startInducements(state, ctx, setup);
    if (opts.quickStart) {
        state.receivingFirst = roll(state, ctx) <= 3 ? 'home' : 'away';
        state.kicker = state.receivingFirst === 'home' ? 'away' : 'home';
        state.weather = 'Perfect Conditions';
        resetDrive(state, state.receivingFirst);
        startTurn(state, ctx, state.receivingFirst);
    } else {
        for (const p of Object.values(state.players)) { p.at = null; p.state = 'reserve'; }
        if (choices.length) pushFrame(state, { kind: 'pregame', queue: choices });
        else startToss(state, ctx);
    }
    run(state, ctx);
    return { state, events: ctx.events };
}

/** Canonical JSON (sorted keys) so actions compare by value. */
const canon = (v: unknown): string =>
    JSON.stringify(v, (_k, val) =>
        val && typeof val === 'object' && !Array.isArray(val)
            ? Object.fromEntries(Object.entries(val).sort(([a], [b]) => (a < b ? -1 : 1)))
            : val);

export function awaiting(state: MatchState): Awaiting | null {
    if (state.status === 'over') return null;
    const top = state.stack[state.stack.length - 1];
    if (!top) return null;
    const l = procFor(top).legal(state, top);
    return l ? { coach: l.coach, prompt: top.kind } : null;
}

export function legalActions(state: MatchState, coach: Coach): Action[] {
    if (state.status === 'over') return [];
    const top = state.stack[state.stack.length - 1];
    if (!top) return [];
    const l = procFor(top).legal(state, top);
    return l && l.coach === coach ? l.actions : [];
}

export function apply(state: MatchState, coach: Coach, action: Action, forced: number[] = []):
    { state: MatchState; events: GameEvent[] } {
    if (action.t === 'concede') {
        // Not on any coach's list of moves: it is always open to both, whoever is to act.
        if (state.status === 'over') throw new IllegalAction(`${coach} may not concede: the match is over`);
        const next = structuredClone(state);
        next.status = 'over';
        next.conceded = coach;
        next.seq += 1;
        return { state: next, events: [{ e: 'conceded', coach }, { e: 'gameOver', score: { ...next.score } }] };
    }
    const key = canon(action);
    if (!legalActions(state, coach).some(a => canon(a) === key))
        throw new IllegalAction(`${coach} may not ${key} now`);
    const next = structuredClone(state);
    const ctx: Ctx = { events: [], forced: [...forced] };
    const top = next.stack[next.stack.length - 1]!;
    procFor(top).handle(next, top, action, ctx);
    run(next, ctx);
    next.seq += 1;
    return { state: next, events: ctx.events };
}

export function replay(setup: MatchSetup, log: LoggedAction[], opts: NewMatchOptions = {}): MatchState {
    let { state } = newMatch(setup, [], opts);
    for (const { coach, action } of log) state = apply(state, coach, action).state;
    return state;
}

export type MatchView = Omit<MatchState, 'rng'>;

export function viewFor(state: MatchState, _who: Coach | 'spectator'): MatchView {
    // Nothing on the pitch is hidden from either coach except the dice to come.
    const { rng: _rng, ...view } = structuredClone(state);
    return view;
}
