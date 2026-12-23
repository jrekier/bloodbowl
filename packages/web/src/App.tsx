import type { RulesetId, TeamDef } from '@bb/rules';
import { autoPicks, gp, inducementList, leagueRostersFor, NO_PICKS, pettyCash, picksCost, raceName, rostersFor, teamDef, teamRoster, withInducements, type Me, type Picks, type Roster } from '@bb/shared';
import { InducementPicker } from './Inducements';

/** ?debug in the address: test helpers (pick the Prayers and Desperate Measures instead of rolling). */
const DEBUG = typeof location !== 'undefined' && new URLSearchParams(location.search).has('debug');
import { useEffect, useMemo, useState } from 'react';
import { api, useMe } from './api';
import { useHotseat } from './hotseat';
import { Lobby } from './Lobby';
import { Match } from './Match';
import { TeamChooser, type Choice } from './TeamChooser';
import { go, link, usePath } from './nav';
import { useOnline } from './online';
import { Page, SignIn, TopBar, useTodoCount } from './Shell';
import { Credits } from './Credits';
import { NewTeam, TeamPage, TeamsList, type TeamView } from './Teams';
import { LeaguePage, LeaguesList } from './Leagues';
import { LeagueGame } from './LeagueGame';
import { DemoGame, DemoLeague, DemoPlayoffs } from './Demo';
import { kitColours, toTeamDef } from './kits';

export function App() {
    const path = usePath();
    const { me, setMe, signOut } = useMe();
    const todo = useTodoCount(me, path);
    const pathname = path.split('?')[0]!;

    if (new URLSearchParams(location.search).get('demo') === 'game' || location.hash === '#demo-game') return <DemoGame />;
    if (new URLSearchParams(location.search).get('demo') === 'table' || location.hash === '#demo-table') return <DemoGame live />;
    if (location.hash === '#demo-league') return <DemoLeague />;
    if (location.hash === '#demo-newteam') return <NewTeam />;
    if (location.hash === '#demo-practice') return <Practice me={null} onSignOut={() => {}} />;
    if (location.hash === '#demo-et') return <DemoGame playoff="et" />;
    if (location.hash === '#demo-pens') return <DemoGame playoff="pens" />;
    if (location.hash === '#demo-playoffs') return <DemoPlayoffs />;
    if (location.hash === '#demo-finished') return <DemoPlayoffs finished />;
    // A match fills the screen; anyone with the link may watch, coaches play their seat.
    const m = pathname.match(/^\/m\/([\w-]+)/);
    if (m) return <OnlineMatch id={m[1]!} token={new URLSearchParams(location.search).get('t')} />;
    if (pathname === '/practice') return <Practice me={me ?? null} onSignOut={signOut} />;
    if (pathname === '/credits') return <Credits me={me ?? null} onSignOut={async () => { await signOut(); go('/'); }} />;

    if (me === undefined) return <div className="center-msg"><div className="h">Opening the gates…</div></div>;
    if (!me) return <SignIn onSignedIn={setMe} />;

    const t = pathname.match(/^\/teams\/([\w-]+)$/);
    const lg = pathname.match(/^\/leagues\/([\w-]+)$/);
    const gm = pathname.match(/^\/games\/([\w-]+)$/);
    const here = pathname.startsWith('/teams') ? 'teams' : gm ? 'game' : pathname.startsWith('/leagues') ? 'leagues' : 'home';
    return (
        <>
            <TopBar me={me} onSignOut={async () => { await signOut(); go('/'); }} here={here} todo={todo} />
            {pathname === '/teams' ? <TeamsList />
                : pathname === '/teams/new' ? <NewTeam />
                : t ? <TeamPage key={t[1]} id={t[1]!} me={me} />
                : pathname === '/leagues' ? <LeaguesList />
                : lg ? <LeaguePage key={lg[1]} id={lg[1]!} me={me} tab={new URLSearchParams(path.split('?')[1] ?? '').get('tab')} />
                : gm ? <LeagueGame key={gm[1]} id={gm[1]!} me={me} />
                : <Lobby me={me} />}
        </>
    );
}

function OnlineMatch({ id, token }: { id: string; token: string | null }) {
    const r = useOnline(id, token);
    if (r.status === 'missing') return <div className="center-msg"><div className="h">No such match. Perhaps the orcs ate it.</div><a className="btn sec" {...link('/')}>Back home</a></div>;
    if (!r.game) return <div className="center-msg"><div className="h">Summoning the teams…</div></div>;
    return (
        <>
            {r.status === 'offline' && <div className="conn-banner">The raven is lost. Sending another…</div>}
            {r.error && <div className="conn-banner err">{r.error}</div>}
            <Match hs={{ ...r, quit: () => go(r.game!.info.gameId ? `/games/${r.game!.info.gameId}` : '/'), back: r.game.info.gameId ? 'Game sheet' : undefined, online: true, concede: r.seat === 'spectator' ? undefined : r.concede }} seat={r.seat === 'spectator' ? 'spectator' : r.seat} />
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
    const [home, setHome] = useState<string | null>(null);
    const [away, setAway] = useState<string | null>(null);
    const h = options.find(o => o.id === home) ?? options[0]!;
    // the same team may play itself: the away side wears its away kit (kitColours) and is called "(away)"
    const a = options.find(o => o.id === away) ?? options.find(o => o.id !== h.id) ?? h;
    const mirror = a.id === h.id;
    const awayName = mirror ? `${a.name} (away)` : a.name;

    const [vs, setVs] = useState<'both' | 'computer'>('computer');
    // Inducements (BB2025 for Classic, Spike! Journal 22 for Sevens). The budget is shown, never enforced (the coaches' business).
    // null = not set by hand: the computer spends its petty cash, a coach starts with none.
    const [picks, setPicks] = useState<{ home: Picks | null; away: Picks | null }>({ home: null, away: null });
    const lists = {
        home: inducementList(format, { race: h.race, specialRules: h.roster.specialRules }),
        away: inducementList(format, { race: a.race, specialRules: a.roster.specialRules }),
    };
    const costOf = (side: 'home' | 'away', p: Picks) => picksCost(lists[side], p, (side === 'home' ? h : a).race, (side === 'home' ? h : a).roster.profiles);
    // Petty cash: the favourite (higher team value) may spend its treasury first; the underdog gets the difference, plus
    // what the favourite spent, plus up to 50,000 of its own treasury.
    const tvs = mirror ? {} : { home: h.tv, away: a.tv };
    const under = pettyCash(tvs, { home: h.treasury, away: a.treasury }).underdog;
    const fav = under ? (under === 'home' ? 'away' : 'home') : null;
    const favSpend = fav ? costOf(fav, picks[fav] ?? NO_PICKS) : 0;
    const cash = pettyCash(tvs, { home: h.treasury, away: a.treasury }, favSpend);
    const sw = (o: Option) => o.roster.players.some(p => p.skills.includes('Secret Weapon'));
    const auto = vs === 'computer' && picks.away === null && under === 'away';
    const P = {
        home: picks.home ?? NO_PICKS,
        away: picks.away ?? (auto ? autoPicks(lists.away, cash.away, sw(a)) : NO_PICKS),
    };
    // a different pairing, format or opponent starts from the defaults again
    useEffect(() => { setPicks({ home: null, away: null }); }, [h.id, a.id, vs, format]);
    if (hs.game) return <Match hs={{ ...hs, quit: () => { hs.quit(); } }} seat={hs.game.ai ? (hs.game.ai === 'home' ? 'away' : 'home') : 'both'} />;

    const choices = (kit?: (o: Option) => [number, number, number]): Choice[] => options.map(o => ({
        id: o.id, name: o.name, race: o.race, group: o.group, colour: kit ? kit(o) : o.colour,
        raceLabel: o.roster.raceName ?? raceName(o.race),
        meta: [o.tv && o.group !== 'practice' ? gp(o.tv) : '', format === 'bb11' ? `${o.roster.players.length} players` : ''].filter(Boolean).join(' · ') || undefined,
    }));
    const tabs = groups.map(g => ({ key: g, label: GROUP_LABEL[g] }));
    const picker = (label: string, value: Option, set: (k: string) => void, kit: (o: Option) => [number, number, number]) => (
        <section className="pick">
            <div className="pick-h">{label}</div>
            <TeamChooser label={label} choices={choices(kit)} groups={tabs} value={value.id} onChange={set} kit={kit(value)} />
        </section>
    );
    const budgetOf = (side: 'home' | 'away') => (under ? cash[side] : (side === 'home' ? h : a).tv !== undefined && !mirror ? 0 : null);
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
                    <section className="pick">
                        <div className="pick-h">Inducements</div>
                        <div className="card parchment form-card">
                            {(['home', 'away'] as const).map(side => {
                                const o = side === 'home' ? h : a;
                                return <InducementPicker key={`${side}-${o.id}-${format}`} name={side === 'home' ? h.name : awayName} race={o.race} profiles={o.roster.profiles}
                                    list={lists[side]} picks={P[side]} onChange={p => setPicks(x => ({ ...x, [side]: p }))}
                                    budget={budgetOf(side)} treasury={o.treasury} auto={side === 'away' && auto} ruleset={format} debug={DEBUG} />;
                            })}
                            <div className="sub">{under
                                ? `${under === 'home' ? h.name : awayName} (${gp((under === 'home' ? h : a).tv!)}) against ${under === 'home' ? awayName : h.name} (${gp((under === 'home' ? a : h).tv!)}): ${gp(Math.abs(h.tv! - a.tv!))} petty cash${favSpend ? ` + ${gp(favSpend)} the favourite spent` : ''}${(under === 'home' ? h : a).treasury ? ` + up to ${gp(Math.min(50_000, (under === 'home' ? h : a).treasury!))} of its treasury` : ''}.`
                                : 'Inducements even out a mismatch: the team of lower value gets the difference to spend. Pick freely for a friendly.'}</div>
                        </div>
                    </section>
                    <button className="btn pri wide" onClick={() => hs.start(h.roster, { ...a.roster, name: awayName },
                        {
                            home: withInducements(h.def ?? toTeamDef(h.roster), lists.home, P.home, h.race, h.roster.profiles),
                            away: withInducements({ ...(a.def ?? toTeamDef(a.roster)), name: awayName }, lists.away, P.away, a.race, a.roster.profiles),
                        }, vs === 'computer' ? 'away' : null, format)}>Kick off</button>
                    {format === 'bb11' && [h, a].some(o => o.roster.players.length < 11) && <p className="fine">A team with fewer than 11 players is made up with free journeymen (Loner 4+).</p>}
                    {!me && <p className="fine">Sign in to play friends online, from home. <a {...link('/')}>Sign in</a></p>}
                </div>
            </Page>
        </>
    );
}
