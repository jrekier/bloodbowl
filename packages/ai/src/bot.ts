// A computer coach. Scripted, after botbowl's "Scripted Bots" tutorials: at the
// start of each activation it works down a priority list (stand up, score, safe
// blocks, pick up the ball, blitz, cage, support, risky blocks, stand up the
// rest, end turn) and picks the first thing worth doing, using the same planner
// the UI shows to humans (safest routes with odds, block dice, pass odds).
//
// It decides only from what a coach can see (viewFor: no dice to come), and keeps
// just a small plan per player for the current turn, so it can resume anywhere.

import {
    adjacent, awaiting, blockDice, endZoneRow, has, legalActions, markers, moveOptions, other, passPreview, playerAt,
    onPitch, rollChance, rulesOf, sqEq, sqKey,
    type Action, type ActivationFrame, type BlockFrame, type Coach, type MatchState, type MoveOption, type Player, type PushFrame,
    type RollFrame, type Sq,
} from '@bb/rules';
import { blockOdds, faceValue } from './odds.js';
import { playbookFor, roleScore, type Playbook, type Style } from './playbook.js';

type Goal =
    | { kind: 'move'; to: Sq; why: string }
    | { kind: 'block'; target: string }
    | { kind: 'blitz'; target: string; via: Sq }
    | { kind: 'handoff'; to: string; via: Sq }
    | { kind: 'pass'; to: Sq }
    | { kind: 'foul'; target: string; via: Sq }
    | { kind: 'stand' };

const dist = (a: Sq, b: Sq) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
type Act<T extends Action['t']> = Extract<Action, { t: T }>;

export class Bot {
    private plans = new Map<string, Goal>();
    /** Routes for this decision only (the state doesn't change while we think). */
    private routes = new Map<string, Record<string, MoveOption>>();
    private routesFor: MatchState | null = null;
    private opts(s: MatchState, id: string): Record<string, MoveOption> {
        if (this.routesFor !== s) { this.routes.clear(); this.routesFor = s; }
        let o = this.routes.get(id);
        if (!o) { o = moveOptions(s, id); this.routes.set(id, o); }
        return o;
    }
    private planTurn = '';
    private r: number;

    private pb: Playbook | null = null;
    private setupMoves = 0;

    constructor(readonly me: Coach, seed = 1, private overrides: Parameters<typeof playbookFor>[2] = {}) { this.r = (seed >>> 0) || 1; }

    /** The playbook in use (picked from the team's make-up and the opponent's on first sight). */
    playbook(s: MatchState): Playbook { return (this.pb ??= playbookFor(s, this.me, this.overrides)); }
    private get st(): Style { return this.pb!.style; }

    private rnd() { this.r = (Math.imul(this.r, 1664525) + 1013904223) >>> 0; return this.r / 2 ** 32; }

    /** The action to take now. Call only when awaiting(state).coach is this bot's side. */
    decide(s: MatchState): Action {
        const acts = legalActions(s, this.me);
        if (acts.length === 0) throw new Error('Bot asked to act with nothing legal');
        if (acts.length === 1) return acts[0]!;
        this.playbook(s);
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
        const lateInHalf = s.turn[me] >= 5;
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
        const lastTurn = s.turn[me] >= 6;
        const can = (id: string, as: Act<'activate'>['as']) => this.canActivate(acts, id, as);
        const go = (id: string, as: Act<'activate'>['as'], goal: Goal): Action => { this.plans.set(id, goal); return { t: 'activate', player: id, as }; };
        const ready = this.mine(s).filter(p => by('activate').some(a => a.player === p.id));
        const standing = ready.filter(p => p.state === 'standing');
        const carrier = s.ball.carrier ? s.players[s.ball.carrier]! : null;
        const myBall = carrier?.team === me;

        // 1. the ball carrier: score, hand off to someone who can, or a safe step forward (if it's worth it)
        if (myBall && carrier && ready.includes(carrier) && can(carrier.id, 'move')) {
            const opts = this.opts(s, carrier.id);
            const tds = Object.values(opts).filter(o => o.to.y === goalRow);
            const bestTd = tds.reduce<MoveOption | null>((b, o) => (!b || o.pReroll > b.pReroll ? o : b), null);
            if (bestTd && (bestTd.pReroll >= this.st.scoreMin || (lastTurn && bestTd.pReroll > 0))) return go(carrier.id, 'move', { kind: 'move', to: bestTd.to, why: 'score' });
            const ho = this.handoffToScore(s, carrier, opts, acts);
            if (ho && (ho.p >= this.st.handoffMin || (lastTurn && ho.p > (bestTd?.pReroll ?? 0)))) return go(carrier.id, 'handoff', { kind: 'handoff', to: ho.to, via: ho.via });
            const pa = this.passToScore(s, carrier, acts);
            if (pa && (pa.p >= this.st.passScoreMin || (lastTurn && pa.p > Math.max(bestTd?.pReroll ?? 0, ho?.p ?? 0)))) return go(carrier.id, 'pass', { kind: 'pass', to: pa.to });
            if (lastTurn && bestTd) return go(carrier.id, 'move', { kind: 'move', to: bestTd.to, why: 'hail mary' });
        }

        // 2. safe blocks (by anyone but the carrier): we stay up, they might not
        const blocks = this.blockOptions(s, standing.filter(p => p.id !== carrier?.id && can(p.id, 'block')));
        const safe = blocks.filter(b => b.odds.pAttDown <= this.st.safeAttDown && b.odds.pDefDown > this.st.safeDefDown).sort((a, b) => b.score - a.score)[0];
        if (safe) return go(safe.att, 'block', { kind: 'block', target: safe.def });

        // 3. a loose ball: the surest pair of hands goes for it
        if (!carrier && s.ball.at) {
            let best: { id: string; p: number } | null = null;
            for (const p of ready) {
                if (!can(p.id, 'move')) continue;
                const o = this.opts(s, p.id)[sqKey(s.ball.at)];
                if (o && (!best || o.pReroll > best.p)) best = { id: p.id, p: o.pReroll };
            }
            if (best && best.p >= this.st.pickupMin) return go(best.id, 'move', { kind: 'move', to: s.ball.at, why: 'pickup' });
        }

        // 4. blitz: their carrier above all
        if (!s.used.blitz) {
            const bl = this.blitzOptions(s, standing.filter(p => p.id !== carrier?.id && can(p.id, 'blitz')), carrier);
            if (bl && bl.score >= this.st.blitzMin) return go(bl.att, 'blitz', { kind: 'blitz', target: bl.def, via: bl.via });
        }

        // 5. with the ball: receivers run into space first, then the carrier passes to one or walks it up
        if (myBall && carrier) {
            for (const r of this.receivers(s, carrier)) {
                if (!ready.includes(r) || !can(r.id, 'move') || markers(s, r.at!, other(me)).length) continue;
                const to = this.receiverSquare(s, r, carrier);
                if (to) return go(r.id, 'move', { kind: 'move', to, why: 'receiver' });
            }
        }
        if (myBall && carrier && ready.includes(carrier)) {
            const fwd = this.passForward(s, carrier, acts);
            if (fwd) return go(carrier.id, 'pass', { kind: 'pass', to: fwd });
            if (can(carrier.id, 'move')) {
                const to = this.carrierAdvance(s, carrier);
                if (to) return go(carrier.id, 'move', { kind: 'move', to, why: 'advance' });
            }
        }

        // 6. support: cage the carrier, mark theirs, or swarm a loose ball (no dodging about)
        const runners = myBall && carrier ? new Set(this.receivers(s, carrier).map(r => r.id)) : new Set<string>();
        for (const p of this.supportOrder(s, standing, carrier)) {
            if (p.id === carrier?.id || runners.has(p.id) || !can(p.id, 'move')) continue;
            if (markers(s, p.at!, other(me)).length > 0) continue;          // marked: he blocks or stays
            const to = this.supportSquare(s, p, carrier);
            if (to) return go(p.id, 'move', { kind: 'move', to, why: 'support' });
        }

        // 7. risky blocks, now that nothing else depends on this turn
        const risky = blocks.filter(b => b.odds.pDefDown > b.odds.pAttDown + this.st.riskyMargin && b.score > 0).sort((a, b) => b.score - a.score)[0];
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

    /** Place the team in the playbook's formation (attack when receiving, defence when kicking), then done. */
    private setup(s: MatchState, f: Extract<MatchState['stack'][number], { kind: 'setup' }>, acts: Action[], by: <T extends Action['t']>(t: T) => Act<T>[]): Action {
        const done = by('setupDone')[0];
        if (f.mode !== 'setup') return done ?? acts[0]!;            // Solid Defence / Quick Snap: stand pat
        const want = this.formation(s);
        if (!want || this.setupMoves > 40) { this.setupMoves = 0; return done ?? by('setupAuto')[0] ?? acts[0]!; }
        // bench whoever isn't in the plan, then put each planned player on his square
        for (const p of Object.values(s.players)) {
            if (p.team !== this.me || !p.at || want.has(p.id)) continue;
            const a = acts.find(x => x.t === 'setupMove' && x.player === p.id && x.to === null);
            if (a) { this.setupMoves++; return a; }
        }
        for (const [id, to] of want) {
            if (sqEq(s.players[id]!.at, to)) continue;
            const a = acts.find(x => x.t === 'setupMove' && x.player === id && x.to && sqEq(x.to, to));
            if (a) { this.setupMoves++; return a; }
        }
        this.setupMoves = 0;
        return done ?? by('setupAuto')[0] ?? acts[0]!;
    }

    /** Who stands where: the formation's slots filled greedily, the line first, by how well each player suits the role. */
    private formation(s: MatchState): Map<string, Sq> | null {
        if (rulesOf(s).id === 'bb11') return null;              // Classic: the kernel's role-aware default formation
        const receiving = s.kicker !== this.me;
        const slots = receiving ? this.pb!.attack : this.pb!.defence;
        const pool = Object.values(s.players).filter(p => p.team === this.me && p.state !== 'ko' && p.state !== 'cas' && p.state !== 'sentOff');
        if (pool.length < 3) return null;
        const los = this.me === 'home' ? 13 : 6, back = this.me === 'home' ? 1 : -1;
        const order = [...slots].sort((a, b) => (a.role === 'line' ? 0 : a.role === 'handler' ? 1 : 2) - (b.role === 'line' ? 0 : b.role === 'handler' ? 1 : 2));
        const used = new Set<string>();
        const out = new Map<string, Sq>();
        for (const slot of order.slice(0, Math.min(7, pool.length))) {
            const cand = pool.filter(p => !used.has(p.id)).sort((a, b) => roleScore(b, slot.role) - roleScore(a, slot.role))[0];
            if (!cand) break;
            used.add(cand.id);
            out.set(cand.id, { x: slot.x, y: los + back * slot.d });
        }
        return out;
    }

    /** A foul on a man on the ground, if the odds of hurting him beat the odds of being sent off. */
    private foulOption(s: MatchState, foulers: Player[]) {
        if (this.st.foulAppetite <= 0) return null;
        let best: { att: string; def: string; via: Sq; ev: number } | null = null;
        const ko = 15 / 36;                                          // broken armour takes him off (KO or worse) about 42% of the time
        for (const a of foulers) {
            const key = a.st >= 5 || has(a, 'Catch') || has(a, 'Sure Hands') || a.ma >= 8;
            if (key && !has(a, 'Dirty Player')) continue;            // don't risk the stars
            const here: MoveOption = { to: a.at!, path: [], rolls: [], p: 1, pReroll: 1, rush: false, marked: false };
            for (const d of this.theirs(s)) {
                if (d.state !== 'prone' && d.state !== 'stunned') continue;
                for (const o of [here, ...Object.values(this.opts(s, a.id))]) {
                    if (!adjacent(o.to, d.at!) || o.p < this.st.supportSafe) continue;
                    const helpers = this.mine(s).filter(m => m.id !== a.id && m.state === 'standing' && adjacent(m.at!, d.at!) && markers(s, m.at!, other(this.me)).length === 0).length;
                    const foes = this.theirs(s).filter(e => e.id !== d.id && e.state === 'standing' && adjacent(e.at!, o.to)).length;
                    const mod = helpers - foes + (has(a, 'Dirty Player') ? 1 : 0);
                    const pBreak = twoD6AtLeast(d.av - mod);
                    const ev = pBreak * ko * 1.5 - (1 / 6) * 0.9;
                    if (!best || ev > best.ev) best = { att: a.id, def: d.id, via: o.to, ev };
                }
            }
        }
        // a dirty team fouls on even odds; a clean one wants an assist or two first
        return best && best.ev > 0.12 - 0.15 * this.st.foulAppetite ? best : null;
    }

    private blockOptions(s: MatchState, attackers: Player[]) {
        const out: { att: string; def: string; odds: ReturnType<typeof blockOdds>; score: number }[] = [];
        for (const a of attackers) {
            for (const d of this.theirs(s)) {
                if (d.state !== 'standing' || !adjacent(a.at!, d.at!)) continue;
                const { n, chooser } = blockDice(s, a.id, d.id);
                const odds = blockOdds(a, d, n, chooser, s.ball.carrier);
                out.push({ att: a.id, def: d.id, odds, score: odds.ev + (s.ball.carrier === d.id ? 1 : 0) });
            }
        }
        return out;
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
                    const score = pGet * ((1 - odds.pAttDown) + odds.pDefDown + (isCarrier ? odds.pDefDown * 1.5 : 0)) - (1 - pGet) * 0.5;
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
            return progress + friends * 0.4 - foes * 0.6 - markers(s, q, other(this.me), c.id).length * 2 - this.crowdRisk(s, q) * 2;
        };
        const now = score(here);
        let best: { to: Sq; v: number } | null = null;
        for (const o of Object.values(this.opts(s, c.id))) {
            if (o.p < this.st.carrierSafe) continue;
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
                const cage = corner ? 4.5 : d === 1 ? 0.5 : 0;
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
            const tds = Object.values(this.opts(s, p.id)).filter(o => o.to.y === endZoneRow(s, this.me) && o.pReroll >= 0.7);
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
                if (f.blockDone) return by('endActivation')[0] ?? this.fallback(acts, by);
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
