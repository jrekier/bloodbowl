// Leagues: the list (join or found one), a league's page (standings, teams,
// challenges, games, settings) and the challenge flow. Games themselves are on
// LeagueGame.tsx. Everything the page shows comes from the server's LeagueView.

import { nameFit } from './decor';
import { Fixture } from './Fixtures';
import { Champion, PlayoffsTab } from './Playoffs';
import { CHALLENGE_DAYS, entryRefusal, gp, LEAGUE_ENTRIES, LEAGUE_ENTRY, RACE_KEYS, raceName, TEAM_KIND, type LeagueEntry, type LeagueChallenge, type LeagueSummary, type LeagueTeam, type LeagueView, type MatchReport, type Me } from '@bb/shared';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { api, ApiError } from './api';
import { go, link } from './nav';
import { ago, CoachLink, Logo, Page } from './Shell';
import { Records } from './Records';
import { NextGame } from './Challenge';
import { css, light } from './kits';
import type { TeamView } from './Teams';

const FORMAT: Record<string, string> = { bb7: 'Sevens', bb11: 'Classic' };
const errText = (x: unknown) => (x instanceof ApiError ? x.message : 'Something went wrong.');

// ── the list ────────────────────────────────────────────────────────────

export function LeaguesList() {
    const [leagues, setLeagues] = useState<LeagueSummary[] | null>(null);
    const [err, setErr] = useState<string | null>(null);
    useEffect(() => { api<{ leagues: LeagueSummary[] }>('GET', '/api/leagues').then(r => setLeagues(r.leagues), x => { setErr(errText(x)); setLeagues([]); }); }, []);
    if (!leagues) return <Page><div className="empty">Unrolling the league tables…</div></Page>;
    const done = leagues.filter(l => l.phase === 'finished');
    const mine = leagues.filter(l => l.myRole && l.phase !== 'finished'), others = leagues.filter(l => !l.myRole && l.phase !== 'finished');
    return (
        <Page>
            <h1 className="page-h">Leagues</h1>
            {err && <div className="warn">{err}</div>}
            <section className="section">
                <h2 className="section-h">Thy leagues</h2>
                {mine.length === 0 && <div className="empty">Thou art in no league yet. Join one below, or found thine own.</div>}
                <div className="league-list">{mine.map(l => <LeagueCard key={l.id} l={l} />)}</div>
            </section>
            <NewLeague />
            {others.length > 0 && (
                <section className="section">
                    <h2 className="section-h">Other leagues</h2>
                    <div className="league-list">{others.map(l => <LeagueCard key={l.id} l={l} />)}</div>
                </section>
            )}
            {done.length > 0 && (
                <section className="section">
                    <h2 className="section-h">Finished leagues</h2>
                    <div className="league-list">{done.map(l => <LeagueCard key={l.id} l={l} />)}</div>
                </section>
            )}
        </Page>
    );
}

function LeagueCard({ l }: { l: LeagueSummary }) {
    return (
        <a className={`league-card card parchment ${l.phase}`} {...link(`/leagues/${l.id}`)}>
            <div className="grow">
                <div className="lc-name">{l.name}{l.phase === 'playoffs' && <span className="fx-status live">Play-offs</span>}</div>
                <div className="sub">{l.phase === 'finished' ? <>{l.champion ? <>Champions: <b>{l.champion.name}</b> · </> : null}{FORMAT[l.ruleset]} · {l.teams} teams</> : <>{FORMAT[l.ruleset]} · {l.teams} team{l.teams === 1 ? '' : 's'} · {l.coaches} coach{l.coaches === 1 ? '' : 'es'} · run by {l.commissioners.join(', ')}</>}</div>
            </div>
            <span className="sub">{l.phase === 'finished' ? 'Finished' : l.myRole === 'commissioner' ? 'Commissioner' : l.myRole ? 'Member' : l.closed ? 'Needs a code' : 'Open'}</span>
        </a>
    );
}

/** Which teams a league takes. */
function EntryPick({ value, onChange }: { value: LeagueEntry; onChange: (e: LeagueEntry) => void }) {
    return (
        <div className="field"><span>Which teams may sign up</span>
            <div className="seg">{LEAGUE_ENTRIES.map(e => <button key={e} className={value === e ? 'on' : ''} onClick={() => onChange(e)}>{LEAGUE_ENTRY[e].name}</button>)}</div>
            <div className="sub">{LEAGUE_ENTRY[value].note}</div>
        </div>
    );
}

function NewLeague() {
    const [open, setOpen] = useState(false);
    const [name, setName] = useState('');
    const [ruleset, setRuleset] = useState<'bb7' | 'bb11'>('bb7');
    const [code, setCode] = useState('');
    const [entry, setEntry] = useState<LeagueEntry>('rules');
    const [err, setErr] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    if (!open) return <button className="btn sec" onClick={() => setOpen(true)}>Found a league</button>;
    const create = async () => {
        setBusy(true); setErr(null);
        try { const r = await api<{ id: string }>('POST', '/api/leagues', { name: name.trim(), ruleset, code: code.trim(), entry }); go(`/leagues/${r.id}`); }
        catch (x) { setErr(errText(x)); setBusy(false); }
    };
    return (
        <section className="section card parchment form-card">
            <h2 className="card-h">Found a league</h2>
            <label className="field"><span>Name of the league</span><input value={name} onChange={e => setName(e.target.value)} maxLength={40} placeholder="The Old World Cup" /></label>
            <div className="seg">
                <button className={ruleset === 'bb7' ? 'on' : ''} onClick={() => setRuleset('bb7')}>Sevens</button>
                <button className={ruleset === 'bb11' ? 'on' : ''} onClick={() => setRuleset('bb11')}>Classic</button>
            </div>
            <label className="field"><span>Join code (leave empty to let anyone in)</span><input value={code} onChange={e => setCode(e.target.value)} maxLength={20} placeholder="skulls" /></label>
            <EntryPick value={entry} onChange={setEntry} />
            {err && <div className="warn">{err}</div>}
            <div className="btns two">
                <button className="btn sec" onClick={() => setOpen(false)}>Cancel</button>
                <button className="btn pri" disabled={busy || name.trim().length < 3} onClick={create}>Found it</button>
            </div>
        </section>
    );
}

// ── a league ────────────────────────────────────────────────────────────

type Tab = 'table' | 'records' | 'playoffs' | 'games' | 'settings';
/** Tabs that are gone, in old links. */
const MOVED: Record<string, Tab> = { teams: 'table', challenges: 'games' };

export function LeaguePage({ id, me, tab: asked }: { id: string; me: Me; tab?: string | null }) {
    const [v, setV] = useState<LeagueView | null>(null);
    const [missing, setMissing] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    const [tab, setTab] = useState<Tab | null>(null);
    // a link may open a tab (?tab=teams, from Home's to-do list)
    useEffect(() => { if (asked) setTab(MOVED[asked] ?? asked as Tab); }, [asked]);
    const [teams, setTeams] = useState<TeamView[]>([]);
    const load = useCallback(() => api<LeagueView>('GET', `/api/leagues/${id}`).then(setV, x => { if (x instanceof ApiError && x.status === 404) setMissing(true); else setErr(errText(x)); }), [id]);
    useEffect(() => { load(); }, [load]);
    useEffect(() => { api<{ teams: TeamView[] }>('GET', '/api/teams').then(r => setTeams(r.teams.filter(t => !t.team.retired)), () => {}); }, []);
    // the computers play their games in the background: follow them
    const computers = new Set((v?.teams ?? []).filter(t => t.bot).map(t => t.teamId));
    const playing = (v?.games ?? []).filter(g => g.status === 'live' && computers.has(g.home) && computers.has(g.away)).length;
    useEffect(() => {
        if (!playing) return;
        const t = window.setInterval(() => { if (document.visibilityState === 'visible') load(); }, 4000);
        return () => window.clearInterval(t);
    }, [playing > 0, load]);   // eslint-disable-line react-hooks/exhaustive-deps
    const act = async (method: string, path: string, body?: unknown) => {
        setErr(null);
        try {
            const r = await api<LeagueView | { gameId?: string | null }>(method, path, body);
            if ('league' in r) setV(r); else { if (r.gameId) { go(`/games/${r.gameId}`); return; } await load(); }
        } catch (x) { setErr(errText(x)); }
    };
    if (missing) return <Page><div className="empty">No such league. Perhaps it was never founded.</div><a className="btn sec" {...link('/leagues')}>All leagues</a></Page>;
    if (!v) return <Page>{err ? <div className="warn">{err}</div> : <div className="empty">Unrolling the league table…</div>}</Page>;

    const L = v.league;
    const meL = me.username.toLowerCase();
    const isMe = (u: string) => u.toLowerCase() === meL;
    const byId = new Map(v.teams.map(t => [t.teamId, t]));
    const inIt = v.teams.some(t => isMe(t.coach) && t.status !== 'withdrawn');
    const pending = v.teams.filter(t => t.status === 'pending');
    const forMe = v.challenges.filter(c => c.status === 'open' && byId.get(c.to) && isMe(byId.get(c.to)!.coach));
    const comm = L.myRole === 'commissioner';
    const regular = L.phase === 'regular';
    const tabs: [Tab, string][] = [
        ['table', regular ? 'Standings' : 'Table'],
        ...((!regular || comm) ? [['playoffs', 'Play-offs'] as [Tab, string]] : []),
        ['games', 'Games'],
        ['records', 'Records'],
        ...(comm ? [['settings', `Settings${pending.length ? ` (${pending.length})` : ''}`] as [Tab, string]] : []),
    ];
    // the play-offs are the news while they're on
    const shown: Tab = tab ?? (L.phase === 'playoffs' || (L.phase === 'finished' && v.playoffs) ? 'playoffs' : 'table');

    return (
        <Page wide>
            <div>
                <a className="link back" {...link('/leagues')}>← Leagues</a>
                <h1 className="page-h">{L.name}</h1>
                <div className="sub light">{FORMAT[L.ruleset]} · run by {L.commissioners.join(', ')}{comm && L.code ? ` · join code “${L.code}”` : ''}</div>
            </div>
            {err && <div className="warn">{err}</div>}
            {L.phase === 'finished' && <Champion v={v} byId={byId} comm={comm} act={act} />}
            {!L.myRole && L.phase !== 'finished' && <JoinLeague closed={L.closed} onJoin={code => act('POST', `/api/leagues/${id}/join`, { code })} />}
            {L.myRole && L.phase !== 'finished' && !inIt && <RegisterTeam teams={teams} league={v} me={meL} onRegister={teamId => act('POST', `/api/leagues/${id}/teams`, { teamId })} />}
            {forMe.length > 0 && (
                <section className="section">
                    <h2 className="section-h">Challenges for thee</h2>
                    {forMe.map(c => <ChallengeRow key={c.id} c={c} byId={byId} me={meL} onAnswer={a => act('POST', `/api/league-challenges/${c.id}`, { action: a })} />)}
                </section>
            )}
            <div className="tabs">{tabs.map(([k, label]) => <button key={k} className={shown === k ? 'on' : ''} onClick={() => setTab(k)}>{label}</button>)}</div>
            {shown === 'table' && <>{!regular && <div className="sub light">The regular season’s final table.</div>}<NextGame v={v} me={meL} comm={comm} byId={byId} playing={playing} act={act} /><Standings v={v} byId={byId} me={meL} />
                {L.myRole && L.phase !== 'finished' && inIt && <RegisterTeam teams={teams} league={v} me={meL} onRegister={teamId => act('POST', `/api/leagues/${id}/teams`, { teamId })} />}
                <Mine v={v} me={meL} onWithdraw={t => act('POST', `/api/leagues/${id}/teams/${t}`, { action: 'withdraw' })} /></>}
            {shown === 'records' && <Records id={id} />}
            {shown === 'playoffs' && <PlayoffsTab v={v} byId={byId} me={meL} comm={comm} act={act} />}
            {shown === 'games' && (regular || v.challenges.length > 0) && <Challenges v={v} byId={byId} me={meL} comm={comm} onAnswer={(id, a) => act('POST', `/api/league-challenges/${id}`, { action: a })} />}
            {shown === 'games' && <GamesList v={v} byId={byId} me={meL} onCallOff={comm ? (gid, why) => act('POST', `/api/games/${gid}/call-off`, { reason: why }) : undefined} />}
            {shown === 'settings' && comm && <><TeamsAdmin v={v} regular={regular} onStatus={(t, a) => act('POST', `/api/leagues/${id}/teams/${t}`, { action: a })} onAdd={race => act('POST', `/api/leagues/${id}/bots`, { race })} /><Settings v={v} onSave={b => act('POST', `/api/leagues/${id}`, b)} /><Reports id={id} /></>}
        </Page>
    );
}

function JoinLeague({ closed, onJoin }: { closed: boolean; onJoin: (code: string) => void }) {
    const [code, setCode] = useState('');
    return (
        <section className="card parchment form-card">
            <div className="sub">Join this league to register a team and play.</div>
            {closed && <label className="field"><span>The league’s code</span><input value={code} onChange={e => setCode(e.target.value)} maxLength={40} /></label>}
            <button className="btn pri" disabled={closed && !code.trim()} onClick={() => onJoin(code.trim())}>Join the league</button>
        </section>
    );
}

function RegisterTeam({ teams, league, me, onRegister }: { teams: TeamView[]; league: LeagueView; me: string; onRegister: (teamId: string) => void }) {
    const inLeague = new Set(league.teams.filter(t => t.status !== 'withdrawn').map(t => t.teamId));
    const free = teams.filter(t => !inLeague.has(t.team.id) && t.team.players.length > 0);
    const [pick, setPick] = useState('');
    const entry = league.league.settings.entry;
    const refusal = (t: TeamView) => entryRefusal(t.record, league.league.ruleset === 'bb11' ? 'bb11' : 'bb7', entry, league.teams.some(x => x.teamId === t.team.id));
    const out = free.filter(refusal);
    const has = league.teams.some(t => t.coach.toLowerCase() === me && t.status !== 'withdrawn');
    if (free.length === 0) return has ? null : <div className="empty">Raise a team on the Teams page to sign it up here.</div>;
    return (
        <details className="card parchment form-card register" open={!has}>
            <summary className="card-h">{has ? 'Register another team' : 'Register a team'}</summary>
            <select className="select" value={pick} onChange={e => setPick(e.target.value)}>
                <option value="">Pick one of thy teams…</option>
                {free.map(t => <option key={t.team.id} value={t.team.id} disabled={!!refusal(t)}>{t.team.name} ({raceName(t.team.race)}, TV {gp(t.tv)})</option>)}
            </select>
            {entry !== 'rules' && <div className="sub">{LEAGUE_ENTRY[entry].name}. {LEAGUE_ENTRY[entry].note}</div>}
            {out.length > 0 && <details className="sub"><summary>{out.length === 1 ? 'One of thy teams' : `${out.length} of thy teams`} can’t sign up here. Why?</summary>
                {out.map(t => <div key={t.team.id}><a className="name-link" {...link(`/teams/${t.team.id}`)}><b>{t.team.name}</b></a>: {refusal(t)}</div>)}</details>}
            {league.league.settings.approveTeams && <div className="sub">The commissioner approves new teams.</div>}
            <button className="btn pri" disabled={!pick} onClick={() => onRegister(pick)}>Sign it up</button>
        </details>
    );
}

function Banner({ t }: { t: Pick<LeagueTeam, 'race' | 'colour'> }) {
    return <span className={`tc-banner small ${light(t.colour) ? 'light' : ''}`} style={{ background: css(t.colour) }}><Logo race={t.race} size={26} /></span>;
}

export function Standings({ v, byId, me }: { v: LeagueView; byId: Map<string, LeagueTeam>; me?: string }) {
    if (v.standings.length === 0) return <div className="empty">No team yet: the table is bare.</div>;
    return (
        <div className="card parchment standings-card">
            <table className="standings">
                <thead><tr><th>#</th><th className="left">Team</th><th>P</th><th>W</th><th>D</th><th>L</th><th title="Touchdowns for and against">TD</th><th title="Casualties caused and suffered">CAS</th><th>Pts</th></tr></thead>
                <tbody>
                    {v.standings.map((s, i) => {
                        const t = byId.get(s.teamId);
                        // on a phone the tie-breakers shrink to a difference: +1 says as much as 3–2
                        const both = (f: number, a: number) => <><span className="st-wide">{f}–{a}</span><span className="st-narrow">{f - a > 0 ? '+' : f - a < 0 ? '−' : ''}{Math.abs(f - a)}</span></>;
                        return (
                            <tr key={s.teamId} className={t && t.coach.toLowerCase() === me ? 'mine' : undefined}>
                                <td>{i + 1}</td>
                                <td className="left st-cell">
                                    <span className="st-team">{t && <a className="st-flag" tabIndex={-1} aria-hidden {...link(`/teams/${t.teamId}`)}><Banner t={t} /></a>}
                                        <span className="st-names">
                                            {t ? <a className={'st-name' + nameFit(t.name)} {...link(`/teams/${t.teamId}`)}>{t.name}</a> : <span className="st-name">?</span>}
                                            <span className="st-sub">{t && <><span className="st-race">{raceName(t.race)} · </span><CoachLink name={t.coach} />{t.bot ? ' (computer)' : ''}</>}</span>
                                        </span>
                                    </span>
                                </td>
                                <td>{s.played}</td><td>{s.won}</td><td>{s.drawn}</td><td>{s.lost}</td>
                                <td>{both(s.tdFor, s.tdAgainst)}</td><td>{both(s.casFor, s.casAgainst)}</td><td className="st-pts">{s.points}</td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
            <div className="sub">Win {v.league.settings.points.win}, draw {v.league.settings.points.draw}, loss {v.league.settings.points.loss}. Ties: touchdown difference, then casualty difference. Only confirmed results count.</div>
        </div>
    );
}

/** Thy way out of the league, kept small under the table. */
function Mine({ v, me, onWithdraw }: { v: LeagueView; me: string; onWithdraw: (teamId: string) => void }) {
    const mine = v.teams.filter(t => t.coach.toLowerCase() === me && t.status !== 'withdrawn');
    if (!mine.length || v.league.phase === 'finished') return null;
    return <div className="st-out">{mine.map(t => <span key={t.teamId}>{t.status === 'pending' && <span className="sub light">{t.name} waits for the commissioner’s approval. </span>}<button className="link" onClick={() => { if (confirm(`Withdraw ${t.name} from the league? Its results stay in the table's history.`)) onWithdraw(t.teamId); }}>Withdraw {t.name}</button></span>)}</div>;
}

/** The commissioner's list of teams: approve, take out, and bring in computer coaches. */
function TeamsAdmin({ v, regular, onStatus, onAdd }: { v: LeagueView; regular: boolean; onStatus: (teamId: string, a: 'approve' | 'withdraw') => void; onAdd: (race: string | null) => Promise<void> }) {
    const [race, setRace] = useState('');
    const [busy, setBusy] = useState(false);
    const teams = v.teams.filter(t => t.status !== 'withdrawn').sort((a, b) => Number(b.status === 'pending') - Number(a.status === 'pending'));
    return (
        <section className="card parchment form-card">
            <h2 className="card-h">Teams</h2>
            {teams.length === 0 && <div className="sub">No team has signed up yet.</div>}
            {teams.map(t => (
                <div key={t.teamId} className="ng-row">
                    <Banner t={t} />
                    <span className="grow"><a className="ng-name" {...link(`/teams/${t.teamId}`)}>{t.name}</a><span className="sub">{raceName(t.race)} · TV {gp(t.tv)} · {t.coach}{t.bot ? ' (computer)' : ''}{t.status === 'pending' ? ' · awaiting approval' : ''} · {TEAM_KIND[t.kind].name.toLowerCase()}</span>{t.notes.length > 0 && <span className="sub admin-note">{t.notes.join(' ')}</span>}</span>
                    {t.status === 'pending' && <button className="btn pri small" onClick={() => onStatus(t.teamId, 'approve')}>Approve</button>}
                    <button className="link" onClick={() => { if (confirm(`Withdraw ${t.name} from the league? Its results stay in the table's history.`)) onStatus(t.teamId, 'withdraw'); }}>Withdraw</button>
                </div>
            ))}
            {regular && <>
                <div className="sub"><b>Computer coaches</b> draft their own team, take up any challenge at once, and play in the app. Handy to fill a league, or to try one out alone.</div>
                <div className="num-row wrap">
                    <select className="select" value={race} onChange={e => setRace(e.target.value)} aria-label="Race"><option value="">A race not here yet</option>{RACE_KEYS.map(r => <option key={r} value={r}>{raceName(r)}</option>)}</select>
                    <button className="btn sec small" disabled={busy} onClick={async () => { setBusy(true); await onAdd(race || null); setBusy(false); }}>Bring one in</button>
                </div>
            </>}
        </section>
    );
}

const STATUS: Record<LeagueChallenge['status'], string> = { open: 'Awaiting an answer', accepted: 'Accepted', declined: 'Declined', withdrawn: 'Withdrawn', expired: 'Lapsed', cancelled: 'Cancelled' };

/** Open challenges first; the answered ones folded away. */
export function Challenges({ v, byId, me, comm, onAnswer }: { v: LeagueView; byId: Map<string, LeagueTeam>; me: string; comm: boolean; onAnswer: (id: string, a: 'accept' | 'decline' | 'withdraw' | 'cancel') => void }) {
    const [old, setOld] = useState(false);
    const open = v.challenges.filter(c => c.status === 'open'), done = v.challenges.filter(c => c.status !== 'open');
    return (
        <div className="chal-list">
            {open.length === 0 && <div className="empty">{v.league.phase === 'regular' ? 'No open challenge. Pick a team on the Standings tab and throw down the gauntlet.' : 'The regular season is over: no more challenges.'}</div>}
            {open.map(c => <ChallengeRow key={c.id} c={c} byId={byId} me={me} comm={comm} onAnswer={a => onAnswer(c.id, a)} />)}
            {done.length > 0 && <button className="link retired-toggle" onClick={() => setOld(!old)}>{old ? 'Hide' : 'Show'} {done.length} older challenge{done.length === 1 ? '' : 's'}</button>}
            {old && done.map(c => <ChallengeRow key={c.id} c={c} byId={byId} me={me} comm={comm} onAnswer={a => onAnswer(c.id, a)} />)}
        </div>
    );
}

function ChallengeRow({ c, byId, me, onAnswer, comm }: { c: LeagueChallenge; byId: Map<string, LeagueTeam>; me: string; comm?: boolean; onAnswer: (a: 'accept' | 'decline' | 'withdraw' | 'cancel') => void }) {
    const f = byId.get(c.from), t = byId.get(c.to);
    const mineFrom = f?.coach.toLowerCase() === me, mineTo = t?.coach.toLowerCase() === me;
    const lapses = Math.max(0, Math.ceil(CHALLENGE_DAYS - (Date.now() - c.created) / 86_400_000));
    const actions = (
        <>
            {c.status === 'open' && mineTo && <><button className="btn sec small" onClick={() => onAnswer('decline')}>Decline</button><button className="btn pri small" onClick={() => onAnswer('accept')}>Accept</button></>}
            {c.status === 'open' && mineFrom && <button className="btn sec small" onClick={() => onAnswer('withdraw')}>Withdraw</button>}
            {c.status === 'open' && comm && !mineFrom && !mineTo && <button className="btn sec small" title="For a challenge left dangling" onClick={() => onAnswer('cancel')}>Cancel</button>}
            {c.status === 'accepted' && c.gameId && <a className="btn sec small" {...link(`/games/${c.gameId}`)}>The game</a>}
        </>
    );
    return (
        <div className={`fx-card card parchment ${c.status !== 'open' ? 'faded' : ''}`}>
            <Fixture home={f} away={t} me={me} middle={<span className="fx-v">v</span>} sub={<span className={`fx-status ${c.status}`}>{STATUS[c.status]}</span>} />
            {c.note && <div className="chal-note">“{c.note}”</div>}
            <div className="fx-foot">
                <span className="sub">{c.mode === 'app' ? 'In the app' : 'On the table'} · {ago(c.answered ?? c.created)}{c.status === 'open' ? ` · lapses in ${lapses} d` : ''}</span>
                <span className="fx-actions">{actions}</span>
            </div>
        </div>
    );
}

const GAME_STATUS: Record<string, string> = { live: 'In play', submitted: 'Submitted', confirmed: 'Full time', disputed: 'Disputed' };

/** Asks why, then calls the game off (commissioners). */
export function askCallOff(go: (why: string) => void) {
    const why = prompt('Call this game off? It leaves the league (an app match is thrown away). Why?', 'Never finished');
    if (why?.trim()) go(why.trim());
}

export function GamesList({ v, byId, me, onCallOff }: { v: LeagueView; byId: Map<string, LeagueTeam>; me: string; onCallOff?: (gameId: string, why: string) => void }) {
    if (v.games.length === 0) return <div className="empty">No game yet. A challenge accepted becomes a game.</div>;
    return (
        <div className="chal-list">
            {v.games.map(g => (
                <a key={g.id} className={`fx-card card parchment game-row ${g.status}`} {...link(`/games/${g.id}`)}>
                    <Fixture home={byId.get(g.home)} away={byId.get(g.away)} me={me}
                        middle={<span className="fx-score">{g.score[0]}<i>–</i>{g.score[1]}</span>}
                        sub={<span className={`fx-status ${g.status}`}>{g.status === 'confirmed' && g.winner && g.score[0] === g.score[1] ? 'On penalties' : GAME_STATUS[g.status]}</span>} />
                    <div className="fx-foot">
                        <span className="sub">{g.playoff && <b className="fx-stage">{g.playoff.name}</b>}{g.mode === 'app' ? 'In the app' : 'On the table'} · last move {ago(g.updated)}</span>
                        <span className="fx-actions">
                            {onCallOff && g.status !== 'confirmed' && (
                                <button className="link" title="For a game that will never be finished" onClick={e => { e.preventDefault(); e.stopPropagation(); askCallOff(why => onCallOff(g.id, why)); }}>Call off</button>
                            )}
                            <span className={`btn ${g.status === 'live' ? 'pri' : 'sec'} small`}>{g.status === 'live' ? 'Open' : 'Report'}</span>
                        </span>
                    </div>
                </a>
            ))}
        </div>
    );
}

/** What players reported from inside the league's matches, for the commissioner: newest first. */
function Reports({ id }: { id: string }) {
    const [list, setList] = useState<MatchReport[] | null>(null);
    useEffect(() => { api<{ reports: MatchReport[] }>('GET', `/api/leagues/${id}/reports`).then(r => setList(r.reports), () => {}); }, [id]);
    if (!list) return null;
    return (
        <section className="card parchment form-card">
            <h2 className="card-h">Reports from matches</h2>
            {list.length === 0 && <div className="sub">None. In a match, “Something’s wrong” sends thee a word, with the move it happened at.</div>}
            {list.map(r => (
                <div key={r.id} className="match-report">
                    <div>“{r.text}”</div>
                    <div className="sub">{r.user} · {r.title} · {r.turn ? `half ${r.half}, turn ${r.turn}` : 'before kick-off'}, move {r.seq} · {ago(r.at)}
                        {r.gameId && <> · <a className="link" {...link(`/games/${r.gameId}`)}>The game</a></>}
                        {r.over && <> · <a className="link" href={`/api/matches/${r.matchId}/replay`} download>Match file</a></>}</div>
                </div>
            ))}
        </section>
    );
}

function Settings({ v, onSave }: { v: LeagueView; onSave: (b: unknown) => void }) {
    const S = v.league.settings;
    const [name, setName] = useState(v.league.name);
    const [code, setCode] = useState(v.league.code ?? '');
    const [entry, setEntry] = useState(S.entry);
    const [approve, setApprove] = useState(S.approveTeams);
    const [adv, setAdv] = useState(S.advancement);
    const [strict, setStrict] = useState(S.strict);
    const [pts, setPts] = useState(S.points);
    const [spp, setSpp] = useState(S.spp);
    const [promote, setPromote] = useState('');
    const num = (n: number, f: (x: number) => void) => <input type="number" min={0} max={99} value={n} onChange={e => f(Math.max(0, Math.min(99, Number(e.target.value) || 0)))} />;
    const SPP: [keyof typeof spp, string][] = [['td', 'Touchdown'], ['cas', 'Casualty'], ['comp', 'Completion'], ['int', 'Interception'], ['ttm', 'Superb throw'], ['mvp', 'MVP']];
    return (
        <section className="card parchment form-card settings">
            <label className="field"><span>Name</span><input value={name} onChange={e => setName(e.target.value)} maxLength={40} /></label>
            <label className="field"><span>Join code (empty: anyone may join)</span><input value={code} onChange={e => setCode(e.target.value)} maxLength={20} /></label>
            <EntryPick value={entry} onChange={setEntry} />
            <label className="check"><input type="checkbox" checked={approve} onChange={e => setApprove(e.target.checked)} /> New teams wait for a commissioner’s approval</label>
            <label className="check"><input type="checkbox" checked={strict} onChange={e => setStrict(e.target.checked)} /> Strict table games: each coach makes his own rolls, in order, and a result needs the other coach’s confirmation (off: among friends, anyone logs anything and “we agree” settles it)</label>
            <div className="field"><span>Points</span>
                <div className="num-row">Win {num(pts.win, x => setPts({ ...pts, win: x }))} Draw {num(pts.draw, x => setPts({ ...pts, draw: x }))} Loss {num(pts.loss, x => setPts({ ...pts, loss: x }))}</div>
            </div>
            <div className="field"><span>Player advancement</span>
                <div className="seg">
                    <button className={adv === 'sevens' ? 'on' : ''} onClick={() => setAdv('sevens')}>Sevens: a random skill per game</button>
                    <button className={adv === 'spp' ? 'on' : ''} onClick={() => setAdv('spp')}>Star Player Points</button>
                </div>
            </div>
            {adv === 'spp' && (
                <div className="field"><span>Star Player Points</span>
                    <div className="num-row wrap">{SPP.map(([k, label]) => <span key={k}>{label} {num(spp[k], x => setSpp({ ...spp, [k]: x }))}</span>)}</div>
                </div>
            )}
            <button className="btn pri" onClick={() => onSave({ name, code, settings: { entry, approveTeams: approve, strict, advancement: adv, points: pts, spp } })}>Save the settings</button>
            <div className="field"><span>Make a member a commissioner</span>
                <div className="num-row">
                    <select className="select" value={promote} onChange={e => setPromote(e.target.value)}>
                        <option value="">Pick a coach…</option>
                        {v.members.filter(m => m.role === 'coach').map(m => <option key={m.username} value={m.username}>{m.username}</option>)}
                    </select>
                    <button className="btn sec small" disabled={!promote} onClick={() => onSave({ promote })}>Promote</button>
                </div>
            </div>
        </section>
    );
}
