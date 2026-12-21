// The lobby: matches waiting on you, open challenges, who's in the tavern, chat,
// and games in progress to watch. Kept live over the lobby WebSocket.

import { nameFit } from './decor';
import { gp, raceName, type Me, type MatchSummary } from '@bb/shared';
import { TeamChooser, type Choice } from './TeamChooser';
import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from './api';
import { useLobby } from './lobbyState';
import { go, link } from './nav';
import { ago, Logo, Page } from './Shell';
import type { TeamView } from './Teams';

export function Lobby({ me }: { me: Me }) {
    const { state, chat, offline, say } = useLobby();
    const [teams, setTeams] = useState<TeamView[] | null>(null);
    const [err, setErr] = useState<string | null>(null);
    useEffect(() => { api<{ teams: TeamView[] }>('GET', '/api/teams').then(r => setTeams(r.teams.filter(t => !t.team.retired)), () => setTeams([])); }, []);

    const meL = me.username.toLowerCase();
    const isMe = (u: string | null) => !!u && u.toLowerCase() === meL;
    const mine = state?.mine ?? [];
    const yourMove = mine.filter(m => m.status === 'live' && isMe(m.awaiting));
    const waiting = mine.filter(m => m.status === 'live' && !isMe(m.awaiting));
    const finished = mine.filter(m => m.status === 'over').slice(0, 5);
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
                        <h2 className="section-h">Thy move</h2>
                        {yourMove.length === 0 && <div className="empty">No match awaits thee. Throw down a challenge, or take one up.</div>}
                        {yourMove.map(m => <MatchCard key={m.id} m={m} me={meL} cta="Play" hot />)}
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
                                        <div className="sub">{c.ruleset === 'bb11' ? <b>Classic · </b> : null}{raceName(c.race)} · TV {gp(c.tv)} · {isMe(c.coach) ? 'thy challenge' : `coached by ${c.coach}`} · {ago(c.created)}</div>
                                    </div>
                                    {isMe(c.coach)
                                        ? <button className="btn sec small" onClick={() => api('DELETE', `/api/challenges/${c.id}`).catch(fail)}>Withdraw</button>
                                        : <Accept id={c.id} teams={teams} onError={fail} />}
                                </div>
                            ))}
                        </div>
                    </section>

                    {(waiting.length > 0 || finished.length > 0) && (
                        <section className="section">
                            <h2 className="section-h">Thy other matches</h2>
                            {waiting.map(m => <MatchCard key={m.id} m={m} me={meL} cta="Open" />)}
                            {finished.map(m => <MatchCard key={m.id} m={m} me={meL} cta="Review" />)}
                        </section>
                    )}
                </div>

                <aside className="lobby-side">
                    <section className="section">
                        <h2 className="section-h">In the tavern</h2>
                        <div className="tavern">
                            {(state?.online ?? []).map(o => (
                                <span key={o.username} className={`coach ${o.playing ? 'playing' : ''}`} title={o.playing ? 'In a match' : 'In the lobby'}>
                                    <i />{o.username}{isMe(o.username) ? ' (thee)' : ''}
                                </span>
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
        <a className={`match-card card parchment ${hot ? 'hot' : ''}`} {...link(`/m/${m.id}`)}>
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
            <button className="btn pri small" disabled={!id} onClick={() => api('POST', '/api/challenges', { teamId: id, ruleset }).catch(onError)}>Throw down a challenge</button>
        </div>
    );
}

function Accept({ id, teams, onError }: { id: string; teams: TeamView[] | null; onError: (x: unknown) => void }) {
    const [open, setOpen] = useState(false);
    const ready = (teams ?? []).filter(t => t.team.players.length > 0);
    const [pick, setPick] = useState('');
    const team = ready.some(t => t.team.id === pick) ? pick : ready[0]?.team.id ?? '';
    const [busy, setBusy] = useState(false);
    if (!open) return <button className="btn pri small" onClick={() => setOpen(true)}>Accept</button>;
    if (ready.length === 0) return <a className="btn sec small" {...link('/teams/new')}>Raise a team first</a>;
    return (
        <div className="accept">
            <TeamSelect teams={ready} value={team} onChange={setPick} />
            <button className="btn pri small" disabled={busy} onClick={async () => {
                setBusy(true);
                try { const r = await api<{ matchId: string }>('POST', `/api/challenges/${id}/accept`, { teamId: team }); go(`/m/${r.matchId}`); }
                catch (x) { onError(x); setBusy(false); }
            }}>To the pitch!</button>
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
