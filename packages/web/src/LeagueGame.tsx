// A league game's page. On the table it is a companion for both coaches: a
// score bug, the half and turn, and a "what now" card that walks through the
// pre-game, each kick-off, half time and the post-game, rolling dice when asked
// (or taking the real ones). Quick buttons log touchdowns, casualties, passes
// and notable rolls. In the app the match makes the highlights and the coaches
// do only the post-game here. Then one submits and the other confirms.

import { rulesOf, type Casualty, type KickoffEvent } from '@bb/rules';
import {
    advanceError, nameable, namedSkills, namer, CATEGORY_NAME, NO_PICKS, picksCost, prepState, describeEvent, mayLog, gp, kickoffFor, raceName, SEVENS_BANNED_SKILLS, SEVENS_DRAFT_RAISE, SEVENS_MAX_FANS, sevensAdvanceValue, SIDES, skillAccess,
    skillTable, standing, struckBy, teamValue, weatherFor,
    type Learnable, type NamedSkills, type Picks, type SkillPick,
    type CasHow, type GameView, type LoggedEvent, type Me, type Side, type TableEvent, type Team,
} from '@bb/shared';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, ApiError } from './api';
import { go, link } from './nav';
import { askCallOff } from './Leagues';
import { InducementPicker } from './Inducements';
import { Logo, Page } from './Shell';
import { css, light } from './kits';
import { WEATHER_EFFECT } from './text';
import { Feed, GameHeader, StatusBanner, useFeed } from './GameFeed';
import { EditSheet, owner, TableCompanion, Wait, type Add, type Ev } from './Companion';
import { quip } from './decor';
import { useWakeLock } from './wake';

const other = (s: Side): Side => (s === 'home' ? 'away' : 'home');
const errText = (x: unknown) => (x instanceof ApiError ? x.message : 'Something went wrong.');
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
    // entries go to the server at once; without the wifi they wait on the phone (with an id, so a retry can't double them)
    const queueKey = `bb.queue.${id}`;
    const [pending, setPending] = useState<Ev[]>(() => { try { return JSON.parse(localStorage.getItem(queueKey) ?? '[]'); } catch { return []; } });
    const keep = (q: Ev[]) => { setPending(q); try { localStorage.setItem(queueKey, JSON.stringify(q)); } catch { /* private mode */ } };
    const [toast, setToast] = useState<{ text: string; cid: string; at: number } | null>(null);
    const send = async (ev: Ev) => { const v = await api<GameView>('POST', `/api/games/${id}/events`, { body: ev }); setG(v); return v; };
    const add: Add = async (body, roll) => {
        setErr(null);
        const ev = { ...body, ...(roll ? { roll: true } : {}), cid: newCid() } as Ev;
        try {
            const v = await send(ev);
            // told as the server logged it: dice it rolled, a player's new-skill count… are only known now
            const logged = v.log.find(e => (e.body as { cid?: string }).cid === ev.cid)?.body ?? (body as TableEvent);
            setToast({ text: body.k === 'void' ? 'Struck out' : describeEvent(logged, v.teams, v.ruleset).replace(/[.!]$/, ''), cid: ev.cid as string, at: Date.now() });
        } catch (x) {
            if (x instanceof ApiError && x.status === 0) keep([...pending, ev]);
            else setErr(errText(x));
        }
    };
    useEffect(() => {
        if (!pending.length) return;
        const t = window.setInterval(async () => {
            try { await send(pending[0]!); keep(pending.slice(1)); } catch (x) { if (!(x instanceof ApiError && x.status === 0)) keep(pending.slice(1)); }
        }, 4000);
        return () => window.clearInterval(t);
    }, [pending]);   // eslint-disable-line react-hooks/exhaustive-deps
    const undo = () => {
        const e = g?.log.find(x => (x.body as { cid?: string }).cid === toast?.cid);
        setToast(null);
        if (e) add({ k: 'void', ref: e.id });
    };
    useEffect(() => { if (!toast) return; const t = window.setTimeout(() => setToast(null), 6000); return () => window.clearTimeout(t); }, [toast?.at]);   // eslint-disable-line react-hooks/exhaustive-deps
    useWakeLock(g?.mode === 'table' && g.status === 'live');
    const result = async (action: string, reason?: string) => {
        setErr(null);
        try { setG(await api<GameView>('POST', `/api/games/${id}/result`, { action, reason })); } catch (x) { setErr(errText(x)); }
    };
    const prepare = async (picks: Picks) => {
        setErr(null);
        try { const v = await api<GameView>('POST', `/api/games/${id}/prepare`, { picks }); setG(v); if (v.matchId) go(`/m/${v.matchId}`); } catch (x) { setErr(errText(x)); load(); }
    };
    if (missing) return <Page><div className="empty">No such game.</div><a className="btn sec" {...link('/leagues')}>Leagues</a></Page>;
    if (!g) return <Page>{err ? <div className="warn">{err}</div> : <div className="empty">Fetching the game sheet…</div>}</Page>;

    return (
        <>
            <GameScreen g={g} err={err} add={add} result={result} prepare={prepare} />
            {pending.length > 0 && <div className="conn-banner">{pending.length} entr{pending.length === 1 ? 'y waits' : 'ies wait'} for the wifi…</div>}
            {toast && <div className="toast"><span>{toast.text}</span><button onClick={undo}>Undo</button></div>}
            <Herald g={g} />
        </>
    );
}

const newCid = () => { const a = new Uint8Array(9); crypto.getRandomValues(a); return Array.from(a, b => b.toString(36).padStart(2, '0')).join('').slice(0, 16); };

/** The herald proclaims the great moments as they are logged, on both phones. */
export function Herald({ g }: { g: GameView }) {
    const seen = useRef<number | null>(null);
    const [shown, setShown] = useState<{ k: number; title: string; quip: string; tone: string } | null>(null);
    useEffect(() => {
        const max = Math.max(0, ...g.log.map(e => e.id));
        if (seen.current === null) { seen.current = max; return; }
        const fresh = g.log.filter(e => e.id > seen.current!);
        seen.current = Math.max(seen.current, max);
        const struck = struckBy(g.log);
        for (const e of fresh.reverse()) {
            if (struck.has(e.id)) continue;
            const b = e.body;
            const p = b.k === 'td' ? { title: 'Touchdown!', kind: 'td' as const, tone: 'glory' }
                : b.k === 'cas' && b.result === 'dead' ? { title: 'Slain!', kind: 'dead' as const, tone: 'gore' }
                : b.k === 'cas' ? { title: 'Casualty!', kind: 'cas' as const, tone: 'gore' }
                : b.k === 'interception' ? { title: 'Intercepted!', kind: 'intercept' as const, tone: 'shame' }
                : b.k === 'sentOff' ? { title: 'Sent Off!', kind: 'sentOff' as const, tone: 'shame' } : null;
            if (p) { setShown({ k: e.id, title: p.title, quip: quip(p.kind, e.id), tone: p.tone }); break; }
        }
    }, [g.log]);
    useEffect(() => { if (!shown) return; const t = window.setTimeout(() => setShown(null), 2700); return () => window.clearTimeout(t); }, [shown?.k]);   // eslint-disable-line react-hooks/exhaustive-deps
    if (!shown) return null;
    return (
        <div className="herald" key={shown.k}>
            <div className={`proclamation ${shown.tone}`}>
                <div className="procl-title">{shown.title}</div>
                <div className="procl-quip">{shown.quip}</div>
            </div>
        </div>
    );
}

/** The match report page: the header, the status, then the feed beside the coaches' controls. */
export function GameScreen({ g, err, add, result, prepare }: { prepare?: (p: Picks) => void; g: GameView; err: string | null; add: Add; result: (a: string, reason?: string) => void }) {
    const canWrite = (!!g.me.side || g.me.commissioner) && (g.status === 'live' || g.status === 'disputed');
    const feed = useFeed(g);
    const [editing, setEditing] = useState<number | null>(null);
    return (
        <Page wide>
            <div className="game-page">
                <GameHeader g={g} feed={feed} />
                {err && <div className="warn sticky">{err}</div>}
                <StatusBanner g={g} />
                <div className="game-body">
                    <div className="game-ctl">
                        {g.mode === 'app' && (g.matchId ? <AppMatch g={g} /> : <BeforeMatch g={g} prepare={prepare} />)}
                        {canWrite && g.mode === 'table' && g.state && <TableCompanion g={g} add={add} post={<PostGame g={g} add={add} />} />}
                        {canWrite && g.mode === 'app' && g.matchOver && <PostGame g={g} add={add} />}
                        <Result g={g} result={result} />
                    </div>
                    <Feed g={g} feed={feed} strike={canWrite ? id => add({ k: 'void', ref: id }) : undefined} edit={canWrite && g.mode === 'table' ? setEditing : undefined} />
                    {editing !== null && <EditSheet g={g} id={editing} add={add} close={() => setEditing(null)} />}
                </div>
            </div>
        </Page>
    );
}

/** Before an app match: the inducements, the favourite's first (from its treasury), then the underdog's petty cash. Then the match starts. */
function BeforeMatch({ g, prepare }: { g: GameView; prepare?: (p: Picks) => void }) {
    const [picks, setPicks] = useState<Picks>(NO_PICKS);
    const st = prepState(g.teams, g.picks, g.ruleset), due = st.due, under = st.underdog;
    if (!due) return <section className="card parchment"><div className="sub">The teams are ready.</div>{(g.me.side || g.me.commissioner) && <button className="btn pri" onClick={() => prepare?.(NO_PICKS)}>Start the match</button>}</section>;
    const fav = under ? other(under) : null, mine = g.me.side === due || g.me.commissioner;
    const spent = picksCost(st.lists[due], picks, g.teams[due].race), over = spent > st.budget[due];
    const fromGold = due === under ? Math.max(0, spent - (Math.abs(st.tv.home - st.tv.away) + st.cost[fav!])) : spent;
    const names = (x: Side) => st.lists[x].filter(d => g.picks[x]?.n[d.key]).map(d => `${g.picks[x]!.n[d.key]! > 1 ? `${g.picks[x]!.n[d.key]} × ` : ''}${d.name}`).concat((g.picks[x]?.mercs ?? []).map(m => `Mercenary ${m.pos}`));
    return (
        <section className="card parchment form-card">
            <h2 className="card-h">Before the match: inducements</h2>
            <div className="sub">{g.teams[under!].name} ({gp(st.tv[under!])}) face {g.teams[fav!].name} ({gp(st.tv[fav!])}): <b>{gp(Math.abs(st.tv.home - st.tv.away))} of petty cash</b>{st.cost[fav!] ? `, and ${gp(st.cost[fav!])} more, which ${g.teams[fav!].name} spent` : ''}.</div>
            {g.picks[fav!] && <div className="sub"><b>{g.teams[fav!].name}</b>: {names(fav!).join(', ') || 'nothing bought'}.</div>}
            {mine ? (
                <>
                    <div className="sub">{due === fav ? 'Thine is the stronger team: spend from thy treasury if thou wilt. Thine opponent gets as much again in petty cash.' : 'Petty cash not spent is lost. Up to 50k more may come from thy treasury.'}</div>
                    <InducementPicker name={g.teams[due].name} race={g.teams[due].race} list={st.lists[due]} picks={picks} onChange={setPicks} budget={st.budget[due]} treasury={g.teams[due].treasury} ruleset={g.ruleset} startOpen={due === under} />
                    {over && <div className="warn">That is {gp(spent - st.budget[due])} more than thou canst spend.</div>}
                    <button className="btn pri" disabled={over} onClick={() => prepare?.(picks)}>{spent ? `Buy them (${gp(spent)}${fromGold ? `, ${gp(fromGold)} from the treasury` : ''})` : 'Buy nothing'}</button>
                </>
            ) : <div className="sub">Waiting for {g.coaches[due]} to choose. The match starts {due === fav ? 'once both coaches have' : 'right after'}.</div>}
        </section>
    );
}

function AppMatch({ g }: { g: GameView }) {
    if (!g.matchId) return null;
    return (
        <section className="card parchment">
            <div className="sub">{g.status === 'confirmed' ? 'Watch it again from the start, or from any ▶ in the chronicle.' : g.matchOver ? 'The match is over: the referee’s highlights are in the chronicle. Now for the post-game.' : 'This game is played in the app. Its highlights appear here as it goes.'}</div>
            <a className={`btn ${g.matchOver ? 'sec' : 'pri'}`} {...link(`/m/${g.matchId}${g.matchOver ? '/replay' : ''}`)}>{g.matchOver ? 'Watch the replay' : g.me.side ? 'Play the match' : 'Watch the match'}</a>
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

// ── logging what happened ───────────────────────────────────────────────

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

/** A team's fan factor: D3 + its dedicated fans (the server adds the fans). */
function FansRoll({ g, side, add, post }: { g: GameView; side: Side; add: Add; post?: boolean }) {
    const t = g.teams[side];
    if (!owner(g, { k: 'fans', side }).mine) return <Wait coach={g.coaches[side]} what={`roll ${t.name}’s fans`} />;
    return <Dice n={1} sides={3} label={<>{post ? 'Fan factor of ' : ''}<b>{t.name}</b>: D3 + {t.fans} dedicated fans</>}
        go={([v]) => add({ k: 'fans', side, d3: v! })} roll={() => add({ k: 'fans', side }, true)} />;
}

function PostGame({ g, add }: { g: GameView; add: Add }) {
    const r = g.report;
    // a friendly: nothing comes of it (BB2025: no SPP, winnings, fans or skills; who must miss a game still does)
    if (g.friendly) return <Step title="After the game"><div className="sub">A friendly: no SPP, no winnings, no dedicated fans, no new skills, and the teams stay as they were. Players due to miss their next game still miss it.</div><div className="sub">Agree on the result below to close the game.</div></Step>;
    const T = (x: Side) => g.teams[x].name;
    const mvpDone = (x: Side) => r.mvp[x] !== undefined;
    const logged = (k: TableEvent['k'], x: Side) => standing(g.log).some(e => e.body.k === k && 'side' in e.body && e.body.side === x && e.id > 0);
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
            {SIDES.filter(x => logged('postFans', x)).map(x => {
                const d = r.dedicatedFans[x];
                return <div key={`pd${x}`} className="sub"><b>{T(x)}</b>: dedicated fans {d === undefined ? 'rolled' : d > 0 ? '+1' : d < 0 ? '−1' : 'as before'}. <UndoStep g={g} add={add} match={b => b.k === 'postFans' && b.side === x} /></div>;
            })}
            {SIDES.filter(x => !logged('postFans', x)).map(x => owner(g, { k: 'postFans', side: x }).mine
                ? <Dice key={`p${x}`} n={1} label={<><b>{T(x)}</b> ({g.teams[x].fans} dedicated fans{r.winner === x ? ', won' : r.winner ? ', lost' : ', drew'})</>} go={([v]) => add({ k: 'postFans', side: x, die: v! })} roll={() => add({ k: 'postFans', side: x }, true)} />
                : <Wait key={`p${x}`} coach={g.coaches[x]} what="roll for the dedicated fans" />)}
            {g.state?.step === 'done' && <div className="sub">All done: submit the result below.</div>}
            {g.advancement === 'sevens' && <div className="sub">No firing after a Sevens game, and no temporary retirement.</div>}
        </Step>
    );
}

/**
 * Undo a post-game step: strikes the latest live entry that matches (it can be put back from the chronicle). Only while
 * the game is open, and among friends: in a strict league a coach can't strike his own app-made rolls.
 */
function UndoStep({ g, add, match }: { g: GameView; add: Add; match: (b: TableEvent) => boolean }) {
    if (g.status !== 'live' || g.strict) return null;
    const struck = struckBy(g.log);
    const e = [...g.log].reverse().find(x => x.id > 0 && !struck.has(x.id) && match(x.body));
    // in the app each coach takes back only what he logged himself
    if (e && g.mode === 'app' && g.me.side && e.author.toLowerCase() !== g.coaches[g.me.side].toLowerCase()) return null;
    return e ? <button className="link undo-step" onClick={() => add({ k: 'void', ref: e.id })}>undo</button> : null;
}

/** Players hurt this game (they can't advance). */
const hurt = (g: GameView, side: Side) => new Set(g.report.injuries.filter(i => i.side === side && i.player).map(i => i.player!));
function AdvancePick({ g, side, add }: { g: GameView; side: Side; add: Add }) {
    const t = g.teams[side];
    const done = g.report.advances.find(a => a.side === side);
    const [pick, setPick] = useState<SkillPick>('primary');
    const [pid, setPid] = useState('');
    const [cat, setCat] = useState<Learnable | null>(null);
    const [first, setFirst] = useState('');
    if (done) return <div className="sub"><b>{t.name}</b>: {done.name} learns <b>{done.skill}</b> ({done.cat === 'primary' ? 'Primary' : 'Secondary'}). <UndoStep g={g} add={add} match={b => b.k === 'advance' && b.side === side} /></div>;
    const named = namedSkills(g.log.filter(e => e.id > 0), side);
    if (named) return <NamingSkills g={g} side={side} named={named} add={add} />;
    if (!owner(g, { k: 'advance', side }).mine) return <Wait coach={g.coaches[side]} what={`give a ${t.name} player his new skill`} />;
    const out = hurt(g, side);
    const eligible = t.players.filter(p => !out.has(p.pid));
    // the Secondary path: the server picks the player, then rolls his two skills
    const own = [...standing(g.log)].reverse().filter(e => e.id > 0);
    const rp = own.find(e => e.body.k === 'randomPlayer' && e.body.side === side)?.body as Extract<TableEvent, { k: 'randomPlayer' }> | undefined;
    const sr = own.find(e => e.body.k === 'skillRoll' && e.body.side === side)?.body as Extract<TableEvent, { k: 'skillRoll' }> | undefined;
    const p = t.players.find(x => x.pid === (pick === 'primary' ? pid : rp?.player));
    const access = p ? skillAccess(t.race, p.position) : null;
    const cats = access ? (pick === 'primary' ? access.primary : access.secondary) : [];
    const ok = (k: string) => !!p && !advanceError(t, p.pid, k, pick, g.advancement === 'sevens');
    const choices = cat ? skillTable(cat).filter(ok) : [];
    const value = (k: string) => (p ? ` (value +${gp(sevensAdvanceValue(pick, p.extra.length, k))})` : '');
    const reset = (x: Partial<{ pick: SkillPick; pid: string }>) => { if (x.pick) setPick(x.pick); if (x.pid !== undefined) setPid(x.pid); setCat(null); setFirst(''); };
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
                <div className="sub">The dice picked <b>{rp.name}</b>{p ? ` (${p.position})` : ''}. <UndoStep g={g} add={add} match={b => (b.k === 'randomPlayer' || b.k === 'skillRoll') && b.side === side} /></div>
            ) : (
                <button className="btn sec small" onClick={() => add({ k: 'randomPlayer', side }, true)}>Pick the player at random</button>
            )}
            {p && !(pick === 'secondary' && sr && sr.player === p.pid) && (
                <div className="field"><span>{pick === 'primary' ? 'Primary' : 'Secondary'} category</span>
                    {cats.length ? <div className="seg wrap">{cats.map(c => <button key={c} className={cat === c ? 'on' : ''} onClick={() => { setCat(c); setFirst(''); }}>{CATEGORY_NAME[c]}</button>)}</div>
                        : <div className="sub">{p.position} has no {pick === 'primary' ? 'Primary' : 'Secondary'} category.</div>}
                </div>
            )}
            {p && cat && pick === 'primary' && (
                <>
                    <div className="sub">Three {CATEGORY_NAME[cat]} skills are named: one by thee, one by thine opponent, one by thee again. Then a D3 decides.</div>
                    <label className="field"><span>1 · thy pick</span>
                        <select className="select" value={first} onChange={e => setFirst(e.target.value)}>
                            <option value="">—</option>
                            {choices.map(k => <option key={k} value={k}>{k}{value(k)}</option>)}
                        </select>
                    </label>
                    <button className="btn pri small" disabled={!first} onClick={() => add({ k: 'advancePick', side, player: p.pid, name: p.name, category: cat, skill: first })}>Name it</button>
                </>
            )}
            {p && pick === 'secondary' && (
                sr && sr.player === p.pid ? (
                    <>
                        <div className="sub">Rolled on the {sr.category} table [{sr.dice.join(', ')}]: keep one. <UndoStep g={g} add={add} match={b => b.k === 'skillRoll' && b.side === side} /></div>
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

/** Sevens: the three skills for a Primary, named in turn: the coach, his opponent, the coach. Then the D3. */
function NamingSkills({ g, side, named, add }: { g: GameView; side: Side; named: NamedSkills; add: Add }) {
    const [pick, setPick] = useState('');
    const t = g.teams[side], p = t.players.find(x => x.pid === named.player), n = named.options.length;
    const { left, need } = nameable(t, named.player, named.category), cat = CATEGORY_NAME[named.category as Learnable];
    const by = namer(side, n), who = owner(g, { k: 'advancePick', side, player: named.player, category: named.category, skill: '' });
    const roller = owner(g, { k: 'advance', side, skill: '', cat: 'primary' });
    const theirs = by !== side, mineToUndo = owner(g, { k: 'advancePick', side, player: named.player, category: named.category, skill: '' });
    const lastBy = namer(side, n - 1), mayUndo = g.mode === 'table' ? mineToUndo.ok : g.me.side === lastBy;
    const value = (k: string) => (p ? ` (value +${gp(sevensAdvanceValue('primary', p.extra.length, k))})` : '');
    return (
        <div className="advance card-inset">
            <div className="sub"><b>{t.name}</b>: {named.name}{p ? ` (${p.position})` : ''} is to learn a {cat} skill.</div>
            <div className="named">{Array.from({ length: need }, (_, i) => (
                <div key={i} className={`named-skill ${i < n ? 'on' : i === n ? 'next' : ''}`}><small>{i + 1} · {g.coaches[namer(side, i)]}</small><b>{named.options[i] ?? '…'}</b></div>
            ))}</div>
            {mayUndo && <UndoStep g={g} add={add} match={b => b.k === 'advancePick' && b.side === side} />}
            {n < need ? (who.mine ? <>
                <label className="field"><span>{theirs ? `Thy turn to name one for ${named.name}: choose with care, or malice` : `${n + 1} · thy pick`}</span>
                    <select className="select" value={pick} onChange={e => setPick(e.target.value)}>
                        <option value="">—</option>
                        {left.filter(k => !named.options.includes(k)).map(k => <option key={k} value={k}>{k}{value(k)}</option>)}
                    </select>
                </label>
                <button className="btn pri small" disabled={!pick} onClick={() => { add({ k: 'advancePick', side, player: named.player, category: named.category, skill: pick }); setPick(''); }}>Name it</button>
            </> : <Wait coach={g.coaches[by]} what={theirs ? 'name the second skill' : 'name his third skill'} />)
                : roller.mine ? <Dice n={1} sides={3} label="The D3" cta="Learn it" go={([v]) => add({ k: 'advance', side, player: named.player, name: named.name, skill: '', cat: 'primary', d3: v! })} roll={() => add({ k: 'advance', side, player: named.player, name: named.name, skill: '', cat: 'primary' }, true)} />
                    : <Wait coach={g.coaches[side]} what="roll the D3" />}
        </div>
    );
}

const letters = (cats: Learnable[]) => cats.map(c => CATEGORY_NAME[c][0]).join('') || '—';

/** Sevens: each player with new skills may get an offer from a professional team (D6 ≤ his new skills). */
function Offers({ g, add }: { g: GameView; add: Add }) {
    const ready = SIDES.filter(x => g.report.advances.some(a => a.side === x));
    if (g.mode === 'table' ? ready.length < 2 : !ready.length) return null;
    const rolled = new Set(g.report.drafted.map(o => `${o.side}:${o.player}`));
    const terms = (o: { side: Side; player?: string }) => { const t = g.offers?.[o.side], cost = o.player ? t?.price[o.player] : undefined; return t && cost !== undefined ? { purse: t.purse, cost } : null; };
    const rows = ready.flatMap(side => g.teams[side].players.map(p => {
        if (g.report.injuries.some(i => i.side === side && i.player === p.pid && i.result === 'dead')) return { side, p, n: 0 };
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
                        {terms(o) && <div>He costs <b>{gp(terms(o)!.cost)}</b> to keep. {terms(o)!.purse === null ? 'What thou canst pay is known once the fans are rolled for: the winnings come first.'
                            : terms(o)!.purse! >= terms(o)!.cost ? <>The treasury holds <b>{gp(terms(o)!.purse!)}</b>, this game’s winnings included: <b>{gp(terms(o)!.purse! - terms(o)!.cost)}</b> would be left.</>
                            : <>The treasury holds only <b>{gp(terms(o)!.purse!)}</b>, this game’s winnings included: he can’t be kept.</>}</div>}
                        <div className="btns two">
                            <button className="btn sec small" onClick={() => add({ k: 'keep', side: o.side, player: o.player, kept: false })}>Let him go</button>
                            <button className="btn pri small" disabled={!!terms(o) && (terms(o)!.purse === null || terms(o)!.purse! < terms(o)!.cost)} onClick={() => add({ k: 'keep', side: o.side, player: o.player, kept: true })}>{terms(o) ? `Pay ${gp(terms(o)!.cost)} to keep him` : 'Pay his value to keep him'}</button>
                        </div>
                    </div>
                ) : <Wait key={i} coach={g.coaches[o.side]} what={`answer the offer for ${o.name}`} />)
                : <div key={i} className="sub">{o.name}: rolled {o.die} — {!o.offer ? 'no offer' : o.kept ? 'kept' : 'gone'}. <UndoStep g={g} add={add} match={b => (b.k === 'keep' || b.k === 'drafted') && b.side === o.side && b.player === o.player} /></div>)}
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
    if (done) return <div className="sub">MVP for {t.name}: <b>{g.report.mvp[side]}</b>. <UndoStep g={g} add={add} match={b => b.k === 'mvp' && b.side === side} /></div>;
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

/** A new skill still being chosen when somebody is about to settle the game (null: none). */
function unfinished(g: GameView): string | null {
    if (g.advancement !== 'sevens' || g.friendly) return null;
    const x = SIDES.filter(s => !g.report.advances.some(a => a.side === s));
    return x.length ? `${x.map(s => g.teams[s].name).join(' and ')} ${x.length > 1 ? 'have' : 'has'} not given a player a new skill yet.` : null;
}

const CAS_NAME: Record<Casualty, string> = { bh: 'badly hurt', sh: 'seriously hurt (misses the next game)', si: 'seriously injured (niggling injury, misses the next game)', li: 'lasting injury (−1 to a characteristic, misses the next game)', dead: 'dead' };

function Result({ g, result }: { g: GameView; result: (a: string, reason?: string) => void }) {
    const r = g.report;
    const submitterSide = g.submittedBy ? (g.coaches.home.toLowerCase() === g.submittedBy.toLowerCase() ? 'home' : g.coaches.away.toLowerCase() === g.submittedBy.toLowerCase() ? 'away' : null) : null;
    const ready = g.mode === 'app' ? g.matchOver : !!g.state && (g.state.step === 'postgame' || g.state.step === 'done');
    const mayConfirm = g.status === 'submitted' && ((!!g.me.side && g.me.side !== submitterSide) || g.me.commissioner);
    const rows = (x: Side) => Object.entries(r.spp[x]).sort((a, b) => b[1].spp - a[1].spp);
    const hasSpp = SIDES.some(x => rows(x).length > 0);
    if (g.mode === 'table' && g.status === 'live' && !ready) return null;   // during play the header has the score; the result comes after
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
                ready ? <button className="btn pri" onClick={() => { const w = unfinished(g); if (!w || confirm(`${w} Agree on the result anyway? The skill is then lost.`)) result('submit'); }}>{g.strict ? 'Submit the result' : 'We agree: that’s the result'}</button>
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
                g.friendly ? <div className="sub">Confirmed by {g.confirmedBy}. A friendly: the teams are as they were.</div> : <div className="sub">Confirmed by {g.confirmedBy}. Winnings, dedicated fans and {g.advancement === 'sevens' ? 'the new skills (with their value) and offers' : 'SPP'} are in the team ledgers{r.injuries.some(i => i.player && i.result !== 'bh') ? '; the dead are off the rosters and the hurt miss their next game' : ''}.{r.injuries.some(i => i.player && i.result === 'li') ? ' A lasting injury: its coach lowers the characteristic on the team page.' : ''}
                    {' '}{SIDES.map(x => <a key={x} className="link" {...link(`/teams/${g.teams[x].id}`)}>{g.teams[x].name}</a>).reduce<ReactNode[]>((a, b, i) => (i ? [...a, ' · ', b] : [b]), [])}
                </div>
            )}
            {g.me.commissioner && g.status !== 'live' && <button className="link" onClick={() => { if (confirm('Reopen the game? The coaches can then change its log and submit again.')) result('reopen'); }}>Reopen (commissioner)</button>}
            {!g.strict && g.me.side && g.status !== 'live' && <button className="btn sec small" onClick={() => result('reopen')}>Something’s wrong: reopen to fix it</button>}
            {g.me.callOff && <button className="link" onClick={() => askCallOff(why => api('POST', `/api/games/${g.id}/call-off`, { reason: why }).then(() => go(g.friendly ? '/' : `/leagues/${g.leagueId}`), x => alert(x instanceof ApiError ? x.message : 'Something went wrong.')))}>Call off this game (commissioner)</button>}
        </section>
    );
}


