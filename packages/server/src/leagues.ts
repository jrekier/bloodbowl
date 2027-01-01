// Leagues: membership, teams, directed challenges, and the games they lead to
// (played in the app or on the table), up to a confirmed result written into
// both teams' ledgers. HTTP-free so it can be tested: main.ts routes to it.
//
// Who may do what:
// - anyone signed in sees a league; joining needs its code if it has one;
// - a member registers his own teams (one league at a time); the commissioner approves them if the league asks;
// - a team's coach challenges another coach's team; that coach accepts or declines; the challenger may withdraw;
// - the two coaches (and the commissioners) write a game's log; one submits the result, the other confirms or
//   disputes; a commissioner may confirm, or reopen a game. Nothing is edited in place: the log is append-only,
//   and the ledgers get entries authored by whoever confirmed.

import { randomBytes, randomInt } from 'node:crypto';
import type { GameEvent as MatchEvent, RulesetId } from '@bb/rules';
import {
    advanceError, buildReport, entryRefusal, redraftBudget, redraftEntries, redraftFaults, revokedBy, rollOffseason, validPlan, type FormatId, type Season, teamRecord, fitTeam, foldTeam, NO_PICKS, prepState, validPicks, fixtureName, makeBracket, penaltyWinner, podium, PRIZES, QUALIFIERS, recordWinner, undoBlocked, undoWinner, CHALLENGE_DAYS, FIXABLE, struckBy, CATEGORY_NAME, highlightsFromMatch, mayLog, ROLLABLE, skillAccess, skillCategory, skillFromRoll, skillTable, leagueSettings, SEVENS_DRAFT_RAISE, sevensAdvanceValue, SIDES, standings, standing, tableState, teamValue, validTableEvent,
    type EntryBody, type GameReport, type GameView, type LeagueChallenge, type LeagueGameSummary, type LeagueSummary, type LeagueTeam,
    type Finish, type Picks, type Playoffs, type LeagueView, type Learnable, type LoggedEvent, type Side, type SkillPick, type TableEvent, type Team, type TeamGame, type TeamPlay, type Todo,
} from '@bb/shared';
import { HttpError } from './errors.js';
import { career, leagueRecords, matchFacts, type GameFacts, type LeagueRecords, type PlayerPage, type RecordGame } from '@bb/shared';
import { nameable, namedSkills, namer, autoPicks, draftTeam, gp, skillBarred, PLAIN_AWAY, sameColour, secondKit, RACE_KEYS, raceName } from '@bb/shared';
import { BOT_NAMES, pickAdvance, refill, skillWorth } from './bots.js';
import type { Applied, Store, StoredGame, StoredLeague } from './store.js';

export interface LeagueDeps {
    store: Store;
    team: (id: string) => Team | null;
    /** Start an app match between two teams (snapshots), seats tied to their coaches. Returns its id. */
    createMatch: (home: Team, away: Team, ruleset: RulesetId, opts?: { mustWin?: boolean; picks?: Record<Side, Picks> }) => string;
    /** Throw away an app match (its league game was called off). */
    dropMatch?: (id: string) => void;
    /** An app match's events and player names, and whether it's over. */
    matchOf: (id: string) => { events: MatchEvent[]; names: Record<string, string>; over: boolean } | null;
    changed?: () => void;
    /** An app match has begun: the computer may be to move. */
    begun?: (matchId: string) => void;
}

const id = (n = 6) => randomBytes(n).toString('base64url');
/** A friendly's report: what happened, but nothing to collect (no winnings, no change of dedicated fans). */
const friendlyReport = (g: StoredGame, r: GameReport): GameReport => (g.leagueId ? r : { ...r, winnings: null, dedicatedFans: {} });
/** A fair die, rolled here and nowhere else. */
const rnd = () => randomInt(0, 1_000_000) / 1_000_000;
const die = (sides: number) => randomInt(1, sides + 1);
const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
/** Kinds the coaches may log in an app game: the engine records the rest. */
const APP_KINDS = new Set<TableEvent['k']>(['fans', 'mvp', 'postFans', 'advance', 'advancePick', 'randomPlayer', 'skillRoll', 'drafted', 'keep', 'note', 'void']);

/** Injuries that outlast the game, from the least. */
const WORSE = ['sh', 'si', 'li', 'dead'];

export class Leagues {
    constructor(private d: LeagueDeps) {}
    private get s() { return this.d.store; }

    // ── leagues ──────────────────────────────────────────────────────────

    private need(leagueId: string): StoredLeague {
        const l = this.s.league(leagueId);
        if (!l) throw new HttpError(404, 'No such league.');
        return l;
    }
    private isCommissioner(leagueId: string, user: string) { return this.s.roleIn(leagueId, user) === 'commissioner'; }
    private summary(l: StoredLeague, user: string): LeagueSummary {
        const members = this.s.members(l.id);
        return {
            id: l.id, name: l.name, ruleset: l.ruleset, created: l.created,
            commissioners: members.filter(m => m.role === 'commissioner').map(m => m.username),
            coaches: members.length, teams: this.s.leagueTeams(l.id).filter(t => t.status === 'active').length,
            closed: !!l.code, myRole: members.find(m => same(m.username, user))?.role ?? null,
            phase: l.phase,
            champion: (c => (c ? { teamId: c, name: this.d.team(c)?.name ?? '?' } : null))(l.finish?.places[0] ?? null),
        };
    }

    list(user: string): LeagueSummary[] { return this.s.leagues().map(l => this.summary(l, user)); }

    create(user: string, b: { name?: unknown; ruleset?: unknown; code?: unknown; entry?: unknown }): string {
        const name = str(b.name, 40);
        if (name.length < 3) throw new HttpError(400, 'Name the league (3 to 40 characters).');
        if (b.ruleset !== 'bb7' && b.ruleset !== 'bb11') throw new HttpError(400, 'Sevens or Classic?');
        const code = str(b.code, 20) || null;
        const lid = id();
        this.s.createLeague({ id: lid, name, ruleset: b.ruleset, code, settings: leagueSettings({ entry: b.entry }, b.ruleset) }, user);
        return lid;
    }

    view(user: string, leagueId: string): LeagueView {
        const l = this.need(leagueId);
        const settings = leagueSettings(l.settings, l.ruleset);
        const sum = this.summary(l, user);
        const teams: LeagueTeam[] = this.s.leagueTeams(l.id).flatMap(lt => {
            const t = this.d.team(lt.teamId);
            if (!t) return [];
            const r = this.drafted(t);
            return [{ teamId: t.id, name: t.name, race: t.race, coach: t.owner, colour: t.colour, tv: teamValue(t, l.ruleset), status: lt.status, joined: lt.joined, kind: r.kind, notes: [...r.faults[l.ruleset], ...r.byHand.map(x => `Since the draft: ${x}.`)], ...(this.s.isBot(t.owner) ? { bot: true as const } : {}) }];
        });
        this.tidyChallenges(l.id);
        const challenges: LeagueChallenge[] = this.s.leagueChallenges(l.id).map(c => ({
            id: c.id, from: c.from, to: c.to, mode: c.mode, note: c.note, status: c.status, created: c.created, answered: c.answered, gameId: c.gameId,
        }));
        const stored = this.s.leagueGames(l.id);
        const reports = new Map(stored.map(g => [g.id, this.report(g, settings)]));
        const fixtures = new Map((l.playoffs?.fixtures ?? []).map(f => [f.id, f]));
        const games: LeagueGameSummary[] = stored.map(g => {
            const r = reports.get(g.id)!, f = g.fixture ? fixtures.get(g.fixture) : undefined;
            return {
                id: g.id, mode: g.mode, home: g.home, away: g.away, status: g.status, matchId: g.matchId,
                score: [r.score.home, r.score.away], created: g.created, updated: g.updated,
                ...(f && l.playoffs ? { playoff: { fixture: f.id, name: fixtureName(f, l.playoffs.rounds) }, winner: r.winner ? g[r.winner] : null } : {}),
            };
        });
        // the regular season's table: play-off games don't count in it
        const table = standings(teams.filter(t => t.status === 'active').map(t => t.teamId),
            stored.filter(g => g.status === 'confirmed' && !g.fixture).map(g => ({ home: g.home, away: g.away, report: reports.get(g.id)! })), settings);
        return {
            league: { ...sum, settings, code: sum.myRole === 'commissioner' ? l.code : null },
            members: this.s.members(l.id).map(m => ({ username: m.username, role: m.role })),
            teams, challenges, games, standings: table, playoffs: l.playoffs, finish: l.finish,
        };
    }

    join(user: string, leagueId: string, code: unknown) {
        const l = this.need(leagueId);
        if (this.s.roleIn(l.id, user)) return;
        if (l.code && str(code, 40).toLowerCase() !== l.code.toLowerCase()) throw new HttpError(403, 'That is not the league’s code.');
        this.s.addMember(l.id, user, 'coach');
    }

    update(user: string, leagueId: string, b: { name?: unknown; code?: unknown; settings?: unknown; promote?: unknown }) {
        const l = this.need(leagueId);
        if (!this.isCommissioner(l.id, user)) throw new HttpError(403, 'Only a commissioner can change the league.');
        const f: { name?: string; code?: string | null; settings?: unknown } = {};
        if (b.name !== undefined) { const n = str(b.name, 40); if (n.length < 3) throw new HttpError(400, 'Name the league (3 to 40 characters).'); f.name = n; }
        if (b.code !== undefined) f.code = str(b.code, 20) || null;
        if (b.settings !== undefined) f.settings = leagueSettings({ ...leagueSettings(l.settings, l.ruleset), ...(b.settings as object) }, l.ruleset);
        this.s.updateLeague(l.id, f);
        if (typeof b.promote === 'string') {
            if (!this.s.roleIn(l.id, b.promote)) throw new HttpError(400, 'Not a member of this league.');
            this.s.setRole(l.id, b.promote, 'commissioner');
        }
    }

    // ── teams ────────────────────────────────────────────────────────────

    private drafted(t: Team) { return teamRecord(t.id, t.owner, this.s.entries(t.id)); }

    register(user: string, leagueId: string, teamId: unknown) {
        const l = this.need(leagueId);
        const role = this.s.roleIn(l.id, user);
        if (!role) throw new HttpError(403, 'Join the league first.');
        if (l.phase === 'finished') throw new HttpError(409, 'The league is finished.');
        const t = typeof teamId === 'string' ? this.d.team(teamId) : null;
        if (!t || !same(t.owner, user) || t.retired) throw new HttpError(400, 'Pick one of your teams.');
        if (t.players.length === 0) throw new HttpError(400, 'That team has no players yet.');
        const elsewhere = this.s.leaguesOfTeam(t.id).find(x => x.leagueId !== l.id && x.status !== 'withdrawn' && this.s.league(x.leagueId)?.phase !== 'finished');
        if (elsewhere) throw new HttpError(409, `That team already plays in ${this.s.league(elsewhere.leagueId)?.name ?? 'another league'}.`);
        const now = this.s.leaguesOfTeam(t.id).find(x => x.leagueId === l.id);
        if (now && now.status !== 'withdrawn') throw new HttpError(409, 'That team is already registered.');
        const settings = leagueSettings(l.settings, l.ruleset);
        const no = entryRefusal(this.drafted(t), l.ruleset, settings.entry, !!now);
        if (no) throw new HttpError(400, `${t.name} can’t sign up. ${no}${settings.entry === 'rules' && !this.drafted(t).due && !t.redraft ? ' It may still play friendlies, or in an open league.' : ''}`);
        this.s.setLeagueTeam(l.id, t.id, settings.approveTeams && role !== 'commissioner' ? 'pending' : 'active');
    }

    setTeam(user: string, leagueId: string, teamId: string, action: unknown) {
        const l = this.need(leagueId);
        const lt = this.s.leagueTeams(l.id).find(x => x.teamId === teamId);
        if (!lt) throw new HttpError(404, 'That team is not in this league.');
        const comm = this.isCommissioner(l.id, user);
        const t = this.d.team(teamId);
        if (action === 'approve') {
            if (!comm) throw new HttpError(403, 'Only a commissioner can approve teams.');
            if (lt.status !== 'pending') throw new HttpError(400, 'That team is not waiting for approval.');
            this.s.setLeagueTeam(l.id, teamId, 'active');
        } else if (action === 'withdraw') {
            if (!comm && !(t && same(t.owner, user))) throw new HttpError(403, 'Only its coach or a commissioner can withdraw a team.');
            this.s.transaction(() => {
                this.s.setLeagueTeam(l.id, teamId, 'withdrawn');
                for (const c of this.s.leagueChallenges(l.id)) if (c.status === 'open' && (c.from === teamId || c.to === teamId)) this.s.answerChallenge(c.id, 'withdrawn');
            });
        } else throw new HttpError(400, 'Approve or withdraw?');
    }

    // ── challenges ───────────────────────────────────────────────────────

    challenge(user: string, leagueId: string, b: { from?: unknown; to?: unknown; mode?: unknown; note?: unknown }): { gameId: string | null } {
        const l = this.need(leagueId);
        if (l.phase !== 'regular') throw new HttpError(409, l.phase === 'finished' ? 'The league is finished.' : 'The regular season is over: the play-offs are on.');
        const active = new Set(this.s.leagueTeams(l.id).filter(x => x.status === 'active').map(x => x.teamId));
        const from = typeof b.from === 'string' ? this.d.team(b.from) : null;
        const to = typeof b.to === 'string' ? this.d.team(b.to) : null;
        if (!from || !same(from.owner, user) || !active.has(from.id)) throw new HttpError(400, 'Challenge with one of thy teams in this league.');
        if (!to || !active.has(to.id) || to.id === from.id) throw new HttpError(400, 'Pick a team of this league to challenge.');
        if (same(to.owner, user)) throw new HttpError(400, 'Thou canst not challenge thine own team.');
        if (b.mode !== 'app' && b.mode !== 'table') throw new HttpError(400, 'In the app or on the table?');
        if (b.mode === 'table' && this.s.isBot(to.owner)) throw new HttpError(400, 'The computer has no hands: play it in the app.');
        const open = this.s.leagueChallenges(l.id).some(c => c.status === 'open' && ((c.from === from.id && c.to === to.id) || (c.from === to.id && c.to === from.id)));
        if (open) throw new HttpError(409, 'There is already a challenge between these two teams.');
        const cid = id();
        this.s.addLeagueChallenge({ id: cid, leagueId: l.id, from: from.id, to: to.id, mode: b.mode, note: str(b.note, 200) || null });
        if (this.s.isBot(to.owner)) return this.answer(to.owner, cid, 'accept');
        this.d.changed?.();
        return { gameId: null };
    }

    /**
     * Open challenges don't dangle: one nobody answered for CHALLENGE_DAYS lapses, and one whose team has left the
     * league (or retired) is cancelled. Done whenever the league is looked at.
     */
    private tidyChallenges(leagueId: string) {
        const active = new Set(this.s.leagueTeams(leagueId).filter(x => x.status === 'active').map(x => x.teamId));
        const now = Date.now();
        for (const c of this.s.leagueChallenges(leagueId)) {
            if (c.status !== 'open') continue;
            const gone = [c.from, c.to].some(t => !active.has(t) || this.d.team(t)?.retired);
            if (gone) this.s.answerChallenge(c.id, 'cancelled');
            else if (now - c.created > CHALLENGE_DAYS * 86_400_000) this.s.answerChallenge(c.id, 'expired');
        }
    }

    /**
     * Accept (the challenged coach), decline (the same), withdraw (the challenger), or cancel (a commissioner, for one
     * left dangling). Accepting returns the new game.
     */
    answer(user: string, challengeId: string, action: unknown): { gameId: string | null } {
        const c0 = this.s.leagueChallenge(challengeId);
        if (!c0) throw new HttpError(404, 'No such challenge.');
        this.tidyChallenges(c0.leagueId);
        const c = this.s.leagueChallenge(challengeId)!;
        if (c.status === 'expired') throw new HttpError(409, `That challenge lapsed after ${CHALLENGE_DAYS} days.`);
        if (c.status !== 'open') throw new HttpError(409, 'That challenge has been answered.');
        const l = this.need(c.leagueId);
        const from = this.d.team(c.from), to = this.d.team(c.to);
        if (action === 'cancel') {
            if (!this.isCommissioner(c.leagueId, user)) throw new HttpError(403, 'Only a commissioner can cancel someone’s challenge.');
            this.s.answerChallenge(c.id, 'cancelled');
            return { gameId: null };
        }
        if (action === 'withdraw') {
            if (!from || !same(from.owner, user)) throw new HttpError(403, 'Not thy challenge.');
            this.s.answerChallenge(c.id, 'withdrawn');
            return { gameId: null };
        }
        if (!to || !same(to.owner, user)) throw new HttpError(403, 'That challenge is not for thee.');
        if (action === 'decline') { this.s.answerChallenge(c.id, 'declined'); return { gameId: null }; }
        if (action !== 'accept') throw new HttpError(400, 'Accept, decline or withdraw?');
        if (l.phase !== 'regular') throw new HttpError(409, 'The regular season is over.');
        const active = new Set(this.s.leagueTeams(l.id).filter(x => x.status === 'active').map(x => x.teamId));
        if (!from || from.retired || !active.has(from.id)) throw new HttpError(410, 'The challenging team has left the league.');
        if (to.retired || !active.has(to.id)) throw new HttpError(400, 'Thy team is no longer in the league.');
        if (!from.players.length || !to.players.length) throw new HttpError(400, 'Both teams need players.');
        // the challenger is the home team; both teams play as they stand now
        const gid = id();
        this.s.transaction(() => {
            this.s.createGame({ id: gid, leagueId: l.id, home: from.id, away: to.id, mode: c.mode, matchId: null, teams: { home: fitTeam(from), away: fitTeam(to) } });
            this.s.answerChallenge(c.id, 'accepted', gid);
        });
        this.startIfReady(gid);
        this.d.changed?.();
        return { gameId: gid };
    }

    // ── between seasons ──────────────────────────────────────────────────

    /** When the team's last season was closed (0: never). */
    private seasonEnd(teamId: string) {
        const es = this.s.entries(teamId), gone = revokedBy(es);
        return Math.max(0, ...es.filter(e => e.body.kind === 'offseason' && !gone.has(e.id)).map(e => e.at));
    }
    /** The season behind a team that may be redrafted now: it has played, and is in no league still going on. */
    private seasonOver(t: Team): { format: FormatId; budget: number; season: Season } | null {
        const r = this.drafted(t);
        if (t.retired || t.redraft || !r.due) return null;
        if (this.s.leaguesOfTeam(t.id).some(x => x.status !== 'withdrawn' && this.s.league(x.leagueId)?.phase !== 'finished')) return null;
        const since = this.seasonEnd(t.id);
        const games = this.s.confirmedGames().filter(g => g.leagueId && (g.home === t.id || g.away === t.id) && g.created > since).sort((a, b) => a.created - b.created);
        const last = games.at(-1), format: FormatId = last ? (this.s.league(last.leagueId)?.ruleset === 'bb11' ? 'bb11' : 'bb7') : r.format;
        const won = games.map(g => this.report(g).winner).map((w, i) => (w === null ? null : games[i]![w] === t.id));
        const season = { games: games.length, wins: won.filter(w => w === true).length, draws: won.filter(w => w === null).length };
        return { format, season, budget: redraftBudget(t.treasury, season, format) };
    }
    private ownTeam(user: string, teamId: string): Team {
        const t = this.d.team(teamId);
        if (!t || !same(t.owner, user)) throw new HttpError(404, 'No such team of thine.');
        return t;
    }
    /** The season is over: the dice are rolled once, here, and the coach sees them before he redrafts. */
    offseason(user: string, teamId: string) {
        const t = this.ownTeam(user, teamId), over = this.seasonOver(t);
        if (!over) throw new HttpError(409, t.redraft ? 'The off-season has begun already.' : 'A team is redrafted between seasons: once it has played, and its league is finished.');
        this.s.appendEntry(t.id, rollOffseason(t, over.season, over.format, () => die(6)), user, 'redraft');
    }
    redraft(user: string, teamId: string, b: unknown) {
        const t = this.ownTeam(user, teamId), plan = validPlan(t, b), past = this.s.entries(t.id);
        if (!plan) throw new HttpError(400, 'Malformed redraft.');
        const no = redraftFaults(t, past, plan);
        if (no.length) throw new HttpError(400, no.join(' '));
        const bodies = redraftEntries(t, plan, past.filter(e => e.body.kind === 'hire').length);
        this.s.transaction(() => { for (const x of bodies) this.s.appendEntry(t.id, x, user, 'redraft'); });
    }
    /** The entries of a redraft nothing has been played with since, or null. */
    private redraftStanding(t: Team) {
        if (this.drafted(t).due || this.s.leaguesOfTeam(t.id).some(x => x.status !== 'withdrawn' && this.s.league(x.leagueId)?.phase !== 'finished')) return null;
        const es = this.s.entries(t.id), gone = revokedBy(es), r = es.map(e => e.body.kind === 'redraft' && !gone.has(e.id)).lastIndexOf(true);
        // what the coach bought or changed since goes with it
        return r < 0 ? null : es.slice(r).filter(e => !gone.has(e.id) && ['redraft', 'hire', 'fire', 'staff', 'treasury'].includes(e.body.kind));
    }
    undoRedraft(user: string, teamId: string) {
        const t = this.ownTeam(user, teamId), es = this.redraftStanding(t);
        if (!es) throw new HttpError(409, 'No redraft to take back.');
        this.s.transaction(() => { for (const e of es) this.s.appendEntry(t.id, { kind: 'revoke', id: e.id }, user, 'redraft'); });
    }

    // ── friendlies ───────────────────────────────────────────────────────

    /**
     * A game's league, or for a friendly (no league) one made up for it: friendly table rules, its own format, nobody's
     * commissioner. A friendly changes neither team (BB2025: no SPP, winnings, fans or skills come of it).
     */
    private leagueOf(g: StoredGame): StoredLeague {
        if (g.leagueId) return this.need(g.leagueId);
        const ruleset = g.ruleset ?? 'bb7';
        return { id: '', name: 'Friendly', ruleset, code: null, settings: leagueSettings({ strict: false }, ruleset), created: g.created, phase: 'regular', playoffs: null, finish: null };
    }

    /** A friendly between two teams, played on the table with the companion. Whoever starts it must own one of them. */
    friendly(user: string, home: Team, away: Team, ruleset: 'bb7' | 'bb11'): string {
        if (!same(home.owner, user) && !same(away.owner, user)) throw new HttpError(403, 'Play a friendly with one of thy teams.');
        if (home.id === away.id) throw new HttpError(400, 'A team can’t play itself.');
        if (!home.players.length || !away.players.length) throw new HttpError(400, 'Both teams need players.');
        const gid = id();
        this.s.createGame({ id: gid, leagueId: '', home: home.id, away: away.id, mode: 'table', matchId: null, teams: { home: fitTeam(home), away: fitTeam(away) }, ruleset });
        this.d.changed?.();
        return gid;
    }

    /** The friendlies on the table a coach's teams play in. */
    friendlies(user: string, teamIds: string[]): LeagueGameSummary[] {
        return this.s.friendlies(teamIds).map(g => {
            const r = this.report(g);
            return { id: g.id, mode: g.mode, home: g.home, away: g.away, status: g.status, matchId: null, score: [r.score.home, r.score.away], created: g.created, updated: g.updated };
        });
    }

    // ── a team's leagues and games ───────────────────────────────────────

    /** The leagues a team is in, and whom it may challenge there now; its league games and friendlies (lobby matches are added by the caller). */
    teamPlay(teamId: string): TeamPlay {
        const leagues: TeamPlay['leagues'] = this.s.leaguesOfTeam(teamId).flatMap(({ leagueId, status }) => {
            const l = this.s.league(leagueId);
            if (!l || status === 'withdrawn') return [];
            const open = l.phase === 'regular' && status === 'active';
            const opponents = !open ? [] : this.s.leagueTeams(l.id).filter(x => x.status === 'active' && x.teamId !== teamId).flatMap(x => {
                const t = this.d.team(x.teamId);
                return t && !t.retired ? [{ teamId: t.id, name: t.name, race: t.race, coach: t.owner, ...(this.s.isBot(t.owner) ? { bot: true as const } : {}) }] : [];
            });
            return [{ id: l.id, name: l.name, ruleset: l.ruleset, phase: l.phase, status, opponents }];
        });
        const games: TeamGame[] = this.s.gamesOfTeam(teamId).map(g => {
            const us: Side = g.home === teamId ? 'home' : 'away', them: Side = us === 'home' ? 'away' : 'home';
            const r = this.report(g), o = g.teams[them];
            return {
                id: g.id, href: `/games/${g.id}`, where: g.leagueId ? this.s.league(g.leagueId)?.name ?? 'League' : 'Friendly',
                opponent: { name: o.name, race: o.race, coach: o.owner }, score: [r.score[us], r.score[them]], status: g.status, mode: g.mode, updated: g.updated,
            };
        });
        const t = this.d.team(teamId), may = t && this.seasonOver(t);
        return { leagues, games, ...(may ? { redraft: may } : {}), ...(t && this.redraftStanding(t) ? { redraftUndo: true as const } : {}), ...(this.s.isBot(this.d.team(teamId)?.owner ?? '') ? { bot: true as const } : {}) };
    }

    // ── what waits on a coach ────────────────────────────────────────────

    /**
     * Everything in the leagues and friendlies that waits on this coach: challenges to answer, games at the table, post-games
     * to finish, results to confirm, play-off games to arrange, disputes and new teams for a commissioner. App matches
     * waiting on his move are the lobby's (they come from the matches).
     */
    todo(user: string, teamIds: string[]): Todo[] {
        const out: Todo[] = [];
        const t = (id: string | null) => (id ? this.d.team(id) : null);
        const vs = (h: string, a: string) => `${t(h)?.name ?? '?'} v ${t(a)?.name ?? '?'}`;
        const races = (...ids: (string | null)[]) => ids.map(id => t(id)?.race ?? '');
        const mine = new Set(teamIds);
        const games = (where: string, gs: StoredGame[], commissioner: boolean) => {
            for (const g of gs) {
                const side = this.sideOf(g, user);
                const at = g.updated, gh = `/games/${g.id}`, base = { href: gh, where, races: [g.teams.home.race, g.teams.away.race], at };
                const score = (r: GameReport) => `${vs(g.home, g.away)} · ${r.score.home} – ${r.score.away}`;
                if (g.status === 'live' && side) {
                    if (g.mode === 'table') {
                        const l = this.leagueOf(g);
                        const st = tableState(this.log(g).log, l.ruleset, g.teams, { mustWin: !!g.fixture });
                        const detail = `${vs(g.home, g.away)} · ${st.score.home} – ${st.score.away}`;
                        if (st.step === 'done') out.push({ kind: 'agree', title: 'Agree the result', detail, ...base });
                        else if (st.step === 'postgame') out.push({ kind: 'postgame', title: 'Finish the post-game', detail, ...base });
                        else out.push({ kind: 'table', title: 'Back to the table', detail, ...base, where: st.half === 3 || st.turns.home + st.turns.away === 0 ? where : `${where} · half ${st.half}, turn ${Math.max(st.turns.home, st.turns.away)}` });
                    } else if (!g.matchId) {
                        const now = this.fresh(g);
                        if (prepState(now.teams, now.prep?.picks ?? {}, this.leagueOf(g).ruleset).due === side) out.push({ kind: 'prep', title: 'Choose thy inducements', detail: vs(g.home, g.away), ...base });
                    } else if (g.matchId && this.d.matchOf(g.matchId)?.over) {
                        const own = this.s.gameEvents(g.id), them: Side = side === 'home' ? 'away' : 'home';
                        const his = standing(own).some(e => e.body.k === 'advance' && e.body.side === them) ? null : namedSkills(own, them);
                        out.push({ kind: 'postgame', title: his?.options.length === 1 ? `Name a skill for ${his.name}` : 'Do the post-game', detail: score(this.report(g)), ...base });
                    }
                } else if (g.status === 'submitted' && side && !same(g.submittedBy ?? '', user)) {
                    out.push({ kind: 'confirm', title: `Confirm the result ${g.submittedBy ?? ''} sent`, detail: score(this.report(g)), ...base });
                } else if (g.status === 'disputed' && commissioner && !side) {
                    out.push({ kind: 'dispute', title: 'Settle a disputed result', detail: score(this.report(g)), ...base });
                }
            }
        };
        for (const l of this.s.leagues()) {
            const role = this.s.roleIn(l.id, user);
            if (!role || l.phase === 'finished') continue;
            const href = (extra = '') => `/leagues/${l.id}${extra}`;
            const lts = this.s.leagueTeams(l.id);
            if (role === 'commissioner') for (const lt of lts.filter(x => x.status === 'pending'))
                out.push({ kind: 'approve', href: href('?tab=settings'), title: 'A team asks to join', detail: `${t(lt.teamId)?.name ?? '?'} (${t(lt.teamId)?.owner ?? '?'})`, where: l.name, races: races(lt.teamId), at: lt.joined });
            for (const c of this.s.leagueChallenges(l.id).filter(c => c.status === 'open' && mine.has(c.to)))
                out.push({ kind: 'answer', href: href(), title: `${t(c.from)?.owner ?? '?'} challenges thee`, detail: vs(c.from, c.to) + (c.mode === 'table' ? ' · on the table' : ''), where: l.name, races: races(c.from, c.to), at: c.created });
            if (l.phase === 'playoffs') for (const f of l.playoffs?.fixtures ?? [])
                if (!f.gameId && !f.winner && f.home && f.away && (mine.has(f.home) || mine.has(f.away)))
                    out.push({ kind: 'fixture', href: href('?tab=playoffs'), title: `Play the ${fixtureName(f, l.playoffs!.rounds).toLowerCase()}`, detail: vs(f.home, f.away), where: l.name, races: races(f.home, f.away), at: l.created });
            games(l.name, this.s.leagueGames(l.id), role === 'commissioner');
        }
        games('Friendly', this.s.friendlies(teamIds), false);
        return out;
    }

    // ── play-offs and the end of the league ─────────────────────────────

    /** Regular games still open (being played, or a result waiting): the season can't move on with them. */
    private unsettled(leagueId: string) {
        return this.s.leagueGames(leagueId).filter(g => g.status !== 'confirmed');
    }
    private cancelOpenChallenges(leagueId: string) {
        for (const c of this.s.leagueChallenges(leagueId)) if (c.status === 'open') this.s.answerChallenge(c.id, 'cancelled');
    }
    private needCommissioner(l: { id: string }, user: string) {
        if (!this.isCommissioner(l.id, user)) throw new HttpError(403, 'Only a commissioner can do that.');
    }

    /**
     * The regular season is over: the best `qualifiers` teams of the table go into knockout rounds (BB2025: 4, 8 or 16
     * recommended; 2 is a final). Seeded (1 plays the last qualifier, 1 and 2 can only meet in the final) or drawn at
     * random, as the commissioner likes. Every regular game must be settled first; open challenges are cancelled.
     */
    startPlayoffs(user: string, leagueId: string, b: { qualifiers?: unknown; draw?: unknown }) {
        const l = this.need(leagueId);
        this.needCommissioner(l, user);
        if (l.phase !== 'regular') throw new HttpError(409, 'The play-offs have already started.');
        const n = Number(b.qualifiers);
        if (!(QUALIFIERS as readonly number[]).includes(n)) throw new HttpError(400, 'How many teams qualify: 2, 4, 8 or 16?');
        const open = this.unsettled(l.id).length;
        if (open) throw new HttpError(409, `${open} game${open === 1 ? ' is' : 's are'} not settled: finish ${open === 1 ? 'it' : 'them'} or call ${open === 1 ? 'it' : 'them'} off first.`);
        const table = this.view(user, l.id).standings;
        if (table.length < n) throw new HttpError(400, `Only ${table.length} teams in the league.`);
        const seeds = table.slice(0, n).map(s => s.teamId);
        const random = b.draw === 'random';
        const shuffle = (k: number) => { const a = [...Array(k).keys()]; for (let i = k - 1; i > 0; i--) { const j = randomInt(0, i + 1); [a[i], a[j]] = [a[j]!, a[i]!]; } return a; };
        const p: Playoffs = { seeds, rounds: Math.log2(n), fixtures: makeBracket(seeds, () => id(), random ? shuffle : undefined), draw: random ? 'random' : 'seeded', started: Date.now() };
        this.s.transaction(() => {
            this.cancelOpenChallenges(l.id);
            this.s.updateLeague(l.id, { phase: 'playoffs', playoffs: p });
        });
        this.botFixtures(l.id);
        this.d.changed?.();
    }

    /** Back to the regular season, while no play-off game has been started. */
    cancelPlayoffs(user: string, leagueId: string) {
        const l = this.need(leagueId);
        this.needCommissioner(l, user);
        if (l.phase !== 'playoffs' || !l.playoffs) throw new HttpError(409, 'No play-offs to cancel.');
        if (l.playoffs.fixtures.some(f => f.gameId)) throw new HttpError(409, 'Play-off games have been played: call them off first.');
        this.s.updateLeague(l.id, { phase: 'regular', playoffs: null });
        this.d.changed?.();
    }

    /** Start a play-off fixture: either of its coaches (or a commissioner), in the app or on the table. */
    playFixture(user: string, leagueId: string, fixtureId: string, mode: unknown): { gameId: string } {
        const l = this.need(leagueId);
        const f = l.playoffs?.fixtures.find(x => x.id === fixtureId);
        if (l.phase !== 'playoffs' || !l.playoffs || !f) throw new HttpError(404, 'No such play-off game.');
        if (!f.home || !f.away) throw new HttpError(409, 'Both teams aren’t known yet.');
        if (f.gameId || f.winner) throw new HttpError(409, 'That game has been started.');
        const home = this.d.team(f.home), away = this.d.team(f.away);
        if (!home || !away) throw new HttpError(410, 'A team has gone.');
        if (!same(home.owner, user) && !same(away.owner, user) && !this.isCommissioner(l.id, user)) throw new HttpError(403, 'Only its coaches (or a commissioner) start it.');
        if (mode !== 'app' && mode !== 'table') throw new HttpError(400, 'In the app or on the table?');
        if (mode === 'table' && [home, away].some(t => this.s.isBot(t.owner))) throw new HttpError(400, 'The computer has no hands: play it in the app.');
        const gid = id();
        const p = structuredClone(l.playoffs);
        p.fixtures.find(x => x.id === f.id)!.gameId = gid;
        this.s.transaction(() => {
            this.s.createGame({ id: gid, leagueId: l.id, home: home.id, away: away.id, mode, matchId: null, teams: { home: fitTeam(home), away: fitTeam(away) }, fixture: f.id });
            this.s.updateLeague(l.id, { playoffs: p });
        });
        this.startIfReady(gid);
        this.d.changed?.();
        return { gameId: gid };
    }

    /** A play-off game's result is confirmed: its winner goes through. */
    private settleFixture(g: StoredGame, r: GameReport) {
        if (!g.fixture) return;
        const l = this.need(g.leagueId);
        if (!l.playoffs || !r.winner) return;
        const f = l.playoffs.fixtures.find(x => x.id === g.fixture);
        if (!f || f.winner === g[r.winner]) return;
        const p = f.winner ? undoWinner(l.playoffs, f.id) : l.playoffs;
        this.s.updateLeague(l.id, { playoffs: recordWinner(p, f.id, g[r.winner]) });
    }
    /** A confirmed play-off result is taken back (reopened, disputed): only while the next round hasn't started. */
    private unsettleFixture(g: StoredGame) {
        if (!g.fixture) return;
        const l = this.need(g.leagueId);
        if (l.phase === 'finished') throw new HttpError(409, 'The league is finished: reopen the league first.');
        if (!l.playoffs) return;
        const why = undoBlocked(l.playoffs, g.fixture);
        if (why) throw new HttpError(409, `${why} Call it off first.`);
        this.s.updateLeague(l.id, { playoffs: undoWinner(l.playoffs, g.fixture) });
    }

    /**
     * The league is over: the champion and the podium (from the play-offs, or the table when there were none), the
     * Glittering Prizes into the top three's treasuries (100k, 60k, 30k; after the last post-game, so no Expensive
     * Mistakes), and the league goes to the archive. Every game must be settled first.
     */
    finish(user: string, leagueId: string) {
        const l = this.need(leagueId);
        this.needCommissioner(l, user);
        if (l.phase === 'finished') throw new HttpError(409, 'The league is already finished.');
        const open = this.unsettled(l.id).length;
        if (open) throw new HttpError(409, `${open} game${open === 1 ? ' is' : 's are'} not settled: finish ${open === 1 ? 'it' : 'them'} or call ${open === 1 ? 'it' : 'them'} off first.`);
        const table = this.view(user, l.id).standings.filter(s => s.played > 0);
        const places = l.playoffs ? podium(l.playoffs) : [0, 1, 2].map(i => table[i]?.teamId ?? null);
        const prizes: Record<string, number> = {};
        places.forEach((t, i) => { if (t) prizes[t] = PRIZES[i]!; });
        const fin: Finish = { at: Date.now(), by: user, places, prizes };
        this.s.transaction(() => {
            for (const [t, v] of Object.entries(prizes))
                if (this.d.team(t)) this.s.appendEntry(t, { kind: 'treasury', delta: v }, user, `league:${l.id}:prizes`, `${l.name}: ${['the champion’s', 'second place', 'third place'][places.indexOf(t)]} prize`);
            this.cancelOpenChallenges(l.id);
            this.s.updateLeague(l.id, { phase: 'finished', finish: fin });
        });
        this.d.changed?.();
    }

    /** Undo `finish` (a mistake, or a game to fix): the prizes are taken back and the league goes on where it was. */
    unfinish(user: string, leagueId: string) {
        const l = this.need(leagueId);
        this.needCommissioner(l, user);
        if (l.phase !== 'finished' || !l.finish) throw new HttpError(409, 'The league isn’t finished.');
        const fin = l.finish;
        for (const lt of this.s.leagueTeams(l.id)) {          // the teams have moved on
            const t = this.d.team(lt.teamId);
            if (!t || lt.status === 'withdrawn') continue;
            if (this.seasonEnd(t.id) > fin.at) throw new HttpError(409, `${t.name} has been redrafted for a new season: this one can’t be reopened.`);
            if (this.s.leaguesOfTeam(t.id).some(x => x.leagueId !== l.id && x.status !== 'withdrawn' && this.s.league(x.leagueId)?.phase !== 'finished')) throw new HttpError(409, `${t.name} plays in another league now: this one can’t be reopened.`);
        }
        this.s.transaction(() => {
            for (const [t, v] of Object.entries(fin.prizes))
                if (this.d.team(t)) this.s.appendEntry(t, { kind: 'treasury', delta: -v }, user, `league:${l.id}:prizes`, `${l.name} reopened: prize taken back`);
            this.s.updateLeague(l.id, { phase: l.playoffs ? 'playoffs' : 'regular', finish: null });
        });
        this.d.changed?.();
    }

    // ── games ────────────────────────────────────────────────────────────

    private needGame(gameId: string): StoredGame {
        const g = this.s.leagueGame(gameId);
        if (!g) throw new HttpError(404, 'No such game.');
        if (g.calledOff) throw new HttpError(410, `This game was called off by ${g.calledOff.by}: ${g.calledOff.reason}`);
        return this.fresh(g);
    }

    /**
     * Until anything is done in a game (an entry, a choice of inducements, its match started), its teams are those of today:
     * a player hurt or a skill gained in the meantime counts. From then on the snapshot is fixed.
     */
    private fresh(g: StoredGame): StoredGame {
        if (g.status !== 'live' || g.matchId || g.prep || this.s.gameEvents(g.id).length) return g;
        const home = this.d.team(g.home), away = this.d.team(g.away);
        return home && away ? { ...g, teams: { home: fitTeam(home), away: fitTeam(away) } } : g;
    }

    // ── inducements, then the match (app games) ──────────────────────────

    /**
     * A coach's inducements before an app match: the favourite's first (from its treasury), then the underdog's (petty cash).
     * Once both are in, or there is nothing to choose, the match starts.
     */
    prepare(user: string, gameId: string, raw: unknown) {
        const g = this.needGame(gameId), l = this.leagueOf(g);
        if (g.mode !== 'app' || g.status !== 'live' || g.matchId) throw new HttpError(409, 'The match has already begun.');
        const picks = g.prep?.picks ?? {};
        const st = prepState(g.teams, picks, l.ruleset), side = this.sideOf(g, user);
        if (st.due) {
            if (side !== st.due && (side || !this.isCommissioner(l.id, user))) throw new HttpError(403, `${g.teams[st.due].owner} chooses now.`);
            const p = validPicks(raw, st.lists[st.due], g.teams[st.due].race);
            if (!p) throw new HttpError(400, 'Not on the list of inducements.');
            const next = { ...picks, [st.due]: p };
            if (prepState(g.teams, next, l.ruleset).cost[st.due] > st.budget[st.due]) throw new HttpError(400, 'That is more gold than thou canst spend.');
            this.s.updateGame(g.id, { prep: { picks: next }, teams: g.teams });
        } else if (!side && !this.isCommissioner(l.id, user)) throw new HttpError(403, 'Not thy game.');
        this.startIfReady(g.id);
        this.d.changed?.();
    }

    /** Start an app game's match when no inducement is left to choose, and take their price from the treasuries. */
    private startIfReady(gameId: string) {
        const g = this.needGame(gameId);
        if (g.mode !== 'app' || g.matchId) return;
        const l = this.leagueOf(g), picks = { ...g.prep?.picks };
        let st = prepState(g.teams, picks, l.ruleset);
        // a computer coach spends its petty cash and keeps its treasury
        while (st.due && this.s.isBot(g.teams[st.due].owner)) {
            const c = st.due, petty = c === st.underdog ? st.budget[c] - Math.min(50_000, g.teams[c].treasury) : 0;
            picks[c] = petty > 0 ? autoPicks(st.lists[c], petty, g.teams[c].players.some(p => p.skills.includes('Secret Weapon'))) : NO_PICKS;
            this.s.updateGame(g.id, { prep: { picks }, teams: g.teams });
            st = prepState(g.teams, picks, l.ruleset);
        }
        if (st.due) return;
        const matchId = this.d.createMatch(g.teams.home, g.teams.away, l.ruleset, { ...(g.fixture ? { mustWin: true } : {}), picks: { home: picks.home ?? NO_PICKS, away: picks.away ?? NO_PICKS } });
        this.s.transaction(() => {
            for (const s of SIDES) if (st.fromTreasury[s]) this.s.appendEntry(g[s], { kind: 'treasury', delta: -st.fromTreasury[s] }, g.teams[s].owner, `league:${g.leagueId}:${g.id}`, 'Inducements');
            this.s.updateGame(g.id, { matchId, teams: g.teams, prep: { picks, spent: st.fromTreasury } });
        });
        this.d.begun?.(matchId);
    }

    // ── computer coaches ─────────────────────────────────────────────────

    /** A commissioner brings in a computer coach, with a team freshly drafted (of `race`, or one not in the league yet). */
    addBot(user: string, leagueId: string, b: { race?: unknown }) {
        const l = this.need(leagueId);
        this.needCommissioner(l, user);
        if (l.phase !== 'regular') throw new HttpError(409, 'New teams join in the regular season.');
        const here = this.s.leagueTeams(l.id).filter(t => t.status !== 'withdrawn').flatMap(t => this.d.team(t.teamId) ?? []);
        if (b.race !== undefined && b.race !== null && !RACE_KEYS.includes(b.race as string)) throw new HttpError(400, 'No such race.');
        const others = RACE_KEYS.filter(r => !here.some(t => t.race === r));
        const race = (b.race as string | null | undefined) ?? (others.length ? others : RACE_KEYS)[randomInt(0, others.length || RACE_KEYS.length)]!;
        // a name free of any person's, and not coaching here already
        const free = BOT_NAMES.filter(n => !here.some(t => same(t.owner, n)) && (this.s.isBot(n) || !this.s.getUser(n)));
        if (!free.length) throw new HttpError(409, 'No more computer coaches to be had.');
        const name = free[randomInt(0, free.length)]!, tid = id();
        const bodies = draftTeam(race, l.ruleset, rnd, here.map(t => t.name));
        this.s.transaction(() => {
            if (!this.s.isBot(name)) { this.s.createBot(name); this.s.setProfile(name, null, 'Tick. Tock. Touchdown.'); }
            this.s.createTeam(tid, name);
            for (const e of bodies) this.s.appendEntry(tid, e, name, 'manual', e.kind === 'create' ? `A computer's team of ${raceName(race)}` : undefined);
            this.s.addMember(l.id, name, 'coach');
            this.s.setLeagueTeam(l.id, tid, 'active');
        });
        this.d.changed?.();
    }

    /** Computer teams drafted before they had away kits of their own all wore white: each gets a colour (once; called at the start). */
    dressBots() {
        for (const n of BOT_NAMES) if (this.s.isBot(n)) for (const tid of this.s.teamIds(n)) {
            const t = this.d.team(tid);
            if (t && sameColour(t.awayColour, PLAIN_AWAY)) this.s.appendEntry(tid, { kind: 'colours', colour: t.colour, awayColour: secondKit(t.colour, rnd) }, n, 'manual', 'A proper away kit');
        }
    }

    /**
     * A computer's player who learnt a skill he may not have (the app let them until 1 Jan 2027: Bullseye without Throw
     * Team-Mate…): struck from the game's report, and the dice pick again among the others that were named. Called at the start.
     */
    redoBarred() {
        for (const l of this.s.leagues()) if (l.phase !== 'finished') for (const g of this.s.leagueGames(l.id)) {
            if (g.status !== 'confirmed') continue;
            let redone = false;
            for (const e of standing(this.s.gameEvents(g.id))) {
                const a = e.body;
                if (a.k !== 'advance' || a.cat !== 'primary' || !a.player || !a.options || !this.s.isBot(g.teams[a.side].owner)) continue;
                const p = g.teams[a.side].players.find(x => x.pid === a.player);
                if (!p || !skillBarred(a.skill, p.skills)) continue;
                const options = a.options.filter(o => !skillBarred(o, p.skills));
                if (!options.length) continue;
                const d3 = die(options.length);
                this.s.transaction(() => {
                    this.s.addGameEvent(g.id, e.author, { k: 'void', ref: e.id } as TableEvent);
                    this.s.addGameEvent(g.id, e.author, { ...a, skill: options[d3 - 1]!, options, d3 } as TableEvent);
                });
                redone = true;
                console.log(`${g.teams[a.side].name}: ${p.name} may not have ${a.skill}; he learns ${options[d3 - 1]} instead`);
            }
            if (redone) this.s.transaction(() => { const x = this.s.leagueGame(g.id)!; this.apply(x, 'the rules', this.report(x)); });
        }
    }

    /**
     * The computers play a round among themselves: each free one against the opponent it has met least. They play in the
     * background. Returns how many games began.
     */
    botRound(user: string, leagueId: string): number {
        const l = this.need(leagueId);
        this.needCommissioner(l, user);
        if (l.phase !== 'regular') throw new HttpError(409, 'Only in the regular season.');
        const games = this.s.leagueGames(l.id);
        const met = (a: string, b: string) => games.filter(g => (g.home === a && g.away === b) || (g.home === b && g.away === a)).length;
        const played = (a: string) => games.filter(g => g.home === a || g.away === a).length;
        // free: not in the middle of a game with another computer (one waiting on a person doesn't hold it up)
        const busy = new Set(games.filter(g => g.status === 'live' && SIDES.every(s => this.s.isBot(g.teams[s].owner))).flatMap(g => [g.home, g.away]));
        const free = this.s.leagueTeams(l.id).filter(t => t.status === 'active' && !busy.has(t.teamId)).flatMap(t => this.d.team(t.teamId) ?? []).filter(t => this.s.isBot(t.owner) && !t.retired)
            .map(t => t.id).sort((a, b) => played(a) - played(b) || randomInt(0, 2) - 0.5);
        if (free.length < 2) throw new HttpError(409, busy.size ? 'They are still playing.' : 'It takes two computer coaches.');
        let n = 0;
        while (free.length > 1) {
            const a = free.shift()!, b = [...free].sort((x, y) => met(a, x) - met(a, y) || played(x) - played(y))[0]!;
            free.splice(free.indexOf(b), 1);
            const [home, away] = randomInt(0, 2) ? [a, b] : [b, a];
            this.challenge(this.d.team(home)!.owner, l.id, { from: home, to: away, mode: 'app' });
            n += 1;
        }
        return n;
    }

    /** Play-off games between two computers start by themselves. */
    botFixtures(leagueId: string) {
        for (;;) {
            const l = this.need(leagueId);
            const f = l.phase === 'playoffs' ? l.playoffs?.fixtures.find(x => !x.gameId && !x.winner && x.home && x.away && [x.home, x.away].every(t => this.s.isBot(this.d.team(t!)?.owner ?? ''))) : undefined;
            if (!f) return;
            this.playFixture(this.d.team(f.home!)!.owner, l.id, f.id, 'app');
        }
    }

    /** An app match has ended: the computer does its part of the post-game; with no person in the game, the result stands at once. */
    matchOver(matchId: string) {
        const g = this.s.gameOfMatch(matchId);
        if (!g || g.status !== 'live' || g.calledOff) return;
        this.botsPostgame(g);
        if (SIDES.every(s => this.s.isBot(g.teams[s].owner))) {
            this.transition(g.teams.home.owner, g.id, 'submit');
            if (this.s.leagueGame(g.id)?.status === 'submitted') this.transition(g.teams.away.owner, g.id, 'confirm');
        }
    }
    /**
     * The computers' part of an app game's post-game, as far as it can go now: naming skills goes back and forth, so this
     * runs at the end of the match and again after each thing a person logs.
     */
    private botsPostgame(g: StoredGame) {
        const bots = SIDES.filter(s => this.s.isBot(g.teams[s].owner));
        for (let more = bots.length > 0, i = 0; more && i < 20; i++) more = bots.map(s => this.botStep(g, s)).some(Boolean);
    }
    /** How many skills he has gained in league games (less those struck out again). */
    private learntBefore(teamId: string, pid: string) {
        return Math.max(0, this.s.entries(teamId).reduce((n, { source, body: b }) => n + (source.startsWith('league:') && b.kind === 'skill' && b.pid === pid ? (b.add ? 1 : -1) : 0), 0));
    }
    /**
     * What a side has to answer offers with, and what each of its players would cost to keep: today's treasury with this
     * game's winnings (null while they aren't known) less who is being kept already; today's value with this game's skill.
     */
    private offerTerms(g: StoredGame, r: GameReport, s: Side): { purse: number | null; price: Record<string, number> } {
        const t = this.d.team(g[s]) ?? g.teams[s], price: Record<string, number> = {};
        for (const p of g.teams[s].players) {
            const a = r.advances.find(x => x.side === s && x.player === p.pid), now = t.players.find(x => x.pid === p.pid) ?? p;
            const fresh = a && g.applied?.skills?.[`${s}:${p.pid}:${a.skill}`] === undefined;
            price[p.pid] = now.cost + (fresh ? sevensAdvanceValue(a.cat, this.learntBefore(g[s], p.pid), a.skill) : 0);
        }
        const kept = r.drafted.filter(o => o.side === s && o.offer && o.kept && !o.pending && o.player && !g.applied?.offers?.[`${s}:${o.player}`]).reduce((n, o) => n + (price[o.player!] ?? 0), 0);
        return { purse: r.winnings ? t.treasury - (g.applied?.treasury[s] ?? 0) + r.winnings[s] - kept : null, price };
    }
    /** One side's next thing to do after the game (true: something was done). */
    private botStep(g: StoredGame, s: Side): boolean {
        const l = this.leagueOf(g), me = g.teams[s].owner, sevens = leagueSettings(l.settings, l.ruleset).advancement === 'sevens', other: Side = s === 'home' ? 'away' : 'home';
        const log = this.s.gameEvents(g.id), r = this.report(g);
        const did = (k: TableEvent['k'], x: Side = s) => standing(log).some(e => e.body.k === k && 'side' in e.body && e.body.side === x);
        const add = (b: Record<string, unknown>) => { try { this.addEvent(me, g.id, b); return true; } catch (e) { console.error(`game ${g.id}: ${me} could not log ${String(b.k)}:`, e); return false; } };
        if (!did('fans')) return add({ k: 'fans', side: s, roll: true });
        if (!did('postFans')) return add({ k: 'postFans', side: s, roll: true });
        if (!sevens) {
            const ps = g.teams[s].players, p = ps[randomInt(0, Math.max(1, ps.length))];
            return !did('mvp') && !!p && add({ k: 'mvp', side: s, player: p.pid, name: p.name });
        }
        // the opponent's second skill is the computer's to name: the one it would like least to face
        const his = did('advance', other) ? null : namedSkills(log, other);
        if (his && his.options.length === 1) {
            const { left, need } = nameable(g.teams[other], his.player, his.category);
            const worst = left.filter(k => !his.options.includes(k)).sort((a, b) => skillWorth(b) - skillWorth(a))[0];
            if (need > 1 && worst && add({ k: 'advancePick', side: other, player: his.player, category: his.category, skill: worst })) return true;
        }
        if (!did('advance')) {
            const named = namedSkills(log, s);
            if (!named) {
                const a = pickAdvance(g.teams[s], new Set(r.injuries.filter(i => i.side === s && i.player).map(i => i.player!)));
                if (a) return add({ k: 'advancePick', side: s, player: a.player, category: a.category, skill: a.options[0] });
            } else {
                const { left, need } = nameable(g.teams[s], named.player, named.category), n = named.options.length;
                if (n >= need) return add({ k: 'advance', side: s, player: named.player, cat: 'primary', skill: '', roll: true });
                if (namer(s, n) !== s) return false;          // the opponent names one now
                return add({ k: 'advancePick', side: s, player: named.player, category: named.category, skill: left.filter(k => !named.options.includes(k)).sort((a, b) => skillWorth(a) - skillWorth(b))[0] });
            }
        }
        // offers come once the new skill is known
        for (const p of g.teams[s].players) {
            if (r.injuries.some(i => i.side === s && i.player === p.pid && i.result === 'dead') || !(p.extra.length || r.advances.some(x => x.side === s && x.player === p.pid))) continue;
            const o = r.drafted.find(x => x.side === s && x.player === p.pid);
            if (!o) return add({ k: 'drafted', side: s, player: p.pid, roll: true });
            if (o.pending) return add({ k: 'keep', side: s, player: p.pid, kept: (x => (x.purse ?? 0) >= (x.price[p.pid] ?? 0))(this.offerTerms(g, r, s)) });
        }
        return false;
    }
    /** After a result: a computer's short team hires, and the play-offs go on. */
    private botsAfter(g: StoredGame) {
        if (!g.leagueId) return;
        for (const s of SIDES) {
            const t = this.d.team(g[s]);
            if (!t || t.retired || !this.s.isBot(t.owner)) continue;
            const hired = this.s.entries(t.id).filter(e => e.body.kind === 'hire').length;
            for (const b of refill(t, hired, this.leagueOf(g).ruleset === 'bb11' ? 11 : 8, rnd)) this.s.appendEntry(t.id, b, t.owner, 'manual', 'New blood');
        }
        this.botFixtures(g.leagueId);
    }

    /**
     * A commissioner calls off a game that will never be finished. The record stays (who, when, why) but the game
     * leaves the league's lists; an app match is thrown away. A confirmed result must be reopened first, so a
     * result already in the table and the ledgers is never removed by accident.
     */
    callOff(user: string, gameId: string, reason: unknown) {
        const g = this.needGame(gameId);
        const lg = this.leagueOf(g);
        // a commissioner, or (among friends) either of its coaches: a challenge accepted by mistake
        if (!this.isCommissioner(g.leagueId, user) && !(this.sideOf(g, user) && !leagueSettings(lg.settings, lg.ruleset).strict))
            throw new HttpError(403, 'Only a commissioner (or, among friends, one of its coaches) can call off a game.');
        if (g.status === 'confirmed') throw new HttpError(409, 'The result is confirmed: reopen it first.');
        const why = str(reason, 200);
        if (!why) throw new HttpError(400, 'Say why it is called off.');
        if (lg.phase === 'finished') throw new HttpError(409, 'The league is finished.');
        this.s.transaction(() => {
            // a result that was confirmed once, then reopened, leaves the ledgers with the game; inducements are paid back
            if (g.applied) this.apply(g, user, buildReport([], leagueSettings(lg.settings, lg.ruleset)), false);
            for (const s of SIDES) if (g.prep?.spent?.[s]) this.s.appendEntry(g[s], { kind: 'treasury', delta: g.prep.spent[s] }, user, `league:${g.leagueId}:${g.id}`, 'Game called off: inducements paid back');
            this.s.callOffGame(g.id, user, why);
            if (g.fixture && lg.playoffs) {
                const p = structuredClone(lg.playoffs);
                const f = p.fixtures.find(x => x.id === g.fixture);
                if (f?.gameId === g.id) { f.gameId = null; this.s.updateLeague(lg.id, { playoffs: p }); }
            }
        });
        if (g.matchId) this.d.dropMatch?.(g.matchId);
        this.d.changed?.();
    }
    private sideOf(g: StoredGame, user: string): Side | null {
        return same(g.teams.home.owner, user) ? 'home' : same(g.teams.away.owner, user) ? 'away' : null;
    }

    /** The whole log: the app match's highlights (negative ids) then what the coaches typed in. */
    private log(g: StoredGame): { log: LoggedEvent[]; matchOver: boolean } {
        const own = this.s.gameEvents(g.id);
        if (g.mode !== 'app' || !g.matchId) return { log: own, matchOver: false };
        const m = this.d.matchOf(g.matchId);
        if (!m) return { log: own, matchOver: false };
        const pids = this.pids(g);
        const fromMatch = highlightsFromMatch(m.events, m.names, pids).map(e => ({ ...e, id: -e.id }));
        return { log: [...fromMatch, ...own.map(e => ({ ...e, half: 3, turn: 0 }))], matchOver: m.over };
    }

    private pids(g: StoredGame): Record<string, string> {
        return Object.fromEntries(SIDES.flatMap(s => g.teams[s].players.map((p, i) => [`${s[0]}${i + 1}`, p.pid])));
    }
    private factsOf(g: StoredGame, at: number): GameFacts {
        const m = g.mode === 'app' && g.matchId ? this.d.matchOf(g.matchId) : null;
        return { at, report: this.report(g), match: m ? matchFacts(m.events, this.pids(g)) : null };
    }

    /** Every confirmed game as the record reads it (one confirmed before facts were kept gets them now). */
    record(): RecordGame[] {
        const names = new Map(this.s.leagues().map(l => [l.id, l.name]));
        const bots = { has: (u: string) => seen.get(u) ?? (seen.set(u, this.s.isBot(u)), seen.get(u)!) }, seen = new Map<string, boolean>();
        return this.s.confirmedGames().map(g => {
            let f = g.facts;
            if (!f) { f = this.factsOf(g, g.updated); this.s.setFacts(g.id, f); }
            return { ...f, id: g.id, league: g.leagueId ? { id: g.leagueId, name: names.get(g.leagueId) ?? 'League' } : null, playoff: !!g.fixture, mode: g.mode, teams: g.teams, computer: SIDES.some(s => bots.has(g.teams[s].owner)) };
        });
    }
    records(leagueId: string): LeagueRecords {
        this.need(leagueId);
        return leagueRecords(this.record().filter(g => g.league?.id === leagueId));
    }

    /** A player's page, also once he is dead or gone: then as he last stood. */
    playerPage(teamId: string, pid: string): PlayerPage {
        const t = this.d.team(teamId);
        if (!t) throw new HttpError(404, 'No such team.');
        const alive = t.players.find(p => p.pid === pid), dead = t.fallen?.find(p => p.pid === pid);
        let gone: Team['players'][number] | undefined;
        if (!alive && !dead) {
            const es = this.s.entries(teamId);
            for (let i = es.length - 1; i >= 0 && !gone; i--) if (['fire', 'offseason', 'redraft'].includes(es[i]!.body.kind)) gone = foldTeam(teamId, t.owner, es.slice(0, i)).players.find(p => p.pid === pid);
        }
        const player = alive ?? dead ?? gone;
        if (!player) throw new HttpError(404, 'No such player.');
        return {
            teamId, team: t.name, race: t.race, coach: t.owner, colour: t.colour, awayColour: t.awayColour, player,
            status: alive ? 'active' : dead ? 'dead' : 'gone', killedBy: dead?.by ?? null, ...career(this.record(), teamId, pid),
        };
    }

    private report(g: StoredGame, settings = (l => leagueSettings(l.settings, l.ruleset))(this.leagueOf(g))): GameReport {
        return friendlyReport(g, buildReport(this.log(g).log, settings, { home: g.teams.home.fans, away: g.teams.away.fans }));
    }

    game(user: string, gameId: string): GameView {
        const g = this.needGame(gameId);
        const l = this.leagueOf(g);
        const settings = leagueSettings(l.settings, l.ruleset);
        const { log, matchOver } = this.log(g);
        const st = g.mode === 'table' ? tableState(log, l.ruleset, g.teams, { mustWin: !!g.fixture }) : null;
        const f = g.fixture ? l.playoffs?.fixtures.find(x => x.id === g.fixture) : undefined;
        const report = this.report(g, settings);
        return {
            id: g.id, leagueId: l.id, leagueName: l.name, ruleset: l.ruleset, mode: g.mode, status: g.status, matchId: g.matchId, matchOver, picks: g.prep?.picks ?? {},
            playoff: f && l.playoffs ? fixtureName(f, l.playoffs.rounds) : null, advancement: settings.advancement, strict: settings.strict,
            teams: g.teams, coaches: { home: g.teams.home.owner, away: g.teams.away.owner },
            // the whole log (struck entries and corrections too, so they can be undone), stamped where it stands
            log: st ? (stamps => log.map(e => stamps.get(e.id) ?? e))(new Map(st.stamped.map(e => [e.id, e]))) : log,
            state: st ? (({ stamped: _, ...rest }) => rest)(st) : null,
            report: friendlyReport(g, buildReport(log, settings, { home: g.teams.home.fans, away: g.teams.away.fans })),
            ...(g.leagueId && report.drafted.some(o => o.pending) ? { offers: { home: this.offerTerms(g, report, 'home'), away: this.offerTerms(g, report, 'away') } } : {}),
            friendly: !g.leagueId,
            submittedBy: g.submittedBy, confirmedBy: g.confirmedBy, dispute: g.dispute,
            me: { side: this.sideOf(g, user), commissioner: !this.sideOf(g, user) && this.isCommissioner(l.id, user), callOff: g.status !== 'confirmed' && (this.isCommissioner(l.id, user) || (!!this.sideOf(g, user) && !settings.strict)) },
        };
    }

    /**
     * Add to a game's log. Each roll belongs to one coach (`mayLog`): the other coach can't make it, and it can't be made
     * twice or out of turn. With `roll: true` the server rolls the dice (the coaches' phones never do). A commissioner
     * who doesn't play in the game may log anything; one who plays is just a coach here.
     */
    addEvent(user: string, gameId: string, raw: unknown): number {
        const g = this.needGame(gameId);
        const l = this.leagueOf(g);
        const side = this.sideOf(g, user);
        const referee = !side && this.isCommissioner(l.id, user);
        if (!side && !referee) throw new HttpError(403, 'Only the two coaches can write this game’s log.');
        if (l.phase === 'finished') throw new HttpError(409, 'The league is finished.');
        if (g.status !== 'live' && g.status !== 'disputed') throw new HttpError(409, g.status === 'confirmed' ? 'The result is confirmed: a commissioner can reopen it.' : 'The result is waiting for confirmation.');
        if (!raw || typeof raw !== 'object') throw new HttpError(400, 'No event.');
        const { roll, ...rest } = raw as Record<string, unknown>;
        const sevens = leagueSettings(l.settings, l.ruleset).advancement === 'sevens';
        const { log, matchOver } = this.log(g);
        const own = this.s.gameEvents(g.id);
        const st = g.mode === 'table' ? tableState(log, l.ruleset, g.teams, { mustWin: !!g.fixture }) : null;
        if (g.mode === 'app' && !APP_KINDS.has(rest.k as TableEvent['k'])) throw new HttpError(400, 'The referee records that in an app match.');

        // who may log it, before any dice are rolled
        const probe = { ...rest, ...(rest.k === 'weather' || rest.k === 'kickoff' ? { dice: [1, 1] } : {}) } as TableEvent;
        const strict = leagueSettings(l.settings, l.ruleset).strict;
        // the same entry sent again (a phone that lost the wifi and retried): it is already in
        if (typeof rest.cid === 'string') { const dup = own.find(e => (e.body as { cid?: string }).cid === rest.cid); if (dup) return dup.id; }
        const who = mayLog(probe, st, g.mode === 'table' ? log : own, matchOver, strict);
        if ('error' in who) throw new HttpError(409, who.error);
        if (who.by !== 'either' && side !== who.by && !referee) throw new HttpError(403, `That one is for ${g.teams[who.by].owner} to roll.`);

        const b = this.complete(g, rest, roll === true, log, sevens);
        // the sender's id stays on the entry: his page finds the roll by it, and a retry doesn't roll again
        if (typeof rest.cid === 'string') (b as { cid?: string }).cid = rest.cid;
        const err = validTableEvent(b);
        if (err) throw new HttpError(400, err);
        if (b.k === 'void') {
            // any entry not already struck, a strike included (striking a strike restores what it struck)
            const target = own.find(e => e.id === b.ref);
            if (!target || struckBy(own).has(target.id)) throw new HttpError(400, 'No such entry to strike.');
            // a roll the app made can't be taken back by the coach it was rolled for (no re-rolling by striking)
            // the three skills are named in turn: only the last one, by whoever named it, and not once the D3 has fallen
            if (target.body.k === 'advancePick' && (g.mode === 'app' || strict) && !referee) {
                const x = target.body.side;
                if (this.sideOf(g, target.author) !== side) throw new HttpError(403, 'Thine opponent named that one.');
                if (namedSkills(own, x)?.last !== target.id || standing(own).some(e => e.body.k === 'advance' && e.body.side === x)) throw new HttpError(409, 'Too late to take that back.');
            }
            const rolledFor = this.sideOf(g, target.author);
            if (strict && 'app' in target.body && target.body.app && rolledFor && rolledFor === side) throw new HttpError(403, 'Thine opponent (or a commissioner) can strike a roll the app made for thee, not thou.');
        }
        if (b.k === 'fix') {
            const target = standing(own).find(e => e.id === b.ref);
            const orig = own.find(e => e.id === b.ref);
            if (!target || !orig) throw new HttpError(400, 'No such entry to correct.');
            const pair = (k: string) => (k === 'ko' ? 'cas' : k);
            if (!FIXABLE.has(orig.body.k) || pair(orig.body.k) !== pair(b.body.k)) throw new HttpError(400, 'Strike it and log it again instead.');
            if (strict && !referee && this.sideOf(g, orig.author) !== side) throw new HttpError(403, 'Only who logged it (or a commissioner) can correct it.');
            if (b.body.k === 'fans') b.body = { ...b.body, dedicated: g.teams[b.body.side].fans };
        }
        // keep only plain values, trimmed
        const clean = JSON.parse(JSON.stringify(b, (k, v) => (typeof v === 'string' ? v.trim().slice(0, k === 'text' ? 200 : 60) : v))) as TableEvent;
        if (!own.length) this.s.updateGame(g.id, { teams: g.teams });      // the game has begun: these are its teams
        const n = this.s.addGameEvent(g.id, user, clean);
        if (g.mode === 'app' && matchOver && !this.s.isBot(user)) this.botsPostgame(g);
        this.d.changed?.();
        return n;
    }

    /** Fill in what the server decides: the dice when asked to roll, the dedicated fans, a player's new-skill count, a Sevens skill. */
    private complete(g: StoredGame, e: Record<string, unknown>, roll: boolean, log: LoggedEvent[], sevens: boolean): TableEvent {
        const k = e.k as TableEvent['k'];
        if (roll && !ROLLABLE.has(k)) throw new HttpError(400, 'The app doesn’t roll for that.');
        const sd = e.side as Side;
        const team = (sd === 'home' || sd === 'away') ? g.teams[sd] : null;
        const live = standing(log);
        const hurt = new Set(live.flatMap(x => (x.body.k === 'cas' && x.body.side !== sd && x.body.victim && !x.body.saved ? [x.body.victim] : [])));
        const app = roll ? { app: true as const } : {};
        switch (k) {
            case 'fans': return { ...e, ...(roll ? { d3: die(3) } : {}), dedicated: team?.fans ?? 1, ...app } as TableEvent;
            case 'weather': case 'kickoff': return { ...e, ...(roll ? { dice: [die(6), die(6)] } : {}), ...app } as TableEvent;
            case 'postFans': return { ...e, ...(roll ? { die: die(6) } : {}), ...app } as TableEvent;
            case 'penalties': {
                if (!roll) return e as TableEvent;
                const rolls: [number, number][] = [];
                for (let i = 0; i < 5; i++) { let h = 0, a = 0; while (h === a) { h = die(6); a = die(6); } rolls.push([h, a]); }
                return { k: 'penalties', rolls, winner: penaltyWinner(rolls), app: true };
            }
            case 'drafted': {
                const p = team?.players.find(x => x.pid === e.player);
                if (!p) throw new HttpError(400, 'Which player?');
                if (live.some(x => x.body.k === 'cas' && x.body.side !== sd && x.body.victim === p.pid && x.body.result === 'dead' && !x.body.saved)) throw new HttpError(400, `${p.name} is dead: no offer for him.`);
                const skills = p.extra.length + live.filter(x => x.body.k === 'advance' && x.body.side === sd && x.body.player === p.pid).length;
                if (!skills) throw new HttpError(400, `${p.name} has no new skill: no offer for him.`);
                const v = roll ? die(6) : Number(e.die);
                return { k: 'drafted', side: sd, player: p.pid, name: p.name, die: v, skills, ...(v > skills ? { kept: true } : {}), ...app } as TableEvent;
            }
            case 'keep': {
                const p = team?.players.find(x => x.pid === e.player);
                if (p && e.kept === true) {
                    const { purse, price } = this.offerTerms(g, this.report(g), sd), cost = price[p.pid]!;
                    if (purse === null) throw new HttpError(409, 'The winnings first: roll for the fans, then it is clear what thou canst pay.');
                    if (cost > purse) throw new HttpError(409, `${p.name} costs ${gp(cost)} to keep, and the treasury holds ${gp(purse)}.`);
                }
                return e as TableEvent;
            }
            case 'randomPlayer': {
                if (!roll || !team) throw new HttpError(400, 'The app picks the player.');
                const pool = team.players.filter(p => !hurt.has(p.pid));
                if (!pool.length) throw new HttpError(400, 'No player can be picked.');
                const p = pool[die(pool.length) - 1]!;
                return { k: 'randomPlayer', side: sd, player: p.pid, name: p.name, app: true };
            }
            case 'skillRoll': {
                const picked = [...live].reverse().find(x => x.body.k === 'randomPlayer' && x.body.side === sd);
                if (!team || !picked || picked.body.k !== 'randomPlayer') throw new HttpError(409, 'Pick the player at random first.');
                const p = team.players.find(x => x.pid === (picked.body as { player: string }).player)!;
                const cat = e.category as Learnable;
                if (!skillAccess(team.race, p.position).secondary.includes(cat)) throw new HttpError(400, `${p.position} has no such Secondary category.`);
                const ok = (s: string) => !advanceError(team, p.pid, s, 'secondary', sevens);
                if (!skillTable(cat).some(ok)) throw new HttpError(400, `Nothing in that category is left for ${p.name}.`);
                const pair = (d1?: number, d2?: number): [number, number, string] => {
                    for (let i = 0; i < 200; i++) {
                        const a = d1 ?? die(6), b = d2 ?? die(6), s = skillFromRoll(cat, a, b);
                        if (ok(s)) return [a, b, s];
                        if (d1 !== undefined) throw new HttpError(400, `${s}: he can’t take it. Roll that pair again.`);
                    }
                    throw new HttpError(400, 'No skill found.');
                };
                const dice = Array.isArray(e.dice) ? (e.dice as number[]) : [];
                if (!roll && (dice.length !== 4 || !dice.every(x => Number.isInteger(x) && x >= 1 && x <= 6))) throw new HttpError(400, 'Four D6, please.');
                const one = roll ? pair() : pair(dice[0], dice[1]), two = roll ? pair() : pair(dice[2], dice[3]);
                return { k: 'skillRoll', side: sd, player: p.pid, name: p.name, category: CATEGORY_NAME[cat], dice: [one[0], one[1], two[0], two[1]], options: [...new Set([one[2], two[2]])], ...app };
            }
            case 'advancePick': {
                if (!team || !sevens) throw new HttpError(400, 'Which team?');
                const named = namedSkills(log, sd), p = team.players.find(x => x.pid === (named?.player ?? e.player));
                if (!p) throw new HttpError(400, 'Pick a player of the team.');
                if (hurt.has(p.pid)) throw new HttpError(400, 'A player hurt this game can’t gain a skill.');
                const category = named?.category ?? String(e.category ?? ''), skill = String(e.skill ?? '').trim();
                const { left, need } = nameable(team, p.pid, category);
                if (!need) throw new HttpError(400, `Not one of ${p.position}'s Primary categories, or nothing in it is left for him.`);
                if (named && named.options.length >= need) throw new HttpError(409, 'The skills are named: roll the D3.');
                if (named?.options.includes(skill)) throw new HttpError(400, `${skill} is named already.`);
                const why = advanceError(team, p.pid, skill, 'primary', sevens);
                if (why) throw new HttpError(400, why);
                if (!left.includes(skill)) throw new HttpError(400, 'The three skills come from one category.');
                return { k: 'advancePick', side: sd, player: p.pid, name: p.name, category, skill };
            }
            case 'advance': {
                if (!team) throw new HttpError(400, 'Which team?');
                const named = e.cat === 'primary' && sevens ? namedSkills(log, sd) : null;
                const p = team.players.find(x => x.pid === (named?.player ?? e.player));
                if (!p) throw new HttpError(400, 'Pick a player of the team.');
                if (hurt.has(p.pid)) throw new HttpError(400, 'A player hurt this game can’t gain a skill.');
                let skill = String(e.skill ?? '').trim();
                let extra: Record<string, unknown> = {};
                if (e.cat === 'primary') {
                    // in the app, or by strict rules, the three were named one by one, the second by the opponent
                    if (sevens && (named || g.mode === 'app' || leagueSettings(this.leagueOf(g).settings, this.leagueOf(g).ruleset).strict)
                        && !(named && named.options.length >= nameable(team, p.pid, named.category).need)) throw new HttpError(409, 'Name the skills first: thou, thine opponent, thou again.');
                    const options = named ? named.options : Array.isArray(e.options) ? (e.options as unknown[]).map(o => String(o).trim()) : [];
                    if (sevens) {
                        if (!options.length || new Set(options).size !== options.length) throw new HttpError(400, 'Name the skills the D3 picks from.');
                        for (const o of options) { const why = advanceError(team, p.pid, o, 'primary', sevens); if (why) throw new HttpError(400, why); }
                        if (new Set(options.map(skillCategory)).size > 1) throw new HttpError(400, 'The three skills come from one category.');
                        const left = skillTable(skillCategory(options[0]!) as Learnable).filter(o => !advanceError(team, p.pid, o, 'primary', sevens)).length;
                        if (options.length < Math.min(3, left)) throw new HttpError(400, 'Three skills to pick from.');
                        const d3 = roll ? die(3) : Number(e.d3);
                        if (!(d3 >= 1 && d3 <= 3)) throw new HttpError(400, 'A D3.');
                        skill = options[(d3 - 1) % options.length]!;
                        extra = { options, d3, ...app };
                    }
                } else if (sevens) {
                    const last = [...live].reverse().find(x => x.body.k === 'skillRoll' && x.body.side === sd);
                    if (!last || last.body.k !== 'skillRoll' || last.body.player !== p.pid) throw new HttpError(409, 'Roll his two skills first.');
                    if (!last.body.options.includes(skill)) throw new HttpError(400, `Keep one of ${last.body.options.join(' or ')}.`);
                }
                const why = advanceError(team, p.pid, skill, e.cat as SkillPick, sevens);
                if (why) throw new HttpError(400, why);
                return { k: 'advance', side: sd, player: p.pid, name: p.name, skill, cat: e.cat, ...extra } as TableEvent;
            }
            default: return e as TableEvent;
        }
    }

    transition(user: string, gameId: string, action: unknown, reason?: unknown) {
        const g = this.needGame(gameId);
        const l = this.leagueOf(g);
        // a commissioner who plays in the game is just a coach for it
        const side = this.sideOf(g, user), comm = !side && this.isCommissioner(l.id, user);
        if (l.phase === 'finished') throw new HttpError(409, 'The league is finished: a commissioner can reopen it.');
        const submitterSide = g.submittedBy ? this.sideOf(g, g.submittedBy) : null;
        const otherCoach = !!side && side !== submitterSide;
        switch (action) {
            case 'submit': {
                if (!side && !comm) throw new HttpError(403, 'Only the coaches submit a result.');
                if (g.status !== 'live' && g.status !== 'disputed') throw new HttpError(409, 'Already submitted.');
                const { log, matchOver } = this.log(g);
                if (g.mode === 'app' && !matchOver) throw new HttpError(409, 'The match isn’t over yet.');
                if (g.mode === 'table') {
                    const st = tableState(log, l.ruleset, g.teams, { mustWin: !!g.fixture });
                    if (st.step === 'extraTime' || st.step === 'penalties') throw new HttpError(409, 'A play-off game needs a winner: extra time, then penalties.');
                    if (st.step !== 'postgame' && st.step !== 'done') throw new HttpError(409, 'Finish the game first (or record a concession).');
                }
                if (g.fixture && !buildReport(log, leagueSettings(l.settings, l.ruleset)).winner) throw new HttpError(409, 'A play-off game needs a winner: extra time, then penalties.');
                if (buildReport(log, leagueSettings(l.settings, l.ruleset)).drafted.some(o => o.pending)) throw new HttpError(409, 'An offer from a professional team waits for an answer.');
                if (!leagueSettings(l.settings, l.ruleset).strict) {
                    // among friends "we agree" settles it at once; the other coach may still dispute it afterwards
                    this.s.transaction(() => {
                        this.s.updateGame(g.id, { status: 'confirmed', submittedBy: user, confirmedBy: user, dispute: null });
                        const r = this.report(g, leagueSettings(l.settings, l.ruleset));
                        this.apply(g, user, r);
                        this.settleFixture(g, r);
                    });
                    break;
                }
                this.s.updateGame(g.id, { status: 'submitted', submittedBy: user, dispute: null });
                // the computer takes a person's word for it
                if (side && !this.s.isBot(user) && this.s.isBot(g.teams[side === 'home' ? 'away' : 'home'].owner)) { this.transition(g.teams[side === 'home' ? 'away' : 'home'].owner, g.id, 'confirm'); return; }
                break;
            }
            case 'confirm':
                if (!(g.status === 'submitted' && otherCoach) && !(comm && (g.status === 'submitted' || g.status === 'disputed')))
                    throw new HttpError(403, g.status === 'submitted' ? 'The other coach confirms (or a commissioner).' : 'Nothing to confirm.');
                this.s.transaction(() => {
                    this.s.updateGame(g.id, { status: 'confirmed', confirmedBy: user });
                    const r = this.report(g, leagueSettings(l.settings, l.ruleset));
                    this.apply(g, user, r);
                    this.settleFixture(g, r);
                });
                break;
            case 'dispute': {
                const friendly = !leagueSettings(l.settings, l.ruleset).strict;
                if (friendly ? !(g.status === 'confirmed' || g.status === 'submitted') || !(side || comm) : g.status !== 'submitted' || !(otherCoach || comm))
                    throw new HttpError(403, friendly ? 'Only the coaches can dispute a result.' : 'Only the other coach can dispute a submitted result.');
                const why = str(reason, 300);
                if (!why) throw new HttpError(400, 'Say what is wrong.');
                this.s.transaction(() => {
                    if (g.status === 'confirmed') this.unsettleFixture(g);
                    this.s.updateGame(g.id, { status: 'disputed', dispute: `${user}: ${why}` });
                });
                break;
            }
            case 'reopen':
                // among friends either coach may reopen his game to fix it; confirming again writes only the difference
                if (!comm && !(side && !leagueSettings(l.settings, l.ruleset).strict)) throw new HttpError(403, 'Only a commissioner can reopen a game.');
                if (g.status === 'live') throw new HttpError(409, 'The game is open.');
                this.s.transaction(() => {
                    if (g.status === 'confirmed') this.unsettleFixture(g);
                    this.s.updateGame(g.id, { status: 'live', submittedBy: null, confirmedBy: null });
                });
                break;
            default: throw new HttpError(400, 'Submit, confirm, dispute or reopen?');
        }
        if (this.s.leagueGame(g.id)?.status === 'confirmed') this.botsAfter(g);
        this.d.changed?.();
    }

    /**
     * Write the result into both ledgers: winnings to the treasury, the dedicated fans' change, each player's SPP, his new
     * skill, and his injury: the dead leave the roster, the hurt miss the next game, and who sat this one out is fit again.
     * A game confirmed again (after a reopen) writes only what changed since. `played` false: the game is called off.
     */
    private apply(g: StoredGame, author: string, r: GameReport, played = true) {
        if (!g.leagueId) { this.s.setFacts(g.id, this.factsOf(g, g.facts?.at ?? Date.now())); return; }   // a friendly changes neither team
        const before: Applied = g.applied ?? { treasury: {}, fans: {}, spp: {} };
        const now: Applied = { treasury: {}, fans: {}, spp: {}, skills: { ...before.skills }, offers: { ...before.offers }, injuries: { ...before.injuries }, recovered: { ...before.recovered } };
        const source = `league:${g.leagueId}:${g.id}`;
        for (const s of SIDES) {
            const teamId = g[s], t = this.d.team(teamId);
            now.treasury[s] = r.winnings?.[s] ?? 0;
            now.fans[s] = r.dedicatedFans[s] ?? 0;
            now.spp[s] = Object.fromEntries(Object.entries(r.spp[s]).filter(([k]) => !k.startsWith('?')).map(([k, v]) => [k, v.spp]));
            if (!t) continue;
            const write = (body: EntryBody, reason: string) => this.s.appendEntry(teamId, body, author, source, reason);
            // the worst that befell each player; one that no longer stands is taken back first
            const worst: Record<string, { result: 'sh' | 'si' | 'li' | 'dead'; by?: string }> = {};
            for (const i of r.injuries) {
                if (i.side !== s || !i.player || i.result === 'bh') continue;
                const o = worst[`${s}:${i.player}`];
                if (!o || WORSE.indexOf(i.result) > WORSE.indexOf(o.result)) worst[`${s}:${i.player}`] = { result: i.result, ...(i.by ? { by: i.by } : {}) };
            }
            for (const [key, e] of Object.entries(now.injuries!)) {
                if (!key.startsWith(`${s}:`) || worst[key]?.result === e.result) continue;
                write({ kind: 'revoke', id: e.id }, 'Corrected in the game report');
                delete now.injuries![key];
            }
            if (!played) for (const [key, eid] of Object.entries(now.recovered!)) if (key.startsWith(`${s}:`)) { write({ kind: 'revoke', id: eid }, 'Game called off'); delete now.recovered![key]; }
            if (played) for (const p of g.teams[s].out ?? []) {
                const key = `${s}:${p.pid}`;
                if (now.recovered![key] === undefined && this.d.team(teamId)?.players.some(x => x.pid === p.pid && x.missNext)) now.recovered![key] = write({ kind: 'recover', pid: p.pid }, 'Sat out a game');
            }
            const dt = now.treasury[s]! - (before.treasury[s] ?? 0);
            if (dt) write({ kind: 'treasury', delta: dt }, 'Winnings');
            const df = now.fans[s]! - (before.fans[s] ?? 0);
            if (df) write({ kind: 'staff', fans: Math.max(1, t.fans + df) }, 'Dedicated fans after the game');
            for (const pid of new Set([...Object.keys(now.spp[s]!), ...Object.keys(before.spp[s] ?? {})])) {
                const d = (now.spp[s]![pid] ?? 0) - (before.spp[s]?.[pid] ?? 0);
                if (d && [...t.players, ...(t.fallen ?? [])].some(p => p.pid === pid)) write({ kind: 'spp', pid, delta: d }, 'Star Player Points');
            }
            // Sevens: each skill gained goes on the player with its value (+10k/+20k Primary, +20k/+30k Secondary, more after the first)
            const gained = new Set(r.advances.filter(x => x.side === s && x.player).map(a => `${s}:${a.player}:${a.skill}`));
            for (const [key, v] of Object.entries(now.skills!)) {       // struck out after an earlier confirmation: take it back
                if (!key.startsWith(`${s}:`) || gained.has(key)) continue;
                const [, pid, skill] = key.split(':') as [string, string, string];
                if (this.d.team(teamId)?.players.some(p => p.pid === pid)) {
                    write({ kind: 'skill', pid, skill, add: false }, 'Skill struck from the game report');
                    write({ kind: 'value', pid, delta: -v }, 'Skill struck from the game report');
                }
                delete now.skills![key];
            }
            for (const a of r.advances.filter(x => x.side === s && x.player)) {
                const key = `${s}:${a.player}:${a.skill}`;
                if (now.skills![key] !== undefined) continue;
                const p = this.d.team(teamId)?.players.find(x => x.pid === a.player);
                if (!p) continue;
                const earlier = this.learntBefore(teamId, a.player!);
                const v = sevensAdvanceValue(a.cat, earlier, a.skill);
                if (!p.skills.includes(a.skill)) write({ kind: 'skill', pid: p.pid, skill: a.skill, add: true }, `${a.cat === 'primary' ? 'Primary' : 'Secondary'} skill after the game`);
                write({ kind: 'value', pid: p.pid, delta: v }, 'New skill');
                now.skills![key] = v;
            }
            // Sevens: an offer from a professional team: pay his value to keep him (and he costs 15k more), or he goes
            for (const o of r.drafted.filter(x => x.side === s && x.player && x.offer && !x.pending)) {
                const key = `${s}:${o.player}`;
                if (now.offers![key]) continue;
                const p = this.d.team(teamId)?.players.find(x => x.pid === o.player);
                if (!p) continue;
                if (o.kept) {
                    write({ kind: 'treasury', delta: -p.cost }, `Kept ${p.name} after an offer`);
                    write({ kind: 'value', pid: p.pid, delta: SEVENS_DRAFT_RAISE }, 'A raise to stay');
                } else write({ kind: 'fire', pid: p.pid }, 'Left for a professional team');
                now.offers![key] = o.kept ? 'kept' : 'gone';
            }
            for (const [key, w] of Object.entries(worst)) {
                const pid = key.slice(s.length + 1);
                if (now.injuries![key] || !this.d.team(teamId)?.players.some(x => x.pid === pid)) continue;
                const eid = w.result === 'dead' ? write({ kind: 'death', pid, ...(w.by ? { by: w.by.slice(0, 40) } : {}) }, 'Killed in the game') : write({ kind: 'injury', pid, result: w.result }, 'Hurt in the game');
                now.injuries![key] = { id: eid, result: w.result };
            }
        }
        this.s.updateGame(g.id, { applied: now });
        if (played) this.s.setFacts(g.id, this.factsOf(g, g.facts?.at ?? Date.now()));
    }
}

