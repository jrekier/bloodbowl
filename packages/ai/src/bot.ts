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
    adjacent, awaiting, blockDice, endZoneRow, has, hasRule, legalActions, markers, moveOptions, other, passPreview, playerAt,
    onPitch, rollChance, rulesOf, sqEq, sqKey,
    type Action, type ActivationFrame, type BlockFrame, type Coach, type MatchState, type MoveOption, type Player, type PushFrame,
    type RollFrame, type Sq,
} from '@bb/rules';
import { blockOdds, faceValue } from './odds.js';
import { playbookFor, type Playbook, type Style } from './playbook.js';

type Goal =
    | { kind: 'move'; to: Sq; why: string }
    | { kind: 'block'; target: string }
    | { kind: 'blitz'; target: string; via: Sq }
    | { kind: 'handoff'; to: string; via: Sq }
    | { kind: 'pass'; to: Sq }
    | { kind: 'foul'; target: string; via: Sq }
    | { kind: 'stand' };

const dist = (a: Sq, b: Sq) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const CORNERS = [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const;

/** Where the game stands, from this coach's side. */
export interface Situation {
    half: 1 | 2;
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
    const late = sit.half === 2;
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

export class Bot {
    private plans = new Map<string, Goal>();
    /** Routes for this decision only (the state doesn't change while we think). */
    private routes = new Map<string, Record<string, MoveOption>>();
    private routesFor: MatchState | null = null;
    private opts(s: MatchState, id: string): Record<string, MoveOption> {
        if (this.routesFor !== s) { this.routes.clear(); this.routesFor = s; }
        let o = this.routes.get(id);
        if (!o) {
            o = moveOptions(s, id);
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
    private sit!: Situation;
    /** The team-mate covering this turn's breakaway, and where he goes once the carrier has run. */
    private escort: { id: string; to: Sq; turn: string } | null = null;
    private planFor: MatchState | null = null;
    private planKey = '';
    private planCache: BallPlan | null = null;
    /** Who was handed or passed the ball this turn to take it on, and the bar the plan cleared. */
    private takeOn: { id: string; turn: string; min: number } | null = null;
    private cur!: Style;
    /** Their players on the pitch at this decision (for checks that don't get the state passed in). */
    private theirsNow: Player[] | null = null;

    constructor(readonly me: Coach, seed = 1, private overrides: Parameters<typeof playbookFor>[2] = {}) { this.r = (seed >>> 0) || 1; }

    /** The playbook in use (picked from the team's make-up and the opponent's on first sight). */
    playbook(s: MatchState): Playbook { return (this.pb ??= playbookFor(s, this.me, this.overrides)); }
    private get st(): Style { return this.cur; }

    private rnd() { this.r = (Math.imul(this.r, 1664525) + 1013904223) >>> 0; return this.r / 2 ** 32; }

    /** The action to take now. Call only when awaiting(state).coach is this bot's side. */
    decide(s: MatchState): Action {
        // Desperate Measures played with an action (Razzle-dazzle, Grudge Match, Set Piece) are for human coaches
        const all = legalActions(s, this.me);
        const acts = all.filter(a => !(a.t === 'activate' && a.dm));
        if (all.length === 0) throw new Error('Bot asked to act with nothing legal');
        if (acts.length === 1) return acts[0]!;
        const pb = this.playbook(s);
        this.sit = situation(s, this.me);
        this.theirsNow = this.theirs(s);
        const carrier = s.ball.carrier ? s.players[s.ball.carrier] : null;
        this.cur = adjustStyle(pb.style, this.sit, carrier?.team === this.me);
        const turnKey = `${s.half}:${s.turn[this.me]}:${s.active}`;
        if (turnKey !== this.planTurn) { this.plans.clear(); this.planTurn = turnKey; }
        const top = s.stack[s.stack.length - 1]!;
        const by = <T extends Action['t']>(t: T) => acts.filter((a): a is Act<T> => a.t === t);
        const choice = this.prompt(s, top, acts, by);
        if (choice && acts.some(a => same(a, choice))) return choice;
        return this.fallback(acts, by);
    }

    private fallback(acts: Action[], by: <T extends Action['t']>(t: T) => Act<T>[]): Action {
        return by('endActivation')[0] ?? by('endTurn')[0] ?? acts[0]!;
    }

    // ── prompts that aren't "what next this turn" ──────────────────────────

    private prompt(s: MatchState, top: MatchState['stack'][number], acts: Action[], by: <T extends Action['t']>(t: T) => Act<T>[]): Action | null {
        const me = this.me;
        // the coin toss: receive
        if (by('tossChoice').length) return by('tossChoice').find(a => !a.kick) ?? null;
        // set-up: the playbook's formation, then done
        if (top.kind === 'setup') return this.setup(s, top, acts, by);
        // kick deep, down the middle of their half
        if (by('kick').length) {
            const ks = by('kick');
            // they set up at the end we attack, so their deep field is a couple of rows from our goal line
            const R = rulesOf(s);
            const want: Sq = { x: Math.floor(R.cols / 2), y: endZoneRow(s, me) === 0 ? 2 : R.rows - 3 };
            return ks.reduce((b, a) => (dist(a.to, want) < dist(b.to, want) ? a : b));
        }
        if (by('touchback').length) return this.touchback(s, by('touchback'));
        if (by('highKick').length) return by('highKick').find(a => a.player === null) ?? by('highKick')[0]!;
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
            return by('lashOut').find(a => a.target !== carrier) ?? by('lashOut')[0]!;
        }
        if (by('chooseDie').length && top.kind === 'block') return this.chooseDie(s, top, by('chooseDie'));
        if (by('reroll').length) return this.reroll(s, top);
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

    private chooseDie(s: MatchState, f: BlockFrame, opts: Act<'chooseDie'>[]) {
        const att = s.players[f.attId]!, def = s.players[f.defId]!;
        const val = (i: number) => faceValue(f.dice[i]!, att, def, s.ball.carrier);
        const attacking = att.team === this.me;
        return opts.reduce((b, a) => ((attacking ? val(a.i) > val(b.i) : val(a.i) < val(b.i)) ? a : b));
    }

    private reroll(s: MatchState, top: MatchState['stack'][number]): Action {
        const me = this.me;
        // late in the half, or more re-rolls than turns to spend them in
        const lateInHalf = this.sit.turnsLeft <= 2 || s.rerolls[me] >= this.sit.turnsLeft;
        if (top.kind === 'block') {
            // re-roll the block dice when the face we'd end up with is a disaster
            const att = s.players[top.attId]!, def = s.players[top.defId]!;
            const vals = top.dice.map(d => faceValue(d, att, def, s.ball.carrier));
            const got = top.chooser === att.team ? Math.max(...vals) : Math.min(...vals);
            return { t: 'reroll', use: att.team === me && got < 0 };
        }
        if (top.kind === 'roll') {
            const f = top as RollFrame;
            if (f.offer === 'Pro') return { t: 'reroll', use: true };
            const p = s.players[f.playerId];
            const carrier = !!p && s.ball.carrier === p.id;
            if (f.test === 'standUp') return { t: 'reroll', use: false };
            if (f.test === 'trait') return { t: 'reroll', use: carrier || s.rerolls[me] >= 2 };
            // a failure here ends the turn: worth a re-roll if it matters or we have plenty
            const ballRoll = f.test === 'pickup' || f.test === 'catch';
            return { t: 'reroll', use: carrier || ballRoll || lateInHalf || s.rerolls[me] >= 2 };
        }
        return { t: 'reroll', use: false };
    }

    private push(s: MatchState, f: PushFrame, opts: Act<'pushTo'>[]) {
        // pushing: into the crowd if we can, else toward the nearest sideline, else away from their end zone
        const target = s.players[f.targetId]!;
        const mine = target.team !== this.me;
        const edge = (q: Sq) => Math.min(q.x, rulesOf(s).cols - 1 - q.x);
        const off = (q: Sq) => !onPitch(s, q);
        const score = (q: Sq) => {
            if (off(q)) return mine ? 100 : -100;
            let v = -edge(q) * 2;
            if (mine) v += Math.abs(q.y - endZoneRow(s, target.team));          // shove them back toward their own goal… away from scoring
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
        // a cage player doesn't follow up out of the cage
        const c = s.ball.carrier ? s.players[s.ball.carrier] : null;
        if (top?.kind === 'followUp' && c?.at && c.team === this.me && att.at && adjacent(att.at, c.at) && !adjacent(top.to, c.at) && !this.hitter(att)) return no;
        if (top?.kind === 'followUp' && att.at) {
            const here = markers(s, att.at, other(this.me)).length, there = markers(s, top.to, other(this.me), att.id).length;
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

    private nextActivation(s: MatchState, acts: Action[], by: <T extends Action['t']>(t: T) => Act<T>[]): Action {
        const me = this.me, goalRow = endZoneRow(s, me);
        const lastTurn = this.sit.lastTurn;
        const can = (id: string, as: Act<'activate'>['as']) => this.canActivate(acts, id, as);
        const go = (id: string, as: Act<'activate'>['as'], goal: Goal): Action => { this.plans.set(id, goal); return { t: 'activate', player: id, as }; };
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

        // 1. the ball carrier: score (or hold it to score on the last turn), hand off to someone who can, or a safe step forward (if it's worth it)
        let stalling = !!carrier && myBall && this.plans.get(carrier.id)?.kind === 'move' && (this.plans.get(carrier.id) as { why?: string }).why === 'stall';
        if (!stalling && myBall && carrier && ready.includes(carrier) && can(carrier.id, 'move')) {
            const opts = this.opts(s, carrier.id);
            const tds = Object.values(opts).filter(o => o.to.y === goalRow);
            const bestTd = tds.reduce<MoveOption | null>((b, o) => (!b || o.pReroll > b.pReroll ? o : b), null);
            if (bestTd && (bestTd.pReroll >= this.st.scoreMin || (lastTurn && bestTd.pReroll > 0))) {
                if (!this.shouldStall(s, carrier)) return go(carrier.id, 'move', { kind: 'move', to: bestTd.to, why: 'score' });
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
            const ho = this.handoffToScore(s, carrier, opts, acts);
            if (ho && (ho.p >= this.st.handoffMin || (lastTurn && ho.p > (bestTd?.pReroll ?? 0)))) return go(carrier.id, 'handoff', { kind: 'handoff', to: ho.to, via: ho.via });
            const pa = this.passToScore(s, carrier, acts);
            if (pa && (pa.p >= this.st.passScoreMin || (lastTurn && pa.p > Math.max(bestTd?.pReroll ?? 0, ho?.p ?? 0)))) return go(carrier.id, 'pass', { kind: 'pass', to: pa.to });
            if (lastTurn && bestTd) return go(carrier.id, 'move', { kind: 'move', to: bestTd.to, why: 'hail mary' });
        }

        // holding the ball for the last turn: the cage stays, everyone else has nothing better to do than hit people
        if (stalling) {
            this.cur = { ...this.cur, blitzMin: this.cur.blitzMin - 0.3, riskyMargin: this.cur.riskyMargin - 0.05, foulAppetite: Math.min(1, this.cur.foulAppetite + 0.3) };
        }

        // our carrier is marked: the cage is broken already, so its players are free to hit the markers off him
        const carrierMarked = myBall && !!carrier?.at && markers(s, carrier.at, other(me)).length > 0;

        // the players the cage needs (round where the carrier will end up) are kept back from blocks and blitzes
        const plan = myBall && carrier?.at && !stalling && ready.includes(carrier) ? this.ballPlan(s, carrier, standing.filter(p => can(p.id, 'move')), can) : null;
        const keep = plan ? new Set(plan.kind === 'run' ? (plan.escort ? [plan.escort.id] : []) : [plan.to])
            : myBall && carrier?.at && !lastTurn ? this.cageReserve(s, carrier, standing, ready.includes(carrier) && !stalling, can) : new Set<string>();

        // 1b. moves first: a free team-mate who can step in without a roll and give an assist turns a coin-flip block
        //     into a safe one, so he goes before the block (not cage players, not the carrier)
        const movers = standing.filter(p => p.id !== carrier?.id && !keep.has(p.id) && can(p.id, 'move') && markers(s, p.at!, other(me)).length === 0
            && !(myBall && this.inCage(p, carrier)));
        const assist = this.assistMove(s, standing.filter(p => p.id !== carrier?.id && !keep.has(p.id) && can(p.id, 'block')), movers);
        if (assist) return go(assist.player, 'move', { kind: 'move', to: assist.to, why: 'assist' });

        // 2. safe blocks (by anyone but the carrier): we stay up, they might not
        const blocks = this.blockOptions(s, standing.filter(p => p.id !== carrier?.id && !keep.has(p.id) && can(p.id, 'block')));
        const safe = blocks.filter(b => b.odds.pAttDown <= this.st.safeAttDown && b.odds.pDefDown > this.st.safeDefDown).sort((a, b) => b.score - a.score)[0];
        if (safe) return go(safe.att, 'block', { kind: 'block', target: safe.def });

        // 2b. our carrier is marked and hasn't moved: block his markers off him when the dice favour us, so he can go on
        if (myBall && carrier && ready.includes(carrier) && !stalling && !lastTurn) {
            // a turnover here strands him uncaged, so only blocks we're unlikely to fall on
            const free = blocks.filter(b => b.freesCarrier && b.odds.pAttDown <= Math.max(0.12, this.st.safeAttDown) && b.odds.pDefDown > 0.25).sort((a, b) => b.score - a.score)[0];
            if (free) return go(free.att, 'block', { kind: 'block', target: free.def });
        }

        // 3. a loose ball: the surest pair of hands goes for it. Secure the Ball (a flat 2+, but he stops on the ball)
        //    when it is clearly surer than a plain pick-up; a plain one keeps him free to run on with it.
        if (!carrier && s.ball.at) {
            let best: { id: string; p: number; as: 'move' | 'secure' } | null = null;
            for (const p of ready) {
                const options: ['move' | 'secure', MoveOption | undefined][] = [
                    ['move', can(p.id, 'move') ? this.opts(s, p.id)[sqKey(s.ball.at)] : undefined],
                    ['secure', can(p.id, 'secure') ? moveOptions(s, p.id, { secure: true })[sqKey(s.ball.at)] : undefined],
                ];
                for (const [as, o] of options) {
                    const pr = o ? o.pReroll - (as === 'secure' ? 0.05 : 0) : -1;
                    if (o && (!best || pr > best.p)) best = { id: p.id, p: pr, as };
                }
            }
            if (best && best.p >= this.st.pickupMin)
                return go(best.id, best.as, { kind: 'move', to: s.ball.at, why: best.as === 'secure' ? 'secure' : 'pickup' });
        }

        // 4. blitz: their carrier above all. With the ball, the ball goes first and the blitz after the cage is set — a
        //    blitzer who falls ends the turn, and the carrier would be left where he stood, uncaged — unless the blitz is
        //    what frees him (he's marked, or has nowhere safe to go and no other way to get the ball clear)
        const blitzBest = () => {
            if (s.used.blitz) return null;
            // a corner may step out to blitz when his corner is quiet or someone free can take it over (players rotate)
            const spare = standing.filter(q => q.id !== carrier?.id && !keep.has(q.id) && can(q.id, 'move') && markers(s, q.at!, other(me)).length === 0 && !(myBall && this.inCage(q, carrier)));
            const mayLeave = (p: Player) => !(myBall && this.inCage(p, carrier) && !lastTurn && !this.hitter(p) && !carrierMarked) || this.cornerCovered(s, p, spare);
            const bl = this.blitzOptions(s, standing.filter(p => p.id !== carrier?.id && can(p.id, 'blitz') && !keep.has(p.id) && mayLeave(p)), carrier);
            return bl && bl.score >= this.st.blitzMin ? bl : null;
        };
        const blitz = (): Action | null => { const bl = blitzBest(); return bl ? go(bl.att, 'blitz', { kind: 'blitz', target: bl.def, via: bl.via }) : null; };
        const carrierToMove = myBall && !!carrier && ready.includes(carrier) && !stalling && can(carrier.id, 'move');
        const deferBlitz = myBall && !carrierMarked && !lastTurn
            && (!carrierToMove || !!plan || this.carrierAdvance(s, carrier!) !== null);
        if (!deferBlitz) { const b = blitz(); if (b) return b; }
        // the man who'll blitz later is kept for it (not sent long, not used to fill a corner or to support)
        const blitzer = deferBlitz ? blitzBest()?.att ?? null : null;

        // 5. with the ball: a breakaway if they can't catch him; else receivers run into space first, then the carrier passes to one or walks it up
        if (myBall && carrier && ready.includes(carrier) && !stalling) {
            const r = this.ballPlan(s, carrier, standing.filter(p => can(p.id, 'move')), can);
            if (r?.kind === 'run') {
                this.escort = r.escort ? { ...r.escort, turn: this.planTurn } : null;
                return go(carrier.id, 'move', { kind: 'move', to: r.to, why: 'run' });
            }
            // he takes it on from there (his own run, worked out again once he has it)
            if (r) this.takeOn = { id: r.to, turn: this.planTurn, min: this.runThreshold(Math.abs(carrier.at!.y - goalRow)) };
            if (r?.kind === 'handoff') return go(carrier.id, 'handoff', { kind: 'handoff', to: r.to, via: r.via });
            if (r?.kind === 'pass') return go(carrier.id, 'pass', { kind: 'pass', to: r.at });
        }
        if (myBall && carrier && !stalling) {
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
            const boxed = !to || markers(s, carrier.at!, other(me)).length > 0;
            const fwd = boxed ? this.passForward(s, carrier, acts) : null;
            if (fwd) return go(carrier.id, 'pass', { kind: 'pass', to: fwd });
            if (to) return go(carrier.id, 'move', { kind: 'move', to, why: 'advance' });
        }

        // 6. support: cage the carrier, mark theirs, or swarm a loose ball (no dodging about)
        const runners = myBall && carrier && !stalling ? new Set(this.receivers(s, carrier).map(r => r.id)) : new Set<string>();
        if (myBall && carrier?.at) {
            const free = standing.filter(p => p.id !== carrier.id && !runners.has(p.id) && p.id !== blitzer && can(p.id, 'move') && markers(s, p.at!, other(me)).length === 0);
            const fill = this.cageFill(s, carrier, free);
            if (fill) return go(fill.player, 'move', { kind: 'move', to: fill.to, why: 'cage' });
        }
        // 6a. the ball has moved and the cage is set: now the blitz
        if (deferBlitz && !(carrier && ready.includes(carrier) && can(carrier.id, 'move') && !stalling && (plan || this.carrierAdvance(s, carrier)))) {
            const b = blitz(); if (b) return b;
        }
        const supporters = this.supportOrder(s, standing, carrier)
            .filter(p => p.id !== carrier?.id && !runners.has(p.id) && can(p.id, 'move') && markers(s, p.at!, other(me)).length === 0);   // marked: he blocks or stays
        if (carrier?.at && !myBall) {
            // their carrier: mark him first, then a safety deep enough to catch a breakaway, then the rest
            for (const p of supporters) {
                const to = this.supportSquare(s, p, carrier);
                if (to && adjacent(to, carrier.at)) return go(p.id, 'move', { kind: 'move', to, why: 'support' });
            }
            const sf = this.screenMove(s, carrier, supporters) ?? this.safetyMove(s, carrier, supporters);
            if (sf) return go(sf.player, 'move', { kind: 'move', to: sf.to, why: 'safety' });
        }
        // 6b. a dirty team, or one with a Bribe in hand, puts the boot in before the rest of the support moves
        //     (otherwise everybody has moved by step 8): never with a player the cage needs
        if (!s.used.foul && (this.st.foulAppetite >= 0.35 || (s.bribes?.[me] ?? 0) > 0)) {
            const f = this.foulOption(s, ready.filter(p => p.id !== carrier?.id && p.state === 'standing' && can(p.id, 'foul') && !keep.has(p.id)
                && !(myBall && this.inCage(p, carrier))));
            if (f) return go(f.att, 'foul', { kind: 'foul', target: f.def, via: f.via });
        }
        for (const p of supporters) {
            const to = this.supportSquare(s, p, carrier);
            if (to) return go(p.id, 'move', { kind: 'move', to, why: 'support' });
        }

        // 7. risky blocks, now that nothing else depends on this turn
        const risky = blocks.filter(b => b.odds.pDefDown > b.odds.pAttDown + this.st.riskyMargin && b.score > 0
            && !(myBall && !lastTurn && this.inCage(s.players[b.att]!, carrier) && !(carrierMarked && b.freesCarrier))).sort((a, b) => b.score - a.score)[0];
        if (risky) return go(risky.att, 'block', { kind: 'block', target: risky.def });

        // 8. a foul, if it's worth the risk of the referee seeing it
        if (!s.used.foul) {
            const f = this.foulOption(s, ready.filter(p => p.id !== carrier?.id && p.state === 'standing' && can(p.id, 'foul')));
            if (f) return go(f.att, 'foul', { kind: 'foul', target: f.def, via: f.via });
        }

        // 9. stand up whoever is lying down
        const prone = ready.find(p => p.state === 'prone' && can(p.id, 'move'));
        if (prone) return go(prone.id, 'move', { kind: 'stand' });

        return by('endTurn')[0] ?? this.fallback(acts, by);
    }

    /** Set up in the kernel's default formation (the same Kicking / Receiving formation a coach gets from the button), then done. */
    private setup(s: MatchState, f: Extract<MatchState['stack'][number], { kind: 'setup' }>, acts: Action[], by: <T extends Action['t']>(t: T) => Act<T>[]): Action {
        const done = by('setupDone')[0];
        if (f.mode !== 'setup') return done ?? acts[0]!;            // Solid / Alert Defence, Quick Snap: stand pat
        if (!this.formed) { this.formed = true; return by('setupAuto')[0] ?? done ?? acts[0]!; }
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
        const caughtCost = pArgue * 0.3 + (1 - pArgue) * (1 - pBribe) * 0.9;
        for (const a of foulers) {
            const key = a.st >= 5 || has(a, 'Catch') || has(a, 'Sure Hands') || a.ma >= 8;
            const free = this.sit.lastTurn && this.sit.half === 2;      // a sending-off on the game's last turn costs nothing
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
                    const ev = pBreak * ko * 1.5 - pCaught * caughtCost;
                    if (!best || ev > best.ev) best = { att: a.id, def: d.id, via: o.to, ev };
                }
            }
        }
        // a dirty team fouls on even odds; a clean one wants an assist or two first
        return best && best.ev > 0.12 - 0.15 * this.st.foulAppetite ? best : null;
    }

    private blockOptions(s: MatchState, attackers: Player[]) {
        const out: { att: string; def: string; odds: ReturnType<typeof blockOdds>; score: number; freesCarrier: boolean }[] = [];
        for (const a of attackers) {
            for (const d of this.theirs(s)) {
                if (d.state !== 'standing' || !adjacent(a.at!, d.at!)) continue;
                const { n, chooser } = blockDice(s, a.id, d.id);
                const odds = blockOdds(a, d, n, chooser, s.ball.carrier);
                // one of theirs marking our carrier: knock him down or push him off and the carrier can move on
                const c = s.ball.carrier ? s.players[s.ball.carrier] : null;
                const freesCarrier = !!c?.at && c.team === this.me && !c.acted && adjacent(c.at, d.at!);
                const onCage = !!c?.at && c.team === this.me && this.mine(s).some(m => this.inCage(m, c) && adjacent(m.at!, d.at!));
                out.push({ att: a.id, def: d.id, odds, score: odds.ev + (s.ball.carrier === d.id ? 1 : 0) + (freesCarrier ? 0.8 : 0) + (onCage ? 0.4 : 0), freesCarrier });
            }
        }
        return out;
    }

    /**
     * A block that isn't safe yet but would be with one more assist, and a team-mate who can walk to a square next to
     * the defender (no dodge, no rush) where his assist counts. The best such pair; null if none.
     */
    private assistMove(s: MatchState, attackers: Player[], movers: Player[]): { player: string; to: Sq } | null {
        let best: { player: string; to: Sq; v: number } | null = null;
        const safe = (o: ReturnType<typeof blockOdds>) => o.pAttDown <= this.st.safeAttDown && o.pDefDown > this.st.safeDefDown;
        for (const a of attackers) {
            for (const d of this.theirs(s)) {
                if (d.state !== 'standing' || !adjacent(a.at!, d.at!)) continue;
                const now = blockDice(s, a.id, d.id);
                if (safe(blockOdds(a, d, now.n, now.chooser, s.ball.carrier))) continue;      // already safe: no help needed
                for (const m of movers) {
                    if (m.id === a.id) continue;
                    const opts = this.opts(s, m.id);
                    for (const [dx, dy] of [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]] as const) {
                        const q = { x: d.at!.x + dx, y: d.at!.y + dy };
                        const r = opts[sqKey(q)];
                        if (!r || r.rolls.length || r.rush || playerAt(s, q)) continue;
                        const hyp: MatchState = { ...s, players: { ...s.players, [m.id]: { ...m, at: q } } };
                        const dice = blockDice(hyp, a.id, d.id);
                        const odds = blockOdds(a, d, dice.n, dice.chooser, s.ball.carrier);
                        if (!safe(odds)) continue;
                        const v = odds.ev + (s.ball.carrier === d.id ? 1 : 0) - r.path.length * 0.02 - this.crowdRisk(s, q) * 0.3;
                        if (!best || v > best.v) best = { player: m.id, to: q, v };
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
                    const pRush = o.path.length + 1 > a.ma ? 5 / 6 : 1;
                    const moved: MatchState = { ...s, players: { ...s.players, [a.id]: { ...a, at: o.to } } };
                    const { n, chooser } = blockDice(moved, a.id, d.id);
                    const odds = blockOdds(a, d, n, chooser, s.ball.carrier);
                    const pGet = o.pReroll * pRush;
                    const isCarrier = carrier?.id === d.id;
                    const ours = s.ball.carrier ? s.players[s.ball.carrier] : null;
                    const freesCarrier = !!ours?.at && ours.team === this.me && !ours.acted && adjacent(ours.at, d.at!);
                    const score = pGet * ((1 - odds.pAttDown) + odds.pDefDown + (isCarrier ? odds.pDefDown * 1.5 : 0) + (freesCarrier ? odds.pDefDown * 0.6 : 0)) - (1 - pGet) * 0.5;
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

    /** A pass from where the carrier stands to a teammate who hasn't acted and can then run it in. */
    private passToScore(s: MatchState, carrier: Player, acts: Action[]) {
        if (s.used.pass || carrier.pa === null || !this.canActivate(acts, carrier.id, 'pass')) return null;
        const goalRow = endZoneRow(s, this.me);
        let best: { to: Sq; p: number } | null = null;
        for (const t of this.mine(s)) {
            if (t.id === carrier.id || t.state !== 'standing' || t.acted || !t.at) continue;
            const already = t.at.y === goalRow;
            const pScore = already ? 1 : Math.max(0, ...Object.values(this.opts(s, t.id)).filter(o => o.to.y === goalRow).map(o => o.p));
            if (pScore === 0) continue;
            const pp = passPreview(s, carrier.id, t.at);
            if (pp.receiver !== t.id || pp.dist > 9) continue;
            const p = pp.pAccurateReroll * (pp.pCatch ?? 0) * pScore * (pp.interceptors.length ? 0.7 : 1);
            if (!best || p > best.p) best = { to: t.at, p };
        }
        return best;
    }

    /** When the carrier is boxed in: a pass of up to Short range to an unmarked team-mate at least 4 rows further on, if it's likely to be caught. */
    private passForward(s: MatchState, c: Player, acts: Action[]): Sq | null {
        if (s.used.pass || c.pa === null || !this.canActivate(acts, c.id, 'pass')) return null;
        const goalRow = endZoneRow(s, this.me);
        const ahead = (q: Sq) => Math.abs(c.at!.y - goalRow) - Math.abs(q.y - goalRow);
        let best: { to: Sq; v: number } | null = null;
        for (const t of this.mine(s)) {
            if (t.id === c.id || t.state !== 'standing' || !t.at || t.distracted) continue;
            if (ahead(t.at) < 3 || markers(s, t.at, other(this.me)).length > 0) continue;
            const pp = passPreview(s, c.id, t.at);
            if (pp.receiver !== t.id || pp.dist > 6) continue;
            const p = pp.pAccurateReroll * (pp.pCatch ?? 0) * (pp.interceptors.length ? 0.6 : 1);
            if (p < this.st.passForwardMin) continue;
            const v = p * (1 + ahead(t.at) / 10);
            if (!best || v > best.v) best = { to: t.at, v };
        }
        return best?.to ?? null;
    }

    /** A safe square further up the pitch, better still next to teammates and away from tackle zones. */
    private carrierAdvance(s: MatchState, c: Player): Sq | null {
        const goalRow = endZoneRow(s, this.me);
        const here = c.at!;
        const score = (q: Sq) => {
            const progress = Math.abs(here.y - goalRow) - Math.abs(q.y - goalRow);
            const friends = this.mine(s).filter(p => p.id !== c.id && p.state === 'standing' && adjacent(p.at!, q)).length;
            const foes = this.theirs(s).filter(p => p.state === 'standing' && dist(p.at!, q) <= 2).length;
            // corners that would end next to one of theirs: he pushes the corner off and the carrier is open
            const touching = CORNERS.filter(([dx, dy]) => { const k = { x: q.x + dx, y: q.y + dy }; return onPitch(s, k) && markers(s, k, other(this.me), c.id).length > 0; }).length;
            // early in the half the cage keeps to the middle, so they must guard both flanks
            const centre = s.turn[this.me] <= 4 ? Math.abs(q.x - (rulesOf(s).cols - 1) / 2) * 0.15 : 0;
            return progress + friends * 0.4 - foes * 0.6 - touching * 0.4 - centre - markers(s, q, other(this.me), c.id).length * 2 - this.crowdRisk(s, q) * 2;
        };
        const now = score(here);
        let best: { to: Sq; v: number } | null = null;
        const stall = this.shouldStall(s, c);
        // marked, he isn't safe where he stands either: a likely dodge out (with the re-roll) beats waiting to be hit
        const marked = markers(s, here, other(this.me)).length > 0;
        for (const o of Object.values(this.opts(s, c.id))) {
            if ((marked ? o.pReroll < this.st.carrierSafe - 0.1 : o.p < this.st.carrierSafe) || (stall && o.to.y === goalRow)) continue;
            const v = score(o.to);
            if (!best || v > best.v) best = { to: o.to, v };
        }
        return best && best.v > now + 0.3 ? best.to : null;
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
        return [...players].sort((a, b) => dist(a.at!, focus) - dist(b.at!, focus));
    }

    /** Where a free player is most useful: by our carrier, on theirs, or by a loose ball. Safe routes only. */
    private supportSquare(s: MatchState, p: Player, carrier: Player | null): Sq | null {
        const me = this.me, goalRow = endZoneRow(s, me), ourRow = endZoneRow(s, other(me));
        const opts = Object.values(this.opts(s, p.id)).filter(o => o.p >= this.st.supportSafe && !playerAt(s, o.to));
        if (!opts.length) return null;
        let value: (q: Sq) => number;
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
                    - markers(s, q, other(me)).length * (0.8 + this.st.contactAvoid) - this.crowdRisk(s, q);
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
            value = q => -dist(q, b) * 1.2 - markers(s, q, other(me)).length * (0.5 + this.st.contactAvoid * 0.5) - this.crowdRisk(s, q) * 0.5;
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

    // ── stopping their breakaways ────────────────────────────────────────

    /** Their carrier's best chance of scoring on his next turn, through our tackle zones as they stand in s. */
    private tdThreat(s: MatchState, c: Player): { p: number; routes: MoveOption[] } {
        const goal = endZoneRow(s, other(this.me));
        // as it will be at the start of his turn: a fresh move, and his team's re-roll to hand
        const them = other(this.me);
        const fresh: MatchState = { ...s, active: them, rerollUsed: { ...s.rerollUsed, [them]: false }, players: { ...s.players, [c.id]: { ...c, moveUsed: 0, usedThisTurn: [] } } };
        const routes = Object.values(moveOptions(fresh, c.id)).filter(o => o.to.y === goal).sort((a, b) => b.pReroll - a.pReroll);
        return { p: routes[0]?.pReroll ?? 0, routes };
    }

    /**
     * When their carrier could run it in on his next turn: put a free player across his way (on his best routes or next
     * to them, so he has to dodge or go round), on the square that cuts his chance the most.
     */
    private screenMove(s: MatchState, c: Player, free: Player[]): { player: string; to: Sq } | null {
        if (!c.at || c.state !== 'standing') return null;
        const now = this.tdThreat(s, c);
        if (now.p < 0.25) return null;
        const path: Sq[] = [];
        for (const r of now.routes.slice(0, 3)) for (const q of r.path) if (!path.some(x => sqEq(x, q))) path.push(q);
        // squares we can reach, by how much of his way they sit on or next to
        const cand = new Map<string, { q: Sq; player: Player; len: number; h: number }>();
        for (const f of free) {
            if (adjacent(f.at!, c.at)) continue;                           // marking him already
            for (const o of Object.values(this.opts(s, f.id))) {
                if (o.p < this.st.supportSafe || playerAt(s, o.to)) continue;
                const h = (path.some(x => sqEq(x, o.to)) ? 2 : 0) + path.filter(x => adjacent(x, o.to)).length;
                if (!h) continue;
                const k = sqKey(o.to), had = cand.get(k);
                if (!had || o.path.length < had.len) cand.set(k, { q: o.to, player: f, len: o.path.length, h });
            }
        }
        let best: { player: string; to: Sq; cut: number } | null = null;
        for (const c2 of [...cand.values()].sort((a, b) => b.h - a.h).slice(0, 10)) {
            const hyp: MatchState = { ...s, players: { ...s.players, [c2.player.id]: { ...c2.player, at: c2.q } } };
            const cut = now.p - this.tdThreat(hyp, c).p - c2.len * 0.002;
            if (!best || cut > best.cut) best = { player: c2.player.id, to: c2.q, cut };
        }
        return best && best.cut >= 0.1 ? best : null;
    }

    /**
     * The squares their carrier could run to on his turn and walk in from on the next (their breakaway), each weighted
     * by how easily he gets there, and how well we cover them: a square is covered when one of ours could get next to it
     * and blitz him there (his MA, the rushes he needs; one we expect to be marked only if he dodges away). Moves one free
     * player to the square that covers the most of what's open, when enough of it is.
     */
    private safetyMove(s: MatchState, c: Player, free: Player[]): { player: string; to: Sq } | null {
        if (!c.at || (c.state !== 'standing' && c.state !== 'prone')) return null;
        const R = rulesOf(s), theirGoal = endZoneRow(s, other(this.me));
        const ma = c.ma - (c.state === 'prone' ? 3 : 0);
        // getting out of our tackle zones first: a dodge
        const tied = markers(s, c.at, this.me).length;
        const out = tied ? (() => { const d = rollChance(c.ag, 0); return has(c, 'Dodge') ? d + (1 - d) * d : d; })() : 1;
        const land: { q: Sq; w: number }[] = [];
        for (let x = 0; x < R.cols; x++) for (let y = 0; y < R.rows; y++) {
            const q = { x, y }, d = dist(c.at, q), rows = Math.abs(y - theirGoal);
            if (rows === 0 || rows > c.ma || d > ma + 2 || d === 0) continue;
            if (markers(s, q, this.me).length) continue;                  // ends next to one of ours: he's caught anyway
            land.push({ q, w: (d <= ma ? 1 : d === ma + 1 ? 5 / 6 : 25 / 36) * out });
        }
        const total = land.reduce((a, l) => a + l.w, 0);
        if (total === 0) return null;
        const ours = this.mine(s).filter(m => m.state === 'standing' && m.at);
        const coverBy = (m: Player, at: Sq, q: Sq) => {
            const need = dist(at, q) - 1;
            const p = need <= m.ma ? 1 : need <= m.ma + 1 ? 5 / 6 : need <= m.ma + 2 ? 25 / 36 : 0;
            return p * (markers(s, at, other(this.me)).length ? 0.66 : 1);
        };
        const open = (moved: Player | null, to: Sq | null) => land.reduce((a, l) => {
            let cov = 0;
            for (const m of ours) cov = Math.max(cov, coverBy(m, m === moved ? to! : m.at!, l.q));
            return a + l.w * (1 - cov);
        }, 0);
        const base = open(null, null);
        if (base / total < 0.2) return null;                              // already covered well enough
        let best: { player: string; to: Sq; gain: number } | null = null;
        for (const f of free) {
            if (c.at && adjacent(f.at!, c.at)) continue;                   // he's marking their carrier: stay
            for (const o of Object.values(this.opts(s, f.id))) {
                if (o.p < this.st.supportSafe || playerAt(s, o.to)) continue;
                const gain = base - open(f, o.to) - o.path.length * 0.01 - this.crowdRisk(s, o.to) * 0.05 * total;
                if (!best || gain > best.gain) best = { player: f.id, to: o.to, gain };
            }
        }
        return best && best.gain / total >= 0.15 ? best : null;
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
        const plan = this.bestBallPlan(s, c, free, can);
        this.planFor = s; this.planKey = key; this.planCache = plan;
        return plan;
    }

    private bestBallPlan(s: MatchState, c: Player, free: Player[], can: (id: string, as: Act<'activate'>['as']) => boolean): BallPlan | null {
        if (!c.at || this.sit.turnsLeft < 2) return null;
        const goalRow = endZoneRow(s, this.me);
        const rowsNow = Math.abs(c.at.y - goalRow);
        // the team-mate we just gave it to, to take it on: the bar the hand-off or pass cleared still holds, and staying put counts
        const given = this.takeOn && this.takeOn.id === c.id && this.takeOn.turn === this.planTurn ? this.takeOn : null;
        const min = given ? Math.min(given.min, this.runThreshold(rowsNow)) : this.runThreshold(rowsNow);
        if (min >= 1) return null;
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
        const runners = new Set(this.receivers(s, carrier).map(r => r.id));
        const free = standing.filter(p => p.id !== carrier.id && !runners.has(p.id) && !this.hitter(p) && can(p.id, 'move') && markers(s, p.at!, other(this.me)).length === 0);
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
        if (sit.half === 2 && sit.lead <= -2) return false;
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

    private continueActivation(s: MatchState, f: ActivationFrame, acts: Action[], by: <T extends Action['t']>(t: T) => Act<T>[]): Action {
        const p = s.players[f.playerId]!;
        let goal = this.plans.get(p.id);
        const stepTo = (to: Sq): Action | null => {
            if (sqEq(p.at, to)) return null;
            const o = this.opts(s, p.id)[sqKey(to)];
            const next = o?.path[0];
            return next ? acts.find(a => a.t === 'step' && sqEq(a.to, next)) ?? null : null;
        };
        // picked up the ball on the way: now he's the carrier
        if (s.ball.carrier === p.id && goal?.kind === 'move' && goal.why === 'pickup') {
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
                if (f.blockDone) return by('endActivation')[0] ?? this.fallback(acts, by);
                return this.strike(s, p, goal.target, acts) ?? by('endActivation')[0] ?? this.fallback(acts, by);
            }
            case 'blitz': {
                if (f.blockDone) {
                    // moves left after the hit: into an open corner of our carrier's cage
                    const to = p.state === 'standing' ? this.cageAfterBlitz(s, p) : null;
                    if (to) { this.plans.set(p.id, { kind: 'move', to, why: 'cage' }); return stepTo(to) ?? by('endActivation')[0] ?? this.fallback(acts, by); }
                    return by('endActivation')[0] ?? this.fallback(acts, by);
                }
                const tgt = s.players[goal.target];
                if (tgt?.at && adjacent(p.at!, tgt.at)) {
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
