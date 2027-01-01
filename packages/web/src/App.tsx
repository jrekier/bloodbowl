import { lazy, Suspense, useEffect, type ComponentType } from 'react';
import { useMe } from './api';
import { orReload } from './lazy';
import { Lobby } from './Lobby';
import { go, usePath } from './nav';
import { SignIn, TopBar, useTodoCount } from './Shell';

// Home comes with the page; every other screen is a file of its own, so the first visit doesn't wait for all of them.
const files = {
    play: () => import('./Play'),
    replay: () => import('./Replay'),
    teams: () => import('./Teams'),
    leagues: () => import('./Leagues'),
    leagueGame: () => import('./LeagueGame'),
    coach: () => import('./Coach'),
    credits: () => import('./Credits'),
    demo: () => import('./Demo'),
};
const screen = <M, P>(file: () => Promise<M>, pick: (m: M) => ComponentType<P>) =>
    lazy(() => orReload(file).then(m => ({ default: pick(m) })));

const OnlineMatch = screen(files.play, m => m.OnlineMatch);
const Practice = screen(files.play, m => m.Practice);
const ReplayPage = screen(files.replay, m => m.ReplayPage);
const TeamsList = screen(files.teams, m => m.TeamsList);
const NewTeam = screen(files.teams, m => m.NewTeam);
const TeamPage = screen(files.teams, m => m.TeamPage);
const LeaguesList = screen(files.leagues, m => m.LeaguesList);
const LeaguePage = screen(files.leagues, m => m.LeaguePage);
const LeagueGame = screen(files.leagueGame, m => m.LeagueGame);
const CoachPage = screen(files.coach, m => m.CoachPage);
const PlayerPage = screen(files.coach, m => m.PlayerPage);
const ResetPage = screen(files.coach, m => m.ResetPage);
const Credits = screen(files.credits, m => m.Credits);
const DemoGame = screen(files.demo, m => m.DemoGame);
const DemoLeague = screen(files.demo, m => m.DemoLeague);
const DemoPlayoffs = screen(files.demo, m => m.DemoPlayoffs);

/** Once the first page has settled, fetch the main screens quietly: they then open at once, and on a poor signal too. */
function fetchScreens() {
    const t = window.setTimeout(() => {
        for (const file of [files.play, files.teams, files.leagues, files.leagueGame]) file().catch(() => { /* asked again when it's opened */ });
    }, 2000);
    return () => window.clearTimeout(t);
}

const Opening = () => <div className="center-msg"><div className="h">Opening the gates…</div></div>;

export function App() {
    return <Suspense fallback={<Opening />}><Screens /></Suspense>;
}

function Screens() {
    const path = usePath();
    const { me, setMe, signOut } = useMe();
    const todo = useTodoCount(me, path);
    const pathname = path.split('?')[0]!;
    useEffect(fetchScreens, []);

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
    const rp = pathname.match(/^\/m\/([\w-]+)\/replay$/);
    if (rp) { const ev = new URLSearchParams(path.split('?')[1] ?? '').get('ev'); return <ReplayPage key={path} id={rp[1]!} event={ev === null ? null : Number(ev) || 0} />; }
    const m = pathname.match(/^\/m\/([\w-]+)/);
    if (m) return <OnlineMatch id={m[1]!} token={new URLSearchParams(location.search).get('t')} />;
    if (pathname === '/practice') return <Practice me={me ?? null} onSignOut={signOut} />;
    if (pathname === '/credits') return <Credits me={me ?? null} onSignOut={async () => { await signOut(); go('/'); }} />;

    const reset = pathname.match(/^\/reset\/([\w-]+)$/);
    if (reset) return <ResetPage token={reset[1]!} onSignedIn={setMe} />;

    if (me === undefined) return <Opening />;
    if (!me) return <SignIn onSignedIn={setMe} />;

    const pl = pathname.match(/^\/teams\/([\w-]+)\/players\/([\w-]+)$/);
    const co = pathname.match(/^\/coaches\/([^/]+)$/);
    const t = pathname.match(/^\/teams\/([\w-]+)$/);
    const lg = pathname.match(/^\/leagues\/([\w-]+)$/);
    const gm = pathname.match(/^\/games\/([\w-]+)$/);
    const here = pathname.startsWith('/teams') ? 'teams' : gm ? 'game' : pathname.startsWith('/leagues') ? 'leagues' : co ? 'coach' : 'home';
    return (
        <>
            <TopBar me={me} onSignOut={async () => { await signOut(); go('/'); }} here={here} todo={todo} />
            <Suspense fallback={<Opening />}>
                {pathname === '/teams' ? <TeamsList />
                    : pathname === '/teams/new' ? <NewTeam />
                    : pl ? <PlayerPage key={pathname} teamId={pl[1]!} pid={pl[2]!} />
                    : co ? <CoachPage key={co[1]} name={decodeURIComponent(co[1]!)} />
                    : t ? <TeamPage key={t[1]} id={t[1]!} me={me} />
                    : pathname === '/leagues' ? <LeaguesList />
                    : lg ? <LeaguePage key={lg[1]} id={lg[1]!} me={me} tab={new URLSearchParams(path.split('?')[1] ?? '').get('tab')} />
                    : gm ? <LeagueGame key={gm[1]} id={gm[1]!} me={me} />
                    : <Lobby me={me} />}
            </Suspense>
        </>
    );
}
