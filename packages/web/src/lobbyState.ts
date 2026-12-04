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
                timer = window.setTimeout(connect, Math.min(8000, 400 * 2 ** attempt++));
            };
        };
        connect();
        return () => { stop = true; window.clearTimeout(timer); ws.current?.close(); };
    }, []);

    const say = useCallback((text: string) => {
        if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify({ t: 'chat', text } satisfies ClientMsg));
    }, []);

    return { state, chat, offline, say };
}
