// The end of a league's season: the commissioner takes the best of the table into the play-offs (or finishes on the
// table), the bracket is played out round by round, and the finished league shows its champion and podium.
// The rules (BB2025, "Running a League"): 4, 8 or 16 teams recommended (2 makes a final); seeded or drawn at
// random; knockout games go to extra time and penalties; the semi-final losers play for third place; the Glittering
// Prizes are 100k, 60k and 30k, and the champion holds the League Trophy.

import { fixtureName, gp, PRIZES, QUALIFIERS, roundName, type Fixture as Fx, type LeagueGameSummary, type LeagueTeam, type LeagueView } from '@bb/shared';
import { useState } from 'react';
import { Fixture, Pennant } from './Fixtures';
import { link } from './nav';
import { Logo } from './Shell';
import { css, light } from './kits';

type Act = (method: string, path: string, body?: unknown) => void;
const STATUS: Record<string, string> = { live: 'In play', submitted: 'Submitted', confirmed: 'Played', disputed: 'Disputed' };

/** The play-offs tab: set them up (commissioner), or the bracket. */
export function PlayoffsTab({ v, byId, me, comm, act }: { v: LeagueView; byId: Map<string, LeagueTeam>; me: string; comm: boolean; act: Act }) {
    const L = v.league, id = L.id;
    if (!v.playoffs) {
        if (L.phase === 'finished') return <div className="empty">This league finished on its table, without play-offs.</div>;
        return comm ? <Setup v={v} byId={byId} act={act} /> : <div className="empty">When the regular season is over, the commissioner takes the best teams into the play-offs.</div>;
    }
    const p = v.playoffs;
    const games = new Map(v.games.map(g => [g.id, g]));
    const started = p.fixtures.some(f => f.gameId);
    return (
        <div className="playoffs">
            <div className="sub light po-rules">{p.seeds.length} teams, {p.draw === 'random' ? 'drawn at random' : 'seeded by the table'}. Knockout games: a draw goes to extra time, then penalties.{p.rounds >= 2 ? ' The semi-final losers play for third place.' : ''}</div>
            <div className="bracket" style={{ '--rounds': p.rounds } as React.CSSProperties}>
                {Array.from({ length: p.rounds }, (_, i) => i + 1).map(r => (
                    <section key={r} className="br-round">
                        <h2 className="section-h">{roundName(r, p.rounds)}</h2>
                        <div className="br-games">
                            {p.fixtures.filter(f => f.round === r && !f.third).sort((a, b) => a.slot - b.slot).map(f => <Tie key={f.id} f={f} v={v} byId={byId} me={me} comm={comm} games={games} act={act} />)}
                        </div>
                        {r === p.rounds && p.fixtures.filter(f => f.third).map(f => (
                            <div key={f.id} className="br-third">
                                <h3 className="br-sub">Third place</h3>
                                <Tie f={f} v={v} byId={byId} me={me} comm={comm} games={games} act={act} />
                            </div>
                        ))}
                    </section>
                ))}
            </div>
            {comm && L.phase === 'playoffs' && (
                <div className="po-comm card parchment">
                    <div className="sub">Commissioner</div>
                    <div className="fx-actions">
                        {!started && <button className="btn sec small" onClick={() => { if (confirm('Cancel the play-offs and go back to the regular season?')) act('POST', `/api/leagues/${id}/playoffs`, { action: 'cancel' }); }}>Cancel the play-offs</button>}
                        <FinishButton v={v} byId={byId} act={act} />
                    </div>
                </div>
            )}
        </div>
    );
}

/** One knockout game of the bracket. */
function Tie({ f, v, byId, me, comm, games, act }: { f: Fx; v: LeagueView; byId: Map<string, LeagueTeam>; me: string; comm: boolean; games: Map<string, LeagueGameSummary>; act: Act }) {
    const p = v.playoffs!;
    const g = f.gameId ? games.get(f.gameId) : undefined;
    const home = f.home ? byId.get(f.home) : undefined, away = f.away ? byId.get(f.away) : undefined;
    // who goes into an empty slot: the winners (or, for third place, the losers) of the round before
    const feeders = p.fixtures.filter(x => x.round === f.round - 1 && !x.third).sort((a, b) => a.slot - b.slot);
    const name = (x: Fx) => `${fixtureName(x, p.rounds)}${feeders.length > 1 ? ` ${x.slot + 1}` : ''}`;
    const from = f.third ? feeders : feeders.filter(x => Math.floor(x.slot / 2) === f.slot);
    const waiting: [string?, string?] = from.length === 2 ? [`${f.third ? 'Loser' : 'Winner'} of ${name(from[0]!)}`, `${f.third ? 'Loser' : 'Winner'} of ${name(from[1]!)}`] : [];
    if (f.home && !f.away) waiting[0] = undefined;
    const seed = (t: string | null) => (t ? p.seeds.indexOf(t) + 1 : undefined);
    const mine = [home, away].some(t => t?.coach.toLowerCase() === me);
    const pens = g && g.winner && g.score[0] === g.score[1];
    const lost = f.winner ? (f.winner === f.home ? 'away' : 'home') : null;
    const status = f.winner ? (pens ? 'On penalties' : 'Played') : g ? STATUS[g.status] : home && away ? 'To be played' : 'Waiting';
    return (
        <div className={`fx-card card parchment tie ${f.winner ? 'decided' : ''} ${!f.third && f.round === p.rounds ? 'final' : ''}`}>
            <Fixture home={home} away={away} me={me} waiting={waiting} seeds={[seed(f.home), seed(f.away)]} lost={lost}
                middle={g ? <span className="fx-score">{g.score[0]}<i>–</i>{g.score[1]}</span> : <span className="fx-v">v</span>}
                sub={<span className={`fx-status ${f.winner ? 'confirmed' : g?.status ?? ''}`}>{status}</span>} />
            {(g || (home && away && (mine || comm) && v.league.phase === 'playoffs')) && (
                <div className="fx-foot">
                    <span className="sub">{g ? (g.mode === 'app' ? 'In the app' : 'On the table') : 'Play it'}</span>
                    <span className="fx-actions">
                        {g ? <a className={`btn ${g.status === 'live' ? 'pri' : 'sec'} small`} {...link(`/games/${g.id}`)}>{g.status === 'live' ? 'Open' : 'Report'}</a>
                            : <>
                                <button className="btn sec small" onClick={() => act('POST', `/api/leagues/${v.league.id}/fixtures/${f.id}`, { mode: 'app' })}>In the app</button>
                                {!home?.bot && !away?.bot && <button className="btn pri small" onClick={() => act('POST', `/api/leagues/${v.league.id}/fixtures/${f.id}`, { mode: 'table' })}>On the table</button>}
                            </>}
                    </span>
                </div>
            )}
        </div>
    );
}

/** The commissioner ends the regular season: how many teams go through, and how they are paired. */
function Setup({ v, byId, act }: { v: LeagueView; byId: Map<string, LeagueTeam>; act: Act }) {
    const n = v.standings.length;
    const options = QUALIFIERS.filter(q => q <= n);
    const [q, setQ] = useState<number>(options.includes(4) ? 4 : options[options.length - 1] ?? 2);
    const [draw, setDraw] = useState<'seeded' | 'random'>('seeded');
    const open = v.games.filter(g => g.status !== 'confirmed').length;
    const quals = v.standings.slice(0, q);
    return (
        <section className="card parchment form-card po-setup">
            <h2 className="card-h">End of the regular season</h2>
            <div className="sub">Take the best teams of the table into knockout rounds. A draw there goes to extra time, then penalties; the semi-final losers play for third place.</div>
            {options.length === 0 ? <div className="empty">Two teams at least are needed for play-offs.</div> : <>
                <div className="field"><span>Teams that go through</span>
                    <div className="seg">{options.map(o => <button key={o} className={q === o ? 'on' : ''} onClick={() => setQ(o)}>{o === 2 ? '2: a final' : o}</button>)}</div>
                </div>
                <div className="field"><span>Pairings</span>
                    <div className="seg">
                        <button className={draw === 'seeded' ? 'on' : ''} onClick={() => setDraw('seeded')}>Seeded: 1st plays {ordinal(q)}</button>
                        <button className={draw === 'random' ? 'on' : ''} onClick={() => setDraw('random')}>Drawn at random</button>
                    </div>
                </div>
                <ol className="po-quals">
                    {quals.map(s => { const t = byId.get(s.teamId); return t ? <li key={s.teamId}><Pennant t={t} /><span className="grow">{t.name}</span><span className="sub">{s.points} pts</span></li> : null; })}
                </ol>
                {open > 0 && <div className="warn">{open} game{open === 1 ? ' is' : 's are'} not settled yet: finish {open === 1 ? 'it' : 'them'} or call {open === 1 ? 'it' : 'them'} off first.</div>}
                <button className="btn pri" disabled={open > 0} onClick={() => act('POST', `/api/leagues/${v.league.id}/playoffs`, { qualifiers: q, draw })}>Start the play-offs</button>
            </>}
            <div className="po-or sub">Or no play-offs: the table decides.</div>
            <FinishButton v={v} byId={byId} act={act} />
        </section>
    );
}
const ordinal = (n: number) => `${n}${n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;

function FinishButton({ v, byId, act }: { v: LeagueView; byId: Map<string, LeagueTeam>; act: Act }) {
    const finish = () => {
        const p = v.playoffs;
        const fin = p?.fixtures.find(f => f.round === p.rounds && !f.third);
        const champ = p ? (fin?.winner ? byId.get(fin.winner)?.name : null) : byId.get(v.standings.find(s => s.played > 0)?.teamId ?? '')?.name;
        const msg = `Finish ${v.league.name}?\n\n${champ ? `${champ} will be champions` : 'No champion yet: the final hasn’t been played'}. The prizes (${PRIZES.map(gp).join(', ')}) go into the top three’s treasuries, challenges close, and the league goes to the archive. It can be reopened.`;
        if (confirm(msg)) act('POST', `/api/leagues/${v.league.id}/finish`, {});
    };
    return <button className="btn sec small" onClick={finish}>Finish the league</button>;
}

/** A finished league's banner: the champion under its pennant, the podium, the prizes. */
export function Champion({ v, byId, comm, act }: { v: LeagueView; byId: Map<string, LeagueTeam>; comm: boolean; act: Act }) {
    const f = v.finish;
    if (!f) return null;
    const [first, second, third] = f.places.map(t => (t ? byId.get(t) : undefined));
    return (
        <section className="champion">
            {first ? <>
                <div className="champ-pennant" style={{ backgroundColor: css(first.colour) }}><span className={light(first.colour) ? 'light' : ''}><Logo race={first.race} size={64} /></span></div>
                <div className="champ-label">Champions</div>
                <div className="champ-name">{first.name}</div>
                <div className="champ-sub">{first.coach} · holders of the League Trophy · +{gp(f.prizes[first.teamId] ?? 0)}</div>
            </> : <div className="champ-name">Finished</div>}
            {(second || third) && (
                <div className="champ-podium">
                    {second && <span><b>2nd</b> {second.name} <small>+{gp(f.prizes[second.teamId] ?? 0)}</small></span>}
                    {third && <span><b>3rd</b> {third.name} <small>+{gp(f.prizes[third.teamId] ?? 0)}</small></span>}
                </div>
            )}
            {comm && <button className="link champ-reopen" onClick={() => { if (confirm('Reopen the league? The prizes are taken back from the treasuries.')) act('POST', `/api/leagues/${v.league.id}/finish`, { action: 'reopen' }); }}>Reopen the league</button>}
        </section>
    );
}
