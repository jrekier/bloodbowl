import type { RulesetId, TeamDef } from '@bb/rules';
import { bribeTerms, gp, leagueRostersFor, raceName, rostersFor, teamDef, teamRoster, type Me, type Roster } from '@bb/shared';
import { useEffect, useMemo, useState } from 'react';
import { api, useMe } from './api';
import { useHotseat } from './hotseat';
import { Lobby } from './Lobby';
import { Initials, Match } from './Match';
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

/** Where a team comes from: the coach's own, the stock practice teams, or the league's experienced teams. */
type Group = 'own' | 'practice' | 'league';
const GROUP_LABEL: Record<Group, string> = { own: 'Thine', practice: 'Practice teams', league: 'League teams' };
interface Option {
    id: string; name: string; race: string; colour: [number, number, number]; roster: Roster; def?: TeamDef; own: boolean; group: Group;
    /** Own teams: team value and treasury, for the inducement budget. */
    tv?: number; treasury?: number;
}

function Practice({ me, onSignOut }: { me: Me | null; onSignOut: () => void }) {
    const hs = useHotseat();
    const [own, setOwn] = useState<TeamView[]>([]);
    useEffect(() => { if (me) api<{ teams: TeamView[] }>('GET', '/api/teams').then(r => setOwn(r.teams.filter(t => !t.team.retired && t.team.players.length > 0)), () => {}); }, [me]);
    const [format, setFormat] = useState<RulesetId>('bb7');
    const options = useMemo<Option[]>(() => [
        ...own.map((v): Option => ({ id: `t:${v.team.id}`, name: v.team.name, race: v.team.race, colour: v.team.colour, roster: teamRoster(v.team), def: teamDef(v.team), own: true, group: 'own', tv: v.tv, treasury: v.team.treasury })),
        ...rostersFor(format).map((r): Option => ({ id: `d:${r.key}`, name: r.name, race: r.race, colour: r.colour, roster: r, own: false, group: 'practice', tv: r.tv, treasury: r.treasury })),
        ...leagueRostersFor(format).map((r): Option => ({ id: `l:${r.key}`, name: r.name, race: r.race, colour: r.colour, roster: r, own: false, group: 'league', tv: r.tv, treasury: r.treasury })),
    ], [own, format]);
    const groups = (['own', 'practice', 'league'] as Group[]).filter(g => options.some(o => o.group === g));
    // each side's tab: the one picked, or the one its team is in
    const [tab, setTab] = useState<{ home: Group | null; away: Group | null }>({ home: null, away: null });
    const [home, setHome] = useState<string | null>(null);
    const [away, setAway] = useState<string | null>(null);
    const h = options.find(o => o.id === home) ?? options[0]!;
    // the same team may play itself: the away side wears its away kit (kitColours) and is called "(away)"
    const a = options.find(o => o.id === away) ?? options.find(o => o.id !== h.id) ?? h;
    const mirror = a.id === h.id;
    const awayName = mirror ? `${a.name} (away)` : a.name;

    const [vs, setVs] = useState<'both' | 'computer'>('computer');
    // Inducements: only Bribes for now. The budget is shown, never enforced (the coaches' business).
    // null = not set by hand: the computer spends its petty cash on Bribes, a coach starts with none.
    const [bribes, setBribes] = useState<{ home: number | null; away: number | null }>({ home: null, away: null });
    const terms = { home: bribeTerms(h.race, h.roster.specialRules), away: bribeTerms(a.race, a.roster.specialRules) };
    // Petty cash: the team with the lower value may spend the difference (plus its treasury) on inducements.
    const budget = (mine: Option, theirs: Option) =>
        mine.tv !== undefined && theirs.tv !== undefined && mine.tv < theirs.tv && !mirror ? theirs.tv - mine.tv + (mine.treasury ?? 0) : 0;
    const purse = { home: budget(h, a), away: budget(a, h) };
    const auto = (side: 'home' | 'away') =>
        vs === 'computer' && side === 'away' ? Math.min(terms.away.max, Math.floor(purse.away / terms.away.cost)) : 0;
    const nBribes = {
        home: Math.min(bribes.home ?? auto('home'), terms.home.max),
        away: Math.min(bribes.away ?? auto('away'), terms.away.max),
    };
    // a different pairing or opponent starts from the defaults again
    useEffect(() => { setBribes({ home: null, away: null }); }, [h.id, a.id, vs]);
    if (hs.game) return <Match hs={{ ...hs, quit: () => { hs.quit(); } }} seat={hs.game.ai ? (hs.game.ai === 'home' ? 'away' : 'home') : 'both'} />;

    const picker = (label: string, side: 'home' | 'away', value: Option, set: (k: string) => void, kit: (o: Option) => [number, number, number]) => (
        <section className="pick">
            <div className="pick-h">{label}</div>
            {groups.length > 1 && (() => {
                const shown = tab[side] && groups.includes(tab[side]!) ? tab[side]! : value.group;
                return (
                    <div className="seg pick-tabs" style={{ gridTemplateColumns: `repeat(${groups.length}, 1fr)`, marginBottom: 12 }} role="tablist">
                        {groups.map(g => (
                            <button key={g} role="tab" aria-selected={shown === g} className={shown === g ? 'on' : ''} onClick={() => setTab(t => ({ ...t, [side]: g }))}>
                                {GROUP_LABEL[g]}{value.group === g && shown !== g ? ' •' : ''}
                            </button>
                        ))}
                    </div>
                );
            })()}
            <div className="pick-grid">
                {options.filter(o => o.group === (tab[side] && groups.includes(tab[side]!) ? tab[side] : value.group)).map(o => (
                    <button key={o.id} className={`pick-team ${value.id === o.id ? 'on' : ''}`}
                            style={value.id === o.id ? { borderColor: css(kit(o)), boxShadow: `inset 0 3px 0 ${css(kit(o))}` } : undefined}
                            onClick={() => set(o.id)}>
                        {LOGOS[o.race] ? <img src={LOGOS[o.race]} alt="" /> : <Initials name={o.name} size={48} />}
                        <span className="pick-name">{o.name}</span>
                        <span className="pick-race">{o.roster.raceName ?? raceName(o.race)}{o.own ? ' · thine' : ''}{o.group === 'league' && o.tv ? ` · ${gp(o.tv)}` : ''}{format === 'bb11' ? ` · ${o.roster.players.length} players` : ''}</span>
                    </button>
                ))}
            </div>
            {tab[side] && groups.includes(tab[side]!) && tab[side] !== value.group && <p className="fine">Picked: {value.name} ({GROUP_LABEL[value.group]}).</p>}
        </section>
    );
    const bribeRow = (side: 'home' | 'away', o: Option, name: string) => {
        const t = terms[side], n = nBribes[side];
        const set = (k: number) => setBribes(b => ({ ...b, [side]: k }));
        return (
            <div className="staff-row">
                <div className="grow"><b>Bribes · {name}</b>
                    <div className="sub">{gp(t.cost)} each{t.corrupt ? ' (Bribery and Corruption)' : ''} · up to {t.max}{n ? ` · ${gp(n * t.cost)} in all` : ''}{o.treasury !== undefined ? ` · treasury ${gp(o.treasury)}` : ''}</div>
                </div>
                <button className="btn sec small step" disabled={n <= 0} onClick={() => set(n - 1)}>−</button>
                <b className="staff-n">{n}</b>
                <button className="btn sec small step" disabled={n >= t.max} onClick={() => set(n + 1)}>+</button>
            </div>
        );
    };
    const petty = h.tv !== undefined && a.tv !== undefined && h.tv !== a.tv && !mirror ? (() => {
        const [lo, hi, side] = h.tv! < a.tv! ? [h, a, 'home' as const] : [a, h, 'away' as const];
        const budget = hi.tv! - lo.tv! + (lo.treasury ?? 0);
        const spent = nBribes[side] * terms[side].cost;
        const name = side === 'away' ? awayName : lo.name;
        return `${name} (${gp(lo.tv!)}) against ${hi.name} (${gp(hi.tv!)}): ${gp(hi.tv! - lo.tv!)} petty cash${lo.treasury ? ` + ${gp(lo.treasury)} treasury` : ''} = ${gp(budget)} to spend.${spent > budget ? ` The bribes cost ${gp(spent)}: over budget.` : ''}`;
    })() : null;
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
                    {picker(vs === 'computer' ? 'Thy team' : 'Home', 'home', h, setHome, o => o.colour)}
                    {picker(vs === 'computer' ? 'The computer coaches' : 'Away', 'away', a, setAway, o => kitColours(h.roster, o.roster).away)}
                    {mirror && <p className="fine">A mirror match: the away side wears its away kit.</p>}
                    <section className="pick">
                        <div className="pick-h">Inducements</div>
                        <div className="card parchment form-card">
                            {bribeRow('home', h, h.name)}
                            {bribeRow('away', a, awayName)}
                            <div className="sub">A Bribe keeps a fouler or a Secret Weapon on the pitch on a 2+.{petty ? ` ${petty}` : ''}{vs === 'computer' && bribes.away === null && nBribes.away ? ' The computer spends its petty cash on Bribes.' : ''}</div>
                        </div>
                    </section>
                    <button className="btn pri wide" onClick={() => hs.start(h.roster, { ...a.roster, name: awayName },
                        {
                            home: { ...(h.def ?? toTeamDef(h.roster)), bribes: nBribes.home },
                            away: { ...(a.def ?? toTeamDef(a.roster)), name: awayName, bribes: nBribes.away },
                        }, vs === 'computer' ? 'away' : null, format)}>Kick off</button>
                    {format === 'bb11' && [h, a].some(o => o.roster.players.length < 11) && <p className="fine">A team with fewer than 11 players is made up with free journeymen (Loner 4+).</p>}
                    {!me && <p className="fine">Sign in to play friends online, from the lobby. <a {...link('/')}>Sign in</a></p>}
                </div>
            </Page>
        </>
    );
}
