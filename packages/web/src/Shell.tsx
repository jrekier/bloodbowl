// The frame around the non-match pages: the top bar, sign-in, and small shared bits.

import type { Me, RGB, SpriteRef } from '@bb/shared';
import { useEffect, useState, type ReactNode } from 'react';
import { api, ApiError } from './api';
import { link } from './nav';
import { spriteUrl, useSpritesReady } from './sprites';
import { LOGOS } from './kits';
import { openRules } from './Rules';

type Here = 'home' | 'teams' | 'leagues' | 'practice' | 'credits' | 'game' | 'coach';

/** How many things wait on me: asked again on each page change and every minute (Home has it live). */
export function useTodoCount(me: Me | null | undefined, path: string) {
    const [n, setN] = useState(0);
    useEffect(() => {
        if (!me) { setN(0); return; }
        let stop = false;
        const ask = () => api<{ todo: unknown[] }>('GET', '/api/todo').then(r => { if (!stop) setN(r.todo.length); }, () => {});
        ask();
        const t = window.setInterval(() => { if (document.visibilityState === 'visible') ask(); }, 60_000);
        return () => { stop = true; window.clearInterval(t); };
    }, [me, path]);
    return n;
}

const TAB_ICON: Record<'home' | 'teams' | 'leagues' | 'practice' | 'rules', string> = {
    home: 'M3 11.5 12 4l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
    teams: 'M12 2.5 4.5 5.5v5.7c0 4.6 3.2 8.9 7.5 10.3 4.3-1.4 7.5-5.7 7.5-10.3V5.5zm0 3.2 4.5 1.8v3.7c0 3-1.8 5.9-4.5 7.2z',
    leagues: 'M7 3h10v2h3.5v2.5A4.5 4.5 0 0 1 16.4 12a5 5 0 0 1-3.4 3v3h3.5v3h-9v-3H11v-3a5 5 0 0 1-3.4-3A4.5 4.5 0 0 1 3.5 7.5V5H7zm-1.5 4v.5A2.5 2.5 0 0 0 7 9.8V7zm13 0H17v2.8a2.5 2.5 0 0 0 1.5-2.3z',
    practice: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 2.8a7.2 7.2 0 1 1 0 14.4 7.2 7.2 0 0 1 0-14.4zM12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm0 2.8a2.2 2.2 0 1 1 0 4.4 2.2 2.2 0 0 1 0-4.4z',
    rules: 'M5 4a2 2 0 0 1 2-2h12v16H7.5a1 1 0 0 0 0 2H19v2H7a2 2 0 0 1-2-2zm4 2v2h7V6z',
};
const TabIcon = ({ k }: { k: keyof typeof TAB_ICON }) => <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d={TAB_ICON[k]} fill="currentColor" fillRule="evenodd" /></svg>;

/**
 * The top bar, and on a phone a tab bar along the bottom (Home with a count of what waits on me, Teams, Leagues,
 * Practice, Rules). Signed out, only Practice and Rules are left. The tab bar steps aside on a game page.
 */
export function TopBar({ me, onSignOut, here, todo = 0 }: { me: Me | null; onSignOut: () => void; here: Here; todo?: number }) {
    const badge = todo > 0 ? <span className="tb-badge" aria-label={`${todo} waiting on thee`}>{todo > 9 ? '9+' : todo}</span> : null;
    return (
        <>
            <header className="topbar">
                <a className="tb-mark" {...link('/')}>Blood Bowl <span>Sevens</span></a>
                <nav className="tb-nav">
                    {me && <a className={here === 'home' ? 'on' : ''} {...link('/')}>Home{badge}</a>}
                    {me && <a className={here === 'teams' ? 'on' : ''} {...link('/teams')}>Teams</a>}
                    {me && <a className={here === 'leagues' ? 'on' : ''} {...link('/leagues')}>Leagues</a>}
                    <a className={here === 'practice' ? 'on' : ''} {...link('/practice')}>Practice</a>
                    <button className="tb-rules" onClick={() => openRules()} title="Look up a rule (?)">Rules</button>
                </nav>
                {me && (
                    <div className="tb-me">
                        <a className="tb-name" {...link(coachPath(me.username))} title="Thy profile">{me.username}</a>
                        <button className="link" onClick={onSignOut}>Sign out</button>
                    </div>
                )}
            </header>
            {me && here !== 'game' && (
                <nav className="tabbar">
                    <a className={here === 'home' ? 'on' : ''} {...link('/')}><TabIcon k="home" />{badge}<span>Home</span></a>
                    <a className={here === 'teams' ? 'on' : ''} {...link('/teams')}><TabIcon k="teams" /><span>Teams</span></a>
                    <a className={here === 'leagues' ? 'on' : ''} {...link('/leagues')}><TabIcon k="leagues" /><span>Leagues</span></a>
                    <a className={here === 'practice' ? 'on' : ''} {...link('/practice')}><TabIcon k="practice" /><span>Practice</span></a>
                    <button onClick={() => openRules()}><TabIcon k="rules" /><span>Rules</span></button>
                </nav>
            )}
        </>
    );
}

export const coachPath = (name: string) => `/coaches/${encodeURIComponent(name)}`;
/** A coach's name, leading to his profile. */
export const CoachLink = ({ name, children }: { name: string; children?: ReactNode }) => <a className="name-link" {...link(coachPath(name))}>{children ?? name}</a>;

export function Page({ children, wide }: { children: ReactNode; wide?: boolean }) {
    return (
        <main className={`page ${wide ? 'wide' : ''}`}>
            {children}
            <footer className="page-foot">An unofficial fan project, not endorsed by Games Workshop. <a {...link('/credits')}>Credits</a></footer>
        </main>
    );
}

export function Logo({ race, size = 28 }: { race: string; size?: number }) {
    return LOGOS[race] ? <img className="race-logo" src={LOGOS[race]} alt="" width={size} height={size} /> : null;
}

/** A player's sprite in his team's kit. */
export function Sprite({ sprite, colour, height = 34 }: { sprite: SpriteRef; colour: RGB; height?: number }) {
    useSpritesReady();
    const url = spriteUrl(sprite, colour);
    return <span className="sprite-box" style={{ height }}>{url && <img className="px" src={url} alt="" style={{ height: height * Math.max(sprite.base.h, sprite.armour.h) / 30 }} />}</span>;
}

export function SignIn({ onSignedIn }: { onSignedIn: (me: Me) => void }) {
    const [mode, setMode] = useState<'in' | 'up'>('in');
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const [err, setErr] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [invite, setInvite] = useState('');
    const [needInvite, setNeedInvite] = useState(false);
    useEffect(() => { api<{ invite: boolean }>('GET', '/api/config').then(c => setNeedInvite(c.invite), () => {}); }, []);
    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        setBusy(true); setErr(null);
        try {
            onSignedIn(await api<Me>('POST', mode === 'in' ? '/api/auth/login' : '/api/auth/register', { username: username.trim(), password, ...(mode === 'up' && needInvite ? { invite } : {}) }));
        } catch (x) {
            setErr(x instanceof ApiError ? x.message : 'Something went wrong.');
        } finally { setBusy(false); }
    };
    return (
        <div className="signin">
            <header>
                <div className="wordmark">Blood Bowl <span>Sevens</span></div>
                <div className="sub">Seven brutes a side, one spiky ball, no mercy.</div>
            </header>
            <form className="card parchment signin-card" onSubmit={submit}>
                <div className="seg">
                    <button type="button" className={mode === 'in' ? 'on' : ''} onClick={() => setMode('in')}>Sign in</button>
                    <button type="button" className={mode === 'up' ? 'on' : ''} onClick={() => setMode('up')}>Join the league</button>
                </div>
                <label className="field">
                    <span>Coach name</span>
                    <input autoComplete="username" value={username} onChange={e => setUsername(e.target.value)} maxLength={20} required />
                </label>
                <label className="field">
                    <span>Password</span>
                    <input type="password" autoComplete={mode === 'in' ? 'current-password' : 'new-password'} value={password} onChange={e => setPassword(e.target.value)} minLength={mode === 'up' ? 8 : undefined} required />
                </label>
                {mode === 'up' && needInvite && (
                    <label className="field">
                        <span>Secret word</span>
                        <input value={invite} onChange={e => setInvite(e.target.value)} autoCapitalize="off" required />
                    </label>
                )}
                {mode === 'up' && <div className="note">{needInvite ? 'The league is by invitation: ask the commissioner for the secret word. ' : ''}3 to 20 letters for the name, at least 8 characters for the password.</div>}
                {err && <div className="warn">{err}</div>}
                <button className="btn pri wide" disabled={busy}>{busy ? '…' : mode === 'in' ? 'Enter the stadium' : 'Join the league'}</button>
            </form>
            <a className="fine practice-link" {...link('/practice')}>Or practise on this device without an account</a>
            <footer className="page-foot">An unofficial fan project, not endorsed by Games Workshop. <a {...link('/credits')}>Credits</a></footer>
        </div>
    );
}

export const ago = (t: number) => {
    const s = Math.max(0, (Date.now() - t) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.floor(s / 60)} min ago`;
    if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
    return `${Math.floor(s / 86400)} d ago`;
};
