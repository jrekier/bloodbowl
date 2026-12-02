import { useEffect, useState } from 'react';
import type { Coach } from '@bb/rules';
import type { CreateMatchResponse } from '@bb/shared';
import { useHotseat } from './hotseat';
import { Match } from './Match';
import { useOnline } from './online';
import { css, LOGOS, ROSTERS } from './teams';

function usePath() {
    const [path, setPath] = useState(location.pathname + location.search);
    useEffect(() => {
        const f = () => setPath(location.pathname + location.search);
        addEventListener('popstate', f);
        return () => removeEventListener('popstate', f);
    }, []);
    return path;
}
const go = (to: string) => { history.pushState(null, '', to); dispatchEvent(new PopStateEvent('popstate')); };

export function App() {
    const path = usePath();
    const m = path.match(/^\/m\/([\w-]+)/);
    if (m) return <OnlineMatch id={m[1]!} token={new URLSearchParams(location.search).get('t')} />;
    return <Local />;
}

function Local() {
    const hs = useHotseat();
    const [invite, setInvite] = useState<{ id: string; tokens: Record<Coach, string>; home: string; away: string } | null>(null);
    if (invite) return <Invite {...invite} />;
    if (hs.game) return <Match hs={hs} />;
    return <NewMatch onStart={hs.start} onOnline={setInvite} />;
}

function OnlineMatch({ id, token }: { id: string; token: string | null }) {
    const r = useOnline(id, token);
    if (r.status === 'missing') return <div className="center-msg"><div className="h">No such match</div><button className="btn sec" onClick={() => go('/')}>Back</button></div>;
    if (!r.game) return <div className="center-msg"><div className="h">Connecting…</div></div>;
    return (
        <>
            {r.status === 'offline' && <div className="conn-banner">Reconnecting…</div>}
            {r.error && <div className="conn-banner err">{r.error}</div>}
            <Match hs={r} seat={r.seat === 'spectator' ? 'spectator' : r.seat} />
        </>
    );
}

function Invite({ id, tokens, home, away }: { id: string; tokens: Record<Coach, string>; home: string; away: string }) {
    const link = (c: Coach) => `${location.origin}/m/${id}?t=${tokens[c]}`;
    const [copied, setCopied] = useState(false);
    const name = (k: string) => ROSTERS.find(r => r.key === k)!.name;
    return (
        <div className="newmatch">
            <header><div className="wordmark">MATCH READY<span>.</span></div><div className="sub">{name(home)} (you) v {name(away)}</div></header>
            <div className="card invite">
                <div className="pick-h">SEND THIS TO YOUR OPPONENT</div>
                <div className="linkbox">{link('away')}</div>
                <button className="btn sec" onClick={async () => { try { await navigator.clipboard.writeText(link('away')); setCopied(true); } catch { /* ignore */ } }}>{copied ? 'Copied' : 'Copy link'}</button>
                {typeof navigator.share === 'function' && <button className="btn sec" onClick={() => navigator.share({ title: 'Blood Bowl', text: `Play me: ${name(home)} v ${name(away)}`, url: link('away') }).catch(() => {})}>Share…</button>}
                <div className="sub">Your own link (keep it to come back to the match from any device):</div>
                <div className="linkbox mine">{link('home')}</div>
            </div>
            <button className="btn pri wide" onClick={() => go(`/m/${id}?t=${tokens.home}`)}>Go to the match</button>
        </div>
    );
}

function NewMatch({ onStart, onOnline }: { onStart: (home: string, away: string) => void; onOnline: (i: { id: string; tokens: Record<Coach, string>; home: string; away: string }) => void }) {
    const [home, setHome] = useState('humans');
    const [away, setAway] = useState('orcs');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    const online = async () => {
        setBusy(true); setErr(null);
        try {
            const r = await fetch('/api/matches', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ home, away }) });
            if (!r.ok) throw new Error(await r.text());
            const j = await r.json() as CreateMatchResponse;
            onOnline({ ...j, home, away });
        } catch {
            setErr('Could not reach the match server.');
        } finally { setBusy(false); }
    };
    const picker = (label: string, value: string, set: (k: string) => void, other: string) => (
        <section className="pick">
            <div className="pick-h">{label}</div>
            <div className="pick-grid">
                {ROSTERS.map(r => (
                    <button key={r.key} className={`pick-team ${value === r.key ? 'on' : ''}`} disabled={r.key === other}
                            style={value === r.key ? { borderColor: css(r.colour), boxShadow: `inset 0 3px 0 ${css(r.colour)}` } : undefined}
                            onClick={() => set(r.key)}>
                        <img src={LOGOS[r.key]} alt="" />
                        <span className="pick-name">{r.name}</span>
                        <span className="pick-race">{r.race === 'imperialnobility' ? 'Imperial Nobility' : r.race[0]!.toUpperCase() + r.race.slice(1)}</span>
                    </button>
                ))}
            </div>
        </section>
    );
    return (
        <div className="newmatch">
            <header><div className="wordmark">BLOOD BOWL<span>.</span></div><div className="sub">BB7 · pick two teams</div></header>
            {picker('HOME — YOU', home, setHome, away)}
            {picker('AWAY', away, setAway, home)}
            <div className="btns two">
                <button className="btn sec" onClick={() => onStart(home, away)}>Both on this device</button>
                <button className="btn pri" disabled={busy} onClick={online}>{busy ? 'Creating…' : 'Play a friend online'}</button>
            </div>
            {err && <div className="warn">{err}</div>}
            <p className="fine">Full BB7 match: coin toss, set-up, kick-off table, passing, hand-offs, fouls, Throw Team-Mate and every skill on these rosters. Team special rules (Brawlin' Brutes, Team Captain, Bribery and Corruption) are not in yet.</p>
        </div>
    );
}
