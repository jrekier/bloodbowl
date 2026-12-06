// Online runner: same shape as the hot-seat runner, but the server owns the
// match. Actions go up one at a time; the server validates them with the rules
// engine and sends back the new view (never the dice to come). A planned route
// is sent step by step as long as each next step is still legal for us.

import { awaiting, legalActions, type Action, type GameEvent, type MatchState } from '@bb/rules';
import type { ClientMsg, MatchInfo, Roster, Seat, ServerMsg } from '@bb/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { addScars, type Scar } from './decor';
import { newsFrom } from './hotseat';
import { describe, type LogLine } from './text';

export interface OnlineGame {
    rosters: Record<'home' | 'away', Roster>;
    state: MatchState;
    lines: LogLine[];
    queue: Action[];
    news: string | null;
    info: MatchInfo;
    scars: Scar[];
    lastEvents: GameEvent[];
}

const canon = (v: unknown): string => JSON.stringify(v, (_k, val) =>
    val && typeof val === 'object' && !Array.isArray(val)
        ? Object.fromEntries(Object.entries(val).sort(([a], [b]) => (a < b ? -1 : 1))) : val);

function legalFor(state: MatchState, seat: Seat, a: Action) {
    const w = awaiting(state);
    if (!w || seat === 'spectator' || w.coach !== seat) return false;
    const k = canon(a);
    return legalActions(state, w.coach).some(x => canon(x) === k);
}

const lines = (events: GameEvent[], s: MatchState) => events.map(e => describe(e, s)).filter((l): l is LogLine => l !== null);

export function wsUrl() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    return `${proto}://${location.host}/ws`;
}

export function useOnline(matchId: string, token: string | null) {
    const [game, setGame] = useState<OnlineGame | null>(null);
    const [seat, setSeat] = useState<Seat>('spectator');
    const [status, setStatus] = useState<'connecting' | 'live' | 'offline' | 'missing'>('connecting');
    const [error, setError] = useState<string | null>(null);
    const ws = useRef<WebSocket | null>(null);
    const seqRef = useRef(0);
    const queueRef = useRef<Action[]>([]);
    const inFlight = useRef(false);

    const sendRaw = (m: ClientMsg) => { if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify(m)); };

    const pump = useCallback((g: OnlineGame | null, s: Seat) => {
        if (!g || inFlight.current) return;
        const next = queueRef.current[0];
        if (!next) return;
        if (!legalFor(g.state, s, next)) {
            const top = g.state.stack[g.state.stack.length - 1];
            const promptOpen = top && top.kind !== 'turn' && top.kind !== 'activation';
            if (!promptOpen) { queueRef.current = []; setGame(x => (x ? { ...x, queue: [] } : x)); }
            return;
        }
        queueRef.current = queueRef.current.slice(1);
        inFlight.current = true;
        sendRaw({ t: 'act', seq: seqRef.current, action: next });
    }, []);

    useEffect(() => {
        let stop = false;
        let attempt = 0;
        let timer: number | undefined;
        const connect = () => {
            const sock = new WebSocket(wsUrl());
            ws.current = sock;
            sock.onopen = () => { attempt = 0; sock.send(JSON.stringify({ t: 'join', match: matchId, ...(token ? { token } : {}) } satisfies ClientMsg)); };
            sock.onmessage = ev => {
                const m = JSON.parse(String(ev.data)) as ServerMsg;
                if (m.t === 'error') {
                    inFlight.current = false;
                    if (m.message === 'No such match.') setStatus('missing');
                    setError(m.message);
                    window.setTimeout(() => setError(null), 3000);
                    return;
                }
                if (m.t === 'lobby' || m.t === 'chat') return;
                const state = m.view as MatchState;
                seqRef.current = m.seq;
                inFlight.current = false;
                if (m.t === 'joined') {
                    setSeat(m.seat);
                    setStatus('live');
                    const g: OnlineGame = {
                        rosters: m.info.rosters, info: m.info, state,
                        lines: lines(m.events, state).slice(-300), queue: queueRef.current, news: newsFrom(null, m.events), scars: addScars([], m.events), lastEvents: [],
                    };
                    setGame(g);
                    pump(g, m.seat);
                    return;
                }
                setGame(prev => {
                    if (!prev) return prev;
                    const g = { ...prev, state, lines: [...prev.lines, ...lines(m.events, state)].slice(-300), news: newsFrom(prev.news, m.events), queue: queueRef.current, scars: addScars(prev.scars, m.events), lastEvents: m.events };
                    queueMicrotask(() => pump(g, seatRef.current));
                    return g;
                });
            };
            sock.onclose = () => {
                if (stop) return;
                setStatus('offline');
                inFlight.current = false;
                if (document.visibilityState === 'hidden') return;   // retry when the page comes back, not in someone's pocket
                timer = window.setTimeout(connect, Math.min(8000, 400 * 2 ** attempt++));
            };
        };
        connect();
        // Phones freeze pages in the background and their sockets can die without a word.
        // Coming back after a while, start afresh rather than trust the old socket.
        // A tab left open in the background would otherwise keep the phone's radio awake
        // (server pings, lobby pushes, retries): hang up after a short while and rejoin on return.
        let hiddenAt = 0;
        let sleepTimer: number | undefined;
        const sleep = () => {
            const old = ws.current;
            if (old) { old.onclose = null; old.close(); }
            ws.current = null;
            window.clearTimeout(timer);
        };
        const wake = () => {
            window.clearTimeout(sleepTimer);
            if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); sleepTimer = window.setTimeout(sleep, 30_000); return; }
            const old = ws.current;
            const dead = !old || old.readyState === WebSocket.CLOSED || old.readyState === WebSocket.CLOSING;
            if (!dead && Date.now() - hiddenAt < 20_000) return;
            if (old) { old.onclose = null; old.close(); }
            window.clearTimeout(timer);
            attempt = 0; inFlight.current = false; connect();
        };
        document.addEventListener('visibilitychange', wake);
        window.addEventListener('online', wake);
        return () => {
            stop = true; window.clearTimeout(timer); window.clearTimeout(sleepTimer); ws.current?.close();
            document.removeEventListener('visibilitychange', wake); window.removeEventListener('online', wake);
        };
    }, [matchId, token, pump]);

    const seatRef = useRef<Seat>('spectator');
    useEffect(() => { seatRef.current = seat; }, [seat]);

    const act = useCallback((a: Action) => {
        if (!game || !legalFor(game.state, seat, a) || inFlight.current) return;
        inFlight.current = true;
        sendRaw({ t: 'act', seq: seqRef.current, action: a });
    }, [game, seat]);

    const run = useCallback((actions: Action[]) => {
        queueRef.current = actions;
        setGame(g => (g ? { ...g, queue: actions } : g));
        pump(game, seat);
    }, [game, seat, pump]);

    const clearQueue = useCallback(() => { queueRef.current = []; setGame(g => (g ? { ...g, queue: [] } : g)); }, []);
    const concede = useCallback(() => {
        queueRef.current = [];
        sendRaw({ t: 'act', seq: seqRef.current, action: { t: 'concede' } });
    }, []);
    const quit = useCallback(() => { history.pushState(null, '', '/'); dispatchEvent(new PopStateEvent('popstate')); }, []);

    return { game, seat, status, error, act, run, clearQueue, quit, concede };
}
