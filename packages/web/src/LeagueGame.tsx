// A league game's page. On the table it is a companion for both coaches: a
// score bug, the half and turn, and a "what now" card that walks through the
// pre-game, each kick-off, half time and the post-game, rolling dice when asked
// (or taking the real ones). Quick buttons log touchdowns, casualties, passes
// and notable rolls. In the app the match makes the highlights and the coaches
// do only the post-game here. Then one submits and the other confirms.

import { rulesOf, type Casualty, type KickoffEvent } from '@bb/rules';
import {
    advanceError, CATEGORY_NAME, describeEvent, mayLog, gp, kickoffFor, raceName, SEVENS_BANNED_SKILLS, SEVENS_DRAFT_RAISE, SEVENS_MAX_FANS, sevensAdvanceValue, SIDES, skillAccess,
    skillTable, teamValue, weatherFor,
    type Learnable, type SkillPick,
    type CasHow, type GameView, type LoggedEvent, type Me, type Side, type TableEvent, type Team,
} from '@bb/shared';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { api, ApiError } from './api';
import { link } from './nav';
import { Logo, Page } from './Shell';
import { css, light } from './kits';
import { WEATHER_EFFECT } from './text';

const other = (s: Side): Side => (s === 'home' ? 'away' : 'home');
const errText = (x: unknown) => (x instanceof ApiError ? x.message : 'Something went wrong.');
/** What the page sends: an event (the server fills in what it decides, such as the dice when it rolls them). */
type Ev = { k: TableEvent['k'] } & Record<string, unknown>;
/** Log an event; with `roll`, the server rolls its dice. */
type Add = (b: Ev | TableEvent, roll?: boolean) => void;

/**
 * Whose this event is now (each roll belongs to one coach): `mine` when this viewer may log it, else the coach to wait
 * for; `ok` false when it isn't due at all. The server checks the same rules (`mayLog`).
 */
function owner(g: GameView, b: Ev): { ok: boolean; mine: boolean; coach: string } {
    const probe = { ...b, ...(b.k === 'weather' || b.k === 'kickoff' ? { dice: [1, 1] } : {}) } as TableEvent;
    const r = mayLog(probe, g.state, g.mode === 'table' ? g.log : g.log.filter(e => e.id > 0), g.matchOver);
    if ('error' in r) return { ok: false, mine: false, coach: '' };
    return { ok: true, mine: r.by === 'either' || r.by === g.me.side || g.me.commissioner, coach: r.by === 'either' ? '' : g.coaches[r.by] };
}
function Wait({ coach, what }: { coach: string; what: string }) {
    return <div className="waiting">Waiting for <b>{coach}</b> to {what}…</div>;
}

/** What each kick-off result asks of the coaches (a reminder: the rulebook has the detail). */
function kickoffText(ev: KickoffEvent, ruleset: GameView['ruleset']): string {
    const K = rulesOf({ ruleset }).kickoff;
    if (ruleset === 'bb7') return SEVENS_KICKOFF[ev] ?? '';
    switch (ev) {
        case 'Get the Ref': return 'Each team gets a free Bribe for this game.';
        case 'Time-Out': return `If the kicking team’s turn marker is on turn ${K.timeOutFrom} or later, both markers go back one; otherwise both go forward one.`;
        case 'Solid Defence': case 'Alert Defence': return `The kicking team may set up D3+${K.fourPlus} of its open players again.`;
        case 'High Kick': return 'One open player of the receiving team may move to the square the ball will land on.';
        case 'Cheering Fans': return 'Each coach rolls a D6 and adds their cheerleaders: the higher rolls on the Prayers to Nuffle table.';
        case 'Brilliant Coaching': return 'Each coach rolls a D6 and adds their assistant coaches: the higher gets a free re-roll for this drive.';
        case 'Changing Weather': return 'Roll again for the weather (below). Perfect Conditions: the ball scatters before it lands.';
        case 'Quick Snap': return `The receiving team may move D3+${K.snapPlus} open players one square each.`;
        case 'Charge!': return `The kicking team may activate D3+${K.chargePlus} open players to move (one may Blitz).`;
        case 'Dodgy Snack': return 'Each coach rolls a D6: the lower picks a random player who is off his food (see the rulebook).';
        case 'Pitch Invasion': return 'Each coach rolls a D6 and adds their fan factor: the lower has players Stunned by the crowd.';
    }
}

/** The Sevens kick-off table (Spike! Journal 22), in short. */
const SEVENS_KICKOFF: Partial<Record<KickoffEvent, string>> = {
    'Get the Ref': 'Each team gets a free Bribe; use it this game or lose it.',
    'Time-Out': 'Kicking team’s marker on turn 5 or 6: both markers go back one. Otherwise both go forward one.',
    'Alert Defence': 'The kicking team may move up to D3+1 open players one square each (No Man’s Land allowed).',
    'High Kick': 'If the ball will land in the receiving half (not No Man’s Land), one open receiving player may be placed under it.',
    'Cheering Fans': 'Each coach rolls D6 + cheerleaders: the first Block of the higher roller’s next turn gets an extra assist (both on a tie).',
    'Brilliant Coaching': 'Each coach rolls D6 + assistant coaches: the higher (both on a tie) gets a free re-roll for this drive.',
    'Changing Weather': 'Roll again for the weather (below). Perfect Conditions: the ball scatters three times before it lands.',
    'Quick Snap': 'The receiving team may move up to D3+1 open players one square each (No Man’s Land allowed).',
    'Charge!': 'The kicking team activates up to D3+1 open players for a free Move (one may Blitz, one Throw Team-mate, one Kick Team-mate). A fall ends the Charge.',
    'Dodgy Snack': 'Each coach rolls a D6: the lower (both on a tie) picks a random player on the pitch and rolls: 2+ −1 MA and AV this drive; 1 he spends the drive in the Reserves.',
    'Pitch Invasion': 'Each coach rolls D6 + fan factor: the lower (both on a tie) has one random player on the pitch Placed Prone and Stunned.',
};

export function LeagueGame({ id, me }: { id: string; me: Me }) {
    const [g, setG] = useState<GameView | null>(null);
    const [err, setErr] = useState<string | null>(null);
    const [missing, setMissing] = useState(false);
    const load = useCallback(() => api<GameView>('GET', `/api/games/${id}`).then(setG, x => { if (x instanceof ApiError && x.status === 404) setMissing(true); else setErr(errText(x)); }), [id]);
    useEffect(() => { load(); }, [load]);
    // both coaches may have the page open on their phones: keep it fresh
    useEffect(() => {
        if (g && g.status === 'confirmed') return;
        const t = window.setInterval(() => { if (document.visibilityState === 'visible') load(); }, 5000);
        return () => window.clearInterval(t);
    }, [g?.status, load]);
    const add: Add = async (body, roll) => {
        setErr(null);
        try { setG(await api<GameView>('POST', `/api/games/${id}/events`, { body: roll ? { ...body, roll: true } : body })); } catch (x) { setErr(errText(x)); }
    };
    const result = async (action: string, reason?: string) => {
        setErr(null);
        try { setG(await api<GameView>('POST', `/api/games/${id}/result`, { action, reason })); } catch (x) { setErr(errText(x)); }
    };
    if (missing) return <Page><div className="empty">No such game.</div><a className="btn sec" {...link('/leagues')}>Leagues</a></Page>;
    if (!g) return <Page>{err ? <div className="warn">{err}</div> : <div className="empty">Fetching the game sheet…</div>}</Page>;

    const canWrite = (!!g.me.side || g.me.commissioner) && (g.status === 'live' || g.status === 'disputed');
    return (
        <Page wide>
            <div>
                <a className="link back" {...link(`/leagues/${g.leagueId}`)}>← {g.leagueName}</a>
            </div>
            <ScoreBug g={g} />
            {err && <div className="warn sticky">{err}</div>}
            <div className="game-cols">
                <div className="game-main">
                    {g.mode === 'app' && <AppMatch g={g} />}
                    {canWrite && g.mode === 'table' && g.state && <Companion g={g} add={add} />}
                    {canWrite && g.mode === 'app' && g.matchOver && <PostGame g={g} add={add} />}
                    <Result g={g} result={result} />
                </div>
                <div className="game-side">
                    <Timeline g={g} add={add} canWrite={canWrite} />
                </div>
            </div>
        </Page>
    );
}

// ── the score bug ───────────────────────────────────────────────────────

function ScoreBug({ g }: { g: GameView }) {
    const s = g.state;
    const score = s ? s.score : g.report.score;
    const side = (x: Side) => {
        const t = g.teams[x];
        return (
            <div className={`sb-side ${x} ${s?.acting === x ? 'acting' : ''}`}>
                <span className={`tc-banner ${light(t.colour) ? 'light' : ''}`} style={{ background: css(t.colour) }}><Logo race={t.race} size={30} /></span>
                <div>
                    <div className="sb-team">{t.name}</div>
                    <div className="sb-coach">{raceName(t.race)} · {g.coaches[x]}{s ? ` · turn ${s.turns[x]}/${s.turnsPerHalf}` : ''}</div>
                </div>
            </div>
        );
    };
    const where = !s ? (g.mode === 'app' ? (g.matchOver ? 'Full time' : 'Played in the app') : '')
        : s.step === 'postgame' || s.step === 'done' ? (s.conceded ? `${g.teams[s.conceded].name} conceded` : 'Full time')
        : s.step === 'play' && s.acting ? `Half ${s.half} · ${g.teams[s.acting].name} to play`
        : s.step === 'halfTime' ? 'Half time' : s.half === 1 && s.turns.home + s.turns.away === 0 ? 'Before kick-off' : `Half ${s.half} · kick-off`;
    return (
        <div className="scorebug card parchment">
            {side('home')}
            <div className="sb-mid">
                <div className="sb-score">{score.home} – {score.away}</div>
                <div className="sb-when">{where}</div>
                {s?.weather && <div className="sb-weather" title={WEATHER_EFFECT[s.weather]}>{s.weather}</div>}
            </div>
            {side('away')}
        </div>
    );
}

function AppMatch({ g }: { g: GameView }) {
    if (!g.matchId) return null;
    return (
        <section className="card parchment">
            <div className="sub">{g.matchOver ? 'The match is over: the referee’s highlights are on the right. Now for the post-game.' : 'This game is played in the app. Its highlights appear here as it goes.'}</div>
            <a className={`btn ${g.matchOver ? 'sec' : 'pri'}`} {...link(`/m/${g.matchId}`)}>{g.matchOver ? 'See the match' : g.me.side ? 'Play the match' : 'Watch the match'}</a>
        </section>
    );
}

// ── dice ────────────────────────────────────────────────────────────────

/** Pick dice by hand (real dice on the table) or let the app roll them. */
/** Real dice typed in, or "Roll for me": the server rolls (a phone never does). */
function Dice({ n, sides = 6, label, go, roll, cta = 'Done' }: { n: number; sides?: number; label?: ReactNode; go: (dice: number[]) => void; roll?: () => void; cta?: string }) {
    const [dice, setDice] = useState<(number | null)[]>(Array(n).fill(null));
    const ready = dice.every(x => x !== null);
    return (
        <div className="dice-pick">
            {label && <div className="dp-label">{label}</div>}
            {dice.map((v, i) => (
                <div key={i} className="dp-row">
                    {Array.from({ length: sides }, (_, k) => k + 1).map(f => (
                        <button key={f} className={`die-btn ${v === f ? 'on' : ''}`} onClick={() => setDice(dice.map((x, j) => (j === i ? f : x)))}>{f}</button>
                    ))}
                </div>
            ))}
            <div className="btns two">
                {roll ? <button className="btn sec" onClick={roll}>Roll for me</button> : <span />}
                <button className="btn pri" disabled={!ready} onClick={() => go(dice as number[])}>{cta}{ready && n > 1 ? ` (${(dice as number[]).reduce((a, b) => a + b, 0)})` : ''}</button>
            </div>
        </div>
    );
}

// ── the companion ───────────────────────────────────────────────────────

function Step({ title, children }: { title: string; children: ReactNode }) {
    return (
        <section className="card parchment step-card">
            <h2 className="card-h">{title}</h2>
            {children}
        </section>
    );
}

function Companion({ g, add }: { g: GameView; add: Add }) {
    const s = g.state!;
    const T = (x: Side) => g.teams[x].name;
    const [sheet, setSheet] = useState<Kind | null>(null);
    const R = rulesOf({ ruleset: g.ruleset });
    let card: ReactNode = null;
    switch (s.step) {
        case 'fans':
            card = (
                <Step title="1 · The fans">
                    <div className="sub">Each coach rolls a D3 and adds the team’s dedicated fans: that’s the fan factor, used for the kick-off table and the winnings.</div>
                    {SIDES.filter(x => s.fanFactor[x] === undefined).map(x => <FansRoll key={x} g={g} side={x} add={add} />)}
                </Step>
            );
            break;
        case 'weather':
            card = (
                <Step title="2 · The weather">
                    <div className="sub">Roll 2D6 on the weather table.</div>
                    <Roll2 g={g} k="weather" what="roll the weather" add={add} />
                </Step>
            );
            break;
        case 'pregame': {
            const short = SIDES.filter(x => g.teams[x].players.length < R.onPitch);
            const tv = { home: teamValue(g.teams.home), away: teamValue(g.teams.away) };
            const under = tv.home === tv.away ? null : tv.home < tv.away ? 'home' : 'away';
            card = (
                <Step title="3 · Before kick-off">
                    <div className="sub">{s.weather}: {WEATHER_EFFECT[s.weather!] || 'no effect on play.'}</div>
                    <ul className="checklist">
                        <li><b>Journeymen</b>: {short.length ? short.map(x => `${T(x)} fields only ${g.teams[x].players.length} and takes on ${R.onPitch - g.teams[x].players.length} journeymen (Loner ${g.ruleset === 'bb7' ? '5+' : '4+'})`).join('; ') : `both teams can field ${R.onPitch}.`}</li>
                        <li><b>Inducements</b>: {under ? `${T(under)} is the underdog by ${gp(Math.abs(tv.home - tv.away))} and gets that much petty cash (the favourite may spend treasury first).` : 'the teams are level: inducements only from the treasury.'}</li>
                        {g.ruleset === 'bb11' && <li><b>Prayers to Nuffle</b>: the underdog rolls on the table for the difference in value.</li>}
                        <li><b>The toss</b>: the winner chooses to kick or receive.</li>
                    </ul>
                    {owner(g, { k: 'toss' }).mine ? (
                        <>
                            <div className="field"><span>Who kicks off? (after the toss)</span></div>
                            <div className="btns two">
                                {SIDES.map(x => <button key={x} className="btn sec" onClick={() => add({ k: 'toss', kicking: x })}>{T(x)} kick</button>)}
                            </div>
                        </>
                    ) : <Wait coach={g.coaches.home} what="record the toss" />}
                </Step>
            );
            break;
        }
        case 'kickoff': case 'halfTime': {
            const kicker = s.kicking ?? 'home';
            card = (
                <Step title={s.step === 'halfTime' ? 'Half time' : s.half === 1 && s.turns.home + s.turns.away === 0 ? '4 · The first kick-off' : 'Kick-off'}>
                    {s.step === 'halfTime' && <ul className="checklist"><li>Knocked-out players roll a D6: on 4+ they come back.</li><li>Secret weapons are sent off.</li><li>Re-rolls are back to full.</li></ul>}
                    {s.step === 'kickoff' && s.turns.home + s.turns.away > 0 && <ul className="checklist"><li>Secret weapons are sent off.</li><li>Knocked-out players roll a D6: on 4+ they come back.</li></ul>}
                    <div className="sub"><b>{T(kicker)}</b> set up first, then <b>{T(other(kicker))}</b>. {T(kicker)} kick; then roll 2D6 on the kick-off table.</div>
                    <Roll2 g={g} k="kickoff" what="roll on the kick-off table" add={add} />
                </Step>
            );
            break;
        }
        case 'play': {
            const a = s.acting!;
            const first = s.turns[a] === s.turns[other(a)] + 1 || s.turns[other(a)] === 0;
            card = (
                <Step title={`Half ${s.half} · Turn ${s.turns[a]} of ${s.turnsPerHalf}`}>
                    <div className="turn-now"><b>{T(a)}</b> to play</div>
                    {s.kickoff && first && (
                        <div className="kickoff-note">
                            <b>Kick-off: {s.kickoff}.</b> {kickoffText(s.kickoff, g.ruleset)}
                            {s.weatherDue && <Roll2 g={g} k="weather" what="roll the new weather" label="New weather" add={add} />}
                        </div>
                    )}
                    {owner(g, { k: 'endTurn' }).mine
                        ? <button className="btn pri wide" onClick={() => add({ k: 'endTurn' })}>End of {T(a)}’s turn</button>
                        : <Wait coach={g.coaches[a]} what="end the turn" />}
                    <div className="sub">A turnover ends the turn too. A touchdown ends the drive: log it below and the app sets up the next kick-off.</div>
                </Step>
            );
            break;
        }
        case 'postgame': case 'done':
            card = <PostGame g={g} add={add} />;
            break;
    }
    const inPlay = s.step === 'play' || s.step === 'kickoff' || s.step === 'halfTime';
    return (
        <>
            {card}
            {inPlay && (
                <section className="section">
                    <h2 className="section-h">It happened</h2>
                    <div className="quick">
                        {QUICK.map(([k, label]) => <button key={k} className={`btn ${k === 'td' ? 'pri' : 'sec'} small`} onClick={() => setSheet(k)}>{label}</button>)}
                    </div>
                    {sheet && <EventSheet kind={sheet} g={g} close={() => setSheet(null)} add={b => { add(b); setSheet(null); }} />}
                    <details className="fix">
                        <summary>Fix the clock, or a concession</summary>
                        <ClockFix g={g} add={add} />
                        <div className="btns two">
                            {SIDES.filter(x => owner(g, { k: 'concede', side: x }).mine).map(x => <button key={x} className="btn sec small" onClick={() => { if (confirm(`${T(x)} concede the game?`)) add({ k: 'concede', side: x }); }}>{T(x)} concede</button>)}
                        </div>
                    </details>
                </section>
            )}
        </>
    );
}

function ClockFix({ g, add }: { g: GameView; add: Add }) {
    const s = g.state!;
    const [half, setHalf] = useState(Math.min(s.half, 2));
    const [turns, setTurns] = useState(s.turns);
    const [acting, setActing] = useState<Side>(s.acting ?? 'home');
    const n = (v: number, f: (x: number) => void) => <input type="number" min={0} max={s.turnsPerHalf} value={v} onChange={e => f(Math.max(0, Math.min(s.turnsPerHalf, Number(e.target.value) || 0)))} />;
    return (
        <div className="num-row wrap">
            <span>Half {n(half, x => setHalf(Math.max(1, Math.min(2, x))))}</span>
            <span>{g.teams.home.name} turn {n(turns.home, x => setTurns({ ...turns, home: x }))}</span>
            <span>{g.teams.away.name} turn {n(turns.away, x => setTurns({ ...turns, away: x }))}</span>
            <select className="select" value={acting} onChange={e => setActing(e.target.value as Side)}>{SIDES.map(x => <option key={x} value={x}>{g.teams[x].name} to play</option>)}</select>
            <button className="btn sec small" onClick={() => add({ k: 'clock', half, turns, acting })}>Set</button>
        </div>
    );
}

// ── logging what happened ───────────────────────────────────────────────

type Kind = 'td' | 'cas' | 'ko' | 'completion' | 'interception' | 'deflection' | 'ttm' | 'sentOff' | 'note';
const QUICK: [Kind, string][] = [
    ['td', 'Touchdown!'], ['cas', 'Casualty'], ['ko', 'KO'], ['completion', 'Completion'], ['interception', 'Interception'],
    ['deflection', 'Deflection'], ['ttm', 'Superb throw'], ['sentOff', 'Sent off'], ['note', 'Notable roll'],
];
const CAS: [Casualty, string][] = [['bh', 'Badly hurt'], ['sh', 'Seriously hurt'], ['si', 'Seriously injured'], ['li', 'Lasting injury'], ['dead', 'Dead']];
const HOW: [CasHow, string][] = [['block', 'Block'], ['foul', 'Foul'], ['crowd', 'Crowd'], ['other', 'Other']];

/** A player of a team, from its roster as it was at kick-off, or another (a journeyman) by name. */
function PlayerPick({ team, value, onChange, label, optional }: {
    team: Team; value: { player?: string; name?: string }; onChange: (v: { player?: string; name?: string }) => void; label: string; optional?: boolean;
}) {
    const [other, setOther] = useState(false);
    return (
        <label className="field"><span>{label}</span>
            <select className="select" value={other ? '?' : value.player ?? ''} onChange={e => {
                const v = e.target.value;
                if (v === '?') { setOther(true); onChange({ name: '' }); return; }
                setOther(false);
                const p = team.players.find(x => x.pid === v);
                onChange(p ? { player: p.pid, name: p.name } : {});
            }}>
                <option value="">{optional ? '— nobody in particular —' : 'Pick a player…'}</option>
                {team.players.map((p, i) => <option key={p.pid} value={p.pid}>#{i + 1} {p.name} ({p.position})</option>)}
                <option value="?">Someone else (a journeyman, a star)…</option>
            </select>
            {other && <input value={value.name ?? ''} onChange={e => onChange({ name: e.target.value })} maxLength={60} placeholder="His name" />}
        </label>
    );
}

function EventSheet({ kind, g, add, close }: { kind: Kind; g: GameView; add: Add; close: () => void }) {
    const s = g.state;
    const [side, setSide] = useState<Side>(s?.acting ?? g.me.side ?? 'home');
    const [who, setWho] = useState<{ player?: string; name?: string }>({});
    const [victim, setVictim] = useState<{ player?: string; name?: string }>({});
    const [result, setResult] = useState<Casualty>('bh');
    const [how, setHow] = useState<CasHow>('block');
    const [text, setText] = useState('');
    const [dice, setDice] = useState('');
    const label = QUICK.find(q => q[0] === kind)![1];
    // casualties and KOs are entered from the victim's side: "whose player was hurt?"
    const victimSide = kind === 'cas' || kind === 'ko';
    const team = g.teams[side], opp = g.teams[other(side)];
    const named = (v: { player?: string; name?: string }) => !!v.player || !!v.name?.trim();
    const build = (): TableEvent | null => {
        const p = (v: { player?: string; name?: string }) => ({ ...(v.player ? { player: v.player } : {}), ...(v.name?.trim() ? { name: v.name.trim() } : {}) });
        switch (kind) {
            case 'cas': {
                if (!named(victim)) return null;
                const by = how === 'block' || how === 'foul' ? p(who) : {};
                return { k: 'cas', side: other(side), ...by, ...(victim.player ? { victim: victim.player } : {}), ...(victim.name?.trim() ? { victimName: victim.name.trim() } : {}), result, how };
            }
            case 'ko': return named(victim) ? { k: 'ko', side: other(side), ...(victim.player ? { victim: victim.player } : {}), ...(victim.name?.trim() ? { victimName: victim.name.trim() } : {}) } : null;
            case 'note': {
                const ds = dice.split(/[\s,+]+/).map(Number).filter(n => Number.isInteger(n) && n >= 1 && n <= 20).slice(0, 6);
                return text.trim() ? { k: 'note', side, text: text.trim(), ...(ds.length ? { dice: ds } : {}) } : null;
            }
            default: return named(who) || kind !== 'td' ? { k: kind, side, ...p(who) } : null;
        }
    };
    const ev = build();
    return (
        <div className="card parchment sheet-card">
            <h3 className="card-h">{label}</h3>
            <div className="field"><span>{victimSide ? 'Whose player went down?' : kind === 'note' ? 'Whose roll?' : 'Which team?'}</span>
                <div className="seg">{SIDES.map(x => <button key={x} className={side === x ? 'on' : ''} onClick={() => { setSide(x); setWho({}); setVictim({}); }}>{g.teams[x].name}</button>)}</div>
            </div>
            {victimSide && <PlayerPick team={team} value={victim} onChange={setVictim} label="The player" />}
            {kind === 'cas' && (
                <>
                    <div className="field"><span>Result{g.ruleset === 'bb7' ? ' (Sevens injury table: 10 badly hurt, 11 seriously hurt, 12 dead)' : ''}</span><div className="seg wrap">{CAS.filter(([k]) => g.ruleset !== 'bb7' || k === 'bh' || k === 'sh' || k === 'dead').map(([k, l]) => <button key={k} className={result === k ? 'on' : ''} onClick={() => setResult(k)}>{l}</button>)}</div></div>
                    <div className="field"><span>How</span><div className="seg four">{HOW.map(([k, l]) => <button key={k} className={how === k ? 'on' : ''} onClick={() => setHow(k)}>{l}</button>)}</div></div>
                    {(how === 'block' || how === 'foul') && <PlayerPick team={opp} value={who} onChange={setWho} label={how === 'block' ? 'Who hit him (gets the SPP)' : 'Who fouled him'} optional />}
                    {result === 'li' && g.ruleset !== 'bb7' && <div className="sub">Lasting injury: note which characteristic on the team page after the game.</div>}
                </>
            )}
            {!victimSide && kind !== 'note' && <PlayerPick team={team} value={who} onChange={setWho} label="The player" optional={kind !== 'td'} />}
            {kind === 'note' && (
                <>
                    <label className="field"><span>What happened</span><input value={text} onChange={e => setText(e.target.value)} maxLength={200} placeholder="Snake eyes on a 2+ dodge, with the ball" /></label>
                    <label className="field"><span>The dice (optional)</span><input value={dice} onChange={e => setDice(e.target.value)} placeholder="1 1" inputMode="numeric" /></label>
                </>
            )}
            <div className="btns two">
                <button className="btn sec" onClick={close}>Cancel</button>
                <button className="btn pri" disabled={!ev} onClick={() => ev && add(ev)}>Log it</button>
            </div>
        </div>
    );
}

// ── the post-game ───────────────────────────────────────────────────────

/** A team's fan factor: D3 + its dedicated fans (the server adds the fans). */
function FansRoll({ g, side, add, post }: { g: GameView; side: Side; add: Add; post?: boolean }) {
    const t = g.teams[side];
    if (!owner(g, { k: 'fans', side }).mine) return <Wait coach={g.coaches[side]} what={`roll ${t.name}’s fans`} />;
    return <Dice n={1} sides={3} label={<>{post ? 'Fan factor of ' : ''}<b>{t.name}</b>: D3 + {t.fans} dedicated fans</>}
        go={([v]) => add({ k: 'fans', side, d3: v! })} roll={() => add({ k: 'fans', side }, true)} />;
}

/** 2D6 for the weather or the kick-off, for the coach whose roll it is. */
function Roll2({ g, k, what, label, add }: { g: GameView; k: 'weather' | 'kickoff'; what: string; label?: string; add: Add }) {
    const o = owner(g, { k });
    if (!o.ok) return null;
    if (!o.mine) return <Wait coach={o.coach} what={what} />;
    return <Dice n={2} label={label} go={([a, b]) => add({ k, dice: [a!, b!] })} roll={() => add({ k }, true)} />;
}

function PostGame({ g, add }: { g: GameView; add: Add }) {
    const r = g.report;
    const T = (x: Side) => g.teams[x].name;
    const mvpDone = (x: Side) => r.mvp[x] !== undefined;
    const logged = (k: TableEvent['k'], x: Side) => g.log.some(e => e.body.k === k && 'side' in e.body && e.body.side === x && e.id > 0);
    const fansIn = (x: Side) => r.fanFactor[x] !== undefined;
    return (
        <Step title="After the game">
            {SIDES.filter(x => !fansIn(x)).map(x => <FansRoll key={`f${x}`} g={g} side={x} add={add} post />)}
            {g.advancement === 'sevens' ? (
                <>
                    <div className="sub"><b>Player advancement</b> (Sevens: no SPP): one player of each team gains a random skill — never Leader or Pro, and not a player taken out as a casualty this game.</div>
                    {SIDES.map(x => <AdvancePick key={x} g={g} side={x} add={add} />)}
                    <Offers g={g} add={add} />
                </>
            ) : (
                <>
                    <div className="sub"><b>Most Valuable Player</b>: each team names its MVP. Nominate up to six players and roll for one, or pick at random below.</div>
                    {SIDES.map(x => <MvpPick key={x} g={g} side={x} done={mvpDone(x)} add={add} />)}
                </>
            )}
            {r.winnings && (
                <div className="sub"><b>Winnings</b>: {T('home')} {gp(r.winnings.home)}, {T('away')} {gp(r.winnings.away)} (fan attendance {(r.fanFactor.home ?? 0) + (r.fanFactor.away ?? 0)} ÷ 2, plus touchdowns, ×10k{r.conceded ? '; the conceding team’s go to the other' : ''}).</div>
            )}
            <div className="sub"><b>Dedicated fans</b>: the winner rolls a D6 and gains one on a roll at least equal to its dedicated fans; the loser loses one if the roll is below them. A draw changes nothing.{g.ruleset === 'bb7' ? ` In Sevens they stay between 1 and ${SEVENS_MAX_FANS}.` : ''}</div>
            {SIDES.filter(x => !logged('postFans', x)).map(x => owner(g, { k: 'postFans', side: x }).mine
                ? <Dice key={`p${x}`} n={1} label={<><b>{T(x)}</b> ({g.teams[x].fans} dedicated fans{r.winner === x ? ', won' : r.winner ? ', lost' : ', drew'})</>} go={([v]) => add({ k: 'postFans', side: x, die: v! })} roll={() => add({ k: 'postFans', side: x }, true)} />
                : <Wait key={`p${x}`} coach={g.coaches[x]} what="roll for the dedicated fans" />)}
            {g.state?.step === 'done' && <div className="sub">All done: submit the result below.</div>}
            {g.advancement === 'sevens' && <div className="sub">No firing after a Sevens game, and no temporary retirement.</div>}
        </Step>
    );
}

/** Players hurt this game (they can't advance). */
const hurt = (g: GameView, side: Side) => new Set(g.report.injuries.filter(i => i.side === side && i.player).map(i => i.player!));
function AdvancePick({ g, side, add }: { g: GameView; side: Side; add: Add }) {
    const t = g.teams[side];
    const done = g.report.advances.find(a => a.side === side);
    const [pick, setPick] = useState<SkillPick>('primary');
    const [pid, setPid] = useState('');
    const [cat, setCat] = useState<Learnable | null>(null);
    const [picks, setPicks] = useState(['', '', '']);
    if (done) return <div className="sub"><b>{t.name}</b>: {done.name} learns <b>{done.skill}</b> ({done.cat === 'primary' ? 'Primary' : 'Secondary'}).</div>;
    if (!owner(g, { k: 'advance', side }).mine) return <Wait coach={g.coaches[side]} what={`give a ${t.name} player his new skill`} />;
    const out = hurt(g, side);
    const eligible = t.players.filter(p => !out.has(p.pid));
    // the Secondary path: the server picks the player, then rolls his two skills
    const own = [...g.log].reverse().filter(e => e.id > 0);
    const rp = own.find(e => e.body.k === 'randomPlayer' && e.body.side === side)?.body as Extract<TableEvent, { k: 'randomPlayer' }> | undefined;
    const sr = own.find(e => e.body.k === 'skillRoll' && e.body.side === side)?.body as Extract<TableEvent, { k: 'skillRoll' }> | undefined;
    const p = t.players.find(x => x.pid === (pick === 'primary' ? pid : rp?.player));
    const access = p ? skillAccess(t.race, p.position) : null;
    const cats = access ? (pick === 'primary' ? access.primary : access.secondary) : [];
    const ok = (k: string) => !!p && !advanceError(t, p.pid, k, pick, g.advancement === 'sevens');
    const choices = cat ? skillTable(cat).filter(ok) : [];
    const value = (k: string) => (p ? ` (value +${gp(sevensAdvanceValue(pick, p.extra.length, k))})` : '');
    const reset = (x: Partial<{ pick: SkillPick; pid: string }>) => { if (x.pick) setPick(x.pick); if (x.pid !== undefined) setPid(x.pid); setCat(null); setPicks(['', '', '']); };
    const options = picks.filter(Boolean);
    const primary = (more: Record<string, unknown>, roll?: boolean) => p && add({ k: 'advance', side, player: p.pid, name: p.name, skill: '', cat: 'primary', options, ...more }, roll);
    return (
        <div className="advance card-inset">
            <div className="field"><span>{t.name}: a new skill for one player</span>
                <div className="seg">
                    <button className={pick === 'primary' ? 'on' : ''} onClick={() => reset({ pick: 'primary' })}>Primary (choose the player)</button>
                    <button className={pick === 'secondary' ? 'on' : ''} onClick={() => reset({ pick: 'secondary' })}>Secondary (random player)</button>
                </div>
            </div>
            {pick === 'primary' ? (
                <label className="field"><span>The player (not one hurt this game)</span>
                    <select className="select" value={pid} onChange={e => reset({ pid: e.target.value })}>
                        <option value="">Pick a player…</option>
                        {eligible.map(q => <option key={q.pid} value={q.pid}>{q.name} ({q.position} · Primary {letters(skillAccess(t.race, q.position).primary)})</option>)}
                    </select>
                </label>
            ) : rp ? (
                <div className="sub">The dice picked <b>{rp.name}</b>{p ? ` (${p.position})` : ''}.</div>
            ) : (
                <button className="btn sec small" onClick={() => add({ k: 'randomPlayer', side }, true)}>Pick the player at random</button>
            )}
            {p && !(pick === 'secondary' && sr && sr.player === p.pid) && (
                <div className="field"><span>{pick === 'primary' ? 'Primary' : 'Secondary'} category</span>
                    {cats.length ? <div className="seg wrap">{cats.map(c => <button key={c} className={cat === c ? 'on' : ''} onClick={() => { setCat(c); setPicks(['', '', '']); }}>{CATEGORY_NAME[c]}</button>)}</div>
                        : <div className="sub">{p.position} has no {pick === 'primary' ? 'Primary' : 'Secondary'} category.</div>}
                </div>
            )}
            {p && cat && pick === 'primary' && (
                <>
                    <div className="sub">Three {CATEGORY_NAME[cat]} skills: thou, thine opponent, thou again. Then a D3.</div>
                    {['1 · thy pick', '2 · thine opponent’s pick', '3 · thy pick'].map((l, i) => (
                        <label key={i} className="field"><span>{l}</span>
                            <select className="select" value={picks[i]} onChange={e => setPicks(picks.map((x, j) => (j === i ? e.target.value : x)))}>
                                <option value="">—</option>
                                {choices.filter(k => k === picks[i] || !picks.includes(k)).map(k => <option key={k} value={k}>{k}{value(k)}</option>)}
                            </select>
                        </label>
                    ))}
                    {choices.length < 3 && <div className="sub">Fewer than three {CATEGORY_NAME[cat]} skills left for him: name what there is.</div>}
                    {options.length > 0 && options.length >= Math.min(3, choices.length) && (
                        <Dice n={1} sides={3} label="The D3" cta="Learn it" go={([v]) => primary({ d3: v })} roll={() => primary({}, true)} />
                    )}
                </>
            )}
            {p && pick === 'secondary' && (
                sr && sr.player === p.pid ? (
                    <>
                        <div className="sub">Rolled on the {sr.category} table [{sr.dice.join(', ')}]: keep one.</div>
                        <div className="btns two">
                            {sr.options.map(k => <button key={k} className="btn pri small" onClick={() => add({ k: 'advance', side, player: p.pid, name: p.name, skill: k, cat: 'secondary' })}>{k}{value(k)}</button>)}
                        </div>
                    </>
                ) : cat ? (
                    <Dice n={4} label={<>Two skills from the {CATEGORY_NAME[cat]} table: for each, a D6 for the half (1–3, 4–6) then a D6 for the row</>} cta="Look them up"
                        go={dice => add({ k: 'skillRoll', side, category: cat, dice })} roll={() => add({ k: 'skillRoll', side, category: cat }, true)} />
                ) : null
            )}
        </div>
    );
}

const letters = (cats: Learnable[]) => cats.map(c => CATEGORY_NAME[c][0]).join('') || '—';

/** Sevens: each player with new skills may get an offer from a professional team (D6 ≤ his new skills). */
function Offers({ g, add }: { g: GameView; add: Add }) {
    if (!SIDES.every(x => g.report.advances.some(a => a.side === x))) return null;
    const rolled = new Set(g.report.drafted.map(o => `${o.side}:${o.player}`));
    const rows = SIDES.flatMap(side => g.teams[side].players.map(p => {
        const n = p.extra.length + g.report.advances.filter(a => a.side === side && a.player === p.pid).length;
        return { side, p, n };
    })).filter(r => r.n > 0);
    if (!rows.length) return <div className="sub"><b>Offers</b>: no player has new skills, so no professional team comes calling.</div>;
    return (
        <div className="offers">
            <div className="sub"><b>Offers from professional teams</b>: roll a D6 for each player with new skills. At or under his number of new skills he has an offer: pay his current value from the treasury to keep him (he then costs {gp(SEVENS_DRAFT_RAISE)} more), or he leaves.</div>
            {g.report.drafted.map((o, i) => o.pending && o.player
                ? (owner(g, { k: 'keep', side: o.side, player: o.player }).mine ? (
                    <div key={i} className="kickoff-note">
                        <b>{o.name} ({g.teams[o.side].name}) has an offer!</b> (rolled {o.die}, {o.skills} new skill{o.skills === 1 ? '' : 's'})
                        <div className="btns two">
                            <button className="btn sec small" onClick={() => add({ k: 'keep', side: o.side, player: o.player, kept: false })}>Let him go</button>
                            <button className="btn pri small" onClick={() => add({ k: 'keep', side: o.side, player: o.player, kept: true })}>Pay his value to keep him</button>
                        </div>
                    </div>
                ) : <Wait key={i} coach={g.coaches[o.side]} what={`answer the offer for ${o.name}`} />)
                : <div key={i} className="sub">{o.name}: rolled {o.die} — {!o.offer ? 'no offer' : o.kept ? 'kept' : 'gone'}.</div>)}
            {rows.filter(r => !rolled.has(`${r.side}:${r.p.pid}`)).map(r => owner(g, { k: 'drafted', side: r.side, player: r.p.pid }).mine
                ? <Dice key={r.side + r.p.pid} n={1} label={<>{r.p.name} ({g.teams[r.side].name}), {r.n} new skill{r.n === 1 ? '' : 's'}</>}
                    go={([v]) => add({ k: 'drafted', side: r.side, player: r.p.pid, die: v })} roll={() => add({ k: 'drafted', side: r.side, player: r.p.pid }, true)} />
                : <Wait key={r.side + r.p.pid} coach={g.coaches[r.side]} what={`roll for ${r.p.name}`} />)}
        </div>
    );
}

function MvpPick({ g, side, done, add }: { g: GameView; side: Side; done: boolean; add: Add }) {
    const [who, setWho] = useState<{ player?: string; name?: string }>({});
    const t = g.teams[side];
    if (done) return <div className="sub">MVP for {t.name}: <b>{g.report.mvp[side]}</b>.</div>;
    if (!owner(g, { k: 'mvp', side }).mine) return <Wait coach={g.coaches[side]} what={`name ${t.name}’s MVP`} />;
    const random = () => { const a = new Uint32Array(1); crypto.getRandomValues(a); const p = t.players[a[0]! % t.players.length]; if (p) setWho({ player: p.pid, name: p.name }); };
    return (
        <div className="mvp-pick">
            <PlayerPick team={t} value={who} onChange={setWho} label={`MVP for ${t.name}`} />
            <div className="btns two">
                <button className="btn sec small" onClick={random}>Pick at random</button>
                <button className="btn pri small" disabled={!who.player && !who.name?.trim()} onClick={() => add({ k: 'mvp', side, ...(who.player ? { player: who.player } : {}), ...(who.name?.trim() ? { name: who.name.trim() } : {}) })}>Name him MVP</button>
            </div>
        </div>
    );
}

// ── the result ──────────────────────────────────────────────────────────

const CAS_NAME: Record<Casualty, string> = { bh: 'badly hurt', sh: 'seriously hurt (misses the next game)', si: 'seriously injured (niggling injury, misses the next game)', li: 'lasting injury (−1 to a characteristic, misses the next game)', dead: 'dead' };

function Result({ g, result }: { g: GameView; result: (a: string, reason?: string) => void }) {
    const r = g.report;
    const submitterSide = g.submittedBy ? (g.coaches.home.toLowerCase() === g.submittedBy.toLowerCase() ? 'home' : g.coaches.away.toLowerCase() === g.submittedBy.toLowerCase() ? 'away' : null) : null;
    const ready = g.mode === 'app' ? g.matchOver : !!g.state && (g.state.step === 'postgame' || g.state.step === 'done');
    const mayConfirm = g.status === 'submitted' && ((!!g.me.side && g.me.side !== submitterSide) || g.me.commissioner);
    const rows = (x: Side) => Object.entries(r.spp[x]).sort((a, b) => b[1].spp - a[1].spp);
    const hasSpp = SIDES.some(x => rows(x).length > 0);
    return (
        <section className="card parchment result-card">
            <h2 className="card-h">The result</h2>
            <div className="res-line"><b>{g.teams.home.name} {r.score.home} – {r.score.away} {g.teams.away.name}</b>{r.conceded ? ` (${g.teams[r.conceded].name} conceded)` : ''} · casualties {r.cas.home}–{r.cas.away}</div>
            {r.advances.length > 0 && <div className="sub"><b>New skills</b>: {r.advances.map(a => `${a.name} (${g.teams[a.side].name}) ${a.skill}`).join('; ')}.</div>}
            {r.drafted.some(o => o.offer) && <div className="sub"><b>Offers</b>: {r.drafted.filter(o => o.offer).map(o => `${o.name} ${o.kept ? 'kept' : 'left'}`).join('; ')}.</div>}
            {hasSpp && (
                <table className="spp-table">
                    <thead><tr><th className="left">Player</th><th>TD</th><th>CAS</th><th>CP</th><th>INT</th><th>DEF</th>{g.advancement === 'spp' && <><th>MVP</th><th>SPP</th></>}</tr></thead>
                    <tbody>
                        {SIDES.flatMap(x => rows(x).map(([k, p]) => (
                            <tr key={x + k}><td className="left">{p.name} <span className="sub">· {g.teams[x].name}</span></td>
                                <td>{p.td || ''}</td><td>{p.cas || ''}</td><td>{p.comp || ''}</td><td>{p.int || ''}</td><td>{p.defl || ''}</td>{g.advancement === 'spp' && <><td>{p.mvp ? '★' : ''}</td><td><b>{p.spp}</b></td></>}</tr>
                        )))}
                    </tbody>
                </table>
            )}
            {r.injuries.length > 0 && (
                <div className="sub"><b>Injuries</b>: {r.injuries.map((i, n) => <span key={n}>{n ? '; ' : ''}{i.name} ({g.teams[i.side].name}) {CAS_NAME[i.result]}</span>)}.</div>
            )}
            {r.winnings && <div className="sub"><b>Winnings</b>: {SIDES.map(x => `${g.teams[x].name} ${gp(r.winnings![x])}`).join(', ')}.{SIDES.some(x => r.dedicatedFans[x]) ? ` Dedicated fans: ${SIDES.filter(x => r.dedicatedFans[x]).map(x => `${g.teams[x].name} ${r.dedicatedFans[x]! > 0 ? '+1' : '−1'}`).join(', ')}.` : ''}</div>}

            {g.status === 'disputed' && <div className="warn">Disputed — {g.dispute}. Fix the log, then submit again.</div>}
            {(g.status === 'live' || g.status === 'disputed') && (g.me.side || g.me.commissioner) && (
                ready ? <button className="btn pri" onClick={() => result('submit')}>Submit the result</button>
                    : <div className="sub">The result can be submitted after full time{g.mode === 'table' ? ' (or a concession)' : ''}.</div>
            )}
            {g.status === 'submitted' && (
                <>
                    <div className="sub">Submitted by {g.submittedBy}.{!mayConfirm ? ' Waiting for the other coach to confirm.' : ''}</div>
                    {mayConfirm && (
                        <div className="btns two">
                            <button className="btn sec" onClick={() => { const why = prompt('What is wrong with it?'); if (why?.trim()) result('dispute', why.trim()); }}>Dispute</button>
                            <button className="btn pri" onClick={() => result('confirm')}>Confirm the result</button>
                        </div>
                    )}
                </>
            )}
            {g.status === 'confirmed' && (
                <div className="sub">Confirmed by {g.confirmedBy}. Winnings, dedicated fans and {g.advancement === 'sevens' ? 'the new skills (with their value) and offers' : 'SPP'} are in the team ledgers{r.injuries.length ? '; injuries are for each coach to record on the team page' : ''}.
                    {' '}{SIDES.map(x => <a key={x} className="link" {...link(`/teams/${g.teams[x].id}`)}>{g.teams[x].name}</a>).reduce<ReactNode[]>((a, b, i) => (i ? [...a, ' · ', b] : [b]), [])}
                </div>
            )}
            {g.me.commissioner && g.status !== 'live' && <button className="link" onClick={() => { if (confirm('Reopen the game? The coaches can then change its log and submit again.')) result('reopen'); }}>Reopen (commissioner)</button>}
        </section>
    );
}

// ── the timeline ────────────────────────────────────────────────────────

function Timeline({ g, add, canWrite }: { g: GameView; add: Add; canWrite: boolean }) {
    const struck = new Set(g.log.flatMap(e => (e.body.k === 'void' ? [e.body.ref] : [])));
    const shown = g.log.filter(e => e.body.k !== 'void' && e.body.k !== 'endTurn' && !struck.has(e.id)).slice().reverse();
    const turns = g.log.filter(e => e.body.k === 'endTurn' && !struck.has(e.id));
    const lastTurn = turns[turns.length - 1];
    return (
        <section className="card parchment chronicle">
            <h2 className="card-h">The chronicle</h2>
            {shown.length === 0 && <div className="empty">Nothing yet.</div>}
            {canWrite && lastTurn && g.mode === 'table' && <button className="link" onClick={() => add({ k: 'void', ref: lastTurn.id })}>Undo the last end of turn</button>}
            <ol className="chron">
                {shown.map(e => <ChronLine key={e.id} e={e} g={g} strike={canWrite && e.id > 0 ? () => { if (confirm('Strike this from the log?')) add({ k: 'void', ref: e.id }); } : undefined} />)}
            </ol>
        </section>
    );
}

function ChronLine({ e, g, strike }: { e: LoggedEvent; g: GameView; strike?: () => void }) {
    const b = e.body;
    const side = 'side' in b ? b.side : 'kicking' in b ? b.kicking : undefined;
    const when = e.half && e.half <= 2 && e.turn ? `H${e.half} T${e.turn}` : e.half === 3 ? 'After' : '';
    const big = b.k === 'td' || b.k === 'cas' || (b.k === 'kickoff') || b.k === 'interception';
    let extra = '';
    if (b.k === 'kickoff') extra = ` ${kickoffText(kickoffFor(g.ruleset, b.dice[0] + b.dice[1]), g.ruleset)}`;
    if (b.k === 'weather') extra = WEATHER_EFFECT[weatherFor(b.dice[0] + b.dice[1])] ? ` ${WEATHER_EFFECT[weatherFor(b.dice[0] + b.dice[1])]}` : '';
    return (
        <li className={`chron-line ${b.k} ${big ? 'big' : ''}`} style={side ? { borderLeftColor: css(g.teams[side].colour) } : undefined}>
            <span className="cl-when">{when}</span>
            <span className="cl-text">{describeEvent(b, g.teams, g.ruleset)}<span className="sub">{extra}</span>{'app' in b && b.app && <span className="cl-app" title="Rolled by the app"> ⚄ app</span>}{e.id > 0 && <span className="cl-by"> · {e.author}</span>}</span>
            {strike && <button className="cl-x" title="Strike it out" onClick={strike}>×</button>}
        </li>
    );
}
