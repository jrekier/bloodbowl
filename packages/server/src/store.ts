// Persistence (SQLite via node:sqlite, one file).
// - matches: setup + the ordered actions are the truth; the rest is a summary for lists.
// - teams: an append-only ledger (team_entries); the team is folded from it.
// - users/sessions, open challenges, lobby chat.

import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Action, Coach, MatchSetup } from '@bb/rules';
import type { ChatLine, EntryBody, MatchSummary, Roster, TeamEntry } from '@bb/shared';
import type { DatabaseSync as DB } from 'node:sqlite';

// Loaded via require: bundlers (vitest) don't know node:sqlite is a builtin yet.
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');

export interface StoredMatch {
    id: string;
    setup: MatchSetup;
    rosters: Record<Coach, Roster> | null;     // null: an old link-only match, drawn from the demo rosters
    homeKey: string;
    awayKey: string;
    tokens: Record<Coach, string>;
    users: Record<Coach, string | null>;
    created: number;
}

type Row = Record<string, string | number | null>;

export class Store {
    private db: DB;

    close() { try { this.db.close(); } catch { /* already closed */ } }

    constructor(path: string) {
        if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
        this.db = new DatabaseSync(path);
        this.db.exec(`
            PRAGMA journal_mode = WAL;
            CREATE TABLE IF NOT EXISTS matches (
                id TEXT PRIMARY KEY, setup TEXT NOT NULL, home_key TEXT NOT NULL, away_key TEXT NOT NULL,
                home_token TEXT NOT NULL, away_token TEXT NOT NULL, created INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS match_actions (
                match_id TEXT NOT NULL, seq INTEGER NOT NULL, coach TEXT NOT NULL, action TEXT NOT NULL, at INTEGER NOT NULL,
                PRIMARY KEY (match_id, seq)
            );
            CREATE TABLE IF NOT EXISTS users (
                username TEXT PRIMARY KEY COLLATE NOCASE, password_hash TEXT NOT NULL, created INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS sessions (
                token TEXT PRIMARY KEY, username TEXT NOT NULL, created INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS teams (
                id TEXT PRIMARY KEY, owner TEXT NOT NULL COLLATE NOCASE, created INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS team_entries (
                id INTEGER PRIMARY KEY AUTOINCREMENT, team_id TEXT NOT NULL, body TEXT NOT NULL,
                author TEXT NOT NULL, reason TEXT, source TEXT NOT NULL, at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS team_entries_team ON team_entries (team_id, id);
            CREATE TABLE IF NOT EXISTS challenges (
                id TEXT PRIMARY KEY, username TEXT NOT NULL, team_id TEXT NOT NULL, created INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS chat (
                id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL
            );
        `);
        // Matches grew coaches, team snapshots and a summary for the lobby.
        this.addColumn('matches', 'rosters', 'TEXT');
        this.addColumn('matches', 'home_user', 'TEXT');
        this.addColumn('matches', 'away_user', 'TEXT');
        this.addColumn('matches', 'home_team', 'TEXT');
        this.addColumn('matches', 'away_team', 'TEXT');
        this.addColumn('matches', 'summary', 'TEXT');
        this.addColumn('matches', 'status', "TEXT NOT NULL DEFAULT 'live'");
        this.addColumn('matches', 'updated', 'INTEGER NOT NULL DEFAULT 0');
        // Challenges name their format: Sevens unless Classic was asked for.
        this.addColumn('challenges', 'ruleset', "TEXT NOT NULL DEFAULT 'bb7'");
    }

    private addColumn(table: string, column: string, decl: string) {
        const cols = (this.db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map(c => c.name);
        if (!cols.includes(column)) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${decl}`);
    }

    // ── matches ──────────────────────────────────────────────────────────

    createMatch(m: StoredMatch & { teams?: Record<Coach, string | null> }) {
        this.db.prepare(`INSERT INTO matches (id, setup, home_key, away_key, home_token, away_token, created, rosters, home_user, away_user, home_team, away_team, updated)
                         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(m.id, JSON.stringify(m.setup), m.homeKey, m.awayKey, m.tokens.home, m.tokens.away, m.created,
                m.rosters ? JSON.stringify(m.rosters) : null, m.users.home, m.users.away, m.teams?.home ?? null, m.teams?.away ?? null, m.created);
    }

    getMatch(id: string): StoredMatch | null {
        const r = this.db.prepare('SELECT * FROM matches WHERE id = ?').get(id) as Row | undefined;
        if (!r) return null;
        return {
            id, setup: JSON.parse(r.setup as string), homeKey: r.home_key as string, awayKey: r.away_key as string,
            rosters: r.rosters ? JSON.parse(r.rosters as string) : null,
            tokens: { home: r.home_token as string, away: r.away_token as string },
            users: { home: (r.home_user as string) ?? null, away: (r.away_user as string) ?? null },
            created: r.created as number,
        };
    }

    actions(id: string): { coach: Coach; action: Action }[] {
        return (this.db.prepare('SELECT coach, action FROM match_actions WHERE match_id = ? ORDER BY seq').all(id) as { coach: string; action: string }[])
            .map(r => ({ coach: r.coach as Coach, action: JSON.parse(r.action) }));
    }

    appendAction(id: string, seq: number, coach: Coach, action: Action) {
        this.db.prepare('INSERT INTO match_actions (match_id, seq, coach, action, at) VALUES (?, ?, ?, ?, ?)')
            .run(id, seq, coach, JSON.stringify(action), Date.now());
    }

    setSummary(id: string, s: MatchSummary) {
        this.db.prepare('UPDATE matches SET summary = ?, status = ?, updated = ? WHERE id = ?').run(JSON.stringify(s), s.status, s.updated, id);
    }

    /** Matches with coaches (lobby matches), newest first. */
    summaries(filter: { user?: string; status?: 'live' | 'over' }, limit = 50): MatchSummary[] {
        const where: string[] = ['summary IS NOT NULL', '(home_user IS NOT NULL OR away_user IS NOT NULL)'];
        const args: (string | number)[] = [];
        if (filter.user) { where.push('(home_user = ? COLLATE NOCASE OR away_user = ? COLLATE NOCASE)'); args.push(filter.user, filter.user); }
        if (filter.status) { where.push('status = ?'); args.push(filter.status); }
        return (this.db.prepare(`SELECT summary FROM matches WHERE ${where.join(' AND ')} ORDER BY updated DESC LIMIT ${limit}`).all(...args) as { summary: string }[])
            .map(r => JSON.parse(r.summary));
    }

    // ── users & sessions ─────────────────────────────────────────────────

    createUser(username: string, hash: string) {
        this.db.prepare('INSERT INTO users (username, password_hash, created) VALUES (?, ?, ?)').run(username, hash, Date.now());
    }
    getUser(username: string): { username: string; hash: string } | null {
        const r = this.db.prepare('SELECT username, password_hash FROM users WHERE username = ?').get(username) as Row | undefined;
        return r ? { username: r.username as string, hash: r.password_hash as string } : null;
    }
    createSession(token: string, username: string) {
        this.db.prepare('INSERT INTO sessions (token, username, created) VALUES (?, ?, ?)').run(token, username, Date.now());
    }
    sessionUser(token: string): string | null {
        const r = this.db.prepare('SELECT username FROM sessions WHERE token = ?').get(token) as Row | undefined;
        return (r?.username as string) ?? null;
    }
    deleteSession(token: string) { this.db.prepare('DELETE FROM sessions WHERE token = ?').run(token); }

    // ── teams (the ledger) ───────────────────────────────────────────────

    createTeam(id: string, owner: string) {
        this.db.prepare('INSERT INTO teams (id, owner, created) VALUES (?, ?, ?)').run(id, owner, Date.now());
    }
    teamOwner(id: string): string | null {
        const r = this.db.prepare('SELECT owner FROM teams WHERE id = ?').get(id) as Row | undefined;
        return (r?.owner as string) ?? null;
    }
    teamIds(owner: string): string[] {
        return (this.db.prepare('SELECT id FROM teams WHERE owner = ? ORDER BY created').all(owner) as { id: string }[]).map(r => r.id);
    }
    entries(teamId: string): TeamEntry[] {
        return (this.db.prepare('SELECT * FROM team_entries WHERE team_id = ? ORDER BY id').all(teamId) as Row[]).map(r => ({
            id: r.id as number, teamId, body: JSON.parse(r.body as string) as EntryBody, author: r.author as string,
            ...(r.reason ? { reason: r.reason as string } : {}), source: r.source as string, at: r.at as number,
        }));
    }
    appendEntry(teamId: string, body: EntryBody, author: string, source = 'manual', reason?: string) {
        this.db.prepare('INSERT INTO team_entries (team_id, body, author, reason, source, at) VALUES (?, ?, ?, ?, ?, ?)')
            .run(teamId, JSON.stringify(body), author, reason ?? null, source, Date.now());
    }

    /** Permanently remove a team and its whole ledger (the caller checks it is retired and the author owns it). */
    deleteTeam(teamId: string) {
        this.db.prepare('DELETE FROM team_entries WHERE team_id = ?').run(teamId);
        this.db.prepare('DELETE FROM challenges WHERE team_id = ?').run(teamId);
        this.db.prepare('DELETE FROM teams WHERE id = ?').run(teamId);
    }

    // ── challenges & chat ────────────────────────────────────────────────

    addChallenge(id: string, username: string, teamId: string, ruleset: 'bb7' | 'bb11' = 'bb7') {
        this.db.prepare('INSERT INTO challenges (id, username, team_id, created, ruleset) VALUES (?, ?, ?, ?, ?)').run(id, username, teamId, Date.now(), ruleset);
    }
    challenges(): { id: string; username: string; teamId: string; created: number; ruleset: 'bb7' | 'bb11' }[] {
        return (this.db.prepare('SELECT * FROM challenges ORDER BY created').all() as Row[])
            .map(r => ({ id: r.id as string, username: r.username as string, teamId: r.team_id as string, created: r.created as number,
                ruleset: r.ruleset === 'bb11' ? 'bb11' as const : 'bb7' as const }));
    }
    removeChallenge(id: string) { this.db.prepare('DELETE FROM challenges WHERE id = ?').run(id); }

    addChat(username: string, text: string): ChatLine {
        const at = Date.now();
        const r = this.db.prepare('INSERT INTO chat (username, text, at) VALUES (?, ?, ?)').run(username, text, at);
        this.db.prepare('DELETE FROM chat WHERE id <= ?').run(Number(r.lastInsertRowid) - 200);
        return { id: Number(r.lastInsertRowid), user: username, text, at };
    }
    chat(limit = 60): ChatLine[] {
        return (this.db.prepare('SELECT * FROM chat ORDER BY id DESC LIMIT ?').all(limit) as Row[]).reverse()
            .map(r => ({ id: r.id as number, user: r.username as string, text: r.text as string, at: r.at as number }));
    }
}
