// The server. One process: serves the built web app, accounts, teams (on their
// ledger), the lobby (who's online, chat, challenges, matches) and the matches
// themselves over WebSocket. Every match action is validated by the rules engine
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
import {
    foldTeam, rosterByKey, teamCost, teamDef, teamRoster, teamValue, teamWarnings, toTeamDef, validEntry,
    type Challenge, type ClientMsg, type CreateMatchRequest, type EntryBody, type LobbyState, type MatchInfo, type MatchSummary,
    type Roster, type Seat, type ServerMsg, type Team,
} from '@bb/shared';
import { checkPassword, hashPassword, readCookie, sessionCookie, validPassword, validUsername } from './auth.js';
import { Store, type StoredMatch } from './store.js';

const PORT = Number(process.env.PORT ?? 8787);
const here = fileURLToPath(new URL('.', import.meta.url));
const WEB_DIST = resolve(process.env.WEB_DIST ?? join(here, '../../web/dist'));
// Where everything is kept: DB_PATH if set, else on a Railway volume if one is mounted, else next to the code.
const DB = process.env.DB_PATH
    ?? (process.env.RAILWAY_VOLUME_MOUNT_PATH ? join(process.env.RAILWAY_VOLUME_MOUNT_PATH, 'bloodbowl.db') : join(here, '../data/bloodbowl.db'));
const store = new Store(DB);

const token = (n = 18) => randomBytes(n).toString('base64url');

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

const rostersOf = (m: StoredMatch): Record<Coach, Roster> =>
    m.rosters ?? { home: rosterByKey(m.homeKey)!, away: rosterByKey(m.awayKey)! };

function summary(l: Live): MatchSummary {
    const s = l.state, r = rostersOf(l.stored), u = l.stored.users;
    const w = awaiting(s);
    return {
        id: l.stored.id,
        home: { coach: u.home, team: r.home.name, race: r.home.race },
        away: { coach: u.away, team: r.away.name, race: r.away.race },
        score: [s.score.home, s.score.away], half: s.half, turn: Math.max(s.turn.home, s.turn.away),
        awaiting: s.status === 'over' || !w ? null : u[w.coach],
        status: s.status === 'over' ? 'over' : 'live',
        updated: Date.now(),
    };
}

/** The legacy "two links" match with demo rosters. */
function createLinkMatch(req: CreateMatchRequest) {
    const home = rosterByKey(req.home), away = rosterByKey(req.away);
    if (!home || !away) throw new Error('unknown team');
    const m: StoredMatch = {
        id: token(6), created: Date.now(), homeKey: home.key, awayKey: away.key, rosters: null, users: { home: null, away: null },
        setup: { seed: token(12), home: toTeamDef(home), away: toTeamDef(away) },
        tokens: { home: token(), away: token() },
    };
    store.createMatch(m);
    return { id: m.id, tokens: m.tokens };
}

// ── teams ───────────────────────────────────────────────────────────────

function team(id: string): Team | null {
    const owner = store.teamOwner(id);
    return owner ? foldTeam(id, owner, store.entries(id)) : null;
}
const teamView = (t: Team) => ({ team: t, cost: teamCost(t), tv: teamValue(t), warnings: teamWarnings(t) });

// ── HTTP helpers ────────────────────────────────────────────────────────

class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }

const json = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) =>
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers }).end(JSON.stringify(body));

function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
    return new Promise((ok, fail) => {
        let body = '';
        req.on('data', c => { body += c; if (body.length > 100_000) { req.destroy(); fail(new HttpError(413, 'Too big.')); } });
        req.on('end', () => { try { ok(body ? JSON.parse(body) : {}); } catch { fail(new HttpError(400, 'Bad JSON.')); } });
        req.on('error', fail);
    });
}

const userOf = (req: IncomingMessage) => { const t = readCookie(req); return t ? store.sessionUser(t) : null; };
function needUser(req: IncomingMessage) {
    const u = userOf(req);
    if (!u) throw new HttpError(401, 'Sign in first.');
    return u;
}

// ── API ─────────────────────────────────────────────────────────────────

type Handler = (req: IncomingMessage, res: ServerResponse, params: string[]) => Promise<void> | void;
const routes: [string, RegExp, Handler][] = [];
const route = (method: string, path: string, h: Handler) =>
    routes.push([method, new RegExp('^' + path.replace(/:[a-z]+/g, '([\\w-]+)') + '$'), h]);

route('GET', '/api/health', (_q, res) => { res.writeHead(200).end('ok'); });

route('POST', '/api/auth/register', async (req, res) => {
    const { username, password } = await readBody(req);
    if (!validUsername(username)) throw new HttpError(400, 'Pick a name of 3 to 20 letters, digits, spaces, - or _.');
    if (!validPassword(password)) throw new HttpError(400, 'The password needs at least 8 characters.');
    if (store.getUser(username)) throw new HttpError(409, 'That name is taken.');
    store.createUser(username, await hashPassword(password));
    const t = token(24);
    store.createSession(t, username);
    json(res, 200, { username }, { 'Set-Cookie': sessionCookie(req, t) });
});

route('POST', '/api/auth/login', async (req, res) => {
    const { username, password } = await readBody(req);
    const u = typeof username === 'string' ? store.getUser(username.trim()) : null;
    if (!u || typeof password !== 'string' || !(await checkPassword(password, u.hash))) throw new HttpError(401, 'Wrong name or password.');
    const t = token(24);
    store.createSession(t, u.username);
    json(res, 200, { username: u.username }, { 'Set-Cookie': sessionCookie(req, t) });
});

route('POST', '/api/auth/logout', (req, res) => {
    const t = readCookie(req);
    if (t) store.deleteSession(t);
    json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(req, null) });
});

route('GET', '/api/me', (req, res) => {
    const u = userOf(req);
    if (!u) throw new HttpError(401, 'Not signed in.');
    json(res, 200, { username: u });
});

route('GET', '/api/teams', (req, res) => {
    const u = needUser(req);
    json(res, 200, { teams: store.teamIds(u).map(id => teamView(team(id)!)) });
});

route('POST', '/api/teams', async (req, res) => {
    const u = needUser(req);
    const b = await readBody(req);
    const body = { kind: 'create', race: b.race, name: typeof b.name === 'string' ? b.name.trim() : b.name, colour: b.colour, awayColour: b.awayColour } as EntryBody;
    const err = validEntry(body, null);
    if (err) throw new HttpError(400, err);
    const id = token(6);
    store.createTeam(id, u);
    store.appendEntry(id, body, u);
    json(res, 200, teamView(team(id)!));
});

route('GET', '/api/teams/:id', (req, res, [id]) => {
    needUser(req);
    const t = team(id!);
    if (!t) throw new HttpError(404, 'No such team.');
    json(res, 200, { ...teamView(t), history: store.entries(id!) });
});

route('POST', '/api/teams/:id/entries', async (req, res, [id]) => {
    const u = needUser(req);
    const t = team(id!);
    if (!t) throw new HttpError(404, 'No such team.');
    if (t.owner.toLowerCase() !== u.toLowerCase()) throw new HttpError(403, 'Only the coach of this team can change it.');
    const b = await readBody(req);
    let body = b.body as EntryBody;
    if (body?.kind === 'hire') {                // player ids come from the server: unique within the team, never reused
        const n = store.entries(id!).filter(e => e.body.kind === 'hire').length + 1;
        body = { ...body, pid: `p${n}`, name: String(body.name ?? '').trim() };
    }
    if (body?.kind === 'rename' || body?.kind === 'renamePlayer') body = { ...body, name: String(body.name ?? '').trim() };
    const err = validEntry(body, t);
    if (err) throw new HttpError(400, err);
    store.appendEntry(id!, body, u, 'manual', typeof b.reason === 'string' ? b.reason.slice(0, 200) : undefined);
    if (body.kind === 'retire') { for (const c of store.challenges()) if (c.teamId === id) store.removeChallenge(c.id); lobbyChanged(); }
    json(res, 200, { ...teamView(team(id!)!), history: store.entries(id!) });
});

route('POST', '/api/challenges', async (req, res) => {
    const u = needUser(req);
    const { teamId } = await readBody(req);
    const t = typeof teamId === 'string' ? team(teamId) : null;
    if (!t || t.owner.toLowerCase() !== u.toLowerCase() || t.retired) throw new HttpError(400, 'Pick one of your teams.');
    if (t.players.length === 0) throw new HttpError(400, 'That team has no players yet.');
    if (store.challenges().some(c => c.teamId === t.id)) throw new HttpError(409, 'That team has already thrown down a challenge.');
    store.addChallenge(token(6), u, t.id);
    lobbyChanged();
    json(res, 200, { ok: true });
});

route('DELETE', '/api/challenges/:id', (req, res, [id]) => {
    const u = needUser(req);
    const c = store.challenges().find(x => x.id === id);
    if (!c) throw new HttpError(404, 'No such challenge.');
    if (c.username.toLowerCase() !== u.toLowerCase()) throw new HttpError(403, 'Not your challenge.');
    store.removeChallenge(c.id);
    lobbyChanged();
    json(res, 200, { ok: true });
});

route('POST', '/api/challenges/:id/accept', async (req, res, [id]) => {
    const u = needUser(req);
    const { teamId } = await readBody(req);
    const c = store.challenges().find(x => x.id === id);
    if (!c) throw new HttpError(404, 'That challenge has gone.');
    if (c.username.toLowerCase() === u.toLowerCase()) throw new HttpError(400, 'You cannot accept your own challenge.');
    const home = team(c.teamId), away = typeof teamId === 'string' ? team(teamId) : null;
    if (!home || home.retired) throw new HttpError(410, 'That team has retired.');
    if (!away || away.owner.toLowerCase() !== u.toLowerCase() || away.retired) throw new HttpError(400, 'Pick one of your teams.');
    if (away.players.length === 0) throw new HttpError(400, 'That team has no players yet.');
    store.removeChallenge(c.id);
    // The match plays from a snapshot of both teams as they stand now (later changes don't reach it).
    const m: StoredMatch = {
        id: token(6), created: Date.now(), homeKey: home.race, awayKey: away.race,
        rosters: { home: teamRoster(home), away: teamRoster(away) },
        users: { home: home.owner, away: away.owner },
        setup: { seed: token(12), home: teamDef(home), away: teamDef(away) },
        tokens: { home: token(), away: token() },
    };
    store.createMatch({ ...m, teams: { home: home.id, away: away.id } });
    store.setSummary(m.id, summary(load(m.id)!));
    lobbyChanged();
    json(res, 200, { matchId: m.id });
});

route('POST', '/api/matches', async (req, res) => { json(res, 200, createLinkMatch((await readBody(req)) as unknown as CreateMatchRequest)); });

// ── static web app ──────────────────────────────────────────────────────

const MIME: Record<string, string> = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
    '.gif': 'image/gif', '.png': 'image/png', '.webp': 'image/webp', '.woff': 'font/woff', '.woff2': 'font/woff2',
    '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon',
};

async function serveStatic(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://x');
    let file = normalize(join(WEB_DIST, decodeURIComponent(url.pathname)));
    if (!file.startsWith(WEB_DIST)) { res.writeHead(403).end(); return; }
    try { if (!(await stat(file)).isFile()) throw 0; } catch { file = join(WEB_DIST, 'index.html'); }   // SPA routes
    try {
        const body = await readFile(file);
        // Built files carry a hash in their name and never change; the page itself must always be fresh.
        const cache = /[\\/]assets[\\/].+-[\w-]{8,}\.\w+$/.test(file) ? 'public, max-age=31536000, immutable' : 'no-cache';
        res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream', 'Cache-Control': cache }).end(body);
    } catch {
        res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Web app not built: run `npm run build` first.');
    }
}

const http = createServer(async (req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    if (path.startsWith('/api/')) {
        for (const [method, re, h] of routes) {
            const m = method === req.method ? re.exec(path) : null;
            if (!m) continue;
            try { await h(req, res, m.slice(1)); } catch (e) {
                if (e instanceof HttpError) json(res, e.status, { error: e.message });
                else { console.error(e); json(res, 500, { error: 'Server error.' }); }
            }
            return;
        }
        json(res, 404, { error: 'Not found.' });
        return;
    }
    await serveStatic(req, res);
});

// ── WebSocket: matches and the lobby ────────────────────────────────────

const wss = new WebSocketServer({ server: http, path: '/ws' });
const send = (ws: WebSocket, m: ServerMsg) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)); };

interface Conn { user: string | null; match?: Live; seat?: Seat; lobby: boolean }
const conns = new Map<WebSocket, Conn>();

function lobbyFor(user: string | null): LobbyState {
    const seen = new Map<string, { username: string; playing: boolean }>();
    for (const c of conns.values()) {
        if (!c.user) continue;
        const k = c.user.toLowerCase();
        const playing = !!c.match && (c.seat === 'home' || c.seat === 'away') && c.match.state.status !== 'over';
        const prev = seen.get(k);
        seen.set(k, { username: c.user, playing: playing || !!prev?.playing });
    }
    const challenges: Challenge[] = store.challenges().flatMap(c => {
        const t = team(c.teamId);
        return t && !t.retired ? [{ id: c.id, coach: c.username, teamId: t.id, team: t.name, race: t.race, tv: teamValue(t), created: c.created }] : [];
    });
    return {
        online: [...seen.values()].sort((a, b) => a.username.localeCompare(b.username)),
        challenges,
        mine: user ? store.summaries({ user }, 40) : [],
        live: store.summaries({ status: 'live' }, 40),
        chat: store.chat(),
    };
}

let lobbyTimer: NodeJS.Timeout | null = null;
/** Something the lobby shows changed: send everyone in it a fresh view (batched). */
function lobbyChanged() {
    if (lobbyTimer) return;
    lobbyTimer = setTimeout(() => {
        lobbyTimer = null;
        for (const [ws, c] of conns) if (c.lobby) send(ws, { t: 'lobby', state: lobbyFor(c.user) });
    }, 150);
}

wss.on('connection', (ws, req) => {
    const conn: Conn = { user: userOf(req), lobby: false };
    conns.set(ws, conn);
    const alive = { ok: true };
    ws.on('pong', () => { alive.ok = true; });
    const ping = setInterval(() => { if (!alive.ok) ws.terminate(); alive.ok = false; ws.ping(); }, 30_000);
    ws.on('close', () => { clearInterval(ping); conn.match?.sockets.delete(ws); conns.delete(ws); if (conn.user) lobbyChanged(); });
    if (conn.user) lobbyChanged();

    ws.on('message', raw => {
        let msg: ClientMsg;
        try { msg = JSON.parse(String(raw)); } catch { return; }
        if (msg.t === 'lobby') {
            conn.lobby = true;
            send(ws, { t: 'lobby', state: lobbyFor(conn.user) });
            return;
        }
        if (msg.t === 'chat') {
            const text = typeof msg.text === 'string' ? msg.text.trim().slice(0, 500) : '';
            if (!conn.user || !text) return;
            const line = store.addChat(conn.user, text);
            for (const [s, c] of conns) if (c.lobby) send(s, { t: 'chat', line });
            return;
        }
        if (msg.t === 'join') {
            const m = load(msg.match);
            if (!m) { send(ws, { t: 'error', message: 'No such match.' }); return; }
            conn.match?.sockets.delete(ws);
            conn.match = m;
            const u = m.stored.users, me = conn.user?.toLowerCase();
            conn.seat = msg.token && msg.token === m.stored.tokens.home ? 'home'
                : msg.token && msg.token === m.stored.tokens.away ? 'away'
                : me && u.home?.toLowerCase() === me ? 'home'
                : me && u.away?.toLowerCase() === me ? 'away'
                : 'spectator';
            m.sockets.add(ws);
            const info: MatchInfo = { id: m.stored.id, rosters: rostersOf(m.stored), coaches: u, setup: { home: m.stored.setup.home, away: m.stored.setup.away } };
            send(ws, { t: 'joined', info, seat: conn.seat, view: viewFor(m.state, conn.seat), events: m.events, seq: m.state.seq });
            lobbyChanged();
            return;
        }
        if (msg.t === 'act') {
            const m = conn.match;
            if (!m || conn.seat === undefined || conn.seat === 'spectator') { send(ws, { t: 'error', message: 'You are not playing in this match.' }); return; }
            if (msg.seq !== m.state.seq) { send(ws, { t: 'error', message: 'Out of date — refreshing.' }); send(ws, { t: 'update', view: viewFor(m.state, conn.seat), events: [], seq: m.state.seq }); return; }
            const w = awaiting(m.state);
            if (!w || w.coach !== conn.seat) { send(ws, { t: 'error', message: 'Not your decision.' }); return; }
            try {
                const before = awaiting(m.state)?.coach;
                const r = apply(m.state, conn.seat as Coach, msg.action);
                store.appendAction(m.stored.id, m.state.seq, conn.seat as Coach, msg.action);
                m.state = r.state;
                m.events.push(...r.events);
                for (const s of m.sockets) send(s, { t: 'update', view: viewFor(m.state, 'spectator'), events: r.events, seq: m.state.seq });
                if (m.stored.users.home || m.stored.users.away) {
                    store.setSummary(m.stored.id, summary(m));
                    // The lobby only cares when the ball changes hands or the score moves.
                    if (awaiting(m.state)?.coach !== before || r.events.some(e => e.e === 'touchdown' || e.e === 'gameOver')) lobbyChanged();
                }
            } catch (e) {
                send(ws, { t: 'error', message: e instanceof IllegalAction ? 'That move is not allowed.' : 'Server error.' });
                if (!(e instanceof IllegalAction)) console.error(e);
            }
        }
    });
});

http.listen(PORT, () => console.log(`Blood Bowl server on http://localhost:${PORT} (web: ${WEB_DIST}, data: ${DB})`));

