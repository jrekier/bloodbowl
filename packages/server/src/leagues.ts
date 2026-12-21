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
    advanceError, buildReport, CHALLENGE_DAYS, FIXABLE, struckBy, CATEGORY_NAME, highlightsFromMatch, mayLog, ROLLABLE, skillAccess, skillCategory, skillFromRoll, skillTable, leagueSettings, SEVENS_DRAFT_RAISE, sevensAdvanceValue, SIDES, standings, standing, tableState, teamValue, validTableEvent,
    type EntryBody, type GameReport, type GameView, type LeagueChallenge, type LeagueGameSummary, type LeagueSummary, type LeagueTeam,
    type LeagueView, type Learnable, type LoggedEvent, type Side, type SkillPick, type TableEvent, type Team,
} from '@bb/shared';
import { HttpError } from './errors.js';
import type { Applied, Store, StoredGame, StoredLeague } from './store.js';

export interface LeagueDeps {
    store: Store;
    team: (id: string) => Team | null;
    /** Start an app match between two teams (snapshots), seats tied to their coaches. Returns its id. */
    createMatch: (home: Team, away: Team, ruleset: RulesetId) => string;
    /** Throw away an app match (its league game was called off). */
    dropMatch?: (id: string) => void;
    /** An app match's events and player names, and whether it's over. */
    matchOf: (id: string) => { events: MatchEvent[]; names: Record<string, string>; over: boolean } | null;
    changed?: () => void;
}

const id = (n = 6) => randomBytes(n).toString('base64url');
/** A fair die, rolled here and nowhere else. */
const die = (sides: number) => randomInt(1, sides + 1);
const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
/** Kinds the coaches may log in an app game: the engine records the rest. */
const APP_KINDS = new Set<TableEvent['k']>(['fans', 'mvp', 'postFans', 'advance', 'randomPlayer', 'skillRoll', 'drafted', 'keep', 'note', 'void']);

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
        };
    }

    list(user: string): LeagueSummary[] { return this.s.leagues().map(l => this.summary(l, user)); }

    create(user: string, b: { name?: unknown; ruleset?: unknown; code?: unknown }): string {
        const name = str(b.name, 40);
        if (name.length < 3) throw new HttpError(400, 'Name the league (3 to 40 characters).');
        if (b.ruleset !== 'bb7' && b.ruleset !== 'bb11') throw new HttpError(400, 'Sevens or Classic?');
        const code = str(b.code, 20) || null;
        const lid = id();
        this.s.createLeague({ id: lid, name, ruleset: b.ruleset, code, settings: leagueSettings({}, b.ruleset) }, user);
        return lid;
    }

    view(user: string, leagueId: string): LeagueView {
        const l = this.need(leagueId);
        const settings = leagueSettings(l.settings, l.ruleset);
        const sum = this.summary(l, user);
        const teams: LeagueTeam[] = this.s.leagueTeams(l.id).flatMap(lt => {
            const t = this.d.team(lt.teamId);
            return t ? [{ teamId: t.id, name: t.name, race: t.race, coach: t.owner, colour: t.colour, tv: teamValue(t), status: lt.status, joined: lt.joined }] : [];
        });
        this.tidyChallenges(l.id);
        const challenges: LeagueChallenge[] = this.s.leagueChallenges(l.id).map(c => ({
            id: c.id, from: c.from, to: c.to, mode: c.mode, note: c.note, status: c.status, created: c.created, answered: c.answered, gameId: c.gameId,
        }));
        const stored = this.s.leagueGames(l.id);
        const reports = new Map(stored.map(g => [g.id, this.report(g, settings)]));
        const games: LeagueGameSummary[] = stored.map(g => ({
            id: g.id, mode: g.mode, home: g.home, away: g.away, status: g.status, matchId: g.matchId,
            score: [reports.get(g.id)!.score.home, reports.get(g.id)!.score.away], created: g.created, updated: g.updated,
        }));
        const table = standings(teams.filter(t => t.status === 'active').map(t => t.teamId),
            stored.filter(g => g.status === 'confirmed').map(g => ({ home: g.home, away: g.away, report: reports.get(g.id)! })), settings);
        return {
            league: { ...sum, settings, code: sum.myRole === 'commissioner' ? l.code : null },
            members: this.s.members(l.id).map(m => ({ username: m.username, role: m.role })),
            teams, challenges, games, standings: table,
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
        if (b.settings !== undefined) f.settings = leagueSettings(b.settings, l.ruleset);
        this.s.updateLeague(l.id, f);
        if (typeof b.promote === 'string') {
            if (!this.s.roleIn(l.id, b.promote)) throw new HttpError(400, 'Not a member of this league.');
            this.s.setRole(l.id, b.promote, 'commissioner');
        }
    }

    // ── teams ────────────────────────────────────────────────────────────

    register(user: string, leagueId: string, teamId: unknown) {
        const l = this.need(leagueId);
        const role = this.s.roleIn(l.id, user);
        if (!role) throw new HttpError(403, 'Join the league first.');
        const t = typeof teamId === 'string' ? this.d.team(teamId) : null;
        if (!t || !same(t.owner, user) || t.retired) throw new HttpError(400, 'Pick one of your teams.');
        if (t.players.length === 0) throw new HttpError(400, 'That team has no players yet.');
        const elsewhere = this.s.leaguesOfTeam(t.id).find(x => x.leagueId !== l.id && x.status !== 'withdrawn');
        if (elsewhere) throw new HttpError(409, `That team already plays in ${this.s.league(elsewhere.leagueId)?.name ?? 'another league'}.`);
        const now = this.s.leaguesOfTeam(t.id).find(x => x.leagueId === l.id);
        if (now && now.status !== 'withdrawn') throw new HttpError(409, 'That team is already registered.');
        const settings = leagueSettings(l.settings, l.ruleset);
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

    challenge(user: string, leagueId: string, b: { from?: unknown; to?: unknown; mode?: unknown; note?: unknown }): string {
        const l = this.need(leagueId);
        const active = new Set(this.s.leagueTeams(l.id).filter(x => x.status === 'active').map(x => x.teamId));
        const from = typeof b.from === 'string' ? this.d.team(b.from) : null;
        const to = typeof b.to === 'string' ? this.d.team(b.to) : null;
        if (!from || !same(from.owner, user) || !active.has(from.id)) throw new HttpError(400, 'Challenge with one of thy teams in this league.');
        if (!to || !active.has(to.id) || to.id === from.id) throw new HttpError(400, 'Pick a team of this league to challenge.');
        if (same(to.owner, user)) throw new HttpError(400, 'Thou canst not challenge thine own team.');
        if (b.mode !== 'app' && b.mode !== 'table') throw new HttpError(400, 'In the app or on the table?');
        const open = this.s.leagueChallenges(l.id).some(c => c.status === 'open' && ((c.from === from.id && c.to === to.id) || (c.from === to.id && c.to === from.id)));
        if (open) throw new HttpError(409, 'There is already a challenge between these two teams.');
        const cid = id();
        this.s.addLeagueChallenge({ id: cid, leagueId: l.id, from: from.id, to: to.id, mode: b.mode, note: str(b.note, 200) || null });
        this.d.changed?.();
        return cid;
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
        const active = new Set(this.s.leagueTeams(l.id).filter(x => x.status === 'active').map(x => x.teamId));
        if (!from || from.retired || !active.has(from.id)) throw new HttpError(410, 'The challenging team has left the league.');
        if (to.retired || !active.has(to.id)) throw new HttpError(400, 'Thy team is no longer in the league.');
        if (!from.players.length || !to.players.length) throw new HttpError(400, 'Both teams need players.');
        // the challenger is the home team; both teams play as they stand now
        const gid = id();
        const matchId = c.mode === 'app' ? this.d.createMatch(from, to, l.ruleset) : null;
        this.s.transaction(() => {
            this.s.createGame({ id: gid, leagueId: l.id, home: from.id, away: to.id, mode: c.mode, matchId, teams: { home: from, away: to } });
            this.s.answerChallenge(c.id, 'accepted', gid);
        });
        this.d.changed?.();
        return { gameId: gid };
    }

    // ── games ────────────────────────────────────────────────────────────

    private needGame(gameId: string): StoredGame {
        const g = this.s.leagueGame(gameId);
        if (!g) throw new HttpError(404, 'No such game.');
        if (g.calledOff) throw new HttpError(410, `This game was called off by ${g.calledOff.by}: ${g.calledOff.reason}`);
        return g;
    }

    /**
     * A commissioner calls off a game that will never be finished. The record stays (who, when, why) but the game
     * leaves the league's lists; an app match is thrown away. A confirmed result must be reopened first, so a
     * result already in the table and the ledgers is never removed by accident.
     */
    callOff(user: string, gameId: string, reason: unknown) {
        const g = this.needGame(gameId);
        const lg = this.need(g.leagueId);
        // a commissioner, or (among friends) either of its coaches: a challenge accepted by mistake
        if (!this.isCommissioner(g.leagueId, user) && !(this.sideOf(g, user) && !leagueSettings(lg.settings, lg.ruleset).strict))
            throw new HttpError(403, 'Only a commissioner (or, among friends, one of its coaches) can call off a game.');
        if (g.status === 'confirmed') throw new HttpError(409, 'The result is confirmed: reopen it first.');
        const why = str(reason, 200);
        if (!why) throw new HttpError(400, 'Say why it is called off.');
        this.s.callOffGame(g.id, user, why);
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
        const pids: Record<string, string> = {};
        for (const s of SIDES) g.teams[s].players.forEach((p, i) => { pids[`${s[0]}${i + 1}`] = p.pid; });
        const fromMatch = highlightsFromMatch(m.events, m.names, pids).map(e => ({ ...e, id: -e.id }));
        return { log: [...fromMatch, ...own.map(e => ({ ...e, half: 3, turn: 0 }))], matchOver: m.over };
    }

    private report(g: StoredGame, settings = (l => leagueSettings(l?.settings, l?.ruleset))(this.s.league(g.leagueId))): GameReport {
        return buildReport(this.log(g).log, settings, { home: g.teams.home.fans, away: g.teams.away.fans });
    }

    game(user: string, gameId: string): GameView {
        const g = this.needGame(gameId);
        const l = this.need(g.leagueId);
        const settings = leagueSettings(l.settings, l.ruleset);
        const { log, matchOver } = this.log(g);
        const st = g.mode === 'table' ? tableState(log, l.ruleset, g.teams) : null;
        return {
            id: g.id, leagueId: l.id, leagueName: l.name, ruleset: l.ruleset, mode: g.mode, status: g.status, matchId: g.matchId, matchOver, advancement: settings.advancement, strict: settings.strict,
            teams: g.teams, coaches: { home: g.teams.home.owner, away: g.teams.away.owner },
            // the whole log (struck entries and corrections too, so they can be undone), stamped where it stands
            log: st ? (stamps => log.map(e => stamps.get(e.id) ?? e))(new Map(st.stamped.map(e => [e.id, e]))) : log,
            state: st ? (({ stamped: _, ...rest }) => rest)(st) : null,
            report: buildReport(log, settings, { home: g.teams.home.fans, away: g.teams.away.fans }),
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
        const l = this.need(g.leagueId);
        const side = this.sideOf(g, user);
        const referee = !side && this.isCommissioner(l.id, user);
        if (!side && !referee) throw new HttpError(403, 'Only the two coaches can write this game’s log.');
        if (g.status !== 'live' && g.status !== 'disputed') throw new HttpError(409, g.status === 'confirmed' ? 'The result is confirmed: a commissioner can reopen it.' : 'The result is waiting for confirmation.');
        if (!raw || typeof raw !== 'object') throw new HttpError(400, 'No event.');
        const { roll, ...rest } = raw as Record<string, unknown>;
        const sevens = leagueSettings(l.settings, l.ruleset).advancement === 'sevens';
        const { log, matchOver } = this.log(g);
        const own = this.s.gameEvents(g.id);
        const st = g.mode === 'table' ? tableState(log, l.ruleset, g.teams) : null;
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
        const err = validTableEvent(b);
        if (err) throw new HttpError(400, err);
        if (b.k === 'void') {
            // any entry not already struck, a strike included (striking a strike restores what it struck)
            const target = own.find(e => e.id === b.ref);
            if (!target || struckBy(own).has(target.id)) throw new HttpError(400, 'No such entry to strike.');
            // a roll the app made can't be taken back by the coach it was rolled for (no re-rolling by striking)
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
        const n = this.s.addGameEvent(g.id, user, clean);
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
        const hurt = new Set(live.flatMap(x => (x.body.k === 'cas' && x.body.side !== sd && x.body.victim ? [x.body.victim] : [])));
        const app = roll ? { app: true as const } : {};
        switch (k) {
            case 'fans': return { ...e, ...(roll ? { d3: die(3) } : {}), dedicated: team?.fans ?? 1, ...app } as TableEvent;
            case 'weather': case 'kickoff': return { ...e, ...(roll ? { dice: [die(6), die(6)] } : {}), ...app } as TableEvent;
            case 'postFans': return { ...e, ...(roll ? { die: die(6) } : {}), ...app } as TableEvent;
            case 'drafted': {
                const p = team?.players.find(x => x.pid === e.player);
                if (!p) throw new HttpError(400, 'Which player?');
                const skills = p.extra.length + live.filter(x => x.body.k === 'advance' && x.body.side === sd && x.body.player === p.pid).length;
                if (!skills) throw new HttpError(400, `${p.name} has no new skill: no offer for him.`);
                const v = roll ? die(6) : Number(e.die);
                return { k: 'drafted', side: sd, player: p.pid, name: p.name, die: v, skills, ...(v > skills ? { kept: true } : {}), ...app } as TableEvent;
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
            case 'advance': {
                if (!team) throw new HttpError(400, 'Which team?');
                const p = team.players.find(x => x.pid === e.player);
                if (!p) throw new HttpError(400, 'Pick a player of the team.');
                if (hurt.has(p.pid)) throw new HttpError(400, 'A player hurt this game can’t gain a skill.');
                let skill = String(e.skill ?? '').trim();
                let extra: Record<string, unknown> = {};
                if (e.cat === 'primary') {
                    const options = Array.isArray(e.options) ? (e.options as unknown[]).map(o => String(o).trim()) : [];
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
        const l = this.need(g.leagueId);
        // a commissioner who plays in the game is just a coach for it
        const side = this.sideOf(g, user), comm = !side && this.isCommissioner(l.id, user);
        const submitterSide = g.submittedBy ? this.sideOf(g, g.submittedBy) : null;
        const otherCoach = !!side && side !== submitterSide;
        switch (action) {
            case 'submit': {
                if (!side && !comm) throw new HttpError(403, 'Only the coaches submit a result.');
                if (g.status !== 'live' && g.status !== 'disputed') throw new HttpError(409, 'Already submitted.');
                const { log, matchOver } = this.log(g);
                if (g.mode === 'app' && !matchOver) throw new HttpError(409, 'The match isn’t over yet.');
                if (g.mode === 'table') {
                    const st = tableState(log, l.ruleset, g.teams);
                    if (st.step !== 'postgame' && st.step !== 'done') throw new HttpError(409, 'Finish the game first (or record a concession).');
                }
                if (buildReport(log, leagueSettings(l.settings, l.ruleset)).drafted.some(o => o.pending)) throw new HttpError(409, 'An offer from a professional team waits for an answer.');
                if (!leagueSettings(l.settings, l.ruleset).strict) {
                    // among friends "we agree" settles it at once; the other coach may still dispute it afterwards
                    this.s.transaction(() => {
                        this.s.updateGame(g.id, { status: 'confirmed', submittedBy: user, confirmedBy: user, dispute: null });
                        this.apply(g, user, this.report(g, leagueSettings(l.settings, l.ruleset)));
                    });
                    break;
                }
                this.s.updateGame(g.id, { status: 'submitted', submittedBy: user, dispute: null });
                break;
            }
            case 'confirm':
                if (!(g.status === 'submitted' && otherCoach) && !(comm && (g.status === 'submitted' || g.status === 'disputed')))
                    throw new HttpError(403, g.status === 'submitted' ? 'The other coach confirms (or a commissioner).' : 'Nothing to confirm.');
                this.s.transaction(() => {
                    this.s.updateGame(g.id, { status: 'confirmed', confirmedBy: user });
                    this.apply(g, user, this.report(g, leagueSettings(l.settings, l.ruleset)));
                });
                break;
            case 'dispute': {
                const friendly = !leagueSettings(l.settings, l.ruleset).strict;
                if (friendly ? !(g.status === 'confirmed' || g.status === 'submitted') || !(side || comm) : g.status !== 'submitted' || !(otherCoach || comm))
                    throw new HttpError(403, friendly ? 'Only the coaches can dispute a result.' : 'Only the other coach can dispute a submitted result.');
                const why = str(reason, 300);
                if (!why) throw new HttpError(400, 'Say what is wrong.');
                this.s.updateGame(g.id, { status: 'disputed', dispute: `${user}: ${why}` });
                break;
            }
            case 'reopen':
                // among friends either coach may reopen his game to fix it; confirming again writes only the difference
                if (!comm && !(side && !leagueSettings(l.settings, l.ruleset).strict)) throw new HttpError(403, 'Only a commissioner can reopen a game.');
                if (g.status === 'live') throw new HttpError(409, 'The game is open.');
                this.s.updateGame(g.id, { status: 'live', submittedBy: null, confirmedBy: null });
                break;
            default: throw new HttpError(400, 'Submit, confirm, dispute or reopen?');
        }
        this.d.changed?.();
    }

    /**
     * Write the result into both ledgers: winnings to the treasury, the dedicated fans' change, and each player's SPP.
     * A game confirmed again (after a reopen) writes only what changed since.
     */
    private apply(g: StoredGame, author: string, r: GameReport) {
        const before: Applied = g.applied ?? { treasury: {}, fans: {}, spp: {} };
        const now: Applied = { treasury: {}, fans: {}, spp: {}, skills: { ...before.skills }, offers: { ...before.offers } };
        const source = `league:${g.leagueId}:${g.id}`;
        for (const s of SIDES) {
            const teamId = g[s], t = this.d.team(teamId);
            now.treasury[s] = r.winnings?.[s] ?? 0;
            now.fans[s] = r.dedicatedFans[s] ?? 0;
            now.spp[s] = Object.fromEntries(Object.entries(r.spp[s]).filter(([k]) => !k.startsWith('?')).map(([k, v]) => [k, v.spp]));
            if (!t) continue;
            const write = (body: EntryBody, reason: string) => this.s.appendEntry(teamId, body, author, source, reason);
            const dt = now.treasury[s]! - (before.treasury[s] ?? 0);
            if (dt) write({ kind: 'treasury', delta: dt }, 'Winnings');
            const df = now.fans[s]! - (before.fans[s] ?? 0);
            if (df) write({ kind: 'staff', fans: Math.max(1, t.fans + df) }, 'Dedicated fans after the game');
            for (const pid of new Set([...Object.keys(now.spp[s]!), ...Object.keys(before.spp[s] ?? {})])) {
                const d = (now.spp[s]![pid] ?? 0) - (before.spp[s]?.[pid] ?? 0);
                if (d && t.players.some(p => p.pid === pid)) write({ kind: 'spp', pid, delta: d }, 'Star Player Points');
            }
            // Sevens: each skill gained goes on the player with its value (+10k/+20k Primary, +20k/+30k Secondary, more after the first)
            const gained = new Set<string>();
            for (const a of r.advances.filter(x => x.side === s && x.player)) {
                const key = `${s}:${a.player}:${a.skill}`;
                gained.add(key);
                if (now.skills![key] !== undefined) continue;
                const p = this.d.team(teamId)?.players.find(x => x.pid === a.player);
                if (!p) continue;
                const earlier = this.s.entries(teamId).filter(e => e.source.startsWith('league:') && e.body.kind === 'skill' && e.body.add && e.body.pid === a.player).length;
                const v = sevensAdvanceValue(a.cat, earlier, a.skill);
                if (!p.skills.includes(a.skill)) write({ kind: 'skill', pid: p.pid, skill: a.skill, add: true }, `${a.cat === 'primary' ? 'Primary' : 'Secondary'} skill after the game`);
                write({ kind: 'value', pid: p.pid, delta: v }, 'New skill');
                now.skills![key] = v;
            }
            for (const [key, v] of Object.entries(now.skills!)) {       // struck out after an earlier confirmation: take it back
                if (!key.startsWith(`${s}:`) || gained.has(key)) continue;
                const [, pid, skill] = key.split(':') as [string, string, string];
                if (this.d.team(teamId)?.players.some(p => p.pid === pid)) {
                    write({ kind: 'skill', pid, skill, add: false }, 'Skill struck from the game report');
                    write({ kind: 'value', pid, delta: -v }, 'Skill struck from the game report');
                }
                delete now.skills![key];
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
        }
        this.s.updateGame(g.id, { applied: now });
    }
}

