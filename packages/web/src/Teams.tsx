// Teams: the list, raising a new one, and the builder. Every change is one
// entry in the team's ledger (with its author); the builder shows the Sevens
// limits and the budget as warnings and never stops a coach.

import {
    better, BUDGET, CATEGORY_NAME, changes, revokedBy, skillAccess, skillCategory, COLOURS, describeEntry, FAVOUR_RULE, FAVOURS, findRule, foldTeam, gp, LEAGUES, PLAYER_NAMES, position, RACE_KEYS, RACES, raceGuide, raceLeague, raceName, REROLL_COST, sameColour, teamCost, teamValue, teamWarnings,
    showStat, SKILLS, SKILLS_IN_PLAY, SPECIAL_RULES, SPECIAL_RULES_IN_PLAY, SPECIAL_RULES_OFF_PITCH, STAFF_COSTS, STAFF_LIMITS, STAT_KEYS, STAT_LABEL, teamRoster,
    type Changes, type EntryBody, type FormatId, type FormationRole, type Me, type Spot, type RGB, type StatKey, type Team, type TeamEntry,
} from '@bb/shared';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { api, ApiError } from './api';
import { go, link } from './nav';
import { ago, Logo, Page, Sprite } from './Shell';
import { css, light } from './kits';
import { Formations, sameSpots } from './Formations';
import { RuleChip } from './Rules';

export interface TeamView { team: Team; cost: number; tv: number; warnings: string[]; history?: TeamEntry[] }

// ── the list ────────────────────────────────────────────────────────────

export function TeamsList() {
    const [teams, setTeams] = useState<TeamView[] | null>(null);
    const [showRetired, setShowRetired] = useState(false);
    useEffect(() => { api<{ teams: TeamView[] }>('GET', '/api/teams').then(r => setTeams(r.teams), () => setTeams([])); }, []);
    if (!teams) return <Page><div className="empty">Fetching thy rosters…</div></Page>;
    const active = teams.filter(t => !t.team.retired), retired = teams.filter(t => t.team.retired);
    return (
        <Page>
            <h1 className="page-h">Thy teams</h1>
            <div className="team-grid">
                {active.map(t => <TeamCard key={t.team.id} t={t} />)}
                <a className="team-card new card parchment" {...link('/teams/new')}>
                    <span className="plus">+</span>
                    <span className="tc-name">Raise a new team</span>
                    <span className="sub">{gp(BUDGET)} to spend on brutes</span>
                </a>
            </div>
            {retired.length > 0 && (
                <>
                    <button className="link retired-toggle" onClick={() => setShowRetired(!showRetired)}>{showRetired ? 'Hide' : 'Show'} {retired.length} retired team{retired.length === 1 ? '' : 's'}</button>
                    {showRetired && <div className="team-grid">{retired.map(t => <TeamCard key={t.team.id} t={t} />)}</div>}
                </>
            )}
        </Page>
    );
}

function TeamCard({ t }: { t: TeamView }) {
    return (
        <a className={`team-card card parchment ${t.team.retired ? 'retired' : ''}`} {...link(`/teams/${t.team.id}`)}>
            <span className={`tc-banner ${light(t.team.colour) ? 'light' : ''}`} style={{ background: css(t.team.colour) }}><Logo race={t.team.race} size={34} /></span>
            <span className="tc-name">{t.team.name}</span>
            <span className="sub">{raceName(t.team.race)} · {t.team.players.length} player{t.team.players.length === 1 ? '' : 's'} · TV {gp(t.tv)}</span>
            {t.warnings.length > 0 && <span className="tc-warn">{t.warnings.length} note{t.warnings.length === 1 ? '' : 's'} from the rulebook</span>}
        </a>
    );
}

// ── raising a team ──────────────────────────────────────────────────────

export function NewTeam() {
    const [race, setRace] = useState('humans');
    const [name, setName] = useState('');
    const [colour, setColour] = useState<RGB>(RACES.humans!.colour);
    const [awayColour, setAway] = useState<RGB>([230, 230, 230]);
    const [err, setErr] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    // a race brings its own kit colour, until the coach picks one himself
    const [ownKit, setOwnKit] = useState(false);
    const pickRace = (r: string) => { setRace(r); if (!ownKit) setColour(RACES[r]!.colour); };
    const create = async () => {
        setBusy(true); setErr(null);
        try {
            const v = await api<TeamView>('POST', '/api/teams', { race, name: name.trim(), colour, awayColour });
            go(`/teams/${v.team.id}`);
        } catch (x) { setErr(x instanceof ApiError ? x.message : 'Something went wrong.'); setBusy(false); }
    };
    return (
        <Page>
            <h1 className="page-h">Raise a new team</h1>
            <section className="section card parchment form-card new-team-form">
                <label className="field">
                    <span>Name of the team</span>
                    <input value={name} onChange={e => setName(e.target.value)} maxLength={40} placeholder={race === 'orcs' ? 'Da Krumpaz' : race === 'dwarfs' ? 'Karak Grudgebearers' : 'The Altdorf Reavers'} />
                </label>
                <div className="kit-pair">
                    <ColourPick label="Home kit" value={colour} onChange={c => { setColour(c); setOwnKit(true); }} />
                    <ColourPick label="Away kit (worn on a clash)" value={awayColour} onChange={setAway} />
                </div>
                {sameColour(colour, awayColour) && <div className="warn">The home and away kits must be different colours.</div>}
                {err && <div className="warn">{err}</div>}
                <button className="btn pri wide" disabled={busy || !name.trim() || sameColour(colour, awayColour)} onClick={create}>Found the team · {raceName(race)}</button>
            </section>
            <section className="section">
                <h2 className="section-h">Choose thy race</h2>
                <RaceBrowser value={race} onPick={pickRace} colour={colour} />
            </section>
        </Page>
    );
}

// ── the race browser: search, a league filter, a compact list, and the chosen race's full roster beside it ──

function raceText(r: string) {
    const d = RACES[r]!;
    const g = raceGuide(r);
    return [raceName(r), raceLeague(r) ?? '', ...d.specialRules, ...d.positions.flatMap(p => [p.pos, ...p.skills]), ...(g ? [g.style, g.note ?? '', g.difficulty, ...g.notable] : [])].join(' ').toLowerCase();
}

function RaceBrowser({ value, onPick, colour }: { value: string; onPick: (r: string) => void; colour: RGB }) {
    const [q, setQ] = useState('');
    const [league, setLeague] = useState<string | null>(null);
    const leagues = useMemo(() => [...LEAGUES.filter(l => RACE_KEYS.some(r => raceLeague(r) === l)), ...(RACE_KEYS.some(r => !raceLeague(r)) ? ['Other'] : [])], []);
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const shown = RACE_KEYS
        .filter(r => !league || (raceLeague(r) ?? 'Other') === league)
        .filter(r => { const t = raceText(r); return words.every(w => t.includes(w)); })
        .sort((a, b) => raceName(a).localeCompare(raceName(b)));
    // grouped by league when browsing everything; one flat list when filtered or searching
    const sections = !league && !words.length
        ? leagues.map(l => ({ h: l, rs: shown.filter(r => (raceLeague(r) ?? 'Other') === l) })).filter(x => x.rs.length)
        : [{ h: null as string | null, rs: shown }];
    return (
        <div className="race-browser">
            <div className="rb-bar">
                <input type="search" className="rb-search" value={q} onChange={e => setQ(e.target.value)}
                       placeholder="Search races, positions, skills…" aria-label="Search races" />
                <span className="rb-count">{shown.length === RACE_KEYS.length ? `${RACE_KEYS.length} races` : `${shown.length} of ${RACE_KEYS.length}`}</span>
            </div>
            <div className="rb-chips" role="group" aria-label="League">
                <button type="button" className={!league ? 'on' : ''} onClick={() => setLeague(null)}>All leagues</button>
                {leagues.map(l => <button type="button" key={l} className={league === l ? 'on' : ''} onClick={() => setLeague(league === l ? null : l)}>{l}</button>)}
            </div>
            <div className="rb-body">
                <div className="rb-list">
                    {shown.length === 0 && <div className="empty">No race answers to that. <button className="link" onClick={() => { setQ(''); setLeague(null); }}>Show all</button></div>}
                    {sections.map(sec => (
                        <div key={sec.h ?? 'all'} className="rb-group">
                            {sec.h && <div className="rb-group-h">{sec.h}</div>}
                            {sec.rs.map(r => {
                                const g = raceGuide(r);
                                const rules = [...RACES[r]!.specialRules.filter(x => x !== raceLeague(r)), ...(RACES[r]!.noApothecary ? ['No Apothecary'] : [])];
                                return (
                                    <Fragment key={r}>
                                    <button type="button" className={`rb-tile ${value === r ? 'on' : ''}`} aria-pressed={value === r} onClick={() => onPick(r)}>
                                        <Logo race={r} size={36} />
                                        <span className="grow">
                                            <span className="rb-name">{raceName(r)}</span>
                                            <span className="rb-glance">
                                                {g && <span className="rb-style" title={g.note ? `${g.style}: ${g.note}` : g.style}>{g.style}</span>}
                                                {g && <span className={`rb-diff ${g.difficulty.toLowerCase()}`} title="How hard the team is to coach">{g.difficulty}</span>}
                                                {rules.length > 0 && <span className="rb-rules" title={rules.join(', ')}>{rules.join(', ')}</span>}
                                            </span>
                                        </span>
                                    </button>
                                    {value === r && <RaceDetail race={r} colour={colour} inline />}
                                    </Fragment>
                                );
                            })}
                        </div>
                    ))}
                </div>
                <RaceDetail race={value} colour={colour} />
            </div>
        </div>
    );
}

function RaceDetail({ race, colour, inline }: { race: string; colour: RGB; inline?: boolean }) {
    const d = RACES[race]!;
    return (
        <aside className={`rb-detail card parchment ${inline ? 'inline' : 'side'}`} aria-live={inline ? undefined : 'polite'}>
            <div className="rb-detail-h">
                <span className={`tc-banner big ${light(colour) ? 'light' : ''}`} style={{ background: css(colour) }}><Logo race={race} size={44} /></span>
                <div className="grow">
                    <div className="tc-name">{raceName(race)}</div>
                    {raceLeague(race) && <div className="sub">{raceLeague(race)}</div>}
                    {raceGuide(race) && (g => <div className="rb-guide"><b>{g.style}</b>{g.note ? ` (${g.note})` : ''} · <span className={`rb-diff ${g.difficulty.toLowerCase()}`}>{g.difficulty}</span> · Notable players: {g.notable.join(', ')}</div>)(raceGuide(race)!)}
                    {d.specialRules.filter(r => r !== raceLeague(race)).length > 0 && (
                        <div className="race-rules">{d.specialRules.filter(r => r !== raceLeague(race)).map(r => <RuleChip key={r} name={r} />)}</div>
                    )}
                </div>
            </div>
            <div className="rb-positions">
                {d.positions.map(p => (
                    <div key={p.pos} className="rb-pos">
                        <Sprite sprite={p.sprites[0]!} colour={colour} height={32} />
                        <div className="grow">
                            <div className="rb-pos-top"><b>{p.pos}</b> <span className="count">0–{p.limit}</span> <span className="rb-cost">{gp(p.cost)}</span></div>
                            <Stats p={p} />
                            <Access race={race} pos={p.pos} />
                            {p.skills.length > 0 && <div className="skills">{p.skills.map(s => <RuleChip key={s} name={s} className={`skill ${SKILLS_IN_PLAY.has(s) ? '' : 'idle'}`} />)}</div>}
                        </div>
                    </div>
                ))}
            </div>
            {d.noApothecary && <div className="note left">May not hire an Apothecary.</div>}
        </aside>
    );
}

// White is offered for both kits: on a light kit the emblem is drawn in dark ink (see light() in kits.ts).
const KIT_COLOURS = [{ name: 'White', rgb: [230, 230, 230] as RGB }, ...COLOURS];
function ColourPick({ label, value, onChange }: { label: string; value: RGB; onChange: (c: RGB) => void }) {
    const list = KIT_COLOURS;
    const same = (a: RGB, b: RGB) => a.every((v, i) => v === b[i]);
    return (
        <div className="field">
            <span>{label}</span>
            <div className="swatches">
                {list.map(c => (
                    <button key={c.name} type="button" title={c.name} className={`swatch ${same(c.rgb, value) ? 'on' : ''}`} style={{ background: css(c.rgb) }} onClick={() => onChange(c.rgb)} />
                ))}
            </div>
        </div>
    );
}

// ── the builder ─────────────────────────────────────────────────────────

type Tab = 'roster' | 'formations' | 'staff' | 'kit' | 'history';

export function TeamPage({ id, me }: { id: string; me: Me }) {
    const [v, setV] = useState<TeamView | null>(null);
    const [missing, setMissing] = useState(false);
    const [tab, setTab] = useState<Tab>('roster');
    const [err, setErr] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [pending, setPending] = useState<{ body: EntryBody; reason?: string }[]>([]);
    useEffect(() => { api<TeamView>('GET', `/api/teams/${id}`).then(setV, () => setMissing(true)); }, [id]);

    if (missing) return <Page><div className="empty">No such team. Perhaps it was eaten.</div></Page>;
    if (!v) return <Page><div className="empty">Unrolling the roster…</div></Page>;
    const mine = v.team.owner.toLowerCase() === me.username.toLowerCase();

    /** Changes are drafted here and go into the ledger together when saved; the page shows the team as it would stand. */
    const history = v.history ?? [];
    const hired = history.filter(e => e.body.kind === 'hire').length;
    const t = pending.length === 0 ? v.team : foldTeam(id, v.team.owner, [...history, ...pending.map(({ body }, i) => ({ id: 0, teamId: id, body, author: me.username, source: 'manual', at: i }))]);
    const cost = teamCost(t), tv = teamValue(t), warnings = teamWarnings(t);

    const add = (body: EntryBody, reason?: string) => {
        if (!mine || busy) return;
        setErr(null);
        if (body.kind === 'colours' && sameColour(body.colour, body.awayColour)) { setErr('The home and away kits must be different colours.'); return; }
        if (body.kind === 'hire') body = { ...body, pid: `p${hired + pending.filter(p => p.body.kind === 'hire').length + 1}` };   // the server numbers them the same way
        setPending([...pending, { body, ...(reason ? { reason } : {}) }]);
    };
    /** A formation being edited is one draft entry (the latest wins); back to what is saved, and there is none. */
    const setFormation = (format: FormatId, role: FormationRole, spots: Spot[]) => {
        if (!mine || busy) return;
        setErr(null);
        const rest = pending.filter(p => !(p.body.kind === 'formation' && p.body.format === format && p.body.role === role));
        const saved = v.team.formations?.[format]?.[role] ?? [];
        setPending(sameSpots(spots, saved) ? rest : [...rest, { body: { kind: 'formation', format, role, spots } }]);
    };
    /** Save the draft (plus `extra`, for retiring or restoring) as one batch: all of it goes in, or none. */
    const save = async (extra: EntryBody[] = []) => {
        const bodies = [...pending, ...extra.map(body => ({ body }))];
        if (!mine || busy || bodies.length === 0) return;
        setBusy(true); setErr(null);
        try { setV(await api<TeamView>('POST', `/api/teams/${id}/entries`, { entries: bodies })); setPending([]); }
        catch (x) { setErr(x instanceof ApiError ? x.message : 'Something went wrong.'); }
        finally { setBusy(false); }
    };
    const destroy = async () => {
        setBusy(true); setErr(null);
        try { await api('DELETE', `/api/teams/${id}`); go('/teams'); }
        catch (x) { setErr(x instanceof ApiError ? x.message : 'Something went wrong.'); setBusy(false); }
    };

    const roster = teamRoster(t);
    const tabs: [Tab, string][] = [['roster', `Roster (${t.players.length})`], ['formations', 'Formations'], ['staff', 'Staff & gold'], ['kit', 'Kit'], ['history', 'History']];
    const pct = Math.min(100, (cost / BUDGET) * 100);
    // Drafting (own team, roster tab): the squad on the left and the hires on the right, on a wide page. The rulebook notes
    // go under the hires and the save bar floats at the bottom, so hiring never pushes the boxes about.
    const drafting = mine && tab === 'roster';
    const notes = warnings.length > 0 && (
        <div className="notes card parchment">
            <div className="notes-h">Notes from the rulebook <small>(advice only: the coaches decide)</small></div>
            <ul>{warnings.map(w => <li key={w}>{w}</li>)}</ul>
        </div>
    );
    return (
        <Page wide={drafting || tab === 'formations'}>
            <div className="team-head" style={{ ['--kit' as string]: css(t.colour) }}>
                <span className={`tc-banner big ${light(t.colour) ? 'light' : ''}`} style={{ background: css(t.colour) }}><Logo race={t.race} size={48} /></span>
                <div className="grow">
                    <EditableName value={t.name} editable={mine} onSave={name => add({ kind: 'rename', name })} className="page-h" />
                    <div className="sub">{raceName(t.race)} · coached by {mine ? 'thee' : t.owner}{t.retired ? ' · retired' : ''}</div>
                </div>
            </div>

            <div className="budget card parchment">
                <div className="budget-row">
                    <div><small>Spent drafting</small><b className={cost > BUDGET ? 'over' : ''}>{gp(cost)}</b><small> of {gp(BUDGET)}</small></div>
                    <div><small>Team value</small><b>{gp(tv)}</b></div>
                    <div><small>Players</small><b>{t.players.length}</b><small> of 7–11</small></div>
                    <div><small>Treasury</small><b>{gp(t.treasury)}</b></div>
                </div>
                <div className="budget-bar"><i style={{ width: `${pct}%` }} className={cost > BUDGET ? 'over' : ''} /></div>
            </div>

            {!drafting && notes}
            {err && <div className="warn">{err}</div>}

            <div className="tabs">
                {tabs.map(([k, label]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{label}</button>)}
            </div>

            {tab === 'roster' && (
                <div className={drafting ? 'draft' : undefined}>
                <div className="roster">
                    {drafting && <h2 className="section-h">Thy squad <small className="count">{t.players.length} of 7–11</small></h2>}
                    {t.players.length === 0 && <div className="empty">Nobody signed yet. {mine && <a href="#hire">Hire some brutes.</a>}</div>}
                    {t.players.map((p, i) => (
                        <PlayerRow key={p.pid} p={p} race={t.race} sprite={roster.players[i]!.sprite} colour={t.colour} mine={mine} busy={busy}
                                   onRename={name => add({ kind: 'renamePlayer', pid: p.pid, name })}
                                   onStat={(stat, delta) => add({ kind: 'stat', pid: p.pid, stat, delta })}
                                   onValue={delta => add({ kind: 'value', pid: p.pid, delta })}
                                   onVeteran={() => add({ kind: 'veteran', pid: p.pid })}
                                   onCaptain={RACES[t.race]?.specialRules.includes('Team Captain') ? () => add({ kind: 'captain', pid: p.pid }) : undefined}
                                   onSkill={(skill, on) => add({ kind: 'skill', pid: p.pid, skill, add: on })}
                                   onFire={() => { if (confirm(`Let ${p.name} go?`)) add({ kind: 'fire', pid: p.pid }); }} />
                    ))}
                </div>
            {mine && (
                <div className="hire" id="hire">
                    <h2 className="section-h">Hire</h2>
                    {RACES[t.race]!.positions.map(pd => {
                        const n = t.players.filter(p => p.position === pd.pos).length;
                        return (
                            <div key={pd.pos} className="hire-row card parchment">
                                <Sprite sprite={pd.sprites[n % pd.sprites.length]!} colour={t.colour} height={40} />
                                <div className="grow">
                                    <div className="pr-name">{pd.pos} <span className={`count ${n >= pd.limit ? 'full' : ''}`}>{n} / {pd.limit}</span></div>
                                    <Stats p={pd} />
                                    <Access race={t.race} pos={pd.pos} />
                                    <div className="skills">{pd.skills.map(s => <RuleChip key={s} name={s} className="skill" />)}</div>
                                </div>
                                <div className="hire-buy">
                                    <b>{gp(pd.cost)}</b>
                                    <button className="btn pri small" disabled={busy} onClick={() => add({ kind: 'hire', pid: '', position: pd.pos, name: randomName(t.race, pd.pos, t), sprite: n })}>Hire</button>
                                </div>
                            </div>
                        );
                    })}
                    {notes}
                </div>
            )}
                </div>
            )}

            {tab === 'formations' && <Formations t={t} mine={mine} onChange={setFormation} />}

            {tab === 'staff' && <Staff t={t} mine={mine} busy={busy} add={add} />}

            {tab === 'kit' && (
                <div className="card parchment form-card">
                    {mine ? (
                        <>
                            <ColourPick label="Home kit" value={t.colour} onChange={c => add({ kind: 'colours', colour: c, awayColour: t.awayColour })} />
                            <ColourPick label="Away kit (worn on a clash)" value={t.awayColour} onChange={c => add({ kind: 'colours', colour: t.colour, awayColour: c })} />
                        </>
                    ) : <div className="sub">Home kit <span className="swatch on" style={{ background: css(t.colour) }} /> Away kit <span className="swatch on" style={{ background: css(t.awayColour) }} /></div>}
                    <div className="kit-preview">
                        {roster.players.slice(0, 4).map((p, i) => <Sprite key={i} sprite={p.sprite} colour={t.colour} height={44} />)}
                        {roster.players.slice(0, 4).map((p, i) => <Sprite key={`a${i}`} sprite={p.sprite} colour={t.awayColour} height={44} />)}
                    </div>
                    {SPECIAL_RULES && RACES[t.race]!.specialRules.map(r => <div key={r} className="note left"><b>{r}.</b> {SPECIAL_RULES[r]}{!SPECIAL_RULES_IN_PLAY.has(r) && !SPECIAL_RULES_OFF_PITCH.has(r) && <i> (not in play yet)</i>}</div>)}
                </div>
            )}

            {tab === 'history' && <History entries={v.history ?? []} mine={mine} busy={busy} onRevoke={async eid => {
                setBusy(true); setErr(null);
                try { setV(await api<TeamView>('POST', `/api/teams/${id}/entries`, { body: { kind: 'revoke', id: eid } })); }
                catch (x) { setErr(x instanceof ApiError ? x.message : 'Something went wrong.'); }
                finally { setBusy(false); }
            }} />}

            {mine && (
                <div className="team-foot">
                    {t.retired
                        ? <>
                            <button className="btn sec small" disabled={busy} onClick={() => save([{ kind: 'restore' }])}>Bring the team back</button>
                            <button className="link fire" disabled={busy} onClick={() => { if (confirm(`Delete ${t.name} for good? Its roster and whole history are erased, and this cannot be undone.`)) destroy(); }}>Delete permanently</button>
                        </>
                        : <button className="link" disabled={busy} onClick={() => { if (confirm(`Retire ${t.name}? You can bring it back later.${pending.length ? ' Unsaved changes will be saved first.' : ''}`)) save([{ kind: 'retire' }]); }}>Retire this team</button>}
                </div>
            )}
            {mine && pending.length > 0 && (
                <div className="save-bar card parchment floating">
                    <span className="grow"><b>{pending.length}</b> unsaved change{pending.length === 1 ? '' : 's'}{warnings.length > 0 ? ` · ${warnings.length} note${warnings.length === 1 ? '' : 's'} from the rulebook (advice only)` : ' · all in order'}</span>
                    <button className="btn sec small" disabled={busy} onClick={() => { setPending([]); setErr(null); }}>Discard</button>
                    <button className="btn pri small" disabled={busy} onClick={() => save()}>Save changes</button>
                </div>
            )}
        </Page>
    );
}

/** The five characteristics; with `c`, the ones that differ from the position's profile are marked (▲ better, ▼ worse). */
export function Stats({ p, c }: { p: { ma: number; st: number; ag: number; pa: number | null; av: number }; c?: Changes }) {
    return (
        <span className="stat-row">
            {STAT_KEYS.map(k => {
                const t = c?.trend[k] ?? 0;
                return (
                    <span key={k} className={t > 0 ? 'up' : t < 0 ? 'down' : undefined}
                          title={t && c?.base ? `${t > 0 ? 'Improved' : 'Injured'}: the position has ${showStat(k, c.base[k])}` : undefined}>
                        <small>{STAT_LABEL[k]}</small>{showStat(k, p[k])}{t > 0 ? '▲' : t < 0 ? '▼' : ''}
                    </span>
                );
            })}
        </span>
    );
}

function PlayerRow({ p, race, sprite, colour, mine, busy, onRename, onSkill, onStat, onValue, onVeteran, onCaptain, onFire }: {
    p: Team['players'][number]; race: string; sprite: Parameters<typeof Sprite>[0]['sprite']; colour: RGB; mine: boolean; busy: boolean;
    onRename: (n: string) => void; onSkill: (s: string, on: boolean) => void;
    onStat: (stat: StatKey, delta: number) => void; onValue: (delta: number) => void; onVeteran: () => void; onFire: () => void;
    /** Only for a team with the Team Captain rule. */
    onCaptain?: () => void;
}) {
    const lineman = !!position(race, p.position)?.lineman;
    const [picking, setPicking] = useState(false);
    const [adjusting, setAdjusting] = useState(false);
    const [k, setK] = useState('');
    const c = changes(race, p.position, p);
    const baseCost = position(race, p.position)?.cost;
    const valueK = Math.round(Number(k));
    const [q, setQ] = useState('');
    // the position's Primary skills first, then its Secondary ones, then the rest (traits and other categories)
    const access = useMemo(() => skillAccess(race, p.position), [race, p.position]);
    const kind = (k: string) => { const c = skillCategory(k); return access.primary.includes(c as never) ? 0 : access.secondary.includes(c as never) ? 1 : 2; };
    const options = useMemo(() => SKILLS.filter(s => !p.skills.includes(s) && s.toLowerCase().includes(q.toLowerCase())).sort((a, b) => kind(a) - kind(b)), [p.skills, q, access]);
    return (
        <div className="player-row card parchment">
            <Sprite sprite={sprite} colour={colour} height={44} />
            <div className="grow">
                <div className="pr-top">
                    <EditableName value={p.name} editable={mine} onSave={onRename} className="pr-name" />
                    {p.captain && <RuleChip name="Team Captain" className="skill extra">© Captain</RuleChip>}
                    {p.veteran && <RuleChip name="Sevens Veteran" className="skill extra">★ Veteran</RuleChip>}
                    <span className="sub">{p.position} · {gp(p.cost)}{baseCost !== undefined && p.cost !== baseCost ? ` (${gp(baseCost)} ${p.cost > baseCost ? '+' : '−'} ${gp(Math.abs(p.cost - baseCost))})` : ''}</span>
                </div>
                <Stats p={p} c={c} />
                <Access race={race} pos={p.position} />
                <div className="skills">
                    {p.skills.map(s => {
                        const extra = p.extra.includes(s);
                        return (
                            <RuleChip key={s} name={s} className={`skill ${extra ? 'extra' : ''} ${SKILLS_IN_PLAY.has(s) ? '' : 'idle'}`}>
                                {s}{extra && mine && <button className="x" aria-label={`Remove ${s}`} disabled={busy} onClick={() => onSkill(s, false)}>×</button>}
                            </RuleChip>
                        );
                    })}
                    {mine && <button className="skill add" onClick={() => setPicking(!picking)}>{picking ? 'Close' : '+ Skill'}</button>}
                    {mine && <button className="skill add" onClick={() => setAdjusting(!adjusting)}>{adjusting ? 'Done' : 'Stats & value'}</button>}
                    {mine && lineman && !p.veteran && <button className="skill add" disabled={busy} title="One Lineman per Sevens team: MA −1, a re-roll once a game" onClick={onVeteran}>Make Veteran</button>}
                    {mine && onCaptain && !p.captain && !p.skills.some(k => k.startsWith('Loner')) && <button className="skill add" disabled={busy} title="Pro for free" onClick={onCaptain}>Make Captain</button>}
                </div>
                {adjusting && (
                    <div className="adjust">
                        <div className="sub">An advancement or an injury: each change goes in the team's history.</div>
                        <div className="adjust-stats">
                            {STAT_KEYS.map(s => (
                                <div key={s} className="adjust-stat">
                                    <small>{STAT_LABEL[s]}</small>
                                    <button className="btn sec small step" disabled={busy || (s === 'pa' && p.pa === null)} title={`Worse ${STAT_LABEL[s]} (injury)`}
                                            onClick={() => onStat(s, -better(s))}>▼</button>
                                    <b className={c.trend[s] > 0 ? 'up' : c.trend[s] < 0 ? 'down' : undefined}>{showStat(s, p[s])}</b>
                                    <button className="btn sec small step" disabled={busy || (s === 'pa' && p.pa === null)} title={`Better ${STAT_LABEL[s]}`}
                                            onClick={() => onStat(s, better(s))}>▲</button>
                                </div>
                            ))}
                        </div>
                        <div className="adjust-value">
                            <span>Value</span>
                            <input inputMode="numeric" placeholder="e.g. 20 or -10" value={k} onChange={e => setK(e.target.value)} aria-label="Change in value, in thousands" />
                            <span>k</span>
                            <button className="btn sec small" disabled={busy || !Number.isFinite(valueK) || valueK === 0}
                                    onClick={() => { onValue(valueK * 1000); setK(''); }}>Apply</button>
                        </div>
                    </div>
                )}
                {picking && (
                    <div className="picker">
                        <input autoFocus placeholder="Find a skill…" value={q} onChange={e => setQ(e.target.value)} />
                        <div className="picker-list">
                            {options.map(s => (
                                <button key={s} disabled={busy} onClick={() => { onSkill(s, true); setPicking(false); setQ(''); }}>
                                    {s}{kind(s) < 2 && <small> · {kind(s) === 0 ? 'Primary' : 'Secondary'}</small>}{!SKILLS_IN_PLAY.has(s) && <small> · no effect yet</small>}{findRule(s) && <small className="pk-sum">{findRule(s)!.summary}</small>}
                                </button>
                            ))}
                        </div>
                    </div>
                )}
            </div>
            {mine && <button className="link fire" disabled={busy} onClick={onFire}>Let go</button>}
        </div>
    );
}

function Staff({ t, mine, busy, add }: { t: Team; mine: boolean; busy: boolean; add: (b: EntryBody, reason?: string) => void }) {
    const [delta, setDelta] = useState('');
    const [reason, setReason] = useState('');
    const row = (label: string, cost: string, value: number, max: number, set: (n: number) => EntryBody, min = 0) => (
        <div className="staff-row">
            <div className="grow"><b>{label}</b><div className="sub">{cost} · up to {max}</div></div>
            {mine && <button className="btn sec small step" disabled={busy || value <= min} onClick={() => add(set(value - 1))}>−</button>}
            <b className={`staff-n ${value > max ? 'over' : ''}`}>{value}</b>
            {mine && <button className="btn sec small step" disabled={busy} onClick={() => add(set(value + 1))}>+</button>}
        </div>
    );
    const amount = Math.round(Number(delta) * 1000);
    return (
        <div className="card parchment form-card">
            {RACES[t.race]?.specialRules.includes(FAVOUR_RULE) && (
                <div className="staff-row">
                    <div className="grow"><b>Favoured of…</b><div className="sub">The god thy team follows: which star players and inducements it may take. Nothing changes on the pitch.</div></div>
                    {mine
                        ? <div className="seg">{FAVOURS.map(g => <button key={g} className={t.favour === g ? 'on' : ''} disabled={busy} onClick={() => t.favour !== g && add({ kind: 'favour', god: g })}>{g}</button>)}</div>
                        : <b>{t.favour ?? '—'}</b>}
                </div>
            )}
            {row('Team re-rolls', `${gp(REROLL_COST)} each`, t.rerolls, STAFF_LIMITS.rerolls, n => ({ kind: 'staff', rerolls: n }))}
            <div className="staff-row">
                <div className="grow"><b>Apothecary</b><div className="sub">{gp(STAFF_COSTS.apothecary)} · patches up one player a match</div></div>
                {RACES[t.race]?.noApothecary && !t.apothecary ? <span className="sub">Not for {raceName(t.race)}</span>
                    : mine ? <button className={`btn ${t.apothecary ? 'pri' : 'sec'} small`} disabled={busy} onClick={() => add({ kind: 'staff', apothecary: !t.apothecary })}>{t.apothecary ? 'Hired' : 'Hire'}</button> : <b>{t.apothecary ? 'Yes' : 'No'}</b>}
            </div>
            {row('Assistant coaches', `${gp(STAFF_COSTS.assistantCoach)} each`, t.assistantCoaches, STAFF_LIMITS.assistantCoaches, n => ({ kind: 'staff', assistantCoaches: n }))}
            {row('Cheerleaders', `${gp(STAFF_COSTS.cheerleader)} each`, t.cheerleaders, STAFF_LIMITS.cheerleaders, n => ({ kind: 'staff', cheerleaders: n }))}
            {row('Dedicated fans', `first free, then ${gp(STAFF_COSTS.dedicatedFan)} each`, t.fans, STAFF_LIMITS.fanFactor, n => ({ kind: 'staff', fans: n }), STAFF_LIMITS.fanFactorMin)}
            <div className="note left">Cheerleaders, assistant coaches and fans add to the kick-off rolls (Cheering Fans, Brilliant Coaching, Pitch Invasion).</div>
            <div className="treasury">
                <div className="grow"><b>Treasury</b><div className="sub">Kept in step with thy league by hand: every change is noted in the history.</div></div>
                <b className="staff-n">{gp(t.treasury)}</b>
            </div>
            {mine && (
                <form className="treasury-form" onSubmit={e => { e.preventDefault(); if (amount) { add({ kind: 'treasury', delta: amount }, reason.trim() || undefined); setDelta(''); setReason(''); } }}>
                    <input inputMode="decimal" placeholder="± thousands, e.g. 40 or -20" value={delta} onChange={e => setDelta(e.target.value)} />
                    <input placeholder="Why? (optional)" value={reason} onChange={e => setReason(e.target.value)} maxLength={200} />
                    <button className="btn sec small" disabled={busy || !amount}>{amount >= 0 ? 'Add' : 'Take'} {amount ? gp(Math.abs(amount)) : ''}</button>
                </form>
            )}
        </div>
    );
}

/**
 * The team's history, newest first. Any change made on the team page can be taken back (and put back): a misclick
 * costs one tap, and the history keeps both. Changes from a league game are corrected on the game instead.
 */
function History({ entries, mine, busy, onRevoke }: { entries: TeamEntry[]; mine: boolean; busy: boolean; onRevoke: (id: number) => void }) {
    const revoked = revokedBy(entries);
    // Describe each entry against the team as it stood just before it, so names read right.
    const lines = entries.map((e, i) => ({ e, text: describeEntry(e, foldTeam(e.teamId, '', entries.slice(0, i + 1))) }))
        .filter(({ e }) => e.body.kind !== 'revoke').reverse();
    return (
        <div className="history card parchment">
            {lines.map(({ e, text }) => {
                const by = revoked.get(e.id), undoable = mine && e.source === 'manual' && e.body.kind !== 'create';
                const byEntry = by ? entries.find(x => x.id === by) : undefined;
                return (
                    <div key={e.id} className={`hist-line ${by ? 'revoked' : ''}`}>
                        <span className="hist-when">{ago(e.at)}</span>
                        <span className="grow">{by ? <s>{text}</s> : text}{e.reason && <i> “{e.reason}”</i>}{byEntry && <span className="sub"> taken back by {byEntry.author}, {ago(byEntry.at)}</span>}</span>
                        <span className="hist-who">{e.author}{e.source !== 'manual' ? ` · ${e.source.startsWith('league:') ? 'league game' : e.source}` : ''}</span>
                        {undoable && (by
                            ? <button className="link" disabled={busy} onClick={() => onRevoke(by)}>Put back</button>
                            : <button className="link" disabled={busy} onClick={() => onRevoke(e.id)}>Undo</button>)}
                    </div>
                );
            })}
        </div>
    );
}

function EditableName({ value, editable, onSave, className }: { value: string; editable: boolean; onSave: (v: string) => void; className: string }) {
    const [edit, setEdit] = useState<string | null>(null);
    if (edit === null) return (
        <div className={`${className} editable`}>
            {value}{editable && <button className="pencil" aria-label="Rename" onClick={() => setEdit(value)}>✎</button>}
        </div>
    );
    const save = () => { const n = edit.trim(); if (n && n !== value) onSave(n); setEdit(null); };
    return (
        <form className={`${className} editing`} onSubmit={e => { e.preventDefault(); save(); }}>
            <input autoFocus value={edit} maxLength={40} onChange={e => setEdit(e.target.value)} onBlur={save} onKeyDown={e => { if (e.key === 'Escape') setEdit(null); }} />
        </form>
    );
}

function randomName(race: string, pos: string, t: Team) {
    const key = pos.toLowerCase().split(' ')[0]!;
    const pool = PLAYER_NAMES[key] ?? PLAYER_NAMES[race] ?? ['Rookie'];
    const taken = new Set(t.players.map(p => p.name));
    const free = pool.filter(n => !taken.has(n));
    const list = free.length ? free : pool;
    return list[Math.floor(Math.random() * list.length)] ?? 'Rookie';
}


/** A position's skill categories: "Primary G S · Secondary A D", the names on hover. */
function Access({ race, pos }: { race: string; pos: string }) {
    const a = skillAccess(race, pos);
    if (!a.primary.length && !a.secondary.length) return null;
    const L = (cs: typeof a.primary) => cs.map(c => <abbr key={c} title={CATEGORY_NAME[c]}>{CATEGORY_NAME[c][0]}</abbr>);
    return <div className="access">Primary {L(a.primary)}{a.secondary.length > 0 && <> · Secondary {L(a.secondary)}</>}</div>;
}
