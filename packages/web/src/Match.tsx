// The match screen: turns kernel state into highlights, plans and prompts,
// and taps/clicks into kernel actions. Phone: vertical pitch + bottom sheet.
// Desktop: horizontal pitch + side panel + keyboard.

import {
    leaderReady,
    adjacent, awaiting, bestApproach, blockDice, interceptChance, legalActions, moveOptions, passDistance, passPreview, passRange,
    onPitch, playerAt, rulesOf, sqEq, sqKey, ttmPreview, MEASURE_TEXT, jumpMod, rushMod,
    type Action, type ActivationFrame, type GameEvent, type BlockFrame, type Coach, type MatchState,
    type Casualty, type MoveOption, type PassFrame, type OnTheBallFrame, type Player, type PushFrame, type RollFrame, type FollowUpFrame, type Sq, type Weather,
} from '@bb/rules';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { LogLine as LL } from './text';
import { Pitch, pitchSize, toPx, type Badge, type Overlay } from './Pitch';
import { spriteUrl } from './sprites';
import { css, kitColours, light, LOGOS, rosterPlayer, type RGB, type Roster } from './kits';
import { changes, showStat, STAT_KEYS, STAT_LABEL, type StatKey } from '@bb/shared';
import { ACT_LABEL, arrowTo, faceLabel, facing, neededLabel, pct, type LogLine } from './text';
import { inline, LogEntry, nesting } from './LogText';
import { ICONS, Wheel, type WheelItem } from './Wheel';
import { prelude } from './Prelude';
import { markPennantsSeen, Pennants, pennantsKey, pennantsSeen, pregameRolls } from './Pennants';
import { DieFace, FACE_FLAVOUR } from './BlockDie';
import { openRules, RuleChip } from './Rules';
import { nameFit, proclaim, type Proclamation, type Scar } from './decor';

/** What the match screen needs from a runner: hot-seat (local) or online (server). */
export interface Runner {
    game: { rosters: Record<Coach, Roster>; state: MatchState; lines: LL[]; news: string | null; scars: Scar[]; lastEvents: GameEvent[] } | null;
    act: (a: Action) => void;
    run: (actions: Action[]) => void;
    clearQueue: () => void;
    quit: () => void;
    /** Online: leaving only goes back to the lobby (the match waits); a seated coach may also concede. */
    online?: boolean;
    concede?: () => void;
    /** A league match: tell the commissioner something went wrong here. */
    report?: (text: string) => void;
    /** Online: where leaving goes, when not the lobby ("Game sheet" for a league game or friendly). */
    back?: string;
    /** A replay: its controls stand where a coach would be asked what to do, and the end doesn't cover the pitch. */
    replay?: ReactNode;
    /** A finished match that can be watched again: where. */
    watch?: string;
}
type HS = Runner;

function LeaveLinks({ hs, over, short }: { hs: Runner; over: boolean; short: boolean }) {
    if (!hs.online) return <span className="leave"><button className="link" onClick={() => { if (over || confirm('Abandon this match?')) hs.quit(); }}>{over ? 'Leave' : short ? 'Abandon' : 'Quit'}</button></span>;
    return (
        <span className="leave">
            <button className="link" onClick={hs.quit}>{hs.back ? (short ? 'Sheet' : `Back to the ${hs.back.toLowerCase()}`) : short ? 'Home' : 'Back home'}</button>
            {hs.concede && !over && <button className="link" onClick={() => { if (confirm('Concede? The match ends now and thy opponent takes the win.')) hs.concede!(); }}>Concede</button>}
            {hs.report && <button className="link" title="Tell the commissioner what went wrong: the move is noted for thee" onClick={() => { const t = prompt('What went wrong? The match and the move are noted for thee.'); if (t?.trim()) hs.report!(t.trim()); }} aria-label="Something’s wrong">{short ? '⚑' : 'Something’s wrong'}</button>}
        </span>
    );
}
/** Which coach(es) this browser plays: 'both' for hot-seat. */
export type Seat = Coach | 'both' | 'spectator';

interface Plan {
    label: string;
    path: Sq[];
    option: MoveOption | null;
    actions: Action[];
    targetId?: string;
    /** Blitz: the block dice from the square he ends on. */
    dice?: { n: 1 | 2 | 3; chooser: Coach };
}

function useDesktop() {
    const q = () => window.innerWidth >= 900 && window.innerWidth > window.innerHeight * 1.1;
    const [d, setD] = useState(q);
    useEffect(() => { const f = () => setD(q()); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f); }, []);
    return d;
}

function useBox<T extends HTMLElement>() {
    const ref = useRef<T>(null);
    const [box, setBox] = useState({ w: 0, h: 0 });
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;
        const ro = new ResizeObserver(([e]) => { if (e) setBox({ w: e.contentRect.width, h: e.contentRect.height }); });
        ro.observe(el);
        return () => ro.disconnect();
    }, []);
    return [ref, box] as const;
}

const ROLL_NAME: Record<string, string> = { rush: 'Rush', dodge: 'Dodge', pickup: 'Pick-up', catch: 'Catch', standUp: 'Stand up', landing: 'Landing', jump: 'Jump', tentacles: 'Tentacles hold him:' };
const BAND = { Quick: 'band0', Short: 'band1', Long: 'band2', 'Long Bomb': 'band3' } as const;

/** Debug (?debug in the address): try each weather's look on the pitch. Display only: the rules keep the weather rolled. */
const DEBUG = typeof location !== 'undefined' && new URLSearchParams(location.search).has('debug');
const WEATHERS: Weather[] = ['Perfect Conditions', 'Very Sunny', 'Pouring Rain', 'Sweltering Heat', 'Blizzard'];

export function Match({ hs, seat = 'both' }: { hs: HS; seat?: Seat }) {
    const g = hs.game!;
    const s = g.state;
    const [wxLook, setWxLook] = useState<Weather | null>(null);
    const desktop = useDesktop();
    const rosters = g.rosters;
    const colours = useMemo(() => kitColours(rosters.home, rosters.away), [rosters]);

    const w = awaiting(s);
    const top = s.stack[s.stack.length - 1];
    const legal = useMemo(() => (w ? legalActions(s, w.coach) : []), [s, w?.coach]);
    const activation = s.stack.find((f): f is ActivationFrame => f.kind === 'activation');
    const atTurn = top?.kind === 'turn';
    const atActivation = top?.kind === 'activation';

    const [selId, setSelId] = useState<string | null>(null);
    const [dest, setDest] = useState<string | null>(null);
    const [hover, setHover] = useState<string | null>(null);
    /** A player whose card is open just to look at him (any moment, either team, on the pitch or in the dugout). */
    const [peek, setPeek] = useState<string | null>(null);
    const [blitzTarget, setBlitzTarget] = useState<string | null>(null);
    const [wheelFor, setWheelFor] = useState<string | null>(null);
    const [logOpen, setLogOpen] = useState(false);
    const [benchOpen, setBenchOpen] = useState(false);
    const [aimMode, setAimMode] = useState(true);          // pass / TTM: aiming (true) or moving first (false)
    const [pogoMode, setPogoMode] = useState(false);       // Pogo: the gold squares are jumps
    const [throwTo, setThrowTo] = useState<string | null>(null);
    const [missileId, setMissileId] = useState<string | null>(null);
    const [setupSel, setSetupSel] = useState<string | null>(null);
    const [kickTo, setKickTo] = useState<string | null>(null);
    const [strike, setStrike] = useState<'block' | 'stab' | 'vomit' | 'breathe' | 'saw' | 'chomp'>('block');
    const [hail, setHail] = useState(false);          // Hail Mary Pass: aiming one
    /** The Sports-Wizard being aimed: which spell, and where (a square for a Fireball, a player's square for Zap!). */
    const [spell, setSpell] = useState<{ kind: 'fireball' | 'zap'; at: Sq | null } | null>(null);
    // The pennants: the Prayers and Desperate Measures rolled before the game, hung up once at the start (and again on request)
    const rolled = useMemo(() => pregameRolls(s), [s.extras]);   // eslint-disable-line react-hooks/exhaustive-deps
    const rolledKey = pennantsKey(s, rolled);
    const [pennantsOpen, setPennantsOpen] = useState(false);
    useEffect(() => {
        if (rolled.length && s.kicker === null && !pennantsSeen(rolledKey)) setPennantsOpen(true);
    }, [rolledKey]);   // eslint-disable-line react-hooks/exhaustive-deps
    const closePennants = useCallback(() => { markPennantsSeen(rolledKey); setPennantsOpen(false); }, [rolledKey]);
    const mineC = useCallback((c: Coach) => seat === 'both' || seat === c, [seat]);

    const clearPlan = useCallback(() => { setDest(null); setBlitzTarget(null); hs.clearQueue(); }, [hs]);
    useEffect(() => {
        if (activation) setSelId(activation.playerId); else { setDest(null); setBlitzTarget(null); }
        setAimMode(true); setThrowTo(null); setMissileId(null); setPogoMode(false); setHail(false); setStrike('block');
    }, [activation?.playerId]);
    useEffect(() => { setSelId(null); setWheelFor(null); setSpell(null); clearPlan(); }, [s.active, s.half]);   // eslint-disable-line react-hooks/exhaustive-deps

    const sel = activation?.playerId ?? selId;
    const selP: Player | undefined = sel ? s.players[sel] : undefined;
    const mine = !!(selP && w && selP.team === w.coach && mineC(w.coach) && (atTurn || atActivation));
    const activations = useMemo(() => legal.filter((a): a is Extract<Action, { t: 'activate' }> => a.t === 'activate' && a.player === sel), [legal, sel]);
    // Actions that belong to the declared action (throw, hand-off, foul, team-mate throw).
    const acting = !!activation && atActivation && activation.playerId === sel;
    const throwTargets = useMemo(() => {
        const m = new Map<string, Action>();
        for (const a of legal) {
            if (a.t === 'throw' && !!a.hail === hail) m.set(sqKey(a.to), a);
            if (a.t === 'throwMate' && a.missile === missileId) m.set(sqKey(a.to), a);
        }
        return m;
    }, [legal, missileId, hail]);
    const canHail = legal.some(a => a.t === 'throw' && a.hail);
    // A bomb just caught: its catcher must throw it on, wherever he stands (no action is declared).
    const bombAim = top?.kind === 'pass' && (top as PassFrame).phase === 'aim' ? (top as PassFrame) : null;
    const bombMine = !!bombAim && mineC(s.players[bombAim.passerId]!.team);
    const aiming = (acting && aimMode && throwTargets.size > 0) || (bombMine && throwTargets.size > 0);
    const handoffTo = useMemo(() => new Map(legal.flatMap(a => (a.t === 'handoff' ? [[a.to, a] as const] : []))), [legal]);
    const foulOn = useMemo(() => new Map(legal.flatMap(a => ((a.t === 'foul' && !!a.saw === (strike === 'saw')) || a.t === 'gaze' ? [[a.target, a] as const] : []))), [legal, strike]);
    const runTo = useMemo(() => new Map(legal.flatMap(a => (a.t === 'hitAndRun' ? [[sqKey(a.to), a] as const] : []))), [legal]);
    // Pogo, Leap, or a Jump over a player who is down: two squares in one bound
    const pogoTo = useMemo(() => new Map(legal.flatMap(a => (a.t === 'pogo' || a.t === 'jump' ? [[sqKey(a.to), a] as const] : []))), [legal]);
    // Dump-off: the squares a Quick Pass can go to before the block lands
    const dumpTo = useMemo(() => new Map(legal.flatMap(a => (a.t === 'dumpOff' && a.to ? [[sqKey(a.to), a] as const] : []))), [legal]);
    const safeTo = useMemo(() => new Map(legal.flatMap(a => (a.t === 'safeHands' ? [[sqKey(a.to), a] as const] : []))), [legal]);
    // On the Ball: which of thine may move (before a pass is thrown, or at kick-off), and where the one moving may step
    const otbWho = useMemo(() => new Map(legal.flatMap(a => (a.t === 'otb' && a.player ? [[a.player, a] as const] : []))), [legal]);
    const otbTo = useMemo(() => new Map(legal.flatMap(a => (a.t === 'otbStep' ? [[sqKey(a.to), a] as const] : []))), [legal]);
    const pogoing = acting && pogoMode && pogoTo.size > 0;
    const missiles = useMemo(() => [...new Set(legal.flatMap(a => (a.t === 'throwMate' ? [a.missile] : [])))], [legal]);

    const canPlanMove = mine && !aiming && !pogoing && (atTurn ? activations.some(a => a.as === 'move') : !!activation && activation.playerId === sel && legal.some(a => a.t === 'step'));
    const options = useMemo(() => (canPlanMove && sel ? moveOptions(s, sel) : {}), [s, sel, canPlanMove]);

    // Enemies the selected player can block right now (one tap), with the dice it would mean.
    const blockable = useMemo(() => {
        const out: Record<string, { n: number; theirs: boolean; actions: Action[] }> = {};
        if (!mine || !selP) return out;
        const add = (id: string, actions: Action[]) => {
            const d = blockDice(s, selP.id, id);
            out[id] = { n: d.n, theirs: d.chooser !== selP.team, actions };
        };
        if (atTurn && activations.some(a => a.as === 'block'))
            for (const e of Object.values(s.players))
                if (e.team !== selP.team && e.state === 'standing' && e.at && adjacent(e.at, selP.at!))
                    add(e.id, [{ t: 'activate', player: selP.id, as: 'block' }, { t: 'block', target: e.id }]);
        if (atActivation)
            for (const a of legal) {
                if (a.t !== 'block') continue;
                const alt = legal.find(x => x.t === strike && (x as { target: string }).target === a.target);
                add(a.target, [alt ?? a]);
            }
        return out;
    }, [s, mine, selP, atTurn, atActivation, activations, legal, strike]);

    // Blitz to a non-adjacent enemy: safest route to a square next to him, then the block.
    const blitzPlan = useCallback((targetId: string): Plan | null => {
        if (!selP || !mine) return null;
        const declaring = atTurn && activations.some(a => a.as === 'blitz');
        const blitzing = atActivation && activation?.as === 'blitz' && !activation.blockDone;
        if (!declaring && !blitzing) return null;
        const t = s.players[targetId];
        if (!t?.at || t.team === selP.team || t.state !== 'standing') return null;
        const opts = declaring ? moveOptions(s, selP.id) : options;
        // the best square to hit him from: odds of getting there × the block's odds from there, minus exposure
        const app = bestApproach(s, selP.id, targetId, 'blitz', opts);
        if (!app) return null;
        const best = app.option;
        return {
            label: 'Blitz', path: best.path, option: best, targetId, dice: app.dice,
            actions: [
                ...(declaring ? [{ t: 'activate', player: selP.id, as: 'blitz' } as Action] : []),
                ...best.path.map(to => ({ t: 'step', to }) as Action),
                { t: 'block', target: targetId },
            ],
        };
    }, [s, selP, mine, atTurn, atActivation, activation, activations, options]);

    // Foul a player on the ground who isn't adjacent yet: walk up to him, then put the boot in.
    const foulPlan = useCallback((targetId: string): Plan | null => {
        const gaze = activation?.as === 'gaze';
        if (!selP || !acting || (activation?.as !== 'foul' && !gaze) || activation.done) return null;
        const t = s.players[targetId];
        if (!t?.at || t.team === selP.team || (gaze ? t.state !== 'standing' : t.state !== 'prone' && t.state !== 'stunned')) return null;
        const best = bestApproach(s, selP.id, targetId, 'foul', options)?.option;
        if (!best) return null;
        return { label: gaze ? 'Gaze' : 'Foul', path: best.path, option: best, targetId, actions: [...best.path.map(to => ({ t: 'step', to }) as Action), gaze ? { t: 'gaze', target: targetId } : { t: 'foul', target: targetId, ...(strike === 'saw' ? { saw: true as const } : {}) }] };
    }, [s, selP, acting, activation, options, strike]);

    // Hand-off to a team-mate who isn't adjacent yet: walk the carrier up to him, then hand the ball over.
    const handoffPlan = useCallback((targetId: string): Plan | null => {
        if (!selP || !acting || activation?.as !== 'handoff' || activation.handedOff || s.ball.carrier !== selP.id) return null;
        const t = s.players[targetId];
        if (!t?.at || t.team !== selP.team || t.id === selP.id || t.state !== 'standing') return null;
        const best = bestApproach(s, selP.id, targetId, 'handoff', options)?.option;
        if (!best) return null;
        return { label: 'Hand-off', path: best.path, option: best, targetId, actions: [...best.path.map(to => ({ t: 'step', to }) as Action), { t: 'handoff', to: targetId }] };
    }, [s, selP, acting, activation, options]);

    const previewKey = dest ?? (desktop ? hover : null);
    const hoverEnemy = useMemo(() => {
        if (!desktop || !hover || !selP) return null;
        const [x, y] = hover.split(',').map(Number);
        const occ = playerAt(s, { x: x!, y: y! });
        return occ && occ.team !== selP.team ? occ.id : null;
    }, [desktop, hover, s, selP]);
    const hoverMate = useMemo(() => {
        if (!desktop || !hover || !selP || activation?.as !== 'handoff') return null;
        const [x, y] = hover.split(',').map(Number);
        const occ = playerAt(s, { x: x!, y: y! });
        return occ && occ.team === selP.team && occ.id !== selP.id ? occ.id : null;
    }, [desktop, hover, s, selP, activation]);
    const plan: Plan | null = useMemo(() => {
        if (aiming || wheelFor) return null;
        if (blitzTarget) return blitzPlan(blitzTarget) ?? foulPlan(blitzTarget) ?? handoffPlan(blitzTarget);
        if (hoverMate && !handoffTo.has(hoverMate)) { const hp = handoffPlan(hoverMate); if (hp) return hp; }
        if (hoverEnemy && !blockable[hoverEnemy] && !foulOn.has(hoverEnemy)) return blitzPlan(hoverEnemy) ?? foulPlan(hoverEnemy);
        if (!previewKey || !options[previewKey] || !selP) return null;
        const o = options[previewKey]!;
        return {
            label: 'Move', path: o.path, option: o,
            actions: [...(atTurn ? [{ t: 'activate', player: selP.id, as: 'move' } as Action] : []), ...o.path.map(to => ({ t: 'step', to }) as Action)],
        };
    }, [aiming, wheelFor, blitzTarget, blitzPlan, foulPlan, handoffPlan, handoffTo, hoverMate, foulOn, hoverEnemy, blockable, previewKey, options, selP, atTurn]);

    const aimKey = aiming ? (throwTo ?? (desktop ? hover : null)) : null;
    const aimAction = aimKey ? throwTargets.get(aimKey) : undefined;
    const passPrev = aimAction?.t === 'throw' && (bombAim || selP) ? passPreview(s, bombAim ? bombAim.passerId : selP!.id, aimAction.to, aimAction.hail) : null;
    const ttmPrev = aimAction?.t === 'throwMate' && selP ? ttmPreview(s, selP.id, aimAction.to) : null;
    const throwNow = useCallback(() => { if (aimAction) { hs.act(aimAction); setThrowTo(null); setHover(null); } }, [aimAction, hs]);

    const go = useCallback((p: Plan | null) => {
        if (!p) return;
        hs.run(p.actions);
        setDest(null); setBlitzTarget(null); setHover(null);
    }, [hs]);

    // Ending the turn while players can still act takes two clicks (or E twice): the first arms the
    // button for a few seconds, the second ends the turn. A double-click doesn't count as both.
    const canStillAct = (atTurn || atActivation) && w
        ? Object.values(s.players).filter(p => p.team === w.coach && p.at && !p.acted && (p.state === 'standing' || p.state === 'prone')).length : 0;
    const [armed, setArmed] = useState<number | null>(null);          // when the End turn button was armed
    useEffect(() => {
        if (armed === null) return;
        const t = window.setTimeout(() => setArmed(null), 3500);
        return () => window.clearTimeout(t);
    }, [armed]);
    useEffect(() => { setArmed(null); }, [s.active, s.half, s.turn.home, s.turn.away]);
    const endTurn = useCallback(() => {
        if (canStillAct > 0 && (armed === null || Date.now() - armed < 350)) { if (armed === null) setArmed(Date.now()); return; }
        setArmed(null); setWheelFor(null); clearPlan();
        if (atTurn) hs.act({ t: 'endTurn' });
        else if (atActivation) hs.run([{ t: 'endActivation' }, { t: 'endTurn' }]);
    }, [atTurn, atActivation, hs, clearPlan, canStillAct, armed]);
    const endLabel = armed !== null ? `Really end? ${canStillAct} still to act` : 'End turn';

    /** The action just declared can still be taken back (nothing has happened in it yet). */
    const canCancel = legal.some(a => a.t === 'cancelActivation');

    /** Secure the Ball: declare it and walk the safest route onto the ball (he stops there; the 2+ roll ends his activation). */
    const secureActions = useCallback((a: Action & { t: 'activate' }): Action[] => {
        const ball = s.ball.at;
        const o = ball ? moveOptions(s, a.player, { secure: true })[`${ball.x},${ball.y}`] : undefined;
        return [a, ...(o ? o.path.map(to => ({ t: 'step', to }) as Action) : [])];
    }, [s]);

    // ── wheel ────────────────────────────────────────────────────────────
    const wheelItems = useCallback((pid: string): WheelItem[] => {
        const items: WheelItem[] = [];
        if (atTurn) {
            for (const a of legal) {
                if (a.t !== 'activate' || a.player !== pid) continue;
                if (a.dm) {
                    // a Sevens Desperate Measure played with the action
                    const label = a.dm === 'Razzle-dazzle' ? `Razzle:|${ACT_LABEL[a.as]}` : a.dm === 'Grudge Match' ? 'Grudge|foul' : 'Set|piece';
                    items.push({ key: `dm-${a.dm}-${a.as}`, label, accent: '#E07AD8', fill: '#2A1430', icon: ICONS.special,

                        onPick: () => { setWheelFor(null); clearPlan(); hs.act(a); } });
                    continue;
                }
                // Stand a prone player up and stop there: a Move with no steps.
                if (a.as === 'move' && s.players[pid]?.state === 'prone') items.push({ key: 'stand', label: 'Stand up', accent: '#CDB27C', icon: ICONS.stand, shortcut: desktop ? 'S' : undefined, onPick: () => { setWheelFor(null); clearPlan(); hs.run([a, { t: 'endActivation' }]); } });
                if (a.as === 'block') items.push({ key: 'block', label: 'Block', accent: '#F06A4F', icon: ICONS.block, shortcut: desktop ? 'B' : undefined, onPick: () => { setWheelFor(null); hs.act(a); } });
                if (a.as === 'blitz') items.push({ key: 'blitz', label: 'Blitz', accent: '#F06A4F', icon: ICONS.blitz, shortcut: desktop ? 'Z' : undefined, onPick: () => { setWheelFor(null); hs.act(a); } });
                if (a.as === 'foul') items.push({ key: 'foul', label: 'Foul', accent: '#D2281E', fill: '#2E1512', icon: ICONS.foul, shortcut: desktop ? 'F' : undefined, onPick: () => { setWheelFor(null); hs.act(a); } });
                if (a.as === 'handoff') items.push({ key: 'handoff', label: 'Hand-off', accent: '#E0AC3A', icon: ICONS.handoff, shortcut: desktop ? 'H' : undefined, onPick: () => { setWheelFor(null); hs.act(a); } });
                if (a.as === 'pass') items.push({ key: 'pass', label: 'Pass', accent: '#E0AC3A', icon: ICONS.pass, shortcut: desktop ? 'P' : undefined, onPick: () => { setWheelFor(null); hs.act(a); } });
                if (a.as === 'bomb') items.push({ key: 'bomb', label: 'Throw|bomb', accent: '#E86A2A', fill: '#2E1A10', icon: ICONS.pass, shortcut: desktop ? 'O' : undefined, onPick: () => { setWheelFor(null); hs.act(a); } });
                if (a.as === 'secure') items.push({
                    key: 'secure', label: 'Secure|the ball', accent: '#E0AC3A', icon: ICONS.secure, shortcut: desktop ? 'G' : undefined,
                    onPick: () => { setWheelFor(null); clearPlan(); hs.run(secureActions(a)); },
                });
                if (a.as === 'punt') items.push({ key: 'punt', label: 'Punt', accent: '#E0AC3A', icon: ICONS.punt, shortcut: desktop ? 'K' : undefined, onPick: () => { setWheelFor(null); hs.act(a); } });
                if (a.as === 'gaze') items.push({ key: 'gaze', label: 'Hypnotic|gaze', accent: '#E07AD8', fill: '#2A1430', icon: ICONS.special, shortcut: desktop ? 'V' : undefined, onPick: () => { setWheelFor(null); hs.act(a); } });
                if (a.as === 'chain') items.push({ key: 'chain', label: 'Ball &|chain', accent: '#F06A4F', icon: ICONS.special, shortcut: desktop ? 'N' : undefined, onPick: () => { setWheelFor(null); hs.act(a); } });
                if (a.as === 'ttm') items.push({ key: 'ttm', label: 'Throw|team-mate', accent: '#B9D46A', fill: '#1F2614', icon: ICONS.ttm, shortcut: desktop ? 'T' : undefined, onPick: () => { setWheelFor(null); hs.act(a); } });
                if (a.as === 'ktm') items.push({ key: 'ktm', label: 'Kick|team-mate', accent: '#B9D46A', fill: '#1F2614', icon: ICONS.punt, shortcut: desktop ? 'Y' : undefined, onPick: () => { setWheelFor(null); hs.act(a); } });
            }
        } else if (atActivation && activation?.playerId === pid) {
            if (canCancel) items.push({ key: 'cancel', label: 'Cancel|action', accent: '#CDB27C', icon: ICONS.back, onPick: () => { setWheelFor(null); clearPlan(); hs.act({ t: 'cancelActivation' }); } });
            items.push({ key: 'stop', label: 'End action', accent: '#CDB27C', icon: ICONS.stop, onPick: () => { setWheelFor(null); clearPlan(); hs.act({ t: 'endActivation' }); } });
        }
        return items;
    }, [s, atTurn, atActivation, activation, legal, desktop, hs, clearPlan, canCancel, secureActions]);

    const openWheel = (pid: string) => { if (wheelItems(pid).length) { setSelId(pid); setWheelFor(pid); clearPlan(); } };

    // ── input ────────────────────────────────────────────────────────────
    const pushFrame = top?.kind === 'push' && top.phase === 'choose' ? (top as PushFrame) : null;

    const layer = prelude({
        s, legal, coach: w?.coach ?? null, mine: mineC, desktop, rosters, colours,
        setupSel, setSetupSel, kickTo, setKickTo, hover, act: hs.act, kickoffNews: hs.game?.news ?? null,
        card: p => <PlayerCard key={p.id} p={p} roster={rosters[p.team]} colour={colours[p.team]} phone={!desktop} />,
    });

    const onSquare = (q: Sq, how: 'tap' | 'context' | 'long') => {
        const who = playerAt(s, q);
        // A long press shows anyone's card, except one of thine at thy turn, where it opens his wheel.
        const wheelable = !layer && who && w && mineC(w.coach) && who.team === w.coach && (atTurn || atActivation);
        if (how === 'long' && who && !wheelable) { setPeek(who.id); return; }
        if (layer) { if (how === 'tap') layer.onTap(q); return; }
        // Not thy move: a tap just looks at the player.
        if (w && !mineC(w.coach)) { if (who && how === 'tap') setPeek(who.id); return; }
        if (wheelFor) { setWheelFor(null); return; }
        if (spell && atTurn) {
            if (how !== 'tap') { setSpell(null); return; }
            if (spell.kind === 'fireball') setSpell({ ...spell, at: q });
            else { const o = playerAt(s, q); if (o && legal.some(a => a.t === 'zap' && a.target === o.id)) setSpell({ ...spell, at: q }); }
            return;
        }
        if (safeTo.size) { const a = safeTo.get(sqKey(q)); if (a && how === 'tap') hs.act(a); return; }
        if (dumpTo.size) { const a = dumpTo.get(sqKey(q)); if (a && how === 'tap') hs.act(a); return; }
        if (otbWho.size || otbTo.size) {
            const o = playerAt(s, q);
            const a = (o && otbWho.get(o.id)) || otbTo.get(sqKey(q));
            if (a && how === 'tap') hs.act(a);
            return;
        }
        if (pushFrame) {
            const opt = pushFrame.options.find(o => sqEq(o, q));
            if (opt && how === 'tap') hs.act({ t: 'pushTo', to: opt });
            return;
        }
        if (top?.kind === 'pass' && (top as PassFrame).phase === 'intercept') {
            const occI = playerAt(s, q);
            if (occI && (top as PassFrame).interceptors.includes(occI.id)) hs.act({ t: 'intercept', player: occI.id });
            return;
        }
        if (acting && how === 'tap' && runTo.has(sqKey(q))) { hs.act(runTo.get(sqKey(q))!); clearPlan(); return; }
        if (pogoing && how === 'tap') {
            const a = pogoTo.get(sqKey(q));
            if (a) { hs.act(a); setPogoMode(false); clearPlan(); }
            return;
        }
        if (aiming && how === 'tap') {
            const key = sqKey(q);
            const a = throwTargets.get(key);
            if (a) { if (desktop || throwTo === key) { hs.act(a); setThrowTo(null); } else setThrowTo(key); }
            else setThrowTo(null);
            return;
        }
        const occ = playerAt(s, q);
        // Right-click (desktop): on one of thy players who may act, his wheel; anywhere else, let go
        // (drop the planned route and, between actions, the selected player).
        if (how === 'context') {
            const mayWheel = occ && w && occ.team === w.coach && (atTurn || (atActivation && activation?.playerId === occ.id));
            if (mayWheel) { openWheel(occ.id); return; }
            setWheelFor(null); clearPlan(); setHover(null); if (atTurn) setSelId(null); return;
        }
        // Long-press (phone): the wheel.
        if (how === 'long') { if (occ && w && occ.team === w.coach) openWheel(occ.id); return; }
        if (occ && handoffTo.has(occ.id)) { hs.act(handoffTo.get(occ.id)!); clearPlan(); return; }
        const hp = occ ? handoffPlan(occ.id) : null;
        if (hp && occ) { if (desktop || blitzTarget === occ.id) go(hp); else { setBlitzTarget(occ.id); setDest(null); } return; }
        if (occ && missiles.includes(occ.id)) { setMissileId(occ.id); setAimMode(true); setThrowTo(null); return; }
        if (occ && foulOn.has(occ.id)) { hs.act(foulOn.get(occ.id)!); clearPlan(); return; }
        if (occ) {
            if (w && occ.team === w.coach && (atTurn || atActivation)) {
                // Picking another player ends the current one's action, as at the table.
                if (activation && occ.id !== activation.playerId) {
                    // nothing done yet: take the declaration back rather than waste him
                    const leave: Action | null = canCancel ? { t: 'cancelActivation' } : legal.some(a => a.t === 'endActivation') ? { t: 'endActivation' } : null;
                    if (leave) { clearPlan(); hs.act(leave); setSelId(occ.id); setDest(null); setBlitzTarget(null); }
                    return;
                }
                // Again on the selected player: phone, his wheel; desktop (right-click is the wheel), let him go.
                if (sel === occ.id) { if (!desktop) openWheel(occ.id); else if (atTurn) { setSelId(null); clearPlan(); } }
                else { setSelId(occ.id); setDest(null); setBlitzTarget(null); }
                return;
            }
            if (blockable[occ.id]) { hs.run(blockable[occ.id]!.actions); clearPlan(); return; }
            const bp = blitzPlan(occ.id) ?? foulPlan(occ.id);
            if (bp) { if (desktop || blitzTarget === occ.id) go(bp); else { setBlitzTarget(occ.id); setDest(null); } return; }
            if (atTurn) { setSelId(occ.id); setDest(null); }
            return;
        }
        const key = sqKey(q);
        if (options[key]) {
            if (desktop || dest === key) go(plan && plan.option && sqKey(plan.option.to) === key ? plan : {
                label: 'Move', path: options[key]!.path, option: options[key]!,
                actions: [...(atTurn && selP ? [{ t: 'activate', player: selP.id, as: 'move' } as Action] : []), ...options[key]!.path.map(to => ({ t: 'step', to }) as Action)],
            });
            else { setDest(key); setBlitzTarget(null); }
            return;
        }
        setDest(null); setBlitzTarget(null);
        if (atTurn) setSelId(null);
    };

    // ── keyboard (desktop) ────────────────────────────────────────────────
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.target instanceof HTMLInputElement) return;
            const k = e.key.toLowerCase();
            if (k === 'escape') {
                setWheelFor(null); setArmed(null);
                if (plan || throwTo) { clearPlan(); setThrowTo(null); }
                else if (atActivation && canCancel && w && mineC(w.coach)) hs.act({ t: 'cancelActivation' });
                else if (atTurn) setSelId(null);
                return;
            }
            // Space: "done with him". Mid-action it ends his action (a planned route is cleared first); otherwise it
            // works like Esc. Never the turn, and nothing while a prompt waits. It never presses a focused button.
            if (k === ' ') {
                e.preventDefault();
                if (!(atTurn || atActivation) || !w || !mineC(w.coach)) return;
                if (wheelFor) { setWheelFor(null); return; }
                if (plan || throwTo) { clearPlan(); setThrowTo(null); return; }
                if (atActivation && legal.some(a => a.t === 'endActivation')) { hs.act({ t: 'endActivation' }); return; }
                if (atTurn) setSelId(null);
                return;
            }
            if (k === 'enter' && aimAction) { throwNow(); return; }
            if (k === 'enter' && plan) { go(plan); return; }
            if (k === 'e' && (atTurn || atActivation)) { endTurn(); return; }
            const choose = top?.kind === 'block' && top.phase === 'choose';
            if (choose && /^[1-3]$/.test(k)) { const i = Number(k) - 1; if (legal.some(a => a.t === 'chooseDie' && a.i === i)) hs.act({ t: 'chooseDie', i }); return; }
            if (k === 'r' && legal.some(a => a.t === 'reroll' && a.use)) { hs.act({ t: 'reroll', use: true }); return; }
            if (k === 'a' && legal.some(a => a.t === 'reroll' && !a.use)) { hs.act({ t: 'reroll', use: false }); return; }
            const KEYS: Record<string, string> = { b: 'block', z: 'blitz', p: 'pass', h: 'handoff', f: 'foul', t: 'ttm', y: 'ktm', g: 'secure', o: 'bomb', k: 'punt', v: 'gaze', n: 'chain' };
            if (k === 's' && sel && atTurn && s.players[sel]?.state === 'prone') {
                const a = activations.find(x => x.as === 'move');
                if (a) { clearPlan(); hs.run([a, { t: 'endActivation' }]); }
                return;
            }
            if (KEYS[k] && sel && atTurn) {
                const a = activations.find(x => x.as === KEYS[k]);
                if (a?.as === 'secure') { clearPlan(); hs.run(secureActions(a)); }
                else if (a) hs.act(a);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [s, plan, go, clearPlan, atTurn, atActivation, endTurn, top, legal, hs, sel, activations, aimAction, throwNow, wheelFor, throwTo, w, mineC, canCancel, secureActions]);

    // ── layers for the pitch ──────────────────────────────────────────────
    const overlays: Overlay[] = [];
    const badges: Badge[] = [];
    const dots: Sq[] = [];
    if (!pushFrame && !wheelFor) {          // the wheel is a choice of action: no squares or targets under it
        for (const o of Object.values(options)) overlays.push({ at: o.to, kind: o.marked ? 'marked' : o.rush ? 'rush' : 'reach' });
        for (const [id, b] of Object.entries(blockable)) {
            const at = s.players[id]!.at!;
            overlays.push({ at, kind: 'target' });
            badges.push({ at, text: b.theirs ? `${b.n}D them` : `${b.n}D`, tone: b.theirs ? 'red' : 'white' });
        }
    }
    if (selP?.at) overlays.push({ at: selP.at, kind: 'sel' });
    if (plan) {
        plan.path.forEach((q, i) => { overlays.push({ at: q, kind: i === plan.path.length - 1 && !plan.targetId ? 'dest' : 'path' }); dots.push(q); });
        const byKey = new Map<string, string[]>();
        for (const r of plan.option?.rolls ?? []) {
            const k = sqKey(r.at);
            byKey.set(k, [...(byKey.get(k) ?? []), `${ROLL_NAME[r.test]} ${neededLabel(r.target, r.mod)}`]);
        }
        for (const [k, texts] of byKey) { const [x, y] = k.split(',').map(Number); badges.push({ at: { x: x!, y: y! }, text: texts.join(' · '), tone: 'gold' }); }
        if (plan.targetId) { const t = s.players[plan.targetId]!.at!; overlays.push({ at: t, kind: plan.label === 'Hand-off' ? 'push' : 'target' }); badges.push({ at: t, text: plan.label, tone: plan.label === 'Hand-off' ? 'gold' : 'red' }); }
    }
    if (aiming && selP?.at) {
        for (const [k, a] of throwTargets) {
            const to = (a as { to: Sq }).to;
            overlays.push({ at: to, kind: BAND[passRange(passDistance(selP.at, to)).label] });
            void k;
        }
        if (aimAction) {
            const to = (aimAction as { to: Sq }).to;
            overlays.push({ at: to, kind: 'dest' });
            for (const id of passPrev?.interceptors ?? []) {
                const at = s.players[id]!.at!;
                overlays.push({ at, kind: 'target' });
                badges.push({ at, text: 'Int', tone: 'red' });
            }
            if (passPrev?.receiver && passPrev.pCatch !== null) badges.push({ at: to, text: `Catch ${pct(passPrev.pCatch)}`, tone: 'gold' });
        }
    }
    if (acting) {
        for (const id of handoffTo.keys()) { const at = s.players[id]!.at!; overlays.push({ at, kind: 'push' }); badges.push({ at, text: 'Hand-off', tone: 'gold' }); }
        for (const id of foulOn.keys()) { const at = s.players[id]!.at!; overlays.push({ at, kind: 'target' }); badges.push({ at, text: activation?.as === 'gaze' ? 'Gaze 3+' : strike === 'saw' ? 'Foul: chainsaw' : 'Foul', tone: 'red' }); }
        if (!missileId) for (const id of missiles) { const at = s.players[id]!.at!; overlays.push({ at, kind: 'push' }); badges.push({ at, text: 'Throw him', tone: 'gold' }); }
        if (missileId) { const at = s.players[missileId]?.at; if (at) overlays.push({ at, kind: 'sel' }); }
        for (const a of runTo.values()) if (a.t === 'hitAndRun') { overlays.push({ at: a.to, kind: 'push' }); badges.push({ at: a.to, text: 'Run', tone: 'gold' }); }
        if (pogoing) for (const a of pogoTo.values()) if (a.t === 'pogo' || a.t === 'jump') {
            overlays.push({ at: a.to, kind: 'push' });
            // the rolls it takes: a Rush for each square past his MA, then the jump (Pogo: no modifiers)
            const name = a.t === 'pogo' ? 'Pogo' : selP!.skills.includes('Leap') ? 'Leap' : 'Jump';
            const rushes = Math.max(0, selP!.moveUsed + 2 - selP!.ma);
            const jump = `${name} ${neededLabel(selP!.ag, a.t === 'pogo' ? 0 : jumpMod(s, selP!, selP!.at!, a.to))}`;
            const rush = rushes ? `Rush ${neededLabel(2, rushMod(s, selP!))}${rushes > 1 ? ' ×2' : ''} · ` : '';
            badges.push({ at: a.to, text: rush + jump, tone: 'gold' });
        }
    }
    for (const p of Object.values(s.players)) if (p.rooted && p.state === 'standing' && p.at) badges.push({ at: p.at, text: 'Rooted', tone: 'red' });
    for (const p of Object.values(s.players)) if (p.at && (p.chomped?.length || p.thirsty)) badges.push({ at: p.at, text: p.thirsty ? 'Thirsty' : 'Chomped', tone: 'red' });
    if (w && mineC(w.coach)) for (const a of dumpTo.values()) if (a.t === 'dumpOff' && a.to) {
        const m = playerAt(s, a.to);
        overlays.push({ at: a.to, kind: 'push' });
        if (m && m.team === w.coach) badges.push({ at: a.to, text: 'Dump-off', tone: 'gold' });
    }
    if (w && mineC(w.coach)) for (const a of safeTo.values()) if (a.t === 'safeHands') { overlays.push({ at: a.to, kind: 'push' }); badges.push({ at: a.to, text: 'Ball', tone: 'gold' }); }
    if (w && mineC(w.coach)) {
        for (const id of otbWho.keys()) { const at = s.players[id]!.at!; overlays.push({ at, kind: 'push' }); badges.push({ at, text: 'On the Ball', tone: 'gold' }); }
        for (const a of otbTo.values()) if (a.t === 'otbStep') overlays.push({ at: a.to, kind: 'push' });
        if (top?.kind === 'ttm' && top.scatter?.next) overlays.push({ at: top.scatter.next, kind: 'push' });
        if (top?.kind === 'onTheBall' && (top as OnTheBallFrame).playerId) { const at = s.players[(top as OnTheBallFrame).playerId!]?.at; if (at) overlays.push({ at, kind: 'sel' }); }
    }
    if (top?.kind === 'pass' && (top as PassFrame).phase === 'intercept') {
        const pf = top as PassFrame;
        if (pf.landing) overlays.push({ at: pf.landing, kind: 'dest' });
        for (const id of pf.interceptors) {
            const at = s.players[id]!.at!;
            overlays.push({ at, kind: 'push' });
            badges.push({ at, text: `Intercept ${pct(interceptChance(s, id, pf.result === 'accurate').p)}`, tone: 'gold' });
        }
    }
    if (pushFrame) for (const o of pushFrame.options) if (onPitch(s, o)) overlays.push({ at: o, kind: 'push' });
    if (top?.kind === 'block') {
        const bf = top as BlockFrame;
        const d = s.players[bf.defId]?.at;
        if (d) overlays.push({ at: d, kind: 'target' });
    }
    if (spell && atTurn) {
        overlays.splice(0); badges.splice(0); dots.splice(0);
        if (spell.kind === 'zap') for (const a of legal) if (a.t === 'zap') { const at = s.players[a.target]!.at!; overlays.push({ at, kind: spell.at && sqEq(spell.at, at) ? 'target' : 'push' }); }
        if (spell.kind === 'fireball' && spell.at)
            for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) { const q = { x: spell.at.x + dx, y: spell.at.y + dy }; if (onPitch(s, q)) overlays.push({ at: q, kind: 'target' }); }
        if (spell.at) badges.push({ at: spell.at, text: spell.kind === 'fireball' ? 'Fireball' : 'Zap!', tone: 'red' });
    }
    if (layer) { overlays.splice(0, overlays.length, ...layer.overlays); badges.splice(0, badges.length, ...layer.badges); dots.splice(0); }
    // Treacherous Trapdoor: the hatches are drawn on the turf by Pitch once the prayer is in play
    const dimmed = new Set(Object.values(s.players).filter(p => p.team === s.active && p.acted && p.id !== activation?.playerId).map(p => p.id));

    // ── sizing ────────────────────────────────────────────────────────────
    const [areaRef, area] = useBox<HTMLDivElement>();
    const orientation = desktop ? 'h' : 'v';
    // Desktop fits the whole pitch; phone fills the width and scrolls along the pitch (Classic: pinch or +/− to zoom).
    const R = rulesOf(s);
    const [zoom, setZoom] = useState(1);
    const zoomable = !desktop && R.id === 'bb11';
    const z = zoomable ? zoom : 1;
    const cell = Math.max(16, Math.floor(desktop ? Math.min(area.w / R.rows, area.h / R.cols) : Math.min((area.w - 16) / R.cols, 46) * z));
    const size = pitchSize(s, orientation, cell);
    const pinch = useRef<{ d: number; z: number } | null>(null);
    const touchDist = (e: React.TouchEvent) => Math.hypot(e.touches[0]!.clientX - e.touches[1]!.clientX, e.touches[0]!.clientY - e.touches[1]!.clientY);
    const pinchHandlers = zoomable ? {
        onTouchStart: (e: React.TouchEvent) => { if (e.touches.length === 2) pinch.current = { d: touchDist(e), z: zoom }; },
        onTouchMove: (e: React.TouchEvent) => { if (e.touches.length === 2 && pinch.current) setZoom(Math.min(2.2, Math.max(1, pinch.current.z * touchDist(e) / pinch.current.d))); },
        onTouchEnd: (e: React.TouchEvent) => { if (e.touches.length < 2) pinch.current = null; },
    } : {};

    // Phone: keep the action in view — follow the ball at each new turn, the selected player otherwise.
    const mid = Math.floor(R.cols / 2);
    const focus = top?.kind === 'setup' ? { x: mid, y: top.coach === 'home' ? R.los.home + 2 : R.los.away - 2 }
        : top?.kind === 'kick' && top.phase === 'aim' ? { x: mid, y: top.kicker === 'home' ? Math.floor(R.los.away / 2) : Math.floor((R.los.home + R.rows) / 2) }
        : selP?.at ?? s.ball.at;
    useEffect(() => {
        const el = areaRef.current;
        if (desktop || !el || !focus) return;
        el.scrollTo({
            top: Math.max(0, (focus.y + 0.5) * cell - el.clientHeight / 2),
            left: Math.max(0, (focus.x + 0.5) * cell - el.clientWidth / 2),
            behavior: 'smooth',
        });
    }, [desktop, cell, s.active, s.half, focus?.y, focus?.x, top?.kind]);   // eslint-disable-line react-hooks/exhaustive-deps

    const wheelPlayer = wheelFor ? s.players[wheelFor] : undefined;
    const wheel = wheelPlayer?.at ? (() => {
        const { left, top: t } = toPx(wheelPlayer.at!, orientation, cell);
        return <Wheel cx={left + cell / 2} cy={t + cell / 2} bounds={size} items={wheelItems(wheelPlayer.id)} onClose={() => setWheelFor(null)} radius={desktop ? 120 : Math.min(108, size.w / 2 - 4)} />;
    })() : null;

    let extra: ReactNode = null;
    if (bombMine) extra = passPrev ? (
        <div className="aim">
            <div className="row spread"><b>{passPrev.range} bomb</b><span className="sub">{passPrev.target}+ to land true</span></div>
            <div className="btns plan"><button className="btn sec" onClick={() => setThrowTo(null)}>Clear</button><button className="btn pri" onClick={throwNow}>Throw</button></div>
        </div>
    ) : <div className="sub">Tap a square to throw it to.</div>;
    if (acting && selP && activation) {
        const toggle = (
            <div className="seg">
                <button className={aimMode ? 'on' : ''} onClick={() => { setAimMode(true); clearPlan(); }}>Aim</button>
                <button className={!aimMode ? 'on' : ''} onClick={() => { setAimMode(false); setThrowTo(null); }}>Move first</button>
            </div>
        );
        const hailToggle = canHail && aimMode && (
            <div className="seg">
                <button className={!hail ? 'on' : ''} onClick={() => { setHail(false); setThrowTo(null); }}>{activation.as === 'bomb' ? 'Bomb' : 'Pass'}</button>
                <button className={hail ? 'on' : ''} onClick={() => { setHail(true); setThrowTo(null); }}>Hail Mary</button>
            </div>
        );
        // Multiple Block: two of the players he marks at once, ST −2 for both, no follow-up
        const multi = legal.filter((x): x is Extract<Action, { t: 'multiBlock' }> => x.t === 'multiBlock');
        if (activation.as === 'block' && multi.length) {
            extra = (
                <div className="multi-block">
                    <div className="sub">Multiple Block: hit two at once, at ST {selP.st - 2}, without following up — or tap one opponent for a single block.</div>
                    <div className="btns">
                        {multi.map(m => (
                            <button key={m.targets.join('+')} className="btn sec small" onClick={() => { clearPlan(); hs.act(m); }}>
                                {s.players[m.targets[0]]!.name} + {s.players[m.targets[1]]!.name}
                            </button>
                        ))}
                    </div>
                </div>
            );
        }
        if (activation.as === 'pass') {
            extra = s.ball.carrier !== selP.id ? <div className="sub">Pass: go and pick the ball up first, then throw.</div> : (
                <>
                    {toggle}{hailToggle}
                    {passPrev ? (
                        <div className="aim">
                            <div className="row spread"><b>{hail ? 'Hail Mary' : passPrev.range} pass</b><span className="sub">{hail ? 'it always goes astray' : `${passPrev.target}+ to be accurate`}</span></div>
                            <div className="odds">
                                <div><b>{pct(hail ? passPrev.pInaccurate : passPrev.pAccurate)}</b><small>{hail ? 'scatters 3 times' : 'accurate'}</small></div>
                                {passPrev.pAccurateReroll > passPrev.pAccurate + 1e-9 && <><i /><div className="gold"><b>{pct(passPrev.pAccurateReroll)}</b><small>{selP.skills.includes('Pass') ? 'with Pass' : 'with a reroll'}</small></div></>}
                                <div className="grow sub">{pct(passPrev.pFumble)} fumble.{hail ? ' Nobody can intercept it.' : passPrev.receiver ? ` ${s.players[passPrev.receiver]!.name} catches ${pct(passPrev.pCatch ?? 0)}.` : ' No one there: it will bounce.'}{passPrev.interceptors.length ? ` ${passPrev.interceptors.length} can intercept.` : ''}</div>
                            </div>
                            <div className="btns plan"><button className="btn sec" onClick={() => setThrowTo(null)}>Clear{desktop && <kbd>Esc</kbd>}</button><button className="btn pri" onClick={throwNow}>Throw{desktop && <kbd>Enter</kbd>}</button></div>
                        </div>
                    ) : <div className="sub">{aimMode && hail ? <>Hail Mary Pass: tap any square of the pitch. It is rolled as a long bomb, always scatters three times, and can't be intercepted.</> : aimMode ? <>Tap where to throw. Rings: quick · short · long · long bomb.{selP.moveUsed < selP.ma + 2 && <> Want to reposition first? Switch to <b>Move first</b>.</>}</> : <>Tap a square to move him, then switch back to <b>Aim</b> to throw.</>}</div>}
                </>
            );
        } else if (activation.as === 'bomb') {
            extra = (
                <>
                    {hailToggle}
                    {passPrev ? (
                        <div className="aim">
                            <div className="row spread"><b>{hail ? 'Hail Mary' : passPrev.range} bomb</b><span className="sub">{passPrev.target}+ to land true</span></div>
                            <div className="odds">
                                <div><b>{pct(passPrev.pAccurate)}</b><small>accurate</small></div>
                                <div className="grow sub">{pct(passPrev.pFumble)} fumble: it goes off in thy hands.{passPrev.receiver ? ` ${s.players[passPrev.receiver]!.name} must try to catch it (${pct(passPrev.pCatch ?? 0)}) and throw it back.` : ' It goes off where it lands.'}{passPrev.interceptors.length ? ` ${passPrev.interceptors.length} can intercept.` : ''}</div>
                            </div>
                            <div className="btns plan"><button className="btn sec" onClick={() => setThrowTo(null)}>Clear{desktop && <kbd>Esc</kbd>}</button><button className="btn pri" onClick={throwNow}>Throw{desktop && <kbd>Enter</kbd>}</button></div>
                        </div>
                    ) : <div className="sub">Tap where to throw the bomb. It cannot be preceded by a move. Whoever stands where it lands, and everyone next to him (4+), is blown over.</div>}
                </>
            );
        } else if (activation.as === 'ttm' || activation.as === 'ktm') {
            const m = missileId ? s.players[missileId] : undefined;
            const kick = activation.as === 'ktm', Verb = kick ? 'Kick' : 'Throw';
            extra = !m ? <div className="sub">{Verb} team-mate: tap a team-mate with Right Stuff next to him (gold).</div> : (
                <>
                    {toggle}
                    {ttmPrev ? (
                        <div className="aim">
                            <div className="row spread"><b>{Verb} {m.name} · {ttmPrev.range}</b><span className="sub">{ttmPrev.target}+ superb</span></div>
                            <div className="odds">
                                <div><b>{pct(ttmPrev.pSuperb)}</b><small>superb</small></div><i />
                                <div><b>{pct(ttmPrev.pFumble)}</b><small>fumble</small></div>
                                <div className="grow sub">Scatters 3 times, then a landing roll (−1 unless superb). Off the pitch: turnover.{kick && ' A fumble: an Injury Roll for him (Stunned counts as KO).'}</div>
                            </div>
                            <div className="btns plan"><button className="btn sec" onClick={() => setThrowTo(null)}>Clear</button><button className="btn pri" onClick={throwNow}>{Verb}{desktop && <kbd>Enter</kbd>}</button></div>
                        </div>
                    ) : <div className="sub">{aimMode ? <>Tap where to {kick ? 'kick' : 'throw'} {m.name} (up to 6 squares).{selP.moveUsed < selP.ma + 2 && <> Want to reposition first? Switch to <b>Move first</b>.</>}</> : <>Tap a square to move him, then switch back to <b>Aim</b> to throw.</>}</div>}
                </>
            );
        } else if ((activation.as === 'block' || activation.as === 'blitz') && legal.some(a => a.t === 'stab' || a.t === 'vomit' || a.t === 'breathe' || a.t === 'saw' || a.t === 'chomp')) {
            extra = (
                <div className="seg three">
                    <button className={strike === 'block' ? 'on' : ''} onClick={() => setStrike('block')}>Block</button>
                    {legal.some(a => a.t === 'stab') && <button className={strike === 'stab' ? 'on' : ''} onClick={() => setStrike('stab')}>Stab</button>}
                    {legal.some(a => a.t === 'vomit') && <button className={strike === 'vomit' ? 'on' : ''} onClick={() => setStrike('vomit')}>Vomit</button>}
                    {legal.some(a => a.t === 'breathe') && <button className={strike === 'breathe' ? 'on' : ''} onClick={() => setStrike('breathe')}>Breathe fire</button>}
                    {legal.some(a => a.t === 'saw') && <button className={strike === 'saw' ? 'on' : ''} title="A D6: 2+ an Armour roll at +3; a 1 and it kicks back. His action ends." onClick={() => setStrike('saw')}>Chainsaw</button>}
                    {legal.some(a => a.t === 'chomp') && <button className={strike === 'chomp' ? 'on' : ''} title="A D6: on a 3+ he can't leave his square while he's marked by the biter." onClick={() => setStrike('chomp')}>Chomp</button>}
                </div>
            );
        } else if (activation.as === 'handoff') {
            extra = <div className="sub">{s.ball.carrier === selP.id ? 'Hand-off: tap any team-mate — if he isn\'t adjacent yet, you\'ll see the route first. Or tap a square to move him.' : 'Hand-off: go and pick the ball up first, then hand it off.'}</div>;
        } else if (activation.as === 'foul') {
            extra = <>
                {selP.skills.includes('Chainsaw') && <div className="seg">
                    <button className={strike !== 'saw' ? 'on' : ''} onClick={() => setStrike('block')}>Boot</button>
                    <button className={strike === 'saw' ? 'on' : ''} onClick={() => setStrike('saw')}>Chainsaw</button>
                </div>}
                <div className="sub">Foul: tap a player on the ground — if he isn't adjacent yet, you'll see the route first.{strike === 'saw' ? ' With the chainsaw: a D6 first, a 1 and it kicks back; else +3 to the armour roll.' : ''}</div>
            </>;
        } else if (activation.as === 'gaze') {
            extra = <div className="sub">Hypnotic Gaze: tap an opponent — if he isn't adjacent yet, you'll see the route first. On a 3+ he is Distracted: no tackle zone until he next acts. His action ends there either way.</div>;
        } else if (activation.as === 'chain') {
            const left = Math.max(0, selP.ma - selP.moveUsed);
            extra = <>
                <div className="sub">Ball &amp; Chain: pick the way he faces; a D6 gives the square (3–4 straight on, 1–2 and 5–6 the diagonals). Whoever stands there is blocked, thine or theirs. {left ? `${left} square${left > 1 ? 's' : ''} left` : 'Only Rushes left: on a 1 he falls'}; if he goes down, he is out of the drive at least.</div>
                <div className="btns">{legal.flatMap(a => (a.t === 'chain' ? [a] : [])).map(a => <button key={`${a.dir.x},${a.dir.y}`} className={`btn ${facing(a.dir, selP.team) === 'downfield' ? 'pri' : 'sec'}`} onClick={() => hs.act(a)}>{arrowTo(a.dir, desktop)} {facing(a.dir, selP.team)}</button>)}</div>
            </>;
        } else if (activation.as === 'punt') {
            const punts = legal.flatMap(a => (a.t === 'punt' ? [a] : []));
            const arrow = (d: Sq) => arrowTo(d, desktop), way = (d: Sq) => facing(d, selP.team);
            extra = punts.length ? (
                <>
                    <div className="sub">Punt: pick the way he faces. A D6 for the direction (3–4 straight on, 1–2 and 5–6 the diagonals), a D6 for how many squares. Whoever is there must catch it, else it bounces. On the ground: no turnover; to them or into the crowd: a turnover. He can't move after the kick.</div>
                    <div className="btns">{punts.map(a => <button key={`${a.dir.x},${a.dir.y}`} className={`btn ${way(a.dir) === 'downfield' ? 'pri' : 'sec'}`} onClick={() => hs.act(a)}>{arrow(a.dir)} {way(a.dir)}</button>)}</div>
                </>
            ) : <div className="sub">Punt: get the ball first (move onto it), then kick it downfield. He can't move after the kick.</div>;
        } else if (activation.as === 'secure') {
            extra = <div className="sub">Secure the ball: move onto the ball and pick it up on a 2+ (no Sure Hands; Pro or a team re-roll may). His action ends there. Ending it anywhere else is a turnover.</div>;
        }
    }

    // Always in the score bar: prompts take over the panel, and one must still be able to leave.
    // The card being looked at: on desktop whoever the pointer is over (unless he's the selected player, whose card the
    // panel shows), else the one picked with a long press, a tap in the dugouts or a tap during the other side's move.
    const hoverQ = desktop && hover ? hover.split(',').map(Number) as [number, number] : null;
    const hoverP = hoverQ ? playerAt(s, { x: hoverQ[0], y: hoverQ[1] }) : undefined;
    const shownHover = hoverP && !(hoverP.id === selP?.id && !layer) ? hoverP : undefined;
    const peekP = shownHover ?? (peek ? s.players[peek] : undefined);
    const peekRight = !!(shownHover?.at && toPx(shownHover.at, orientation, cell).left < size.w / 2);
    const leave = <LeaveLinks hs={hs} over={s.status === 'over'} short={!desktop} />;
    const myTurnStart = atTurn && !!w && mineC(w.coach);
    const induce = myTurnStart ? <InduceBar s={s} legal={legal} onAct={a => hs.act(a)} onSpell={k => { setSelId(null); clearPlan(); setSpell({ kind: k, at: null }); }}
        onPennants={rolled.length ? () => setPennantsOpen(true) : undefined} /> : null;
    const spellCard = spell && atTurn ? (
        <div className="card prompt">
            <div className="h">Sports-Wizard: {spell.kind === 'fireball' ? 'Fireball!' : 'Zap!'}</div>
            <div className="sub">{spell.kind === 'fireball'
                ? 'Tap the square to aim at: every player in it or next to it (thine too) is hit on a 4+ — knocked down, +1 to the armour roll.'
                : 'Tap a player: a roll of his ST or more (6 always, 1 never) and he is a frog until the end of the drive (MA 5, ST 1, AV 5+, no ball).'}</div>
            <div className="btns two">
                <button className="btn sec" onClick={() => setSpell(null)}>Not yet</button>
                <button className="btn pri" disabled={!spell.at} onClick={() => {
                    const a: Action = spell.kind === 'fireball' ? { t: 'fireball', at: spell.at! } : { t: 'zap', target: playerAt(s, spell.at!)!.id };
                    setSpell(null); hs.act(a);
                }}>{spell.at ? (spell.kind === 'zap' ? `Zap ${playerAt(s, spell.at)?.name ?? ''}` : 'Cast it') : 'Pick a target'}</button>
            </div>
        </div>
    ) : null;
    if (acting && selP && activation) {
        const bites = legal.flatMap(a => (a.t === 'bite' && a.target ? [a.target] : []));
        const toMove = legal.some(a => a.t === 'toMove'), leaveIt = legal.find((a): a is Extract<Action, { t: 'leaveBall' }> => a.t === 'leaveBall');
        if (selP.thirsty) extra = <>
            {extra}
            <div className="warn">Bloodlust: he must bite a Thrall next to him before his action is over (or it's a turnover), and before he passes, hands off or scores.</div>
            {(bites.length > 0 || toMove) && <div className="btns">
                {bites.map(id => <button key={id} className="btn pri small" onClick={() => hs.act({ t: 'bite', target: id })}>Bite {s.players[id]!.name}</button>)}
                {toMove && <button className="btn sec small" onClick={() => hs.act({ t: 'toMove' })}>Move instead of blocking</button>}
            </div>}
        </>;
        if (activation.mustBlock && !activation.blockDone) extra = <>{extra}<div className="warn">Squig Rage: he goes for the nearest thing he can bite. Tap the opponent he must block.</div></>;
        if (selP.chomped?.length) extra = <>{extra}<div className="sub">Chomped: he can't leave his square while {selP.chomped.map(id => s.players[id]!.name).join(' and ')} marks him.</div></>;
        if (leaveIt) extra = <>{extra}<div className="btns"><button className={`btn small ${leaveIt.on ? 'sec' : 'pri'}`} onClick={() => hs.act(leaveIt)}>{leaveIt.on ? 'Fumblerooski: leave the ball here' : 'Leaving the ball here — keep it after all'}</button></div></>;
    }
    if (acting && selP && runTo.size > 0) {
        extra = <>{extra}<div className="sub">Hit and Run: tap a gold square for a free step clear of them (no dodge, no movement used) — or end the action.</div></>;
    }
    if (acting && selP && pogoTo.size > 0) {
        extra = (
            <>
                {extra}
                <div className="seg">
                    <button className={!pogoMode ? 'on' : ''} onClick={() => setPogoMode(false)}>Step</button>
                    <button className={pogoMode ? 'on' : ''} onClick={() => { setPogoMode(true); clearPlan(); }}>{selP.skills.includes('Pogo') ? 'Pogo jump' : selP.skills.includes('Leap') ? 'Leap' : 'Jump'}</button>
                </div>
                {pogoMode && <div className="sub">{selP.skills.includes('Pogo')
                    ? <>Pogo: bound over the square between to a gold square two away. An Agility roll ({selP.ag}+, nothing taken off for markers), no dodge; two squares of his move.</>
                    : selP.skills.includes('Leap')
                        ? <>Leap: over any square to a gold square two away. An Agility roll ({selP.ag}+), less the markers on the square he leaves or lands in (whichever is more), one fewer for Leap; no dodge; two squares of his move. Fail and he falls where he lands; a 1 and he falls where he stands.</>
                        : <>Jump over a player who is down to a gold square. An Agility roll ({selP.ag}+), less the markers on the square he leaves or lands in (whichever is more); no dodge; two squares of his move. Fail and he falls where he lands; a 1 and he falls where he stands.</>}</div>}
            </>
        );
    }
    const panel = hs.replay ? hs.replay : layer ? layer.panel : spellCard ? spellCard : (w && !mineC(w.coach) && s.status !== 'over') ? (
        <>
            <div className="card"><div className="h">{s.teams[w.coach].name}</div><div className="sub">{s.teams[w.coach].name} deliberate, scheme and possibly pray. {hs.online ? 'Thou mayest wait, or go elsewhere: the match will keep.' : 'Thou mayest wait.'}</div></div>
        </>
    ) : (
        <PanelContent extra={extra}
            s={s} w={w} top={top} legal={legal} plan={plan} selP={selP} activation={activation}
            rosters={rosters} colours={colours} desktop={desktop}
            onAct={a => { hs.act(a); }} onGo={() => go(plan)} onClear={clearPlan} onEndTurn={endTurn} endLabel={endLabel} armed={armed !== null}
            onShowLog={() => setLogOpen(true)} lines={g.lines} induce={induce}
        />
    );

    return (
        <div className={`match ${desktop ? 'desktop' : 'phone'}${pennantsOpen && !hs.replay && rolled.length ? ' pn-open' : ''}`}>
            <ScoreBug s={s} rosters={rosters} colours={colours} desktop={desktop} onEndTurn={endTurn} endLabel={endLabel} armed={armed !== null} canEnd={(atTurn || atActivation) && !!w && mineC(w.coach)} leave={leave} who={w?.coach ?? s.active} />
            <div className="match-body">
                {!desktop && <button className="btn sec small bench-fab" onClick={() => setBenchOpen(true)} aria-label="The dugouts">Bench</button>}
                {DEBUG && (
                    <select className="wx-debug" value={wxLook ?? ''} onChange={e => setWxLook((e.target.value || null) as Weather | null)} title="Debug: the pitch's look only; the rules keep the weather rolled">
                        <option value="">Weather as rolled ({s.weather ?? 'none yet'})</option>
                        {WEATHERS.map(x => <option key={x} value={x}>{x}</option>)}
                    </select>
                )}
                {zoomable && <div className="zoom-btns">
                    <button className="btn sec small" aria-label="Zoom out" disabled={zoom <= 1} onClick={() => setZoom(x => Math.max(1, +(x - 0.4).toFixed(2)))}>−</button>
                    <button className="btn sec small" aria-label="Zoom in" disabled={zoom >= 2.2} onClick={() => setZoom(x => Math.min(2.2, +(x + 0.4).toFixed(2)))}>+</button>
                </div>}
                <main className={`pitch-area${zoomable ? ' zoomable' : ''}`} ref={areaRef} {...pinchHandlers}>
                    {area.w > 0 && (
                        <Pitch state={s} rosters={rosters} colours={colours} orientation={orientation} cell={cell} weather={wxLook ?? undefined}
                               overlays={overlays} badges={badges} dots={dots} dimmed={dimmed} scars={g.scars}
                               onSquare={onSquare} onHover={q => setHover(q && desktop ? sqKey(q) : null)} drag={layer?.drag}>
                            {wheel}
                        </Pitch>
                    )}
                </main>
                {desktop && peekP && (
                    <div className={`peek-float parchment ${shownHover ? 'hover' : ''} ${peekRight ? 'right' : ''}`}>
                        {!shownHover && <button className="peek-x" aria-label="Close" onClick={() => setPeek(null)}>×</button>}
                        <PlayerCard key={peekP.id} p={peekP} roster={rosters[peekP.team]} colour={colours[peekP.team]} />
                    </div>
                )}
                <aside className="panel">{panel}{desktop && <Dugouts s={s} rosters={rosters} colours={colours} className="card" onPick={setPeek} />}{desktop && <Log lines={g.lines} colours={colours} />}</aside>
            </div>
            {desktop && hs.replay ? <div className="keys"><span><kbd>Space</kbd> play / pause</span><span><kbd>←</kbd> <kbd>→</kbd> player by player</span><span><kbd>Shift</kbd> <kbd>←</kbd> <kbd>→</kbd> turn by turn</span></div> : desktop && <div className="keys"><span><kbd>Click</kbd> select / move</span><span><kbd>Right-click</kbd> wheel</span><span><kbd>B</kbd> block <kbd>Z</kbd> blitz</span><span><kbd>Enter</kbd> go</span><span><kbd>Space</kbd> done</span><span><kbd>Esc</kbd> cancel</span><span><kbd>E</kbd> end turn</span></div>}
            {logOpen && !desktop && <div className="log-sheet" onClick={() => setLogOpen(false)}><Log lines={g.lines} colours={colours} /></div>}
            {benchOpen && !desktop && <div className="log-sheet" onClick={() => setBenchOpen(false)}><Dugouts s={s} rosters={rosters} colours={colours} className="sheet" onPick={setPeek} /></div>}
            {peek && !desktop && s.players[peek] && (
                <div className="log-sheet peek-sheet" onClick={() => setPeek(null)} role="dialog" aria-label={`${s.players[peek]!.name}'s card`}>
                    <div className="peek-card parchment">
                        <PlayerCard key={peek} p={s.players[peek]!} roster={rosters[s.players[peek]!.team]} colour={colours[s.players[peek]!.team]} />
                        <div className="sub peek-hint">Tap anywhere to close.</div>
                    </div>
                </div>
            )}
            <Herald events={g.lastEvents} salt={g.lines.length} />
            {pennantsOpen && !hs.replay && rolled.length > 0 && <Pennants s={s} rolls={rolled} colours={colours} onClose={closePennants} />}
            {s.status === 'over' && !hs.replay && <GameOver s={s} onNew={hs.quit} online={!!hs.online} back={hs.back} watch={hs.watch} />}
        </div>
    );
}

// ── pieces ───────────────────────────────────────────────────────────────

function ScoreBug({ s, rosters, colours, desktop, onEndTurn, endLabel, armed, canEnd, leave, who }: {
    s: MatchState; rosters: Record<Coach, Roster>; colours: Record<Coach, [number, number, number]>;
    desktop: boolean; onEndTurn: () => void; endLabel: string; armed: boolean; canEnd: boolean; leave: ReactNode; who: Coach;
}) {
    const side = (c: Coach) => (
        <div className={`bug-team ${c}${light(colours[c]) ? ' light' : ''}`} style={{ background: css(colours[c]) }}>
            {LOGOS[rosters[c].race] ? <img src={LOGOS[rosters[c].race]} alt="" className="logo" /> : <Initials name={s.teams[c].name} className="logo" />}
            <span className={'bug-name' + nameFit(s.teams[c].name)}>{s.teams[c].name}</span>
            {desktop && <span className="bug-rr">RR {s.rerolls[c] + (leaderReady(s, c) ? 1 : 0)}</span>}
        </div>
    );
    const pips = Array.from({ length: rulesOf(s).turnsPerHalf }, (_, i) => i < s.turn[s.active] - 1 ? 'done' : i === s.turn[s.active] - 1 ? 'now' : '');
    return (
        <header className="scorebug">
            <div className="bug">
                {side('home')}
                <div className="bug-score"><span>{s.score.home}</span><span className="dash">–</span><span>{s.score.away}</span></div>
                {side('away')}
            </div>
            <div className="bug-info">
                <span><b>{s.turn[s.active] ? `Turn ${s.turn[s.active]}` : 'Kick-off'}</b> · {s.half === 3 ? (desktop ? 'Extra time' : 'ET') : desktop ? `Half ${s.half}` : `H${s.half}`}</span>
                {desktop && <span className="pips">{pips.map((p, i) => <span key={i} className={`pip ${p}`} />)}</span>}
                {s.status === 'over'
                    ? <span className="to-play">Full time</span>
                    : <span className="to-play"><span className="dot-team" style={{ background: css(colours[who]) }} /><span className="to-play-name">{s.teams[who].name}{desktop ? ' to play' : ''}</span></span>}
                {s.weather && desktop && (rulesOf(s).weatherEffects ? <RuleChip name={s.weather} className="bug-wx" /> : <span>{s.weather}</span>)}
                {s.bribes && desktop && <span title="Bribes in hand, home · away">Bribes {s.bribes.home}·{s.bribes.away}</span>}
                {!desktop && <span className="rr">RR {s.rerolls.home + (leaderReady(s, 'home') ? 1 : 0)}·{s.rerolls.away + (leaderReady(s, 'away') ? 1 : 0)}{s.bribes ? ` · Bribes ${s.bribes.home}·${s.bribes.away}` : ''}</span>}
                {desktop && canEnd && <button className={`btn small ${armed ? 'pri armed' : 'sec'}`} onClick={onEndTurn}>{endLabel} <kbd>E</kbd></button>}
                <button className="link bug-rules" onClick={() => openRules()} title="Look up a rule (?)">Rules</button>
                {leave}
            </div>
        </header>
    );
}

function PlayerCard({ p, roster, colour, compact, acting, phone }: { p: Player; roster: Roster; colour: [number, number, number]; compact?: boolean; acting?: boolean; phone?: boolean }) {
    const [open, setOpen] = useState(false);
    const r = rosterPlayer(roster, p);
    const url = r ? spriteUrl(r.sprite, colour) : undefined;
    const st = p.heat ? 'Overcome by the heat: sits this drive out'
        : ({ standing: null, prone: 'Prone', stunned: 'Stunned', reserve: 'In reserve', ko: 'KO', cas: 'Injured', sentOff: 'Sent off' } as const)[p.state];
    // what sets him apart from a fresh player of his position: ▲ improved, ▼ injured, skills he has on top
    const c = changes(roster.race, p.position, p, roster.profiles?.[p.position]);
    const tone = (k: StatKey) => (c.trend[k] > 0 ? 'up' : c.trend[k] < 0 ? 'down' : undefined);
    const arrow = (k: StatKey) => (c.trend[k] > 0 ? '▲' : c.trend[k] < 0 ? '▼' : '');
    const was = (k: StatKey) => (c.trend[k] && c.base ? `${STAT_LABEL[k]}: the position has ${showStat(k, c.base[k])}` : undefined);
    if (phone && !open) {
        // One line: who he is, his numbers, his skills (cut short). Tap for the full card.
        const ma = acting ? `${Math.max(0, p.ma - p.moveUsed)}/${p.ma}` : `${p.ma}`;
        return (
            <button className="pcard mini" onClick={() => setOpen(true)} aria-label={`${p.name}: show stats and skills`}>
                <div className="pcard-sprite" style={{ background: css(colour) }}>{url && <img className="px" src={url} alt="" />}</div>
                <div className="pcard-name">
                    <div className="title">{p.name}<span className="sub"> · {p.position}{p.captain ? ' · ©' : ''}{p.veteran ? ' · ★' : ''}{p.journeyman ? ' · Journeyman' : ''}{st ? ` · ${st}` : ''}{p.acted && !acting ? ' · acted' : ''}</span></div>
                    <div className="line">
                        {STAT_KEYS.map((k, i) => (
                            <span key={k}>{i ? ' · ' : ''}<span className={tone(k)}>{STAT_LABEL[k]} {k === 'ma' ? ma : showStat(k, p[k])}{arrow(k)}</span></span>
                        ))}
                        {p.skills.length ? <i> · {p.skills.map((sk, i) => <span key={sk} className={c.extra.includes(sk) ? 'up' : undefined}>{i ? ', ' : ''}{sk}</span>)}</i> : null}
                    </div>
                </div>
                <span className="more">▾</span>
            </button>
        );
    }
    return (
        <div className="pcard" onClick={phone ? () => setOpen(false) : undefined}>
            <div className="pcard-head">
                <div className="pcard-sprite" style={{ background: css(colour) }}>{url && <img className="px" src={url} alt="" />}</div>
                <div className="pcard-name">
                    <div className="title">{p.name}</div>
                    <div className="sub">{p.position}{p.captain ? ' · Team Captain' : ''}{p.veteran ? ` · ★ Veteran${p.veteranUsed ? ' (re-roll used)' : ''}` : ''}{p.journeyman ? ' · Journeyman' : ''}{st ? ` · ${st}` : ''}{p.acted && !acting ? ' · has acted' : ''}{compact ? ` · MA ${p.ma - p.moveUsed > 0 ? p.ma - p.moveUsed : 0} left` : ''}</div>
                </div>
            </div>
            {!compact && <div className="stats">
                {STAT_KEYS.map(k =>
                    <div key={k} className={tone(k)} title={was(k)}><small>{STAT_LABEL[k]}</small><b>{showStat(k, p[k])}{arrow(k)}</b></div>)}
            </div>}
            {!compact && p.skills.length > 0 && <div className="chips">{p.skills.map(sk =>
                <RuleChip key={sk} name={sk} className={`chip ${c.extra.includes(sk) ? 'extra' : ''}`}>{sk === 'Loner' ? `Loner (${p.loner ?? 4}+)` : sk}</RuleChip>)}</div>}
        </div>
    );
}

function PanelContent(props: {
    extra: ReactNode;
    s: MatchState; w: ReturnType<typeof awaiting>; top: MatchState['stack'][number] | undefined; legal: Action[];
    plan: Plan | null; selP?: Player; activation?: ActivationFrame;
    rosters: Record<Coach, Roster>; colours: Record<Coach, [number, number, number]>; desktop: boolean;
    onAct: (a: Action) => void; onGo: () => void; onClear: () => void; onEndTurn: () => void; endLabel: string; armed: boolean; onShowLog: () => void; lines: LogLine[];
    /** Inducements to use at the start of the turn, and what each side has in play. */
    induce?: ReactNode;
}) {
    const { s, w, top, legal, plan, selP, activation, rosters, colours, desktop, onAct } = props;
    const teamName = (c: Coach) => s.teams[c].name;
    const n = (id: string) => s.players[id]?.name ?? id;
    const has = (pred: (a: Action) => boolean) => legal.some(pred);
    const canEnd = top?.kind === 'turn' || top?.kind === 'activation';
    const last = props.lines[props.lines.length - 1];
    const recent = !desktop && (
        <div className="foot">
            <button className="recent" onClick={props.onShowLog} aria-label="Open the match log">{last && <span className={last.kind ?? ''}>{last.kind === 'act' && last.act ? <><b>{last.names?.[0]}</b> <span className={`log-tag ${last.act}`}>{ACT_LABEL[last.act]}</span></> : inline(last)}</span>}</button>
            {canEnd && <button className={`btn small endturn ${props.armed ? 'pri armed' : 'sec'}`} onClick={props.onEndTurn}>{props.endLabel}</button>}
        </div>
    );

    if (s.status === 'over') return <div className="card"><div className="h">Full time!</div></div>;

    // Prompts first: they block everything else.
    if (top?.kind === 'pass' && (top as PassFrame).phase === 'aim') {
        const catcher = s.players[(top as PassFrame).passerId]!;
        return (
            <div className="card prompt">
                <div className="h">{catcher.name} has caught the bomb!</div>
                <div className="sub">{props.extra ? 'Throw it on at once: tap a square on the pitch. If it goes off here, he goes with it.' : `${teamName(catcher.team)} are choosing where to throw it.`}</div>
                {props.extra}
            </div>
        );
    }
    if (top?.kind === 'pass' && (top as PassFrame).phase === 'offer') {
        const pf = top as PassFrame;
        const die = pf.rolls[pf.rolls.length - 1] ?? 0;
        return (
            <div className="card prompt">
                <div className="row">
                    <div className="die bad">{die}</div>
                    <div className="grow">
                        <div className="h">{pf.result === 'fumble' ? 'Fumble!' : 'A wobbly pass'}</div>
                        <div className="sub">{pf.rangeLabel} pass · rolled {die} · needed {pf.target}+</div>
                    </div>
                </div>
                <div className="warn">{pf.result === 'fumble' ? 'If you accept, the ball bounces from the thrower and your turn ends.' : 'If you accept, the ball scatters three times from the target — and a catch there is at −1.'}</div>
                <div className="btns two">
                    <button className="btn sec" onClick={() => onAct({ t: 'reroll', use: false })}>Accept{desktop && <kbd>A</kbd>}</button>
                    <button className="btn pri" onClick={() => onAct({ t: 'reroll', use: true })}>{pf.offer === 'Pass' ? 'Use Pass skill' : pf.offer === 'Pro' ? 'Use Pro (3+ to reroll)' : pf.offer === 'Veteran' ? "Veteran's re-roll (once a game)" : `Team reroll · ${s.rerolls[w!.coach]} left`}{desktop && <kbd>R</kbd>}</button>
                </div>
            </div>
        );
    }
    if (top?.kind === 'pass' && (top as PassFrame).phase === 'intercept') {
        const pf = top as PassFrame;
        return (
            <div className="card prompt">
                <div className="h">Snatch it from the air?</div>
                <div className="sub">{teamName(w!.coach)}: the ball flies past {pf.interceptors.length === 1 ? 'one of your players' : `${pf.interceptors.length} of your players`}. {pf.result === 'accurate' ? 'An accurate pass is hard to pick off.' : 'It is wobbling — a bit easier.'}</div>
                <div className="btns">
                    {pf.interceptors.map(id => {
                        const c = interceptChance(s, id, pf.result === 'accurate');
                        return <button key={id} className="btn sec" onClick={() => onAct({ t: 'intercept', player: id })}>{n(id)} · {c.target}+ · {pct(c.p)}</button>;
                    })}
                    <button className="btn pri" onClick={() => onAct({ t: 'intercept', player: null })}>Let it through</button>
                </div>
            </div>
        );
    }
    if (top?.kind === 'roll' && top.phase === 'offer') {
        const rf = top as RollFrame;
        const die = rf.rolls[rf.rolls.length - 1] ?? 0;
        const need = Math.min(6, Math.max(2, rf.target - rf.mod));
        const pReroll = (7 - need) / 6;
        // Animal Savagery with a Standing team-mate next to him: he lashes out instead of standing there.
        const savage = rf.trait === 'Animal Savagery' ? (() => {
            const me = s.players[rf.playerId]!;
            return Object.values(s.players).filter(m => m.team === me.team && m.id !== me.id && m.state === 'standing' && m.at && me.at && adjacent(m.at, me.at));
        })() : [];
        const failMeans = savage.length
            ? `${n(rf.playerId)} lashes out at ${savage.length === 1 ? n(savage[0]!.id) : 'a team-mate next to him (you pick who)'}: knocked down, a turnover only if he holds the ball. Then ${n(rf.playerId)} carries on with his action`
            : rf.trait === 'Steady Footing' ? `${n(rf.playerId)} goes down after all`
            : rf.trait === 'Animosity' ? `${n(rf.playerId)} refuses to give up the ball: his activation ends (not a turnover)`
            : rf.trait === 'Take Root' ? `${n(rf.playerId)} is Rooted: he can't move, follow up or be pushed back until he goes down or the drive ends`
            : rf.trait === 'Bloodlust' ? `${n(rf.playerId)} carries on, but must bite a Thrall next to him before his action ends — or it's a turnover`
            : rf.trait === 'Squig Rage' ? `${n(rf.playerId)} must block an opponent he marks; with none, he knocks down a team-mate next to him or stands Distracted`
            : rf.trait === 'Unchannelled Fury' ? `${n(rf.playerId)} does nothing this turn`
            : rf.trait ? `${n(rf.playerId)} does nothing this turn and loses his tackle zone`
            : rf.test === 'pickup' ? 'the ball bounces and your turn ends'
            : rf.test === 'catch' ? 'the ball bounces'
            : rf.test === 'jump' ? `${n(rf.playerId)} lands in a heap: knocked down, and your turn ends`
            : rf.test === 'landing' ? `${n(rf.playerId)} crashes to the ground${s.ball.carrier === rf.playerId ? ', drops the ball and your turn ends' : ''}`
            : `${n(rf.playerId)} falls and your turn ends`;
        return (
            <div className="card prompt">
                <div className="row">
                    <div className="die bad">{die}</div>
                    <div className="grow">
                        <div className="h">{rf.trait ?? ROLL_NAME[rf.test]} failed!</div>
                        <div className="sub">Rolled {die} · needed {need}+ · reroll succeeds {pct(pReroll)}</div>
                    </div>
                </div>
                <div className="warn">If you accept, {failMeans}.</div>
                <div className="btns two">
                    <button className="btn sec" onClick={() => onAct({ t: 'reroll', use: false })}>Accept{desktop && <kbd>A</kbd>}</button>
                    <button className="btn pri" onClick={() => onAct({ t: 'reroll', use: true })}>{rf.offer === 'Pro' ? 'Use Pro (3+ to reroll)' : rf.offer === 'Veteran' ? "Veteran's re-roll (once a game)" : `Team reroll · ${s.rerolls[w!.coach]} left`}{rf.offer === 'team' && s.players[rf.playerId]?.skills.includes('Loner') ? ` · Loner ${s.players[rf.playerId]!.loner ?? 4}+` : ''}{desktop && <kbd>R</kbd>}</button>
                </div>
                <div className="note">{teamName(w!.coach)} to decide</div>
            </div>
        );
    }
    if (top?.kind === 'block' && (top as BlockFrame).phase === 'dumpOff' && legal.some(a => a.t === 'dumpOff')) {
        const bf = top as BlockFrame;
        return (
            <div className="card prompt">
                <div className="h">Dump-off</div>
                <div className="sub">{n(bf.attId)} is about to hit {n(bf.defId)}. With Dump-off he may first throw a Quick Pass (3 squares): tap a gold square. It can't cause a turnover, but they may intercept.</div>
                <div className="btns"><button className="btn sec" onClick={() => onAct({ t: 'dumpOff', to: null })}>Keep the ball</button></div>
            </div>
        );
    }
    if (top?.kind === 'block' && (top as BlockFrame).phase === 'vetOffer') {
        const bf = top as BlockFrame;
        return (
            <div className="card prompt">
                <div className="h">{n(bf.attId)} is going down</div>
                <div className="sub">{faceLabel(bf.chosen!)} would knock him over. He's the team's Veteran: once a game he may roll all the block dice again.</div>
                <div className="btns two">
                    <button className="btn sec" onClick={() => onAct({ t: 'reroll', use: false })}>Take it{desktop && <kbd>A</kbd>}</button>
                    <button className="btn pri" onClick={() => onAct({ t: 'reroll', use: true })}>Veteran's re-roll{desktop && <kbd>R</kbd>}</button>
                </div>
            </div>
        );
    }
    if (top?.kind === 'block') {
        const bf = top as BlockFrame;
        const chooserTeam = bf.chooser;
        const offer = bf.phase === 'offer';
        return (
            <div className="card prompt">
                <div className="h">{bf.blitz ? 'Blitz' : 'Block'} · {bf.dice.length} {bf.dice.length === 1 ? 'die' : 'dice'}</div>
                <div className="sub">{n(bf.attId)} vs {n(bf.defId)} — {offer ? `${teamName(s.players[bf.attId]!.team)} may reroll first` : `${teamName(chooserTeam)} choose${chooserTeam === s.players[bf.attId]!.team ? '' : ' (defender)'}`}</div>
                <div className={`dice n${bf.dice.length}`}>
                    {bf.dice.map((f, i) => (
                        <div key={i} className="bdie-slot">
                            <button className={`bdie ${f}`} aria-label={faceLabel(f)} title={`${faceLabel(f)} — ${FACE_FLAVOUR[f]}`} disabled={offer || !has(a => a.t === 'chooseDie' && a.i === i)} onClick={() => onAct({ t: 'chooseDie', i })}>
                                <DieFace face={f} />
                            </button>
                            <span className="bdie-cap" aria-hidden="true">{faceLabel(f)}{desktop && !offer && <kbd>{i + 1}</kbd>}</span>
                        </div>
                    ))}
                </div>
                {offer && <div className="btns two">
                    <button className="btn sec" onClick={() => onAct({ t: 'reroll', use: false })}>Keep dice</button>
                    {has(a => a.t === 'reroll' && a.use) && <button className="btn pri" onClick={() => onAct({ t: 'reroll', use: true })}>Team reroll · {s.rerolls[s.players[bf.attId]!.team]} left</button>}
                </div>}
                {legal.filter((a): a is Extract<Action, { t: 'rerollDie' }> => a.t === 'rerollDie').map(a => (
                    <button key={`${a.skill}${a.i}`} className="btn sec" onClick={() => onAct(a)}>{a.skill}{a.skill === 'Pro' ? ' (3+)' : ''}: re-roll the {faceLabel(bf.dice[a.i]!)}</button>
                ))}
                {!offer && has(a => a.t === 'reroll' && a.use) && <button className="btn sec" onClick={() => onAct({ t: 'reroll', use: true })}>Team reroll · {s.rerolls[s.players[bf.attId]!.team]} left{desktop && <kbd>R</kbd>}</button>}
            </div>
        );
    }
    if (top?.kind === 'onTheBall' && legal.some(a => a.t === 'otb' || a.t === 'otbStep')) {
        const of = top as OnTheBallFrame;
        const pf = [...s.stack].reverse().find((x): x is PassFrame => x.kind === 'pass');
        const when = of.context === 'kick' || !pf ? 'The ball is in the air' : `${n(pf.passerId)} is about to throw`;
        return (
            <div className="card prompt">
                <div className="h">On the Ball</div>
                {of.playerId ? <>
                    <div className="sub">{n(of.playerId)} may move {of.left} more square{of.left === 1 ? '' : 's'}: tap a gold square (no Rush{of.context === 'kick' ? ', not into their half' : ''}). A dodge works as usual; if he falls, his move ends{of.context === 'pass' ? ' and no one else may use it' : ''}.</div>
                    <div className="btns"><button className="btn pri" onClick={() => onAct({ t: 'otbStop' })}>Stop here</button></div>
                </> : <>
                    <div className="sub">{when}. {of.context === 'kick' ? 'One of thy Open players with On the Ball may move up to 3 squares first.' : 'Each of thy players with On the Ball may move up to 3 squares first, one at a time.'} Tap him, or:</div>
                    <div className="btns">
                        {legal.filter((a): a is Extract<Action, { t: 'otb' }> => a.t === 'otb' && !!a.player).map(a =>
                            <button key={a.player} className="btn sec" onClick={() => onAct(a)}>{n(a.player!)}</button>)}
                        <button className="btn pri" onClick={() => onAct({ t: 'otb', player: null })}>{of.used.length ? 'Done' : 'Let it go'}</button>
                    </div>
                </>}
            </div>
        );
    }
    if (top?.kind === 'knockDown' && legal.some(a => a.t === 'safeHands')) {
        return (
            <div className="card prompt">
                <div className="h">Safe Pair of Hands</div>
                <div className="sub">{n((top as { playerId: string }).playerId)} is going down with the ball. Tap a gold square to put it down there — it won't bounce.</div>
            </div>
        );
    }
    const yesNo = (h: string, sub: string, no: [string, Action], yes: [string, Action]) => (
        <div className="card prompt">
            <div className="h">{h}</div>
            <div className="sub">{sub}</div>
            <div className="btns two">
                <button className="btn sec" onClick={() => onAct(no[1])}>{no[0]}</button>
                <button className="btn pri" onClick={() => onAct(yes[1])}>{yes[0]}</button>
            </div>
        </div>
    );
    if (top?.kind === 'pile' && legal.some(a => a.t === 'pileDriver')) return yesNo('Pile Driver',
        `${n(top.targetId)} is down. ${n(top.playerId)} may foul him for free (it isn't the team's foul of the turn, but the referee is watching); then he lies down himself and his activation is over.`,
        ['Stay up', { t: 'pileDriver', use: false }], ['Drive him down', { t: 'pileDriver', use: true }]);
    if (top?.kind === 'knockDown' && legal.some(a => a.t === 'saboteur')) return yesNo('Saboteur',
        `${n(top.playerId)} is going down. Set off his weapon? On a 4+ ${top.byId ? n(top.byId) : 'the blocker'} is Knocked Down as well and he is Knocked Out himself, with no armour roll; on 1–3 nothing happens.`,
        ['Leave it', { t: 'saboteur', use: false }], ['Set it off', { t: 'saboteur', use: true }]);
    if (top?.kind === 'ttm' && top.phase === 'bullseye' && top.scatter?.next && has(a => a.t === 'reroll')) {
        const q = top.scatter.next, out = q.x < 0 || q.y < 0 || q.x >= rulesOf(s).cols || q.y >= rulesOf(s).rows, there = Object.values(s.players).find(p => p.at && p.at.x === q.x && p.at.y === q.y);
        return yesNo('Bullseye', `${n(top.missileId)} drifts ${out ? 'off the pitch, into the crowd' : there ? `over ${there.name}` : 'to the gold square'}${top.scatter.left ? `, ${top.scatter.left} more to come` : ', the last of it'}. One scatter of this throw may be rolled again.`,
            ['Let it be', { t: 'reroll', use: false }], ['Roll it again', { t: 'reroll', use: true }]);
    }
    if (top?.kind === 'push') {
        const pf = top as PushFrame;
        return (
            <div className="card prompt">
                <div className="h">Shove {n(pf.targetId)}</div>
                <div className="sub">{teamName(pf.chooser)}: tap one of the gold squares{pf.options.some(o => o.x < 0 || o.x > 10 || o.y < 0 || o.y > 19) ? ' — or the crowd!' : ''}.</div>
                {pf.options.some(o => o.x < 0 || o.x > 10 || o.y < 0 || o.y > 19) && (
                    <div className="btns">{pf.options.filter(o => o.x < 0 || o.x > 10 || o.y < 0 || o.y > 19).slice(0, 1).map((o, i) =>
                        <button key={i} className="btn pri" onClick={() => onAct({ t: 'pushTo', to: o })}>Into the crowd</button>)}</div>
                )}
            </div>
        );
    }
    if (top?.kind === 'followUp' && (top as FollowUpFrame).taunt) {
        const ff = top as FollowUpFrame;
        return (
            <div className="card prompt">
                <div className="h">Taunt?</div>
                <div className="sub">{n(ff.taunt!)} was pushed back. With Taunt, his coach may make {n(ff.attId)} follow him into the square he left.</div>
                <div className="btns two">
                    <button className="btn sec" onClick={() => onAct({ t: 'taunt', yes: false })}>Leave it to him</button>
                    <button className="btn pri" onClick={() => onAct({ t: 'taunt', yes: true })}>Make him follow</button>
                </div>
            </div>
        );
    }
    if (top?.kind === 'followUp') {
        return (
            <div className="card prompt">
                <div className="h">Follow up?</div>
                <div className="sub">{n((top as { attId: string }).attId)} can step into the square his opponent left.</div>
                <div className="btns two">
                    <button className="btn sec" onClick={() => onAct({ t: 'followUp', yes: false })}>Stay</button>
                    <button className="btn pri" onClick={() => onAct({ t: 'followUp', yes: true })}>Follow up</button>
                </div>
            </div>
        );
    }

    const actingNow = !!selP && activation?.playerId === selP.id;
    const playerCard = selP && <PlayerCard key={selP.id} p={selP} roster={rosters[selP.team]} colour={colours[selP.team]} acting={actingNow} phone={!desktop} />;

    if (plan && !desktop) {
        const o = plan.option;
        const rolls = o?.rolls ?? [];
        const then = plan.targetId ? ` → ${({ Blitz: 'block', Foul: 'foul', Gaze: 'gaze at', 'Hand-off': 'hand off to' } as Record<string, string>)[plan.label] ?? ''} ${n(plan.targetId)}${plan.dice ? ` · ${plan.dice.n}D${plan.dice.chooser !== selP?.team ? ' them' : ''}` : ''}` : '';
        return (
            <div className="card plan-mini">
                <div className="row spread">
                    <div className="h">{plan.label} · {plan.path.length ? `${plan.path.length} sq` : selP?.state === 'prone' ? 'gets up' : 'on the spot'}<span className="sub">{then}</span></div>
                    <div className="pm-odds"><b>{pct(o?.p ?? 1)}</b>{o && o.pReroll > o.p + 1e-9 && <span className="gold"> / {pct(o.pReroll)} RR</span>}</div>
                </div>
                <div className="sub pm-rolls">{rolls.length ? `${rolls.map(r => `${ROLL_NAME[r.test]} ${neededLabel(r.target, r.mod)}`).join(', ')} · a fail ends your turn` : 'Safe: nothing to roll.'}</div>
                <div className="btns plan">
                    <button className="btn sec small" onClick={props.onClear}>Clear</button>
                    <button className="btn pri small" onClick={props.onGo}>Go</button>
                </div>
            </div>
        );
    }

    if (plan) {
        const o = plan.option;
        const rolls = o?.rolls ?? [];
        return (
            <>
                {desktop && <div className="card">{playerCard}</div>}
                <div className="card">
                    <div className="row spread">
                        <div className="h">{plan.label} · {plan.path.length ? `${plan.path.length} ${plan.path.length === 1 ? 'square' : 'squares'}` : selP?.state === 'prone' ? 'gets up where he lies' : 'where he stands'}</div>
                        {plan.targetId && <div className="sub">{({ Blitz: 'then block', Foul: 'then foul', Gaze: 'then gaze at', 'Hand-off': 'then hand off to' } as Record<string, string>)[plan.label] ?? 'then'} {n(plan.targetId)}{plan.dice ? ` · ${plan.dice.n}D${plan.dice.chooser !== selP?.team ? ' them' : ''}` : ''}</div>}
                    </div>
                    <div className="odds">
                        <div><b>{pct(o?.p ?? 1)}</b><small>{rolls.length ? 'no reroll' : 'no rolls'}</small></div>
                        {o && o.pReroll > o.p + 1e-9 && <><i /><div className="gold"><b>{pct(o.pReroll)}</b><small>with a team reroll</small></div></>}
                        <div className="grow sub">{rolls.length ? rolls.map(r => `${ROLL_NAME[r.test]} ${neededLabel(r.target, r.mod)}`).join(', ') : 'Safe: nothing to roll.'}{rolls.length ? '. A fail ends your turn.' : ''}</div>
                    </div>
                    <div className="btns plan">
                        <button className="btn sec" onClick={props.onClear}>Clear{desktop && <kbd>Esc</kbd>}</button>
                        <button className="btn pri" onClick={props.onGo}>Go{desktop && <kbd>Enter</kbd>}</button>
                    </div>
                </div>
                {recent}
            </>
        );
    }

    if (selP) {
        const acting = activation?.playerId === selP.id;
        const yours = w && selP.team === w.coach;
        return (
            <>
                <div className="card">
                    {playerCard}
                    {acting && <div className="row spread"><span className="sub">{({ blitz: activation!.blockDone ? 'Blitzing — block done, keep moving' : 'Blitzing — tap any opponent to run in and block', block: 'Blocking — tap an adjacent opponent', move: 'Moving', pass: 'Passing', handoff: 'Handing off', foul: 'Fouling', ttm: 'Throwing a team-mate', ktm: 'Kicking a team-mate', secure: 'Securing the ball — onto the ball, 2+ to pick it up', punt: 'Punting — move, then kick the ball', gaze: 'Gazing — move, then pick his victim', chain: 'Swinging the chain' } as Record<string, string>)[activation!.as]}</span>
                        <span className="btns-inline">
                            {legal.some(a => a.t === 'cancelActivation') && <button className="btn sec small" title="He hasn't done anything yet: take the action back" onClick={() => onAct({ t: 'cancelActivation' })}>Cancel{desktop && <kbd>Esc</kbd>}</button>}
                            {legal.some(a => a.t === 'endActivation') && <button className="btn sec small" onClick={() => onAct({ t: 'endActivation' })}>End action</button>}
                        </span></div>}
                    {acting && props.extra}
                    {!acting && yours && !selP.acted && !desktop && <div className="hint1">{selP.state === 'prone'
                        ? <><b>Tap a square</b> to move, or <b>tap him again</b> → Stand up.</>
                        : <><b>Tap a square</b> to move · <b>tap him again</b> for Block, Blitz…</>}</div>}
                    {!acting && yours && !selP.acted && desktop && <div className="hints">
                        <div><b>Tap a square</b> to plan a move.</div>
                        <div><b>Tap an opponent</b> next to him to block.</div>
                        {selP.state === 'prone'
                            ? <div><b>{desktop ? 'Right-click him' : 'Tap him again'}</b> → <b>Stand up</b> to just get him on his feet{desktop ? ' (S)' : ''}.</div>
                            : <div><b>{desktop ? 'Right-click him' : 'Tap him again'}</b> for the wheel: Block, Blitz…</div>}
                    </div>}
                </div>
                {recent}
            </>
        );
    }

    return (
        <>
            <div className="card">
                <div className="h">{w ? `${teamName(w.coach)}${top?.kind === 'turn' && top.charge !== undefined ? ' · Charge!' : ', make thy move'}` : ''}</div>
                {top?.kind === 'turn' && top.charge !== undefined && <div className="warn">Kick-off Charge!: {top.charge} more player{top.charge === 1 ? '' : 's'} may Move or Blitz before the ball lands. End turn when done.</div>}
                <div className="sub">Tap one of thy players to see where he may go. Those who have acted are faded.</div>
                <div className="legend">
                    <span><i className="sw reach" />Free</span><span><i className="sw marked" />Marked: dodge to leave</span><span><i className="sw rush" />Rush 2+</span>
                </div>
                {props.induce}
            </div>
            {recent}
        </>
    );
}

// ── inducements at the start of a turn, and what each side has in play ─────

function InduceBar({ s, legal, onAct, onSpell, onPennants }: { s: MatchState; legal: Action[]; onAct: (a: Action) => void; onSpell: (k: 'fireball' | 'zap') => void; onPennants?: () => void }) {
    const can = (t: Action['t']) => legal.some(a => a.t === t);
    const lines = (['home', 'away'] as Coach[]).map(c => {
        const X = s.extras?.[c];
        if (!X) return null;
        const bits = [
            ...X.prayers.map(p => `Prayer: ${p}`),
            ...X.measures.map(m => m),
            X.wizard ? `Sports-Wizard${X.wizard > 1 ? ` ×${X.wizard}` : ''}` : '',
            X.weatherMage ? 'Weather Mage' : '',
            X.rock ? 'a rock to throw' : '',
            X.mascotLeft ? 'Mascot re-roll' : '',
            X.wandering ? `${X.wandering} wandering apothecar${X.wandering === 1 ? 'y' : 'ies'}` : '',
            X.plagueDoctor ? 'Plague Doctor' : '', X.mortuary ? 'Mortuary Assistant' : '',
            X.biasedRef ? 'a Biased Referee' : '', X.kegs ? `+${X.kegs} KO recovery` : '', X.bugman ? "Bugman's Wisdom" : '',
            s.bribes?.[c] ? `${s.bribes[c]} bribe${s.bribes[c] === 1 ? '' : 's'}` : '',
        ].filter(Boolean);
        return bits.length ? <div key={c} className="induce-note" title={X.measures.map(m => `${m}: ${MEASURE_TEXT[m]}`).join('\n')}><b>{s.teams[c].name}:</b> {bits.join(' · ')}</div> : null;
    }).filter(Boolean);
    const any = can('weatherMage') || can('throwRock') || can('fireball') || can('zap');
    if (!any && !lines.length) return null;
    return (
        <>
            {any && <div className="induce-bar">
                {can('fireball') && <button className="btn sec small" onClick={() => onSpell('fireball')}>Wizard: Fireball</button>}
                {can('zap') && <button className="btn sec small" onClick={() => onSpell('zap')}>Wizard: Zap!</button>}
                {can('weatherMage') && <button className="btn sec small" onClick={() => onAct({ t: 'weatherMage' })}>Weather Mage</button>}
                {can('throwRock') && <button className="btn sec small" onClick={() => onAct({ t: 'throwRock' })}>Throw a Rock</button>}
            </div>}
            {any && <div className="induce-note">Before anyone acts this turn (a spell goes off between the turns).</div>}
            {lines}
            {onPennants && <button className="link-btn" onClick={onPennants}>Show the Prayers and Measures again</button>}
        </>
    );
}

// ── the dugouts: who is off the pitch, and why ─────────────────────────────

const CAS_SHORT: Record<Casualty, [string, string]> = {
    bh: ['BH', 'Badly Hurt'], sh: ['SH', 'Seriously Hurt'], si: ['SI', 'Serious Injury'], li: ['LI', 'Lasting Injury'], dead: ['Dead', 'Dead'],
};
const BOXES: { key: string; label: string; has: (p: Player) => boolean }[] = [
    { key: 'res', label: 'Reserves', has: p => p.state === 'reserve' && !p.at && !p.heat },
    { key: 'heat', label: 'Heat', has: p => !!p.heat },
    { key: 'ko', label: "KO'd", has: p => p.state === 'ko' },
    { key: 'cas', label: 'Casualties', has: p => p.state === 'cas' },
    { key: 'off', label: 'Sent off', has: p => p.state === 'sentOff' },
];

function Dugouts({ s, rosters, colours, className, onPick }: {
    s: MatchState; rosters: Record<Coach, Roster>; colours: Record<Coach, [number, number, number]>; className: string;
    /** Open a player's card. */
    onPick?: (id: string) => void;
}) {
    return (
        <div className={`dugouts ${className}`} onClick={e => e.stopPropagation()}>
            <div className="log-h">The Dugouts</div>
            {(['home', 'away'] as Coach[]).map(c => {
                const team = Object.values(s.players).filter(p => p.team === c);
                const onPitch = team.filter(p => p.at).length;
                const boxes = BOXES.map(b => ({ ...b, ps: team.filter(b.has) })).filter(b => b.ps.length);
                return (
                    <div className="dugout" key={c}>
                        <div className="dg-team"><span className="dot-team" style={{ background: css(colours[c]) }} /><b>{s.teams[c].name}</b><span className="sub">{onPitch} on the pitch</span></div>
                        {boxes.length === 0 && <div className="sub dg-empty">Nobody in the dugout.</div>}
                        {boxes.map(b => (
                            <div className={`dg-row ${b.key}`} key={b.key}>
                                <span className="dg-label">{b.label} <i>{b.ps.length}</i></span>
                                <div className="dg-players">
                                    {b.ps.map(p => {
                                        const r = rosterPlayer(rosters[c], p);
                                        const url = r ? spriteUrl(r.sprite, colours[c]) : undefined;
                                        const cas = p.casualty ? CAS_SHORT[p.casualty] : null;
                                        return (
                                            <span className={`dg-p${onPick ? ' pick' : ''}`} key={p.id} title={`${p.name} · ${p.position}${cas ? ` · ${cas[1]}` : ''}`}
                                                  role={onPick ? 'button' : undefined} tabIndex={onPick ? 0 : undefined}
                                                  onClick={onPick ? () => onPick(p.id) : undefined}
                                                  onKeyDown={onPick ? e => { if (e.key === 'Enter') onPick(p.id); } : undefined}>
                                                {url && <img className="px" src={url} alt="" />}
                                                <span className="dg-name">{p.name}</span>
                                                {cas && <span className={`dg-cas ${p.casualty}`}>{cas[0]}</span>}
                                            </span>
                                        );
                                    })}
                                </div>
                            </div>
                        ))}
                    </div>
                );
            })}
        </div>
    );
}

function Log({ lines, colours }: { lines: LogLine[]; colours: Record<Coach, RGB> }) {
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => { ref.current?.scrollTo({ top: ref.current.scrollHeight }); }, [lines]);   // not lines.length: the log is capped at 300, so the length stops changing
    const nested = nesting(lines);
    return (
        <div className="log" ref={ref}>
            <div className="log-h">The Chronicle of this Match</div>
            {lines.map((l, i) => <LogEntry key={i} l={l} colours={colours} nested={nested[i]} />)}
        </div>
    );
}

function GameOver({ s, onNew, online, back, watch }: { s: MatchState; onNew: () => void; online: boolean; back?: string; watch?: string }) {
    const winner = s.conceded ? (s.conceded === 'home' ? 'away' : 'home') : s.score.home === s.score.away ? null : s.score.home > s.score.away ? 'home' : 'away';
    return (
        <div className="gameover">
            <div className="card">
                <div className="h big">The Final Horn!</div>
                <div className="final">{s.teams.home.name} {s.score.home} – {s.score.away} {s.teams.away.name}</div>
                <div className="sub">{s.conceded ? `${s.teams[s.conceded].name} have conceded. ${s.teams[winner!].name} take the win, and the jeers are free.` : winner ? `${s.teams[winner].name} are victorious! Mead for all, and the apothecary for the rest.` : 'A draw. Nobody is happy, least of all the crowd.'}</div>
                <button className="btn pri" onClick={onNew}>{online ? (back ? `On to the ${back.toLowerCase()}` : 'Back home') : 'Another bloodbath'}</button>
                {watch && <a className="btn sec" href={watch}>Watch the replay</a>}
            </div>
        </div>
    );
}

/** The herald: a wax-sealed proclamation bellowed over the pitch when something remarkable happens. */
function Herald({ events, salt }: { events: GameEvent[]; salt: number }) {
    const [shown, setShown] = useState<(Proclamation & { k: number }) | null>(null);
    // A new proclamation replaces the old one...
    useEffect(() => {
        const p = proclaim(events, salt);
        if (p) setShown({ ...p, k: Date.now() + Math.random() });
    }, [events]);   // eslint-disable-line react-hooks/exhaustive-deps
    // ...and each one leaves on its own timer, whatever happens meanwhile.
    useEffect(() => {
        if (!shown) return;
        const t = window.setTimeout(() => setShown(null), 2600);
        return () => window.clearTimeout(t);
    }, [shown?.k]);   // eslint-disable-line react-hooks/exhaustive-deps
    if (!shown) return null;
    return (
        <div className="herald" key={shown.k}>
            <div className={`proclamation ${shown.tone}`}>
                <svg className="seal" viewBox="0 0 60 60" aria-hidden="true">
                    <path d="M30 3c5 0 6 4 10 5s8-1 10 3-1 7 1 11 6 5 5 10-6 5-7 9 1 8-3 10-7-1-11 1-5 6-10 6-6-4-10-5-8 1-10-3 1-7-1-11-6-5-5-10 6-5 7-9-1-8 3-10 7 1 11-1 5-6 10-6z" />
                    <circle cx="30" cy="30" r="15" fill="none" stroke="rgba(0,0,0,.28)" strokeWidth="2" />
                    <path d="M30 19l3 8h8l-6 5 2 8-7-5-7 5 2-8-6-5h8z" fill="rgba(0,0,0,.28)" />
                </svg>
                <div className="procl-title">{shown.title}</div>
                <div className="procl-quip">{shown.quip}</div>
            </div>
        </div>
    );
}

/** A team with no race badge yet (a league team of a race the app doesn't have): its initials, as on its sheet. */
export function Initials({ name, className, size }: { name: string; className?: string; size?: number }) {
    const ini = name.replace(/^the\s+/i, '').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join('');
    return (
        <span className={className} aria-hidden="true"
              style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: '50%', fontWeight: 800,
                       border: '2px solid currentColor', ...(size ? { width: size, height: size, fontSize: size * 0.4 } : { fontSize: '0.8em' }) }}>
            {ini}
        </span>
    );
}
