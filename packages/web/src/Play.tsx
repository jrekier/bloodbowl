// Playing a match: online, or a practice game on this device. Loaded when first needed (App.tsx), with the board and the rules engine.

import { awaiting, type RulesetId, type TeamDef } from '@bb/rules';
import { autoPicks, gp, inducementList, leagueRostersFor, NO_PICKS, pettyCash, picksCost, raceName, rostersFor, teamDef, teamRoster, withInducements, type Me, type Picks, type Roster } from '@bb/shared';
import { useEffect, useMemo, useState } from 'react';
import { api, ApiError } from './api';
import { useHotseat } from './hotseat';
import { InducementPicker } from './Inducements';
import { kitColours, toTeamDef } from './kits';
import { Match } from './Match';
import { go, link } from './nav';
import { useOnline } from './online';
import { useWakeLock } from './wake';
import { Page, TopBar } from './Shell';
import { TeamChooser, type Choice } from './TeamChooser';
import type { TeamView } from './Teams';

/** ?debug in the address: test helpers (pick the Prayers and Desperate Measures instead of rolling). */
const DEBUG = typeof location !== 'undefined' && new URLSearchParams(location.search).has('debug');

export function OnlineMatch({ id, token }: { id: string; token: string | null }) {
    const r = useOnline(id, token);
    const playing = r.seat !== 'spectator' && !!r.game && r.game.state.status !== 'over';
    const myMove = playing && awaiting(r.game!.state)?.coach === r.seat;
    useWakeLock(playing);
    // seen from another tab: the title says when it is thy move
    useEffect(() => {
        if (!playing) return;
        const was = document.title;
        document.title = myMove ? '● Thy move! · Blood Bowl' : 'Waiting… · Blood Bowl';
        return () => { document.title = was; };
    }, [playing, myMove]);
    const [told, setTold] = useState<string | null>(null);
    useEffect(() => { if (!told) return; const t = window.setTimeout(() => setTold(null), 4000); return () => window.clearTimeout(t); }, [told]);
    const report = (text: string) => { api('POST', `/api/matches/${id}/report`, { text }).then(() => setTold('Noted, with the move it happened at. Play on.'), x => setTold(x instanceof ApiError ? x.message : 'It could not be sent.')); };
    if (r.status === 'missing') return <div className="center-msg"><div className="h">No such match. Perhaps the orcs ate it.</div><a className="btn sec" {...link('/')}>Back home</a></div>;
    if (!r.game) return <div className="center-msg"><div className="h">Summoning the teams…</div></div>;
    return (
        <>
            {r.status === 'offline' && <div className="conn-banner">The raven is lost. Sending another…</div>}
            {told && <div className="toast"><span>{told}</span></div>}
            {r.error && <div className="conn-banner err">{r.error}</div>}
            <Match hs={{ ...r, quit: () => go(r.game!.info.gameId ? `/games/${r.game!.info.gameId}` : '/'), back: r.game.info.gameId ? 'Game sheet' : undefined, online: true, watch: `/m/${id}/replay`, concede: r.seat === 'spectator' ? undefined : r.concede, report: r.game.info.gameId && r.seat !== 'spectator' ? report : undefined }} seat={r.seat === 'spectator' ? 'spectator' : r.seat} />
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

export function Practice({ me, onSignOut }: { me: Me | null; onSignOut: () => void }) {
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
