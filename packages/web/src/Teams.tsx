// Teams: the list, raising a new one, and the builder. Every change is one
// entry in the team's ledger (with its author); the builder shows the Sevens
// limits and the budget as warnings and never stops a coach.

import {
    better, BUDGET, CATEGORY_NAME, changes, revokedBy, skillAccess, skillCategory, COLOURS, describeEntry, FAVOUR_RULE, FAVOURS, findRule, fitTeam, foldTeam, gp, LEAGUES, newPlayerName, PLAYER_NAMES, position, RACE_KEYS, RACES, raceGuide, raceLeague, raceName, sameColour, DRAFT, laterPrice, prices, TEAM_KIND, teamRecord, teamValue, teamWarnings, type TeamRecord,
    showStat, SKILLS, SKILLS_IN_PLAY, SPECIAL_RULES, SPECIAL_RULES_IN_PLAY, SPECIAL_RULES_OFF_PITCH, STAFF_LIMITS, STAT_KEYS, STAT_LABEL, teamRoster,
    type Changes, type EntryBody, type TeamGame, type TeamPlay, type FormatId, type FormationRole, type Me, type Spot, type RGB, type StatKey, type Team, type TeamEntry, type PlayerPage as Career,
} from '@bb/shared';
import { Book, deeds, useSpread } from './Book';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { api, ApiError } from './api';
import { go, link } from './nav';
import { ago, CoachLink, Logo, Page, Sprite } from './Shell';
import { css, light } from './kits';
import { Formations, sameSpots } from './Formations';
import { Redraft, SeasonOver } from './Redraft';
import { RuleChip } from './Rules';
import { ChallengeTeam } from './Challenge';

export interface TeamView { team: Team; cost: number; tv: number; record: TeamRecord; warnings: string[]; history?: TeamEntry[] }

// ── the list ────────────────────────────────────────────────────────────

export function TeamsList() {
    const [teams, setTeams] = useState<TeamView[] | null>(null);
    const [showRetired, setShowRetired] = useState(false);
    useEffect(() => { api<{ teams: TeamView[] }>('GET', '/api/teams').then(r => setTeams(r.teams), () => setTeams([])); }, []);
    if (!teams) return <Page><div className="empty">Fetching thy rosters…</div></Page>;
    const active = teams.filter(t => !t.team.retired), retired = teams.filter(t => t.team.retired);
    return (
        <Page>
            <h1 className="page-h">Thy teams</h1>
            <div className="team-grid">
                {active.map(t => <TeamCard key={t.team.id} t={t} />)}
                <a className="team-card new card parchment" {...link('/teams/new')}>
                    <span className="plus">+</span>
                    <span className="tc-name">Raise a new team</span>
                    <span className="sub">{gp(BUDGET)} to spend on brutes</span>
                </a>
            </div>
            {retired.length > 0 && (
                <>
                    <button className="link retired-toggle" onClick={() => setShowRetired(!showRetired)}>{showRetired ? 'Hide' : 'Show'} {retired.length} retired team{retired.length === 1 ? '' : 's'}</button>
                    {showRetired && <div className="team-grid">{retired.map(t => <TeamCard key={t.team.id} t={t} />)}</div>}
                </>
            )}
        </Page>
    );
}

function TeamCard({ t }: { t: TeamView }) {
    return (
        <a className={`team-card card parchment ${t.team.retired ? 'retired' : ''}`} {...link(`/teams/${t.team.id}`)}>
            <span className={`tc-banner ${light(t.team.colour) ? 'light' : ''}`} style={{ background: css(t.team.colour) }}><Logo race={t.team.race} size={34} /></span>
            <span className="tc-name">{t.team.name}</span>
            <span className="sub">{raceName(t.team.race)} · {t.team.players.length} player{t.team.players.length === 1 ? '' : 's'} · TV {gp(t.tv)}</span>
            {t.record.kind === 'open' && <span className="tc-warn">{TEAM_KIND.open.name}</span>}
            {t.warnings.length > 0 && <span className="tc-warn">{t.warnings.length} note{t.warnings.length === 1 ? '' : 's'} from the rulebook</span>}
        </a>
    );
}

// ── raising a team ──────────────────────────────────────────────────────

export function NewTeam() {
    const [race, setRace] = useState('humans');
    const [name, setName] = useState('');
    const [colour, setColour] = useState<RGB>(RACES.humans!.colour);
    const [awayColour, setAway] = useState<RGB>([230, 230, 230]);
    const [err, setErr] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    // a race brings its own kit colour, until the coach picks one himself
    const [ownKit, setOwnKit] = useState(false);
    const pickRace = (r: string) => { setRace(r); if (!ownKit) setColour(RACES[r]!.colour); };
    const create = async () => {
        setBusy(true); setErr(null);
        try {
            const v = await api<TeamView>('POST', '/api/teams', { race, name: name.trim(), colour, awayColour });
            go(`/teams/${v.team.id}`);
        } catch (x) { setErr(x instanceof ApiError ? x.message : 'Something went wrong.'); setBusy(false); }
    };
    return (
        <Page>
            <h1 className="page-h">Raise a new team</h1>
            <section className="section card parchment form-card new-team-form">
                <label className="field">
                    <span>Name of the team</span>
                    <input value={name} onChange={e => setName(e.target.value)} maxLength={40} placeholder={race === 'orcs' ? 'Da Krumpaz' : race === 'dwarfs' ? 'Karak Grudgebearers' : 'The Altdorf Reavers'} />
                </label>
                <div className="kit-pair">
                    <ColourPick label="Home kit" value={colour} onChange={c => { setColour(c); setOwnKit(true); }} />
                    <ColourPick label="Away kit (worn on a clash)" value={awayColour} onChange={setAway} />
                </div>
                {sameColour(colour, awayColour) && <div className="warn">The home and away kits must be different colours.</div>}
                {err && <div className="warn">{err}</div>}
                <button className="btn pri wide" disabled={busy || !name.trim() || sameColour(colour, awayColour)} onClick={create}>Found the team · {raceName(race)}</button>
            </section>
            <section className="section">
                <h2 className="section-h">Choose thy race</h2>
                <RaceBrowser value={race} onPick={pickRace} colour={colour} />
            </section>
        </Page>
    );
}

// ── the race browser: search, a league filter, a compact list, and the chosen race's full roster beside it ──

function raceText(r: string) {
    const d = RACES[r]!;
    const g = raceGuide(r);
    return [raceName(r), raceLeague(r) ?? '', ...d.specialRules, ...d.positions.flatMap(p => [p.pos, ...p.skills]), ...(g ? [g.style, g.note ?? '', g.difficulty, ...g.notable] : [])].join(' ').toLowerCase();
}

function RaceBrowser({ value, onPick, colour }: { value: string; onPick: (r: string) => void; colour: RGB }) {
    const [q, setQ] = useState('');
    const [league, setLeague] = useState<string | null>(null);
    const leagues = useMemo(() => [...LEAGUES.filter(l => RACE_KEYS.some(r => raceLeague(r) === l)), ...(RACE_KEYS.some(r => !raceLeague(r)) ? ['Other'] : [])], []);
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const shown = RACE_KEYS
        .filter(r => !league || (raceLeague(r) ?? 'Other') === league)
        .filter(r => { const t = raceText(r); return words.every(w => t.includes(w)); })
        .sort((a, b) => raceName(a).localeCompare(raceName(b)));
    // grouped by league when browsing everything; one flat list when filtered or searching
    const sections = !league && !words.length
        ? leagues.map(l => ({ h: l, rs: shown.filter(r => (raceLeague(r) ?? 'Other') === l) })).filter(x => x.rs.length)
        : [{ h: null as string | null, rs: shown }];
    return (
        <div className="race-browser">
            <div className="rb-bar">
                <input type="search" className="rb-search" value={q} onChange={e => setQ(e.target.value)}
                       placeholder="Search races, positions, skills…" aria-label="Search races" />
                <span className="rb-count">{shown.length === RACE_KEYS.length ? `${RACE_KEYS.length} races` : `${shown.length} of ${RACE_KEYS.length}`}</span>
            </div>
            <div className="rb-chips" role="group" aria-label="League">
                <button type="button" className={!league ? 'on' : ''} onClick={() => setLeague(null)}>All leagues</button>
                {leagues.map(l => <button type="button" key={l} className={league === l ? 'on' : ''} onClick={() => setLeague(league === l ? null : l)}>{l}</button>)}
            </div>
            <div className="rb-body">
                <div className="rb-list">
                    {shown.length === 0 && <div className="empty">No race answers to that. <button className="link" onClick={() => { setQ(''); setLeague(null); }}>Show all</button></div>}
                    {sections.map(sec => (
                        <div key={sec.h ?? 'all'} className="rb-group">
                            {sec.h && <div className="rb-group-h">{sec.h}</div>}
                            {sec.rs.map(r => {
                                const g = raceGuide(r);
                                const rules = [...RACES[r]!.specialRules.filter(x => x !== raceLeague(r)), ...(RACES[r]!.noApothecary ? ['No Apothecary'] : [])];
                                return (
                                    <Fragment key={r}>
                                    <button type="button" className={`rb-tile ${value === r ? 'on' : ''}`} aria-pressed={value === r} onClick={() => onPick(r)}>
                                        <Logo race={r} size={36} />
                                        <span className="grow">
                                            <span className="rb-name">{raceName(r)}</span>
                                            <span className="rb-glance">
                                                {g && <span className="rb-style" title={g.note ? `${g.style}: ${g.note}` : g.style}>{g.style}</span>}
                                                {g && <span className={`rb-diff ${g.difficulty.toLowerCase()}`} title="How hard the team is to coach">{g.difficulty}</span>}
                                                {rules.length > 0 && <span className="rb-rules" title={rules.join(', ')}>{rules.join(', ')}</span>}
                                            </span>
                                        </span>
                                    </button>
                                    {value === r && <RaceDetail race={r} colour={colour} inline />}
                                    </Fragment>
                                );
                            })}
                        </div>
                    ))}
                </div>
                <RaceDetail race={value} colour={colour} />
            </div>
        </div>
    );
}

/** A team's games of every kind, newest first: whom, where, the score (ours first) and how it stands. */
const FEW = 12;      // lines shown before "Show all"
function TeamGames({ play }: { play: TeamPlay | null }) {
    const [all, setAll] = useState(false);
    if (!play || play.games.length === 0) return <section><h2 className="card-h">Games</h2><div className="sub">{play ? 'No game played yet.' : 'Fetching the fixtures…'}</div></section>;
    const state = (g: TeamGame) => g.status === 'live' ? (g.mode === 'table' ? 'On the table' : 'In play') : g.status === 'submitted' ? 'Result sent' : g.status === 'disputed' ? 'Disputed' : 'Played';
    const mark = (g: TeamGame) => g.status === 'live' ? '' : g.score[0] > g.score[1] ? 'won' : g.score[0] < g.score[1] ? 'lost' : 'drawn';
    return (
        <section>
            <h2 className="card-h">Games <small className="count">{play.games.length}</small></h2>
            {(all ? play.games : play.games.slice(0, FEW)).map(g => (
                <a key={g.href} className="rec-row" {...link(g.href)}>
                    <Logo race={g.opponent.race} size={28} />
                    <span className="grow"><b>v {g.opponent.name}</b><span className="sub">{g.opponent.coach} · {g.where} · {state(g)} · {ago(g.updated)}</span></span>
                    <span className={`tg-score ${mark(g)}`}>{g.score[0]} – {g.score[1]}</span>
                </a>
            ))}
            {!all && play.games.length > FEW && <button className="link book-more" onClick={() => setAll(true)}>Show all {play.games.length} games</button>}
        </section>
    );
}

/**
 * Every way to play with a team, in one place: post a challenge for anyone on the board (a friendly, in the app or on the
 * table), challenge a team of one of its leagues (the game counts there), or a friendly on the table against another of
 * thy own teams. A friendly against a team of another league or coach goes through the board: he takes it up.
 */
function PlayWith({ team, play, onClose }: { team: Team; play: TeamPlay; onClose: () => void }) {
    type Who = 'board' | 'own' | `league:${string}`;
    const leagues = play.leagues.filter(l => l.opponents.length > 0);
    const [who, setWho] = useState<Who>(leagues[0] ? `league:${leagues[0].id}` : 'board');
    const [mode, setMode] = useState<'app' | 'table'>('table');
    const [ruleset, setRuleset] = useState<'bb7' | 'bb11'>('bb7');
    const [opp, setOpp] = useState('');
    const [note, setNote] = useState('');
    const [own, setOwn] = useState<TeamView[] | null>(null);
    const [err, setErr] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    useEffect(() => { api<{ teams: TeamView[] }>('GET', '/api/teams').then(r => setOwn(r.teams.filter(x => !x.team.retired && x.team.id !== team.id && x.team.players.length > 0)), () => setOwn([])); }, [team.id]);
    const league = who.startsWith('league:') ? leagues.find(l => `league:${l.id}` === who) : undefined;
    const choices = league ? league.opponents.map(o => ({ id: o.teamId, label: `${o.name} (${o.coach}${o.bot ? ', computer' : ''})` })) : who === 'own' ? (own ?? []).map(o => ({ id: o.team.id, label: `${o.team.name} (${raceName(o.team.race)})` })) : [];
    const pick = choices.some(c => c.id === opp) ? opp : choices[0]?.id ?? '';
    const computer = !!league?.opponents.find(o => o.teamId === pick)?.bot;
    const send = async () => {
        setBusy(true); setErr(null);
        try {
            if (league) { const r = await api<{ gameId?: string }>('POST', `/api/leagues/${league.id}/challenges`, { from: team.id, to: pick, mode: computer ? 'app' : mode, note: note.trim() }); go(r.gameId ? `/games/${r.gameId}` : `/leagues/${league.id}?tab=games`); }
            else if (who === 'own') { const r = await api<{ gameId: string }>('POST', '/api/friendlies', { home: team.id, away: pick, ruleset }); go(`/games/${r.gameId}`); }
            else { await api('POST', '/api/challenges', { teamId: team.id, ruleset, mode }); go('/'); }
        } catch (x) { setErr(x instanceof ApiError ? x.message : 'Something went wrong.'); setBusy(false); }
    };
    const opt = (k: Who, title: string, sub: string) => (
        <label key={k} className={`pw-opt ${who === k ? 'on' : ''}`}>
            <input type="radio" name="pw-who" checked={who === k} onChange={() => setWho(k)} />
            <span><b>{title}</b><span className="sub">{sub}</span></span>
        </label>
    );
    return (
        <section className="play-with card parchment">
            <div className="card-h">Play with {team.name}</div>
            <div className="pw-opts">
                {leagues.map(l => opt(`league:${l.id}`, `A team of ${l.name}`, 'A challenge they answer. The game counts for the league.'))}
                {opt('board', 'Anyone', 'A challenge on the board at home, for any coach to take up. A friendly: nothing carries over.')}
                {(own ?? []).length > 0 && opt('own', 'Another of thy teams', 'A friendly on the table, starting now: one coach, or a friend at thy table.')}
            </div>
            <div className="pw-fields">
                {choices.length > 0 && <select className="select" value={pick} onChange={e => setOpp(e.target.value)} aria-label="Opponent">{choices.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</select>}
                {who !== 'own' && !computer && <select className="select format" value={mode} onChange={e => setMode(e.target.value as 'app' | 'table')} aria-label="Where"><option value="table">On the table</option><option value="app">In the app</option></select>}
                {!league && <select className="select format" value={ruleset} onChange={e => setRuleset(e.target.value as 'bb7' | 'bb11')} aria-label="Format"><option value="bb7">Sevens</option><option value="bb11">Classic (11)</option></select>}
                {league && !computer && <input className="pw-note" value={note} onChange={e => setNote(e.target.value)} maxLength={200} placeholder="A word with it (optional)" />}
            </div>
            {err && <div className="warn">{err}</div>}
            <div className="pw-go">
                <button className="btn pri" disabled={busy || (!!league || who === 'own') && !pick} onClick={send}>{computer ? 'Play' : league ? 'Throw down the gauntlet' : who === 'own' ? 'To the table!' : 'Post it on the board'}</button>
                <button className="link" onClick={onClose}>Cancel</button>
            </div>
        </section>
    );
}

/**
 * Make a copy of the team, as a new team with its own ledger: exact (everything, its history replayed) or a fresh draft
 * (race, colours and the line-up of players, nothing earned: no skills, SPP, value, injuries, staff or treasury).
 */
function Duplicate({ team, busy, onError }: { team: Team; busy: boolean; onError: (m: string) => void }) {
    const [open, setOpen] = useState(false);
    const make = async (fresh: boolean) => {
        try { const v = await api<TeamView>('POST', `/api/teams/${team.id}/duplicate`, { fresh }); go(`/teams/${v.team.id}`); }
        catch (x) { onError(x instanceof ApiError ? x.message : 'Something went wrong.'); }
    };
    if (!open) return <button className="link" disabled={busy} onClick={() => setOpen(true)}>Duplicate…</button>;
    return (
        <span className="duplicate">
            <button className="btn sec small" onClick={() => make(false)} title="Everything as it stands: players, skills, SPP, staff, treasury">An exact copy</button>
            <button className="btn sec small" onClick={() => make(true)} title="Same race, colours and players, as hired: nothing earned">A fresh draft</button>
            <button className="link" onClick={() => setOpen(false)}>Cancel</button>
        </span>
    );
}

function RaceDetail({ race, colour, inline }: { race: string; colour: RGB; inline?: boolean }) {
    const d = RACES[race]!;
    return (
        <aside className={`rb-detail card parchment ${inline ? 'inline' : 'side'}`} aria-live={inline ? undefined : 'polite'}>
            <div className="rb-detail-h">
                <span className={`tc-banner big ${light(colour) ? 'light' : ''}`} style={{ background: css(colour) }}><Logo race={race} size={44} /></span>
                <div className="grow">
                    <div className="tc-name">{raceName(race)}</div>
                    {raceLeague(race) && <div className="sub">{raceLeague(race)}</div>}
                    {raceGuide(race) && (g => <div className="rb-guide"><b>{g.style}</b>{g.note ? ` (${g.note})` : ''} · <span className={`rb-diff ${g.difficulty.toLowerCase()}`}>{g.difficulty}</span> · Notable players: {g.notable.join(', ')}</div>)(raceGuide(race)!)}
                    {d.specialRules.filter(r => r !== raceLeague(race)).length > 0 && (
                        <div className="race-rules">{d.specialRules.filter(r => r !== raceLeague(race)).map(r => <RuleChip key={r} name={r} />)}</div>
                    )}
                </div>
            </div>
            <div className="rb-positions">
                {d.positions.map(p => (
                    <div key={p.pos} className="rb-pos">
                        <Sprite sprite={p.sprites[0]!} colour={colour} height={32} />
                        <div className="grow">
                            <div className="rb-pos-top"><b>{p.pos}</b> <span className="count">0–{p.limit}</span> <span className="rb-cost">{gp(p.cost)}</span></div>
                            <Stats p={p} />
                            <Access race={race} pos={p.pos} />
                            {p.skills.length > 0 && <div className="skills">{p.skills.map(s => <RuleChip key={s} name={s} className={`skill ${SKILLS_IN_PLAY.has(s) ? '' : 'idle'}`} />)}</div>}
                        </div>
                    </div>
                ))}
            </div>
            {d.noApothecary && <div className="note left">May not hire an Apothecary.</div>}
        </aside>
    );
}

// White is offered for both kits: on a light kit the emblem is drawn in dark ink (see light() in kits.ts).
const KIT_COLOURS = [{ name: 'White', rgb: [230, 230, 230] as RGB }, ...COLOURS];
function ColourPick({ label, value, onChange }: { label: string; value: RGB; onChange: (c: RGB) => void }) {
    const list = KIT_COLOURS;
    const same = (a: RGB, b: RGB) => a.every((v, i) => v === b[i]);
    return (
        <div className="field">
            <span>{label}</span>
            <div className="swatches">
                {list.map(c => (
                    <button key={c.name} type="button" title={c.name} className={`swatch ${same(c.rgb, value) ? 'on' : ''}`} style={{ background: css(c.rgb) }} onClick={() => onChange(c.rgb)} />
                ))}
            </div>
        </div>
    );
}

// ── the builder ─────────────────────────────────────────────────────────

type Tab = 'roster' | 'games' | 'formations' | 'staff';

export function TeamPage({ id, me }: { id: string; me: Me }) {
    const [v, setV] = useState<TeamView | null>(null);
    const [missing, setMissing] = useState(false);
    const [tab, setTab] = useState<Tab>('roster');
    const [err, setErr] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [pending, setPending] = useState<{ body: EntryBody; reason?: string }[]>([]);
    const [play, setPlay] = useState<TeamPlay | null>(null);
    const [playing, setPlaying] = useState(false);
    const [picked, setPicked] = useState<string | null>(null);      // the player whose sheet is open
    const spread = useSpread();
    useEffect(() => { api<TeamView>('GET', `/api/teams/${id}`).then(setV, () => setMissing(true)); }, [id]);
    useEffect(() => { api<TeamPlay>('GET', `/api/teams/${id}/play`).then(setPlay, () => {}); }, [id]);

    if (missing) return <Page><div className="empty">No such team. Perhaps it was eaten.</div></Page>;
    if (!v) return <Page><div className="empty">Unrolling the roster…</div></Page>;
    const mine = v.team.owner.toLowerCase() === me.username.toLowerCase();

    /** Changes are drafted here and go into the ledger together when saved; the page shows the team as it would stand. */
    const history = v.history ?? [];
    const hired = history.filter(e => e.body.kind === 'hire').length;
    const entries = [...history, ...pending.map(({ body }, i) => ({ id: 0, teamId: id, body, author: me.username, source: 'manual', at: i }))];
    const t = pending.length === 0 ? v.team : foldTeam(id, v.team.owner, entries);
    const record = teamRecord(id, v.team.owner, entries), D = DRAFT[record.format], over = record.spent > record.budget;
    const tv = teamValue(t), warnings = [...new Set([...record.faults[record.format].filter(() => record.kind === 'open'), ...teamWarnings(t, record.format)])];

    /** Once the draft is done, hiring is paid from the treasury. */
    const buying = (record.played || record.due) && !t.redraft;
    const add = (body: EntryBody, reason?: string) => {
        if (!mine || busy) return;
        setErr(null);
        if (body.kind === 'colours' && sameColour(body.colour, body.awayColour)) { setErr('The home and away kits must be different colours.'); return; }
        if (body.kind === 'hire') body = { ...body, pid: `p${hired + pending.filter(p => p.body.kind === 'hire').length + 1}` };   // the server numbers them the same way
        // what was bought a moment ago and not saved yet is simply not bought
        if (body.kind === 'fire') {
            const rest = unhire(pending, body.pid);
            if (rest) { setPending(rest); return; }
        }
        if (body.kind === 'staff') {
            const back = unbuy(t, pending, body);
            if (back) { setPending(back); return; }
        }
        if (buying && (body.kind === 'hire' || body.kind === 'staff')) {
            const price = laterPrice(t, body, record.format);
            if (price > t.treasury) {
                if (!confirm(`That costs ${gp(price)}, and the treasury holds ${gp(t.treasury)}. Hire without paying? It will be noted on the team.`)) return;
            } else if (price > 0) body = { ...body, paid: price };
        }
        setPending([...pending, { body, ...(reason ? { reason } : {}) }]);
    };
    /** The off-season, the redraft, or taking it back. */
    const season = async (path: string, b: unknown) => {
        setBusy(true); setErr(null);
        try {
            setV(await api<TeamView>('POST', `/api/teams/${id}/${path}`, b));
            setPending([]); setTab('roster');
            setPlay(await api<TeamPlay>('GET', `/api/teams/${id}/play`));
        } catch (x) { setErr(x instanceof ApiError ? x.message : 'Something went wrong.'); }
        finally { setBusy(false); }
    };
    /** A formation being edited is one draft entry (the latest wins); back to what is saved, and there is none. */
    const setFormation = (format: FormatId, role: FormationRole, spots: Spot[]) => {
        if (!mine || busy) return;
        setErr(null);
        const rest = pending.filter(p => !(p.body.kind === 'formation' && p.body.format === format && p.body.role === role));
        const saved = v.team.formations?.[format]?.[role] ?? [];
        setPending(sameSpots(spots, saved) ? rest : [...rest, { body: { kind: 'formation', format, role, spots } }]);
    };
    /** Save the draft (plus `extra`, for retiring or restoring) as one batch: all of it goes in, or none. */
    const save = async (extra: EntryBody[] = []) => {
        const bodies = [...pending, ...extra.map(body => ({ body }))];
        if (!mine || busy || bodies.length === 0) return;
        setBusy(true); setErr(null);
        try { setV(await api<TeamView>('POST', `/api/teams/${id}/entries`, { entries: bodies })); setPending([]); }
        catch (x) { setErr(x instanceof ApiError ? x.message : 'Something went wrong.'); }
        finally { setBusy(false); }
    };
    const destroy = async () => {
        setBusy(true); setErr(null);
        try { await api('DELETE', `/api/teams/${id}`); go('/teams'); }
        catch (x) { setErr(x instanceof ApiError ? x.message : 'Something went wrong.'); setBusy(false); }
    };

    const roster = teamRoster(t);
    const tabs: [Tab, string][] = [['roster', `Squad (${t.players.length})`], ['games', 'Games & history'], ['formations', 'Formations'], ['staff', 'Staff & kit']];
    const pct = Math.min(100, (record.spent / record.budget) * 100);
    const redrafting = mine && !!t.redraft;
    const notes = (warnings.length > 0 || record.byHand.length > 0) && (
        <div className="notes card parchment">
            <div className="notes-h">Notes from the rulebook <small>(advice only: the coaches decide)</small></div>
            <ul>{warnings.map(w => <li key={w}>{w}</li>)}</ul>
            {record.kind === 'open' && <div className="sub">Such a team plays friendlies, and leagues open to any team{record.format === 'bb7' && !record.faults.bb11.length ? '; a Classic league would take it too' : ''}.</div>}
            {record.byHand.length > 0 && <div className="sub">By hand since its first league game: {record.byHand.join(', ')}.</div>}
        </div>
    );
    const head = (
        <div className="team-head" style={{ ['--kit' as string]: css(t.colour) }}>
            <span className={`tc-banner big ${light(t.colour) ? 'light' : ''}`} style={{ background: css(t.colour) }}><Logo race={t.race} size={48} /></span>
            <div className="grow">
                <EditableName value={t.name} editable={mine} onSave={name => add({ kind: 'rename', name })} className="page-h" />
                <div className="sub">{raceName(t.race)} · coached by <CoachLink name={t.owner}>{mine ? 'thee' : t.owner}</CoachLink>{t.retired ? ' · retired' : ''} · <span className={`kind-tag ${record.kind}`} title={TEAM_KIND[record.kind].note}>{TEAM_KIND[record.kind].name}{record.format === 'bb11' ? ' (Classic)' : ''}</span></div>
                {play && play.leagues.length > 0 && (
                    <div className="team-leagues">{play.leagues.map(l => (
                        <a key={l.id} className="chip-link" {...link(`/leagues/${l.id}`)}>{l.name}{l.status === 'pending' ? ' (awaiting approval)' : l.phase === 'playoffs' ? ' · play-offs' : l.phase === 'finished' ? ' · finished' : ''}</a>
                    ))}</div>
                )}
            </div>
            {mine && tab === 'roster' && !t.retired && t.players.length > 0 && !playing && <button className="btn pri small team-play-btn" onClick={() => setPlaying(true)}>Play with this team</button>}
        </div>
    );
    const figures = (
        <div className="budget">
            <div className="budget-row">
                {(!record.played || record.redrafts > 0) && <div><small>{record.redrafts ? 'Redrafted for' : 'Spent'}</small><b className={over ? 'over' : ''}>{gp(record.spent)}</b><small> of {gp(record.budget)}</small></div>}
                <div><small>Team value</small><b>{gp(tv)}</b>{t.players.some(p => p.missNext) && <small> {gp(teamValue(fitTeam(t)))} next game</small>}</div>
                <div><small>Treasury</small><b>{gp(t.treasury)}</b></div>
                <div><small>Players</small><b>{t.players.length}</b><small> of {D.min}–{D.max}</small></div>
            </div>
            {!record.played && <div className="budget-bar"><i style={{ width: `${pct}%` }} className={over ? 'over' : ''} /></div>}
        </div>
    );
    // The squad on the left page; on the right the player picked, or the hires. On a phone he unfolds under his own line.
    const shown = t.players.find(p => p.pid === picked) ?? (spread && !mine ? t.players[0] : undefined);
    const sheet = (p: Team['players'][number]) => (
        <PlayerSheet key={p.pid} teamId={v.team.players.some(x => x.pid === p.pid) ? t.id : undefined} inline={!spread} p={p} race={t.race} sprite={roster.players[t.players.indexOf(p)]!.sprite} colour={t.colour} mine={mine} busy={busy}
                     onRename={name => add({ kind: 'renamePlayer', pid: p.pid, name })}
                     onStat={(stat, delta) => add({ kind: 'stat', pid: p.pid, stat, delta })}
                     onValue={delta => add({ kind: 'value', pid: p.pid, delta })}
                     onVeteran={() => add({ kind: 'veteran', pid: p.pid })}
                     onCaptain={RACES[t.race]?.specialRules.includes('Team Captain') ? () => add({ kind: 'captain', pid: p.pid }) : undefined}
                     onFit={fit => add(fit ? { kind: 'recover', pid: p.pid } : { kind: 'injury', pid: p.pid, result: 'sh' })}
                     onSkill={(skill, on) => add({ kind: 'skill', pid: p.pid, skill, add: on })}
                     onFire={() => { if (confirm(`Let ${p.name} go?`)) { add({ kind: 'fire', pid: p.pid }); setPicked(null); } }} />
    );
    const squad = (
        <section className="sq">
            {t.players.length === 0 ? <div className="empty">Nobody signed yet. {mine && <a href="#hire">Hire some brutes.</a>}</div>
                : <div className="sq-cols" aria-hidden="true"><span>{mine ? 'Thy squad' : 'The squad'}</span>{STAT_KEYS.map(k => <small key={k}>{STAT_LABEL[k]}</small>)}<small className="sq-v">Value</small></div>}
            {t.players.map((p, i) => {
                const on = p === shown;
                return (
                    <Fragment key={p.pid}>
                        <SquadLine p={p} race={t.race} sprite={roster.players[i]!.sprite} colour={t.colour} on={on} spread={spread} onPick={() => setPicked(picked === p.pid ? null : p.pid)} />
                        {on && !spread && sheet(p)}
                    </Fragment>
                );
            })}
        </section>
    );
    const fallen = !!t.fallen?.length && (
        <section>
            <h2 className="card-h">The fallen</h2>
            {t.fallen.map(p => <div key={p.pid} className="rec-row"><span className="grow"><a className="name-link" {...link(`/teams/${t.id}/players/${p.pid}`)}><b>{p.name}</b></a><span className="sub">{p.position}{p.by ? `, killed by ${p.by}` : ''}, {ago(p.at)}{p.extra.length ? ` · ${p.extra.join(', ')}` : ''}</span></span></div>)}
        </section>
    );
    const hires = mine && (
        <section id="hire">
            <h2 className="card-h">Hire{buying && <small className="count">{gp(t.treasury)} in the treasury</small>}</h2>
            {RACES[t.race]!.positions.map(pd => {
                const n = t.players.filter(p => p.position === pd.pos).length;
                return (
                    <div key={pd.pos} className={`hire-row ${n >= pd.limit ? 'full' : ''}`}>
                        <Sprite sprite={pd.sprites[n % pd.sprites.length]!} colour={t.colour} height={40} />
                        <div className="grow">
                            <div className="pr-name">{pd.pos} <span className={`count ${n >= pd.limit ? 'full' : ''}`}>{n} / {pd.limit}</span></div>
                            <Stats p={pd} />
                            <Access race={t.race} pos={pd.pos} />
                            <div className="skills">{pd.skills.map(s => <RuleChip key={s} name={s} className="skill" />)}</div>
                        </div>
                        <div className="hire-buy">
                            <b>{gp(pd.cost)}</b>
                            <button className="btn pri small" disabled={busy} onClick={() => add({ kind: 'hire', pid: '', position: pd.pos, name: randomName(t.race, pd.pos, t), sprite: n })}>Hire</button>
                        </div>
                    </div>
                );
            })}
        </section>
    );
    return (
        <Page wide={!redrafting}>
            {redrafting && head}
            {!mine && play && !t.retired && <ChallengeTeam teamId={t.id} name={t.name} play={play} me={me.username} />}
            {playing && play && <PlayWith team={v.team} play={play} onClose={() => setPlaying(false)} />}

            {mine && play?.redraft && pending.length === 0 && !t.redraft && <SeasonOver offer={play.redraft} busy={busy} onGo={() => { if (confirm('Close the season and roll the off-season’s dice? This can’t be undone.')) season('offseason', {}); }} />}
            {mine && play?.redraftUndo && <div className="sub light">Redrafted, and not yet played since. <button className="link" disabled={busy} onClick={() => { if (confirm('Take the redraft back and do it again? What was bought since goes too.')) season('redraft', { undo: true }); }}>Redo the redraft</button></div>}
            {err && <div className="warn">{err}</div>}
            {redrafting && <h2 className="section-h">Redraft for the new season</h2>}
            {redrafting && <Redraft t={v.team} history={history} busy={busy} newName={(pos, taken) => newPlayerName(t.race, pos, taken, Math.random)} onSign={plan => season('redraft', { plan })} />}

            {!redrafting && <div className="book-tabs many">
                {tabs.map(([k, label]) => <button key={k} className={tab === k ? 'on' : ''} aria-pressed={tab === k} onClick={() => setTab(k)}>{label}</button>)}
            </div>}
            {tab === 'roster' && !redrafting && <Book left={<>{head}{figures}{squad}{fallen}</>} right={<>
                {spread && shown && <div className="sq-open">{sheet(shown)}{mine && <button className="link" onClick={() => setPicked(null)}>Back to hiring</button>}</div>}
                {!(spread && shown) && hires}
                {notes}
            </>} />}
            {tab === 'formations' && !redrafting && <Book sheet={<>{head}<Formations t={t} mine={mine} onChange={setFormation} /></>} />}
            {tab === 'games' && !redrafting && <Book left={<>{head}<TeamGames play={play} /></>} right={
                <History entries={v.history ?? []} mine={mine} busy={busy} onRevoke={async eid => {
                setBusy(true); setErr(null);
                try { setV(await api<TeamView>('POST', `/api/teams/${id}/entries`, { body: { kind: 'revoke', id: eid } })); }
                catch (x) { setErr(x instanceof ApiError ? x.message : 'Something went wrong.'); }
                finally { setBusy(false); }
            }} />
            } />}
            {tab === 'staff' && !redrafting && <Book left={<>{head}<Staff t={t} format={record.format} buying={buying} mine={mine} busy={busy} add={add} /></>} right={<>
                <section className="kit">
                    <h2 className="card-h">Kit</h2>
                    {mine ? (
                        <>
                            <ColourPick label="Home kit" value={t.colour} onChange={c => add({ kind: 'colours', colour: c, awayColour: t.awayColour })} />
                            <ColourPick label="Away kit (worn on a clash)" value={t.awayColour} onChange={c => add({ kind: 'colours', colour: t.colour, awayColour: c })} />
                        </>
                    ) : <div className="sub kit-two">Home <span className="swatch on" style={{ background: css(t.colour) }} /> Away <span className="swatch on" style={{ background: css(t.awayColour) }} /></div>}
                    <div className="kit-preview">
                        {[t.colour, t.awayColour].map((c, k) => <span key={k}>{roster.players.slice(0, 4).map((p, i) => <Sprite key={i} sprite={p.sprite} colour={c} height={44} />)}</span>)}
                    </div>
                </section>
                {RACES[t.race]!.specialRules.length > 0 && (
                    <section>
                        <h2 className="card-h">Special rules</h2>
                        {RACES[t.race]!.specialRules.map(r => <div key={r} className="note left"><b>{r}.</b> {SPECIAL_RULES[r]}{!SPECIAL_RULES_IN_PLAY.has(r) && !SPECIAL_RULES_OFF_PITCH.has(r) && <i> (not in play yet)</i>}</div>)}
                    </section>
                )}
            </>} />}

            {mine && (
                <div className="team-foot">
                    {t.retired
                        ? <>
                            <button className="btn sec small" disabled={busy} onClick={() => save([{ kind: 'restore' }])}>Bring the team back</button>
                            <button className="link fire" disabled={busy} onClick={() => { if (confirm(`Delete ${t.name} for good? Its roster and whole history are erased, and this cannot be undone.`)) destroy(); }}>Delete permanently</button>
                        </>
                        : <button className="link" disabled={busy} onClick={() => { if (confirm(`Retire ${t.name}? You can bring it back later.${pending.length ? ' Unsaved changes will be saved first.' : ''}`)) save([{ kind: 'retire' }]); }}>Retire this team</button>}
                    <Duplicate team={t} busy={busy} onError={m => setErr(m)} />
                </div>
            )}
            {mine && pending.length > 0 && (
                <div className="save-bar card parchment floating">
                    <span className="grow"><b>{pending.length}</b> unsaved change{pending.length === 1 ? '' : 's'}{warnings.length > 0 ? ` · ${warnings.length} note${warnings.length === 1 ? '' : 's'} from the rulebook (advice only)` : ' · all in order'}</span>
                    <button className="btn sec small" disabled={busy} onClick={() => { setPending([]); setErr(null); }}>Discard</button>
                    <button className="btn pri small" disabled={busy} onClick={() => save()}>Save changes</button>
                </div>
            )}
        </Page>
    );
}

type Pending = { body: EntryBody; reason?: string }[];
const pidNo = (pid: string) => Number(pid.slice(1));
/** The draft without a man hired in it (the later ones move up a number, as the server will count them); null if he was hired before. */
function unhire(pending: Pending, pid: string): Pending | null {
    if (!pending.some(p => p.body.kind === 'hire' && p.body.pid === pid)) return null;
    const up = (x: string) => (pidNo(x) > pidNo(pid) ? `p${pidNo(x) - 1}` : x);
    return pending.filter(p => !('pid' in p.body && p.body.pid === pid)).map(p => {
        const b = p.body;
        if (b.kind === 'formation') return { ...p, body: { ...b, spots: b.spots.filter(q => q.pid !== pid).map(q => ({ ...q, pid: up(q.pid) })) } };
        return 'pid' in b ? { ...p, body: { ...b, pid: up(b.pid) } as EntryBody } : p;
    });
}
/** The draft without its last purchase of staff, if that is what this change takes back; else null. */
function unbuy(t: Team, pending: Pending, b: Extract<EntryBody, { kind: 'staff' }>): Pending | null {
    const k = (['rerolls', 'apothecary', 'assistantCoaches', 'cheerleaders'] as const).find(x => b[x] !== undefined);
    if (!k || Number(b[k]) !== Number(t[k]) - 1) return null;
    const i = pending.map(p => p.body.kind === 'staff' && p.body[k] !== undefined).lastIndexOf(true), x = pending[i]?.body;
    return x?.kind === 'staff' && x[k] === t[k] && x.paid ? pending.filter((_, j) => j !== i) : null;
}

/** The five characteristics; with `c`, the ones that differ from the position's profile are marked (▲ better, ▼ worse). */
export function Stats({ p, c }: { p: { ma: number; st: number; ag: number; pa: number | null; av: number }; c?: Changes }) {
    return (
        <span className="stat-row">
            {STAT_KEYS.map(k => {
                const t = c?.trend[k] ?? 0;
                return (
                    <span key={k} className={t > 0 ? 'up' : t < 0 ? 'down' : undefined}
                          title={t && c?.base ? `${t > 0 ? 'Improved' : 'Injured'}: the position has ${showStat(k, c.base[k])}` : undefined}>
                        <small>{STAT_LABEL[k]}</small>{showStat(k, p[k])}{t > 0 ? '▲' : t < 0 ? '▼' : ''}
                    </span>
                );
            })}
        </span>
    );
}

/** One man, one ruled line: tap it to open his sheet. */
function SquadLine({ p, race, sprite, colour, on, spread, onPick }: { p: Team['players'][number]; race: string; sprite: Parameters<typeof Sprite>[0]['sprite']; colour: RGB; on: boolean; spread: boolean; onPick: () => void }) {
    const c = changes(race, p.position, p);
    return (
        <button type="button" className={`sq-line ${on ? 'on' : ''} ${p.missNext ? 'out' : ''}`} {...(spread ? { 'aria-pressed': on } : { 'aria-expanded': on })} onClick={onPick}>
            <Sprite sprite={sprite} colour={colour} height={34} />
            <span className="sq-who">
                <span><b>{p.name}</b> <span className="sq-pos">{p.position}</span></span>
                {(p.captain || p.veteran || p.missNext || !!p.niggling) && <span className="sq-marks">{[p.captain && 'Captain', p.veteran && 'Veteran', p.missNext && 'Misses the next game', p.niggling && 'Niggling injury'].filter(Boolean).join(', ')}</span>}
                {p.skills.length > 0 && <span className="sq-skills">{p.skills.map((s, i) => <Fragment key={s}>{i > 0 && ', '}{p.extra.includes(s) ? <b>{s}</b> : s}</Fragment>)}</span>}
            </span>
            {STAT_KEYS.map(k => <span key={k} className={`sq-n ${c.trend[k] > 0 ? 'up' : c.trend[k] < 0 ? 'down' : ''}`} aria-label={`${STAT_LABEL[k]} ${showStat(k, p[k])}`}>{showStat(k, p[k])}</span>)}
            <span className="sq-n sq-v">{gp(p.cost)}</span>
        </button>
    );
}

/** What he has done so far, and the way to his own page. */
function CareerLine({ teamId, pid }: { teamId: string; pid: string }) {
    const [c, setC] = useState<Career | null>(null);
    useEffect(() => { let gone = false; api<Career>('GET', `/api/teams/${teamId}/players/${pid}`).then(x => { if (!gone) setC(x); }, () => {}); return () => { gone = true; }; }, [teamId, pid]);
    const n = c?.games.length ?? 0;
    return <div className="sq-career"><span className="grow">{!c ? '…' : n === 0 ? 'No league game yet.' : `${n} league game${n === 1 ? '' : 's'}${deeds(c.total) ? `: ${deeds(c.total)}` : ', nothing to boast of yet'}`}</span><a className="name-link" {...link(`/teams/${teamId}/players/${pid}`)}>Career</a></div>;
}

/** A player's sheet: all there is to know about him, and all that can be done. */
function PlayerSheet({ teamId, inline, p, race, sprite, colour, mine, busy, onRename, onSkill, onStat, onValue, onVeteran, onCaptain, onFit, onFire }: {
    p: Team['players'][number]; race: string; sprite: Parameters<typeof Sprite>[0]['sprite']; colour: RGB; mine: boolean; busy: boolean;
    /** None for one just hired and not saved: he has no career page yet. */
    teamId?: string;
    /** Under his line (phone), which already shows his picture and characteristics. */
    inline: boolean;
    onRename: (n: string) => void; onSkill: (s: string, on: boolean) => void;
    onStat: (stat: StatKey, delta: number) => void; onValue: (delta: number) => void; onVeteran: () => void; onFire: () => void;
    /** Only for a team with the Team Captain rule. */
    onCaptain?: () => void;
    /** Hurt (he misses the next league game), or fit again. */
    onFit: (fit: boolean) => void;
}) {
    const lineman = !!position(race, p.position)?.lineman;
    const [picking, setPicking] = useState(false);
    const [adjusting, setAdjusting] = useState(false);
    const [k, setK] = useState('');
    const c = changes(race, p.position, p);
    const baseCost = position(race, p.position)?.cost;
    const valueK = Math.round(Number(k));
    const [q, setQ] = useState('');
    // the position's Primary skills first, then its Secondary ones, then the rest (traits and other categories)
    const access = useMemo(() => skillAccess(race, p.position), [race, p.position]);
    const kind = (k: string) => { const c = skillCategory(k); return access.primary.includes(c as never) ? 0 : access.secondary.includes(c as never) ? 1 : 2; };
    const options = useMemo(() => SKILLS.filter(s => !p.skills.includes(s) && s.toLowerCase().includes(q.toLowerCase())).sort((a, b) => kind(a) - kind(b)), [p.skills, q, access]);
    return (
        <div className={`sq-sheet ${inline ? 'inline' : ''}`}>
            <div className="sq-sheet-h">
                {!inline && <Sprite sprite={sprite} colour={colour} height={72} />}
                <div className="grow">
                    <EditableName value={p.name} editable={mine} onSave={onRename} className="pr-name" />
                    <div className="sub">{p.position} · {gp(p.cost)}{baseCost !== undefined && p.cost !== baseCost ? ` (${gp(baseCost)} ${p.cost > baseCost ? '+' : '−'} ${gp(Math.abs(p.cost - baseCost))})` : ''}</div>
                    {!inline && <Stats p={p} c={c} />}
                    <Access race={race} pos={p.position} />
                </div>
            </div>
            <div className="skills">
                {p.captain && <RuleChip name="Team Captain" className="skill extra">© Captain</RuleChip>}
                {p.veteran && <RuleChip name="Sevens Veteran" className="skill extra">★ Veteran</RuleChip>}
                {p.missNext && <span className="skill hurt">Misses the next game</span>}
                {!!p.niggling && <span className="skill hurt">Niggling injury{p.niggling > 1 ? ` × ${p.niggling}` : ''}</span>}
                {p.skills.map(s => {
                    const extra = p.extra.includes(s);
                    return (
                        <RuleChip key={s} name={s} className={`skill ${extra ? 'extra' : ''} ${SKILLS_IN_PLAY.has(s) ? '' : 'idle'}`}>
                            {s}{extra && mine && <button className="x" aria-label={`Remove ${s}`} disabled={busy} onClick={() => onSkill(s, false)}>×</button>}
                        </RuleChip>
                    );
                })}
            </div>
            {teamId && <CareerLine teamId={teamId} pid={p.pid} />}
            {mine && (
                <div className="sq-do">
                    <button className="btn sec small" aria-expanded={picking} onClick={() => { setPicking(!picking); setAdjusting(false); }}>{picking ? 'Close' : 'Add a skill'}</button>
                    <button className="btn sec small" aria-expanded={adjusting} onClick={() => { setAdjusting(!adjusting); setPicking(false); }}>{adjusting ? 'Done' : 'Stats & value'}</button>
                    {lineman && !p.veteran && <button className="btn sec small" disabled={busy} title="One Lineman per Sevens team: MA −1, a re-roll once a game" onClick={onVeteran}>Make Veteran</button>}
                    {onCaptain && !p.captain && !p.skills.some(k => k.startsWith('Loner')) && <button className="btn sec small" disabled={busy} title="Pro for free" onClick={onCaptain}>Make Captain</button>}
                    <button className="link fire" disabled={busy} onClick={onFire}>Let go</button>
                </div>
            )}
                {adjusting && (
                    <div className="adjust">
                        <div className="sub">An advancement or an injury: each change goes in the team's history.</div>
                        <div className="adjust-stats">
                            {STAT_KEYS.map(s => (
                                <div key={s} className="adjust-stat">
                                    <small>{STAT_LABEL[s]}</small>
                                    <button className="btn sec small step" disabled={busy || (s === 'pa' && p.pa === null)} title={`Worse ${STAT_LABEL[s]} (injury)`}
                                            onClick={() => onStat(s, -better(s))}>▼</button>
                                    <b className={c.trend[s] > 0 ? 'up' : c.trend[s] < 0 ? 'down' : undefined}>{showStat(s, p[s])}</b>
                                    <button className="btn sec small step" disabled={busy || (s === 'pa' && p.pa === null)} title={`Better ${STAT_LABEL[s]}`}
                                            onClick={() => onStat(s, better(s))}>▲</button>
                                </div>
                            ))}
                        </div>
                        <div><button className="btn sec small" disabled={busy} onClick={() => onFit(!!p.missNext)}>{p.missNext ? 'He is fit after all' : 'Hurt: misses the next game'}</button></div>
                        <div className="adjust-value">
                            <span>Value</span>
                            <input inputMode="numeric" placeholder="e.g. 20 or -10" value={k} onChange={e => setK(e.target.value)} aria-label="Change in value, in thousands" />
                            <span>k</span>
                            <button className="btn sec small" disabled={busy || !Number.isFinite(valueK) || valueK === 0}
                                    onClick={() => { onValue(valueK * 1000); setK(''); }}>Apply</button>
                        </div>
                    </div>
                )}
                {picking && (
                    <div className="picker">
                        <input autoFocus placeholder="Find a skill…" value={q} onChange={e => setQ(e.target.value)} />
                        <div className="picker-list">
                            {options.map(s => (
                                <button key={s} disabled={busy} onClick={() => { onSkill(s, true); setPicking(false); setQ(''); }}>
                                    {s}{kind(s) < 2 && <small> · {kind(s) === 0 ? 'Primary' : 'Secondary'}</small>}{!SKILLS_IN_PLAY.has(s) && <small> · no effect yet</small>}{findRule(s) && <small className="pk-sum">{findRule(s)!.summary}</small>}
                                </button>
                            ))}
                        </div>
                    </div>
                )}
        </div>
    );
}

function Staff({ t, format, buying, mine, busy, add }: { t: Team; format: FormatId; buying: boolean; mine: boolean; busy: boolean; add: (b: EntryBody, reason?: string) => void }) {
    const [delta, setDelta] = useState('');
    const [reason, setReason] = useState('');
    const c = prices(t.race, format), D = DRAFT[format];
    const laterCost = buying ? laterPrice(t, { kind: 'staff', rerolls: t.rerolls + 1 }, format) : c.reroll;
    const row = (label: string, cost: string, value: number, max: number, set: (n: number) => EntryBody, min = 0) => (
        <div className="staff-row">
            <div className="grow"><b>{label}</b><div className="sub">{cost} · up to {max}</div></div>
            {mine && <button className="btn sec small step" disabled={busy || value <= min} onClick={() => add(set(value - 1))}>−</button>}
            <b className={`staff-n ${value > max ? 'over' : ''}`}>{value}</b>
            {mine && <button className="btn sec small step" disabled={busy} onClick={() => add(set(value + 1))}>+</button>}
        </div>
    );
    const amount = Math.round(Number(delta) * 1000);
    return (
        <>
        <section className="staff">
            <h2 className="card-h">Staff</h2>
            {RACES[t.race]?.specialRules.includes(FAVOUR_RULE) && (
                <div className="staff-row">
                    <div className="grow"><b>Favoured of…</b><div className="sub">The god thy team follows: which star players and inducements it may take. Nothing changes on the pitch.</div></div>
                    {mine
                        ? <div className="seg">{FAVOURS.map(g => <button key={g} className={t.favour === g ? 'on' : ''} disabled={busy} onClick={() => t.favour !== g && add({ kind: 'favour', god: g })}>{g}</button>)}</div>
                        : <b>{t.favour ?? '—'}</b>}
                </div>
            )}
            {row('Team re-rolls', `${gp(laterCost)} each`, t.rerolls, D.rerolls, n => ({ kind: 'staff', rerolls: n }))}
            <div className="staff-row">
                <div className="grow"><b>Apothecary</b><div className="sub">{gp(c.apothecary)} · patches up one player a match</div></div>
                {RACES[t.race]?.noApothecary && !t.apothecary ? <span className="sub">Not for {raceName(t.race)}</span>
                    : mine ? <button className={`btn ${t.apothecary ? 'pri' : 'sec'} small`} disabled={busy} onClick={() => add({ kind: 'staff', apothecary: !t.apothecary })}>{t.apothecary ? 'Hired' : 'Hire'}</button> : <b>{t.apothecary ? 'Yes' : 'No'}</b>}
            </div>
            {row('Assistant coaches', `${gp(c.assistantCoach)} each`, t.assistantCoaches, D.assistantCoaches, n => ({ kind: 'staff', assistantCoaches: n }))}
            {row('Cheerleaders', `${gp(c.cheerleader)} each`, t.cheerleaders, D.cheerleaders, n => ({ kind: 'staff', cheerleaders: n }))}
            {row('Dedicated fans', buying ? 'won and lost in games, not for sale' : `first free, then ${gp(c.dedicatedFan)} each`, t.fans, D.fansLater, n => ({ kind: 'staff', fans: n }), STAFF_LIMITS.fanFactorMin)}
            <div className="note left">Cheerleaders, assistant coaches and fans add to the kick-off rolls (Cheering Fans, Brilliant Coaching, Pitch Invasion).</div>
        </section>
        <section className="staff">
            <h2 className="card-h">Treasury</h2>
            <div className="treasury">
                <div className="grow"><div className="sub">{buying ? 'League games fill it, and hires are paid from it. Anything else thou canst note by hand.' : 'What is left of the draft, and what league games bring. Every change is noted in the history.'}</div></div>
                <b className="staff-n">{gp(t.treasury)}</b>
            </div>
            {mine && (
                <form className="treasury-form" onSubmit={e => { e.preventDefault(); if (amount) { add({ kind: 'treasury', delta: amount }, reason.trim() || undefined); setDelta(''); setReason(''); } }}>
                    <input inputMode="decimal" placeholder="± thousands, e.g. 40 or -20" value={delta} onChange={e => setDelta(e.target.value)} />
                    <input placeholder="Why? (optional)" value={reason} onChange={e => setReason(e.target.value)} maxLength={200} />
                    <button className="btn sec small" disabled={busy || !amount}>{amount >= 0 ? 'Add' : 'Take'} {amount ? gp(Math.abs(amount)) : ''}</button>
                </form>
            )}
        </section>
        </>
    );
}

/**
 * The team's history, newest first. Any change made on the team page can be taken back (and put back): a misclick
 * costs one tap, and the history keeps both. Changes from a league game are corrected on the game instead.
 */
function History({ entries, mine, busy, onRevoke }: { entries: TeamEntry[]; mine: boolean; busy: boolean; onRevoke: (id: number) => void }) {
    const [all, setAll] = useState(false);
    const revoked = revokedBy(entries);
    // Describe each entry against the team as it stood just before it, so names read right.
    const lines = entries.map((e, i) => ({ e, text: describeEntry(e, foldTeam(e.teamId, '', entries.slice(0, i + 1))) }))
        .filter(({ e }) => e.body.kind !== 'revoke').reverse();
    return (
        <section>
            <h2 className="card-h">History</h2>
            {(all ? lines : lines.slice(0, FEW)).map(({ e, text }) => {
                const by = revoked.get(e.id), undoable = mine && e.source === 'manual' && e.body.kind !== 'create';
                const byEntry = by ? entries.find(x => x.id === by) : undefined;
                return (
                    <div key={e.id} className={`rec-row ${by ? 'faded' : ''}`}>
                        <span className="grow">{by ? <s>{text}</s> : text}{e.reason && <i> “{e.reason}”</i>}
                            <span className="sub">{ago(e.at)} · {e.author}{e.source !== 'manual' ? ` · ${e.source.startsWith('league:') ? 'league game' : e.source}` : ''}{byEntry && ` · taken back by ${byEntry.author}, ${ago(byEntry.at)}`}</span>
                        </span>
                        {undoable && (by
                            ? <button className="link" disabled={busy} onClick={() => onRevoke(by)}>Put back</button>
                            : <button className="link" disabled={busy} onClick={() => onRevoke(e.id)}>Undo</button>)}
                    </div>
                );
            })}
            {!all && lines.length > FEW && <button className="link book-more" onClick={() => setAll(true)}>Show all {lines.length} entries</button>}
        </section>
    );
}

function EditableName({ value, editable, onSave, className }: { value: string; editable: boolean; onSave: (v: string) => void; className: string }) {
    const [edit, setEdit] = useState<string | null>(null);
    if (edit === null) return (
        <div className={`${className} editable`}>
            {value}{editable && <button className="pencil" aria-label="Rename" onClick={() => setEdit(value)}>✎</button>}
        </div>
    );
    const save = () => { const n = edit.trim(); if (n && n !== value) onSave(n); setEdit(null); };
    return (
        <form className={`${className} editing`} onSubmit={e => { e.preventDefault(); save(); }}>
            <input autoFocus value={edit} maxLength={40} onChange={e => setEdit(e.target.value)} onBlur={save} onKeyDown={e => { if (e.key === 'Escape') setEdit(null); }} />
        </form>
    );
}

function randomName(race: string, pos: string, t: Team) {
    const key = pos.toLowerCase().split(' ')[0]!;
    const pool = PLAYER_NAMES[key] ?? PLAYER_NAMES[race] ?? ['Rookie'];
    const taken = new Set(t.players.map(p => p.name));
    const free = pool.filter(n => !taken.has(n));
    const list = free.length ? free : pool;
    return list[Math.floor(Math.random() * list.length)] ?? 'Rookie';
}


/** A position's skill categories: "Primary G S · Secondary A D", the names on hover. */
function Access({ race, pos }: { race: string; pos: string }) {
    const a = skillAccess(race, pos);
    if (!a.primary.length && !a.secondary.length) return null;
    const L = (cs: typeof a.primary) => cs.map(c => <abbr key={c} title={CATEGORY_NAME[c]}>{CATEGORY_NAME[c][0]}</abbr>);
    return <div className="access">Primary {L(a.primary)}{a.secondary.length > 0 && <> · Secondary {L(a.secondary)}</>}</div>;
}
