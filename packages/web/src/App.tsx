import type { RulesetId, TeamDef } from '@bb/rules';
import { raceName, rostersFor, teamDef, teamRoster, type Me, type Roster } from '@bb/shared';
import { useEffect, useMemo, useState } from 'react';
import { api, useMe } from './api';
import { useHotseat } from './hotseat';
import { Lobby } from './Lobby';
import { Match } from './Match';
import { go, link, usePath } from './nav';
import { useOnline } from './online';
import { Page, SignIn, TopBar } from './Shell';
import { NewTeam, TeamPage, TeamsList, type TeamView } from './Teams';
import { css, kitColours, LOGOS, toTeamDef } from './kits';

export function App() {
    const path = usePath();
    const { me, setMe, signOut } = useMe();
    const pathname = path.split('?')[0]!;

    // A match fills the screen; anyone with the link may watch, coaches play their seat.
    const m = pathname.match(/^\/m\/([\w-]+)/);
    if (m) return <OnlineMatch id={m[1]!} token={new URLSearchParams(location.search).get('t')} />;
    if (pathname === '/practice') return <Practice me={me ?? null} onSignOut={signOut} />;

    if (me === undefined) return <div className="center-msg"><div className="h">Opening the gates…</div></div>;
    if (!me) return <SignIn onSignedIn={setMe} />;

    const t = pathname.match(/^\/teams\/([\w-]+)$/);
    const here = pathname.startsWith('/teams') ? 'teams' : 'lobby';
    return (
        <>
            <TopBar me={me} onSignOut={async () => { await signOut(); go('/'); }} here={here} />
            {pathname === '/teams' ? <TeamsList />
                : pathname === '/teams/new' ? <NewTeam />
                : t ? <TeamPage key={t[1]} id={t[1]!} me={me} />
                : <Lobby me={me} />}
        </>
    );
}

function OnlineMatch({ id, token }: { id: string; token: string | null }) {
    const r = useOnline(id, token);
    if (r.status === 'missing') return <div className="center-msg"><div className="h">No such match. Perhaps the orcs ate it.</div><a className="btn sec" {...link('/')}>Back to the lobby</a></div>;
    if (!r.game) return <div className="center-msg"><div className="h">Summoning the teams…</div></div>;
    return (
        <>
            {r.status === 'offline' && <div className="conn-banner">The raven is lost. Sending another…</div>}
            {r.error && <div className="conn-banner err">{r.error}</div>}
            <Match hs={{ ...r, quit: () => go('/'), online: true, concede: r.seat === 'spectator' ? undefined : r.concede }} seat={r.seat === 'spectator' ? 'spectator' : r.seat} />
        </>
    );
}

// ── practice: both teams on one device ──────────────────────────────────

interface Option { id: string; name: string; race: string; colour: [number, number, number]; roster: Roster; def?: TeamDef; own: boolean }

function Practice({ me, onSignOut }: { me: Me | null; onSignOut: () => void }) {
    const hs = useHotseat();
    const [own, setOwn] = useState<TeamView[]>([]);
    useEffect(() => { if (me) api<{ teams: TeamView[] }>('GET', '/api/teams').then(r => setOwn(r.teams.filter(t => !t.team.retired && t.team.players.length > 0)), () => {}); }, [me]);
    const [format, setFormat] = useState<RulesetId>('bb7');
    const options = useMemo<Option[]>(() => [
        ...own.map(v => ({ id: `t:${v.team.id}`, name: v.team.name, race: v.team.race, colour: v.team.colour, roster: teamRoster(v.team), def: teamDef(v.team), own: true })),
        ...rostersFor(format).map(r => ({ id: `d:${r.key}`, name: r.name, race: r.race, colour: r.colour, roster: r, own: false })),
    ], [own, format]);
    const [home, setHome] = useState<string | null>(null);
    const [away, setAway] = useState<string | null>(null);
    const h = options.find(o => o.id === home) ?? options[0]!;
    // the same team may play itself: the away side wears its away kit (kitColours) and is called "(away)"
    const a = options.find(o => o.id === away) ?? options.find(o => o.id !== h.id) ?? h;
    const mirror = a.id === h.id;
    const awayName = mirror ? `${a.name} (away)` : a.name;

    const [vs, setVs] = useState<'both' | 'computer'>('computer');
    if (hs.game) return <Match hs={{ ...hs, quit: () => { hs.quit(); } }} seat={hs.game.ai ? (hs.game.ai === 'home' ? 'away' : 'home') : 'both'} />;

    const picker = (label: string, value: Option, set: (k: string) => void, kit: (o: Option) => [number, number, number]) => (
        <section className="pick">
            <div className="pick-h">{label}</div>
            <div className="pick-grid">
                {options.map(o => (
                    <button key={o.id} className={`pick-team ${value.id === o.id ? 'on' : ''}`}
                            style={value.id === o.id ? { borderColor: css(kit(o)), boxShadow: `inset 0 3px 0 ${css(kit(o))}` } : undefined}
                            onClick={() => set(o.id)}>
                        <img src={LOGOS[o.race]} alt="" />
                        <span className="pick-name">{o.name}</span>
                        <span className="pick-race">{raceName(o.race)}{o.own ? ' · thine' : ''}{format === 'bb11' ? ` · ${o.roster.players.length} players` : ''}</span>
                    </button>
                ))}
            </div>
        </section>
    );
    return (
        <>
            <TopBar me={me} onSignOut={onSignOut} here="practice" />
            <Page>
                <div className="newmatch">
                    <header><h1 className="page-h">Practice</h1><div className="sub">{vs === 'computer' ? 'Thee against the computer, on this device.' : 'Both teams on this device: pass it back and forth.'}{format === 'bb11' ? ' Classic: 11 a side, 8 turns a half, on the full pitch.' : ''}</div></header>
                    <div className="seg">
                        <button className={format === 'bb7' ? 'on' : ''} onClick={() => setFormat('bb7')}>Sevens</button>
                        <button className={format === 'bb11' ? 'on' : ''} onClick={() => setFormat('bb11')}>Classic · 11-a-side</button>
                    </div>
                    <div className="seg">
                        <button className={vs === 'computer' ? 'on' : ''} onClick={() => setVs('computer')}>Against the computer</button>
                        <button className={vs === 'both' ? 'on' : ''} onClick={() => setVs('both')}>Pass the device</button>
                    </div>
                    {picker(vs === 'computer' ? 'Thy team' : 'Home', h, setHome, o => o.colour)}
                    {picker(vs === 'computer' ? 'The computer coaches' : 'Away', a, setAway, o => kitColours(h.roster, o.roster).away)}
                    {mirror && <p className="fine">A mirror match: the away side wears its away kit.</p>}
                    <button className="btn pri wide" onClick={() => hs.start(h.roster, { ...a.roster, name: awayName },
                        { home: h.def ?? toTeamDef(h.roster), away: { ...(a.def ?? toTeamDef(a.roster)), name: awayName } }, vs === 'computer' ? 'away' : null, format)}>Kick off</button>
                    {format === 'bb11' && [h, a].some(o => o.roster.players.length < 11) && <p className="fine">A team with fewer than 11 players fields all it has.</p>}
                    {!me && <p className="fine">Sign in to play friends online, from the lobby. <a {...link('/')}>Sign in</a></p>}
                </div>
            </Page>
        </>
    );
}
