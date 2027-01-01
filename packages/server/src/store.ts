// Persistence (SQLite via node:sqlite, one file).
// - matches: setup + the ordered actions are the truth; the rest is a summary for lists.
// - teams: an append-only ledger (team_entries); the team is folded from it.
// - users/sessions, open challenges, lobby chat.

import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Action, Coach, MatchSetup } from '@bb/rules';
import type { GameFacts, ChatLine, ChallengeStatus, Finish, LeaguePhase, Playoffs, EntryBody, GameMode, GameStatus, LeagueTeamStatus, LoggedEvent, MatchSummary, Picks, Role, Roster, TableEvent, Team, TeamEntry } from '@bb/shared';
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

export interface StoredLeague {
    id: string; name: string; ruleset: 'bb7' | 'bb11'; code: string | null; settings: unknown; created: number;
    phase: LeaguePhase; playoffs: Playoffs | null; finish: Finish | null;
}
export interface StoredChallenge {
    id: string; leagueId: string; from: string; to: string; mode: GameMode; note: string | null;
    status: ChallengeStatus; created: number; answered: number | null; gameId: string | null;
}
/** What a confirmed result has written to the ledgers, so a re-confirmed one writes only the difference. */
export interface Applied {
    treasury: Record<string, number>; fans: Record<string, number>; spp: Record<string, Record<string, number>>;
    /** Sevens: `side:pid:skill` → the value it added; `side:pid` → what came of an offer. */
    skills?: Record<string, number>; offers?: Record<string, 'kept' | 'gone'>;
    /** `side:pid` → the ledger entry of his injury or death (revoked if the report changes), and of his return after a missed game. */
    injuries?: Record<string, { id: number; result: string }>; recovered?: Record<string, number>;
}
/** An app game before its match: the inducements chosen, and what they took from each treasury. */
export interface Prep { picks: Partial<Record<Coach, Picks>>; spent?: Record<Coach, number> }
export interface StoredGame {
    id: string; leagueId: string; home: string; away: string; mode: GameMode; matchId: string | null;
    /** The two teams as they stood when the challenge was accepted. */
    teams: { home: Team; away: Team };
    status: GameStatus; submittedBy: string | null; confirmedBy: string | null; dispute: string | null;
    applied: Applied | null; created: number; updated: number;
    calledOff: { by: string; reason: string; at: number } | null;
    /** A play-off game: its fixture in the league's bracket. */
    fixture: string | null;
    /** A friendly (no league: leagueId ''): its format. */
    ruleset: 'bb7' | 'bb11' | null;
    prep: Prep | null;
    /** What a confirmed game leaves for the record (shared/facts.ts). */
    facts: GameFacts | null;
}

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
            CREATE TABLE IF NOT EXISTS leagues (
                id TEXT PRIMARY KEY, name TEXT NOT NULL, ruleset TEXT NOT NULL, code TEXT, settings TEXT NOT NULL, created INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS league_members (
                league_id TEXT NOT NULL, username TEXT NOT NULL COLLATE NOCASE, role TEXT NOT NULL, joined INTEGER NOT NULL,
                PRIMARY KEY (league_id, username)
            );
            CREATE TABLE IF NOT EXISTS league_teams (
                league_id TEXT NOT NULL, team_id TEXT NOT NULL, status TEXT NOT NULL, joined INTEGER NOT NULL,
                PRIMARY KEY (league_id, team_id)
            );
            CREATE TABLE IF NOT EXISTS league_challenges (
                id TEXT PRIMARY KEY, league_id TEXT NOT NULL, from_team TEXT NOT NULL, to_team TEXT NOT NULL, mode TEXT NOT NULL, note TEXT,
                status TEXT NOT NULL, created INTEGER NOT NULL, answered INTEGER, game_id TEXT
            );
            CREATE TABLE IF NOT EXISTS league_games (
                id TEXT PRIMARY KEY, league_id TEXT NOT NULL, home_team TEXT NOT NULL, away_team TEXT NOT NULL, mode TEXT NOT NULL,
                match_id TEXT, teams TEXT NOT NULL, status TEXT NOT NULL, submitted_by TEXT, confirmed_by TEXT, dispute TEXT,
                applied TEXT, created INTEGER NOT NULL, updated INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS league_games_match ON league_games (match_id);
            CREATE TABLE IF NOT EXISTS league_game_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT, game_id TEXT NOT NULL, author TEXT NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS league_game_events_game ON league_game_events (game_id, id);
            CREATE TABLE IF NOT EXISTS resets (
                token_hash TEXT PRIMARY KEY, username TEXT NOT NULL COLLATE NOCASE, expires INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS reports (
                id INTEGER PRIMARY KEY AUTOINCREMENT, match_id TEXT NOT NULL, seq INTEGER NOT NULL, half INTEGER NOT NULL, turn INTEGER NOT NULL,
                username TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL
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
        // A league game called off by a commissioner: kept, with who and why, but out of the league's lists.
        this.addColumn('league_games', 'called_off', 'TEXT');
        // Play-offs and the end of a league: the phase, the bracket, the podium and prizes; a game's fixture.
        this.addColumn('leagues', 'phase', "TEXT NOT NULL DEFAULT 'regular'");
        this.addColumn('leagues', 'playoffs', 'TEXT');
        this.addColumn('leagues', 'finish', 'TEXT');
        this.addColumn('league_games', 'fixture', 'TEXT');
        // Friendlies played on the table: a game with no league (league_id ''), its format kept on the game.
        this.addColumn('league_games', 'ruleset', 'TEXT');
        // The report and the facts of a confirmed game, for profiles and records.
        this.addColumn('league_games', 'facts', 'TEXT');
        // A coach's profile.
        this.addColumn('users', 'crest', 'TEXT');
        this.addColumn('users', 'motto', 'TEXT');
        // A computer coach: nobody can sign in as one.
        this.addColumn('users', 'bot', 'INTEGER NOT NULL DEFAULT 0');
        // Inducements chosen before an app game's match.
        this.addColumn('league_games', 'prep', 'TEXT');
        // A lobby challenge says where it would be played: in the app, or on the table (a friendly with the companion).
        this.addColumn('challenges', 'mode', "TEXT NOT NULL DEFAULT 'app'");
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

    /** The match as last summed up while it was played (its score then, whatever the rules say today). */
    matchSummary(id: string): MatchSummary | null {
        const r = this.db.prepare('SELECT summary FROM matches WHERE id = ?').get(id) as Row | undefined;
        return r?.summary ? JSON.parse(r.summary as string) : null;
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
    /** The coach who looks after the site: the first account, unless SITE_KEEPER names another. */
    firstUser(): string | null { return ((this.db.prepare('SELECT username FROM users WHERE bot = 0 ORDER BY created, rowid LIMIT 1').get() as Row | undefined)?.username as string) ?? null; }
    createBot(username: string) { this.db.prepare(`INSERT INTO users (username, password_hash, created, bot) VALUES (?, 'none', ?, 1)`).run(username, Date.now()); }
    isBot(username: string): boolean { return !!this.db.prepare('SELECT 1 FROM users WHERE username = ? AND bot = 1').get(username); }
    /** Matches still being played, by id. */
    liveMatches(): string[] { return (this.db.prepare(`SELECT id FROM matches WHERE status = 'live' AND summary IS NOT NULL`).all() as { id: string }[]).map(r => r.id); }
    profile(username: string): { username: string; joined: number; crest: string | null; motto: string | null } | null {
        const r = this.db.prepare('SELECT username, created, crest, motto FROM users WHERE username = ?').get(username) as Row | undefined;
        return r ? { username: r.username as string, joined: r.created as number, crest: (r.crest as string) ?? null, motto: (r.motto as string) ?? null } : null;
    }
    setProfile(username: string, crest: string | null, motto: string | null) { this.db.prepare('UPDATE users SET crest = ?, motto = ? WHERE username = ?').run(crest, motto, username); }

    /** A password link: one at a time per coach. Only the token's hash is kept. */
    addReset(hash: string, username: string, expires: number) {
        this.db.prepare('DELETE FROM resets WHERE username = ? OR expires < ?').run(username, Date.now());
        this.db.prepare('INSERT INTO resets (token_hash, username, expires) VALUES (?, ?, ?)').run(hash, username, expires);
    }
    resetUser(hash: string): string | null {
        return ((this.db.prepare('SELECT username FROM resets WHERE token_hash = ? AND expires > ?').get(hash, Date.now()) as Row | undefined)?.username as string) ?? null;
    }
    /** A new password: the link is spent and the coach is signed out everywhere. */
    setPassword(username: string, hash: string) {
        this.transaction(() => {
            this.db.prepare('UPDATE users SET password_hash = ? WHERE username = ?').run(hash, username);
            this.db.prepare('DELETE FROM resets WHERE username = ?').run(username);
            this.db.prepare('DELETE FROM sessions WHERE username = ? COLLATE NOCASE').run(username);
        });
    }

    /** A copy of the whole database in one file, without the sessions and password links (nobody can sign in with them). */
    copyTo(path: string) {
        this.db.prepare('VACUUM INTO ?').run(path);
        const c = new DatabaseSync(path);
        try { c.exec('DELETE FROM sessions; DELETE FROM resets; VACUUM;'); } finally { c.close(); }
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
    appendEntry(teamId: string, body: EntryBody, author: string, source = 'manual', reason?: string): number {
        const r = this.db.prepare('INSERT INTO team_entries (team_id, body, author, reason, source, at) VALUES (?, ?, ?, ?, ?, ?)')
            .run(teamId, JSON.stringify(body), author, reason ?? null, source, Date.now());
        return Number(r.lastInsertRowid);
    }

    /** Permanently remove a team and its whole ledger (the caller checks it is retired and the author owns it). */
    deleteTeam(teamId: string) {
        this.db.prepare('DELETE FROM team_entries WHERE team_id = ?').run(teamId);
        this.db.prepare('DELETE FROM challenges WHERE team_id = ?').run(teamId);
        this.db.prepare('DELETE FROM teams WHERE id = ?').run(teamId);
    }

    // ── challenges & chat ────────────────────────────────────────────────

    addChallenge(id: string, username: string, teamId: string, ruleset: 'bb7' | 'bb11' = 'bb7', mode: 'app' | 'table' = 'app') {
        this.db.prepare('INSERT INTO challenges (id, username, team_id, created, ruleset, mode) VALUES (?, ?, ?, ?, ?, ?)').run(id, username, teamId, Date.now(), ruleset, mode);
    }
    challenges(): { id: string; username: string; teamId: string; created: number; ruleset: 'bb7' | 'bb11'; mode: 'app' | 'table' }[] {
        return (this.db.prepare('SELECT * FROM challenges ORDER BY created').all() as Row[])
            .map(r => ({ id: r.id as string, username: r.username as string, teamId: r.team_id as string, created: r.created as number,
                ruleset: r.ruleset === 'bb11' ? 'bb11' as const : 'bb7' as const, mode: r.mode === 'table' ? 'table' as const : 'app' as const }));
    }
    removeChallenge(id: string) { this.db.prepare('DELETE FROM challenges WHERE id = ?').run(id); }

    // ── leagues ──────────────────────────────────────────────────────────

    createLeague(l: Omit<StoredLeague, 'created' | 'phase' | 'playoffs' | 'finish'>, commissioner: string) {
        const now = Date.now();
        this.db.prepare('INSERT INTO leagues (id, name, ruleset, code, settings, created) VALUES (?, ?, ?, ?, ?, ?)')
            .run(l.id, l.name, l.ruleset, l.code, JSON.stringify(l.settings), now);
        this.addMember(l.id, commissioner, 'commissioner');
    }
    private leagueRow = (r: Row): StoredLeague => ({
        id: r.id as string, name: r.name as string, ruleset: r.ruleset === 'bb11' ? 'bb11' : 'bb7', code: (r.code as string) ?? null,
        settings: JSON.parse(r.settings as string), created: r.created as number,
        phase: (r.phase as LeaguePhase) ?? 'regular', playoffs: r.playoffs ? JSON.parse(r.playoffs as string) : null, finish: r.finish ? JSON.parse(r.finish as string) : null,
    });
    leagues(): StoredLeague[] { return (this.db.prepare('SELECT * FROM leagues ORDER BY created DESC').all() as Row[]).map(this.leagueRow); }
    league(id: string): StoredLeague | null {
        const r = this.db.prepare('SELECT * FROM leagues WHERE id = ?').get(id) as Row | undefined;
        return r ? this.leagueRow(r) : null;
    }
    updateLeague(id: string, f: { name?: string; code?: string | null; settings?: unknown; phase?: LeaguePhase; playoffs?: Playoffs | null; finish?: Finish | null }) {
        if (f.phase !== undefined) this.db.prepare('UPDATE leagues SET phase = ? WHERE id = ?').run(f.phase, id);
        if (f.playoffs !== undefined) this.db.prepare('UPDATE leagues SET playoffs = ? WHERE id = ?').run(f.playoffs && JSON.stringify(f.playoffs), id);
        if (f.finish !== undefined) this.db.prepare('UPDATE leagues SET finish = ? WHERE id = ?').run(f.finish && JSON.stringify(f.finish), id);
        if (f.name !== undefined) this.db.prepare('UPDATE leagues SET name = ? WHERE id = ?').run(f.name, id);
        if (f.code !== undefined) this.db.prepare('UPDATE leagues SET code = ? WHERE id = ?').run(f.code, id);
        if (f.settings !== undefined) this.db.prepare('UPDATE leagues SET settings = ? WHERE id = ?').run(JSON.stringify(f.settings), id);
    }

    members(leagueId: string): { username: string; role: Role; joined: number }[] {
        return (this.db.prepare('SELECT * FROM league_members WHERE league_id = ? ORDER BY joined').all(leagueId) as Row[])
            .map(r => ({ username: r.username as string, role: r.role === 'commissioner' ? 'commissioner' : 'coach', joined: r.joined as number }));
    }
    addMember(leagueId: string, username: string, role: Role) {
        this.db.prepare('INSERT OR IGNORE INTO league_members (league_id, username, role, joined) VALUES (?, ?, ?, ?)').run(leagueId, username, role, Date.now());
    }
    setRole(leagueId: string, username: string, role: Role) {
        this.db.prepare('UPDATE league_members SET role = ? WHERE league_id = ? AND username = ?').run(role, leagueId, username);
    }
    roleIn(leagueId: string, username: string): Role | null {
        const r = this.db.prepare('SELECT role FROM league_members WHERE league_id = ? AND username = ?').get(leagueId, username) as Row | undefined;
        return r ? (r.role === 'commissioner' ? 'commissioner' : 'coach') : null;
    }

    leagueTeams(leagueId: string): { teamId: string; status: LeagueTeamStatus; joined: number }[] {
        return (this.db.prepare('SELECT * FROM league_teams WHERE league_id = ? ORDER BY joined').all(leagueId) as Row[])
            .map(r => ({ teamId: r.team_id as string, status: r.status as LeagueTeamStatus, joined: r.joined as number }));
    }
    /** The leagues a team is in (any status). */
    leaguesOfTeam(teamId: string): { leagueId: string; status: LeagueTeamStatus }[] {
        return (this.db.prepare('SELECT league_id, status FROM league_teams WHERE team_id = ?').all(teamId) as Row[])
            .map(r => ({ leagueId: r.league_id as string, status: r.status as LeagueTeamStatus }));
    }
    setLeagueTeam(leagueId: string, teamId: string, status: LeagueTeamStatus) {
        this.db.prepare(`INSERT INTO league_teams (league_id, team_id, status, joined) VALUES (?, ?, ?, ?)
                         ON CONFLICT (league_id, team_id) DO UPDATE SET status = excluded.status`).run(leagueId, teamId, status, Date.now());
    }

    private chalRow = (r: Row): StoredChallenge => ({
        id: r.id as string, leagueId: r.league_id as string, from: r.from_team as string, to: r.to_team as string, mode: r.mode as GameMode,
        note: (r.note as string) ?? null, status: r.status as ChallengeStatus, created: r.created as number,
        answered: (r.answered as number) ?? null, gameId: (r.game_id as string) ?? null,
    });
    leagueChallenges(leagueId: string): StoredChallenge[] {
        return (this.db.prepare('SELECT * FROM league_challenges WHERE league_id = ? ORDER BY created DESC').all(leagueId) as Row[]).map(this.chalRow);
    }
    leagueChallenge(id: string): StoredChallenge | null {
        const r = this.db.prepare('SELECT * FROM league_challenges WHERE id = ?').get(id) as Row | undefined;
        return r ? this.chalRow(r) : null;
    }
    addLeagueChallenge(c: Omit<StoredChallenge, 'status' | 'created' | 'answered' | 'gameId'>) {
        this.db.prepare('INSERT INTO league_challenges (id, league_id, from_team, to_team, mode, note, status, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
            .run(c.id, c.leagueId, c.from, c.to, c.mode, c.note, 'open', Date.now());
    }
    answerChallenge(id: string, status: ChallengeStatus, gameId: string | null = null) {
        this.db.prepare('UPDATE league_challenges SET status = ?, answered = ?, game_id = ? WHERE id = ?').run(status, Date.now(), gameId, id);
    }

    private gameRow = (r: Row): StoredGame => ({
        id: r.id as string, leagueId: r.league_id as string, home: r.home_team as string, away: r.away_team as string, mode: r.mode as GameMode,
        matchId: (r.match_id as string) ?? null, teams: JSON.parse(r.teams as string), status: r.status as GameStatus,
        submittedBy: (r.submitted_by as string) ?? null, confirmedBy: (r.confirmed_by as string) ?? null, dispute: (r.dispute as string) ?? null,
        applied: r.applied ? JSON.parse(r.applied as string) : null, created: r.created as number, updated: r.updated as number,
        calledOff: r.called_off ? JSON.parse(r.called_off as string) : null,
        fixture: (r.fixture as string) ?? null,
        ruleset: r.ruleset === 'bb11' ? 'bb11' : r.ruleset === 'bb7' ? 'bb7' : null,
        prep: r.prep ? JSON.parse(r.prep as string) : null,
        facts: r.facts ? JSON.parse(r.facts as string) : null,
    });
    leagueGames(leagueId: string): StoredGame[] {
        return (this.db.prepare('SELECT * FROM league_games WHERE league_id = ? AND called_off IS NULL ORDER BY created DESC').all(leagueId) as Row[]).map(this.gameRow);
    }
    /** Every confirmed game, friendlies on the table included, oldest first. */
    confirmedGames(): StoredGame[] {
        return (this.db.prepare(`SELECT * FROM league_games WHERE status = 'confirmed' AND called_off IS NULL ORDER BY created`).all() as Row[]).map(this.gameRow);
    }
    setFacts(id: string, f: GameFacts) { this.db.prepare('UPDATE league_games SET facts = ? WHERE id = ?').run(JSON.stringify(f), id); }
    leagueGame(id: string): StoredGame | null {
        const r = this.db.prepare('SELECT * FROM league_games WHERE id = ?').get(id) as Row | undefined;
        return r ? this.gameRow(r) : null;
    }
    /** Friendlies on the table (games with no league) that one of these teams plays in, newest first. */
    /** A team's league games and friendlies (not called off), newest first. */
    gamesOfTeam(teamId: string, limit = 40): StoredGame[] {
        return (this.db.prepare(`SELECT * FROM league_games WHERE called_off IS NULL AND (home_team = ? OR away_team = ?) ORDER BY updated DESC LIMIT ?`)
            .all(teamId, teamId, limit) as Row[]).map(this.gameRow);
    }
    /** The lobby matches a team played or plays, with its side, newest first. */
    matchesOfTeam(teamId: string, limit = 20): { summary: MatchSummary; side: Coach }[] {
        return (this.db.prepare(`SELECT summary, home_team FROM matches WHERE summary IS NOT NULL AND (home_team = ? OR away_team = ?) ORDER BY updated DESC LIMIT ?`)
            .all(teamId, teamId, limit) as { summary: string; home_team: string | null }[])
            .map(r => ({ summary: JSON.parse(r.summary), side: r.home_team === teamId ? 'home' : 'away' }));
    }
    friendlies(teamIds: string[], limit = 20): StoredGame[] {
        if (!teamIds.length) return [];
        const q = teamIds.map(() => '?').join(',');
        return (this.db.prepare(`SELECT * FROM league_games WHERE league_id = '' AND called_off IS NULL AND (home_team IN (${q}) OR away_team IN (${q})) ORDER BY updated DESC LIMIT ?`)
            .all(...teamIds, ...teamIds, limit) as Row[]).map(this.gameRow);
    }
    gameOfMatch(matchId: string): StoredGame | null {
        const r = this.db.prepare('SELECT * FROM league_games WHERE match_id = ?').get(matchId) as Row | undefined;
        return r ? this.gameRow(r) : null;
    }
    createGame(g: Pick<StoredGame, 'id' | 'leagueId' | 'home' | 'away' | 'mode' | 'matchId' | 'teams'> & { fixture?: string | null; ruleset?: 'bb7' | 'bb11' }) {
        const now = Date.now();
        this.db.prepare(`INSERT INTO league_games (id, league_id, home_team, away_team, mode, match_id, teams, status, created, updated, fixture, ruleset)
                         VALUES (?, ?, ?, ?, ?, ?, ?, 'live', ?, ?, ?, ?)`).run(g.id, g.leagueId, g.home, g.away, g.mode, g.matchId, JSON.stringify(g.teams), now, now, g.fixture ?? null, g.ruleset ?? null);
    }
    updateGame(id: string, f: Partial<Pick<StoredGame, 'status' | 'submittedBy' | 'confirmedBy' | 'dispute' | 'applied' | 'prep' | 'matchId' | 'teams' | 'facts'>>) {
        const cols: Record<string, string> = { status: 'status', submittedBy: 'submitted_by', confirmedBy: 'confirmed_by', dispute: 'dispute', applied: 'applied', prep: 'prep', facts: 'facts', matchId: 'match_id', teams: 'teams' };
        for (const [k, v] of Object.entries(f)) {
            if (v === undefined) continue;
            this.db.prepare(`UPDATE league_games SET ${cols[k]} = ? WHERE id = ?`).run(v !== null && typeof v === 'object' ? JSON.stringify(v) : (v as string | null), id);
        }
        this.db.prepare('UPDATE league_games SET updated = ? WHERE id = ?').run(Date.now(), id);
    }

    callOffGame(id: string, by: string, reason: string) {
        this.db.prepare('UPDATE league_games SET called_off = ?, updated = ? WHERE id = ?').run(JSON.stringify({ by, reason, at: Date.now() }), Date.now(), id);
    }

    /** Remove a match and its actions for good (an app match whose league game was called off). */
    deleteMatch(id: string) {
        this.db.prepare('DELETE FROM match_actions WHERE match_id = ?').run(id);
        this.db.prepare('DELETE FROM matches WHERE id = ?').run(id);
    }

    gameEvents(gameId: string): LoggedEvent[] {
        return (this.db.prepare('SELECT * FROM league_game_events WHERE game_id = ? ORDER BY id').all(gameId) as Row[])
            .map(r => ({ id: r.id as number, author: r.author as string, at: r.at as number, body: JSON.parse(r.body as string) as TableEvent }));
    }
    addGameEvent(gameId: string, author: string, body: TableEvent): number {
        const r = this.db.prepare('INSERT INTO league_game_events (game_id, author, body, at) VALUES (?, ?, ?, ?)').run(gameId, author, JSON.stringify(body), Date.now());
        this.db.prepare('UPDATE league_games SET updated = ? WHERE id = ?').run(Date.now(), gameId);
        return Number(r.lastInsertRowid);
    }

    /** Several writes that stand or fall together. */
    transaction<T>(f: () => T): T {
        this.db.exec('BEGIN');
        try { const r = f(); this.db.exec('COMMIT'); return r; } catch (e) { this.db.exec('ROLLBACK'); throw e; }
    }

    // ── reports from inside a match ──────────────────────────────────────

    addReport(r: { matchId: string; seq: number; half: number; turn: number; user: string; text: string }) {
        this.db.prepare('INSERT INTO reports (match_id, seq, half, turn, username, text, at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(r.matchId, r.seq, r.half, r.turn, r.user, r.text, Date.now());
    }
    /** The reports from a league's matches, newest first. */
    reports(leagueId: string): { id: number; matchId: string; gameId: string; seq: number; half: number; turn: number; user: string; text: string; at: number }[] {
        return (this.db.prepare('SELECT r.*, g.id AS game_id FROM reports r JOIN league_games g ON g.match_id = r.match_id WHERE g.league_id = ? ORDER BY r.id DESC LIMIT 200').all(leagueId) as Row[])
            .map(r => ({ id: r.id as number, matchId: r.match_id as string, gameId: r.game_id as string, seq: r.seq as number, half: r.half as number, turn: r.turn as number, user: r.username as string, text: r.text as string, at: r.at as number }));
    }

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
