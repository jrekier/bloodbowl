// The match server. One process: serves the built web app, creates matches,
// and runs them over WebSocket. Every action is validated by the rules engine
// (apply() rejects anything not legal for that coach right now), stored, and
// broadcast; clients only ever receive viewFor() — never the dice to come.

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import {
    apply, awaiting, IllegalAction, newMatch, viewFor,
    type Coach, type GameEvent, type MatchState,
} from '@bb/rules';
import { rosterByKey, toTeamDef, type ClientMsg, type CreateMatchRequest, type MatchInfo, type Seat, type ServerMsg } from '@bb/shared';
import { Store, type StoredMatch } from './store.js';

const PORT = Number(process.env.PORT ?? 8787);
const here = fileURLToPath(new URL('.', import.meta.url));
const WEB_DIST = resolve(process.env.WEB_DIST ?? join(here, '../../web/dist'));
// Where matches are kept: DB_PATH if set, else on a Railway volume if one is mounted, else next to the code.
const DB = process.env.DB_PATH
    ?? (process.env.RAILWAY_VOLUME_MOUNT_PATH ? join(process.env.RAILWAY_VOLUME_MOUNT_PATH, 'bloodbowl.db') : join(here, '../data/bloodbowl.db'));
const store = new Store(DB);

// ── live matches (rebuilt from the log on first use) ─────────────────────

interface Live { stored: StoredMatch; state: MatchState; events: GameEvent[]; sockets: Set<WebSocket> }
const live = new Map<string, Live>();

function load(id: string): Live | null {
    const hit = live.get(id);
    if (hit) return hit;
    const stored = store.getMatch(id);
    if (!stored) return null;
    let { state, events } = newMatch(stored.setup);
    const all = [...events];
    for (const { coach, action } of store.actions(id)) {
        const r = apply(state, coach, action);
        state = r.state; all.push(...r.events);
    }
    const l: Live = { stored, state, events: all, sockets: new Set() };
    live.set(id, l);
    return l;
}

const token = (n = 18) => randomBytes(n).toString('base64url');

function createMatch(req: CreateMatchRequest) {
    const home = rosterByKey(req.home), away = rosterByKey(req.away);
    if (!home || !away) throw new Error('unknown team');
    const m: StoredMatch = {
        id: token(6), created: Date.now(), homeKey: home.key, awayKey: away.key,
        setup: { seed: token(12), home: toTeamDef(home), away: toTeamDef(away) },
        tokens: { home: token(), away: token() },
    };
    store.createMatch(m);
    return { id: m.id, tokens: m.tokens };
}

// ── HTTP: API + static web app ──────────────────────────────────────────

const MIME: Record<string, string> = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
    '.gif': 'image/gif', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon',
};

async function serveStatic(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://x');
    let file = normalize(join(WEB_DIST, decodeURIComponent(url.pathname)));
    if (!file.startsWith(WEB_DIST)) { res.writeHead(403).end(); return; }
    try { if (!(await stat(file)).isFile()) throw 0; } catch { file = join(WEB_DIST, 'index.html'); }   // SPA routes
    try {
        const body = await readFile(file);
        res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream' }).end(body);
    } catch {
        res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Web app not built: run `pnpm build` first.');
    }
}

const http = createServer(async (req, res) => {
    if (req.method === 'POST' && req.url === '/api/matches') {
        let body = '';
        req.on('data', c => { body += c; if (body.length > 10_000) req.destroy(); });
        req.on('end', () => {
            try {
                const out = createMatch(JSON.parse(body) as CreateMatchRequest);
                res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(out));
            } catch (e) {
                res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: String((e as Error).message) }));
            }
        });
        return;
    }
    if (req.url === '/api/health') { res.writeHead(200).end('ok'); return; }
    await serveStatic(req, res);
});

// ── WebSocket: join, act, broadcast ─────────────────────────────────────

const wss = new WebSocketServer({ server: http, path: '/ws' });
const send = (ws: WebSocket, m: ServerMsg) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)); };

interface Conn { match?: Live; seat?: Seat }

wss.on('connection', ws => {
    const conn: Conn = {};
    const alive = { ok: true };
    ws.on('pong', () => { alive.ok = true; });
    const ping = setInterval(() => { if (!alive.ok) ws.terminate(); alive.ok = false; ws.ping(); }, 30_000);
    ws.on('close', () => { clearInterval(ping); conn.match?.sockets.delete(ws); });

    ws.on('message', raw => {
        let msg: ClientMsg;
        try { msg = JSON.parse(String(raw)); } catch { return; }
        if (msg.t === 'join') {
            const m = load(msg.match);
            if (!m) { send(ws, { t: 'error', message: 'No such match.' }); return; }
            conn.match?.sockets.delete(ws);
            conn.match = m;
            conn.seat = msg.token === m.stored.tokens.home ? 'home' : msg.token === m.stored.tokens.away ? 'away' : 'spectator';
            m.sockets.add(ws);
            const info: MatchInfo = { id: m.stored.id, homeKey: m.stored.homeKey, awayKey: m.stored.awayKey, setup: { home: m.stored.setup.home, away: m.stored.setup.away } };
            send(ws, { t: 'joined', info, seat: conn.seat, view: viewFor(m.state, conn.seat), events: m.events, seq: m.state.seq });
            return;
        }
        if (msg.t === 'act') {
            const m = conn.match;
            if (!m || conn.seat === undefined || conn.seat === 'spectator') { send(ws, { t: 'error', message: 'You are not playing in this match.' }); return; }
            if (msg.seq !== m.state.seq) { send(ws, { t: 'error', message: 'Out of date — refreshing.' }); send(ws, { t: 'update', view: viewFor(m.state, conn.seat), events: [], seq: m.state.seq }); return; }
            const w = awaiting(m.state);
            if (!w || w.coach !== conn.seat) { send(ws, { t: 'error', message: 'Not your decision.' }); return; }
            try {
                const r = apply(m.state, conn.seat as Coach, msg.action);
                store.appendAction(m.stored.id, m.state.seq, conn.seat as Coach, msg.action);
                m.state = r.state;
                m.events.push(...r.events);
                for (const s of m.sockets) send(s, { t: 'update', view: viewFor(m.state, 'spectator'), events: r.events, seq: m.state.seq });
            } catch (e) {
                send(ws, { t: 'error', message: e instanceof IllegalAction ? 'That move is not allowed.' : 'Server error.' });
                if (!(e instanceof IllegalAction)) console.error(e);
            }
        }
    });
});

http.listen(PORT, () => console.log(`Blood Bowl server on http://localhost:${PORT} (web: ${WEB_DIST}, matches: ${DB})`));
