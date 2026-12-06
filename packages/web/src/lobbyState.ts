// The live lobby: one WebSocket that keeps who's online, challenges, matches and chat fresh.

import type { ChatLine, ClientMsg, LobbyState, ServerMsg } from '@bb/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { wsUrl } from './online';

export function useLobby() {
    const [state, setState] = useState<LobbyState | null>(null);
    const [chat, setChat] = useState<ChatLine[]>([]);
    const [offline, setOffline] = useState(false);
    const ws = useRef<WebSocket | null>(null);

    useEffect(() => {
        let stop = false, attempt = 0;
        let timer: number | undefined;
        const connect = () => {
            const sock = new WebSocket(wsUrl());
            ws.current = sock;
            sock.onopen = () => { attempt = 0; setOffline(false); sock.send(JSON.stringify({ t: 'lobby' } satisfies ClientMsg)); };
            sock.onmessage = ev => {
                const m = JSON.parse(String(ev.data)) as ServerMsg;
                if (m.t === 'lobby') { setState(m.state); setChat(m.state.chat); }
                if (m.t === 'chat') setChat(c => [...c, m.line].slice(-200));
            };
            sock.onclose = () => {
                if (stop) return;
                setOffline(true);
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
            attempt = 0; connect();
        };
        document.addEventListener('visibilitychange', wake);
        window.addEventListener('online', wake);
        return () => {
            stop = true; window.clearTimeout(timer); window.clearTimeout(sleepTimer); ws.current?.close();
            document.removeEventListener('visibilitychange', wake); window.removeEventListener('online', wake);
        };
    }, []);

    const say = useCallback((text: string) => {
        if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify({ t: 'chat', text } satisfies ClientMsg));
    }, []);

    return { state, chat, offline, say };
}
