// Home: everything waiting on you (from every league, friendly and match), your games, the open challenges,
// who's in the tavern, chat, and games in progress to watch. Kept live over the lobby WebSocket.

import { nameFit } from './decor';
import { gp, raceName, type LobbyState as LobbyStateT, type Me, type MatchSummary, type Todo } from '@bb/shared';
import { TeamChooser, type Choice } from './TeamChooser';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, ApiError } from './api';
import { useLobby } from './lobbyState';
import { go, link } from './nav';
import { ago, coachPath, Logo, Page } from './Shell';
import type { TeamView } from './Teams';

export function Lobby({ me }: { me: Me }) {
    const { state, chat, offline, say } = useLobby();
    const [teams, setTeams] = useState<TeamView[] | null>(null);
    const [err, setErr] = useState<string | null>(null);
    useEffect(() => { api<{ teams: TeamView[] }>('GET', '/api/teams').then(r => setTeams(r.teams.filter(t => !t.team.retired)), () => setTeams([])); }, []);

    const meL = me.username.toLowerCase();
    const isMe = (u: string | null) => !!u && u.toLowerCase() === meL;
    const mine = state?.mine ?? [];
    const todo = state?.todo ?? [];
    const busy = new Set(todo.map(t => t.href));
    // my games not already on the to-do list: matches waiting on the other coach, friendlies, the last few finished
    const games: { at: number; node: ReactNode }[] = [
        ...mine.filter(m => !busy.has(`/m/${m.id}`) && (m.status === 'live' || mine.filter(x => x.status === 'over').indexOf(m) < 5))
            .map(m => ({ at: m.updated, node: <MatchCard key={m.id} m={m} me={meL} cta={m.status === 'live' ? 'Open' : 'Replay'} /> })),
        ...(state?.friendlies ?? []).filter(f => !busy.has(`/games/${f.id}`)).map(f => ({ at: f.updated, node: <FriendlyCard key={f.id} f={f} me={meL} /> })),
    ].sort((a, b) => b.at - a.at);
    const watch = (state?.live ?? []).filter(m => !isMe(m.home.coach) && !isMe(m.away.coach));
    const challenges = state?.challenges ?? [];
    const usedTeams = new Set(challenges.filter(c => isMe(c.coach)).map(c => c.teamId));

    const fail = (x: unknown) => { setErr(x instanceof ApiError ? x.message : 'Something went wrong.'); window.setTimeout(() => setErr(null), 4000); };

    return (
        <Page wide>
            {offline && <div className="conn-banner">The raven is lost. Sending another…</div>}
            {err && <div className="conn-banner err">{err}</div>}
            <div className="lobby">
                <div className="lobby-main">
                    <section className="section">
                        <h2 className="section-h">Waiting on thee{todo.length > 0 && <span className="todo-count">{todo.length}</span>}</h2>
                        {state && todo.length === 0 && <div className="empty">Nothing waits on thee. Throw down a challenge, or take one up.</div>}
                        <div className="todo-list">{todo.map(t => <TodoRow key={t.kind + t.href} t={t} />)}</div>
                    </section>

                    <section className="section">
                        <h2 className="section-h">Challenges</h2>
                        <ThrowDown teams={teams} used={usedTeams} onError={fail} />
                        <div className="chal-list">
                            {challenges.length === 0 && <div className="empty">No challenge on the board.</div>}
                            {challenges.map(c => (
                                <div key={c.id} className="chal card parchment">
                                    <Logo race={c.race} size={34} />
                                    <div className="grow">
                                        <div className="chal-team">{c.team}</div>
                                        <div className="sub">{c.ruleset === 'bb11' ? <b>Classic · </b> : null}{c.mode === 'table' ? <b>On the table · </b> : null}{raceName(c.race)} · TV {gp(c.tv)} · {isMe(c.coach) ? 'thy challenge' : `coached by ${c.coach}`} · {ago(c.created)}</div>
                                    </div>
                                    {isMe(c.coach)
                                        ? <span className="chal-mine">{c.mode === 'table' && <Accept id={c.id} teams={(teams ?? []).filter(t => t.team.id !== c.teamId)} onError={fail} table label="Play it with another of mine" />}<button className="btn sec small" onClick={() => api('DELETE', `/api/challenges/${c.id}`).catch(fail)}>Withdraw</button></span>
                                        : <Accept id={c.id} teams={teams} onError={fail} table={c.mode === 'table'} />}
                                </div>
                            ))}
                        </div>
                    </section>

                    {games.length > 0 && (
                        <section className="section">
                            <h2 className="section-h">Thy games</h2>
                            {games.map(x => x.node)}
                        </section>
                    )}
                </div>

                <aside className="lobby-side">
                    <a className="practice-card card parchment" {...link('/practice')}>
                        <b>Practice</b>
                        <span className="sub">Against the computer, or two coaches on one screen. Nothing is recorded.</span>
                    </a>
                    <section className="section">
                        <h2 className="section-h">In the tavern</h2>
                        <div className="tavern">
                            {(state?.online ?? []).map(o => (
                                <a key={o.username} {...link(coachPath(o.username))} className={`coach ${o.playing ? 'playing' : ''}`} title={o.playing ? 'In a match' : 'In the lobby'}>
                                    <i />{o.username}{isMe(o.username) ? ' (thee)' : ''}
                                </a>
                            ))}
                        </div>
                        <Chat lines={chat} me={meL} onSay={say} />
                    </section>

                    <section className="section">
                        <h2 className="section-h">Games in progress</h2>
                        {watch.length === 0 && <div className="empty">Nobody else is playing right now.</div>}
                        {watch.map(m => <MatchCard key={m.id} m={m} me={meL} cta="Watch" />)}
                    </section>
                </aside>
            </div>
        </Page>
    );
}

const TODO_CTA: Record<Todo['kind'], string> = {
    move: 'Play', prep: 'Choose', table: 'Resume', postgame: 'Finish', agree: 'Agree', confirm: 'Confirm', dispute: 'Settle', answer: 'Answer', fixture: 'Arrange', approve: 'See',
};

function TodoRow({ t }: { t: Todo }) {
    return (
        <a className={`todo card parchment k-${t.kind}`} {...link(t.href)}>
            <span className="todo-logos">{t.races.map((r, i) => <Logo key={i} race={r} size={t.races.length > 1 ? 24 : 30} />)}</span>
            <span className="todo-text">
                <b className="todo-title">{t.title}</b>
                <span className="todo-detail">{t.detail}</span>
                <span className="todo-where">{t.where} · {ago(t.at)}</span>
            </span>
            <span className="btn pri small">{TODO_CTA[t.kind]}</span>
        </a>
    );
}

type Friendly = NonNullable<LobbyStateT['friendlies']>[number];
function FriendlyCard({ f, me }: { f: Friendly; me: string }) {
    return (
        <a className="match-card card parchment" {...link(`/games/${f.id}`)}>
            {(['home', 'away'] as const).map((x, i) => (
                <Fragment key={x}>
                    {i === 1 && <div className="mc-mid"><div className="mc-score">{f.score[0]} – {f.score[1]}</div><div className="mc-when">Friendly</div></div>}
                    <div className="mc-side"><Logo race={f[x].race} size={26} /><div style={{ minWidth: 0 }}><div className={'mc-team' + nameFit(f[x].team)}>{f[x].team}</div><div className="mc-coach">{f[x].coach.toLowerCase() === me ? 'thee' : f[x].coach}</div></div></div>
                </Fragment>
            ))}
            <div className="mc-foot">
                <span className="sub">{f.status === 'live' ? 'On the table' : f.status === 'confirmed' ? 'Played' : 'Result sent'} · {ago(f.updated)}</span>
                <span className="btn sec small">{f.status === 'live' ? 'Open' : 'Review'}</span>
            </div>
        </a>
    );
}

function MatchCard({ m, me, cta, hot }: { m: MatchSummary; me: string; cta: string; hot?: boolean }) {
    const side = (s: MatchSummary['home']) => (
        <div className="mc-side">
            <Logo race={s.race} size={26} />
            <div style={{ minWidth: 0 }}>
                <div className={'mc-team' + nameFit(s.team)}>{s.team}</div>
                <div className="mc-coach">{s.coach?.toLowerCase() === me ? 'thee' : s.coach ?? '—'}</div>
            </div>
        </div>
    );
    const when = m.status === 'over' ? (m.conceded ? `${m[m.conceded].team} conceded` : 'Full time') : m.turn === 0 ? 'Before kick-off' : m.half === 3 ? `Extra time · turn ${m.turn}` : `Half ${m.half} · turn ${m.turn}`;
    return (
        <a className={`match-card card parchment ${hot ? 'hot' : ''}`} {...link(`/m/${m.id}${m.status === 'over' ? '/replay' : ''}`)}>
            {side(m.home)}
            <div className="mc-mid">
                <div className="mc-score">{m.score[0]} – {m.score[1]}</div>
                <div className="mc-when">{when}</div>
            </div>
            {side(m.away)}
            <div className="mc-foot">
                <span className="sub">{m.status === 'over' ? `Ended ${ago(m.updated)}` : m.awaiting ? `Waiting on ${m.awaiting.toLowerCase() === me ? 'thee' : m.awaiting} · ${ago(m.updated)}` : ago(m.updated)}</span>
                <span className={`btn ${hot ? 'pri' : 'sec'} small`}>{cta}</span>
            </div>
        </a>
    );
}

function TeamSelect({ teams, value, onChange, used }: { teams: TeamView[]; value: string; onChange: (id: string) => void; used?: Set<string> }) {
    const choices: Choice[] = teams.map(t => ({
        id: t.team.id, name: t.team.name, race: t.team.race, raceLabel: raceName(t.team.race), colour: t.team.colour, group: 'own',
        meta: `TV ${gp(t.tv)}`,
        disabled: used?.has(t.team.id) ? 'already challenging' : t.team.players.length === 0 ? 'no players' : undefined,
    }));
    return <TeamChooser label="Thy team" choices={choices} value={value} onChange={onChange} />;
}

function ThrowDown({ teams, used, onError }: { teams: TeamView[] | null; used: Set<string>; onError: (x: unknown) => void }) {
    const ready = (teams ?? []).filter(t => t.team.players.length > 0 && !used.has(t.team.id));
    const [pick, setPick] = useState('');
    const [ruleset, setRuleset] = useState<'bb7' | 'bb11'>('bb7');
    const [mode, setMode] = useState<'app' | 'table'>('app');
    const id = ready.some(t => t.team.id === pick) ? pick : ready[0]?.team.id ?? '';
    if (!teams) return null;
    if (teams.length === 0) return <div className="throwdown card parchment"><div className="sub grow">Thou hast no team yet.</div><a className="btn pri small" {...link('/teams/new')}>Raise a team</a></div>;
    return (
        <div className="throwdown card parchment">
            <TeamSelect teams={teams} value={id} onChange={setPick} used={used} />
            <select className="select format" value={ruleset} onChange={e => setRuleset(e.target.value as 'bb7' | 'bb11')} aria-label="Format">
                <option value="bb7">Sevens</option>
                <option value="bb11">Classic (11)</option>
            </select>
            <select className="select format" value={mode} onChange={e => setMode(e.target.value as 'app' | 'table')} aria-label="Where">
                <option value="app">In the app</option>
                <option value="table">On the table</option>
            </select>
            <button className="btn pri small" disabled={!id} onClick={() => api('POST', '/api/challenges', { teamId: id, ruleset, mode }).catch(onError)}>Throw down a challenge</button>
        </div>
    );
}

function Accept({ id, teams, onError, table, label }: { id: string; teams: TeamView[] | null; onError: (x: unknown) => void; table?: boolean; label?: string }) {
    const [open, setOpen] = useState(false);
    const ready = (teams ?? []).filter(t => t.team.players.length > 0);
    const [pick, setPick] = useState('');
    const team = ready.some(t => t.team.id === pick) ? pick : ready[0]?.team.id ?? '';
    const [busy, setBusy] = useState(false);
    if (!open) return <button className={`btn ${label ? 'sec' : 'pri'} small`} onClick={() => setOpen(true)}>{label ?? 'Accept'}</button>;
    if (ready.length === 0) return <a className="btn sec small" {...link('/teams/new')}>Raise a team first</a>;
    return (
        <div className="accept">
            <TeamSelect teams={ready} value={team} onChange={setPick} />
            <button className="btn pri small" disabled={busy} onClick={async () => {
                setBusy(true);
                // on the table: a friendly with the companion; in the app: the match
                try { const r = await api<{ matchId?: string; gameId?: string }>('POST', `/api/challenges/${id}/accept`, { teamId: team }); go(r.gameId ? `/games/${r.gameId}` : `/m/${r.matchId}`); }
                catch (x) { onError(x); setBusy(false); }
            }}>{table ? 'To the table!' : 'To the pitch!'}</button>
            <button className="link" onClick={() => setOpen(false)}>Cancel</button>
        </div>
    );
}

function Chat({ lines, me, onSay }: { lines: { id: number; user: string; text: string; at: number }[]; me: string; onSay: (t: string) => void }) {
    const [text, setText] = useState('');
    const box = useRef<HTMLDivElement>(null);
    useEffect(() => { box.current?.scrollTo(0, box.current.scrollHeight); }, [lines.length]);
    return (
        <div className="chat card parchment">
            <div className="chat-lines" ref={box}>
                {lines.length === 0 && <div className="empty">The tavern is quiet. Say something rude.</div>}
                {lines.map(l => (
                    <div key={l.id} className="chat-line"><b className={l.user.toLowerCase() === me ? 'me' : ''}>{l.user}</b> {l.text}</div>
                ))}
            </div>
            <form className="chat-say" onSubmit={e => { e.preventDefault(); if (text.trim()) { onSay(text.trim()); setText(''); } }}>
                <input value={text} onChange={e => setText(e.target.value)} placeholder="Speak, coach…" maxLength={500} />
                <button className="btn sec small">Say</button>
            </form>
        </div>
    );
}
