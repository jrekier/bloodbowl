// Playing in a league, wherever one happens to be: thy next game on the league's front page, and a challenge from
// another team's page. Both send the same challenge.

import { raceName, type GameMode, type LeagueTeam, type LeagueView, type TeamPlay } from '@bb/shared';
import { useState } from 'react';
import { api, ApiError } from './api';
import { Pennant } from './Fixtures';
import { go, link } from './nav';

export interface Challengee { teamId: string; name: string; bot?: boolean }

/** Where to play and a word with it. Against the computer there is nothing to ask: in the app, and at once. */
export function ChallengeForm({ to, from, onSend, onCancel }: {
    to: Challengee; from: { teamId: string; name: string }[]; onSend: (from: string, mode: GameMode, note: string) => Promise<void>; onCancel: () => void;
}) {
    const [who, setWho] = useState(from[0]?.teamId ?? '');
    const [mode, setMode] = useState<GameMode>('app');
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState(false);
    return (
        <div className="challenge-form">
            {from.length > 1 && <label className="field"><span>With</span><select className="select" value={who} onChange={e => setWho(e.target.value)}>{from.map(m => <option key={m.teamId} value={m.teamId}>{m.name}</option>)}</select></label>}
            {to.bot ? <div className="sub">The computer accepts at once, and the game begins.</div> : <>
                <div className="seg">
                    <button className={mode === 'app' ? 'on' : ''} onClick={() => setMode('app')}>In the app</button>
                    <button className={mode === 'table' ? 'on' : ''} onClick={() => setMode('table')}>On the table</button>
                </div>
                <label className="field"><span>A word to the other coach (optional)</span><input value={note} onChange={e => setNote(e.target.value)} maxLength={200} placeholder="Thursday at the Griffon?" /></label>
            </>}
            <div className="btns two">
                <button className="btn sec" onClick={onCancel}>Cancel</button>
                <button className="btn pri" disabled={!who || busy} onClick={async () => { setBusy(true); await onSend(who, to.bot ? 'app' : mode, note.trim()); setBusy(false); }}>{to.bot ? 'Play' : 'Throw down'}</button>
            </div>
        </div>
    );
}

/**
 * The top of a league's front page: thy games under way, whom to play next (the team met least, or another), and for a
 * commissioner the computers' round.
 */
export function NextGame({ v, me, comm, byId, playing, act }: {
    v: LeagueView; me: string; comm: boolean; byId: Map<string, LeagueTeam>; playing: number;
    act: (method: string, path: string, body?: unknown) => Promise<void>;
}) {
    const [to, setTo] = useState<string | null>(null);
    const [all, setAll] = useState(false);
    const [busy, setBusy] = useState(false);
    const regular = v.league.phase === 'regular';
    const active = v.teams.filter(t => t.status === 'active'), mine = active.filter(t => t.coach.toLowerCase() === me), ids = new Set(mine.map(t => t.teamId));
    const live = v.games.filter(g => g.status !== 'confirmed' && (ids.has(g.home) || ids.has(g.away)));
    const met = (t: string) => v.games.filter(g => (g.home === t && ids.has(g.away)) || (g.away === t && ids.has(g.home))).length;
    const asked = (t: string) => v.challenges.some(c => c.status === 'open' && ((c.from === t && ids.has(c.to)) || (c.to === t && ids.has(c.from)))) || live.some(g => g.home === t || g.away === t);
    const others = regular && mine.length ? active.filter(t => t.coach.toLowerCase() !== me).sort((a, b) => Number(asked(a.teamId)) - Number(asked(b.teamId)) || met(a.teamId) - met(b.teamId)) : [];
    const bots = active.filter(t => t.bot).length;
    const next = others[0], chosen = to ? byId.get(to) : undefined;
    const played = (t: string) => { const n = met(t); return n ? `met ${n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`}` : 'not met yet'; };
    if (comm && regular && mine.length && active.length === 1) return <section className="card parchment next-game"><div className="ng-h">Nobody to play yet</div><div className="sub">Give thy friends the league’s name{v.league.code ? ' and its join code' : ''}, or bring in computer coaches under Settings.</div></section>;
    if (!live.length && !others.length && !(comm && regular && bots > 1)) return null;
    const send = async (to: string, from: string, mode: GameMode, note: string) => { setBusy(true); await act('POST', `/api/leagues/${v.league.id}/challenges`, { from, to, mode, note }); setBusy(false); setTo(null); setAll(false); };
    // against the computer, with one team, there is nothing to ask
    const choose = (t: LeagueTeam) => (t.bot && mine.length === 1 ? void send(t.teamId, mine[0]!.teamId, 'app', '') : setTo(t.teamId));
    const row = (t: LeagueTeam, main: boolean) => (
        <div key={t.teamId} className="ng-row">
            <Pennant t={t} />
            <span className="grow"><a className="ng-name" {...link(`/teams/${t.teamId}`)}>{t.name}</a><span className="sub">{raceName(t.race)} · {t.coach}{t.bot ? ' (computer)' : ''} · {played(t.teamId)}</span></span>
            {asked(t.teamId) ? <span className="sub">under way</span> : <button className={`btn ${main ? 'pri' : 'sec'} small`} disabled={busy} onClick={() => choose(t)}>{t.bot ? 'Play' : 'Challenge'}</button>}
        </div>
    );
    return (
        <section className="card parchment next-game">
            {live.map(g => {
                const o = byId.get(ids.has(g.home) ? g.away : g.home), us = ids.has(g.home) ? 0 : 1;
                return (
                    <div key={g.id} className="ng-row">
                        {o && <Pennant t={o} />}
                        <span className="grow"><b className="ng-name">Thy game v {o?.name ?? '?'}</b><span className="sub">{g.score[us]} – {g.score[1 - us]} · {g.mode === 'app' ? 'in the app' : 'on the table'}{g.status === 'live' ? '' : ` · ${g.status}`}</span></span>
                        <a className="btn pri small" {...link(`/games/${g.id}`)}>{g.status === 'live' ? 'Go on' : 'Open'}</a>
                    </div>
                );
            })}
            {chosen ? (
                <div><b className="ng-name">{chosen.bot ? 'Play' : 'Challenge'} {chosen.name}</b>
                    <ChallengeForm key={chosen.teamId} to={chosen} from={mine} onCancel={() => setTo(null)} onSend={(from, mode, note) => send(chosen.teamId, from, mode, note)} />
                </div>
            ) : next && <>
                {!live.length && !all && <div className="ng-h">Thy next game</div>}
                {all ? others.map(t => row(t, false)) : !live.length && row(next, true)}
                {(others.length > 1 || live.length > 0) && <button className="link" onClick={() => setAll(!all)}>{all ? 'Fewer' : live.length ? 'Start another game' : 'Play someone else'}</button>}
            </>}
            {comm && regular && bots > 1 && (
                <div className="ng-round">
                    <span className="grow sub">{playing ? `${playing} game${playing === 1 ? '' : 's'} between computers going on: the results come in by themselves.` : 'The computers can play each other meanwhile.'}</span>
                    {!playing && <button className="btn sec small" disabled={busy} onClick={async () => { setBusy(true); await act('POST', `/api/leagues/${v.league.id}/bots/round`); setBusy(false); }}>Let them play a round</button>}
                </div>
            )}
        </section>
    );
}

/** On another coach's team page: challenge it, in a league it shares with one of mine. */
export function ChallengeTeam({ teamId, name, play, me }: { teamId: string; name: string; play: TeamPlay; me: string }) {
    const [open, setOpen] = useState<string | null>(null);
    const [err, setErr] = useState<string | null>(null);
    const ways = play.leagues.map(l => ({ id: l.id, name: l.name, from: l.opponents.filter(o => o.coach.toLowerCase() === me.toLowerCase()) })).filter(l => l.from.length);
    if (!ways.length) return null;
    const w = ways.find(x => x.id === open);
    const send = async (league: string, from: string, mode: GameMode, note: string) => {
        setErr(null);
        try { const r = await api<{ gameId?: string }>('POST', `/api/leagues/${league}/challenges`, { from, to: teamId, mode, note }); go(r.gameId ? `/games/${r.gameId}` : `/leagues/${league}?tab=games`); }
        catch (x) { setErr(x instanceof ApiError ? x.message : 'Something went wrong.'); }
    };
    return (
        <section className="card parchment next-game">
            {err && <div className="warn">{err}</div>}
            {w ? <div><b className="ng-name">{play.bot ? 'Play' : 'Challenge'} {name} in {w.name}</b>
                <ChallengeForm to={{ teamId, name, bot: play.bot }} from={w.from} onCancel={() => setOpen(null)} onSend={(from, mode, note) => send(w.id, from, mode, note)} /></div>
                : ways.map(x => <div key={x.id} className="ng-row"><span className="grow">An opponent in <a className="name-link" {...link(`/leagues/${x.id}`)}>{x.name}</a></span><button className="btn pri small" onClick={() => (play.bot && x.from.length === 1 ? void send(x.id, x.from[0]!.teamId, 'app', '') : setOpen(x.id))}>{play.bot ? 'Play them' : 'Challenge them'}</button></div>)}
        </section>
    );
}
