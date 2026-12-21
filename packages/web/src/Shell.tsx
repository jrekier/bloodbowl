// The frame around the non-match pages: the top bar, sign-in, and small shared bits.

import type { Me, RGB, SpriteRef } from '@bb/shared';
import { useEffect, useState, type ReactNode } from 'react';
import { api, ApiError } from './api';
import { link } from './nav';
import { spriteUrl, useSpritesReady } from './sprites';
import { LOGOS } from './kits';
import { openRules } from './Rules';

export function TopBar({ me, onSignOut, here }: { me: Me | null; onSignOut: () => void; here: 'lobby' | 'teams' | 'leagues' | 'practice' | 'credits' }) {
    return (
        <header className="topbar">
            <a className="tb-mark" {...link('/')}>Blood Bowl <span>Sevens</span></a>
            <nav className="tb-nav">
                {me && <a className={here === 'lobby' ? 'on' : ''} {...link('/')}>Lobby</a>}
                {me && <a className={here === 'teams' ? 'on' : ''} {...link('/teams')}>Teams</a>}
                {me && <a className={here === 'leagues' ? 'on' : ''} {...link('/leagues')}>Leagues</a>}
                <a className={here === 'practice' ? 'on' : ''} {...link('/practice')}>Practice</a>
                <button className="tb-rules" onClick={() => openRules()} title="Look up a rule (?)">Rules</button>
            </nav>
            {me && (
                <div className="tb-me">
                    <span className="tb-name">{me.username}</span>
                    <button className="link" onClick={onSignOut}>Sign out</button>
                </div>
            )}
        </header>
    );
}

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
