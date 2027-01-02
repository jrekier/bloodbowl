// A finished match, watched again. The server hands over what it kept (the setup and every action) and this page plays
// them through the same rules engine, on the same match screen, as a spectator sees it. Nothing is decided here.

import { apply, newMatch, type Action, type Coach, type GameEvent, type MatchSetup, type MatchState } from '@bb/rules';
import { highlightsFromMatch, type MatchSummary, type Roster } from '@bb/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from './api';
import { addScars, type Scar } from './decor';
import { newsFrom } from './hotseat';
import { css, kitColours } from './kits';
import { Match } from './Match';
import { go, link } from './nav';
import { describeAll, type LogLine } from './text';

interface Recorded { setup: MatchSetup; rosters: Record<Coach, Roster>; log: { coach: Coach; action: Action }[]; summary: MatchSummary; gameId: string | null }

interface Mark { at: number; /** Where to watch it from. */ from: number; kind: 'td' | 'cas' | 'half'; side?: Coach; text: string }
/** A stretch of the match: a team's turn, or what comes before the first of a drive (no `coach`). */
interface Span { at: number; coach?: Coach; half: number; turn: number }
interface Film {
    /** How many actions: a position is the number of actions played (0: before the first). */
    length: number;
    /** What happened in each action ([0]: before the first). */
    events: GameEvent[][];
    lines: LogLine[]; lineEnd: number[];
    scars: Scar[][]; news: (string | null)[];
    /** Positions where a turn begins, and where a player is about to act. */
    turns: number[]; plays: number[];
    marks: Mark[]; spans: Span[];
    /** The position an event of the match (by its index in the whole list) belongs to: where its play begins. */
    playOf: (event: number) => number;
    state: (at: number) => MatchState;
    /** What doesn't add up with the record (the rules have changed since), if anything. */
    trouble: string | null;
}

const KEY = 16;     // a whole state is kept every so many actions; the ones between are played from there

/** Play the record through once: the states to jump to, the log, and what is worth marking on the timeline. */
export function develop(r: Recorded): Film {
    const start = newMatch(r.setup);
    const keys: MatchState[] = [start.state], events: GameEvent[][] = [start.events], scars: Scar[][] = [addScars([], start.events)], news: (string | null)[] = [newsFrom(null, start.events)];
    const lines = describeAll(start.events, start.state), lineEnd = [lines.length], turns: number[] = [0], plays: number[] = [], firstEvent = [0];
    let s = start.state, n = start.events.length, trouble: string | null = null, length = 0;
    for (const { coach, action } of r.log) {
        let x: ReturnType<typeof apply>;
        try { x = apply(s, coach, action); } catch { trouble = 'The rules have changed since this match: it can only be shown up to here.'; break; }
        if (action.t === 'activate') plays.push(length);
        length += 1;
        s = x.state;
        if (length % KEY === 0) keys.push(s);
        events.push(x.events); firstEvent.push(n); n += x.events.length;
        if (x.events.some(e => e.e === 'turnStart' || e.e === 'driveStart')) turns.push(length);
        const ls = describeAll(x.events, s);
        lines.push(...ls); lineEnd.push(lines.length);
        scars.push(x.events.length ? addScars(scars[length - 1]!, x.events) : scars[length - 1]!);
        news.push(newsFrom(news[length - 1]!, x.events));
    }
    if (turns[turns.length - 1] !== length) turns.push(length);
    const [h, a] = r.summary.score;
    if (!trouble && (s.score.home !== h || s.score.away !== a || s.status !== 'over')) trouble = `The rules have changed since this match: it ended ${h} – ${a}, and this replay no longer follows it.`;
    const actionOf = (event: number) => { let lo = 0, hi = firstEvent.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (firstEvent[m]! <= event) lo = m; else hi = m - 1; } return lo; };
    const all = events.flat();
    // a touchdown is watched from the start of its turn, anything else from the player's own action
    const playOf = (event: number) => { const at = actionOf(event), last = (xs: number[]) => xs.reduce((a, x) => (x < at ? Math.max(a, x) : a), 0); return all[event]?.e === 'touchdown' ? last(turns) : Math.max(last(plays), last(turns)); };
    const names = Object.fromEntries(Object.values(s.players).map(p => [p.id, p.name]));
    const marks: Mark[] = [];
    const score = { home: 0, away: 0 };
    for (const e of highlightsFromMatch(all, names, {})) {
        const at = actionOf(e.ev ?? 0), b = e.body;
        if (b.k === 'td') { score[b.side] += 1; marks.push({ at, from: playOf(e.ev ?? 0), kind: 'td', side: b.side, text: `Touchdown, ${b.name ?? '?'}: ${score.home} – ${score.away}` }); }
        if (b.k === 'cas') marks.push({ at, from: playOf(e.ev ?? 0), kind: 'cas', side: b.side, text: `${b.victimName ?? 'A player'} is carried off` });
    }
    all.forEach((e, i) => { if (e.e === 'halfTime' || e.e === 'extraTime') marks.push({ at: actionOf(i), from: playOf(i), kind: 'half', text: e.e === 'halfTime' ? 'Half time' : 'Extra time' }); });
    const spans: Span[] = [{ at: 0, half: 1, turn: 0 }];
    events.forEach((es, at) => es.forEach(e => {
        const was = spans[spans.length - 1]!;
        const now: Span | null = e.e === 'turnStart' ? { at, coach: e.coach, half: e.half, turn: e.turn } : e.e === 'driveStart' ? { at, half: e.half, turn: 0 } : null;
        if (now && was.at === at) spans[spans.length - 1] = now; else if (now) spans.push(now);
    }));
    const state = (at: number) => {
        const k = Math.min(Math.floor(at / KEY), keys.length - 1);
        let x = keys[k]!;
        for (let i = k * KEY; i < at; i++) x = apply(x, r.log[i]!.coach, r.log[i]!.action).state;
        return x;
    };
    return { length, events, lines, lineEnd, scars, news, turns, plays, marks, spans, playOf, state, trouble };
}

/** How long to dwell on an action before the next, in ms at normal speed: a step is quick, a touchdown is savoured. */
function dwell(a: Action | undefined, events: GameEvent[]): number {
    if (events.some(e => e.e === 'touchdown' || e.e === 'halfTime')) return 2800;
    if (events.some(e => e.e === 'casualty' || e.e === 'turnover' || e.e === 'kickoffEvent')) return 2000;
    if (events.some(e => e.e === 'blockDice' || e.e === 'injury' || e.e === 'pass' || e.e === 'intercept')) return 1100;
    if (events.some(e => e.e === 'roll' || e.e === 'armour')) return 750;
    return a?.t === 'step' ? 210 : a?.t === 'activate' ? 450 : a?.t === 'endTurn' ? 800 : 260;
}

const SPEEDS = [1, 2, 4];
const ICON = { play: 'M7 4l13 8-13 8z', pause: 'M6 4h4v16H6zM14 4h4v16h-4z', back: 'M17 4L7 12l10 8z', on: 'M7 4l10 8-10 8z', turnBack: 'M5 4h3v16H5zM20 4L9 12l11 8z', turnOn: 'M16 4h3v16h-3zM4 4l11 8-11 8z',
    again: 'M12 5V1L6 6l6 5V7a5.5 5.5 0 1 1-5.5 5.5H4A8 8 0 1 0 12 5z',
    skull: 'M12 2C6.9 2 3 5.600 3 10.300c0 2.800 1.300 4.900 3.300 6.200V20a1.500 1.500 0 0 0 1.500 1.500h8.400A1.500 1.500 0 0 0 17.700 20v-3.500c2-1.300 3.300-3.400 3.300-6.200C21 5.600 17.100 2 12 2zM8.400 13.600a2.200 2.200 0 1 1 0-4.400 2.200 2.200 0 0 1 0 4.400zm7.200 0a2.200 2.200 0 1 1 0-4.400 2.200 2.200 0 0 1 0 4.400zM12 17l-1.300-2.400h2.600z' };
const Ico = ({ k, size = 20 }: { k: keyof typeof ICON; size?: number }) => <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true"><path d={ICON[k]} fill="currentColor" /></svg>;

/** A touchdown on the strip: a little ball in the scorer's colour. */
const TdBall = () => (
    <svg viewBox="0 0 26 20" width="23" height="18" aria-hidden="true">
        <g transform="rotate(-20 13 10)">
            <path d="M1.500 10C4.500 4.500 8.700 2.500 13 2.500S21.500 4.500 24.500 10C21.500 15.500 17.300 17.500 13 17.500S4.500 15.500 1.500 10Z" fill="var(--who)" stroke="var(--ink)" strokeWidth="1.800" />
            <path d="M6 7.200C8.200 5.400 10.500 4.700 13 4.700" stroke="#fff" strokeOpacity=".6" strokeWidth="1.400" fill="none" strokeLinecap="round" />
            <path d="M8.500 10.300h9M10.500 8.500v3.600M13 8.500v3.600M15.500 8.500v3.600" stroke="var(--ink)" strokeWidth="1.300" strokeLinecap="round" />
        </g>
    </svg>
);

export function ReplayPage({ id, event }: { id: string; event: number | null }) {
    const [rec, setRec] = useState<Recorded | null>(null);
    const [err, setErr] = useState<string | null>(null);
    useEffect(() => { api<Recorded>('GET', `/api/matches/${id}/watch`).then(setRec, x => setErr(x instanceof ApiError ? x.message : 'Something went wrong.')); }, [id]);
    const film = useMemo(() => { try { return rec && develop(rec); } catch { return 'broken' as const; } }, [rec]);
    if (err || film === 'broken') return <div className="center-msg"><div className="h">{err ?? 'This match can’t be played back any more.'}</div><a className="btn sec" {...link('/')}>Back home</a></div>;
    if (!rec || !film) return <div className="center-msg"><div className="h">Unrolling the chronicle…</div></div>;
    return <Projector id={id} rec={rec} film={film} from={event === null ? 0 : film.playOf(event)} />;
}

function Projector({ id, rec, film, from }: { id: string; rec: Recorded; film: Film; from: number }) {
    const [at, setAt] = useState(from);
    const [playing, setPlaying] = useState(true);
    const [speed, setSpeed] = useState(1);
    // the events of the last action are only news (the herald's cries) when it was played, not jumped to
    const [fresh, setFresh] = useState(false);
    const jump = useCallback((to: number) => { setFresh(false); setAt(Math.max(0, Math.min(film.length, to))); }, [film]);
    useEffect(() => {
        if (!playing) return;
        if (at >= film.length) { setPlaying(false); return; }
        const t = window.setTimeout(() => { setFresh(true); setAt(at + 1); }, dwell(at ? rec.log[at - 1]?.action : undefined, film.events[at]!) / speed);
        return () => window.clearTimeout(t);
    }, [playing, at, speed, film, rec]);

    // while it plays, going back means the one before, not the start of what one is watching
    const before = (xs: number[]) => { const slack = playing ? 3 : 0; for (let i = xs.length - 1; i >= 0; i--) if (xs[i]! < at - slack) return xs[i]!; return 0; };
    const after = (xs: number[]) => xs.find(x => x > at) ?? film.length;
    const toggle = () => { if (at >= film.length) jump(0); setPlaying(!playing); };
    const keys = useRef<(e: KeyboardEvent) => void>(() => {});
    keys.current = e => {
        const k = e.key;
        if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement | null)?.closest?.('input:not([type=range]), textarea, select')) return;
        if (k === ' ') toggle();
        else if (k === 'ArrowLeft') jump(before(e.shiftKey ? film.turns : film.plays));
        else if (k === 'ArrowRight') jump(after(e.shiftKey ? film.turns : film.plays));
        else return;
        e.preventDefault(); e.stopPropagation();
    };
    useEffect(() => { const f = (e: KeyboardEvent) => keys.current(e); window.addEventListener('keydown', f, true); return () => window.removeEventListener('keydown', f, true); }, []);

    const state = useMemo(() => film.state(at), [film, at]);
    const lines = useMemo(() => film.lines.slice(Math.max(0, film.lineEnd[at]! - 300), film.lineEnd[at]!), [film, at]);
    const none = useMemo<GameEvent[]>(() => [], []);
    const colours = kitColours(rec.rosters.home, rec.rosters.away);
    const back = rec.gameId ? `/games/${rec.gameId}` : '/';
    const noop = () => {};
    const now = film.lines.slice(at ? film.lineEnd[at - 1]! : 0, film.lineEnd[at]!);
    const last = now.find(l => /^Touchdown/.test(l.text)) ?? lines[lines.length - 1];
    const pct = (x: number) => `${(x / Math.max(1, film.length)) * 100}%`, over = at >= film.length;
    const span = film.spans.reduce((a, b) => (b.at <= at ? b : a));
    const half = ['First half', 'Second half', 'Extra time'][span.half - 1] ?? '';
    const step = (k: 'turnBack' | 'back' | 'on' | 'turnOn', label: string, key: string, to: number) => (
        <button className="rp-step" title={`${label} (${key})`} aria-label={label} disabled={to === at || (k === 'on' || k === 'turnOn' ? over : at === 0)} onClick={() => jump(to)}><Ico k={k} size={k === 'back' || k === 'on' ? 24 : 22} /></button>
    );
    const controls = (
        <div className="card rp">
            <div className="rp-head">
                <span className={`rp-when ${span.coach && !over ? '' : 'end'}`} style={{ ['--who' as string]: span.coach ? css(colours[span.coach]) : 'transparent' }}>
                    {over ? 'Full time' : <><b>{span.coach ? rec.rosters[span.coach].name : 'Kick-off'}</b><small>{half}{span.coach ? ` · turn ${span.turn}` : ''}</small></>}
                </span>
                <span className="rp-speed" role="group" aria-label="Speed">{SPEEDS.map(x => <button key={x} className={x === speed ? 'on' : ''} aria-pressed={x === speed} aria-label={`${x} times the speed`} onClick={() => setSpeed(x)}>{x}×</button>)}</span>
            </div>
            <div className="rp-line" aria-live="off">{film.trouble && over ? <b>{film.trouble}</b> : at === 0 ? 'The teams take the field.' : last?.text ?? ''}</div>
            <div className="rp-track">
                <div className="rp-road" aria-hidden="true">
                    <div className="rp-run">
                        {film.spans.map((x, i) => <i key={i} className={x.coach ? '' : 'pause'} style={{ left: pct(x.at), width: pct((film.spans[i + 1]?.at ?? film.length) - x.at), ...(x.coach ? { ['--who' as string]: css(colours[x.coach]) } : {}) }} />)}
                        <span className="rp-ahead" style={{ left: pct(at) }} />
                    </div>
                </div>
                <div className="rp-marks">
                    {film.marks.map((m, i) => (
                        <button key={i} className={`rp-mark ${m.kind} ${m.at <= at ? 'past' : ''}`} style={{ left: pct(m.at), ['--who' as string]: m.side ? css(colours[m.side]) : 'var(--ink2)' }} title={m.text} aria-label={m.text}
                            onClick={() => { jump(m.from); setPlaying(true); }}>{m.kind === 'cas' && <Ico k="skull" size={13} />}{m.kind === 'td' && <TdBall />}</button>
                    ))}
                </div>
                <input type="range" min={0} max={film.length} value={at} onChange={e => jump(Number(e.target.value))} aria-label="Where in the match" aria-valuetext={over ? 'Full time' : `${half}${span.coach ? `, ${rec.rosters[span.coach].name}, turn ${span.turn}` : ', kick-off'}`} />
            </div>
            <div className="rp-btns">
                {step('turnBack', 'Turn before', 'Shift ←', before(film.turns))}
                {step('back', 'Player before', '←', before(film.plays))}
                <button className="rp-play" title="Space" aria-label={playing ? 'Pause' : over ? 'Watch again' : 'Play'} onClick={toggle}><Ico k={playing ? 'pause' : over ? 'again' : 'play'} size={28} /></button>
                {step('on', 'Next player', '→', after(film.plays))}
                {step('turnOn', 'Next turn', 'Shift →', after(film.turns))}
            </div>
        </div>
    );
    return (
        <Match key={id} seat="spectator" hs={{
            game: { rosters: rec.rosters, state, lines, news: film.news[at]!, scars: film.scars[at]!, lastEvents: fresh ? film.events[at]! : none },
            act: noop, run: noop, clearQueue: noop, quit: () => go(back), online: true, back: rec.gameId ? 'Game sheet' : undefined, replay: controls,
        }} />
    );
}
