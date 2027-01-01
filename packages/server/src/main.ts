// The server. One process: serves the built web app, accounts, teams (on their
// ledger), the lobby (who's online, chat, challenges, matches) and the matches
// themselves over WebSocket. Every match action is validated by the rules engine
// (apply() rejects anything not legal for that coach right now), stored, and
// broadcast; clients only ever receive viewFor() — never the dice to come.

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import {
    apply, awaiting, IllegalAction, newMatch, RULES_VERSION, viewFor,
    type Action, type Coach, type GameEvent, type MatchState, type RulesetId,
} from '@bb/rules';
import {
    fitTeam, foldTeam, inducementList, revokedBy, teamRules, withInducements, rosterByKey, teamCost, teamDef, teamRoster, teamRecord, teamValue, teamWarnings, toTeamDef, validEntry,
    coachRecord, RACES, type CoachProfile, type Trophy, type Challenge, type ClientMsg, type CreateMatchRequest, type EntryBody, type LobbyState, type MatchInfo, type MatchReport, type MatchSummary, type Picks,
    type Roster, type Seat, type ServerMsg, type Team, type TeamGame, type TeamPlay, type Todo,
} from '@bb/shared';
import { checkPassword, hashPassword, readCookie, sessionCookie, validPassword, validUsername } from './auth.js';
import { Store, type StoredMatch } from './store.js';
import { HttpError } from './errors.js';
import { Leagues } from './leagues.js';
import { BotRunner } from './bots.js';

const PORT = Number(process.env.PORT ?? 8787);
const here = fileURLToPath(new URL('.', import.meta.url));
const WEB_DIST = resolve(process.env.WEB_DIST ?? join(here, '../../web/dist'));
// Where everything is kept: DB_PATH if set, else on a Railway volume if one is mounted, else next to the code.
const DB = process.env.DB_PATH
    ?? (process.env.RAILWAY_VOLUME_MOUNT_PATH ? join(process.env.RAILWAY_VOLUME_MOUNT_PATH, 'bloodbowl.db') : join(here, '../data/bloodbowl.db'));
const store = new Store(DB);
// Optional: set INVITE_CODE and only those who know it can join the league.
const INVITE = process.env.INVITE_CODE?.trim() || null;
const MAX_TEAMS = 40;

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
        conceded: s.conceded ?? null,
        updated: Date.now(),
    };
}

/** The legacy "two links" match with demo rosters. */
function createLinkMatch(req: CreateMatchRequest) {
    const home = rosterByKey(req.home), away = rosterByKey(req.away);
    if (!home || !away) throw new Error('unknown team');
    const m: StoredMatch = {
        id: token(6), created: Date.now(), homeKey: home.key, awayKey: away.key, rosters: null, users: { home: null, away: null },
        setup: { seed: token(12), home: toTeamDef(home), away: toTeamDef(away), ruleset: home.ruleset ?? 'bb7', rules: RULES_VERSION },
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
const teamView = (t: Team) => { const record = teamRecord(t.id, t.owner, store.entries(t.id)); return { team: t, cost: teamCost(t), tv: teamValue(t, record.format), record, warnings: teamWarnings(t, record.format) }; };

// ── HTTP helpers ────────────────────────────────────────────────────────

/** At most `max` hits per key in any `windowMs`. In memory: one process, and a restart forgives. */
function limiter(max: number, windowMs: number) {
    const hits = new Map<string, number[]>();
    return (key: string) => {
        const now = Date.now();
        const recent = (hits.get(key) ?? []).filter(t => now - t < windowMs);
        if (hits.size > 10_000) hits.clear();
        if (recent.length >= max) { hits.set(key, recent); return false; }
        recent.push(now);
        hits.set(key, recent);
        return true;
    };
}
const loginLimit = limiter(20, 10 * 60_000);
const registerLimit = limiter(5, 60 * 60_000);
const chatLimit = limiter(6, 10_000);

/** Railway's proxy puts the caller first in x-forwarded-for. */
const ipOf = (req: IncomingMessage) =>
    String(req.headers['x-forwarded-for'] ?? '').split(',')[0]!.trim() || req.socket.remoteAddress || '?';

/** A page on another site may open a socket to us, but it gets no account. */
function sameOrigin(req: IncomingMessage) {
    const origin = req.headers.origin;
    if (!origin) return true;
    try { return new URL(origin).host === (req.headers['x-forwarded-host'] ?? req.headers.host); } catch { return false; }
}

const SECURITY_HEADERS = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',         // match links carry a seat token: keep it off other sites
};


const json = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) =>
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers }).end(JSON.stringify(body));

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
    routes.push([method, new RegExp('^' + path.replace(/:[a-z]+/g, '([\\w%-]+)') + '$'), h]);

route('GET', '/api/health', (_q, res) => { res.writeHead(200).end('ok'); });

route('GET', '/api/config', (_q, res) => { json(res, 200, { invite: !!INVITE }); });

// Practice games against the computer, one file each (setup, every action, the computer's reasons), so a reported
// oddity can be replayed and looked into: test/why.ts in packages/ai reads them. Off when deployed (PRACTICE_LOG=off,
// or on Railway unless PRACTICE_LOG=on).
const PRACTICE_DIR = join(here, '../data/practice');
const practiceOn = process.env.PRACTICE_LOG === 'on' || (process.env.PRACTICE_LOG !== 'off' && !process.env.RAILWAY_ENVIRONMENT);
route('POST', '/api/practice/:id', async (req, res, [id]) => {
    if (!practiceOn) { json(res, 404, { error: 'Not found.' }); return; }
    const body = await new Promise<string>((ok, fail) => {
        let b = '';
        req.on('data', c => { b += c; if (b.length > 20_000_000) { req.destroy(); fail(new HttpError(413, 'Too big.')); } });
        req.on('end', () => ok(b));
        req.on('error', fail);
    });
    try { JSON.parse(body); } catch { throw new HttpError(400, 'Bad JSON.'); }
    await mkdir(PRACTICE_DIR, { recursive: true });
    await writeFile(join(PRACTICE_DIR, `${id}.json`), body);
    json(res, 200, { ok: true });
});

route('POST', '/api/auth/register', async (req, res) => {
    const { username, password, invite } = await readBody(req);
    if (INVITE && (typeof invite !== 'string' || invite.trim().toLowerCase() !== INVITE.toLowerCase()))
        throw new HttpError(403, 'That is not the secret word.');
    if (!registerLimit(ipOf(req))) throw new HttpError(429, 'Too many new coaches from here. Try again in an hour.');
    if (!validUsername(username)) throw new HttpError(400, 'Pick a name of 3 to 20 letters, digits, spaces, - or _.');
    if (!validPassword(password)) throw new HttpError(400, 'The password needs at least 8 characters.');
    if (store.getUser(username)) throw new HttpError(409, 'That name is taken.');
    store.createUser(username, await hashPassword(password));
    console.log(`new coach: ${username}`);
    const t = token(24);
    store.createSession(t, username);
    json(res, 200, { username }, { 'Set-Cookie': sessionCookie(req, t) });
});

route('POST', '/api/auth/login', async (req, res) => {
    if (!loginLimit(ipOf(req))) throw new HttpError(429, 'Too many tries. Rest a while, then try again.');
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

// ── the site's keeper: password links and copies of the database ─────────

const keeper = () => process.env.SITE_KEEPER?.trim() || store.firstUser();
const isKeeper = (u: string) => u.toLowerCase() === keeper()?.toLowerCase();
function needKeeper(req: IncomingMessage) { const u = needUser(req); if (!isKeeper(u)) throw new HttpError(403, 'Only the keeper of the site can do that.'); return u; }
const resetHash = (t: string) => createHash('sha256').update(t).digest('hex');
const RESET_HOURS = 24;

/** A link with which a coach sets a new password, once, within a day. The keeper hands it to him. */
route('POST', '/api/coaches/:name/reset', (req, res, [name]) => {
    const u = needKeeper(req), c = store.getUser(decodeURIComponent(name!));
    if (!c || store.isBot(c.username)) throw new HttpError(404, 'No such coach.');
    const t = token(24);
    store.addReset(resetHash(t), c.username, Date.now() + RESET_HOURS * 3_600_000);
    console.log(`password link for ${c.username}, made by ${u}`);
    json(res, 200, { path: `/reset/${t}`, hours: RESET_HOURS });
});
route('GET', '/api/reset/:token', (_q, res, [t]) => {
    const u = store.resetUser(resetHash(t!));
    if (!u) throw new HttpError(404, 'This link has been used or is too old. Ask for another.');
    json(res, 200, { username: u });
});
route('POST', '/api/reset/:token', async (req, res, [t]) => {
    if (!loginLimit(ipOf(req))) throw new HttpError(429, 'Too many tries. Rest a while, then try again.');
    const { password } = await readBody(req);
    if (!validPassword(password)) throw new HttpError(400, 'The password needs at least 8 characters.');
    const hash = await hashPassword(password);
    const u = store.resetUser(resetHash(t!));
    if (!u) throw new HttpError(404, 'This link has been used or is too old. Ask for another.');
    store.setPassword(u, hash);
    const s = token(24);
    store.createSession(s, u);
    json(res, 200, { username: u }, { 'Set-Cookie': sessionCookie(req, s) });
});

const BACKUPS = join(dirname(DB), 'backups'), KEEP_BACKUPS = 7;
/** One copy a day beside the database, the last week's kept. A half-written one never takes a good one's name. */
async function backup() {
    try {
        await mkdir(BACKUPS, { recursive: true });
        const day = new Date().toISOString().slice(0, 10), file = join(BACKUPS, `bloodbowl-${day}.db`), part = `${file}.part`;
        if (await stat(file).then(() => true, () => false)) return;
        await rm(part, { force: true });
        store.copyTo(part);
        await rename(part, file);
        const old = (await readdir(BACKUPS)).filter(f => /^bloodbowl-\d{4}-\d\d-\d\d\.db$/.test(f)).sort().slice(0, -KEEP_BACKUPS);
        for (const f of old) await rm(join(BACKUPS, f), { force: true });
        console.log(`backup: ${file}`);
    } catch (e) { console.error('backup failed:', e); }
}
if (DB !== ':memory:') { setTimeout(backup, 10_000).unref(); setInterval(backup, 3_600_000).unref(); }
/** A fresh copy for the keeper to keep somewhere else: the daily ones live on the same disk as the original. */
route('GET', '/api/backup', async (req, res) => {
    needKeeper(req);
    await mkdir(BACKUPS, { recursive: true });
    const file = join(BACKUPS, `download-${token(6)}.part`);
    store.copyTo(file);
    const gone = () => { rm(file, { force: true }).catch(() => {}); };
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="bloodbowl-${new Date().toISOString().slice(0, 10)}.db"` });
    createReadStream(file).on('error', () => res.destroy()).pipe(res);
    res.on('close', gone);
});

// ── coaches ─────────────────────────────────────────────────────────────

function coachProfile(viewer: string, name: string, all: boolean | null = null): CoachProfile {
    const p = store.profile(name);
    if (!p) throw new HttpError(404, 'No such coach.');
    const bot = store.isBot(p.username), games = leagues.record();
    const his = games.filter(g => g.league && [g.teams.home.owner, g.teams.away.owner].some(o => o.toLowerCase() === p.username.toLowerCase()));
    const computerGames = his.filter(g => g.computer).length;
    // games against the computer are kept apart, unless asked for or there is nothing else
    const withComputer = bot || (all ?? (computerGames > 0 && computerGames === his.length));
    const { byTeam, ...r } = coachRecord(games.filter(g => withComputer || !g.computer), p.username);
    const teams = store.teamIds(p.username).map(id => team(id)!);
    const mine = new Map(teams.map(t => [t.id, t.name]));
    const trophies = store.leagues().flatMap(l => (l.finish?.places ?? []).flatMap((t, i): Trophy[] => (t && mine.has(t) ? [{ league: l.name, leagueId: l.id, place: (i + 1) as Trophy['place'], team: mine.get(t)! }] : [])));
    const none = { played: 0, won: 0, drawn: 0, lost: 0, tdFor: 0, tdAgainst: 0, casFor: 0, casAgainst: 0 };
    return {
        ...p, ...r, me: p.username.toLowerCase() === viewer.toLowerCase(), keeper: isKeeper(viewer) && !bot, bot, computerGames: bot ? 0 : computerGames, withComputer, trophies,
        teams: teams.map(t => ({ id: t.id, name: t.name, race: t.race, colour: t.colour, retired: t.retired, tally: byTeam.get(t.id) ?? none })),
    };
}
route('GET', '/api/coaches/:name', (req, res, [name]) => { const all = new URL(req.url ?? '/', 'http://x').searchParams.get('computer'); json(res, 200, coachProfile(needUser(req), decodeURIComponent(name!), all === null ? null : all === '1')); });
route('POST', '/api/me/profile', async (req, res) => {
    const u = needUser(req), b = await readBody(req);
    if (b.crest !== null && !(typeof b.crest === 'string' && RACES[b.crest])) throw new HttpError(400, 'No such crest.');
    if (b.motto !== null && typeof b.motto !== 'string') throw new HttpError(400, 'Bad motto.');
    store.setProfile(u, b.crest as string | null, (b.motto as string | null)?.trim().slice(0, 100) || null);
    json(res, 200, coachProfile(u, u));
});
route('GET', '/api/teams/:id/players/:pid', (req, res, [id, pid]) => { needUser(req); json(res, 200, leagues.playerPage(id!, pid!)); });
route('GET', '/api/leagues/:id/records', (req, res, [id]) => { needUser(req); json(res, 200, leagues.records(id!)); });

route('GET', '/api/me', (req, res) => {
    const u = userOf(req);
    if (!u) throw new HttpError(401, 'Not signed in.');
    json(res, 200, { username: u });
});

/** What waits on me (the lobby has it too; this is for the badge on other pages). */
route('GET', '/api/todo', (req, res) => {
    json(res, 200, { todo: todoFor(needUser(req)) });
});

route('GET', '/api/teams', (req, res) => {
    const u = needUser(req);
    json(res, 200, { teams: store.teamIds(u).map(id => teamView(team(id)!)) });
});

/**
 * Duplicate one of thy teams: an exact copy (its whole ledger, replayed) or a fresh draft (race, colours and the line-up
 * of players, as hired: no skills, SPP, value, injuries, staff or treasury). Either way a new team, with its own ledger.
 */
route('POST', '/api/teams/:id/duplicate', async (req, res, [id]) => {
    const u = needUser(req);
    const { fresh } = await readBody(req);
    const t = team(id!);
    if (!t || t.owner.toLowerCase() !== u.toLowerCase()) throw new HttpError(404, 'No such team of yours.');
    if (store.teamIds(u).length >= MAX_TEAMS) throw new HttpError(400, `${MAX_TEAMS} teams is the limit. Retired ones count too.`);
    const nid = token(6);
    const name = `${t.name} (copy)`.slice(0, 40);
    store.transaction(() => {
        store.createTeam(nid, u);
        if (fresh) {
            store.appendEntry(nid, { kind: 'create', race: t.race, name, colour: t.colour, awayColour: t.awayColour }, u, 'manual', `A fresh draft of ${t.name}`);
            for (const p of t.players) store.appendEntry(nid, { kind: 'hire', pid: p.pid, position: p.position, name: p.name, sprite: p.sprite }, u);
        } else {
            const ids = new Map<number, number>();
            for (const e of store.entries(t.id)) {
                let body = e.body;
                if (body.kind === 'create') body = { ...body, name };
                if (body.kind === 'revoke') { const to = ids.get(body.id); if (to === undefined) continue; body = { kind: 'revoke', id: to }; }
                if (body.kind === 'retire') continue;
                ids.set(e.id, store.appendEntry(nid, body, e.author, e.source, e.reason));
            }
        }
    });
    lobbyChanged();
    json(res, 200, teamView(team(nid)!));
});

route('POST', '/api/teams', async (req, res) => {
    const u = needUser(req);
    const b = await readBody(req);
    const body = { kind: 'create', race: b.race, name: typeof b.name === 'string' ? b.name.trim() : b.name, colour: b.colour, awayColour: b.awayColour } as EntryBody;
    const err = validEntry(body, null);
    if (err) throw new HttpError(400, err);
    if (store.teamIds(u).length >= MAX_TEAMS) throw new HttpError(400, `${MAX_TEAMS} teams is the limit. Retired ones count too.`);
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

/** A friendly on the table between two of my own teams (another coach's team comes through a challenge he accepts). */
route('POST', '/api/friendlies', async (req, res) => {
    const u = needUser(req), b = await readBody(req) as { home?: unknown; away?: unknown; ruleset?: unknown };
    const home = typeof b.home === 'string' ? team(b.home) : null, away = typeof b.away === 'string' ? team(b.away) : null;
    if (!home || !away || home.retired || away.retired) throw new HttpError(400, 'Pick two teams.');
    if (home.owner.toLowerCase() !== u.toLowerCase() || away.owner.toLowerCase() !== u.toLowerCase()) throw new HttpError(403, 'Both teams must be thine: another coach’s team comes through a challenge.');
    json(res, 200, { gameId: leagues.friendly(u, home, away, b.ruleset === 'bb11' ? 'bb11' : 'bb7') });
});

/** A team's leagues (and whom it may challenge there) and all its games: league, friendly and lobby matches. */
route('GET', '/api/teams/:id/play', (req, res, [id]) => {
    needUser(req);
    const t = team(id!);
    if (!t) throw new HttpError(404, 'No such team.');
    const play = leagues.teamPlay(t.id);
    const matches: TeamGame[] = store.matchesOfTeam(t.id).filter(m => !store.gameOfMatch(m.summary.id)).map(({ summary: m, side }) => {
        const o = side === 'home' ? m.away : m.home, us = side === 'home' ? 0 : 1;
        return { id: m.id, href: `/m/${m.id}`, where: 'Match', opponent: { name: o.team, race: o.race, coach: o.coach ?? '—' }, score: [m.score[us]!, m.score[1 - us]!], status: m.status, mode: 'app', updated: m.updated };
    });
    json(res, 200, { ...play, games: [...play.games, ...matches].sort((a, b) => b.updated - a.updated).slice(0, 40) } satisfies TeamPlay);
});

route('POST', '/api/teams/:id/entries', async (req, res, [id]) => {
    const u = needUser(req);
    const t0 = team(id!);
    if (!t0) throw new HttpError(404, 'No such team.');
    if (t0.owner.toLowerCase() !== u.toLowerCase()) throw new HttpError(403, 'Only the coach of this team can change it.');
    const b = await readBody(req);
    const busy = (x?: EntryBody) => t0.redraft && ['hire', 'fire', 'staff', 'treasury'].includes(x?.kind ?? '');
    // One entry (`body`) or a saved batch (`entries`: body and reason each): a batch goes in whole or not at all.
    const raw: { body: EntryBody; reason?: unknown }[] = Array.isArray(b.entries) ? b.entries : [{ body: b.body, reason: b.reason }];
    if (raw.length === 0 || raw.length > 200) throw new HttpError(400, 'Nothing to save.');
    const past = store.entries(id!);
    let hires = past.filter(e => e.body.kind === 'hire').length;
    let t = t0;
    const bodies: EntryBody[] = [];
    for (let { body } of raw) {
        if (body?.kind === 'hire') {                // player ids come from the server: unique within the team, never reused
            hires += 1;
            body = { ...body, pid: `p${hires}`, name: String(body.name ?? '').trim() };
        }
        if (body?.kind === 'rename' || body?.kind === 'renamePlayer') body = { ...body, name: String(body.name ?? '').trim() };
        if (body?.kind === 'revoke') {
            // only a change made on the team page (a league result's entries change with the game), and not twice
            const target = past.find(e => e.id === (body as { id: number }).id);
            if (!target || target.body.kind === 'create') throw new HttpError(400, 'No such change to take back.');
            if (target.source !== 'manual') throw new HttpError(400, target.source === 'redraft' ? 'A redraft is taken back whole, on the team’s page.' : 'That came from a league game: correct the game instead.');
            if (revokedBy(past).has(target.id)) throw new HttpError(409, 'That change was already taken back.');
        }
        const err = busy(body) ? 'Finish the redraft first.' : validEntry(body, t);
        if (err) throw new HttpError(400, err);
        bodies.push(body);
        t = foldTeam(id!, t0.owner, [...past, ...bodies.map((x, i) => ({ id: 0, teamId: id!, body: x, author: u, source: 'manual', at: i }))]);
    }
    bodies.forEach((body, i) => { const r = raw[i]!.reason; store.appendEntry(id!, body, u, 'manual', typeof r === 'string' ? r.slice(0, 200) : undefined); });
    if (bodies.some(x => x.kind === 'retire')) { for (const c of store.challenges()) if (c.teamId === id) store.removeChallenge(c.id); lobbyChanged(); }
    json(res, 200, { ...teamView(team(id!)!), history: store.entries(id!) });
});

/** Between seasons: the off-season's dice, then the new draft; or take that draft back while nothing has been played with it. */
route('POST', '/api/teams/:id/offseason', (req, res, [id]) => { leagues.offseason(needUser(req), id!); json(res, 200, { ...teamView(team(id!)!), history: store.entries(id!) }); });
route('POST', '/api/teams/:id/redraft', async (req, res, [id]) => {
    const u = needUser(req), b = await readBody(req);
    if (b.undo === true) leagues.undoRedraft(u, id!); else leagues.redraft(u, id!, b.plan);
    json(res, 200, { ...teamView(team(id!)!), history: store.entries(id!) });
});

/** Permanently delete a retired team. Retiring first is the safety catch. */
route('DELETE', '/api/teams/:id', (req, res, [id]) => {
    const u = needUser(req);
    const t = team(id!);
    if (!t) throw new HttpError(404, 'No such team.');
    if (t.owner.toLowerCase() !== u.toLowerCase()) throw new HttpError(403, 'Only the coach of this team can delete it.');
    if (!t.retired) throw new HttpError(400, 'Retire the team first.');
    store.deleteTeam(id!);
    lobbyChanged();
    json(res, 200, { ok: true });
});

route('POST', '/api/challenges', async (req, res) => {
    const u = needUser(req);
    const { teamId, ruleset, mode } = await readBody(req);
    if (ruleset !== undefined && ruleset !== 'bb7' && ruleset !== 'bb11') throw new HttpError(400, 'Sevens or Classic?');
    if (mode !== undefined && mode !== 'app' && mode !== 'table') throw new HttpError(400, 'In the app or on the table?');
    const t = typeof teamId === 'string' ? team(teamId) : null;
    if (!t || t.owner.toLowerCase() !== u.toLowerCase() || t.retired) throw new HttpError(400, 'Pick one of your teams.');
    if (t.players.length === 0) throw new HttpError(400, 'That team has no players yet.');
    if (store.challenges().some(c => c.teamId === t.id)) throw new HttpError(409, 'That team has already thrown down a challenge.');
    store.addChallenge(token(6), u, t.id, ruleset ?? 'bb7', mode ?? 'app');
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
    // on the table a coach may take up his own challenge with another of his teams (he plays both, or hands one over)
    if (c.username.toLowerCase() === u.toLowerCase() && c.mode !== 'table') throw new HttpError(400, 'You cannot accept your own challenge.');
    const home = team(c.teamId), away = typeof teamId === 'string' ? team(teamId) : null;
    if (!home || home.retired) throw new HttpError(410, 'That team has retired.');
    if (!away || away.owner.toLowerCase() !== u.toLowerCase() || away.retired) throw new HttpError(400, 'Pick one of your teams.');
    if (away.players.length === 0) throw new HttpError(400, 'That team has no players yet.');
    if (away.id === home.id) throw new HttpError(400, 'A team can’t play itself.');
    store.removeChallenge(c.id);
    if (c.mode === 'table') {
        const gameId = leagues.friendly(u, home, away, c.ruleset);
        lobbyChanged();
        json(res, 200, { gameId });
        return;
    }
    const matchId = startMatch(fitTeam(home), fitTeam(away), c.ruleset);
    lobbyChanged();
    json(res, 200, { matchId });
});

/** A lobby match between two teams, from a snapshot of both as they stand now (later changes don't reach it). */
function startMatch(home: Team, away: Team, ruleset: RulesetId, opts: { mustWin?: boolean; picks?: Record<Coach, Picks> } = {}) {
    const def = (t: Team, c: Coach) => (opts.picks ? withInducements(teamDef(t), inducementList(ruleset, { race: t.race, specialRules: teamRules(t) }), opts.picks[c], t.race) : teamDef(t));
    const m: StoredMatch = {
        id: token(6), created: Date.now(), homeKey: home.race, awayKey: away.race,
        rosters: { home: teamRoster(home), away: teamRoster(away) },
        users: { home: home.owner, away: away.owner },
        setup: { seed: token(12), home: def(home, 'home'), away: def(away, 'away'), ruleset, rules: RULES_VERSION, ...(opts.mustWin ? { mustWin: true } : {}) },
        tokens: { home: token(), away: token() },
    };
    store.createMatch({ ...m, teams: { home: home.id, away: away.id } });
    store.setSummary(m.id, summary(load(m.id)!));
    setImmediate(() => bots.poke(m.id));
    return m.id;
}

// ── leagues ─────────────────────────────────────────────────────────────

const leagues = new Leagues({
    store, team,
    createMatch: startMatch,
    matchOf: id => {
        const l = load(id);
        if (!l) return null;
        return { events: l.events, names: Object.fromEntries(Object.values(l.state.players).map(p => [p.id, p.name])), over: l.state.status === 'over' };
    },
    dropMatch: id => {
        const l = live.get(id);
        if (l) for (const ws of l.sockets) send(ws, { t: 'error', message: 'This match was called off by the league commissioner.' });
        live.delete(id);
        store.deleteMatch(id);
    },
    changed: () => lobbyChanged(),
    begun: id => bots.poke(id),
});
leagues.dressBots();
leagues.redoBarred();
const bots = new BotRunner({
    isBot: u => store.isBot(u),
    match: id => { const m = load(id); return m && { state: m.state, users: m.stored.users, watched: m.sockets.size > 0 }; },
    act: (id, coach, action) => { const m = load(id); if (m) perform(m, coach, action); },
});
// what the last run left unfinished: matches waiting on a computer, a post-game it had not done
setTimeout(() => {
    for (const id of store.liveMatches()) { try { bots.poke(id); } catch (e) { console.error(`match ${id}:`, e); } }
    for (const l of store.leagues()) for (const g of store.leagueGames(l.id)) if (g.status === 'live' && g.matchId && load(g.matchId)?.state.status === 'over') { try { leagues.matchOver(g.matchId); } catch (e) { console.error(`game ${g.id}:`, e); } }
}, 1000).unref();
const body = readBody;

route('GET', '/api/leagues', (req, res) => { json(res, 200, { leagues: leagues.list(needUser(req)) }); });
route('POST', '/api/leagues', async (req, res) => { const u = needUser(req); json(res, 200, { id: leagues.create(u, await body(req)) }); });
route('GET', '/api/leagues/:id', (req, res, [id]) => { json(res, 200, leagues.view(needUser(req), id!)); });
route('POST', '/api/leagues/:id', async (req, res, [id]) => { const u = needUser(req); leagues.update(u, id!, await body(req)); json(res, 200, leagues.view(u, id!)); });
route('POST', '/api/leagues/:id/join', async (req, res, [id]) => { const u = needUser(req); leagues.join(u, id!, (await body(req)).code); json(res, 200, leagues.view(u, id!)); });
route('POST', '/api/leagues/:id/teams', async (req, res, [id]) => { const u = needUser(req); leagues.register(u, id!, (await body(req)).teamId); json(res, 200, leagues.view(u, id!)); });
route('POST', '/api/leagues/:id/teams/:tid', async (req, res, [id, tid]) => { const u = needUser(req); leagues.setTeam(u, id!, tid!, (await body(req)).action); json(res, 200, leagues.view(u, id!)); });
route('POST', '/api/leagues/:id/challenges', async (req, res, [id]) => { const u = needUser(req), { gameId } = leagues.challenge(u, id!, await body(req)); json(res, 200, gameId ? { gameId } : leagues.view(u, id!)); });
route('POST', '/api/leagues/:id/bots', async (req, res, [id]) => { const u = needUser(req); leagues.addBot(u, id!, await body(req)); json(res, 200, leagues.view(u, id!)); });
route('POST', '/api/leagues/:id/bots/round', (req, res, [id]) => { const u = needUser(req); leagues.botRound(u, id!); json(res, 200, leagues.view(u, id!)); });
route('POST', '/api/leagues/:id/playoffs', async (req, res, [id]) => {
    const u = needUser(req), b = await body(req);
    if (b.action === 'cancel') leagues.cancelPlayoffs(u, id!); else leagues.startPlayoffs(u, id!, b);
    json(res, 200, leagues.view(u, id!));
});
route('POST', '/api/leagues/:id/fixtures/:fid', async (req, res, [id, fid]) => { const u = needUser(req); json(res, 200, leagues.playFixture(u, id!, fid!, (await body(req)).mode)); });
route('POST', '/api/leagues/:id/finish', async (req, res, [id]) => {
    const u = needUser(req), b = await body(req);
    if (b.action === 'reopen') leagues.unfinish(u, id!); else leagues.finish(u, id!);
    json(res, 200, leagues.view(u, id!));
});
route('POST', '/api/league-challenges/:id', async (req, res, [id]) => { const u = needUser(req); json(res, 200, leagues.answer(u, id!, (await body(req)).action)); });
route('GET', '/api/games/:id', (req, res, [id]) => { json(res, 200, leagues.game(needUser(req), id!)); });
route('POST', '/api/games/:id/events', async (req, res, [id]) => { const u = needUser(req); leagues.addEvent(u, id!, (await body(req)).body); json(res, 200, leagues.game(u, id!)); });
route('POST', '/api/games/:id/prepare', async (req, res, [id]) => { const u = needUser(req); leagues.prepare(u, id!, (await body(req)).picks); json(res, 200, leagues.game(u, id!)); });
route('POST', '/api/games/:id/call-off', async (req, res, [id]) => {
    const u = needUser(req);
    leagues.callOff(u, id!, (await body(req)).reason);
    json(res, 200, { ok: true });
});
route('POST', '/api/games/:id/result', async (req, res, [id]) => {
    const u = needUser(req);
    const b = await body(req);
    leagues.transition(u, id!, b.action, b.reason);
    json(res, 200, leagues.game(u, id!));
});

// "Something's wrong": a player's word from inside a league match, kept with the move it was at.
route('POST', '/api/matches/:id/report', async (req, res, [id]) => {
    const u = needUser(req), b = await body(req);
    const text = typeof b.text === 'string' ? b.text.trim().slice(0, 1000) : '';
    const m = load(id!);
    if (!m) throw new HttpError(404, 'No such match.');
    if (!text) throw new HttpError(400, 'Say what is wrong.');
    if (!chatLimit(`report:${u.toLowerCase()}`)) throw new HttpError(429, 'Slow down, herald.');
    store.addReport({ matchId: id!, seq: m.state.seq, half: m.state.half, turn: Math.max(m.state.turn.home, m.state.turn.away), user: u, text });
    console.log(`report on match ${id} at move ${m.state.seq} by ${u}: ${text}`);
    json(res, 200, { ok: true });
});
route('GET', '/api/leagues/:id/reports', (req, res, [id]) => {
    if (store.roleIn(id!, needUser(req)) !== 'commissioner') throw new HttpError(403, 'Only a commissioner reads the reports.');
    json(res, 200, { reports: store.reports(id!).map((r): MatchReport => {
        const m = load(r.matchId);
        return { ...r, title: m ? `${m.stored.setup.home.name} v ${m.stored.setup.away.name}` : 'A match', over: m?.state.status === 'over' };
    }) });
});
/** A finished match, to watch again: for anyone with the link, as the match itself was. Never before the end: the seed gives the dice away. */
route('GET', '/api/matches/:id/watch', (_q, res, [id]) => {
    const m = store.getMatch(id!), sum = store.matchSummary(id!);
    if (!m || !sum) throw new HttpError(404, 'No such match.');
    if (sum.status !== 'over') throw new HttpError(409, 'The replay can be watched once the match is over.');
    json(res, 200, { setup: m.setup, rosters: rostersOf(m), log: store.actions(id!), summary: sum, gameId: store.gameOfMatch(id!)?.id ?? null });
});
/** A finished match as a file (setup and every move), for the replay tools. Never while it is played: the seed gives the dice away. */
route('GET', '/api/matches/:id/replay', (req, res, [id]) => {
    const u = needUser(req), m = load(id!), g = store.gameOfMatch(id!);
    if (!m) throw new HttpError(404, 'No such match.');
    if (!g || store.roleIn(g.leagueId, u) !== 'commissioner') throw new HttpError(403, 'Only a commissioner can take the match away.');
    if (m.state.status !== 'over') throw new HttpError(409, 'Once the match is over.');
    json(res, 200, { setup: m.stored.setup, rosters: rostersOf(m.stored), log: store.actions(id!), ai: (['home', 'away'] as const).find(c => store.isBot(m.stored.users[c] ?? '')) ?? null }, { 'Content-Disposition': `attachment; filename="match-${id}.json"` });
});

route('POST', '/api/matches', async (req, res) => { needUser(req); json(res, 200, createLinkMatch((await readBody(req)) as unknown as CreateMatchRequest)); });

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
        res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream', 'Cache-Control': cache, ...SECURITY_HEADERS }).end(body);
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

const wss = new WebSocketServer({ server: http, path: '/ws', maxPayload: 64 * 1024 });
wss.on('error', e => console.error('websocket server:', e));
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
        return t && !t.retired ? [{ id: c.id, coach: c.username, teamId: t.id, team: t.name, race: t.race, tv: teamValue(t, c.ruleset), created: c.created, ruleset: c.ruleset, mode: c.mode }] : [];
    });
    const side = (id: string) => { const t = team(id); return { team: t?.name ?? '?', race: t?.race ?? '', coach: t?.owner ?? '?' }; };
    const friendlies = user ? leagues.friendlies(user, store.teamIds(user)).map(f => ({ id: f.id, home: side(f.home), away: side(f.away), score: f.score, status: f.status, updated: f.updated })) : [];
    return {
        online: [...seen.values()].sort((a, b) => a.username.localeCompare(b.username)),
        challenges,
        mine: user ? store.summaries({ user }, 40) : [],
        live: store.summaries({ status: 'live' }, 40),
        chat: store.chat(),
        friendlies,
        todo: user ? todoFor(user) : [],
    };
}

/** What waits on a coach: his move in a match first, then the leagues' and friendlies' business, newest first. */
function todoFor(user: string): Todo[] {
    const where = (mid: string) => { const g = store.gameOfMatch(mid); return g ? (g.leagueId ? store.league(g.leagueId)?.name ?? 'League' : 'Friendly') : 'Match'; };
    const moves: Todo[] = store.summaries({ user }, 40).filter(m => m.status === 'live' && m.awaiting && m.awaiting.toLowerCase() === user.toLowerCase()).map(m => ({
        kind: 'move', href: `/m/${m.id}`, title: 'Thy move',
        detail: `${m.home.team} v ${m.away.team} · ${m.score[0]} – ${m.score[1]}`, where: where(m.id) + (m.turn === 0 ? ' · before kick-off' : ` · half ${m.half}, turn ${m.turn}`), races: [m.home.race, m.away.race], at: m.updated,
    }));
    return [...moves, ...leagues.todo(user, store.teamIds(user)).sort((a, b) => b.at - a.at)];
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
    const conn: Conn = { user: sameOrigin(req) ? userOf(req) : null, lobby: false };
    conns.set(ws, conn);
    ws.on('error', e => { console.warn('socket error:', (e as Error).message); ws.terminate(); });   // unhandled, it would bring the server down
    const alive = { ok: true };
    ws.on('pong', () => { alive.ok = true; });
    const ping = setInterval(() => { if (!alive.ok) ws.terminate(); alive.ok = false; ws.ping(); }, 30_000);
    ws.on('close', () => { clearInterval(ping); conn.match?.sockets.delete(ws); conns.delete(ws); if (conn.user) lobbyChanged(); });
    if (conn.user) lobbyChanged();

    ws.on('message', raw => {
        let msg: ClientMsg;
        try { msg = JSON.parse(String(raw)); } catch { return; }
        if (!msg || typeof msg !== 'object') return;
        try { onMessage(ws, conn, msg); } catch (e) {
            console.error(e);
            send(ws, { t: 'error', message: 'Server error.' });
        }
    });
});

/** Play an action in a match, a person's or the computer's: checked by the rules, stored, and sent to everyone watching. */
function perform(m: Live, coach: Coach, action: Action) {
    const before = awaiting(m.state)?.coach;
    const r = apply(m.state, coach, action);
    store.appendAction(m.stored.id, m.state.seq, coach, action);
    m.state = r.state;
    m.events.push(...r.events);
    for (const s of m.sockets) send(s, { t: 'update', view: viewFor(m.state, 'spectator'), events: r.events, seq: m.state.seq });
    if (m.stored.users.home || m.stored.users.away) {
        store.setSummary(m.stored.id, summary(m));
        // The lobby only cares when the ball changes hands or the score moves.
        if (awaiting(m.state)?.coach !== before || r.events.some(e => e.e === 'touchdown' || e.e === 'gameOver')) lobbyChanged();
    }
    if (m.state.status === 'over') setImmediate(() => { try { leagues.matchOver(m.stored.id); lobbyChanged(); } catch (e) { console.error(`match ${m.stored.id}, after the end:`, e); } });
}

function onMessage(ws: WebSocket, conn: Conn, msg: ClientMsg) {
        if (msg.t === 'lobby') {
            conn.lobby = true;
            send(ws, { t: 'lobby', state: lobbyFor(conn.user) });
            return;
        }
        if (msg.t === 'chat') {
            const text = typeof msg.text === 'string' ? msg.text.trim().slice(0, 500) : '';
            if (!conn.user || !text) return;
            if (!chatLimit(conn.user.toLowerCase())) { send(ws, { t: 'error', message: 'Slow down, herald.' }); return; }
            const line = store.addChat(conn.user, text);
            for (const [s, c] of conns) if (c.lobby) send(s, { t: 'chat', line });
            return;
        }
        if (msg.t === 'join') {
            if (typeof msg.match !== 'string') return;
            const m = load(msg.match);
            if (!m) { send(ws, { t: 'error', message: 'No such match.' }); return; }
            conn.match?.sockets.delete(ws);
            conn.match = m;
            const u = m.stored.users, me = conn.user?.toLowerCase();
            const tok = typeof msg.token === 'string' ? msg.token : null;
            conn.seat = tok && tok === m.stored.tokens.home ? 'home'
                : tok && tok === m.stored.tokens.away ? 'away'
                : me && u.home?.toLowerCase() === me ? 'home'
                : me && u.away?.toLowerCase() === me ? 'away'
                : 'spectator';
            m.sockets.add(ws);
            const info: MatchInfo = { id: m.stored.id, rosters: rostersOf(m.stored), coaches: u, setup: { home: m.stored.setup.home, away: m.stored.setup.away }, ...(g => (g ? { gameId: g.id } : {}))(store.gameOfMatch(m.stored.id)) };
            send(ws, { t: 'joined', info, seat: conn.seat, view: viewFor(m.state, conn.seat), events: m.events, seq: m.state.seq });
            lobbyChanged();
            return;
        }
        if (msg.t === 'act') {
            const m = conn.match;
            if (!m || conn.seat === undefined || conn.seat === 'spectator') { send(ws, { t: 'error', message: 'You are not playing in this match.' }); return; }
            if (live.get(m.stored.id) !== m) { send(ws, { t: 'error', message: 'This match was called off.' }); return; }
            if (!msg.action || typeof msg.action !== 'object') return;
            const conceding = msg.action.t === 'concede';
            if (conceding) {
                if (m.state.status === 'over') { send(ws, { t: 'error', message: 'The match is already over.' }); return; }
                msg = { ...msg, action: { t: 'concede' }, seq: m.state.seq };   // whoever is to act, and whatever just happened
                console.log(`match ${m.stored.id}: ${conn.seat} concedes`);
            }
            if (msg.seq !== m.state.seq) { send(ws, { t: 'error', message: 'Out of date — refreshing.' }); send(ws, { t: 'update', view: viewFor(m.state, conn.seat), events: [], seq: m.state.seq }); return; }
            const w = awaiting(m.state);
            if (!conceding && (!w || w.coach !== conn.seat)) { send(ws, { t: 'error', message: 'Not your decision.' }); return; }
            {
                try { perform(m, conn.seat as Coach, msg.action); } catch (e) {
                    send(ws, { t: 'error', message: e instanceof IllegalAction ? 'That move is not allowed.' : 'Server error.' });
                    if (!(e instanceof IllegalAction)) console.error(e);
                    return;
                }
                bots.poke(m.stored.id);
            }
        }
}

process.on('unhandledRejection', e => console.error('unhandled rejection:', e));
// Railway stops the old process with SIGTERM on every deploy: finish quickly and cleanly.
for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => {
    console.log(`${sig}: closing`);
    bots.close();
    for (const ws of conns.keys()) ws.close(1012, 'Server restarting');
    http.close();
    store.close();
    process.exit(0);
});

http.on('clientError', (_e, socket) => { if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); else socket.destroy(); });
http.listen(PORT, () => console.log(`Blood Bowl server on http://localhost:${PORT} (web: ${WEB_DIST}, data: ${DB})`));

