// Hot-seat match runner: plays both sides in this browser, saving the match as
// setup + action log (exactly what the server will store later), so a reload
// resumes by replaying it.

import {
    apply, awaiting, legalActions, newMatch, RULES_VERSION,
    type Action, type GameEvent, type LoggedAction, type MatchSetup, type MatchState,
} from '@bb/rules';
import { useCallback, useEffect, useRef, useState } from 'react';
import { viewFor, type Coach, type RulesetId } from '@bb/rules';
import type { Bot } from '@bb/ai';
import { orReload } from './lazy';

/** The computer coach, loaded only when a game against him starts (it keeps him out of the main bundle). */
type AiModule = typeof import('@bb/ai');
let aiModule: Promise<AiModule> | null = null;
const loadAi = () => (aiModule ??= orReload(() => import('@bb/ai')));
import { ROSTERS, toTeamDef, type Roster } from './kits';
import { addScars, type Scar } from './decor';
import { describeAll, type LogLine } from './text';

export interface Game {
    setup: MatchSetup;
    /** The two teams as drawn (names, kit, sprites). */
    rosters: Record<Coach, Roster>;
    state: MatchState;
    /** Every action so far; the computer's carry its reasons (why), for looking into what it did. */
    log: (LoggedAction & { why?: string[] })[];
    lines: LogLine[];
    /** Planned actions still to send (the rest of a route after a reroll prompt, say). */
    queue: Action[];
    lastEvents: GameEvent[];
    /** The latest kick-off event, shown until the receiving team's first turn ends. */
    news: string | null;
    /** Divots and blood left on the turf. */
    scars: Scar[];
    /** The side the computer coaches, if any. */
    ai: Coach | null;
}

export function newsFrom(prev: string | null, events: GameEvent[]): string | null {
    let n = prev;
    for (const e of events) {
        if (e.e === 'kickoffEvent') n = `Kick-off: ${e.event} (${e.dice[0]}+${e.dice[1]}). ${e.detail}`;
        if (e.e === 'driveStart' || e.e === 'turnEnd') n = null;
    }
    return n;
}

const STORAGE = 'bb.hotseat.v1';

const canon = (v: unknown): string => JSON.stringify(v, (_k, val) =>
    val && typeof val === 'object' && !Array.isArray(val)
        ? Object.fromEntries(Object.entries(val).sort(([a], [b]) => (a < b ? -1 : 1))) : val);

export function isLegal(state: MatchState, action: Action): boolean {
    const w = awaiting(state);
    if (!w) return false;
    const k = canon(action);
    return legalActions(state, w.coach).some(a => canon(a) === k);
}

function lines(events: GameEvent[], state: MatchState): LogLine[] {
    return describeAll(events, state);
}

function step(g: Game, action: Action, why?: string[]): Game {
    const w = awaiting(g.state)!;
    const { state, events } = apply(g.state, w.coach, action);
    return {
        ...g, state,
        log: [...g.log, why ? { coach: w.coach, action, why } : { coach: w.coach, action }],
        lines: [...g.lines, ...lines(events, state)].slice(-300),
        lastEvents: [...g.lastEvents, ...events],
        news: newsFrom(g.news, events),
        scars: addScars(g.scars ?? [], events),
    };
}

/** Send queued actions while they stay legal; stop (keeping the rest) at a prompt. */
function drain(g: Game): Game {
    let cur = g;
    while (cur.queue.length) {
        const [next, ...rest] = cur.queue as [Action, ...Action[]];
        if (!isLegal(cur.state, next)) {
            const top = cur.state.stack[cur.state.stack.length - 1];
            // A prompt is waiting: keep the route for afterwards. Otherwise the plan is stale.
            const promptOpen = top && top.kind !== 'turn' && top.kind !== 'activation';
            return promptOpen ? cur : { ...cur, queue: [] };
        }
        cur = step({ ...cur, queue: rest }, next);
    }
    return cur;
}

function save(g: Game | null) {
    try {
        if (!g) localStorage.removeItem(STORAGE);
        else localStorage.setItem(STORAGE, JSON.stringify({ setup: g.setup, rosters: g.rosters, log: g.log, ai: g.ai }));
    } catch { /* private mode etc. — the game just won't survive a reload */ }
    if (g?.ai) record(g);
}

/**
 * Games against the computer are also sent to the local server (a second after the last move), which keeps one file per
 * game in packages/server/data/practice/ — so a coach can say "it did something odd on turn 5" and the computer's
 * reasons at that moment can be looked up. Nothing happens if the server isn't running.
 */
let recordTimer: number | undefined;
function record(g: Game) {
    window.clearTimeout(recordTimer);
    const body = JSON.stringify({ setup: g.setup, rosters: g.rosters, log: g.log, ai: g.ai, at: Date.now() });
    recordTimer = window.setTimeout(() => {
        fetch(`/api/practice/${encodeURIComponent(g.setup.seed)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }).catch(() => { /* no server */ });
    }, 1000);
}

function restore(): Game | null {
    try {
        const raw = localStorage.getItem(STORAGE);
        if (!raw) return null;
        const saved = JSON.parse(raw) as { setup: MatchSetup; rosters?: Record<Coach, Roster>; homeKey?: string; awayKey?: string; log: (LoggedAction & { why?: string[] })[]; ai?: Coach | null };
        const { setup, log } = saved;
        // Older saves named two demo teams instead of carrying the rosters.
        const rosters = saved.rosters ?? { home: ROSTERS.find(r => r.key === saved.homeKey)!, away: ROSTERS.find(r => r.key === saved.awayKey)! };
        const start = newMatch(setup);
        let g: Game = { setup, rosters, state: start.state, log: [], lines: lines(start.events, start.state), queue: [], lastEvents: [], news: null, scars: [], ai: saved.ai ?? null };
        for (const { action, why } of log) g = step(g, action, why);
        return { ...g, lastEvents: [] };
    } catch {
        return null;
    }
}

function randomSeed() {
    const a = new Uint32Array(2);
    crypto.getRandomValues(a);
    return `${a[0]!.toString(36)}${a[1]!.toString(36)}`;
}

export function useHotseat() {
    const [game, setGame] = useState<Game | null>(() => restore());

    const update = useCallback((f: (g: Game) => Game) => {
        setGame(g => {
            if (!g) return g;
            const next = f({ ...g, lastEvents: [] });
            save(next);
            return next;
        });
    }, []);

    /** Start a match on this device between two teams (demo rosters or the coach's own). */
    const start = useCallback((home: Roster, away: Roster, defs?: { home: MatchSetup['home']; away: MatchSetup['away'] }, ai: Coach | null = null, ruleset: RulesetId = 'bb7') => {
        const setup: MatchSetup = { seed: randomSeed(), home: defs?.home ?? toTeamDef(home), away: defs?.away ?? toTeamDef(away), ruleset, rules: RULES_VERSION };
        const s = newMatch(setup);
        const g: Game = { setup, rosters: { home, away }, state: s.state, log: [], lines: lines(s.events, s.state), queue: [], lastEvents: s.events, news: null, scars: [], ai };
        save(g);
        setGame(g);
    }, []);

    /** Answer a prompt or take a single action, then carry on with any queued route. */
    const act = useCallback((a: Action) => update(g => (isLegal(g.state, a) ? drain(step(g, a)) : g)), [update]);
    /** Run a planned sequence (activate → steps → block…). */
    const run = useCallback((actions: Action[]) => update(g => drain({ ...g, queue: actions })), [update]);
    const clearQueue = useCallback(() => update(g => ({ ...g, queue: [] })), [update]);
    const quit = useCallback(() => { save(null); setGame(null); }, []);

    // The computer coach: when it's his decision, think (from what a coach can see) and play after a short pause.
    const bot = useRef<{ key: string; bot: Bot } | null>(null);
    const [ai, setAi] = useState<AiModule | null>(null);
    useEffect(() => {
        if (game?.ai && !ai) void loadAi().then(m => setAi(() => m));
    }, [game?.ai, ai]);
    useEffect(() => {
        // A queued route only stays queued while a prompt is open (drain runs it straight through otherwise).
        // If that prompt is the computer's (Diving Tackle, an interception…), he answers and the route resumes.
        if (!game?.ai || !ai || game.state.status !== 'play') return;
        const w = awaiting(game.state);
        if (!w || w.coach !== game.ai) return;
        const key = `${game.setup.seed}:${game.ai}`;
        if (bot.current?.key !== key) bot.current = { key, bot: new ai.Bot(game.ai, game.setup.seed.length * 7919) };
        const view = viewFor(game.state, game.ai) as MatchState;
        const a = bot.current.bot.decide(view);
        const why = bot.current.bot.explain();
        const top = game.state.stack[game.state.stack.length - 1];
        // quick steps, a beat before each new player and before answering a prompt, so a human can follow
        const delay = a.t === 'step' ? 230 : a.t === 'activate' || a.t === 'endTurn' ? 650 : top?.kind === 'setup' ? 300 : 550;
        const t = window.setTimeout(() => update(g => (isLegal(g.state, a) ? drain(step(g, a, why)) : g)), delay);
        return () => window.clearTimeout(t);
    }, [game, update, ai]);

    return { game, start, act, run, clearQueue, quit };
}
