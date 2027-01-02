// The record: a coach's profile, a player's page, and the page behind a password link. All figures come ready from the
// server (shared/facts.ts); this only shows them.

import { luckOf, RACE_KEYS, raceName, showStat, STAT_KEYS, STAT_LABEL, teamRoster, type CoachProfile, type Deeds, type Luck, type Me, type Outcome, type PlayerPage as Career, type Star, type Tally, type Team } from '@bb/shared';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { api, ApiError } from './api';
import { css, light } from './kits';
import { go, link } from './nav';
import { ago, CoachLink, coachPath, Logo, Page, Sprite } from './Shell';

const errText = (x: unknown) => (x instanceof ApiError ? x.message : 'Something went wrong.');
const wdl = (t: Tally) => `${t.won}–${t.drawn}–${t.lost}`;
export const playerPath = (teamId: string, pid: string) => `/teams/${teamId}/players/${pid}`;

const Figure = ({ n, label, title }: { n: ReactNode; label: string; title?: string }) => <div className="fig" title={title}><b>{n}</b><small>{label}</small></div>;

// ── a coach ─────────────────────────────────────────────────────────────

export function CoachPage({ name }: { name: string }) {
    const [c, setC] = useState<CoachProfile | null>(null);
    const [err, setErr] = useState<string | null>(null);
    const [editing, setEditing] = useState(false);
    const fetchIt = (computer?: boolean) => api<CoachProfile>('GET', `/api/coaches/${encodeURIComponent(name)}${computer === undefined ? '' : `?computer=${computer ? 1 : 0}`}`).then(setC, x => setErr(errText(x)));
    useEffect(() => { void fetchIt(); }, [name]);   // eslint-disable-line react-hooks/exhaustive-deps
    if (!c) return <Page><div className="empty">{err ?? 'Asking around the tavern…'}</div></Page>;
    const crest = c.crest ?? c.races[0]?.race ?? c.teams[0]?.race ?? null;
    const games = c.record.played > 0;
    return (
        <Page wide>
            {(c.computerGames > 0 || c.me) && (
                <div className="book-tabs">
                    {c.computerGames > 0 && <>
                        <button className={c.withComputer ? '' : 'on'} aria-pressed={!c.withComputer} onClick={() => fetchIt(false)}>Against people</button>
                        <button className={c.withComputer ? 'on' : ''} aria-pressed={c.withComputer} onClick={() => fetchIt(true)}>Computers too</button>
                    </>}
                    {c.me && <button className="book-edit" aria-expanded={editing} onClick={() => setEditing(!editing)}>{editing ? 'Close' : 'Edit'}</button>}
                </div>
            )}
            {editing && <div className="coach-grid"><EditProfile c={c} done={x => { if (x) setC(x); setEditing(false); }} />{c.keeper && <Keeper c={c} />}</div>}
            <Book left={<>
                <div className="book-title">
                    <span className="tc-banner big coach-crest">{crest && <Logo race={crest} size={48} />}</span>
                    <div className="grow">
                        <h1>{c.username}</h1>
                        {c.motto && <div className="motto">“{c.motto}”</div>}
                        <div className="sub">{c.bot ? 'A computer coach' : 'Coach'} since {new Date(c.joined).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}{c.races[0] ? `, mostly ${raceName(c.races[0].race)}` : ''}</div>
                    </div>
                </div>
                {c.trophies.length > 0 && (
                    <div className="trophies">{c.trophies.map(t => (
                        <a key={t.leagueId + t.place} className={`coach-trophy p${t.place}`} {...link(`/leagues/${t.leagueId}`)}><b>{['Champion', 'Second', 'Third'][t.place - 1]}</b> {t.league} <span>with {t.team}</span></a>
                    ))}</div>
                )}
                <section>
                    <h2 className="card-h">League record</h2>
                    {!games ? <div className="sub">{c.computerGames > 0 ? 'No league game against a person yet.' : 'No league game yet. Every legend starts somewhere.'}</div> : <>
                        <Line k="Games" n={c.record.played} />
                        <Line k="Won, drawn, lost" n={wdl(c.record)} />
                        <Line k="Touchdowns, for and against" n={`${c.record.tdFor}–${c.record.tdAgainst}`} />
                        <Line k="Casualties, caused and suffered" n={`${c.record.casFor}–${c.record.casAgainst}`} />
                    </>}
                    {c.friendlies.played > 0 && <Line k="Friendlies on the table, apart" n={wdl(c.friendlies)} />}
                </section>
                {c.play && (
                    <section>
                        <HintTitle title="A usual game"><p>Averages from {c.play.style.matches} league match{c.play.style.matches === 1 ? '' : 'es'} in the app.</p><p><b>Turns lost</b> are those that ended in a turnover.</p></HintTitle>
                        <Line k="Blocks" n={c.play.style.blocks.toFixed(1)} />
                        <Line k="Dodges" n={c.play.style.dodges.toFixed(1)} />
                        <Line k="Passes" n={c.play.style.passes.toFixed(1)} />
                        <Line k="Fouls" n={c.play.style.fouls.toFixed(1)} />
                        <Line k="Turns lost" n={`${Math.round(c.play.style.turnovers * 100)}%`} />
                        {c.play.style.turnsToScore !== null && <Line k="Turns to score" n={c.play.style.turnsToScore.toFixed(1)} />}
                    </section>
                )}
                {c.play && c.play.luck.tests > 0 && <section><LuckCard l={c.play.luck} /></section>}
            </>} right={<>
                <section>
                    <h2 className="card-h">Latest games</h2>
                    {games ? <Form list={c.form} /> : <div className="sub">Nothing written here yet.</div>}
                </section>
                {c.stars.length > 0 && <section><h2 className="card-h">Famous players</h2>{c.stars.map(s => <StarRow key={s.teamId + s.pid} s={s} sub={`${s.position}, ${s.team}`} />)}</section>}
                {(c.teams.length > 0 || games) && <section><h2 className="card-h">The tally</h2><TallyTable groups={tallies(c)} none={c.computerGames > 0 && !c.withComputer ? 'no game against people' : 'no league game yet'} /></section>}
            </>} />
            {c.keeper && !c.me && <Keeper c={c} />}
        </Page>
    );
}

/** An open book on the table: two pages side by side, or one long page on a phone. */
function Book({ left, right }: { left: ReactNode; right: ReactNode }) {
    return (
        <div className="book">
            <div className="book-pages">
                <i className="book-leaf" /><i className="book-leaf" /><i className="book-leaf" /><i className="book-leaf" /><i className="book-leaf top" />
                <div className="book-page">{left}</div>
                <div className="book-page">{right}</div>
                <i className="book-ribbon" />
            </div>
        </div>
    );
}
const Line = ({ k, n }: { k: string; n: ReactNode }) => <div className="book-line"><span>{k}</span><b>{n}</b></div>;

interface TallyGroup { name: string; rows: { key: string; name: ReactNode; t: Tally; faded?: boolean }[] }
/** Every way of counting a coach's games, for one table. Races only when they add something to the teams. */
function tallies(c: CoachProfile): TallyGroup[] {
    const teams = [...c.teams].sort((a, b) => Number(a.retired) - Number(b.retired));
    const races = teams.length > c.races.length && c.races.length > 0 && teams.filter(t => t.tally.played > 0).length !== c.races.length ? c.races : [];
    return [
        { name: 'With', rows: teams.map(t => ({ key: t.id, faded: t.retired, t: t.tally, name: <span className="with-logo"><Logo race={t.race} size={18} /><a className="name-link" {...link(`/teams/${t.id}`)}>{t.name}</a>{t.retired && <small>retired</small>}</span> })) },
        { name: 'By race', rows: races.map(r => ({ key: r.race, t: r.tally, name: <span className="with-logo"><Logo race={r.race} size={18} />{raceName(r.race)}</span> })) },
        { name: 'In', rows: c.leagues.map(l => ({ key: l.id, t: l.tally, name: <a className="name-link" {...link(`/leagues/${l.id}`)}>{l.name}</a> })) },
        { name: 'Against', rows: c.rivals.map(r => ({ key: r.coach, t: r.tally, name: <CoachLink name={r.coach} /> })) },
    ].filter(g => g.rows.length > 0);
}

/** The last five league games, newest first: each opens its report. */
function Form({ list }: { list: Outcome[] }) {
    return (
        <div className="form-list">{list.map(o => (
            <a key={o.gameId} className="rec-row" {...link(`/games/${o.gameId}`)}>
                <span className={`form-mark ${o.result}`}>{{ won: 'W', drawn: 'D', lost: 'L' }[o.result]}</span>
                <span className="grow"><b>v {o.opponent}</b><span className="sub">{o.opponentCoach} · {o.where} · {ago(o.at)}</span></span>
                <span className="rec-n">{o.score[0]} – {o.score[1]}</span>
            </a>
        ))}</div>
    );
}

function TallyTable({ groups, none }: { groups: TallyGroup[]; none: string }) {
    return (
        <table className="spp-table tally">
            <thead><tr className="tally-h"><th className="left">{groups[0]?.name}</th><th title="Played">P</th><th title="Won">W</th><th title="Drawn">D</th><th title="Lost">L</th><th title="Touchdowns for and against">TD</th></tr></thead>
            {groups.map((g, i) => (
                <tbody key={g.name}>
                    {i > 0 && <tr className="tally-h"><th className="left" colSpan={6} scope="rowgroup">{g.name}</th></tr>}
                    {g.rows.map(r => <tr key={r.key} className={r.faded ? 'faded' : ''}><td className="left">{r.name}</td>{r.t.played > 0
                        ? <><td>{r.t.played}</td><td>{r.t.won}</td><td>{r.t.drawn}</td><td>{r.t.lost}</td><td>{r.t.tdFor}–{r.t.tdAgainst}</td></>
                        : <td className="none" colSpan={5}>{none}</td>}</tr>)}
                </tbody>
            ))}
        </table>
    );
}

/** A card's title with a "?" beside it: point at it, or tap it, for a word of explanation. */
export function HintTitle({ title, children }: { title: string; children: ReactNode }) {
    const [open, setOpen] = useState(false);
    const box = useRef<HTMLDivElement>(null);
    const id = useId();
    useEffect(() => {
        if (!open) return;
        const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
        const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
        document.addEventListener('pointerdown', away);
        document.addEventListener('keydown', esc);
        return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
    }, [open]);
    return (
        <div className="hint-title" ref={box}>
            <h2 className="card-h">{title}</h2>
            <button type="button" className="hint-q" aria-label={`About ${title}`} aria-expanded={open} aria-describedby={id} onClick={() => setOpen(!open)}>?</button>
            <div className={`hint-note ${open ? 'open' : ''}`} id={id} role="tooltip">{children}</div>
        </div>
    );
}

/** The dice, not the coach: what was rolled, beside what average luck would have given. */
function LuckCard({ l }: { l: Luck }) {
    const usual = Math.round(l.expected), d = l.passed - usual, face = Math.round(l.blockDice / 6);
    const verdict = l.tests < 50 ? 'Too few dice to judge yet.' : Math.abs(luckOf(l)) < 2 ? 'Nuffle is even-handed.' : d > 0 ? 'Nuffle smiles upon this coach.' : 'Nuffle owes this coach.';
    const row = (name: string, got: ReactNode, avg: number) => <tr><td className="left">{name}</td><td><b>{got}</b></td><td>{avg}</td></tr>;
    return (
        <>
            <HintTitle title="Luck with the dice">
                <p><b>Average luck</b> is what ordinary dice would give: ten dodges on a 4+, five successes.</p>
                <p>Rolls are dodges, rushes, pick-ups, passes and the like. Skulls and Pows are from this coach’s own blocks. League matches in the app only.</p>
            </HintTitle>
            <div className="luck"><b>{verdict}</b></div>
            <table className="spp-table luck-table">
                <thead><tr><th className="left" /><th>Rolled</th><th>Average luck</th></tr></thead>
                <tbody>
                    {row('Successful rolls', `${l.passed} of ${l.tests}`, usual)}
                    {l.blockDice > 0 && row('Skulls', l.skulls, face)}
                    {l.blockDice > 0 && row('Pows', l.pows, face)}
                </tbody>
            </table>
        </>
    );
}

const deeds = (d: Deeds) => [[d.td, 'TD'], [d.cas, 'CAS'], [d.kills, d.kills === 1 ? 'kill' : 'kills'], [d.comp, 'CP'], [d.int, 'INT']].filter(([n]) => n).map(([n, k]) => `${n} ${k}`).join(' · ');
export function StarRow({ s, sub, n }: { s: Star; sub: string; n?: ReactNode }) {
    return (
        <a className="rec-row" {...link(playerPath(s.teamId, s.pid))}>
            <span className="grow"><b>{s.name}</b><span className="sub">{sub}</span></span>
            <span className="rec-n">{n ?? deeds(s)}</span>
        </a>
    );
}

function EditProfile({ c, done }: { c: CoachProfile; done: (c: CoachProfile | null) => void }) {
    const [crest, setCrest] = useState(c.crest ?? '');
    const [motto, setMotto] = useState(c.motto ?? '');
    const [err, setErr] = useState<string | null>(null);
    return (
        <section className="card parchment form-card">
            <label className="field"><span>Crest</span>
                <select className="select" value={crest} onChange={e => setCrest(e.target.value)}><option value="">The race I play most</option>{RACE_KEYS.map(r => <option key={r} value={r}>{raceName(r)}</option>)}</select>
            </label>
            <label className="field"><span>Motto</span><input value={motto} maxLength={100} onChange={e => setMotto(e.target.value)} placeholder="Block first, ask later" /></label>
            {err && <div className="warn">{err}</div>}
            <div className="btns two">
                <button className="btn sec" onClick={() => done(null)}>Cancel</button>
                <button className="btn pri" onClick={() => api<CoachProfile>('POST', '/api/me/profile', { crest: crest || null, motto: motto.trim() || null }).then(done, x => setErr(errText(x)))}>Save</button>
            </div>
        </section>
    );
}

/** Only the keeper of the site sees this: a password link for the coach shown, and on his own page a copy of everything. */
function Keeper({ c }: { c: CoachProfile }) {
    const [url, setUrl] = useState<string | null>(null);
    const [err, setErr] = useState<string | null>(null);
    return (
        <section className="card parchment">
            <h2 className="card-h">Keeper of the site</h2>
            {c.me ? <>
                <div className="sub">A copy is made every day and the last seven are kept, on the same disk as the original. Keep one elsewhere now and then. It holds everyone’s teams and games: don’t pass it on.</div>
                <a className="btn sec" href="/api/backup" download>Download a copy of everything</a>
            </> : url ? <>
                <div className="sub">Send this to {c.username}, and to nobody else: it sets a new password, once, within 24 hours.</div>
                <div className="linkbox">{url}</div>
                <button className="btn sec small" onClick={() => navigator.clipboard?.writeText(url).catch(() => {})}>Copy the link</button>
            </> : <>
                <div className="sub">Has {c.username} forgotten the password? Make a link with which to choose a new one.</div>
                <button className="btn sec" onClick={() => api<{ path: string }>('POST', `/api/coaches/${encodeURIComponent(c.username)}/reset`).then(r => setUrl(location.origin + r.path), x => setErr(errText(x)))}>Make a password link</button>
            </>}
            {err && <div className="warn">{err}</div>}
        </section>
    );
}

// ── a player ────────────────────────────────────────────────────────────

const HURT: Record<string, string> = { bh: 'badly hurt', sh: 'seriously hurt', si: 'seriously injured', li: 'lasting injury', dead: 'killed' };
export function PlayerPage({ teamId, pid }: { teamId: string; pid: string }) {
    const [c, setC] = useState<Career | null>(null);
    const [err, setErr] = useState<string | null>(null);
    useEffect(() => { api<Career>('GET', `/api/teams/${teamId}/players/${pid}`).then(setC, x => setErr(errText(x))); }, [teamId, pid]);
    if (!c) return <Page><div className="empty">{err ?? 'Turning the pages…'}</div></Page>;
    const p = c.player;
    const sprite = teamRoster({ race: c.race, colour: c.colour, awayColour: c.awayColour, players: [p] } as unknown as Team).players[0]!.sprite;
    return (
        <Page>
            <a className="link back" {...link(`/teams/${c.teamId}`)}>← {c.team}</a>
            <section className={`card parchment player-card ${c.status}`}>
                <div className="pc-top">
                    <Sprite sprite={sprite} colour={c.colour} height={84} />
                    <div className="grow">
                        <h1 className="card-h pc-name">{p.name}</h1>
                        <div className="sub">{p.position}, {c.team} · coached by <CoachLink name={c.coach} /></div>
                        {c.status === 'dead' && <div className="pc-fate">Killed{c.killedBy ? ` by ${c.killedBy}` : ''}. Raise a mug.</div>}
                        {c.status === 'gone' && <div className="sub">No longer with the team.</div>}
                        {p.missNext && <span className="skill hurt">Misses the next game</span>}
                        <div className="stat-row">{STAT_KEYS.map(k => <span key={k}><small>{STAT_LABEL[k]}</small>{showStat(k, p[k])}</span>)}</div>
                        <div className="skills">{p.skills.map(s => <span key={s} className={`skill ${p.extra.includes(s) ? 'extra' : ''}`}>{s}</span>)}</div>
                    </div>
                </div>
                <div className="figs">
                    <Figure n={c.games.length} label={c.games.length === 1 ? 'league game' : 'league games'} title="Games in the squad" />
                    <Figure n={c.total.td} label="touchdowns" />
                    <Figure n={c.total.cas} label="casualties" />
                    <Figure n={c.total.kills} label="kills" />
                    <Figure n={c.total.comp} label="completions" />
                    <Figure n={c.total.int} label="interceptions" />
                    {!!p.spp && <Figure n={p.spp} label="SPP" />}
                </div>
                {c.onPitch && <div className="sub">In {c.onPitch.matches} app match{c.onPitch.matches === 1 ? '' : 'es'}: {([[c.onPitch.blocks, 'block', 'blocks'], [c.onPitch.downs, 'man put down', 'men put down'], [c.onPitch.dodges, 'dodge', 'dodges'], [c.onPitch.rushes, 'rush', 'rushes'], [c.onPitch.passes, 'pass', 'passes'], [c.onPitch.fouls, 'foul', 'fouls']] as [number, string, string][]).filter(([n]) => n).map(([n, one, many]) => `${n} ${n === 1 ? one : many}`).join(', ') || 'nothing of note'}.</div>}
                {c.missed > 0 && <div className="sub">Missed {c.missed} game{c.missed === 1 ? '' : 's'} through injury.</div>}
            </section>
            {c.kills.length > 0 && <section className="card parchment"><h2 className="card-h">Killed by his hand</h2>{c.kills.map((k, i) => <a key={i} className="rec-row" {...link(`/games/${k.gameId}`)}><span className="grow"><b>{k.name}</b><span className="sub">{k.team}</span></span></a>)}</section>}
            <section className="card parchment">
                <h2 className="card-h">Game by game</h2>
                {c.games.length === 0 && <div className="sub">No league game yet.</div>}
                {[...c.games].reverse().map(g => (
                    <a key={g.gameId} className="rec-row" {...link(`/games/${g.gameId}`)}>
                        <span className="grow"><b>v {g.opponent}</b> {g.score[0]} – {g.score[1]}
                            <span className="sub">{g.where} · {ago(g.at)}{g.learnt.length ? ` · learnt ${g.learnt.join(', ')}` : ''}{g.hurt ? ` · ${HURT[g.hurt]}` : ''}</span></span>
                        <span className="rec-n">{deeds(g) || '–'}</span>
                    </a>
                ))}
            </section>
        </Page>
    );
}

// ── a new password ──────────────────────────────────────────────────────

export function ResetPage({ token, onSignedIn }: { token: string; onSignedIn: (me: Me) => void }) {
    const [who, setWho] = useState<string | null>(null);
    const [err, setErr] = useState<string | null>(null);
    const [dead, setDead] = useState(false);
    const [password, setPassword] = useState('');
    useEffect(() => { api<Me>('GET', `/api/reset/${token}`).then(r => setWho(r.username), x => { setErr(errText(x)); setDead(true); }); }, [token]);
    return (
        <div className="signin">
            <header><div className="wordmark">Blood Bowl <span>Sevens</span></div></header>
            <form className="card parchment signin-card" onSubmit={e => { e.preventDefault(); setErr(null); api<Me>('POST', `/api/reset/${token}`, { password }).then(me => { onSignedIn(me); go(coachPath(me.username)); }, x => setErr(errText(x))); }}>
                <h2 className="card-h">A new password{who ? ` for ${who}` : ''}</h2>
                {!dead && <>
                    <input type="text" autoComplete="username" value={who ?? ''} readOnly hidden />
                    <label className="field"><span>Password (at least 8 characters)</span><input type="password" autoComplete="new-password" minLength={8} required value={password} onChange={e => setPassword(e.target.value)} /></label>
                </>}
                {err && <div className="warn">{err}</div>}
                {dead ? <a className="btn sec wide" {...link('/')}>To the gates</a> : <button className="btn pri wide" disabled={!who}>Set it and come in</button>}
            </form>
        </div>
    );
}
