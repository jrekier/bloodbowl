// Match persistence: a match is its setup plus the ordered actions (that's all
// that is stored). SQLite via node:sqlite; one file, path from DB_PATH.

import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Action, Coach, MatchSetup } from '@bb/rules';
import type { DatabaseSync as DB } from 'node:sqlite';

// Loaded via require: bundlers (vitest) don't know node:sqlite is a builtin yet.
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');

export interface StoredMatch {
    id: string;
    setup: MatchSetup;
    homeKey: string;
    awayKey: string;
    tokens: Record<Coach, string>;
    created: number;
}

export class Store {
    private db: DB;

    constructor(path: string) {
        if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
        this.db = new DatabaseSync(path);
        this.db.exec(`
            CREATE TABLE IF NOT EXISTS matches (
                id TEXT PRIMARY KEY, setup TEXT NOT NULL, home_key TEXT NOT NULL, away_key TEXT NOT NULL,
                home_token TEXT NOT NULL, away_token TEXT NOT NULL, created INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS match_actions (
                match_id TEXT NOT NULL, seq INTEGER NOT NULL, coach TEXT NOT NULL, action TEXT NOT NULL, at INTEGER NOT NULL,
                PRIMARY KEY (match_id, seq)
            );
        `);
    }

    createMatch(m: StoredMatch) {
        this.db.prepare('INSERT INTO matches (id, setup, home_key, away_key, home_token, away_token, created) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run(m.id, JSON.stringify(m.setup), m.homeKey, m.awayKey, m.tokens.home, m.tokens.away, m.created);
    }

    getMatch(id: string): StoredMatch | null {
        const r = this.db.prepare('SELECT * FROM matches WHERE id = ?').get(id) as Record<string, string | number> | undefined;
        if (!r) return null;
        return {
            id, setup: JSON.parse(r.setup as string), homeKey: r.home_key as string, awayKey: r.away_key as string,
            tokens: { home: r.home_token as string, away: r.away_token as string }, created: r.created as number,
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
}
