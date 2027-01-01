// A computer coach. Scripted, after botbowl's "Scripted Bots" tutorials: at the
// start of each activation it works down a priority list (stand up, score, safe
// blocks, pick up the ball, blitz, cage, support, risky blocks, stand up the
// rest, end turn) and picks the first thing worth doing, using the same planner
// the UI shows to humans (safest routes with odds, block dice, pass odds).
//
// It decides only from what a coach can see (viewFor: no dice to come), and keeps
// just a small plan per player for the current turn, so it can resume anywhere.
//
// It reads the game situation every decision (turns left in the half, the score)
// and bends the playbook to it: hold the ball and score on the last turn, hurry
// and gamble when behind with little time, sit on a lead, and take any block or
// foul on the last turn of a half, when a turnover costs nothing.

import {
    adjacent, awaiting, blockDice, endZoneRow, has, hasRule, legalActions, markers, moveOptions, other, passPreview, playerAt, HOPS, losRow,
    onPitch, reachOf, rollChance, rulesOf, sqEq, sqKey, zonesFor,
    type Action, type ActivationFrame, type BlockFrame, type Coach, type MatchState, type MoveOption, type Player, type PushFrame,
    type RollFrame, type Sq, standCost,
} from '@bb/rules';
import { ballExposure, breath, getUp, crowd, fire, hitOdds, intoCrowd, freshFor, theirRoutes, type Routes } from './exposure.js';
import { blockOdds, faceOutcome, faceValue } from './odds.js';
import { clashes, faceWorth, secondBlock } from './clash.js';
import { PLAYBOOKS, playbookFor, type Playbook, type Style } from './playbook.js';
import { lookAhead } from './ahead.js';
import { passOdds } from './ev.js';
import { bestBomb } from './bombs.js';
import { bestThrow, comeDown, obeys, runsIn } from './throwmate.js';
import { characterOf, PLAIN, type Character } from './character.js';
import { NEUTRAL, positionValue, type Stakes, type Weights } from './position.js';
import { costOf, downCost, injuries, replyChance, roleOf, scoreWorth, worths, type Worth } from './strategy.js';

type Goal =
    | { kind: 'ttm'; missile: string; to: Sq; via: Sq }
    | { kind: 'bomb'; to: Sq }
    | { kind: 'move'; to: Sq; why: string }
    | { kind: 'block'; target: string }
    | { kind: 'blitz'; target: string; via: Sq }
    | { kind: 'handoff'; to: string; via: Sq }
    | { kind: 'pass'; to: Sq }
    | { kind: 'foul'; target: string; via: Sq }
    | { kind: 'gaze'; target: string; via: Sq }
    | { kind: 'chain' }
    | { kind: 'stand' };

const dist = (a: Sq, b: Sq) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const CORNERS = [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const;

/** Where the game stands, from this coach's side. */
export interface Situation {
    half: 1 | 2 | 3;
    /** Our turns left in this half, this one included (1 = our last). */
    turnsLeft: number;
    /** Our turns left in the game, this one included. */
    gameTurnsLeft: number;
    /** Our score minus theirs. */
    lead: number;
    lastTurn: boolean;
}

export function situation(s: MatchState, me: Coach): Situation {
    const per = rulesOf(s).turnsPerHalf;
    // turn[me] counts our turns started this half: on our turn it includes this one; on theirs, our next is still to come
    const started = s.turn[me] + (s.active === me ? 0 : 1);
    const turnsLeft = Math.max(1, per - started + 1);
    return {
        half: s.half, turnsLeft, gameTurnsLeft: turnsLeft + (s.half === 1 ? per : 0),
        lead: s.score[me] - s.score[other(me)], lastTurn: turnsLeft === 1,
    };
}

/** The playbook bent to the situation. */
export function adjustStyle(base: Style, sit: Situation, myBall: boolean): Style {
    const st = { ...base };
    const late = sit.half >= 2;
    if (late && sit.lead < 0 && sit.turnsLeft <= 2 * -sit.lead + 1) {
        // behind with the clock running out: go for it
        st.scoreMin -= 0.25; st.handoffMin -= 0.15; st.passScoreMin -= 0.15; st.passForwardMin -= 0.15;
        st.pickupMin -= 0.15; st.blitzMin -= 0.3; st.runMin -= 0.15; st.riskyMargin = Math.min(st.riskyMargin, 0) - 0.05;
        st.carrierSafe -= 0.15; st.foulAppetite = Math.min(1, st.foulAppetite + 0.3);
    } else if (late && sit.lead > 0 && myBall) {
        // ahead with the ball: keep it, don't give it away with a turnover
        st.riskyMargin += 0.15; st.passForwardMin = Math.min(0.95, st.passForwardMin + 0.15); st.blitzMin += 0.15;
        st.carrierSafe = Math.max(st.carrierSafe, 0.97); st.cageWeight *= 1.3; st.foulAppetite *= 0.5;
        st.runMin += 0.25;                                     // no need to score: a breakaway only if it's near certain
    } else if (late && sit.lead > 0) {
        // ahead without it: they have to come to us — no coin flips that hand them a free turn
        st.riskyMargin += 0.1;
    }
    if (sit.lastTurn) {
        // the half ends with this turn whatever happens: a turnover costs nothing
        st.riskyMargin = -0.15; st.safeAttDown = 1; st.foulAppetite = 1; st.blitzMin = Math.min(st.blitzMin, 0.8);
    }
    return st;
}
type Act<T extends Action['t']> = Extract<Action, { t: T }>;

/** How the ball gets clear this turn, to be walked in next turn. */
type BallPlan =
    | { kind: 'run'; p: number; to: Sq; escort: { id: string; to: Sq } | null }
    | { kind: 'handoff'; p: number; to: string; via: Sq }
    | { kind: 'pass'; p: number; to: string; at: Sq };

/** Changes to the usual weights for one turn. */
export interface Mode {
    /** Less thorough, for playing turns on (ahead.ts). */
    quick?: boolean;
    /** Playing a turn on, not the match: no looking ahead from there. */
    trial?: boolean;
    hit?: number; marked?: number; tie?: number; fear?: number; air?: number; hurry?: number; scoreMin?: number; blitz?: number;
    /** Where the carrier takes the ball this turn (his own square: he stays), or who he gives it to first. */
    to?: Sq; relay?: { id: string; as: 'handoff' | 'pass'; via: Sq } }

export class Bot {
    /** Why the last decision was taken: the rule that picked it and the numbers behind it (read with explain()). */
    private trace: string[] = [];
    /** The reasons behind the action decide() just returned. */
    explain(): string[] { return [...this.trace]; }
    private note(msg: string) { this.trace.push(msg); }
    private nm(id: string | undefined | null, s?: MatchState): string {
        if (!id) return '?';
        const p = (s ?? this.lastState)?.players[id];
        return p ? `${p.name} (${p.position}, ${id})` : id;
    }
    private lastState: MatchState | null = null;

    /** For measurements: told about each pass the coach decides on (its predicted odds and value). */
    /** For measurements: parts of the expected-value coaching switched off (env BB_OFF=score,plan,forward). */
    static off = new Set(((globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.BB_OFF ?? '').split(',').filter(Boolean));
    /** For measurements: experiments switched on (env BB_ON=contact). */
    static on = new Set(((globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.BB_ON ?? '').split(',').filter(Boolean));
    static onPass: ((info: { p: number; ev: number; alt: number; why: string }) => void) | null = null;
    private plans = new Map<string, Goal>();
    /** Routes for this decision only (the state doesn't change while we think). */
    private routes = new Map<string, Record<string, MoveOption>>();
    private routesFor: MatchState | null = null;
    private opts(s: MatchState, id: string): Record<string, MoveOption> {
        if (this.routesFor !== s) { this.routes.clear(); this.routesFor = s; }
        let o = this.routes.get(id);
        if (!o) {
            o = moveOptions(s, id, { hops: HOPS.on });
            // A No Ball player stepping onto a loose ball only knocks it away (it bounces off him): his routes go round it.
            const loose = s.ball.carrier === null ? s.ball.at : null;
            const p = s.players[id];
            if (loose && p && has(p, 'No Ball'))
                o = Object.fromEntries(Object.entries(o).filter(([, r]) => !r.path.some(q => sqEq(q, loose))));
            this.routes.set(id, o);
        }
        return o;
    }
    private planTurn = '';
    private r: number;

    private pb: Playbook | null = null;
    private formed = false;
    /** Who goes where in the team's own set-up. */
    private spots: Map<string, Sq> | null = null;
    private sit!: Situation;
    /** The team-mate covering this turn's breakaway, and where he goes once the carrier has run. */
    private escort: { id: string; to: Sq; turn: string } | null = null;
    private planFor: MatchState | null = null;
    private planKey = '';
    private planCache: BallPlan | null = null;
    /** Who was handed or passed the ball this turn to take it on, and the bar the plan cleared. */
    private takeOn: { id: string; turn: string; min: number } | null = null;
    private cur!: Style;
    private advFor: MatchState | null = null;
    private advMemo = new Map<string, Sq | null>();
    private routesBoard: MatchState | null = null;
    private routesCache: Routes | null = null;
    /** Their players on the pitch at this decision (for checks that don't get the state passed in). */
    private theirsNow: Player[] | null = null;
    /** What each player is worth and what he's for (strategy.ts), worked out on first sight. */
    private worthMap: Map<string, Worth> | null = null;

    static knobs = new Map(((globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.BB_K ?? '').split(',').filter(Boolean).map(k => { const [n, v] = k.split('='); return [n!, Number(v)] as const; }));
    static knob(name: string, usual: number): number { return Bot.knobs.get(name) ?? usual; }
    static { HOPS.on = !Bot.off.has('hops'); crowd.on = !Bot.off.has('crowd'); clashes.on = !Bot.off.has('clash'); injuries.on = !Bot.off.has('hurt'); breath.on = !Bot.off.has('breath'); getUp.on = !Bot.off.has('getup'); }
    constructor(readonly me: Coach, seed = 1, private overrides: Parameters<typeof playbookFor>[2] = {}) { this.r = (seed >>> 0) || 1; }

    /**
     * The playbook in use, picked from the team's make-up and the opponent's on first sight. In Sevens the same one for
     * every team, but for its taste for fouls: how a team plays comes from its players' numbers, through what a position is worth (position.ts).
     */
    playbook(s: MatchState): Playbook { return (this.pb ??= this.oneBook(s)); }
    /** One book for every team, but how dirty it likes to play is its own. */
    private oneBook(s: MatchState): Playbook {
        const own = playbookFor(s, this.me, this.overrides);
        return this.feels(s) && !Bot.off.has('onebook') ? { ...PLAYBOOKS.Balanced, style: { ...PLAYBOOKS.Balanced.style, foulAppetite: own.style.foulAppetite } } : own;
    }
    private get st(): Style { return this.cur; }

    private rnd() { this.r = (Math.imul(this.r, 1664525) + 1013904223) >>> 0; return this.r / 2 ** 32; }

    /** The action to take now. Call only when awaiting(state).coach is this bot's side. */
    decide(s: MatchState): Action {
        this.trace = [];
        this.lastState = s;
        // Desperate Measures played with an action (Razzle-dazzle, Grudge Match, Set Piece) are for human coaches
        const all = legalActions(s, this.me);
        const acts = all.filter(a => !(a.t === 'activate' && a.dm));
        if (all.length === 0) throw new Error('Bot asked to act with nothing legal');
        if (acts.length === 1) { this.note('only one legal action'); return acts[0]!; }
        const pb = this.playbook(s);
        this.sit = situation(s, this.me);
        this.theirsNow = this.theirs(s);
        const carrier = s.ball.carrier ? s.players[s.ball.carrier] : null;
        this.cur = adjustStyle(pb.style, this.sit, carrier?.team === this.me);
        if (this.flown?.turn === `${s.half}:${s.turn[this.me]}:${s.active}` && this.flown.id === s.ball.carrier) this.cur = { ...this.cur, scoreMin: Math.min(this.cur.scoreMin, 0.4) };
        if (this.mode.scoreMin !== undefined) this.cur = { ...this.cur, scoreMin: Math.min(this.cur.scoreMin, this.mode.scoreMin) };
        if (this.feels(s) && !Bot.off.has('dirty')) { const d = this.character(s).dirty; if (d > this.cur.foulAppetite && !(this.sit.lead > 0 && this.sit.turnsLeft <= 2)) this.cur = { ...this.cur, foulAppetite: d }; }
        if (this.mode.blitz) this.cur = { ...this.cur, blitzMin: this.cur.blitzMin - this.mode.blitz };
        const turnKey = `${s.half}:${s.turn[this.me]}:${s.active}`;
        if (turnKey !== this.planTurn) { this.toldDone = false; this.biting = ''; if (this.looked) this.mode = {}; this.plans.clear(); this.planTurn = turnKey; }
        const top = s.stack[s.stack.length - 1]!;
        const by = <T extends Action['t']>(t: T) => acts.filter((a): a is Act<T> => a.t === t);
        const choice = this.prompt(s, top, acts, by);
        if (choice && acts.some(a => same(a, choice))) return choice;
        this.note(choice ? 'chosen action was not legal: falling back' : 'nothing chosen: falling back');
        return this.fallback(acts, by);
    }

    private fallback(acts: Action[], by: <T extends Action['t']>(t: T) => Act<T>[]): Action {
        return by('endActivation')[0] ?? by('endTurn')[0] ?? acts[0]!;
    }


    // ── worth and expected value (strategy.ts, ev.ts): everything in touchdowns ─────────────────

    private worth(s: MatchState, p: Player): Worth {
        if (!this.worthMap?.has(p.id)) this.worthMap = worths(s);
        return this.worthMap.get(p.id) ?? { cost: costOf(p), role: roleOf(p), rel: 1, td: 0.3 };
    }

    /**
     * What risking him in a block costs, next to an average player: his worth, except that hitting is what hitters and big
     * guys are for, so they're never held back for their price (a ball handler's or a runner's is).
     */
    private riskRel(s: MatchState, p: Player): number {
        if (!this.worthInBlocks(s)) return 1;
        const w = this.worth(s, p);
        return w.role === 'hitter' || w.role === 'big' ? Math.min(1, w.rel) : w.rel;
    }

    /**
     * Worth in blocks, blitzes and fouls (who risks whom, who's worth hitting): Sevens only for now. Measured in Classic
     * it was behind the plain odds on every run (about −8 wins and −15 touchdowns per 32 games); in Sevens it was level
     * or better. BB_ON=worth11 turns it on in Classic to try again.
     */
    private worthInBlocks(s: MatchState): boolean {
        if (Bot.off.has('worth')) return false;
        return rulesOf(s).onPitch <= 7 || Bot.on.has('worth11');
    }

    /** What knocking him down is worth to us, next to an average player (1 when worth isn't used in blocks). */
    private targetRel(s: MatchState, d: Player): number { return this.worthInBlocks(s) ? this.worth(s, d).rel : 1; }

    /** Cheap players may end in contact more freely (they're the ones to tie people up): Sevens only, see supportOrder. */
    private linemenInContact(s: MatchState): boolean {
        if (Bot.off.has('worth') || Bot.off.has('contact')) return false;
        return Bot.on.has('contact') || rulesOf(s).onPitch <= 7;
    }

    /** Share of the match still to play (a player lost now costs us for that long). */
    private gameShare(s: MatchState): number { return this.sit.gameTurnsLeft / (2 * rulesOf(s).turnsPerHalf); }

    /** A touchdown scored this turn (k = 0) or k turns from now: 1, less their chance to answer in the turns that leaves them. */
    private tdValue(s: MatchState, k = 0): number {
        return this.worthTD(s, true) - this.worthTD(s, false) * replyChance(s, this.sit.turnsLeft - 1 - k);
    }

    /** A touchdown for us (or for them), weighed by the score and the clock (strategy.ts: scoreWorth). */
    private worthTD(s: MatchState, ours: boolean): number {
        const played = 1 - this.sit.gameTurnsLeft / (2 * rulesOf(s).turnsPerHalf);
        return scoreWorth(ours ? this.sit.lead : -this.sit.lead, played);
    }

    /**
     * The ball lost round `at` on our turnover: their chance of picking it up and scoring from there with the turns they
     * have (a loose ball near our end zone is the worst), against ours of getting it back.
     */
    private lossAt(s: MatchState, at: Sq): number {
        const rowsThem = Math.max(1, Math.abs(at.y - endZoneRow(s, other(this.me))));
        const pThem = 0.36 * Math.min(1, (this.sit.turnsLeft * 4) / rowsThem);
        return -pThem * this.worthTD(s, false) + (this.sit.turnsLeft >= 2 ? 0.08 * this.worthTD(s, true) : 0);
    }

    /**
     * Who can form the carrier's cage this turn: free (not acted, standing, unmarked), and not sent long as a receiver
     * or kept as a hitter — the same players cageReserve holds back. The carrier's square is judged with the cage these
     * players can make there, so it's the cage that will actually stand (user's game, 13 Dec: a square was judged with a
     * blitzer on a front corner, he went blitzing, and the carrier was left open in front).
     */
    private cageCandidates(s: MatchState, c: Player, exclude: string[] = []): Player[] {
        const runners = Bot.off.has('honestcage') ? new Set<string>() : new Set(this.receivers(s, c).map(r => r.id));
        return this.mine(s).filter(p => p.id !== c.id && !exclude.includes(p.id) && p.state === 'standing' && !p.acted && p.at
            && markers(s, p.at, other(this.me)).length === 0 && !runners.has(p.id) && (Bot.off.has('honestcage') || !this.hitter(p)));
    }

    /** Their chance of knocking him over on their turn if he ends ours on q, with free team-mates forming his cage there. */
    private exposureAt(s: MatchState, c: Player, q: Sq, exclude: string[] = []): number {
        const free = this.cageCandidates(s, c, exclude);
        const players = { ...s.players, [c.id]: { ...c, at: q } };
        for (const a of this.cageAssign(s, c, free, q)) players[a.player] = { ...players[a.player]!, at: a.to };
        return ballExposure({ ...s, players }, c.id, this.theirRoutesFor(s)).p;
    }

    /**
     * Holding the ball with him on q at the end of our turn: the chance of scoring before the half ends from there —
     * the turns he needs (a walk in, or a cage at two to four rows a turn) against the turns left, each extra turn a
     * little riskier — times what the touchdown is worth on this score and clock; and this coming turn of theirs at
     * the exposure the cage leaves, a lost ball weighed by what their touchdown would be worth. So a row given back
     * costs a lot when it puts the score out of reach in time, little when there's time to spare; and a lead makes the
     * ball's safety count for more than ground, a deficit the other way round. Worth nothing when the half ends now.
     */
    private holdEV(s: MatchState, c: Player, q: Sq, exclude: string[] = []): number { return this.hold(s, c, q, exclude).v; }

    /** holdEV, with the exposure it found (x: their chance of knocking him over on their turn). */
    private hold(s: MatchState, c: Player, q: Sq, exclude: string[] = []): { v: number; x: number } {
        if (this.feels(s) && !Bot.off.has('feelev')) return this.standing(s, c, q, exclude);
        const k = this.sit.turnsLeft - 1;
        if (k <= 0) return { v: 0, x: 0 };
        const rows = Math.abs(q.y - endZoneRow(s, this.me));
        if (rows === 0) return { v: this.tdValue(s), x: 0 };
        // each turn he holds the ball after this one carries about the risk this one does (the exposure of his cage
        // here, at least 10%): a safe cage can take its time, an exposed one wants to get there quickly
        const x = this.exposureAt(s, c, q, exclude);
        const keep = 1 - Math.max(0.1, x);
        // from turn t on, he can score then or hold it and score later (less time for them to answer, another turn of
        // risk): getting there sooner is never worse than getting there later
        const from = (t0: number, p: number) => {
            let b = 0;
            for (let t = t0; t <= k; t++) b = Math.max(b, p * keep ** (t - 1) * this.tdValue(s, t));
            return b;
        };
        // within a walk and two rushes he can go for it next turn; or he takes a safe extra turn (a cage at two to four
        // rows a turn) — whichever is worth more
        const rush = rows <= c.ma ? 1 : rows === c.ma + 1 ? 5 / 6 : rows === c.ma + 2 ? 25 / 36 : 0;
        let score = 0;
        for (const pace of [2, 3, 4]) {
            const needed = rows <= c.ma ? 1 : 1 + Math.ceil((rows - c.ma) / pace);
            score += Math.max(rush ? from(1, rush) : 0, from(needed, 0.97)) / 3;
        }
        return { v: (1 - x) * score + x * this.lossAt(s, q) * 0.8 * (this.st.ballRisk / 6), x };
    }

    /** The same, by what the position is worth (position.ts): him on q with the ball, bare or in the cage the free players could make there. */
    private standing(s: MatchState, c: Player, q: Sq, exclude: string[] = []): { v: number; x: number } {
        if (this.sit.turnsLeft <= 1) return { v: 0, x: 0 };
        if (q.y === endZoneRow(s, this.me)) return { v: this.tdValue(s), x: 0 };
        const st = this.stakes(s);
        const there: MatchState = { ...this.placed(s, [{ player: c.id, to: q }]), ball: { ...s.ball, carrier: c.id, at: null } };
        const cage = this.placed(there, this.cageAssign(s, c, this.cageCandidates(s, c, exclude), q));
        const bare = positionValue(there, st).v, caged = cage === there ? -Infinity : positionValue(cage, st).v;
        return { v: Math.max(bare, caged), x: ballExposure(caged > bare ? cage : there, c.id).p };
    }

    /** The carrier's best quiet option: walk on to where carrierAdvance would take him (or stay) and cage up. */
    private advanceEV(s: MatchState, c: Player): number {
        const to = this.carrierAdvance(s, c) ?? c.at!;
        return this.holdEV(s, c, to);
    }

    /**
     * A pass from where the carrier stands to team-mate t, by expected value: caught, he scores if he can (he hasn't
     * acted), runs clear, or holds it where he is with whoever's free round him; intercepted or on the ground, it's a
     * turnover with the ball near the target (or the thrower's feet, on a fumble), and the rest of our turn is lost.
     */
    private passEV(s: MatchState, c: Player, t: Player): { ev: number; p: number } | null {
        if (!t.at || !c.at || t.state !== 'standing' || t.distracted) return null;
        const o = passOdds(s, c.id, t.at);
        if (!o || o.complete <= 0.05) return null;
        const v = this.recvValue(s, c, t);
        const idle = this.mine(s).filter(m => m.id !== c.id && !m.acted && m.state === 'standing').length;
        const turnover = 0.03 * idle;
        const lost = o.intercepted * (this.lossAt(s, t.at) - 0.05) + o.loose * this.lossAt(s, o.fumbleShare > 0.5 ? c.at : t.at);
        return { ev: o.complete * (v + this.character(s).air) + lost - (1 - o.complete) * turnover, p: o.complete };
    }

    /** What team-mate t is worth with the ball in his hands where he stands: he scores if he can, runs clear, or holds it. */
    private recvValue(s: MatchState, c: Player, t: Player): number {
        const goalRow = endZoneRow(s, this.me);
        let v = t.at!.y === goalRow ? this.tdValue(s) : this.holdEV(s, t, t.at!, [c.id]);
        if (!t.acted && t.at!.y !== goalRow) {
            const td = Object.values(this.opts(s, t.id)).filter(r => r.to.y === goalRow).reduce<MoveOption | null>((b, r) => (!b || r.pReroll > b.pReroll ? r : b), null);
            if (td) v = Math.max(v, td.pReroll * this.tdValue(s) + (1 - td.pReroll) * this.lossAt(s, td.to));
            const free = this.mine(s).filter(f => f.id !== t.id && f.id !== c.id && f.state === 'standing' && !f.acted);
            const run = this.runOption(s, t, free, { stay: true, raw: true });
            if (run) v = Math.max(v, run.p * this.tdValue(s, 1) + (1 - run.p) * this.lossAt(s, run.to) * 0.8);
        }
        return v;
    }

    /**
     * A hand-off to a team-mate further on, by expected value: the carrier walks next to him safely, he catches it (no
     * throw to fail, nobody to intercept), then what he's worth with it; dropped, the ball is loose by him.
     */
    private bestHandoff(s: MatchState, c: Player, acts: Action[], only: (t: Player) => boolean): { to: string; via: Sq; ev: number } | null {
        if (s.used.handoff || !this.canActivate(acts, c.id, 'handoff') || !c.at) return null;
        const here: MoveOption = { to: c.at, path: [], rolls: [], p: 1, pReroll: 1, rush: false, marked: false };
        const routes = [here, ...Object.values(this.opts(s, c.id)).filter(o => o.p >= this.st.carrierSafe)];
        const idle = this.mine(s).filter(m => m.id !== c.id && !m.acted && m.state === 'standing').length;
        let best: { to: string; via: Sq; ev: number } | null = null;
        for (const t of this.mine(s)) {
            if (t.id === c.id || !t.at || t.state !== 'standing' || t.distracted || !only(t)) continue;
            let via: MoveOption | null = null;
            for (const o of routes) if (adjacent(o.to, t.at) && (!via || o.pReroll > via.pReroll)) via = o;
            if (!via) continue;
            const cc = rollChance(t.ag, -markers(s, t.at, other(this.me)).length);
            const pCatch = has(t, 'Catch') || s.rerolls[this.me] > 0 ? cc + (1 - cc) * cc : cc;
            const p = via.pReroll * pCatch;
            const ev = p * this.recvValue(s, c, t) + (1 - p) * (this.lossAt(s, t.at) - 0.03 * idle);
            if (!best || ev > best.ev) best = { to: t.id, via: via.to, ev };
        }
        return best;
    }

    /** The best pass from where the carrier stands, to anyone, by expected value. */
    private bestPass(s: MatchState, c: Player, acts: Action[], only?: (t: Player) => boolean): { to: Sq; ev: number; p: number } | null {
        if (s.used.pass || c.pa === null || !this.canActivate(acts, c.id, 'pass') || !c.at) return null;
        let best: { to: Sq; ev: number; p: number } | null = null;
        for (const t of this.mine(s)) {
            if (t.id === c.id || !t.at || (only && !only(t))) continue;
            const e = this.passEV(s, c, t);
            if (e && (!best || e.ev > best.ev)) best = { to: t.at, ...e };
        }
        return best;
    }


    // ── defence: their carrier ────────────────────────────────────────────

    /**
     * Their carrier's threat on his next turn, on board b (our players where they'd stand): the best rows the ball gains
     * towards our end zone times the chance it comes off, and the best chance of it being walked into our end zone —
     * by the carrier himself, or by a team-mate he hands it to (walking next to him first) or passes it to (from where he
     * stands; our players in the corridor can intercept) who then runs with it. A free path (no dodge, no rush) comes off
     * for sure; one of ours next to a runner makes every route of his start with a dodge (basing); ours across his
     * paths make him dodge or rush round. Their two most dangerous team-mates are counted (nearest our end zone).
     */
    private carrierThreat(b: MatchState, carrierId: string): { gain: number; td: number } {
        const c = b.players[carrierId];
        if (!c?.at || (c.state !== 'standing' && c.state !== 'prone')) return { gain: 0, td: 0 };
        const f = freshFor(b, c.team);
        const goal = endZoneRow(b, c.team);
        const rowsC = Math.abs(c.at.y - goal);
        const mine = moveOptions(f, carrierId, { hops: HOPS.on });
        let gain = 0, td = 0;
        for (const o of Object.values(mine)) {
            if (o.to.y === goal) td = Math.max(td, o.pReroll);
            gain = Math.max(gain, (rowsC - Math.abs(o.to.y - goal)) * o.pReroll);
        }
        if (Bot.off.has('relay')) return { gain, td };
        const here: MoveOption = { to: c.at, path: [], rolls: [], p: 1, pReroll: 1, rush: false, marked: false };
        const mates = Object.values(f.players)
            .filter(m => m.team === c.team && m.id !== c.id && m.at && m.state === 'standing' && !m.distracted)
            .sort((x, y) => Math.abs(x.at!.y - goal) - Math.abs(y.at!.y - goal)).slice(0, 2);
        for (const m of mates) {
            // what he does with it: his own routes from where he stands
            const mr = Object.values(moveOptions(f, m.id, { hops: HOPS.on }));
            const runOn = (p: number) => {
                if (p <= 0) return;
                if (m.at!.y === goal) td = Math.max(td, p);
                for (const o of mr) {
                    if (o.to.y === goal) td = Math.max(td, p * o.pReroll);
                    gain = Math.max(gain, (rowsC - Math.abs(o.to.y - goal)) * p * o.pReroll);
                }
            };
            // hand-off: the carrier walks next to him, he catches it
            let via = 0;
            for (const o of [here, ...Object.values(mine)]) if (adjacent(o.to, m.at!)) via = Math.max(via, o.pReroll);
            if (via > 0) {
                const cc = rollChance(m.ag, -markers(f, m.at!, other(m.team)).length);
                runOn(via * (has(m, 'Catch') ? cc + (1 - cc) * cc : cc));
            }
            // pass from where the carrier stands
            if (c.pa !== null && c.state === 'standing') runOn(passOdds(f, c.id, m.at!)?.complete ?? 0);
        }
        return { gain, td };
    }

    /**
     * A screen for the turn when no single defender can cut their carrier's options (open field): players two squares
     * apart across the width on one row between the ball and our end zone — nobody walks between them without a dodge
     * — and one safety three rows behind. A few rows are tried; each whole screen is judged by their carrier's threat
     * with it in place (his own run, hand-offs and passes on), less 0.02 for each screen man one of theirs could walk up
     * to and hit. Players go to the nearest spot they reach safely. Kept for the turn once chosen.
     */
    private screenFor: { turn: string; at: Map<string, Sq> } | null = null;
    private screen(s: MatchState, players: Player[], c: Player, real: MatchState): Map<string, Sq> | null {
        if (this.screenFor?.turn === this.planTurn) return this.screenFor.at;
        const R = rulesOf(s);
        const ourRow = endZoneRow(s, c.team);                       // where they score: our end zone
        const dir = ourRow === 0 ? -1 : 1;                           // from the ball towards our end zone
        const before = this.carrierThreat(s, c.id);
        const worthTd = this.worthTD(s, false);
        const score = (th: { gain: number; td: number }) => th.td * worthTd + th.gain * 0.1 * worthTd;
        // how many men: all but a safety — or, on a kick-off Charge!, only as many as may act (no safety then); spaced two
        // apart when there are enough, three apart otherwise (every square between still in someone's tackle zone)
        const turnFrame = [...real.stack].reverse().find(f => f.kind === 'turn') as { charge?: number } | undefined;
        const charge = turnFrame?.charge;
        const men = charge !== undefined ? Math.min(charge, players.length) : Math.max(1, players.length - 1);
        const gap = men >= Math.ceil((R.cols - 1) / 2) ? 2 : 3;
        const xs: number[] = [];
        const first = Math.max(0, Math.floor((R.cols - 1 - gap * (men - 1)) / 2));
        for (let x = first; x < R.cols && xs.length < men; x += gap) xs.push(x);
        const theirs = this.theirs(s).filter(e => e.state === 'standing');
        // in front of their most advanced man (a pass to him beats any screen behind him), a few rows on
        const front = theirs.filter(e => e.at).reduce((b, e) => (Math.abs(e.at!.y - ourRow) < Math.abs(b - ourRow) ? e.at!.y : b), c.at!.y);
        let best: { at: Map<string, Sq>; v: number; y: number } | null = null;
        for (let d = 1; d <= 5; d++) {
            const y = front + dir * d;
            if ((dir < 0 && y < 1) || (dir > 0 && y > R.rows - 2)) continue;
            const spots = [...xs.map(x => ({ x, y })), ...(charge !== undefined ? [] : [{ x: Math.floor(R.cols / 2), y: Math.max(0, Math.min(R.rows - 1, y + dir * 3)) }])];
            // assign the nearest man who gets there safely, spot by spot (the middle first)
            const order = [...spots].sort((a, b) => Math.abs(a.x - R.cols / 2) - Math.abs(b.x - R.cols / 2));
            const at = new Map<string, Sq>(), used = new Set<string>();
            for (const spot of order) {
                // the spot itself, or the nearest square behind it in its column (the line bends back rather than breaks)
                let pick: { id: string; len: number; q: Sq; back: number } | null = null;
                for (let back = 0; back <= 8 && !pick; back++) {
                    const q = { x: spot.x, y: spot.y + dir * back };
                    if (q.y < 0 || q.y >= R.rows || playerAt(real, q) || playerAt(s, q) || [...at.values()].some(o => sqEq(o, q))) continue;
                    for (const p of players) {
                        if (used.has(p.id)) continue;
                        const o = sqEq(p.at, q) ? { p: 1, path: [] } : this.opts(real, p.id)[sqKey(q)];
                        if (o && o.p >= this.st.supportSafe && (!pick || o.path.length < pick.len)) pick = { id: p.id, len: o.path.length, q, back };
                    }
                }
                if (pick) { used.add(pick.id); at.set(pick.id, pick.q); }
            }
            if (at.size < 2) continue;
            const board: MatchState = { ...s, players: { ...s.players } };
            for (const [id, q] of at) board.players[id] = { ...board.players[id]!, at: q };
            const exposed = [...at.values()].filter(q => theirs.some(e => e.at && Math.max(Math.abs(e.at.x - q.x), Math.abs(e.at.y - q.y)) <= e.ma)).length;
            // the lanes it closes: columns where getting past means a dodge (each man's tackle zone covers three)
            const covered = new Set<number>();
            for (const q of at.values()) for (const x of [q.x - 1, q.x, q.x + 1]) if (x >= 0 && x < R.cols) covered.add(x);
            const v = score(before) - score(this.carrierThreat(board, c.id)) + (covered.size / R.cols) * 0.3 * worthTd - exposed * 0.02;
            if (!best || v > best.v) best = { at, v, y };
        }
        const chosen = best && best.v > 0.03 ? best.at : null;
        if (best) this.note(`screen: their carrier's threat ${before.gain.toFixed(1)} rows, walk-in ${(before.td * 100).toFixed(0)}%; best line row ${best.y} with ${best.at.size} men, worth ${best.v.toFixed(2)} TD${chosen ? '' : ' (not enough: no screen)'}`);
        this.screenFor = { turn: this.planTurn, at: chosen ?? new Map() };
        return chosen;
    }

    /**
     * The square where one of our free players cuts our carrier's exposure the most (their chance of knocking him over on
     * their turn, routes worked out again with him there): next to the carrier (a defensive assist, one square fewer to
     * blitz from), or next to one of theirs who could blitz him or walk in to assist — marked, his assist doesn't count,
     * and he must dodge away (user's game, 13 Dec: the Dwarf carrier left alone at 75%, the Blitzer went fouling). Safe
     * routes only; the cheapest man who reaches it goes; a little against each other one of theirs next to the square.
     */
    private protectSquare(s: MatchState, players: Player[], c: Player): { player: string; to: Sq } | null {
        if (!c.at || !players.length) return null;
        const them = other(this.me);
        const before = ballExposure(s, c.id).p;
        if (before < 0.25) return null;
        const cand = new Map<string, Sq>();
        const add = (q: Sq) => { if (onPitch(s, q) && !playerAt(s, q)) cand.set(sqKey(q), q); };
        const around = (q: Sq) => [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]].map(([dx, dy]) => ({ x: q.x + dx!, y: q.y + dy! }));
        for (const q of around(c.at)) add(q);
        // their men who could get at him: the nearest few not already next to him
        const near = this.theirs(s).filter(e => e.state === 'standing' && e.at && !adjacent(e.at, c.at!) && dist(e.at, c.at!) <= e.ma + 3)
            .sort((a, b) => dist(a.at!, c.at!) - dist(b.at!, c.at!)).slice(0, 3);
        for (const e of near) for (const q of around(e.at!)) add(q);
        const reach = players.map(p => ({ p, opts: this.opts(s, p.id) }));
        // and anything within three of him a free man reaches safely: in the way of their blitzer or his helpers
        for (const r of reach) for (const o of Object.values(r.opts)) if (o.p >= this.st.supportSafe && dist(o.to, c.at) <= 3) add(o.to);
        let best: { player: string; to: Sq; v: number; after: number } | null = null;
        let tries = 0;
        const order = [...cand.values()].sort((a, b) => dist(a, c.at!) - dist(b, c.at!));
        for (const q of order) {
            const movers = reach.filter(r => (r.opts[sqKey(q)]?.p ?? 0) >= this.st.supportSafe);
            if (!movers.length) continue;
            if (++tries > 20) break;
            const m = movers.reduce((a, b) => (this.worth(s, a.p).rel <= this.worth(s, b.p).rel ? a : b));
            const board: MatchState = { ...s, players: { ...s.players, [m.p.id]: { ...m.p, at: q } } };
            const after = ballExposure(board, c.id, theirRoutes(board, them)).p;
            const foes = this.theirs(s).filter(e => e.state === 'standing' && adjacent(e.at!, q)).length;
            const v = (before - after) - foes * 0.05 * this.riskRel(s, m.p);
            if (v > 0.08 && (!best || v > best.v)) best = { player: m.p.id, to: q, v, after };
        }
        if (best) this.note(`our carrier's exposure ${(before * 100).toFixed(0)}%: ${this.nm(best.player, s)} on (${best.to.x},${best.to.y}) brings it to ${(best.after * 100).toFixed(0)}%`);
        return best;
    }

    /** Where the kick will come down, while it's in the air (the kick frame under a Charge! turn knows the spot). */
    private kickSpot(s: MatchState): Sq | null {
        for (let i = s.stack.length - 1; i >= 0; i--) {
            const f = s.stack[i]!;
            if (f.kind === 'kick') return f.spot ?? f.aim ?? null;
        }
        return null;
    }

    /** Who of theirs is likeliest to pick up the loose ball on their turn (their best route onto it). */
    private likelyPicker(s: MatchState): Player | null {
        if (!s.ball.at) return null;
        const f = freshFor(s, other(this.me));
        let best: { p: Player; v: number } | null = null;
        for (const e of this.theirs(s)) {
            if (e.state !== 'standing' && e.state !== 'prone') continue;
            if (has(e, 'No Hands') || has(e, 'No Ball')) continue;
            const o = sqEq(e.at, s.ball.at) ? { pReroll: 1 } : moveOptions(f, e.id, { hops: HOPS.on })[sqKey(s.ball.at)];
            if (!o) continue;
            const v = o.pReroll * rollChance(e.ag, 0);
            if (!best || v > best.v) best = { p: e, v };
        }
        return best?.p ?? null;
    }

    private threatMemo: { s: MatchState; id: string; v: { gain: number; td: number } } | null = null;
    private threatNow(s: MatchState, carrierId: string) {
        if (this.threatMemo?.s !== s || this.threatMemo.id !== carrierId) this.threatMemo = { s, id: carrierId, v: this.carrierThreat(s, carrierId) };
        return this.threatMemo.v;
    }

    /**
     * Where one of our free players does most against their carrier: the square (reached safely) that cuts his threat
     * the most — next to him (every route then starts with a dodge), or across a path he'd walk without rolling a die.
     * A touchdown he can no longer walk in is worth what their touchdown is worth; each row he can no longer gain
     * freely, a tenth of that. Standing next to their players costs a little (free blocks on him), less for a lineman.
     */
    private defendSquare(s: MatchState, players: Player[], c: Player, real: MatchState = s): { player: string; to: Sq } | null {
        if (!c.at || !players.length) return null;
        const before = this.threatNow(s, c.id);
        if (before.td < 0.05 && before.gain < 2) return null;            // nothing to cut
        const goal = endZoneRow(s, c.team);
        // squares worth trying: round him, and on or beside the paths of his most dangerous routes
        const routes = Object.values(moveOptions(freshFor(s, c.team), c.id, { hops: HOPS.on }))
            .map(o => ({ o, v: (Math.abs(c.at!.y - goal) - Math.abs(o.to.y - goal)) * o.pReroll + (o.to.y === goal ? 5 * o.pReroll : 0) }))
            .sort((a, b) => b.v - a.v).slice(0, 4);
        const cand = new Map<string, Sq>();
        const add = (q: Sq) => { if (onPitch(s, q) && !playerAt(s, q) && !playerAt(real, q)) cand.set(sqKey(q), q); };
        for (const [dx, dy] of [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]] as const) add({ x: c.at.x + dx, y: c.at.y + dy });
        for (const { o } of routes) for (const q of o.path) add(q);
        if (!Bot.off.has('relay')) {
            // his likeliest takers: next to them (they must dodge to run on), and the lane a pass to them would take
            const mates = this.theirs(s).filter(m => m.id !== c.id && m.state === 'standing' && m.at)
                .sort((x, y) => Math.abs(x.at!.y - goal) - Math.abs(y.at!.y - goal)).slice(0, 2);
            for (const m of mates) {
                for (const [dx, dy] of [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]] as const) add({ x: m.at!.x + dx, y: m.at!.y + dy });
                const n = Math.max(Math.abs(m.at!.x - c.at.x), Math.abs(m.at!.y - c.at.y));
                for (let i = 1; i < n; i++) add({ x: Math.round(c.at.x + ((m.at!.x - c.at.x) * i) / n), y: Math.round(c.at.y + ((m.at!.y - c.at.y) * i) / n) });
            }
        }
        // (at most 16 squares, nearest the carrier first: each costs a look at their routes)
        const tries = [...cand.values()].sort((x, y) => Math.max(Math.abs(x.x - c.at!.x), Math.abs(x.y - c.at!.y)) - Math.max(Math.abs(y.x - c.at!.x), Math.abs(y.y - c.at!.y))).slice(0, 16);
        // who can get where safely
        const reach = players.map(p => ({ p, opts: this.opts(real, p.id) }));
        const worthTd = this.worthTD(s, false);
        let best: { player: string; to: Sq; v: number; after: { gain: number; td: number } } | null = null;
        for (const q of tries) {
            const movers = reach.filter(r => (r.opts[sqKey(q)]?.p ?? 0) >= this.st.supportSafe);
            if (!movers.length) continue;
            // the cheapest man who can get there goes (linemen are the ones to tie people up)
            const m = movers.reduce((a, b) => (this.worth(s, a.p).rel <= this.worth(s, b.p).rel ? a : b));
            const board: MatchState = { ...s, players: { ...s.players, [m.p.id]: { ...m.p, at: q } } };
            const after = this.carrierThreat(board, c.id);
            const foes = this.theirs(s).filter(e => e.state === 'standing' && e.id !== c.id && adjacent(e.at!, q)).length;
            const v = (before.td - after.td) * worthTd + (before.gain - after.gain) * 0.1 * worthTd - foes * 0.03 * this.riskRel(s, m.p);
            if (v > 0.02 && (!best || v > best.v)) best = { player: m.p.id, to: q, v, after };
        }
        if (best) this.note(`${real !== s ? `(the loose ball as if ${this.nm(c.id, s)} had picked it up) ` : ''}their carrier's threat next turn: walk-in ${(before.td * 100).toFixed(0)}%, ${before.gain.toFixed(1)} rows; ${this.nm(best.player, s)} on (${best.to.x},${best.to.y}) cuts it to ${(best.after.td * 100).toFixed(0)}%, ${best.after.gain.toFixed(1)} rows (worth ${best.v.toFixed(2)} TD)`);
        return best;
    }

    // ── placing the free players by what they change ─────────────────────────

    /**
     * Placing players by what a position is worth (position.ts), one way of playing for every team (BB_OFF=feel: the
     * rules before it). Against them, over 648 pairs of fresh games: +0.19 wins less losses a game, standard error 0.04
     * (27 Dec 2026). Sevens only: the chances in position.ts were measured there.
     */
    private feels(s: MatchState): boolean { return !Bot.off.has('feel') && rulesOf(s).onPitch <= 7; }

    private stakes(s: MatchState): Stakes {
        return {
            me: this.me, turnsAfter: this.sit.turnsLeft - 1, gameShare: this.gameShare(s),
            td: k => this.tdValue(s, k), theirTd: this.worthTD(s, false),
            worth: p => this.worth(s, p), weights: this.weights(s),
        };
    }

    /** For measurements: BB_K=marked=0.1,hit=0.8 sets the weights. */
    /** How this team likes to play (character.ts), read off its players on first sight. */
    /** How to play this turn, when looking ahead tries the turn several ways (ahead.ts): changes to the usual weights. */
    mode: Mode = {};
    /** Who was thrown this turn to score: he goes for it when he has landed. */
    private flown: { turn: string; id: string } | null = null;
    /** The squig who was sent in to bite, not to block. */
    private biting = '';
    private toldDone = false;
    private joined = false;
    /**
     * The turn it last looked ahead for (once a turn, when the ball is ours and its carrier has yet to act). Off unless
     * BB_ON=ahead: what it needs to choose well takes twice the time a turn may take (ahead.ts).
     */
    private looked = '';
    private ponder(s: MatchState, c: Player) {
        if (this.mode.quick || this.mode.trial || this.looked === this.planTurn || !this.feels(s) || !Bot.on.has('ahead') || this.sit.lastTurn) return;
        this.looked = this.planTurn;
        const cur = this.cur, sit = this.sit, ways = this.ways(s);
        if (!ways.length) return;
        const { best, trials } = lookAhead(s, this.me, ways, 1 + Math.floor(this.rnd() * 1e6), (side, seed) => new Bot(side, seed));
        this.cur = cur; this.sit = sit;
        const say = (m: Mode) => (m.to ? (sqEq(m.to, c.at) ? 'stay' : `to (${m.to.x},${m.to.y})`) : m.relay ? `${m.relay.as} to ${this.nm(m.relay.id, s)}` : 'as usual');
        this.note(`looking ahead (${trials.reduce((a, t) => a + t.got.length, 0)} trials): ${trials.map(t => `${say(t.mode)} ${t.mean.toFixed(2)}`).join(', ')} → ${say(best ?? {})}`);
        if (best) { this.mode = best; this.toldDone = false; this.advFor = null; this.planFor = null; }
    }
    /** The stakes on this board (ahead.ts). */
    stakesAt(s: MatchState): Stakes { this.sit = situation(s, this.me); return this.stakes(s); }
    /**
     * The turns worth trying with the ball ours: it goes to a wing or the middle, held back, on, or well on (the best square
     * of each by the formula), or straight to a team-mate by hand or through the air. The user's advice for agile teams (28
     * Dec): they have one blitz a turn; shield the ball, change wing, and use the man sent up earlier.
     */
    ways(s: MatchState): Mode[] {
        this.sit = situation(s, this.me); this.theirsNow = this.theirs(s); this.cur = adjustStyle(this.playbook(s).style, this.sit, true);
        const c = s.ball.carrier ? s.players[s.ball.carrier]! : null;
        const top = s.stack[s.stack.length - 1];
        if (!c?.at || c.team !== this.me || (c.acted && !(top?.kind === 'activation' && top.playerId === c.id))) return [];
        const goal = endZoneRow(s, this.me), st = this.stakes(s), rows = Math.abs(c.at.y - goal), W = rulesOf(s).cols, them = other(this.me);
        const best = new Map<string, { to: Sq; v: number }>();
        const opts = this.opts(s, c.id);
        const near = this.cageCandidates(s, c);
        const rough = new Map<string, { to: Sq; v: number; p: number }[]>();
        for (const o of Object.values(opts)) {
            if (o.pReroll < 0.5) continue;
            const on = rows - Math.abs(o.to.y - goal);
            const key = o.to.y === goal ? 'score' : `${Math.min(2, Math.floor((o.to.x * 3) / W))}${on <= 0 ? 'back' : on <= 4 ? 'on' : 'far'}`;
            const v = o.pReroll * 4 + on * 0.1 - markers(s, o.to, them).length * 0.5 - this.crowdRisk(s, o.to) * 0.3;
            (rough.get(key) ?? rough.set(key, []).get(key)!).push({ to: o.to, v, p: o.pReroll });
        }
        for (const [key, l] of rough) for (const q of l.sort((a, b) => b.v - a.v).slice(0, key === 'score' ? 1 : 6)) {
            const there = this.placed(s, [{ player: c.id, to: q.to }]), cage = this.placed(there, this.cageAssign(s, c, near, q.to));
            const v = key === 'score' ? q.p * 2 : q.p * Math.max(positionValue(there, st).v, positionValue(cage, st).v) - (1 - q.p) * 0.5;
            if (!best.has(key) || v > best.get(key)!.v) best.set(key, { to: q.to, v });
        }
        const out: { m: Mode; v: number }[] = [...best.values()].map(b => ({ m: { to: b.to }, v: b.v }));
        out.push({ m: { to: { ...c.at } }, v: positionValue(s, st).v });
        const here: MoveOption = { to: c.at, path: [], rolls: [], p: 1, pReroll: 1, rush: false, marked: false };
        for (const t of s.stack[s.stack.length - 1]?.kind === 'activation' ? [] : this.mine(s)) {
            if (t.id === c.id || t.state !== 'standing' || t.distracted || has(t, 'No Ball') || has(t, 'No Hands')) continue;
            const take = rollChance(t.ag, has(t, 'Nerves of Steel') ? 0 : -markers(s, t.at!, them).length), hands = has(t, 'Catch') || s.rerolls[this.me] > 0 ? take + (1 - take) * take : take;
            const via = s.used.handoff ? undefined : [here, ...Object.values(opts)].filter(o => adjacent(o.to, t.at!)).sort((a, b) => b.pReroll - a.pReroll)[0];
            const h = via ? via.pReroll * hands : 0, pp = !s.used.pass && c.pa !== null && dist(t.at!, c.at) > 1 ? passOdds(s, c.id, t.at!)?.complete ?? 0 : 0;
            const p = Math.max(h, pp); if (p < 0.5) continue;
            const got = { ...s, ball: { ...s.ball, carrier: t.id } }, reach = t.acted ? 0 : t.ma, left = Math.abs(t.at!.y - goal);
            out.push({ m: { relay: { id: t.id, as: h >= pp ? 'handoff' : 'pass', via: via?.to ?? c.at } }, v: p * (left <= reach + 1 ? 1 : positionValue(got, st).v + 0.03 * Math.min(reach, left)) - (1 - p) * 0.5 });
        }
        return out.sort((a, b) => b.v - a.v).map(o => o.m);
    }
    private nature: Character | null = null;
    private character(s: MatchState): Character {
        const n = (this.nature ??= !Bot.off.has('character') && this.feels(s) ? characterOf(s, this.me) : PLAIN), m = this.mode;
        return m.air || m.hurry ? { ...n, air: n.air + (m.air ?? 0), hurry: n.hurry + (m.hurry ?? 0) } : n;
    }
    private weights(s: MatchState): Weights {
        const c = this.character(s);
        const m = this.mode;
        return { hit: Bot.knob('hit', NEUTRAL.hit) + c.hit + (m.hit ?? 0), marked: Bot.knob('marked', NEUTRAL.marked) + c.clear + (m.marked ?? 0), tie: Bot.knob('tie', NEUTRAL.tie) + c.grapple + (m.tie ?? 0), fear: Bot.knob('fear', 0) + (m.fear ?? 0), clock: !Bot.off.has('clock'), throws: !Bot.off.has('ttm') && !Bot.off.has('ttmplan') };
    }

    /** What the coach makes of a position as his turn ends (for measuring it: test/forecast.ts). */
    judge(s: MatchState) { this.sit = situation(s, this.me); this.theirsNow = this.theirs(s); return positionValue(s, this.stakes(s)); }

    private layout: { turn: string; key: string; moves: Map<string, Sq>; gain: number } | null = null;
    /** Where everyone stands and who has the ball, with the moves still to come from `moves` already made. */
    private boardKey(s: MatchState, moves: Map<string, Sq>): string {
        return Object.values(s.players).map(p => { const q = moves.get(p.id) ?? p.at; return `${p.id}${q ? sqKey(q) : '-'}${p.state[0]}`; }).join(' ') + (s.ball.carrier ?? (s.ball.at ? sqKey(s.ball.at) : ''));
    }

    /**
     * The free players' places, found together: each in turn tries the squares he can reach safely and takes the one that
     * leaves the best position after our turn (position.ts), until nobody can improve on it. Cages, screens, receivers and
     * markers are whatever comes out of that. Returns the next man to move; the rest follow as long as nothing unforeseen
     * happens, and it is worked out again when something does.
     */
    private arrange(s: MatchState, players: Player[], risky: boolean): { player: string; to: Sq } | null {
        // what getting there may cost: nothing on a safe route, else the chance of a fall times the fall
        // and the turn it ends (little: these moves come last)
        const next = (moves: Map<string, Sq>) => {
            // whoever can walk to his place now (another may have to clear it first)
            for (const [id, to] of moves) {
                const p = players.find(q => q.id === id), o = p && this.opts(s, id)[sqKey(to)];
                if (o && (o.p >= this.st.supportSafe || (risky && o.p >= 0.6)) && !playerAt(s, to)) return { player: id, to };
            }
            return null;
        };
        const left = (m: Map<string, Sq>) => new Map([...m].filter(([id]) => players.some(p => p.id === id && !sqEq(p.at, m.get(id)!))));
        if (this.layout?.turn === this.planTurn) {
            const moves = left(this.layout.moves);
            if (this.boardKey(s, moves) === this.layout.key) return next(moves);
        }
        const st = this.stakes(s), seen = new Map<string, number>();
        const value = (b: MatchState) => {
            const key = this.boardKey(b, new Map());
            let v = seen.get(key);
            if (v === undefined) seen.set(key, v = positionValue(b, st).v - this.mine(b).reduce((a, p) => a + this.crowdRisk(b, p.at!), 0) * 0.02);
            return v;
        };
        const ball = s.ball.carrier ? s.players[s.ball.carrier]!.at! : s.ball.at;
        if (!ball) return null;
        const goal = endZoneRow(s, this.me), ours = endZoneRow(s, other(this.me)), myBall = s.players[s.ball.carrier ?? '']?.team === this.me;
        const foes = this.theirs(s).filter(e => e.state === 'standing');
        const tries = new Map(players.map(p => [p.id, this.placesFor(s, p, ball, myBall ? goal : ours, foes, myBall)]));
        const start = value(s);
        const fallen = new Map<string, number>();
        const ifHeFalls = (p: Player) => {
            let v = fallen.get(p.id);
            if (v === undefined) fallen.set(p.id, v = positionValue({ ...s, players: { ...s.players, [p.id]: { ...p, state: 'prone' } } }, st).v - downCost(p, this.worth(s, p), this.gameShare(s)));
            return v;
        };
        const cost = (p: Player, q: Sq) => {
            const o = sqEq(q, p.at) ? undefined : this.opts(s, p.id)[sqKey(q)];
            if (!o || o.p >= this.st.supportSafe) return o ? 0.004 : 0;
            // he may fall where he stands: the position with him on the ground there, against the one he leaves
            return 0.02 + (1 - o.p) * Math.max(0.03, start - ifHeFalls(p) + 0.03);
        };
        const climb = (from: MatchState) => {
            let board = from, v = value(from);
            for (let round = 0; round < (this.mode.quick ? 1 : 3); round++) {
                let moved = false;
                for (const p of players) {
                    const now = board.players[p.id]!.at!;
                    let best: { q: Sq; v: number } | null = null;
                    for (const q of [p.at!, ...tries.get(p.id)!]) {
                        if (sqEq(q, now) || playerAt(board, q)) continue;
                        const b: MatchState = { ...board, players: { ...board.players, [p.id]: { ...p, at: q } } };
                        const w = value(b) - cost(p, q) + cost(p, now);
                        if (w > v + 0.003 && (!best || w > best.v)) best = { q, v: w };
                    }
                    if (best) { board = { ...board, players: { ...board.players, [p.id]: { ...p, at: best.q } } }; v = value(board); moved = true; }
                }
                if (!moved) break;
            }
            return { board, v };
        };
        // One man at a time never finds what takes several (a lone corner man changes nothing: they come round the other
        // side), so it also starts from a whole cage, and whoever adds nothing to it goes elsewhere.
        let { board, v } = climb(s);
        if (myBall) {
            const c = s.players[s.ball.carrier!]!, caged = this.placed(s, this.cageAssign(s, c, players, c.at!));
            const other = caged === s ? null : climb(caged);
            if (other && other.v > v) ({ board, v } = other);
        }
        const moves = new Map(players.filter(p => !sqEq(board.players[p.id]!.at, p.at)).map(p => [p.id, board.players[p.id]!.at!]));
        this.layout = { turn: this.planTurn, key: this.boardKey(s, moves), moves, gain: v - start };
        this.note(`placing ${players.length} free players: ${start.toFixed(2)} → ${v.toFixed(2)} TD after ${seen.size} positions. Now: ${positionValue(s, st).why}. Then: ${positionValue(board, st).why}`);
        return next(moves);
    }

    /**
     * Men the formula leaves where they are because every square looks the same to it: they go up the pitch to where the
     * ball will be after its next move, spread out in front of it, never back, as long as the position isn't worse for it.
     * (User's game, 27 Dec: the ball picked up deep, out of everyone's reach, one blitz, and four Orcs standing still.)
     */
    private comeAlong(s: MatchState, players: Player[], carrier: Player): { player: string; to: Sq } | null {
        if (!players.length) return null;
        const goal = endZoneRow(s, this.me), rows = (q: Sq) => Math.abs(q.y - goal), c = carrier.at!;
        const meet = Math.max(1, rows(c) - carrier.ma), st = this.stakes(s), now = positionValue(s, st).v;
        const mates = this.mine(s).filter(p => p.id !== carrier.id);
        const worth = (p: Player, q: Sq) => -Math.abs(rows(q) - meet) - Math.max(0, Math.abs(q.x - c.x) - 3) * 0.7
            - mates.filter(m => m.id !== p.id && dist(m.at!, q) <= 1).length * 1.5 - markers(s, q, other(this.me)).length * 2 - this.crowdRisk(s, q);
        for (const p of [...players].sort((a, b) => rows(a.at!) - rows(b.at!))) {
            const from = worth(p, p.at!);
            const best = Object.values(this.opts(s, p.id))
                .filter(o => o.p >= this.st.supportSafe && rows(o.to) < rows(p.at!) && rows(o.to) >= meet - 1 && !playerAt(s, o.to))
                .map(o => ({ to: o.to, v: worth(p, o.to) - o.path.length * 0.05 })).sort((a, b) => b.v - a.v).slice(0, 4)
                .find(o => o.v > from + 0.9 && positionValue(this.placed(s, [{ player: p.id, to: o.to }]), st).v >= now - 0.003);
            if (best) return { player: p.id, to: best.to };
        }
        return null;
    }

    /** The board with these moves made. */
    private placed(s: MatchState, moves: { player: string; to: Sq }[]): MatchState {
        if (!moves.length) return s;
        const players = { ...s.players };
        for (const m of moves) players[m.player] = { ...players[m.player]!, at: m.to };
        return { ...s, players };
    }

    /**
     * The blocks and the blitz, by what they leave us with: each way the dice can fall (he goes down, he's pushed back, our man
     * falls and the turn is over), its chance times what the position is worth after it. The best one that gains, or none.
     * `lost`: what the rest of the turn is still worth, gone if this fails.
     */
    private bestHit(s: MatchState, players: Player[], can: (id: string, as: Act<'activate'>['as']) => boolean, lost: number, floor = 0.01, only?: string): { att: string; def: string; via: Sq; as: 'block' | 'blitz'; gain: number; fall: number; why: string } | null {
        const st = this.stakes(s), share = this.gameShare(s), now = positionValue(s, st).v;
        const down = (b: MatchState, id: string): MatchState => {
            const p = b.players[id]!, had = b.ball.carrier === id;
            return { ...b, players: { ...b.players, [id]: { ...p, state: 'prone' } }, ball: had ? { ...b.ball, carrier: null, at: { ...p.at! } } : b.ball };
        };
        const all: { a: Player; d: Player; via: Sq; as: 'block' | 'blitz'; get: number; spend: number; o: ReturnType<typeof blockOdds>; b: MatchState; rough: number }[] = [];
        const here: MoveOption = { to: { x: 0, y: 0 }, path: [], rolls: [], p: 1, pReroll: 1, rush: false, marked: false };
        for (const a of players) for (const d of this.theirs(s)) {
            if (d.state !== 'standing' || !d.at || !a.at || (only && d.id !== only)) continue;
            const options: ['block' | 'blitz', MoveOption][] = [];
            if (a.state === 'standing' && adjacent(a.at, d.at) && can(a.id, 'block')) options.push(['block', { ...here, to: a.at }]);
            // (on the ground beside him: up, and hit him from there)
            if (a.state === 'prone' && adjacent(a.at, d.at) && !s.used.blitz && can(a.id, 'blitz') && !Bot.off.has('getup')) options.push(['blitz', { ...here, to: a.at }]);
            if (!s.used.blitz && can(a.id, 'blitz')) for (const o of Object.values(this.opts(s, a.id))) if (adjacent(o.to, d.at)) options.push(['blitz', o]);
            for (const [as, o] of options) {
                const up = Bot.off.has('getup') ? 0 : standCost(a);
                // (moveUsed: asked of a man already on his way, a blitz thought over again)
                if (as === 'blitz' && a.ma + 2 - a.moveUsed - o.path.length - (a.state === 'prone' ? 3 : 0) < 1) continue;
                const get = o.pReroll * ((as === 'blitz' || a.moveUsed) && a.moveUsed + o.path.length + up + 1 > a.ma ? 5 / 6 : 1);
                const b = as === 'block' ? s : { ...s, players: { ...s.players, [a.id]: { ...a, at: o.to, state: 'standing' as const } } };
                const { n, chooser } = blockDice(b, a.id, d.id), odds = hitOdds(b, b.players[a.id]!, d, n, chooser, s.ball.carrier, as === 'blitz');
                all.push({ a, d, via: o.to, as, get, spend: o.pReroll > o.p + 1e-9 ? 1 - o.p : 0, o: odds, b, rough: get * (odds.pDefDown * (s.ball.carrier === d.id ? 3 : 1) - odds.pAttDown) - (1 - get) });
            }
        }
        type Hit = { att: string; def: string; via: Sq; as: 'block' | 'blitz'; gain: number; fall: number; why: string };
        const good: Hit[] = [];
        // (a man of ours on the ground is worth about as much here as one toe to toe with them, who can be hit. A price for lying
        // down, 0.03 TD, lost games: -0.05, standard error 0.04)
        for (const h of all.sort((x, y) => y.rough - x.rough).slice(0, this.mode.quick ? 8 : 24)) {
            const { a, d, b, o, get } = h, ca = downCost(a, this.worth(s, a), share, d), cd = downCost(d, this.worth(s, d), share, a);
            const back = { x: d.at!.x + Math.sign(d.at!.x - h.via.x), y: d.at!.y + Math.sign(d.at!.y - h.via.y) };
            const off = !onPitch(s, back), pushed = off || playerAt(b, back) ? b : { ...b, players: { ...b.players, [d.id]: { ...d, at: back } } };
            // off the pitch: he's gone for the drive at least, and a ball he held is thrown back in from there
            const surf = intoCrowd(b, h.via, d);
            const gone: MatchState = surf ? { ...b, players: { ...b.players, [d.id]: { ...d, at: null, state: 'reserve' } }, ball: b.ball.carrier === d.id ? { ...b.ball, carrier: null, at: { ...d.at! } } : b.ball } : b;
            const vDown = surf ? positionValue(gone, st).v + cd * 2 : positionValue(down(pushed, d.id), st).v + cd, vPush = positionValue(pushed, st).v + (off ? cd * 2 : 0);
            const vFall = positionValue(down(b, a.id), st).v - ca - lost;
            // (both down is in either chance: he goes down, and so does our man, and the turn ends)
            const both = Bot.off.has('both') ? 0 : o.pBoth ?? 0, vBoth = both ? positionValue(down(down(b, d.id), a.id), st).v + cd - ca - lost : 0;
            const push = Math.max(0, 1 - o.pDefDown - o.pAttDown + both);
            // a team re-roll his way there may eat is one less for the turns to come (a friend's game, 31 Dec: on turn 1, the ball
            // safe, two rushes and one die against Block, and the only re-roll gone on the way)
            const eats = h.spend * Bot.knob('rrcost', 0.1) * Math.min(1, this.sit.turnsLeft / 6);
            const v = -eats + get * ((o.pDefDown - both) * vDown + both * vBoth + push * vPush + (o.pAttDown - both) * vFall) + (1 - get) * vFall;
            if (v > now + floor) good.push({ att: a.id, def: d.id, via: h.via, as: h.as, gain: v - now, fall: 1 - get + get * o.pAttDown,
                why: `${now.toFixed(2)} now; down ${(o.pDefDown * get * 100).toFixed(0)}% → ${vDown.toFixed(2)}, pushed → ${vPush.toFixed(2)}, we fall ${((1 - get + get * o.pAttDown) * 100).toFixed(0)}% → ${vFall.toFixed(2)}` });
        }
        if (!good.length) return null;
        let best = good.reduce((x, y) => (y.gain > x.gain ? y : x));
        // two hits worth throwing: the one that puts less of the other at risk goes first (user's game, 28 Dec: a Goblin threw two
        // dice against him, 56% to end the turn, with the Big Un's good block still to come)
        if (!Bot.off.has('order')) for (const h of good) if (h.att !== best.att && h.def !== best.def && !(h.as === 'blitz' && best.as === 'blitz') && best.fall * h.gain > h.fall * best.gain + 1e-9)
            best = { ...h, why: `${h.why}; before ${this.nm(best.att, s)}'s, ${(best.fall * 100).toFixed(0)}% to end the turn` };
        return best;
    }

    /** Squares worth trying for a free player: round the ball, next to theirs, and up the pitch (or back towards our line without the ball). */
    private placesFor(s: MatchState, p: Player, ball: Sq, line: number, foes: Player[], myBall: boolean): Sq[] {
        // (a man who is marked has to dodge to go anywhere: without the ball the odds decide, not the marking; with it he stays)
        const free = Object.values(this.opts(s, p.id)).filter(o => (o.p >= this.st.supportSafe || (o.p >= 0.6 && markers(s, p.at!, other(this.me)).length > 0 && !Bot.off.has('leave') && !myBall)) && !playerAt(s, o.to) && !(sqEq(o.to, s.ball.at) && !s.ball.carrier)).map(o => o.to);
        const near = (q: Sq) => dist(q, ball);
        const take = (l: Sq[], n: number, by: (q: Sq) => number) => [...l].sort((a, b) => by(a) - by(b)).slice(0, this.mode.quick ? Math.ceil(n / 2) : n);
        const out = new Map<string, Sq>();
        const add = (l: Sq[]) => { for (const q of l) out.set(sqKey(q), q); };
        add(take(free.filter(q => near(q) <= 2), 12, near));
        // next to one of theirs, those by the ball first
        add(take(free.filter(q => foes.some(e => adjacent(e.at!, q))), 6, near));
        const gap = (q: Sq) => Math.min(...foes.map(e => dist(e.at!, q)), 6);
        if (myBall) add(take(free.filter(q => Math.abs(q.y - line) < Math.abs(ball.y - line) && near(q) > 2), 6, q => Math.abs(q.y - line) - gap(q) * 1.2 + (near(q) > 6 ? 3 : 0)));
        // between the ball and our line, spread over the width
        else for (const third of [0, 1, 2]) add(take(free.filter(q => Math.floor((q.x * 3) / rulesOf(s).cols) === third && Math.abs(q.y - line) < Math.abs(ball.y - line)), 3, near));
        return [...out.values()];
    }

    // ── prompts that aren't "what next this turn" ──────────────────────────

    private prompt(s: MatchState, top: MatchState['stack'][number], acts: Action[], by: <T extends Action['t']>(t: T) => Act<T>[]): Action | null {
        const me = this.me;
        // the coin toss: receive
        if (by('tossChoice').length) return by('tossChoice').find(a => !a.kick) ?? null;
        // set-up: the playbook's formation, then done
        if (top.kind === 'setup') return this.setup(s, top, acts, by);
        // a bomb we caught must be thrown on: where it hurts them most and us least
        if (top.kind === 'pass' && top.phase === 'aim') {
            const blast = (sq: Sq) => Object.values(s.players).reduce((n, p) => {
                if (!p.at || Math.max(Math.abs(p.at.x - sq.x), Math.abs(p.at.y - sq.y)) > 1) return n;
                const w = p.state === 'standing' ? 1 : 0.5;
                const centre = p.at.x === sq.x && p.at.y === sq.y ? 2 : 1;
                return n + (p.team === me ? -3 : 1) * w * centre;
            }, 0);
            const from = s.players[top.passerId]!.at!;
            const far = (sq: Sq) => Math.hypot(sq.x - from.x, sq.y - from.y) >= 2.5 ? 0 : -5;       // not at our own feet
            const throws = by('throw').filter(a => !a.hail);
            return throws.reduce((b, a) => (blast(a.to) + far(a.to) > blast(b.to) + far(b.to) ? a : b), throws[0]!);
        }
        // kick deep, down the middle of their half
        if (by('kick').length) {
            const ks = by('kick');
            // they set up at the end we attack, so their deep field is a couple of rows from our goal line
            const R = rulesOf(s);
            const want: Sq = { x: Math.floor(R.cols / 2), y: endZoneRow(s, me) === 0 ? 2 : R.rows - 3 };
            return ks.reduce((b, a) => (dist(a.to, want) < dist(b.to, want) ? a : b));
        }
        if (by('touchback').length) return this.touchback(s, by('touchback'));
        if (by('highKick').length) {
            // whoever has the best hands stands under it (nobody lumbering, nobody who may not hold it)
            const spot = this.kickSpot(s), hands = (id: string) => { const p = s.players[id]!, c = rollChance(p.ag, spot ? -markers(s, spot, other(me)).length : 0); return has(p, 'No Ball') || has(p, 'No Hands') || p.st >= 5 ? 0 : (has(p, 'Catch') ? c + (1 - c) * c : c) + p.ma * 0.01; };
            const best = by('highKick').filter(a => a.player).sort((a, b) => hands(b.player!) - hands(a.player!))[0];
            if (best && hands(best.player!) >= 0.5 && !Bot.off.has('special')) return best;
            return by('highKick').find(a => a.player === null) ?? by('highKick')[0]!;
        }
        if (by('intercept').length) return by('intercept').find(a => a.player !== null) ?? by('intercept')[0]!;
        if (by('divingTackle').length) return by('divingTackle').find(a => a.player !== null) ?? by('divingTackle')[0]!;
        if (by('apothecary').length) return { t: 'apothecary', use: true };
        // the referee: always argue, then bribe if we can
        if (by('argue').length) return { t: 'argue', use: true };
        if (by('bribe').length) return { t: 'bribe', use: true };
        // inducements: what to do with each
        const induce = this.inducement(s, top, acts, by);
        if (induce) return induce;
        if (by('lashOut').length) {
            const carrier = s.ball.carrier;
            return by('lashOut').find(a => a.target && a.target !== carrier) ?? by('lashOut').find(a => !a.target) ?? by('lashOut')[0]!;
        }
        // Bloodlust, his activation over: any Thrall but the one with the ball, one already down for choice
        if (by('bite').length && top.kind === 'activation' && top.phase === 'bite') return this.bite(s, by('bite')) ?? { t: 'bite', target: null };
        // Trickster: somewhere fewer of them can reach him (always worth it for the ball carrier)
        if (by('trickster').length && top.kind === 'block') {
            const d = s.players[top.defId]!, near = (q: Sq) => markers(s, q, other(me)).length + (q.x === 0 || q.x === rulesOf(s).cols - 1 ? 1.5 : 0);
            const best = by('trickster').filter(a => a.to).reduce((b, a) => (near(a.to!) < near(b.to!) ? a : b));
            return near(best.to!) < near(d.at!) ? best : { t: 'trickster', to: null };
        }
        // Swoop: downfield
        if (by('swoop').length) {
            const f = top.kind === 'ttm' ? top : null, m = f ? s.players[f.missileId]! : null;
            if (f && m && s.ball.carrier === m.id && this.feels(s) && !Bot.off.has('ttm')) {
                const run = runsIn(s, m, !m.acted), in_ = (a: Act<'swoop'>) => [...comeDown(s, f.to, a.dir).at.values()].reduce((n, l) => n + l.p * (playerAt(s, l.q) && playerAt(s, l.q)!.id !== m.id ? 0 : rollChance(m.ag, (f.quality === 'superb' ? 0 : -1) - markers(s, l.q, other(me)).length)) * run(l.q), 0);
                return by('swoop').reduce((b, a) => (in_(a) > in_(b) + 1e-9 ? a : b));
            }
            return by('swoop').find(a => a.dir && a.dir.y === (endZoneRow(s, me) === 0 ? -1 : 1)) ?? by('swoop')[0]!;
        }
        // Taunt: drag their blocker forward, unless that puts him next to our carrier
        if (by('taunt').length && top.kind === 'followUp') {
            const c = s.ball.carrier ? s.players[s.ball.carrier] : undefined;
            const nearOurBall = !!c?.at && c.team === me && adjacent(c.at, top.to);
            return { t: 'taunt', yes: !nearOurBall };
        }
        // Brawler / Hatred: re-roll the one die we'd otherwise have to take, when it's bad for us
        if (by('rerollDie').length && top.kind === 'block' && s.players[top.attId]?.team === me) {
            const att = s.players[top.attId]!, def = s.players[top.defId]!;
            const face = this.faces(s, top), vals = top.dice.map(d => face(d).ev);
            const got = top.chooser === att.team ? Math.max(...vals) : Math.min(...vals);
            const pick = by('rerollDie').find(a => vals[a.i] === got && got < 0);
            if (pick) { this.note(`${pick.skill}: re-roll the ${top.dice[pick.i]} (${got.toFixed(1)})`); return pick; }
        }
        // (our own choice of dice: the re-roll is offered along with them. Until 28 Dec he always took a die, and so never threw a
        // bad block of ours again: +0.08 wins less losses a game, standard error 0.04. Counting on the re-roll when choosing the
        // block was tried too, and cost games: he took more risks and had none left for the pick-up)
        if (by('chooseDie').length && top.kind === 'block' && by('reroll').length && !Bot.off.has('rrown')) {
            const again = this.reroll(s, top);
            if (again.t === 'reroll' && again.use) return again;
        }
        if (by('chooseDie').length && top.kind === 'block') return this.chooseDie(s, top, by('chooseDie'));
        if (by('reroll').length) {
            const r = this.reroll(s, top);
            return acts.some(a => a.t === 'reroll' && a.use === (r as { use?: boolean }).use) ? r : { t: 'reroll', use: false };
        }
        // On the Ball: the nearest player with it heads for where the ball is going, through squares needing no dodge
        if (top.kind === 'onTheBall' && (by('otb').length || by('otbStep').length)) {
            const goal = top.context === 'kick' ? top.ball! : ([...s.stack].reverse().find(x => x.kind === 'pass') as { to: Sq } | undefined)?.to;
            if (!goal) return by('otb').find(a => !a.player) ?? { t: 'otbStop' };
            if (by('otb').length) {
                const pick = by('otb').filter(a => a.player).map(a => ({ a, d: dist(s.players[a.player!]!.at!, goal) }))
                    .filter(x => x.d > 1 && x.d <= 4).sort((x, y) => x.d - y.d)[0];
                if (pick) this.note(`On the Ball: ${s.players[pick.a.player!]!.name} heads for the ball`);
                return pick?.a ?? by('otb').find(a => !a.player)!;
            }
            const p = s.players[top.playerId!]!;
            const marked = markers(s, p.at!, p.team === 'home' ? 'away' : 'home').length > 0;
            const step = marked ? undefined : by('otbStep').filter(a => dist(a.to, goal) < dist(p.at!, goal)).sort((x, y) => dist(x.to, goal) - dist(y.to, goal))[0];
            return step && dist(p.at!, goal) > 1 ? step : { t: 'otbStop' };
        }
        // Dump-off: throw it to a free team-mate in Quick range (no one marking him); else keep it
        if (by('dumpOff').length && top.kind === 'block') {
            const them = me === 'home' ? 'away' : 'home';
            const pick = by('dumpOff').filter(a => a.to).map(a => ({ a, m: playerAt(s, a.to!) }))
                .filter(x => x.m && x.m.team === me && x.m.state === 'standing' && !markers(s, x.m.at!, them).length)
                .sort((x, y) => (x.m!.at!.y - y.m!.at!.y) * (me === 'home' ? 1 : -1))[0];
            if (pick) { this.note(`Dump-off to ${pick.m!.name}`); return pick.a; }
            return { t: 'dumpOff', to: null };
        }
        // Saboteur: a Knock-out for a blocker down is a fair trade only against a better man, or the ball
        if (by('saboteur').length && top.kind === 'knockDown') {
            const p = s.players[top.playerId]!, foe = top.byId ? s.players[top.byId] : undefined;
            return { t: 'saboteur', use: !!foe && (s.ball.carrier === foe.id || costOf(foe) > costOf(p)) };
        }
        // Pile Driver: on a dearer man than himself, never with the ball
        if (by('pileDriver').length && top.kind === 'pile') return { t: 'pileDriver', use: s.ball.carrier !== top.playerId && costOf(s.players[top.targetId]!) > costOf(s.players[top.playerId]!) };
        // Safe Pair of Hands: put the ball down by a team-mate, away from them
        if (by('safeHands').length) {
            const close = (q: Sq, team: 'home' | 'away') => Math.min(99, ...Object.values(s.players)
                .filter(m => m.team === team && m.state === 'standing' && m.at && m.id !== (top as { playerId?: string }).playerId).map(m => dist(m.at!, q)));
            const score = (q: Sq) => close(q, me === 'home' ? 'away' : 'home') - close(q, me);
            return by('safeHands').reduce((b, a) => (score(a.to) > score(b.to) ? a : b));
        }
        if (by('pushTo').length && top.kind === 'push') return this.push(s, top, by('pushTo'));
        if (by('followUp').length) return this.followUp(s, by('followUp'));
        if (top.kind === 'activation' && top.phase === 'act' && s.players[top.playerId]?.team === me) return this.continueActivation(s, top, acts, by);
        if (by('activate').length || by('endTurn').length) return this.nextActivation(s, acts, by);
        return null;
    }

    /** Prayers, Desperate Measures, the Wizard, the Weather Mage: simple, sensible choices. */
    private inducement(s: MatchState, top: MatchState['stack'][number], acts: Action[], by: <T extends Action['t']>(t: T) => Act<T>[]): Action | null {
        const me = this.me;
        const val = (id: string) => { const p = s.players[id]!; return p.st * 3 + (7 - p.ag) * 2 + p.ma + p.skills.length; };
        if (by('chooseSkill').length) {
            for (const k of ['Block', 'Dodge', 'Sure Hands', 'Tackle', 'Mighty Blow', 'Guard']) { const a = by('chooseSkill').find(x => x.skill === k); if (a) return a; }
            return by('chooseSkill')[0]!;
        }
        if (by('choosePlayer').length) return by('choosePlayer').reduce((b, a) => (val(a.player) > val(b.player) ? a : b));
        if (top.kind === 'preKick') {
            const dope = by('youDope').filter(a => a.stat === 'st');
            if (dope.length) return dope.reduce((b, a) => (val(a.player) > val(b.player) ? a : b));
            return { t: 'preKickDone' };
        }
        if (top.kind === 'offer') {
            if (top.what === 'Sports Espionage') return { t: 'measure', use: true };
            const p = top.playerId ? s.players[top.playerId] : undefined;
            const act = s.stack.find(f => f.kind === 'activation' && f.playerId === top.playerId);
            return { t: 'measure', use: !!p && (s.ball.carrier === p.id || (act?.kind === 'activation' && act.as === 'blitz')) };
        }
        if (top.kind === 'mage') {
            const t = top.dice[0] + top.dice[1];
            return by('weatherMod').find(a => t + a.mod >= 4 && t + a.mod <= 10) ?? { t: 'weatherMod', mod: 0 };
        }
        if (top.kind !== 'turn') return null;
        if (by('throwRock').length) return { t: 'throwRock' };
        if (by('weatherMage').length && s.weather !== 'Perfect Conditions') return { t: 'weatherMage' };
        // Fireball where it catches at least three of theirs standing and none of ours
        if (by('fireball').length) {
            let best: { a: Act<'fireball'>; v: number } | null = null;
            for (const a of by('fireball')) {
                let v = 0;
                for (const p of Object.values(s.players)) if (p.at && dist(p.at, a.at) <= 1 && p.state === 'standing') v += p.team === me ? -2 : s.ball.carrier === p.id ? 2 : 1;
                if (!best || v > best.v) best = { a, v };
            }
            if (best && best.v >= 3) return best.a;
        }
        void acts;
        return null;
    }

    private touchback(s: MatchState, opts: Act<'touchback'>[]) {
        const score = (id: string) => {
            const p = s.players[id]!;
            const enemies = markers(s, p.at!, other(this.me)).length;
            const near = Object.values(s.players).filter(q => q.team === other(this.me) && q.at && dist(q.at, p.at!) <= 3).length;
            return (has(p, 'Sure Hands') ? 2 : 0) + (6 - p.ag) * 0.5 - enemies * 3 - near;
        };
        return opts.reduce((b, a) => (score(a.player) > score(b.player) ? a : b));
    }

    /** What each face is worth to the blocker in this block (clash.ts); the plain values with BB_OFF=clash. */
    private faces(s: MatchState, f: BlockFrame) {
        const att = s.players[f.attId]!, def = s.players[f.defId]!;
        if (clashes.on && att.at && def.at) return faceWorth(s, att, def, !!f.blitz, !!f.second, intoCrowd);
        return (face: BlockFrame['dice'][number]) => { const o = faceOutcome(face, att, def); return { a: o.attDown ? 1 : 0, d: o.defDown ? 1 : 0, ev: faceValue(face, att, def, s.ball.carrier), down: o.defDown }; };
    }
    private chooseDie(s: MatchState, f: BlockFrame, opts: Act<'chooseDie'>[]) {
        const att = s.players[f.attId]!, def = s.players[f.defId]!;
        const face = this.faces(s, f), val = (i: number) => face(f.dice[i]!).ev;
        const attacking = att.team === this.me;
        return opts.reduce((b, a) => ((attacking ? val(a.i) > val(b.i) : val(a.i) < val(b.i)) ? a : b));
    }

    /**
     * Whether a turnover now matters enough to spend a team re-roll on it ("only re-roll the ones that matter"): always
     * late in the half or with more re-rolls than turns to spend them in; when their carrier could walk in after it
     * (a turnover hands them a likely touchdown); while the ball is ours (the cage is half built) or loose (who gets
     * it next matters); otherwise when two or more of ours still have something to do this turn, or we hold 2+.
     */
    private rerollMatters(s: MatchState): boolean {
        const me = this.me;
        if (Bot.off.has('reroll')) return this.sit.turnsLeft <= 2 || s.rerolls[me] >= this.sit.turnsLeft || s.rerolls[me] >= 2;
        if (this.sit.turnsLeft <= 2 || s.rerolls[me] >= this.sit.turnsLeft || s.rerolls[me] >= 2) return true;
        const c = s.ball.carrier ? s.players[s.ball.carrier] : null;
        if (!c || c.team === me) return true;
        if (this.threatNow(s, c.id).td >= 0.25) return true;
        const top = s.stack[s.stack.length - 1];
        const acting = top && 'playerId' in top ? (top as { playerId: string }).playerId : null;
        return this.mine(s).filter(p => p.id !== acting && !p.acted && p.state === 'standing').length >= 2;
    }

    /** Our ball, looked after, and turns to come: a failure is weighed against the re-roll, not simply undone. */
    private calm(s: MatchState, p: Player): boolean {
        const c = s.ball.carrier ? s.players[s.ball.carrier] : null;
        // (their ball or a loose one as well, and a re-roll at 0.2 TD, about what it is worth over a game: tried, and no better,
        // -0.06 wins less losses, standard error 0.04. A turnover now is sure; the one saved for may never come)
        return this.feels(s) && !!c && c.team === this.me && c.id !== p.id && c.acted && this.sit.turnsLeft > 2 && s.rerolls[this.me] < this.sit.turnsLeft;
    }
    /** What the others would still add to this turn if it goes on: their places, and the best hit left. */
    private stillToCome(s: MatchState, p: Player): number {
        const others = this.mine(s).filter(q => q.id !== p.id && q.id !== s.ball.carrier && !q.acted && q.at && q.state !== 'stunned');
        if (!others.length) return 0;
        const kept = this.layout, up = others.filter(q => q.state === 'standing');
        this.layout = null;
        const places = up.length && this.arrange(s, up, false) ? this.layout!.gain : 0;
        this.layout = kept;
        return places + (this.bestHit(s, others, (_, as) => as === 'block' || !s.used.blitz, 0)?.gain ?? 0);
    }
    /**
     * Mitigation (the user, 31 Dec: two rushes for a one-die block on turn 1, everyone else done; he should have let the first
     * failed rush go): the turn ending here with the re-roll in hand, against paying for it and what it then leads to. In TD:
     * [give up, carry on]. `at`: where he goes down; `q`: the chance the roll comes off this time.
     */
    private salvage(s: MatchState, p: Player, at: Sq, q: number, block?: { def: string; both: boolean }): [number, number] {
        const st = this.stakes(s), share = this.gameShare(s), price = Bot.knob('rrprice', 0.1) * Math.min(1, this.sit.turnsLeft / 6) / Math.max(1, s.rerolls[this.me]);
        const b: MatchState = { ...s, stack: [], used: { ...s.used, blitz: true }, rerollUsed: { ...s.rerollUsed, [this.me]: true }, players: { ...s.players, [p.id]: { ...p, at, state: 'standing' } } };
        const lost = this.stillToCome(b, p), man = b.players[p.id]!;
        const fallen = (x: MatchState, id: string): MatchState => ({ ...x, players: { ...x.players, [id]: { ...x.players[id]!, state: 'prone' } } });
        const foe = block ? s.players[block.def]! : null;
        const give = positionValue(block?.both ? fallen(fallen(b, p.id), foe!.id) : fallen(b, p.id), st).v - downCost(p, this.worth(s, p), share) + (block?.both ? downCost(foe!, this.worth(s, foe!), share, p) : 0) - lost;
        if (block) {
            const h = this.bestHit(b, [{ ...man, moveUsed: 0 }], (_, as) => as === 'block', lost, -9, block.def);
            return [give, q * (positionValue(b, st).v + (h?.gain ?? 0)) + (1 - q) * give - price];
        }
        return [give, q * this.onward(b, man, lost) + (1 - q) * give - price];
    }
    /** What the rest of his action may still bring from where he stands: the hit he set out for, his place, or nothing more. */
    private onward(b: MatchState, p: Player, lost: number): number {
        const st = this.stakes(b), goal = this.plans.get(p.id), here = positionValue(b, st).v;
        if (goal?.kind === 'blitz') return here + (this.bestHit({ ...b, used: { ...b.used, blitz: false } }, [p], () => true, lost)?.gain ?? 0);
        if (goal && 'to' in goal && typeof goal.to === 'object') return Math.max(here, positionValue({ ...b, players: { ...b.players, [p.id]: { ...p, at: goal.to } } }, st).v);
        return here;
    }

    private reroll(s: MatchState, top: MatchState['stack'][number]): Action {
        const me = this.me;
        if (top.kind === 'block') {
            const att = s.players[top.attId]!, def = s.players[top.defId]!;
            if (att.team !== me) return { t: 'reroll', use: false };
            const worth = this.faces(s, top), vals = top.dice.map(d => worth(d).ev);
            const got = top.chooser === att.team ? Math.max(...vals) : Math.min(...vals);
            // a disaster (we go down: a turnover) when it matters; or their carrier still standing with a walk-in on —
            // knocking him down is worth the re-roll even without a turnover
            const face = top.dice[vals.indexOf(got)];
            const carrierUp = s.ball.carrier === def.id && !!face && !worth(face).down;
            const urgent = carrierUp && !Bot.off.has('reroll') && this.threatNow(s, def.id).td >= 0.5;
            if (got < 0 && !urgent && att.at && this.calm(s, att) && !Bot.off.has('salvage')) {
                const w = face ? worth(face) : null, [give, on] = this.salvage(s, att, att.at, 1, { def: def.id, both: !!w?.down });
                this.note(`block dice re-roll? ${face}: let it go ${give.toFixed(2)} TD, re-roll ${on.toFixed(2)} TD: ${on > give ? 'yes' : 'no'}`);
                return { t: 'reroll', use: on > give };
            }
            const use = (got < 0 && this.rerollMatters(s)) || urgent;
            this.note(`block dice re-roll? best face for us ${face} (${got.toFixed(1)}); ${use ? (urgent ? 'yes: their carrier still up with a walk-in on' : 'yes: a turnover that matters') : got < 0 ? 'no: the turnover doesn\'t matter enough' : 'no: the result is fine'}`);
            return { t: 'reroll', use };
        }
        // our own pass: it was chosen counting on the re-roll (ev.ts), so a wide or fumbled throw gets one
        // (a bomb thrown wide goes off all the same: only one about to go off in his hands is worth it)
        if (top.kind === 'pass' && top.bomb && !Bot.off.has('bomb')) return { t: 'reroll', use: s.players[top.passerId]?.team === me && top.result === 'fumble' };
        // Bullseye: a scatter into the crowd or onto one of ours is worth another try
        if (top.kind === 'ttm') { const q = top.scatter?.next, there = q && playerAt(s, q); return { t: 'reroll', use: !!q && (!onPitch(s, q) || (!!there && there.team === me && there.id !== top.missileId)) }; }
        if (top.kind === 'pass') return { t: 'reroll', use: s.players[top.passerId]?.team === me };
        if (top.kind === 'roll') {
            const f = top as RollFrame;
            if (f.offer === 'Pro') return { t: 'reroll', use: true };
            const p = s.players[f.playerId];
            const carrier = !!p && s.ball.carrier === p.id;
            if (f.test === 'standUp') return { t: 'reroll', use: false };
            // Steady Footing: a 6 again keeps him up and the turn going — worth it when the turn matters
            if (f.trait === 'Steady Footing') return { t: 'reroll', use: carrier || this.rerollMatters(s) };
            if (f.test === 'trait') return { t: 'reroll', use: carrier || s.rerolls[me] >= 2 };
            // a failure here ends the turn: worth a re-roll if it matters
            const ballRoll = f.test === 'pickup' || f.test === 'catch';
            const step = [...s.stack].reverse().find(x => x.kind === 'step') as { to: Sq } | undefined;
            // (no step: the rush a blitz needs for the block itself)
            const blk = step ? undefined : [...s.stack].reverse().find((x): x is BlockFrame => x.kind === 'block' && x.attId === f.playerId), at = step?.to ?? (blk && p?.at);
            if (!carrier && !ballRoll && p && at && (f.test === 'rush' || f.test === 'dodge') && this.calm(s, p) && !Bot.off.has('salvage')) {
                const [give, on] = this.salvage(s, p, at, rollChance(f.target, f.mod), blk && { def: blk.defId, both: false });
                this.note(`failed ${f.test} by ${this.nm(f.playerId, s)}: let it go ${give.toFixed(2)} TD, re-roll ${on.toFixed(2)} TD: ${on > give ? 'yes' : 'no'}`);
                return { t: 'reroll', use: on > give };
            }
            const use = carrier || ballRoll || this.rerollMatters(s);
            this.note(`failed ${f.test} by ${this.nm(f.playerId, s)}: re-roll ${use ? 'yes' : 'no'} (${carrier ? 'the carrier' : ballRoll ? 'a ball roll' : use ? 'the turnover matters' : 'nothing hangs on it'}; ${s.rerolls[me]} left, ${this.sit.turnsLeft} turns left)`);
            return { t: 'reroll', use };
        }
        return { t: 'reroll', use: false };
    }

    private push(s: MatchState, f: PushFrame, opts: Act<'pushTo'>[]) {
        // pushing: into the crowd if we can, else toward the nearest sideline, else away from their end zone
        const target = s.players[f.targetId]!;
        const mine = target.team !== this.me;
        const edge = (q: Sq) => Math.min(q.x, rulesOf(s).cols - 1 - q.x);
        const off = (q: Sq) => !onPitch(s, q);
        // Frenzy: he'll be hit again where he ends up, so where that block is best (or worst, if it is our man they push)
        const blk = [...s.stack].reverse().find((x): x is BlockFrame => x.kind === 'block' && x.defId === target.id), by = blk ? s.players[blk.attId] : undefined;
        const again = clashes.on && by?.at && blk && !blk.second && !blk.knockDef && has(by, 'Frenzy') ? (q: Sq) => secondBlock(s, by, target, q, !!blk.blitz, intoCrowd) ?? 0 : null;
        const score = (q: Sq) => {
            if (off(q)) return mine ? 100 : -100;
            let v = -edge(q) * 2;
            if (mine) v += Math.abs(q.y - endZoneRow(s, target.team));          // shove them back toward their own goal… away from scoring
            if (again) return (mine ? 1 : -1) * again(q) * 10 + (mine ? v : -v) * 0.1;
            return mine ? v : -v;
        };
        return opts.reduce((b, a) => (score(a.to) > score(b.to) ? a : b));
    }

    private followUp(s: MatchState, opts: Act<'followUp'>[]) {
        const top = s.stack[s.stack.length - 1];
        const att = top && top.kind === 'followUp' ? s.players[top.attId] : null;
        const yes = opts.find(a => a.yes), no = opts.find(a => !a.yes);
        if (!att || !yes || !no) return yes ?? no ?? opts[0]!;
        if (s.ball.carrier === att.id) return no;                // the carrier stays put
        // the man we pushed: their ball carrier, or one who could score next turn, gets followed whatever the tackle zones
        // there. Staying back leaves him free to walk off (no dodge) through the gap he was pushed out of; following up
        // keeps him in our tackle zone, so he must dodge, and plugs the gap.
        const blk = [...s.stack].reverse().find((f): f is BlockFrame => f.kind === 'block' && f.attId === att.id);
        const def = blk ? s.players[blk.defId] : undefined;
        if (def?.at && def.team !== this.me && !blk!.knockDef) {
            const rows = Math.abs(def.at.y - endZoneRow(s, def.team));
            if (s.ball.carrier === def.id || (s.ball.carrier && s.players[s.ball.carrier]?.team === def.team && rows <= def.ma + 2)) { this.note('follow up: stay on their carrier / a runner in range'); return yes; }
        }
        // a cage player doesn't follow up out of the cage
        const c = s.ball.carrier ? s.players[s.ball.carrier] : null;
        if (top?.kind === 'followUp' && c?.at && c.team === this.me && att.at && adjacent(att.at, c.at) && !adjacent(top.to, c.at) && !this.hitter(att)) return no;
        if (top?.kind === 'followUp' && att.at) {
            const here = markers(s, att.at, other(this.me)).length, there = markers(s, top.to, other(this.me), att.id).length;
            this.note(`follow up? tackle zones here ${here}, there ${there}: ${there > here + 1 ? 'no' : 'yes'}`);
            return there > here + 1 ? no : yes;
        }
        return yes;
    }

    // ── a turn: what to do with whom ─────────────────────────────────────

    private mine(s: MatchState) { return Object.values(s.players).filter(p => p.team === this.me && p.at); }
    private theirs(s: MatchState) { return Object.values(s.players).filter(p => p.team !== this.me && p.at); }
    private canActivate(acts: Action[], id: string, as: Act<'activate'>['as']) {
        return acts.some(a => a.t === 'activate' && a.player === id && a.as === as);
    }

    /** The Thrall to bite: not the one with the ball, one already down for choice, then the cheapest. */
    private bite(s: MatchState, opts: Act<'bite'>[]): Action | null {
        const cost = (id: string) => (s.players[id]!.state === 'standing' ? 100_000 : 0) + costOf(s.players[id]!) / 10;
        return opts.filter(a => a.target && a.target !== s.ball.carrier).sort((x, y) => cost(x.target!) - cost(y.target!))[0] ?? null;
    }

    /**
     * What the next square of a Ball & Chain is worth facing `dir`: a third for each of the three squares, theirs
     * standing good, ours bad (the ball carrier worst), the crowd worst of all; and a nudge towards them.
     */
    private chainWorth(s: MatchState, p: Player, dir: Sq): number {
        const side = dir.x === 0 ? { x: 1, y: 0 } : { x: 0, y: 1 };
        let v = 0;
        for (const k of [-1, 0, 1]) {
            const q = { x: p.at!.x + dir.x + side.x * k, y: p.at!.y + dir.y + side.y * k };
            if (!onPitch(s, q)) { v -= 4; continue; }
            const o = playerAt(s, q);
            if (o) v += o.team === this.me ? (o.id === s.ball.carrier ? -6 : o.state === 'standing' ? -2.5 : -0.5) : (o.id === s.ball.carrier ? 3 : o.state === 'standing' ? 1.5 : 0.5);
            else {
                const them = Math.min(9, ...this.theirs(s).filter(e => e.state === 'standing').map(e => dist(e.at!, q)));
                const us = this.mine(s).filter(m => m.id !== p.id && m.state === 'standing' && dist(m.at!, q) <= 1).length;
                v += 0.15 * (5 - them) - 0.25 * us;
            }
        }
        return v / 3;
    }
    private static readonly WAYS: Sq[] = [{ x: 0, y: -1 }, { x: 0, y: 1 }, { x: -1, y: 0 }, { x: 1, y: 0 }];

    /** The turn's plan, then — before ending it — the dangerous toys: a chainsaw next to someone, a Ball & Chain near them. */
    private nextActivation(s: MatchState, acts: Action[], by: <T extends Action['t']>(t: T) => Act<T>[]): Action {
        // our carrier marked: a Hypnotic Gaze takes a marker's tackle zone away before he moves
        const c = s.ball.carrier ? s.players[s.ball.carrier] : undefined;
        if (c?.at && c.team === this.me && !c.acted) for (const e of markers(s, c.at, other(this.me))) for (const a of by('activate')) {
            const p = s.players[a.player]!;
            if (a.as !== 'gaze' || p.id === c.id || p.state !== 'standing') continue;
            const via = adjacent(p.at!, e.at!) ? p.at! : Object.values(this.opts(s, p.id)).filter(o => adjacent(o.to, e.at!) && o.p >= 0.95).sort((x, y) => x.path.length - y.path.length)[0]?.to;
            if (!via) continue;
            this.plans.set(p.id, { kind: 'gaze', target: e.id, via });
            this.note(`→ ${this.nm(p.id, s)}: gaze at ${this.nm(e.id, s)}, who marks our carrier`);
            return a;
        }
        const stare = this.stare(s, by('activate'));
        if (stare) return stare;
        const next = this.planNext(s, acts, by);
        if (next.t !== 'endTurn') return next;
        // a squig who has done nothing yet bites somebody beside him: their carrier above all, else whoever would run furthest
        if (!Bot.off.has('special') && this.feels(s)) for (const a of by('activate')) {
            const p = s.players[a.player]!;
            if (a.as !== 'block' || p.state !== 'standing' || !has(p, 'Monstrous Mouth')) continue;
            const prey = this.theirs(s).filter(e => e.state === 'standing' && adjacent(e.at!, p.at!) && !e.chomped?.length).sort((x, y) => (y.id === s.ball.carrier ? 99 : y.ma) - (x.id === s.ball.carrier ? 99 : x.ma))[0];
            if (!prey) continue;
            this.plans.set(p.id, { kind: 'block', target: prey.id });
            this.biting = p.id;
            this.note(`→ ${this.nm(p.id, s)}: block, block on ${this.nm(prey.id, s)}, to bite`);
            return a;
        }
        for (const a of by('activate')) {
            const p = s.players[a.player]!;
            if (a.as === 'block' && has(p, 'Chainsaw') && p.state === 'standing') {
                const prey = this.theirs(s).filter(e => e.state === 'standing' && adjacent(e.at!, p.at!)).sort((x, y) => this.worth(s, y).cost - this.worth(s, x).cost)[0];
                if (prey) { this.plans.set(p.id, { kind: 'block', target: prey.id }); this.note(`→ ${this.nm(p.id, s)}: the chainsaw, on ${this.nm(prey.id, s)}`); return a; }
            }
            if (a.as === 'chain' && Math.max(...Bot.WAYS.map(d => this.chainWorth(s, p, d))) > 0) {
                this.plans.set(p.id, { kind: 'chain' });
                this.note(`→ ${this.nm(p.id, s)}: Ball & Chain`);
                return a;
            }
        }
        return next;
    }

    /**
     * Hypnotic Gaze where it opens something up this turn (he comes to as soon as he is activated): a guard who no longer counts
     * when we go for their carrier, or a man who no longer bars our carrier's way to the line.
     */
    private stare(s: MatchState, acts: Act<'activate'>[]): Action | null {
        const gazers = acts.filter(a => a.as === 'gaze' && s.players[a.player]!.state === 'standing' && a.player !== s.ball.carrier), c = s.ball.carrier ? s.players[s.ball.carrier]! : null;
        if (!gazers.length || !c?.at || !this.feels(s) || Bot.off.has('special')) return null;
        const ours = c.team === this.me, goal = endZoneRow(s, this.me);
        if (ours ? c.acted : s.used.blitz && !this.mine(s).some(p => !p.acted && adjacent(p.at!, c.at!))) return null;
        const chance = (b: MatchState) => {
            if (!ours) return this.shot(b, b.players[c.id]!);
            const o = reachOf(b, c.id); let v = 0;
            for (let x = 0; x < o.W; x++) v = Math.max(v, o.pReroll[goal * o.W + x]!);
            return v;
        };
        const now = chance(s);
        let best: { a: Act<'activate'>; e: Player; via: Sq; v: number } | null = null;
        for (const a of gazers) {
            const p = s.players[a.player]!, o = Object.values(this.opts(s, p.id));
            for (const e of this.theirs(s)) {
                if (e.state !== 'standing' || e.distracted || !e.at || (!ours && e.id !== c.id && dist(e.at, c.at) > 2)) continue;
                const way = adjacent(p.at!, e.at) ? { to: p.at!, p: 1 } : o.filter(q => adjacent(q.to, e.at!) && q.p >= 0.9).sort((x, y) => y.p - x.p || x.path.length - y.path.length)[0];
                if (!way) continue;
                // (a 3+; and he has used his own turn on it)
                const b: MatchState = { ...s, players: { ...s.players, [e.id]: { ...e, distracted: true }, [p.id]: { ...p, at: way.to, acted: true } } };
                const v = (2 / 3) * (chance(b) - now);
                if (v > (ours ? 0.1 : 0.05) && (!best || v > best.v)) best = { a, e, via: way.to, v };
            }
        }
        if (!best) return null;
        this.plans.set(best.a.player, { kind: 'gaze', target: best.e.id, via: best.via });
        this.note(`→ ${this.nm(best.a.player, s)}: gaze at ${this.nm(best.e.id, s)}: ${ours ? 'our way to the line' : 'our best shot at their carrier'} ${(now * 100).toFixed(0)}%, +${(best.v * 100).toFixed(0)}`);
        return best.a;
    }

    private planNext(s: MatchState, acts: Action[], by: <T extends Action['t']>(t: T) => Act<T>[]): Action {
        // the ball still in the air (kick-off Charge! / Blitz: the kicking team moves before it lands): the square it will
        // come down on is known, so play as if it were a loose ball there — base their catcher and his takers, screen,
        // blitz — except that nobody runs on to it (user's game, 13 Dec: a Charge! with 4 players and it ended the turn)
        const inAir = !s.ball.carrier && !s.ball.at && !Bot.off.has('charge') ? this.kickSpot(s) : null;
        if (inAir) {
            s = { ...s, ball: { ...s.ball, at: { ...inAir }, carrier: null } };
            this.note(`ball in the air, coming down on (${inAir.x},${inAir.y}): defend it as a loose ball there`);
        }
        const me = this.me, goalRow = endZoneRow(s, me);
        const lastTurn = this.sit.lastTurn;
        const can = (id: string, as: Act<'activate'>['as']) => this.canActivate(acts, id, as);
        const go = (id: string, as: Act<'activate'>['as'], goal: Goal): Action => {
            this.plans.set(id, goal);
            const where = 'to' in goal && typeof goal.to === 'object' ? ` to (${goal.to.x},${goal.to.y})` : 'via' in goal ? ` via (${goal.via.x},${goal.via.y})` : '';
            const tgt = 'target' in goal ? ` on ${this.nm(goal.target, s)}` : goal.kind === 'handoff' ? ` to ${this.nm(goal.to, s)}` : '';
            this.note(`→ ${this.nm(id, s)}: ${as}, ${goal.kind}${'why' in goal ? ` (${goal.why})` : ''}${tgt}${where}`);
            return { t: 'activate', player: id, as };
        };
        this.note(`turn ${this.sit.half}:${s.turn[me]}, ${this.sit.turnsLeft} left in the half, score ${s.score[me]}-${s.score[other(me)]}, re-rolls ${s.rerolls[me]}; ball ${carrierLabel(s, me)}`);
        const ready = this.mine(s).filter(p => by('activate').some(a => a.player === p.id));
        const standing = ready.filter(p => p.state === 'standing');
        const carrier = s.ball.carrier ? s.players[s.ball.carrier]! : null;
        const myBall = carrier?.team === me;

        // 0. the carrier has broken away: his cover follows
        if (this.escort && this.escort.turn === this.planTurn && myBall && carrier && !ready.includes(carrier)) {
            const e = this.escort; this.escort = null;
            const p = s.players[e.id];
            const r = p?.at && ready.includes(p) && can(p.id, 'move') && !playerAt(s, e.to) && markers(s, p.at, other(me)).length === 0 ? this.opts(s, p.id)[sqKey(e.to)] : undefined;
            if (r && r.p >= this.st.supportSafe && carrier.at && adjacent(e.to, carrier.at)) return go(e.id, 'move', { kind: 'move', to: e.to, why: 'escort' });
        }

        // looking ahead tries a turn with the ball going somewhere in particular (ways below)
        if (myBall && carrier && ready.includes(carrier) && can(carrier.id, 'move')) this.ponder(s, carrier);
        const told = this.mode.to || this.mode.relay ? this.mode : null;
        if (told && myBall && carrier && ready.includes(carrier) && !this.toldDone) {
            const m = told.relay;
            if (m && can(carrier.id, m.as) && s.players[m.id]?.at) { this.toldDone = true; return go(carrier.id, m.as, m.as === 'handoff' ? { kind: 'handoff', to: m.id, via: m.via } : { kind: 'pass', to: s.players[m.id]!.at! }); }
            const o = told.to && !sqEq(told.to, carrier.at) && can(carrier.id, 'move') ? this.opts(s, carrier.id)[sqKey(told.to)] : null;
            if (o) { this.toldDone = true; return go(carrier.id, 'move', { kind: 'move', to: o.to, why: 'told' }); }
        }
        const stays = !!told?.to && myBall && !!carrier && ready.includes(carrier) && sqEq(told.to, carrier.at);

        // 1. the ball carrier: score (or hold it to score on the last turn), hand off to someone who can, or a safe step forward (if it's worth it)
        let stalling = !!carrier && myBall && this.plans.get(carrier.id)?.kind === 'move' && (this.plans.get(carrier.id) as { why?: string }).why === 'stall';
        if (stays) stalling = true;
        // (the carrier may have acted already: he can still be thrown)
        if (myBall && carrier && !stalling) {
            const own = ready.includes(carrier) && can(carrier.id, 'move') ? Math.max(0, ...Object.values(this.opts(s, carrier.id)).filter(o => o.to.y === goalRow).map(o => o.pReroll)) : 0;
            const t = own >= this.st.scoreMin ? null : this.throwToScore(s, carrier, can);
            if (t) {
                const quiet = Math.max(ready.includes(carrier) && can(carrier.id, 'move') ? this.advanceEV(s, carrier) : this.standing(s, carrier, carrier.at!).v, own * this.tdValue(s) + (1 - own) * this.lossAt(s, carrier.at!));
                this.note(`throw a team-mate to score: ${this.nm(t.by, s)} throws ${this.nm(t.missile, s)} at (${t.to.x},${t.to.y})${t.hand ? ', handed the ball first' : ''}: ${(t.p * 100).toFixed(0)}%, ${t.ev.toFixed(2)} TD; otherwise ${quiet.toFixed(2)}`);
                if (t.p > 0.05 && t.ev > quiet + 0.03) return t.hand ? go(carrier.id, 'handoff', { kind: 'handoff', to: t.missile, via: t.hand }) : go(t.by, has(s.players[t.by]!, 'Kick Team-Mate') ? 'ktm' : 'ttm', { kind: 'ttm', missile: t.missile, to: t.to, via: t.via });
            }
        }
        if (!stalling && myBall && carrier && ready.includes(carrier) && can(carrier.id, 'move')) {
            const opts = this.opts(s, carrier.id);
            const tds = Object.values(opts).filter(o => o.to.y === goalRow);
            const bestTd = tds.reduce<MoveOption | null>((b, o) => (!b || o.pReroll > b.pReroll ? o : b), null);
            if (bestTd) this.note(`carrier can score: route ${(bestTd.pReroll * 100).toFixed(0)}% (needs ${(this.st.scoreMin * 100).toFixed(0)}%${lastTurn ? ', or anything on the last turn' : ''})`);
            if (bestTd && (bestTd.pReroll >= this.st.scoreMin || (lastTurn && bestTd.pReroll > 0))) {
                if (!this.shouldStall(s, carrier)) return go(carrier.id, 'move', { kind: 'move', to: bestTd.to, why: 'score' });
                this.note('holding the ball to score later (shouldStall: safe enough, turns to burn)');
                // run the clock down: a safe square from which he still walks in next turn, then cage him
                const hold = this.stallSquare(s, carrier);
                if (hold) return go(carrier.id, 'move', { kind: 'move', to: hold, why: 'stall' });
                this.plans.set(carrier.id, { kind: 'move', to: carrier.at!, why: 'stall' });   // he stays where he is this turn
                stalling = true;
            }
        }
        if (!stalling && myBall && carrier && ready.includes(carrier) && can(carrier.id, 'move')) {
            const opts = this.opts(s, carrier.id);
            const bestTd = Object.values(opts).filter(o => o.to.y === goalRow).reduce<MoveOption | null>((b, o) => (!b || o.pReroll > b.pReroll ? o : b), null);
            // a score this turn by someone else: a hand-off or a pass, each weighed by expected value against the
            // carrier's quiet option (walk on, cage up) and against each other
            const quiet = this.advanceEV(s, carrier);
            const ho = this.handoffToScore(s, carrier, opts, acts);
            const evHo = ho ? ho.p * this.tdValue(s) + (1 - ho.p) * this.lossAt(s, carrier.at!) : -Infinity;
            const pa = this.bestPass(s, carrier, acts, t => (!t.acted || t.at!.y === goalRow) && dist(t.at!, carrier.at!) >= 2);
            const evPa = pa ? pa.ev : -Infinity;
            const scorePass = pa && (pa.to.y === goalRow || evPa > quiet);
            // a sure hand-off first (it can't be intercepted or thrown wide); a pass to score only on the last turn of the half
            if (ho && ho.p >= this.st.handoffMin) return go(carrier.id, 'handoff', { kind: 'handoff', to: ho.to, via: ho.via });
            // (measured: passing to score before the blocks cost more than it gained except on the last turn, when holding is worth nothing)
            const passIt = !Bot.off.has('score') && !!pa && scorePass && (lastTurn || (this.feels(s) && !Bot.off.has('passany'))) && evPa > Math.max(quiet, evHo, lastTurn ? -Infinity : this.bestHandoff(s, carrier, acts, () => true)?.ev ?? -Infinity) + 0.03;
            if (ho || pa) this.note(`score this turn by someone else? walk on and cage: ${quiet.toFixed(2)} TD; hand-off: ${ho ? `${(ho.p * 100).toFixed(0)}%, ${evHo.toFixed(2)} TD` : 'none'}; pass: ${pa ? `${(pa.p * 100).toFixed(0)}%, ${evPa.toFixed(2)} TD${lastTurn ? '' : ' (only on the last turn)'}` : 'none'}`);
            if (pa && passIt) { Bot.onPass?.({ p: pa.p, ev: pa.ev, alt: quiet, why: 'score' }); return go(carrier.id, 'pass', { kind: 'pass', to: pa.to }); }
            if (ho && evHo > quiet + 0.03 + 0.3 * (1 - ho.p)) return go(carrier.id, 'handoff', { kind: 'handoff', to: ho.to, via: ho.via });
            if (lastTurn && bestTd) return go(carrier.id, 'move', { kind: 'move', to: bestTd.to, why: 'hail mary' });
        }

        // holding the ball for the last turn: the cage stays, everyone else has nothing better to do than hit people
        if (stalling && !stays) {
            this.cur = { ...this.cur, blitzMin: this.cur.blitzMin - 0.3, riskyMargin: this.cur.riskyMargin - 0.05, foulAppetite: Math.min(1, this.cur.foulAppetite + 0.3) };
        }

        // our carrier is marked: the cage is broken already, so its players are free to hit the markers off him
        const carrierMarked = myBall && !!carrier?.at && markers(s, carrier.at, other(me)).length > 0;

        // the players the cage needs (round where the carrier will end up) are kept back from blocks and blitzes
        const plan = myBall && carrier?.at && !stalling && ready.includes(carrier) ? this.ballPlan(s, carrier, standing.filter(p => can(p.id, 'move')), can) : null;
        const keep = plan ? new Set(plan.kind === 'run' ? (plan.escort ? [plan.escort.id] : []) : [plan.to])
            : myBall && carrier?.at && !lastTurn ? this.cageReserve(s, carrier, standing, ready.includes(carrier) && !stalling, can) : new Set<string>();

        // 2. safe blocks (by anyone but the carrier): we stay up, they might not
        const blocks = this.blockOptions(s, standing.filter(p => p.id !== carrier?.id && !keep.has(p.id) && can(p.id, 'block')));
        const safe = blocks.filter(b => b.odds.pAttDown <= this.st.safeAttDown && b.odds.pDefDown > this.st.safeDefDown).sort((a, b) => b.score - a.score)[0];
        if (safe) { this.note(`safe block: attacker down ${(safe.odds.pAttDown * 100).toFixed(0)}% (≤ ${(this.st.safeAttDown * 100).toFixed(0)}%), defender down ${(safe.odds.pDefDown * 100).toFixed(0)}%, score ${safe.score.toFixed(2)}`); return go(safe.att, 'block', { kind: 'block', target: safe.def }); }

        // 2b. our carrier is marked and hasn't moved: block his markers off him when the dice favour us, so he can go on
        if (myBall && carrier && ready.includes(carrier) && !stalling && !lastTurn) {
            // a turnover here strands him uncaged, so only blocks we're unlikely to fall on
            const free = blocks.filter(b => b.freesCarrier && b.odds.pAttDown <= Math.max(0.12, this.st.safeAttDown) && b.odds.pDefDown > 0.25).sort((a, b) => b.score - a.score)[0];
            if (free) { this.note(`block a marker off our carrier: defender down ${(free.odds.pDefDown * 100).toFixed(0)}%, attacker down ${(free.odds.pAttDown * 100).toFixed(0)}%`); return go(free.att, 'block', { kind: 'block', target: free.def }); }
        }

        // 3. a loose ball: the surest pair of hands goes for it. Secure the Ball (a flat 2+, but he stops on the ball)
        //    when it is clearly surer than a plain pick-up; a plain one keeps him free to run on with it.
        if (!carrier && s.ball.at && !inAir) {
            let best: { id: string; p: number; as: 'move' | 'secure'; v: number } | null = null;
            // picking it up and running it in with the same move is worth half as much again as only having it (the user, 28
            // Dec: hit, scoop, run, then hit, scoop, then hit. Choosing the hit, or keeping a man back, with the loose ball in
            // mind was tried too and cost a little: it comes loose on one turn in five)
            const ball = s.ball.at, rows = Math.abs(ball.y - goalRow);
            const run = (p: Player, as: 'move' | 'secure', o: MoveOption) => {
                if (as === 'secure' || !this.feels(s) || Bot.off.has('scooprun')) return 0;
                const left = p.ma - (p.state === 'prone' ? 3 : 0) - p.moveUsed - o.path.length - rows;
                return 0.5 * (left >= 0 ? 1 : left >= -2 ? (5 / 6) ** -left : 0) * (markers(s, ball, other(me)).length ? rollChance(p.ag, 0) : 1);
            };
            for (const p of ready) {
                const give = this.feels(s) && !Bot.off.has('hands') ? this.givesUp(s, p) : 0;
                const options: ['move' | 'secure', MoveOption | undefined][] = [
                    ['move', can(p.id, 'move') ? this.opts(s, p.id)[sqKey(s.ball.at)] : undefined],
                    ['secure', can(p.id, 'secure') ? moveOptions(s, p.id, { secure: true })[sqKey(s.ball.at)] : undefined],
                ];
                for (const [as, o] of options) {
                    const pr = o ? o.pReroll - (as === 'secure' ? 0.05 : 0) : -1;
                    // the chance of having it, less what he stops doing once he carries it
                    if (o && pr > 0 && (!best || pr * (1 + run(p, as, o)) - give > best.v)) best = { id: p.id, p: pr, as, v: pr * (1 + run(p, as, o)) - give };
                }
            }
            if (best) this.note(`loose ball: best pick-up ${this.nm(best.id, s)} ${(best.p * 100).toFixed(0)}% (needs ${(this.st.pickupMin * 100).toFixed(0)}%)`);
            if (best && best.p >= this.st.pickupMin)
                return go(best.id, best.as, { kind: 'move', to: s.ball.at, why: best.as === 'secure' ? 'secure' : 'pickup' });
        }

        const feel = this.feels(s) && !Bot.off.has(myBall ? 'feelball' : 'feeldef');
        // 4. blitz: their carrier above all. With the ball, the ball goes first and the blitz after the cage is set — a
        //    blitzer who falls ends the turn, and the carrier would be left where he stood, uncaged — unless the blitz is
        //    what frees him (he's marked, or has nowhere safe to go and no other way to get the ball clear)
        const blitzBest = () => {
            if (s.used.blitz) return null;
            // a corner may step out to blitz when his corner is quiet or someone free can take it over (players rotate)
            const spare = standing.filter(q => q.id !== carrier?.id && !keep.has(q.id) && can(q.id, 'move') && markers(s, q.at!, other(me)).length === 0 && !(myBall && this.inCage(q, carrier)));
            const mayLeave = (p: Player) => !(myBall && this.inCage(p, carrier) && !lastTurn && !this.hitter(p) && !carrierMarked) || this.cornerCovered(s, p, spare);
            // (a man on the ground gets up to blitz as well: until 29 Dec he never did without the ball)
            const bl = this.blitzOptions(s, (Bot.off.has('getup') ? standing : ready).filter(p => p.id !== carrier?.id && can(p.id, 'blitz') && !keep.has(p.id) && mayLeave(p)), carrier);
            return bl && bl.score >= this.st.blitzMin ? bl : null;
        };
        // (measured apart: BB_OFF=hit)
        const weigh = this.feels(s) && !lastTurn && !Bot.off.has('hit') && (myBall || Bot.on.has('hitdef')) && !inAir;
        const hit = (): Action | null => {
            // what a failure throws away: the places the others would still have taken
            const spare = Bot.off.has('lost') ? [] : standing.filter(p => p.id !== carrier?.id && can(p.id, 'move'));
            const wanted = spare.length ? this.arrange(s, spare, false) : null;
            const h = this.bestHit(s, ready.filter(p => p.id !== carrier?.id || !myBall), can, wanted ? this.layout!.gain : 0);
            if (!h) return null;
            // a gamble worth less than the safe moves still to come: those first, he's still there to be hit after them
            // (user's game, 28 Dec: a block 33% to end the turn, for +0.01 TD, with five men still to take their places for +0.31)
            if (wanted && h.fall > 0.15 && h.gain < this.layout!.gain && !Bot.off.has('safefirst')) {
                this.note(`safe moves first (+${this.layout!.gain.toFixed(2)} TD), then the hit (+${h.gain.toFixed(2)}, ${(h.fall * 100).toFixed(0)}% to end the turn)`);
                return go(wanted.player, 'move', { kind: 'move', to: wanted.to, why: 'place' });
            }
            this.note(`best hit: +${h.gain.toFixed(2)} TD (${h.why})`);
            return go(h.att, h.as, h.as === 'block' ? { kind: 'block', target: h.def } : { kind: 'blitz', target: h.def, via: h.via });
        };
        const blitz = (): Action | null => {
            if (weigh) return hit();
            const bl = blitzBest();
            if (!bl) return null;
            // set it up first: a free team-mate walks in to give the hit an assist (the blitz is chosen again next decision,
            // with the assist counted)
            const helpers = standing.filter(q => q.id !== bl.att && q.id !== carrier?.id && !keep.has(q.id) && can(q.id, 'move')
                && markers(s, q.at!, other(me)).length === 0 && !(myBall && this.inCage(q, carrier)));
            const as = Bot.off.has('assist') ? null : this.blitzAssist(s, bl, helpers);
            this.note(`blitz: ${this.nm(bl.att, s)} on ${this.nm(bl.def, s)}, score ${bl.score.toFixed(2)} (needs ${this.st.blitzMin.toFixed(2)})${as ? `; an assist walks in first` : ''}`);
            if (as) return go(as.player, 'move', { kind: 'move', to: as.to, why: 'assist' });
            return go(bl.att, 'blitz', { kind: 'blitz', target: bl.def, via: bl.via });
        };
        const carrierToMove = myBall && !!carrier && ready.includes(carrier) && !stalling && can(carrier.id, 'move');
        // (without the ball: a blitz that may well end the turn waits until the others have taken their places)
        const chancy = () => {
            const b = blitzBest(); if (!b) return false;
            const a = s.players[b.att]!, d = s.players[b.def]!, moved = { ...s, players: { ...s.players, [a.id]: { ...a, at: b.via } } }, { n, chooser } = blockDice(moved, a.id, d.id);
            const o = sqEq(b.via, a.at) ? 1 : this.opts(s, a.id)[sqKey(b.via)]?.p ?? 1;
            return 1 - o * (1 - hitOdds(moved, moved.players[a.id]!, d, n, chooser, s.ball.carrier, true).pAttDown) > 0.15;
        };
        const deferBlitz = myBall ? !carrierMarked && !lastTurn && (!carrierToMove || !!plan || this.carrierAdvance(s, carrier!) !== null)
            : feel && !lastTurn && !!carrier && !Bot.off.has('late') && chancy();
        if (!myBall && feel && !lastTurn && carrier?.at && !s.used.blitz && !Bot.off.has('closein')) {
            const c = this.closeIn(s, carrier, standing.filter(p => can(p.id, 'move')));
            if (c) return go(c.player, 'move', { kind: 'move', to: c.to, why: 'close in' });
        }
        if (!deferBlitz) { const b = blitz(); if (b) return b; }
        // the man who'll blitz later is kept for it (not sent long, not used to fill a corner or to support)
        const blitzer = deferBlitz ? blitzBest()?.att ?? null : null;

        // 5. with the ball: a breakaway if they can't catch him; else receivers run into space first, then the carrier passes to one or walks it up
        if (myBall && carrier && ready.includes(carrier) && !stalling) {
            const r = this.ballPlan(s, carrier, standing.filter(p => can(p.id, 'move')), can);
            if (r) this.note(`get the ball clear this turn (${r.kind}): ${(r.p * 100).toFixed(0)}% it comes off and he walks in next turn`);
            if (r?.kind === 'run') {
                this.escort = r.escort ? { ...r.escort, turn: this.planTurn } : null;
                return go(carrier.id, 'move', { kind: 'move', to: r.to, why: 'run' });
            }
            // he takes it on from there (his own run, worked out again once he has it)
            if (r) this.takeOn = { id: r.to, turn: this.planTurn, min: this.runThreshold(Math.abs(carrier.at!.y - goalRow)) };
            if (r?.kind === 'handoff') return go(carrier.id, 'handoff', { kind: 'handoff', to: r.to, via: r.via });
            if (r?.kind === 'pass') Bot.onPass?.({ p: r.p, ev: 0, alt: 0, why: 'plan' });
            if (r?.kind === 'pass') return go(carrier.id, 'pass', { kind: 'pass', to: r.at });
        }
        if (myBall && carrier && !stalling && !feel) {
            for (const r of this.receivers(s, carrier)) {
                if (!ready.includes(r) || !can(r.id, 'move') || markers(s, r.at!, other(me)).length || r.id === blitzer) continue;
                const to = this.receiverSquare(s, r, carrier);
                if (to) return go(r.id, 'move', { kind: 'move', to, why: 'receiver' });
            }
        }
        if (myBall && carrier && ready.includes(carrier) && !stalling) {
            // walk it up when he can; the pass forward is for when he's boxed in (marked, or nowhere safe to go): a failed
            // throw hands them the ball, which a safe step never does
            const to = can(carrier.id, 'move') ? this.carrierAdvance(s, carrier) : null;
            // a pass up the pitch when it's worth more than walking on and caging: the chance it's caught times what
            // he does with it, against the turnover and the ball near them when it isn't (expected value)
            // a hand-off weighed alongside it: no throw to fail, nobody to intercept. A pass only goes beyond hand-off reach
            // (two squares or more) to someone at least two rows further on: never to the man beside him
            const rowsC = Math.abs(carrier.at!.y - goalRow);
            const fwd = Bot.off.has('forward') ? null : this.bestPass(s, carrier, acts, t => t.id !== blitzer && dist(t.at!, carrier.at!) >= 2 && rowsC - Math.abs(t.at!.y - goalRow) >= 2);
            const hof = Bot.off.has('forward') ? null : this.bestHandoff(s, carrier, acts, t => t.id !== blitzer && rowsC - Math.abs(t.at!.y - goalRow) >= 1);
            const hold = fwd || hof ? this.holdEV(s, carrier, to ?? carrier.at!) : 0;
            if (fwd || hof) this.note(`move the ball on? walk on and cage: ${hold.toFixed(2)} TD; hand-off forward: ${hof ? `${hof.ev.toFixed(2)} TD to ${this.nm(hof.to, s)}` : 'none'}; pass forward: ${fwd ? `${fwd.ev.toFixed(2)} TD, ${(fwd.p * 100).toFixed(0)}% caught` : 'none'} (needs +0.03 over walking on)`);
            if (hof && hof.ev > hold + (this.feels(s) && !Bot.off.has('clock') ? 0.01 : 0.03) && hof.ev >= (fwd?.ev ?? -Infinity)) return go(carrier.id, 'handoff', { kind: 'handoff', to: hof.to, via: hof.via });
            if (fwd && fwd.ev > hold + 0.03) Bot.onPass?.({ p: fwd.p, ev: fwd.ev, alt: hold, why: 'forward' });
            if (fwd && fwd.ev > hold + 0.03) return go(carrier.id, 'pass', { kind: 'pass', to: fwd.to });
            if (to) return go(carrier.id, 'move', { kind: 'move', to, why: 'advance' });
        }

        // 6. everyone who is free goes where he changes most what they can do next, and what we can after it
        if (feel && !inAir) {
            const boom = lastTurn && myBall ? null : this.bomb(s, standing.filter(p => p.id !== carrier?.id && can(p.id, 'bomb')));
            // a dirty team keeps a man back for whoever is lying about (unless our carrier needs him more)
            const boot = !s.used.foul && !(myBall && carrier?.at && ballExposure(s, carrier.id).p >= 0.25) && this.st.foulAppetite >= 0.35 && !Bot.off.has('dirty') ? this.foulOption(s, standing.filter(p => p.id !== carrier?.id && p.id !== blitzer && p.id !== boom?.by && can(p.id, 'foul') && !keep.has(p.id) && !(myBall && this.inCage(p, carrier)))) : null;
            const spare = standing.filter(p => p.id !== carrier?.id && p.id !== blitzer && p.id !== boom?.by && p.id !== boot?.att && can(p.id, 'move'));
            // safe moves first, then the blitz, then whoever has to roll to get where he's wanted
            const to = spare.length ? this.arrange(s, spare, false) : null;
            if (to) return go(to.player, 'move', { kind: 'move', to: to.to, why: 'place' });
            // the formula has no opinion on the rest (nobody can reach anybody, say): they still come along with the ball
            if (myBall && carrier?.at && !lastTurn && !Bot.off.has('along')) {
                const hitter = weigh ? this.bestHit(s, ready.filter(p => p.id !== carrier.id), can, 0)?.att : undefined;
                const al = this.comeAlong(s, spare.filter(p => p.id !== hitter && markers(s, p.at!, other(me)).length === 0), carrier);
                if (al) return go(al.player, 'move', { kind: 'move', to: al.to, why: 'along' });
            }
            if (boom) { this.note(`a bomb at (${boom.to.x},${boom.to.y}): +${boom.v.toFixed(2)} TD`); return go(boom.by, 'bomb', { kind: 'bomb', to: boom.to }); }
            const b = deferBlitz ? blitz() : null;
            if (b) return b;
            const off = spare.length ? this.arrange(s, spare, true) : null;
            if (off) return go(off.player, 'move', { kind: 'move', to: off.to, why: 'place' });
            if (weigh) { const h = hit(); if (h) return h; }
            return this.lastThings(s, acts, by, go, can, ready, blocks, carrier, myBall, carrierMarked);
        }

        // 6. support: cage the carrier, mark theirs, or swarm a loose ball (no dodging about)
        const runners = myBall && carrier && !stalling ? new Set(this.receivers(s, carrier).map(r => r.id)) : new Set<string>();
        if (myBall && carrier?.at) {
            const free = standing.filter(p => p.id !== carrier.id && !runners.has(p.id) && p.id !== blitzer && can(p.id, 'move') && markers(s, p.at!, other(me)).length === 0);
            const fill = this.cageFill(s, carrier, free);
            if (fill) return go(fill.player, 'move', { kind: 'move', to: fill.to, why: 'cage' });
            // the carrier has moved (or stays): whoever is free makes him safer if he can — a corner beside him, or a
            // square next to one of theirs so his assist doesn't count and he must dodge away (before any foul)
            if (!Bot.off.has('protect') && (!ready.includes(carrier) || stalling)) {
                const helpers = standing.filter(p => p.id !== carrier.id && p.id !== blitzer && can(p.id, 'move') && markers(s, p.at!, other(me)).length === 0);
                const pr = this.protectSquare(s, helpers, carrier);
                if (pr) return go(pr.player, 'move', { kind: 'move', to: pr.to, why: 'protect' });
            }
        }
        // 6a. the ball has moved and the cage is set: now the blitz
        if (deferBlitz && !(carrier && ready.includes(carrier) && can(carrier.id, 'move') && !stalling && (plan || this.carrierAdvance(s, carrier)))) {
            const b = blitz(); if (b) return b;
        }
        const supporters = this.supportOrder(s, standing, carrier)
            .filter(p => p.id !== carrier?.id && !runners.has(p.id) && can(p.id, 'move') && markers(s, p.at!, other(me)).length === 0);   // marked: he blocks or stays
        // (Sevens only: measured in Classic, where eleven of theirs swarm a lone defender in their path, it cost 9 games and
        // 28 more casualties in 64; in Sevens it won 11 more in 240 and conceded 33 fewer touchdowns)
        if (carrier?.at && !myBall && !Bot.off.has('defend') && (rulesOf(s).onPitch <= 7 || Bot.on.has('defend11'))) {
            // their carrier: cut what he can do next turn — base him, or stand across the paths he'd walk freely
            const d = this.defendSquare(s, supporters, carrier);
            if (d) return go(d.player, 'move', { kind: 'move', to: d.to, why: 'defend' });
            // (their carrier held: measured, a screen here instead of marking him cost 11 games in 128 — loose ball only)
            const sc = Bot.off.has('screen') || !Bot.on.has('screencarrier') ? null : this.screen(s, supporters, carrier, s);
            const mine = sc && supporters.find(p => sc.has(p.id) && !sqEq(p.at, sc.get(p.id)!));
            if (mine) return go(mine.id, 'move', { kind: 'move', to: sc.get(mine.id)!, why: 'screen' });
        }
        // a loose ball we couldn't get to (the pick-up step above found nobody): defend it as if the man of theirs likeliest
        // to pick it up already had it — base him and his takers, cut his paths and passing lanes — instead of everyone
        // running at a ball they can't reach (user's game, 13 Dec: seven players in a heap by a ball in their corner)
        if (!carrier && s.ball.at && !Bot.off.has('loose') && (rulesOf(s).onPitch <= 7 || Bot.on.has('defend11'))) {
            const picker = this.likelyPicker(s);
            if (picker) {
                const hypo: MatchState = { ...s, ball: { at: { ...s.ball.at }, carrier: picker.id }, players: { ...s.players, [picker.id]: { ...picker, at: { ...s.ball.at } } } };
                const d = this.defendSquare(hypo, supporters, hypo.players[picker.id]!, s);
                if (d) return go(d.player, 'move', { kind: 'move', to: d.to, why: 'defend' });
                const sc = Bot.off.has('screen') ? null : this.screen(hypo, supporters, hypo.players[picker.id]!, s);
                const mine = sc && supporters.find(p => sc.has(p.id) && !sqEq(p.at, sc.get(p.id)!));
                if (mine) return go(mine.id, 'move', { kind: 'move', to: sc.get(mine.id)!, why: 'screen' });
            }
        }
        if (carrier?.at && !myBall) {
            // their carrier: mark him first, then the rest
            for (const p of supporters) {
                const to = this.supportSquare(s, p, carrier);
                if (to && adjacent(to, carrier.at)) return go(p.id, 'move', { kind: 'move', to, why: 'support' });
            }
        }
        // 6b. a dirty team, or one with a Bribe in hand, puts the boot in before the rest of the support moves
        //     (otherwise everybody has moved by step 8): never with a player the cage needs
        if (!s.used.foul && (this.st.foulAppetite >= 0.35 || (s.bribes?.[me] ?? 0) > 0)) {
            const f = this.foulOption(s, ready.filter(p => p.id !== carrier?.id && p.state === 'standing' && can(p.id, 'foul') && !keep.has(p.id)
                && !(myBall && this.inCage(p, carrier))));
            if (f) return go(f.att, 'foul', { kind: 'foul', target: f.def, via: f.via });
        }
        // (with a screen set this turn and the ball loose or theirs, the rest hold their ground: no running at a ball
        // they can't reach)
        const screened = !myBall && !!this.screenFor && this.screenFor.turn === this.planTurn && this.screenFor.at.size > 0 && !Bot.off.has('screen');
        for (const p of screened ? [] : supporters) {
            const to = this.supportSquare(s, p, carrier);
            if (to) return go(p.id, 'move', { kind: 'move', to, why: 'support' });
        }

        return this.lastThings(s, acts, by, go, can, ready, blocks, carrier, myBall, carrierMarked);
    }

    /** The end of the turn: risky blocks, a foul, standing up. */
    private lastThings(s: MatchState, acts: Action[], by: <T extends Action['t']>(t: T) => Act<T>[], go: (id: string, as: Act<'activate'>['as'], goal: Goal) => Action,
        can: (id: string, as: Act<'activate'>['as']) => boolean, ready: Player[], blocks: ReturnType<Bot['blockOptions']>, carrier: Player | null, myBall: boolean, carrierMarked: boolean): Action {
        const lastTurn = this.sit.lastTurn;
        // 7. risky blocks, now that nothing else depends on this turn
        // (their carrier about to walk in: even an even-odds block on him is worth the turnover)
        const desperate = (b: { def: string; odds: { pDefDown: number } }) => s.ball.carrier === b.def && !Bot.off.has('defend') && !Bot.off.has('desperate') && b.odds.pDefDown >= 0.25 && this.threatNow(s, b.def).td >= 0.3;
        const risky = blocks.filter(b => (b.odds.pDefDown * b.rel[1] > b.odds.pAttDown * b.rel[0] + this.st.riskyMargin || desperate(b)) && b.score > 0
            && !(myBall && !lastTurn && this.inCage(s.players[b.att]!, carrier) && !(carrierMarked && b.freesCarrier))).sort((a, b) => b.score - a.score)[0];
        if (risky && !(this.feels(s) && !lastTurn && !Bot.off.has('hit') && (myBall || Bot.on.has('hitdef')))) { this.note(`risky block now that nothing else depends on the turn: defender down ${(risky.odds.pDefDown * 100).toFixed(0)}%, attacker down ${(risky.odds.pAttDown * 100).toFixed(0)}%${desperate(risky) ? ' (their carrier about to walk in)' : ''}`); return go(risky.att, 'block', { kind: 'block', target: risky.def }); }

        // 8. a foul, if it's worth the risk of the referee seeing it
        if (!s.used.foul) {
            const f = this.foulOption(s, ready.filter(p => p.id !== carrier?.id && p.state === 'standing' && can(p.id, 'foul')));
            if (f) return go(f.att, 'foul', { kind: 'foul', target: f.def, via: f.via });
        }

        // 9. stand up whoever is lying down
        const prone = ready.find(p => p.state === 'prone' && can(p.id, 'move'));
        if (prone) return go(prone.id, 'move', { kind: 'stand' });

        this.note('nothing left worth doing: end the turn');
        return by('endTurn')[0] ?? this.fallback(acts, by);
    }

    /** Set up in the kernel's default formation (the same Kicking / Receiving formation a coach gets from the button), then done. */
    private setup(s: MatchState, f: Extract<MatchState['stack'][number], { kind: 'setup' }>, acts: Action[], by: <T extends Action['t']>(t: T) => Act<T>[]): Action {
        const done = by('setupDone')[0];
        if (f.mode !== 'setup') return done ?? acts[0]!;            // Solid / Alert Defence, Quick Snap: stand pat
        if (!this.formed) { this.formed = true; this.spots = null; return by('setupAuto')[0] ?? done ?? acts[0]!; }
        // from the default set-up to the team's own shape, man by man
        const shape = this.feels(s) && !Bot.off.has('shape') ? this.character(s).shape : undefined;
        if (shape && f.coach === this.me) {
            const line = losRow(s, this.me), at = ([x, d]: readonly [number, number]): Sq => ({ x, y: this.me === 'home' ? line + d : line - d });
            this.spots ??= new Map((s.kicker === this.me ? shape.kick : shape.receive).flatMap(([from, to]) => { const p = playerAt(s, at(from)); return p ? [[p.id, at(to)] as const] : []; }));
            for (const [id, to] of this.spots) {
                if (sqEq(s.players[id]!.at, to) || playerAt(s, to)) continue;
                const a = by('setupMove').find(m => m.player === id && m.to && sqEq(m.to, to));
                this.spots.delete(id);
                if (a) return a;
            }
            if (!done) { this.spots = new Map(); this.formed = false; return by('setupAuto')[0] ?? acts[0]!; }     // not allowed after all
        }
        this.formed = false;
        return done ?? by('setupAuto')[0] ?? acts[0]!;
    }

    /**
     * A foul on a man on the ground, if the odds of hurting him beat the odds of being sent off. The referee costs less
     * with a Bribe in hand (it keeps the fouler and the turn on a 2+), with Sneaky Git (armour doubles that don't break
     * are ignored) and when arguing the call can work; Lone Fouler re-rolls a failed armour roll on an unassisted foul.
     */
    private foulOption(s: MatchState, foulers: Player[]) {
        if (this.st.foulAppetite <= 0) return null;
        let best: { att: string; def: string; via: Sq; ev: number } | null = null;
        const ko = 15 / 36;                                          // broken armour takes him off (KO or worse) about 42% of the time
        const A = rulesOf(s).argue;
        const corrupt = hasRule(s, this.me, 'Bribery and Corruption') && !s.corruptionUsed?.[this.me];
        const pArgue = A ? ((7 - A.from) / 6) * (corrupt ? 7 / 6 : 1) : 0;
        const pBribe = (s.bribes?.[this.me] ?? 0) > 0 ? 5 / 6 : 0;
        // caught: a won argument keeps him but ends the turn; else a Bribe saves both; else he and the turn are gone
        // (the turn costs the same whoever fouled; losing him costs what he's worth)
        const caughtCost = (ra: number) => pArgue * 0.3 + (1 - pArgue) * (1 - pBribe) * (0.3 + 0.6 * ra);
        for (const a of foulers) {
            const key = !this.worthInBlocks(s) ? a.st >= 5 || has(a, 'Catch') || has(a, 'Sure Hands') || a.ma >= 8 : this.worth(s, a).rel > 1.1;
            const free = this.sit.lastTurn && this.sit.half >= 2;      // a sending-off on the game's last turn costs nothing
            if (key && !has(a, 'Dirty Player') && !free) continue;   // don't risk the stars
            const here: MoveOption = { to: a.at!, path: [], rolls: [], p: 1, pReroll: 1, rush: false, marked: false };
            for (const d of this.theirs(s)) {
                if (d.state !== 'prone' && d.state !== 'stunned') continue;
                for (const o of [here, ...Object.values(this.opts(s, a.id))]) {
                    if (!adjacent(o.to, d.at!) || o.p < this.st.supportSafe) continue;
                    const helpers = this.mine(s).filter(m => m.id !== a.id && m.state === 'standing' && adjacent(m.at!, d.at!) && markers(s, m.at!, other(this.me)).length === 0).length;
                    const foes = this.theirs(s).filter(e => e.id !== d.id && e.state === 'standing' && adjacent(e.at!, o.to)).length;
                    const mod = helpers - foes + (has(a, 'Dirty Player') ? 1 : 0);
                    const p1 = twoD6AtLeast(d.av - mod);
                    const pBreak = has(a, 'Lone Fouler') && helpers === 0 && foes === 0 ? 1 - (1 - p1) ** 2 : p1;
                    // doubles that count: on armour (Sneaky Git: only those that break it), or on injury
                    const armourDoubles = has(a, 'Sneaky Git') ? [1, 2, 3, 4, 5, 6].filter(k => 2 * k >= d.av - mod).length / 36 : 1 / 6;
                    const pCaught = armourDoubles + pBreak / 6;
                    const rd = this.targetRel(s, d), ra = this.riskRel(s, a);
                    const ev = pBreak * ko * 1.5 * rd - pCaught * caughtCost(ra);
                    if (!best || ev > best.ev) best = { att: a.id, def: d.id, via: o.to, ev };
                }
            }
        }
        // a dirty team fouls on even odds; a clean one wants an assist or two first
        return best && best.ev > 0.12 - 0.15 * this.st.foulAppetite ? best : null;
    }

    private blockOptions(s: MatchState, attackers: Player[]) {
        const out: { att: string; def: string; odds: ReturnType<typeof blockOdds>; score: number; freesCarrier: boolean; rel: [number, number] }[] = [];
        for (const a of attackers) {
            for (const d of this.theirs(s)) {
                if (d.state !== 'standing' || !adjacent(a.at!, d.at!)) continue;
                const { n, chooser } = blockDice(s, a.id, d.id);
                const odds = hitOdds(s, a, d, n, chooser, s.ball.carrier);
                // one of theirs marking our carrier: knock him down or push him off and the carrier can move on
                const c = s.ball.carrier ? s.players[s.ball.carrier] : null;
                const freesCarrier = !!c?.at && c.team === this.me && !c.acted && adjacent(c.at, d.at!);
                const onCage = !!c?.at && c.team === this.me && this.mine(s).some(m => this.inCage(m, c) && adjacent(m.at!, d.at!));
                // worth: knocking down a valuable man counts for more, risking a cheap one of ours for less (linemen block freely)
                const tilt = odds.pDefDown * (this.targetRel(s, d) - 1) - odds.pAttDown * (this.riskRel(s, a) - 1);
                const urgency = s.ball.carrier === d.id && !Bot.off.has('defend') && !Bot.off.has('urgency') ? 4 * odds.pDefDown * this.threatNow(s, d.id).td : 0;
                out.push({ att: a.id, def: d.id, odds, score: odds.ev + tilt + urgency + (s.ball.carrier === d.id ? 1 : 0) + (freesCarrier ? 0.8 : 0) + (onCage ? 0.4 : 0), freesCarrier, rel: [this.riskRel(s, a), this.targetRel(s, d)] as [number, number] });
            }
        }
        return out;
    }

    /** The best chance we have on this board of putting their carrier down with one hit, by someone who has yet to act. */
    private shot(s: MatchState, d: Player): number {
        const z = zonesFor(s, this.me);
        let best = 0;
        for (const a of this.mine(s)) {
            if (a.acted || (a.state !== 'standing' && a.state !== 'prone')) continue;
            const from: { q: Sq; p: number }[] = a.state === 'standing' && adjacent(a.at!, d.at!) ? [{ q: a.at!, p: 1 }] : [];
            const lies = a.state === 'prone' && adjacent(a.at!, d.at!) && !Bot.off.has('getup');
            if (!s.used.blitz) {
                if (lies) from.push({ q: a.at!, p: standCost(a) + 1 > a.ma ? 5 / 6 : 1 });
                const o = reachOf(s, a.id, z);
                for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
                    const q = { x: d.at!.x + dx, y: d.at!.y + dy }, c = q.y * z.W + q.x;
                    if (!onPitch(s, q) || !o.pReroll[c]) continue;
                    const steps = o.len[c]! + (a.state === 'prone' ? 3 : 0) + 1;
                    if (steps <= a.ma + 2) from.push({ q, p: o.pReroll[c]! * (steps > a.ma ? 5 / 6 : 1) });
                }
            }
            for (const { q, p } of from) {
                if (p <= best) continue;
                const b: MatchState = { ...s, players: { ...s.players, [a.id]: { ...a, at: q, state: 'standing' } } }, { n, chooser } = blockDice(b, a.id, d.id);
                best = Math.max(best, p * hitOdds(b, b.players[a.id]!, d, n, chooser, d.id, lies || !sqEq(q, a.at)).pDefDown);
            }
        }
        return best;
    }

    /**
     * Closing in on their carrier before he is hit: the safe move by a free man that adds most to our best shot at him (an
     * assist, a square of theirs taken up so a guard no longer counts), worth more than what it costs the position. One man
     * at a time, until none adds enough. (28 Dec: on 40% of the turns they had the ball the best shot was under 20%; one or
     * two helpers first take it from 29% to 36% on average, 1,051 turns.)
     */
    private closeIn(s: MatchState, d: Player, players: Player[]): { player: string; to: Sq } | null {
        const now = this.shot(s, d), WORTH = Bot.knob('shot', 0.5);
        const found: { player: string; to: Sq; gain: number; board: MatchState }[] = [];
        for (const p of players) for (const o of Object.values(this.opts(s, p.id))) {
            if (o.p < this.st.supportSafe || dist(o.to, d.at!) > 3 || playerAt(s, o.to)) continue;
            const board: MatchState = { ...s, players: { ...s.players, [p.id]: { ...p, at: o.to, acted: true } } }, v = this.shot(board, d);
            if (v > now + 0.04 && v >= 0.2) found.push({ player: p.id, to: o.to, gain: v - now, board });
        }
        if (!found.length) return null;
        const st = this.stakes(s), here = positionValue(s, st).v;
        let best: { player: string; to: Sq; v: number; gain: number } | null = null;
        for (const f of found.sort((a, b) => b.gain - a.gain).slice(0, 12)) {
            const v = WORTH * f.gain + positionValue(f.board, st).v - here;
            if (v > 0.02 && (!best || v > best.v)) best = { ...f, v };
        }
        if (best) this.note(`closing in on ${this.nm(d.id, s)}: our best shot at him ${(now * 100).toFixed(0)}% → ${((now + best.gain) * 100).toFixed(0)}%`);
        return best;
    }

    /** The bomb worth throwing now, if any: by what the position gains from each man it may knock down, theirs and ours. */
    private bomb(s: MatchState, bombers: Player[]): { by: string; to: Sq; v: number } | null {
        if (!bombers.length || s.used.bomb || !this.feels(s) || Bot.off.has('bomb')) return null;
        const st = this.stakes(s), now = positionValue(s, st).v, share = this.gameShare(s), known = new Map<string, number>();
        const worth = (p: Player) => {
            let v = known.get(p.id);
            if (v === undefined) {
                const had = s.ball.carrier === p.id;
                const down: MatchState = { ...s, players: { ...s.players, [p.id]: { ...p, state: 'prone' } }, ball: had ? { ...s.ball, carrier: null, at: { ...p.at! } } : s.ball };
                const cost = downCost(p, this.worth(s, p), share);
                // one of ours on the ground ends the turn as well
                const gain = positionValue(down, st).v - now;
                known.set(p.id, v = p.team === this.me ? Math.min(gain - cost - 0.15, -0.3) : gain + cost);
            }
            return v;
        };
        let best: { by: string; to: Sq; v: number } | null = null;
        for (const b of bombers) { const w = bestBomb(s, b, worth, 0.3); if (w && (!best || w.v > best.v)) best = { by: b.id, to: w.to, v: w.v }; }
        return best && best.v > 0 ? best : null;
    }

    /**
     * Throw Team-mate for a touchdown this turn: our ball in the hands of someone who can be thrown, by a thrower who is
     * beside him or can walk there; or handed to such a man first. A man who has yet to act runs on after he lands. By
     * expected value: it comes off and we score; he comes down with the ball further up; or the ball is loose up there.
     * Measured with the nine teams that have both men (28 Dec): +0.036 wins less losses a game (standard error 0.016), 1,134
     * pairs; 25% expected to score, 24% did. A throw next turn counts in what a position is worth as well (position.ts,
     * thrown), so he sets it up: 30% more touchdowns that way for level results, kept because it is how these teams play.
     */
    private throwToScore(s: MatchState, c: Player, can: (id: string, as: Act<'activate'>['as']) => boolean): { p: number; ev: number; by: string; missile: string; to: Sq; via: Sq; hand: Sq | null } | null {
        if (!c.at || Bot.off.has('ttm') || !this.feels(s)) return null;
        const boots = (t: Player) => !Bot.off.has('special') && !s.used.ktm && has(t, 'Kick Team-Mate') && can(t.id, 'ktm');
        const throwers = this.mine(s).filter(t => t.id !== c.id && t.state === 'standing' && ((!s.used.ttm && has(t, 'Throw Team-Mate') && can(t.id, 'ttm')) || boots(t)));
        if (!throwers.length) return null;
        const men: { m: Player; p: number; hand: Sq | null }[] = [];
        if (has(c, 'Right Stuff') && c.state === 'standing') men.push({ m: c, p: 1, hand: null });
        if (!s.used.handoff && !c.acted && can(c.id, 'handoff')) for (const m of this.mine(s)) {
            if (m.id === c.id || m.acted || m.state !== 'standing' || !has(m, 'Right Stuff') || has(m, 'No Ball') || !throwers.some(t => dist(t.at!, m.at!) <= t.ma + 1)) continue;
            const via = adjacent(c.at, m.at!) ? { to: c.at, pReroll: 1 } : Object.values(this.opts(s, c.id)).filter(o => adjacent(o.to, m.at!)).sort((a, b) => b.pReroll - a.pReroll)[0];
            if (!via) continue;
            const take = rollChance(m.ag, -markers(s, m.at!, other(this.me)).length);
            men.push({ m, p: via.pReroll * (has(m, 'Catch') || s.rerolls[this.me] > 0 ? take + (1 - take) * take : take), hand: via.to });
        }
        const win = this.tdValue(s), st = this.stakes(s);
        let best: ReturnType<Bot['throwToScore']> = null;
        for (const { m, p: got, hand } of men) {
            if (got < 0.4) continue;
            const base: MatchState = { ...s, ball: { ...s.ball, at: { ...m.at! }, carrier: m.id }, players: hand ? { ...s.players, [c.id]: { ...c, at: hand, acted: true } } : s.players };
            const run = runsIn(base, m, !m.acted);
            for (const t of throwers) {
                const o = this.opts(s, t.id);
                const spots = [{ q: t.at!, p: 1 }, ...Object.values(o).filter(x => x.p >= this.st.supportSafe).map(x => ({ q: x.to, p: x.p }))]
                    .filter(x => adjacent(x.q, m.at!) && !(hand && sqEq(x.q, hand))).sort((a, b) => Math.abs(a.q.y - endZoneRow(s, this.me)) - Math.abs(b.q.y - endZoneRow(s, this.me))).slice(0, 2);
                for (const { q, p: walk } of spots) {
                    const b: MatchState = { ...base, players: { ...base.players, [t.id]: { ...t, at: q } } }, does = obeys(b, t, q);
                    for (const w of bestThrow(b, b.players[t.id]!, m, run).slice(0, 3)) {
                        // he lands and can't get in: he still has it, up there; he falls, or worse: it is loose where he came down
                        let ev = w.f.gone * this.lossAt(s, w.to), hold: number | null = null;
                        for (const l of w.f.lands) {
                            const r = run(l.at);
                            if (l.up * (1 - r) > 0.001) hold ??= positionValue({ ...b, players: { ...b.players, [m.id]: { ...m, at: w.to } } }, st).v;
                            ev += l.up * (r * win + (1 - r) * (r > 0 ? this.lossAt(s, l.at) : hold ?? 0)) + l.down * this.lossAt(s, l.at);
                        }
                        // he may forget what he was doing (Bone Head, Really Stupid): then we play on as usual
                        const all = got * walk * (does * ev + (1 - does) * this.standing(s, c, c.at).v) + (1 - got * walk) * this.lossAt(s, c.at);
                        if (!best || all > best.ev) best = { p: got * walk * does * w.p, ev: all, by: t.id, missile: m.id, to: w.to, via: q, hand };
                    }
                }
            }
        }
        return best;
    }

    private blitzOptions(s: MatchState, attackers: Player[], carrier: Player | null) {
        let best: { att: string; def: string; via: Sq; score: number } | null = null;
        for (const a of attackers) {
            const opts = this.opts(s, a.id);
            const here: MoveOption = { to: a.at!, path: [], rolls: [], p: 1, pReroll: 1, rush: false, marked: false };
            for (const d of this.theirs(s)) {
                if (d.state !== 'standing') continue;
                for (const o of [here, ...Object.values(opts)]) {
                    if (!adjacent(o.to, d.at!)) continue;
                    // the block costs a square of movement on a blitz
                    const left = a.ma + 2 - o.path.length - (a.state === 'prone' ? 3 : 0);
                    if (left < 1) continue;
                    const pRush = o.path.length + (Bot.off.has('getup') ? 0 : standCost(a)) + 1 > a.ma ? 5 / 6 : 1;
                    const moved: MatchState = { ...s, players: { ...s.players, [a.id]: { ...a, at: o.to } } };
                    const { n, chooser } = blockDice(moved, a.id, d.id);
                    const odds = hitOdds(moved, moved.players[a.id]!, d, n, chooser, s.ball.carrier, true);
                    const pGet = o.pReroll * pRush;
                    const isCarrier = carrier?.id === d.id;
                    const ours = s.ball.carrier ? s.players[s.ball.carrier] : null;
                    const freesCarrier = !!ours?.at && ours.team === this.me && !ours.acted && adjacent(ours.at, d.at!);
                    const ra = this.riskRel(s, a), rd = this.targetRel(s, d);
                    // their carrier: knocking him down is worth more the likelier he is to walk in next turn
                    const urgency = isCarrier && !Bot.off.has('defend') && !Bot.off.has('urgency') ? 4 * this.threatNow(s, d.id).td : 0;
                    const score = pGet * ((1 - odds.pAttDown * ra) + odds.pDefDown * rd + (isCarrier ? odds.pDefDown * (1.5 + urgency) : 0) + (freesCarrier ? odds.pDefDown * 0.6 : 0)) - (1 - pGet) * 0.5 * ra;
                    if (!best || score > best.score) best = { att: a.id, def: d.id, via: o.to, score };
                }
            }
        }
        return best;
    }

    /** Chance that a teammate who hasn't acted can score after a hand-off, carrier moving next to him first. */
    private handoffToScore(s: MatchState, carrier: Player, opts: Record<string, MoveOption>, acts: Action[]) {
        if (s.used.handoff || !this.canActivate(acts, carrier.id, 'handoff')) return null;
        const goalRow = endZoneRow(s, this.me);
        let best: { to: string; via: Sq; p: number } | null = null;
        for (const t of this.mine(s)) {
            if (t.id === carrier.id || t.state !== 'standing' || t.acted) continue;
            const tOpts = this.opts(s, t.id);
            const pScore = Math.max(0, ...Object.values(tOpts).filter(o => o.to.y === goalRow).map(o => o.p));
            if (pScore === 0) continue;
            const c = rollChance(t.ag, 0 - markers(s, t.at!, other(this.me)).length);
            const pCatch = has(t, 'Catch') ? c + (1 - c) * c : c;
            const here: MoveOption = { to: carrier.at!, path: [], rolls: [], p: 1, pReroll: 1, rush: false, marked: false };
            for (const o of [here, ...Object.values(opts)]) {
                if (!adjacent(o.to, t.at!)) continue;
                const p = o.pReroll * pCatch * pScore;
                if (!best || p > best.p) best = { to: t.id, via: o.to, p };
            }
        }
        return best;
    }

    /** A safe square further up the pitch, better still next to teammates and away from tackle zones. */
    /**
     * Where the carrier walks to this turn. Each candidate square is judged with the cage as it would form round him
     * there (the free team-mates on the corners they'd take), by what they could then do to him on their turn
     * (ballExposure: their blocks, their best blitz with assists, on their real routes) against the ground he gains.
     * A lost ball is worth `ballRisk` rows; the clock makes ground worth more when the cage can't get there in time.
     */
    private carrierAdvance(s: MatchState, c: Player): Sq | null {
        if (this.advFor !== s) { this.advFor = s; this.advMemo.clear(); }
        if (!this.advMemo.has(c.id)) this.advMemo.set(c.id, this.carrierAdvanceCalc(s, c));
        return this.advMemo.get(c.id)!;
    }

    private carrierAdvanceCalc(s: MatchState, c: Player): Sq | null {
        const goalRow = endZoneRow(s, this.me);
        const here = c.at!;
        const rowsNow = Math.abs(here.y - goalRow);
        // the small things, in rows of ground (a row is worth about 0.12 of a touchdown): early in the half the cage
        // keeps to the middle, so they must guard both flanks; away from the sideline, where a push puts him in the crowd
        const ROW = 0.12;
        const minor = (q: Sq) => {
            const centre = s.turn[this.me] <= rulesOf(s).turnsPerHalf / 2 ? Math.abs(q.x - (rulesOf(s).cols - 1) / 2) * 0.15 : 0;
            return -(centre + this.crowdRisk(s, q) * 2);
        };
        const stall = this.shouldStall(s, c);
        // marked, he isn't safe where he stands either: a likely dodge out (with the re-roll) beats waiting to be hit
        const marked = markers(s, here, other(this.me)).length > 0;
        const cands = Object.values(this.opts(s, c.id))
            .filter(o => !((marked ? o.pReroll < this.st.carrierSafe - 0.1 : o.p < this.st.carrierSafe) || (stall && o.to.y === goalRow)))
            .map(o => ({ q: o.to, v: rowsNow - Math.abs(o.to.y - goalRow) + minor(o.to) - markers(s, o.to, other(this.me), c.id).length * 2 }))
            .sort((a, b) => b.v - a.v).slice(0, 8);
        if (!cands.length) return null;
        // judge each by the chance of scoring before the half ends from there, on this score and clock, against what
        // they could do to him with the cage formed round him there (holdEV)
        // plus a little for the ground itself: it buys options the drive model doesn't see (room for a pass or a
        // breakaway, tempo before their defence sets up), so it still counts early in a half with time to spare
        // (0.15 a row, measured: with none the coach sat deep and lost 18 more games in 160; 0.06 and 0.15 both level)
        const option = 0.15;
        // the ground's options are only worth having if he still has the ball after their turn: scaled by 1 − exposure
        // (user's game, 13 Dec: three rows at a flat 0.15 outweighed a jump from 26% to 75% exposure)
        const st = this.stakes(s), feel = this.feels(s) && !Bot.off.has('feelcarrier');
        const judged = (q: Sq) => {
            if (feel) {
                const eager = this.character(s).hurry * (rowsNow - Math.abs(q.y - goalRow));
                // the position with him there, bare and with the cage the free players could make: whichever leaves us better off
                const there = this.placed(s, [{ player: c.id, to: q }]);
                const cage = this.placed(there, this.cageAssign(s, c, this.cageCandidates(s, c), q));
                return Math.max(positionValue(there, st).v, cage === there ? -Infinity : positionValue(cage, st).v) - this.crowdRisk(s, q) * 0.1 + eager;
            }
            const h = this.hold(s, c, q);
            const g = rowsNow - Math.abs(q.y - goalRow);
            return h.v + minor(q) * ROW + g * option * (Bot.off.has('honestcage') ? 1 : g > 0 ? 1 - h.x : 1);
        };
        const now = judged(here);
        let best: { to: Sq; v: number } | null = null;
        for (const k of cands) {
            const v = judged(k.q);
            if (!best || v > best.v) best = { to: k.q, v };
        }
        this.note(`carrier's square: staying is worth ${now.toFixed(2)} TD; best of ${cands.length} squares ${best ? `(${best.to.x},${best.to.y}) ${best.v.toFixed(2)} TD` : 'none'} (scoring chance before half-time on this score, their chance to hit him with the cage formed there, ground)`);
        return best && best.v > now + 0.3 * ROW ? best.to : null;
    }

    /** Their players' routes as they'd start their turn on this board (worked out once per board). */
    private theirRoutesFor(s: MatchState): Routes {
        if (this.routesBoard !== s) { this.routesBoard = s; this.routesCache = theirRoutes(s, other(this.me)); }
        return this.routesCache!;
    }

    /**
     * How dangerous a square is for being pushed into the crowd: on the sideline (or one in from it) with
     * opponents who could get at him next turn. 0 well inside the pitch or when nobody can reach him.
     */
    private crowdRisk(s: MatchState, q: Sq): number {
        const R = rulesOf(s);
        const edge = Math.min(q.x, R.cols - 1 - q.x);              // the sidelines (the end zones are where we want to be)
        if (edge >= 2) return 0;
        const threats = this.theirs(s).filter(e => e.state === 'standing' && e.at && dist(e.at, q) <= e.ma + 2).length;
        if (!threats) return 0;
        const near = this.theirs(s).some(e => e.state === 'standing' && e.at && dist(e.at, q) <= 2);
        return (edge === 0 ? 2.5 : 0.8) * (near ? 1.5 : 1) * Math.min(threats, 3) / 2;
    }

    /** Up to two players who go long when we have the ball: catchers first, then the quickest. */
    private receivers(s: MatchState, carrier: Player): Player[] {
        return this.mine(s)
            .filter(p => p.id !== carrier.id && p.state === 'standing' && (has(p, 'Catch') || p.ma >= 6))
            .sort((a, b) => (has(b, 'Catch') ? 10 : 0) + b.ma - b.ag - ((has(a, 'Catch') ? 10 : 0) + a.ma - a.ag))
            .slice(0, this.st.receivers);
    }

    /** Open space up the pitch, within a short pass of the carrier, away from their players. Safe routes only. */
    private receiverSquare(s: MatchState, p: Player, carrier: Player): Sq | null {
        const me = this.me, goalRow = endZoneRow(s, me), c = carrier.at!;
        const value = (q: Sq) => {
            const gained = Math.abs(c.y - goalRow) - Math.abs(q.y - goalRow);
            const open = this.theirs(s).filter(e => e.state === 'standing' && dist(e.at!, q) <= 2).length;
            return Math.min(gained, 6) - open * 1.5 - markers(s, q, other(me)).length * 4 - (dist(q, c) > 6 ? 5 : 0) - this.crowdRisk(s, q);
        };
        const now = value(p.at!);
        let best: { to: Sq; v: number } | null = null;
        for (const o of Object.values(this.opts(s, p.id))) {
            if (o.p < this.st.supportSafe || playerAt(s, o.to)) continue;
            const v = value(o.to) - o.path.length * 0.05;
            if (!best || v > best.v) best = { to: o.to, v };
        }
        return best && best.v > now + 0.5 ? best.to : null;
    }

    private supportOrder(s: MatchState, players: Player[], carrier: Player | null) {
        const focus = carrier?.at ?? s.ball.at;
        if (!focus) return players;
        // the cheap men go first, as linemen are used to tie people up. Sevens only: measured in Classic, where eleven of
        // theirs are about to punish a man left in contact, it only got them hurt (69 casualties taken against 43 over 32
        // games, for no better results); in Sevens it helped (+10 wins, +21 touchdowns over 240 games)
        const w = (p: Player) => (this.linemenInContact(s) ? (this.worth(s, p).rel - 1) * 1.5 : 0);
        return [...players].sort((a, b) => dist(a.at!, focus) + w(a) - dist(b.at!, focus) - w(b));
    }

    /** Where a free player is most useful: by our carrier, on theirs, or by a loose ball. Safe routes only. */
    private supportSquare(s: MatchState, p: Player, carrier: Player | null): Sq | null {
        const me = this.me, goalRow = endZoneRow(s, me), ourRow = endZoneRow(s, other(me));
        const opts = Object.values(this.opts(s, p.id)).filter(o => o.p >= this.st.supportSafe && !playerAt(s, o.to));
        if (!opts.length) return null;
        let value: (q: Sq) => number;
        // (measured: letting cheap players end next to theirs more freely only handed them free blocks, in Classic above all;
        // the role shows instead in who goes to mark their carrier first, see supportOrder)
        const contact = this.linemenInContact(s) ? Math.min(1.4, Math.max(0.6, this.worth(s, p).rel)) : 1;
        if (carrier && carrier.team === me && carrier.at) {
            // cage: the four corners round the carrier, then a screen ahead of him. The squares straight beside him add
            // nothing a corner doesn't, and once six are round him (corners + screen) the rest stop crowding in.
            const c = carrier.at;
            const round = this.mine(s).filter(m => m.id !== p.id && m.id !== carrier.id && m.state === 'standing' && m.at && dist(m.at, c) <= 2).length;
            const want = round >= 6 ? 0.25 : 1;
            value = q => {
                const d = dist(q, c);
                const corner = d === 1 && q.x !== c.x && q.y !== c.y;
                const ahead = Math.abs(q.y - goalRow) < Math.abs(c.y - goalRow);
                const cage = corner ? Math.max(0, 4.5 + 1.5 * Math.min(this.threat(s, q), 3) - this.cageCost(p) * 2) : d === 1 ? 0.5 : 0;
                return want * (cage * this.st.cageWeight + (d === 2 && ahead ? 2 : 0)) - (d >= 2 ? d - (d === 2 && ahead ? 2 : 0) : 0)
                    - markers(s, q, other(me)).length * (0.8 + this.st.contactAvoid) * contact - this.crowdRisk(s, q);
            };
        } else if (carrier && carrier.at) {
            // their carrier: get next to him, or between him and our end zone
            const c = carrier.at;
            value = q => {
                const between = Math.abs(q.y - ourRow) < Math.abs(c.y - ourRow);
                return -dist(q, c) * 1.5 + (dist(q, c) === 1 ? 3 : 0) + (between ? 1 : 0) - this.crowdRisk(s, q) * 0.5;
            };
        } else if (s.ball.at) {
            const b = s.ball.at;
            value = q => -dist(q, b) * 1.2 - markers(s, q, other(me)).length * (0.5 + this.st.contactAvoid * 0.5) * contact - this.crowdRisk(s, q) * 0.5;
        } else return null;
        const now = value(p.at!);
        let best: { to: Sq; v: number } | null = null;
        for (const o of opts) {
            const v = value(o.to) - o.path.length * 0.05;
            if (!best || v > best.v) best = { to: o.to, v };
        }
        return best && best.v > now + 0.5 ? best.to : null;
    }

    // ── the cage, and holding the ball ───────────────────────────────────

    /**
     * A free assist for a blitz: a team-mate who can walk (no dodge, no rush) to a square next to the target, from which
     * his assist counts (no other of theirs marks him there, or he has Guard), and which isn't the blitzer's own square.
     * Worth it when the defender's chance of going down rises clearly (more on their carrier), against the free block
     * the assister may take standing there (less for a lineman).
     */
    private blitzAssist(s: MatchState, bl: { att: string; def: string; via: Sq }, helpers: Player[]): { player: string; to: Sq } | null {
        const a = s.players[bl.att], d = s.players[bl.def];
        if (!a || !d?.at) return null;
        const odds = (b: MatchState) => {
            const moved: MatchState = { ...b, players: { ...b.players, [a.id]: { ...b.players[a.id]!, at: bl.via } } };
            const { n, chooser } = blockDice(moved, a.id, d.id);
            return hitOdds(moved, moved.players[a.id]!, d, n, chooser, s.ball.carrier, true).pDefDown;
        };
        const base = odds(s);
        const isCarrier = s.ball.carrier === d.id;
        let best: { player: string; to: Sq; v: number } | null = null;
        for (const h of helpers) {
            for (const o of Object.values(this.opts(s, h.id))) {
                if (o.rolls.length || o.rush || !adjacent(o.to, d.at) || sqEq(o.to, bl.via) || playerAt(s, o.to)) continue;
                const others = markers(s, o.to, other(this.me)).filter(e => e.id !== d.id).length;
                if (others && !has(h, 'Guard')) continue;
                const board: MatchState = { ...s, players: { ...s.players, [h.id]: { ...h, at: o.to } } };
                const gain = odds(board) - base;
                const foes = this.theirs(s).filter(e => e.state === 'standing' && adjacent(e.at!, o.to)).length;
                const v = gain * (isCarrier ? 2 : 1) - foes * 0.03 * this.riskRel(s, h) - o.path.length * 0.002;
                if (gain >= 0.08 && v > 0.05 && (!best || v > best.v)) best = { player: h.id, to: o.to, v };
            }
        }
        return best;
    }

    /**
     * A blitzer with movement left after his block: pick up a loose ball if he's likely to (the blitz may have just
     * knocked it loose), else cut their carrier's threat (defendSquare), else fill a corner of our cage, else the
     * square a free player would take (supportSquare). Only safe routes: no dodging away from the man he just hit.
     */
    private afterBlitz(s: MatchState, p: Player): { kind: 'move'; to: Sq; why: string } | null {
        if (Bot.off.has('afterblitz')) {
            const to = this.cageAfterBlitz(s, p);
            return to ? { kind: 'move', to, why: 'cage' } : null;
        }
        const c = s.ball.carrier ? s.players[s.ball.carrier] : null;
        if (!c && s.ball.at && !has(p, 'No Ball') && !has(p, 'No Hands')) {
            const o = this.opts(s, p.id)[sqKey(s.ball.at)];
            if (o && o.pReroll >= this.st.pickupMin) return { kind: 'move', to: s.ball.at, why: 'pickup' };
        }
        if (c?.at && c.team !== this.me && (rulesOf(s).onPitch <= 7 || Bot.on.has('defend11'))) {
            const d = this.defendSquare(s, [p], c);
            if (d) return { kind: 'move', to: d.to, why: 'defend' };
        }
        if (c?.team === this.me) {
            const to = this.cageAfterBlitz(s, p);
            if (to) return { kind: 'move', to, why: 'cage' };
        }
        const to = this.supportSquare(s, p, c ?? null);
        return to ? { kind: 'move', to, why: 'support' } : null;
    }

    /** After a blitz, the most dangerous open corner of our carrier's cage he can still get to safely. */
    private cageAfterBlitz(s: MatchState, p: Player): Sq | null {
        const c = s.ball.carrier ? s.players[s.ball.carrier] : null;
        // a hitter stays where the fighting is: the corners are for the others
        if (!c?.at || c.team !== this.me || !p.at || markers(s, p.at, other(this.me)).length || this.hitter(p)) return null;
        const opts = this.opts(s, p.id);
        for (const o of this.openCorners(s, c.at)) {
            if (o.threat === 0) break;
            const r = opts[sqKey(o.sq)];
            if (r && r.p >= this.st.supportSafe) return o.sq;
        }
        return null;
    }

    // ── breaking away ────────────────────────────────────────────────────

    /**
     * A breakaway for the carrier: a square further on, clear of their players, from which he walks in next turn,
     * optionally with one free team-mate beside him as cover. Worth it when the chance of getting there, getting through
     * their one blitz (they only get one), getting out of any marks they put on him and then walking in, beats the
     * playbook's runMin — moved by the clock (lower when the cage can't get there before the half ends, higher with
     * time to spare) and the score (see adjustStyle).
     */
    private runOption(s: MatchState, c: Player, free: Player[], how: { fromRows?: number; stay?: boolean; raw?: boolean } = {}): { to: Sq; escort: { id: string; to: Sq } | null; p: number } | null {
        const sit = this.sit;
        if (sit.turnsLeft < 2 || !c.at) return null;               // no next turn in this half to score in
        const goalRow = endZoneRow(s, this.me);
        // forward of where the ball is now (the carrier's row, when this player is to get it by a hand-off or a pass)
        const rowsNow = how.fromRows ?? Math.abs(c.at.y - goalRow);
        const min = how.raw ? 0 : this.runThreshold(rowsNow);
        if (min >= 1) return null;
        const helpers = free.filter(h => h.id !== c.id && h.at && markers(s, h.at, other(this.me)).length === 0);
        let best: { to: Sq; escort: { id: string; to: Sq } | null; p: number } | null = null;
        const here: MoveOption = { to: c.at, path: [], rolls: [], p: 1, pReroll: 1, rush: false, marked: false };
        for (const o of [...(how.stay ? [here] : []), ...Object.values(this.opts(s, c.id))]) {
            const rows = Math.abs(o.to.y - goalRow);
            if (rows === 0 || rows >= rowsNow || o.pReroll < 0.5) continue;     // a score is handled elsewhere; a run goes forward
            const pNext = rows <= c.ma ? 1 : rows <= c.ma + 1 ? 5 / 6 : rows <= c.ma + 2 ? 25 / 36 : 0;
            if (!pNext || markers(s, o.to, other(this.me), c.id).length) continue;
            if (o.pReroll * pNext < Math.max(min, best?.p ?? 0)) continue;     // can't beat what we have
            const alone = this.caught(s, c, o.to, null);
            let pick = { escort: null as { id: string; to: Sq } | null, p: o.pReroll * pNext * alone };
            if (alone < 0.97) {
                for (const h of helpers) {
                    const hOpts = this.opts(s, h.id);
                    for (const [dx, dy] of [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]] as const) {
                        const a = { x: o.to.x + dx, y: o.to.y + dy };
                        const r = hOpts[sqKey(a)];
                        if (!r || r.p < this.st.supportSafe || o.path.some(q => sqEq(q, a))) continue;   // not in his way
                        const p = o.pReroll * r.p * pNext * this.caught(s, c, o.to, { id: h.id, at: a });
                        if (p > pick.p) pick = { escort: { id: h.id, to: a }, p };
                    }
                }
            }
            if (!best || pick.p > best.p) best = { to: o.to, ...pick };
        }
        return best && best.p >= min ? best : null;
    }

    /**
     * The best way to get the ball clear this turn so it's walked in next turn, all on one scale (the chance it comes
     * off, their one blitz and any marks included): the carrier runs; he hands off to a team-mate who hasn't acted and
     * who then runs (or stays where he is, if that's already clear); or he passes to one. A failed hand-off or pass
     * loses the ball like a failed run, so its odds multiply in. Null if nothing beats the run threshold.
     */
    private ballPlan(s: MatchState, c: Player, free: Player[], can: (id: string, as: Act<'activate'>['as']) => boolean): BallPlan | null {
        const key = `${c.id}:${free.map(f => f.id).join(',')}`;
        if (this.planFor === s && this.planKey === key) return this.planCache;
        let plan = this.bestBallPlan(s, c, free, can);
        // worth it when getting it clear (and walking it in next turn) beats walking on and caging, by expected value
        if (plan && c.at && Bot.off.has('plan') && plan.p < this.runThreshold(Math.abs(c.at.y - endZoneRow(s, this.me)))) plan = null;
        else if (plan && c.at) {
            const ev = plan.p * this.tdValue(s, 1) + (1 - plan.p) * this.lossAt(s, c.at) * 0.85;
            const floor = this.runThreshold(Math.abs(c.at.y - endZoneRow(s, this.me)));
            // below the playbook's bar only when it clearly wins: the exposure model runs pessimistic about holding the
            // ball, which would otherwise tilt the comparison towards gambles
            if (plan.p < floor && ev <= this.advanceEV(s, c) + 0.2) plan = null;
        }
        this.planFor = s; this.planKey = key; this.planCache = plan;
        return plan;
    }

    private bestBallPlan(s: MatchState, c: Player, free: Player[], can: (id: string, as: Act<'activate'>['as']) => boolean): BallPlan | null {
        if (!c.at || this.sit.turnsLeft < 2) return null;
        const goalRow = endZoneRow(s, this.me);
        const rowsNow = Math.abs(c.at.y - goalRow);
        // the team-mate we just gave it to, to take it on: the bar the hand-off or pass cleared still holds, and staying put counts
        const given = this.takeOn && this.takeOn.id === c.id && this.takeOn.turn === this.planTurn ? this.takeOn : null;
        // a plan below the playbook's bar can still be worth it by expected value (ballPlan weighs it)
        const min = Math.min(0.4, given ? Math.min(given.min, this.runThreshold(rowsNow)) : this.runThreshold(rowsNow));
        let best: BallPlan | null = null;
        if (can(c.id, 'move')) {
            const r = this.runOption(s, c, free, { raw: true, stay: !!given, fromRows: given ? rowsNow + 1 : undefined });
            if (r) best = { kind: 'run', p: r.p, to: r.to, escort: r.escort };
        }
        // team-mates who could take it on: not acted, standing, could end up within a walk of the line
        const takers = free.filter(t => t.id !== c.id && t.at && t.state === 'standing' && !t.acted
            && Math.abs(t.at.y - goalRow) - (t.ma + 2) <= t.ma + 2 && Math.abs(t.at.y - goalRow) < rowsNow + 3);
        const after = (t: Player) => this.runOption(s, t, free.filter(f => f.id !== t.id && f.id !== c.id), { fromRows: rowsNow, stay: true, raw: true });
        if (!s.used.handoff && can(c.id, 'handoff')) {
            const opts = this.opts(s, c.id);
            const here: MoveOption = { to: c.at, path: [], rolls: [], p: 1, pReroll: 1, rush: false, marked: false };
            for (const t of takers) {
                let via: MoveOption | null = null;
                for (const o of [here, ...Object.values(opts)]) if (adjacent(o.to, t.at!) && (!via || o.pReroll > via.pReroll)) via = o;
                if (!via) continue;
                const cc = rollChance(t.ag, -markers(s, t.at!, other(this.me)).length);
                const pCatch = has(t, 'Catch') || s.rerolls[this.me] > 0 ? cc + (1 - cc) * cc : cc;
                if (via.pReroll * pCatch < Math.max(min, best?.p ?? 0)) continue;
                const r = after(t);
                if (!r) continue;
                const p = via.pReroll * pCatch * r.p;
                if (!best || p > best.p) best = { kind: 'handoff', p, to: t.id, via: via.to };
            }
        }
        if (!s.used.pass && c.pa !== null && can(c.id, 'pass')) {
            for (const t of takers) {
                if (dist(t.at!, c.at) <= 1) continue;                       // the man beside him gets a hand-off, not a pass
                const pp = passPreview(s, c.id, t.at!);
                if (pp.receiver !== t.id || pp.dist > 9) continue;
                const pPass = pp.pAccurateReroll * (pp.pCatch ?? 0) * (pp.interceptors.length ? 0.7 : 1);
                if (pPass < Math.max(min, best?.p ?? 0)) continue;
                const r = after(t);
                if (!r) continue;
                const p = pPass * r.p;
                if (!best || p > best.p) best = { kind: 'pass', p, to: t.id, at: t.at! };
            }
        }
        return best && best.p >= min ? best : null;
    }

    /** runMin for this run: the cage's pace (about three rows a turn) against the turns left. */
    private runThreshold(rowsNow: number): number {
        const cageTurns = Math.ceil(rowsNow / 3);
        const turnsAfter = this.sit.turnsLeft - 1;                       // turns left to score in after this one
        let min = this.st.runMin;
        if (this.theirsNow?.some(e => has(e, 'Secret Weapon'))) min -= 0.1;   // a score sends their Secret Weapons off
        if (cageTurns > turnsAfter) min -= 0.2;                           // the cage won't get there before the half ends
        else if (turnsAfter >= cageTurns + 2) min += 0.05;                // plenty of time to grind it up
        return min;
    }

    /**
     * The chance the carrier, standing on q at the end of our turn, still has the ball and is free to walk in at the start
     * of the next one. Each of their players gets to him (next to him, for the blitz) depending on his MA, the rushes he
     * needs, standing up (prone: three squares) and dodging away from a marker of ours. They pick their best blitzer;
     * the others who can arrive give him assists and, failing that, mark the carrier so he must dodge out. An escort
     * next to the carrier gives him an assist.
     */
    private caught(s: MatchState, c: Player, q: Sq, escort: { id: string; at: Sq } | null): number {
        const reach: { e: Player; p: number }[] = [];
        for (const e of this.theirs(s)) {
            if (!e.at || (e.state !== 'standing' && e.state !== 'prone')) continue;
            const ma = e.ma - (e.state === 'prone' ? 3 : 0);
            const need = dist(e.at, q) - 1;
            let p = need <= ma ? 1 : need <= ma + 1 ? 5 / 6 : need <= ma + 2 ? 25 / 36 : 0;
            if (!p) continue;
            const ours = markers(s, e.at, this.me).length + (escort && adjacent(escort.at, e.at) ? 1 : 0);
            if (ours) {
                const d = rollChance(e.ag, 0);
                p *= has(e, 'Dodge') ? d + (1 - d) * d : d;
            }
            reach.push({ e, p });
        }
        if (!reach.length) return 1;
        let worst = 0, blitzer: Player | null = null;
        for (const r of reach) {
            const help = Math.min(2, reach.filter(o => o !== r && o.p >= 0.69).length);
            const sa = r.e.st + help, sd = c.st + (escort ? 1 : 0);
            const n = sa === sd ? 1 : sa > sd ? (sa > 2 * sd ? 3 : 2) : (sd > 2 * sa ? 3 : 2);
            const odds = blockOdds(r.e, c, n, sd > sa ? c.team : r.e.team, c.id);
            const loss = r.p * odds.pDefDown;
            if (loss > worst) { worst = loss; blitzer = r.e; }
        }
        // the rest who can get there mark him: next turn he dodges out (one more marker than the first makes it harder)
        const markersNext = reach.filter(r => r.e !== blitzer && r.p >= 0.69).length;
        let escape = 1;
        if (markersNext > 0) {
            const d = rollChance(c.ag, markersNext >= 3 ? -1 : 0);
            const reroll = has(c, 'Dodge') || s.rerolls[this.me] > 0;
            escape = (reroll ? d + (1 - d) * d : d) * (markersNext >= 3 ? 0.8 : 1);
        }
        return (1 - worst) * escape;
    }

    /**
     * What a player would cost us standing on a cage corner: the cage itself should stay out of the fighting while the
     * others clear the way, so the hitters (Secret Weapons, No Hands / No Ball, big guys, Mighty Blow/Juggernaut/Frenzy) are
     * worth more blitzing and blocking, the ball handlers (Catch, Sure Hands, Pass, MA 8+) more as receivers and
     * runners, and the fragile (Stunty, AV 7 or less) come off a corner at the first block.
     */
    private cageCost(p: Player): number {
        if (has(p, 'Secret Weapon') || has(p, 'No Hands') || has(p, 'No Ball')) return 4;
        let c = 0;
        if (p.st >= 5 || has(p, 'Loner')) c += 2;
        if (has(p, 'Mighty Blow') || has(p, 'Juggernaut') || has(p, 'Frenzy')) c += 0.7;
        if (has(p, 'Catch') || has(p, 'Sure Hands') || has(p, 'Pass')) c += 1;
        if (p.ma >= 8) c += 0.8;
        if (has(p, 'Stunty')) c += 1;
        if (p.av <= 7) c += 0.5;
        return c;
    }

    /** How well he holds a corner (hard to knock or push off it, and helps team-mates hold theirs). */
    private cornerQuality(p: Player): number {
        return (has(p, 'Guard') ? 1.5 : 0) + (has(p, 'Block') ? 0.5 : 0) + (has(p, 'Stand Firm') ? 0.5 : 0)
            + Math.min(1, Math.max(0, p.st - 3) * 0.3) + Math.max(-0.5, Math.min(0.6, (p.av - 8) * 0.15));
    }

    /** A cage corner who could leave it: his corner is quiet, or a spare team-mate can step into it safely. */
    private cornerCovered(s: MatchState, p: Player, spare: Player[]): boolean {
        if (!p.at || this.threat(s, p.at) < 0.5) return true;
        // he stands on it now, so no route reaches it yet: a spare man next to it, or who can walk next to it with a step to spare
        return spare.some(q => adjacent(q.at!, p.at!) || Object.values(this.opts(s, q.id)).some(r =>
            adjacent(r.to, p.at!) && r.p >= this.st.supportSafe && !r.rush && r.path.length < q.ma && markers(s, p.at!, other(this.me)).length === 0));
    }

    /**
     * What a player gives up by carrying the ball, on the scale of the chance to pick it up: the blocks he'd have thrown
     * over the next turns (two dice against an average man), less a little for legs and for getting out of trouble, which
     * a carrier needs. The same chance of picking it up, and the Goblin takes it rather than the Blitzer.
     */
    private givesUp(s: MatchState, p: Player): number {
        const plain: Player = { ...p, id: '-', team: other(this.me), st: 3, av: 9, skills: [] };
        const n = p.st >= 3 ? 2 : -2, o = blockOdds(p, plain, Math.abs(n), n > 0 ? p.team : plain.team, null);
        const hits = Math.max(0, o.pDefDown - o.pAttDown) * Math.min(3, this.sit.turnsLeft);
        const dodge = rollChance(p.ag, 0), away = has(p, 'Dodge') ? dodge + (1 - dodge) * dodge : dodge;
        return hits * 0.05 - (away - 0.67) * 0.15 - (p.ma - 6) * 0.01 - (has(p, 'Sure Hands') || has(p, 'Pass') ? 0.03 : 0);
    }

    /** A hitter: never held back for the cage, free to leave it to blitz. */
    private hitter(p: Player): boolean { return this.cageCost(p) >= 2 && !has(p, 'Catch') && !has(p, 'Sure Hands'); }

    /** Standing next to our carrier on one of his corners. */
    private inCage(p: Player, carrier: Player | null): boolean {
        if (!carrier?.at || !p.at || p.id === carrier.id) return false;
        return dist(p.at, carrier.at) === 1 && p.at.x !== carrier.at.x && p.at.y !== carrier.at.y;
    }

    /**
     * How dangerous it is to leave this square open next to our carrier: each of their players who could get to it
     * next turn and hit from it (a blitz: move, then a square for the block) counts, more the less of his move it takes
     * (a short run leaves no rushes, room to go round, and several of them can come). Players we mark count half (they
     * must dodge away first); prone ones lose three squares standing up. On a Sevens pitch nearly everyone can reach
     * every square, so "can he get there" alone doesn't tell the corners apart: how easily does.
     */
    private threat(s: MatchState, q: Sq): number {
        let t = 0;
        for (const e of this.theirs(s)) {
            if (!e.at || (e.state !== 'standing' && e.state !== 'prone')) continue;
            const reach = e.ma + 2 - 1 - (e.state === 'prone' ? 3 : 0);
            const spare = reach - dist(e.at, q);
            if (spare < 0) continue;
            const marked = markers(s, e.at, this.me).length > 0;
            t += (marked ? 0.5 : 1) * (e.st >= 4 || has(e, 'Block') ? 1.2 : 1) * (1 + spare) / 4;
        }
        return t;
    }

    /** The open corners round our carrier, most dangerous first (only those on the pitch and empty). */
    private openCorners(s: MatchState, c: Sq, carrierId?: string): { sq: Sq; threat: number; contact: boolean }[] {
        const out: { sq: Sq; threat: number; contact: boolean }[] = [];
        for (const [dx, dy] of CORNERS) {
            const q = { x: c.x + dx, y: c.y + dy };
            const there = playerAt(s, q);
            if (!onPitch(s, q) || (there && there.id !== carrierId)) continue;
            out.push({ sq: q, threat: this.threat(s, q), contact: markers(s, q, other(this.me)).length > 0 });
        }
        return out.sort((a, b) => b.threat - a.threat);
    }

    /**
     * Who fills which open corner, chosen for the whole cage at once so the most dangerous corner is never the one left
     * open (a greedy nearest-first fill strands it when only a far player can reach it). Returns the move for the most
     * dangerous corner that gets filled.
     */
    private cageFill(s: MatchState, carrier: Player, free: Player[], at = carrier.at!): { player: string; to: Sq } | null {
        return this.cageAssign(s, carrier, free, at)[0] ?? null;
    }

    /** The corner assignment, most dangerous corner first. */
    private cageAssign(s: MatchState, carrier: Player, free: Player[], at: Sq): { player: string; to: Sq }[] {
        const open = this.openCorners(s, at, carrier.id);
        if (!open.length || !free.length) return [];
        // nobody can get at him: no cage needed (keep the players for screening)
        if (open.every(o => o.threat === 0)) return [];
        const cost: number[][] = open.map(o => free.map(p => {
            const r = this.opts(s, p.id)[sqKey(o.sq)];
            return r && r.p >= this.st.supportSafe ? r.path.length : -1;
        }));
        // who he is: the right players on the corners, the best of them where the danger is
        const fit = free.map(p => ({ cost: this.cageCost(p), quality: this.hitter(p) ? 0 : this.cornerQuality(p) }));
        let best: { v: number; pick: number[] } = { v: 0, pick: [] };
        const pick: number[] = [];
        const used = new Set<number>();
        const go = (i: number, v: number) => {
            if (i === open.length) { if (v > best.v) best = { v, pick: [...pick] }; return; }
            pick[i] = -1; go(i + 1, v);
            for (let j = 0; j < free.length; j++) {
                const c = cost[i]![j]!;
                if (c < 0 || used.has(j)) continue;
                used.add(j); pick[i] = j;
                // an open corner is worth its threat (plus a little, so every corner gets filled when we can), less if one of
                // theirs stands next to it (he'll push our man off); the player's quality counts more where the danger is,
                // what he'd be worth elsewhere counts against; shorter runs win ties
                const o = open[i]!, f = fit[j]!;
                // (a player we'd rather not have there goes to the quietest corner, if he must stand on one)
                go(i + 1, v + (1 + o.threat) * 10 * (o.contact ? 0.6 : 1) + f.quality * Math.min(3, o.threat) * 1.5 - f.cost * 3 * (1 + Math.min(3, o.threat) * 0.3) - c * 0.05);
                used.delete(j);
            }
            pick[i] = -1;
        };
        go(0, 0);
        const out: { player: string; to: Sq }[] = [];
        for (let i = 0; i < open.length; i++) {
            const j = best.pick[i];
            if (j !== undefined && j >= 0) out.push({ player: free[j]!.id, to: open[i]!.sq });
        }
        return out;
    }

    /**
     * Who the cage will need this turn: round the square the carrier is headed for (where he stands, if he isn't moving
     * again), from the free players who haven't acted.
     */
    private cageReserve(s: MatchState, carrier: Player, standing: Player[], carrierMoves: boolean, can: (id: string, as: Act<'activate'>['as']) => boolean): Set<string> {
        let at = carrier.at!;
        if (carrierMoves && can(carrier.id, 'move')) at = this.carrierAdvance(s, carrier) ?? at;
        const free = this.cageCandidates(s, carrier).filter(p => standing.includes(p) && can(p.id, 'move'));
        return new Set(this.cageAssign(s, carrier, free, at).map(a => a.player));
    }

    /**
     * Hold the ball instead of scoring now: when there are turns to burn (up to the playbook's stallTurns) and the
     * score allows it, and only while he's safe enough that they're unlikely to get at him.
     */
    private shouldStall(s: MatchState, carrier: Player): boolean {
        const sit = this.sit;
        if (sit.turnsLeft < 2 || sit.turnsLeft > this.st.stallTurns + 1) return false;
        // two touchdowns or more behind in the second half: no time to waste
        if (sit.half >= 2 && sit.lead <= -2) return false;
        // their Secret Weapons are sent off when the drive ends: score and be rid of them
        if (this.theirs(s).some(e => has(e, 'Secret Weapon'))) return false;
        if (!carrier.at || markers(s, carrier.at, other(this.me)).length) return false;
        // he must still be able to walk in next turn without rushing
        const rows = Math.abs(carrier.at.y - endZoneRow(s, this.me));
        if (rows > carrier.ma) return false;
        // who could get at him easily (close, not tied up by one of ours), against the cage we can put round him
        const close = this.theirs(s).filter(e => e.at && e.state === 'standing' && dist(e.at, carrier.at!) <= Math.min(4, e.ma - 1)
            && markers(s, e.at, this.me).length === 0).length;
        const guards = this.mine(s).filter(m => m.id !== carrier.id && m.state === 'standing' && m.at && dist(m.at, carrier.at!) <= 3
            && markers(s, m.at, other(this.me)).length === 0).length;
        return close === 0 || (close <= 1 && guards >= 2) || (close <= 2 && guards >= 3);
    }

    /**
     * Where to hold the ball: within a walk of the line (not on it), out of reach, by team-mates, off the sideline —
     * and creeping up to the line while it's safe, so the cage keeps coming on rather than sitting still.
     */
    private stallSquare(s: MatchState, c: Player): Sq | null {
        const goalRow = endZoneRow(s, this.me);
        const score = (q: Sq) => {
            const rows = Math.abs(q.y - goalRow);
            if (rows === 0 || rows > c.ma - 1) return -Infinity;
            // team-mates who are by him or can still get there this turn (the cage follows him)
            const friends = Math.min(4, this.mine(s).filter(p => p.id !== c.id && p.state === 'standing' && p.at
                && dist(p.at, q) <= (p.acted || markers(s, p.at, other(this.me)).length ? 1 : Math.min(p.ma, 4))).length);
            const foes = this.theirs(s).filter(p => p.state === 'standing' && p.at && dist(p.at, q) <= 3).length;
            return friends * 0.5 - foes * 0.8 - markers(s, q, other(this.me), c.id).length * 3 - this.crowdRisk(s, q) * 2 - (rows - 1) * 0.4;
        };
        const now = score(c.at!);
        let best: { to: Sq; v: number } | null = null;
        for (const o of Object.values(this.opts(s, c.id))) {
            if (o.p < 0.99) continue;
            const v = score(o.to) - o.path.length * 0.05;
            if (!best || v > best.v) best = { to: o.to, v };
        }
        return best && best.v > now + 0.5 ? best.to : null;
    }

    // ── carrying on with an activation ─────────────────────────────────────

    /** Hit and Run: the free square clear of them, as far from the nearest one as it gets. */
    private hitAndRun(s: MatchState, opts: Act<'hitAndRun'>[]): Action | null {
        if (!opts.length) return null;
        const far = (q: Sq) => Math.min(99, ...this.theirs(s).filter(e => e.state === 'standing').map(e => dist(e.at!, q)));
        return opts.reduce((b, a) => (far(a.to) > far(b.to) ? a : b));
    }

    private continueActivation(s: MatchState, f: ActivationFrame, acts: Action[], by: <T extends Action['t']>(t: T) => Act<T>[]): Action {
        const p = s.players[f.playerId]!;
        let goal = this.plans.get(p.id);
        const stepTo = (to: Sq): Action | null => {
            if (sqEq(p.at, to)) return null;
            const o = this.opts(s, p.id)[sqKey(to)];
            const next = o?.path[0];
            return next ? acts.find(a => (a.t === 'step' || (HOPS.on && (a.t === 'pogo' || a.t === 'jump'))) && sqEq(a.to, next)) ?? null : null;
        };
        // Squig Rage: he must hit someone — whoever he's least likely to go down against
        if (f.mustBlock && !f.blockDone && by('block').length) {
            const risk = (id: string) => { const d = s.players[id]!, { n, chooser } = blockDice(s, p.id, id); return hitOdds(s, p, d, n, chooser, s.ball.carrier).pAttDown; };
            return by('block').reduce((b, a) => (risk(a.target) < risk(b.target) ? a : b));
        }
        if (f.as === 'chain') {
            const ways = by('chain').map(a => ({ a, v: this.chainWorth(s, p, a.dir) })).sort((x, y) => y.v - x.v);
            return ways[0] && ways[0].v > 0 && p.moveUsed < p.ma ? ways[0].a : by('endActivation')[0] ?? this.fallback(acts, by);
        }
        if (p.thirsty) {
            // a bite that unlocks a score, a pass or a hand-off: take it; otherwise end the move beside a Thrall
            const now = this.bite(s, by('bite'));
            if (now) return now;
            if (goal && (goal.kind === 'move' || goal.kind === 'stand') && by('step').length) {
                const want = goal.kind === 'move' ? goal.to : p.at!;
                const fed = (q: Sq) => this.mine(s).some(m => m.position === 'Thrall Lineman' && m.id !== s.ball.carrier && adjacent(m.at!, q));
                if (!fed(want)) {
                    const spot = Object.values(this.opts(s, p.id)).filter(o => o.p >= 0.8 && fed(o.to)).sort((x, y) => dist(x.to, want) - dist(y.to, want) || y.p - x.p)[0];
                    if (fed(p.at!) && (!spot || dist(p.at!, want) <= dist(spot.to, want))) goal = { kind: 'stand' };
                    else if (spot) { goal = { kind: 'move', to: spot.to, why: 'bloodlust' }; this.plans.set(p.id, goal); }
                }
            }
        }
        // (a turn played on from here, by a coach who wasn't there for the pick-up)
        if (!goal && this.mode.trial && !this.joined && s.ball.carrier === p.id && f.as === 'move') goal = { kind: 'move', to: p.at!, why: 'pickup' };
        this.joined = true;
        // picked up the ball on the way: now he's the carrier
        if (s.ball.carrier === p.id && goal?.kind === 'move' && goal.why === 'pickup' && by('step').length) this.ponder(s, p);
        const told = s.ball.carrier === p.id && goal?.kind === 'move' && goal.why === 'pickup' && !this.toldDone ? this.mode.to : undefined;
        if (told) {
            this.toldDone = true;
            goal = { kind: 'move', to: told, why: 'told' };
            this.plans.set(p.id, goal);
        } else if (s.ball.carrier === p.id && goal?.kind === 'move' && goal.why === 'pickup') {
            const tds = this.shouldStall(s, p) ? [] : Object.values(this.opts(s, p.id)).filter(o => o.to.y === endZoneRow(s, this.me) && o.pReroll >= Math.min(0.7, this.st.scoreMin));
            const to = tds.sort((a, b) => b.pReroll - a.pReroll)[0]?.to ?? this.carrierAdvance(s, p);
            goal = to ? { kind: 'move', to, why: 'advance' } : undefined;
            if (goal) this.plans.set(p.id, goal); else this.plans.delete(p.id);
        }
        if (!goal) return by('endActivation')[0] ?? this.fallback(acts, by);
        switch (goal.kind) {
            case 'stand':
                return by('endActivation')[0] ?? this.fallback(acts, by);
            case 'move':
                return stepTo(goal.to) ?? by('endActivation')[0] ?? this.fallback(acts, by);
            case 'block': {
                if (f.blockDone) return this.hitAndRun(s, by('hitAndRun')) ?? by('endActivation')[0] ?? this.fallback(acts, by);
                return this.strike(s, p, goal.target, acts) ?? by('endActivation')[0] ?? this.fallback(acts, by);
            }
            case 'blitz': {
                if (f.blockDone && by('hitAndRun').length) return this.hitAndRun(s, by('hitAndRun'))!;
                if (f.blockDone) {
                    // moves left after the hit: use them (a loose ball, their carrier, our cage, a useful square)
                    const next = p.state === 'standing' ? this.afterBlitz(s, p) : null;
                    this.note(`blitz done, moves left: ${next ? `${next.why} → (${next.to.x},${next.to.y})` : 'nothing worth it, stop'}`);
                    if (next) { this.plans.set(p.id, next); return stepTo(next.to) ?? by('endActivation')[0] ?? this.fallback(acts, by); }
                    return by('endActivation')[0] ?? this.fallback(acts, by);
                }
                const tgt = s.players[goal.target];
                // the re-roll went on the way: is the rest still worth it without one?
                if (s.rerollUsed[this.me] && this.calm(s, p) && !Bot.off.has('stop') && by('endActivation').length) {
                    const b: MatchState = { ...s, stack: [], used: { ...s.used, blitz: false } };
                    if (!this.bestHit(b, [p], () => true, this.stillToCome({ ...b, used: { ...b.used, blitz: true } }, p))) {
                        this.note('the re-roll is gone and the hit no longer worth its risk: he stops here');
                        return by('endActivation')[0]!;
                    }
                }
                // (from the square he had in mind, whose dice he counted on, not from the first one beside him)
                if (tgt?.at && adjacent(p.at!, tgt.at) && (Bot.off.has('via') || sqEq(p.at, goal.via) || !adjacent(goal.via, tgt.at) || !this.opts(s, p.id)[sqKey(goal.via)])) {
                    const hit = this.strike(s, p, goal.target, acts);
                    if (hit) return hit;
                }
                return stepTo(goal.via) ?? by('endActivation')[0] ?? this.fallback(acts, by);
            }
            case 'handoff': {
                const t = s.players[goal.to];
                if (t?.at && adjacent(p.at!, t.at)) return acts.find(a => a.t === 'handoff' && a.to === goal!.to) ?? by('endActivation')[0]!;
                return stepTo(goal.via) ?? by('endActivation')[0] ?? this.fallback(acts, by);
            }
            case 'ttm': {
                const m = s.players[goal.missile], to = goal.to;
                if (m?.at && adjacent(p.at!, m.at) && (sqEq(p.at, goal.via) || !this.opts(s, p.id)[sqKey(goal.via)])) { this.flown = { turn: this.planTurn, id: m.id }; return acts.find(a => a.t === 'throwMate' && a.missile === m.id && sqEq(a.to, to)) ?? by('endActivation')[0] ?? this.fallback(acts, by); }
                return stepTo(goal.via) ?? by('endActivation')[0] ?? this.fallback(acts, by);
            }
            case 'bomb': {
                const to = goal.to;
                return acts.find(a => a.t === 'throw' && !a.hail && sqEq(a.to, to)) ?? by('endActivation')[0] ?? this.fallback(acts, by);
            }
            case 'chain':
                return by('endActivation')[0] ?? this.fallback(acts, by);
            case 'gaze': {
                const t = s.players[goal.target];
                if (t?.at && adjacent(p.at!, t.at)) return acts.find(a => a.t === 'gaze' && a.target === goal!.target) ?? by('endActivation')[0]!;
                return stepTo(goal.via) ?? by('endActivation')[0] ?? this.fallback(acts, by);
            }
            case 'foul': {
                if (f.done) return by('endActivation')[0] ?? this.fallback(acts, by);
                const t = s.players[goal.target];
                if (t?.at && adjacent(p.at!, t.at)) return acts.find(a => a.t === 'foul' && a.target === goal!.target) ?? by('endActivation')[0]!;
                return stepTo(goal.via) ?? by('endActivation')[0] ?? this.fallback(acts, by);
            }
            case 'pass': {
                const to = goal.to;
                return acts.find(a => a.t === 'throw' && sqEq(a.to, to)) ?? by('endActivation')[0] ?? this.fallback(acts, by);
            }
        }
    }

    /** Throw the block (or stab, or vomit, when the dice look grim). */
    private strike(s: MatchState, p: Player, target: string, acts: Action[]): Action | null {
        const block = acts.find(a => a.t === 'block' && a.target === target);
        const saw = acts.find(a => a.t === 'saw' && a.target === target);
        if (saw) return saw;
        // Monstrous Mouth: held on a 3+ with nobody at risk of falling, when that beats the block
        const chomp = Bot.off.has('special') ? undefined : acts.find(a => a.t === 'chomp' && a.target === target);
        if (chomp && this.biting === p.id) return chomp;
        if (chomp && this.feels(s) && s.ball.carrier === target) {
            const { n, chooser } = blockDice(s, p.id, target);
            if (!block || blockOdds(p, s.players[target]!, n, chooser, s.ball.carrier).pDefDown < 0.45) { this.note(`bites ${this.nm(target, s)}, to hold him where he is`); return chomp; }
        }
        const breathe = breath.on ? acts.find(a => a.t === 'breathe' && a.target === target) : undefined;
        if (breathe && block) {
            const d = s.players[target]!, { n, chooser } = blockDice(s, p.id, target), o = blockOdds(p, d, n, chooser, s.ball.carrier), f = fire(d);
            if (f.pDefDown - f.pAttDown > o.pDefDown - o.pAttDown) { this.note(`breathes fire instead: down ${(f.pDefDown * 100).toFixed(0)}% against ${(o.pDefDown * 100).toFixed(0)}% for the block`); return breathe; }
        }
        const stab = acts.find(a => (a.t === 'stab' || a.t === 'vomit') && a.target === target);
        if (stab && block) {
            const d = s.players[target]!;
            const { n, chooser } = blockDice(s, p.id, target);
            const odds = blockOdds(p, d, n, chooser, s.ball.carrier);
            if (odds.pAttDown > 0.25) return stab;
        }
        return block ?? stab ?? null;
    }
}

/** Chance two dice add up to at least n. */
function twoD6AtLeast(n: number) {
    let k = 0;
    for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) if (a + b >= n) k++;
    return k / 36;
}

/** Two actions are the same move. */
export function same(a: Action, b: Action): boolean {
    return JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
}
const sorted = (v: unknown): unknown =>
    v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([x], [y]) => (x < y ? -1 : 1)).map(([k, x]) => [k, sorted(x)]))
        : v;

/** The bot's side, if it is the one being waited on. */
export const botToMove = (s: MatchState, bot: Coach) => s.status === 'play' && awaiting(s)?.coach === bot;

/** Who has the ball, for the coach's notes. */
function carrierLabel(s: MatchState, me: Coach): string {
    const c = s.ball.carrier ? s.players[s.ball.carrier] : null;
    if (c) return `${c.team === me ? 'ours' : 'theirs'} (${c.name} at ${c.at ? `${c.at.x},${c.at.y}` : '?'})`;
    return s.ball.at ? `loose at ${s.ball.at.x},${s.ball.at.y}` : 'not on the pitch';
}
