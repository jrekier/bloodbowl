// Nuffle's Wheel: the Prayers to Nuffle and Desperate Measures rolled before the game, shown one by one on a wheel the
// coach spins. The engine has already rolled them (state.extras[coach].rolls, duplicates included): the wheel only
// replays the dice, so it can't change a thing. Ticks as it turns, a bang, a flash and sparks when it lands; a fizzle
// and another spin on a duplicate, as at the table. Sounds are made on the spot with Web Audio (no files), and can be
// muted. With reduced motion asked for, it lands at once.

import { MEASURES, PRAYERS_D16, PRAYERS_D8, rulesOf, type Coach, type MatchState, type NuffleRoll } from '@bb/rules';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { css, type RGB } from './kits';

export type WheelRoll = NuffleRoll & { coach: Coach };

/** Every roll made before this match, home's first. */
export const nuffleRolls = (s: MatchState): WheelRoll[] =>
    (['home', 'away'] as Coach[]).flatMap(c => (s.extras?.[c]?.rolls ?? []).map(r => ({ ...r, coach: c })));

// ── "seen it" per match, so a reload doesn't spin it all again ─────────────
const hash = (t: string) => { let h = 5381; for (let i = 0; i < t.length; i++) h = (Math.imul(h, 33) ^ t.charCodeAt(i)) >>> 0; return h.toString(36); };
export const wheelKey = (s: MatchState, rolls: WheelRoll[]) => `bb.nuffle.${hash(JSON.stringify(rolls) + s.teams.home.name + s.teams.away.name)}`;
export const wheelSeen = (key: string) => { try { return localStorage.getItem(key) === '1'; } catch { return false; } };
export const markWheelSeen = (key: string) => { try { localStorage.setItem(key, '1'); } catch { /* private mode */ } };

// ── sound, made on the spot ────────────────────────────────────────────────
let ac: AudioContext | null = null;
const soundOn = () => { try { return localStorage.getItem('bb.sound') !== 'off'; } catch { return true; } };
function audio(): AudioContext | null {
    if (!soundOn()) return null;
    try {
        ac ??= new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
        if (ac.state === 'suspended') void ac.resume();
        return ac;
    } catch { return null; }
}
function noise(a: AudioContext, secs: number) {
    const buf = a.createBuffer(1, Math.floor(a.sampleRate * secs), a.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 2;
    const src = a.createBufferSource(); src.buffer = buf; return src;
}
function tick() {
    const a = audio(); if (!a) return;
    const o = a.createOscillator(), g = a.createGain(), t = a.currentTime;
    o.type = 'square'; o.frequency.value = 1500 + Math.random() * 250;
    g.gain.setValueAtTime(0.035, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.03);
    o.connect(g).connect(a.destination); o.start(t); o.stop(t + 0.04);
}
function boom() {
    const a = audio(); if (!a) return;
    const t = a.currentTime;
    // the bang: a burst of noise through a closing low-pass
    const n = noise(a, 1.1), f = a.createBiquadFilter(), g = a.createGain();
    f.type = 'lowpass'; f.frequency.setValueAtTime(2400, t); f.frequency.exponentialRampToValueAtTime(70, t + 0.9);
    g.gain.setValueAtTime(0.75, t); g.gain.exponentialRampToValueAtTime(0.001, t + 1.1);
    n.connect(f).connect(g).connect(a.destination); n.start(t);
    // the thump under it
    const o = a.createOscillator(), og = a.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(38, t + 0.45);
    og.gain.setValueAtTime(0.8, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.6);
    o.connect(og).connect(a.destination); o.start(t); o.stop(t + 0.65);
    // a fanfare blip on top
    [523, 659, 784].forEach((hz, i) => {
        const b = a.createOscillator(), bg = a.createGain(), s = t + 0.12 + i * 0.09;
        b.type = 'triangle'; b.frequency.value = hz;
        bg.gain.setValueAtTime(0.0001, s); bg.gain.exponentialRampToValueAtTime(0.12, s + 0.02); bg.gain.exponentialRampToValueAtTime(0.0001, s + 0.35);
        b.connect(bg).connect(a.destination); b.start(s); b.stop(s + 0.4);
    });
}
function fizzle() {
    const a = audio(); if (!a) return;
    const o = a.createOscillator(), g = a.createGain(), t = a.currentTime;
    o.type = 'sawtooth'; o.frequency.setValueAtTime(420, t); o.frequency.exponentialRampToValueAtTime(90, t + 0.7);
    g.gain.setValueAtTime(0.12, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.75);
    o.connect(g).connect(a.destination); o.start(t); o.stop(t + 0.8);
}

// ── the wheel ──────────────────────────────────────────────────────────────
const R = 100;
const pt = (deg: number, r: number) => { const t = (deg * Math.PI) / 180; return [r * Math.sin(t), -r * Math.cos(t)] as const; };
const slice = (from: number, to: number) => {
    const [x1, y1] = pt(from, R), [x2, y2] = pt(to, R);
    return `M0 0 L${x1.toFixed(2)} ${y1.toFixed(2)} A${R} ${R} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
};
const PALETTE = { prayer: ['#A3201A', '#EAD9B0', '#C8861E', '#EAD9B0'], measure: ['#4A2160', '#EAD9B0', '#7B3A8E', '#EAD9B0'] };
const BANGS = ['BANG!', 'KA-BOOM!', 'WHUMP!', 'NUFFLE WILLS IT!', 'KRAKOOM!', 'HUZZAH!'];
const reduced = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const norm = (a: number) => ((a % 360) + 360) % 360;

function Wheel({ entries, table, angle, win }: { entries: string[]; table: 'prayer' | 'measure'; angle: number; win: number | null }) {
    const n = entries.length, seg = 360 / n;
    const pal = PALETTE[table];
    return (
        <svg className="nw-wheel" viewBox="-112 -118 224 230" aria-hidden="true">
            <g transform={`rotate(${angle})`}>
                {entries.map((e, i) => {
                    const dark = i % 2 === 0;
                    return (
                        <g key={e}>
                            <path d={slice(i * seg - seg / 2, i * seg + seg / 2)} fill={pal[i % pal.length]} stroke="#2A1A0D" strokeWidth="0.8"
                                  className={win === i ? 'nw-win' : undefined} />
                            <text transform={`rotate(${i * seg}) translate(0 ${-R + 7}) rotate(90)`} className={`nw-label ${dark ? 'light' : 'dark'}`}
                                  fontSize={n > 8 ? 6.3 : 8.4} dominantBaseline="middle">{i + 1} · {e}</text>
                        </g>
                    );
                })}
                {entries.map((_, i) => { const [x, y] = pt(i * seg - seg / 2, R - 2); return <circle key={i} cx={x} cy={y} r="1.8" className="nw-peg" />; })}
            </g>
            <circle r={R} fill="none" stroke="#2A1A0D" strokeWidth="3" />
            <circle r="19" className="nw-hub" />
            <text className="nw-hub-n" dominantBaseline="central" textAnchor="middle">{n === 16 ? 'D16' : 'D8'}</text>
            <path d="M0 -96 L-9 -116 L9 -116 Z" className="nw-pointer" />
        </svg>
    );
}

export function NuffleWheel({ s, rolls, colours, onClose }: { s: MatchState; rolls: WheelRoll[]; colours: Record<Coach, RGB>; onClose: () => void }) {
    const [idx, setIdx] = useState(0);
    const [step, setStep] = useState(0);                     // which result of this roll the wheel is on (duplicates first)
    const [angle, setAngle] = useState(0);
    const [phase, setPhase] = useState<'ready' | 'spinning' | 'dup' | 'landed'>('ready');
    const [bursts, setBursts] = useState(0);
    const [sound, setSound] = useState(soundOn);
    const raf = useRef(0);
    const angleRef = useRef(0);          // the wheel's angle now (a spin that follows a duplicate starts from here)
    const roll = rolls[idx]!;
    const entries = useMemo(() => (roll.table === 'measure' ? MEASURES : rulesOf(s).id === 'bb11' ? PRAYERS_D16 : PRAYERS_D8) as string[], [roll.table, s]);
    const n = entries.length, seg = 360 / n;
    const result = roll.results[step]!;
    const target = entries.indexOf(result);
    useEffect(() => () => cancelAnimationFrame(raf.current), []);

    const spin = useCallback((which: number) => {
        const goal = entries.indexOf(roll.results[which]!);
        // land the goal segment under the pointer, a little off-centre, after four to six turns
        const jitter = (Math.random() - 0.5) * seg * 0.6;
        const from = angleRef.current;
        const to = from + 360 * (4 + Math.floor(Math.random() * 3)) + norm(-goal * seg + jitter - from);
        const ms = reduced() ? 0 : 3400;
        setPhase('spinning');
        const t0 = performance.now();
        let last = Math.round(norm(-from) / seg) % n;
        const frame = (t: number) => {
            const k = ms ? Math.min(1, (t - t0) / ms) : 1;
            const a = from + (to - from) * (1 - (1 - k) ** 4);          // ease out: fast, then the long crawl past the pegs
            angleRef.current = a; setAngle(a);
            const under = Math.round(norm(-a) / seg) % n;
            if (under !== last) { last = under; tick(); }
            if (k < 1) { raf.current = requestAnimationFrame(frame); return; }
            if (which < roll.results.length - 1) {
                // a duplicate: Nuffle has granted that already, round it goes again
                setPhase('dup'); fizzle();
                window.setTimeout(() => { setStep(which + 1); spin(which + 1); }, reduced() ? 300 : 1400);
            } else {
                setPhase('landed'); setBursts(b => b + 1); boom();
            }
        };
        raf.current = requestAnimationFrame(frame);
    }, [entries, n, roll.results, seg]);

    const next = () => { if (idx + 1 >= rolls.length) { onClose(); return; } setIdx(idx + 1); setStep(0); setPhase('ready'); };
    const team = s.teams[roll.coach].name;
    const ofTable = rolls.filter(r => r.coach === roll.coach && r.table === roll.table);
    const nth = ofTable.indexOf(roll) + 1;
    const kind = roll.table === 'prayer' ? 'Prayer to Nuffle' : 'Desperate Measure';
    const toggleSound = () => { const on = !sound; setSound(on); try { localStorage.setItem('bb.sound', on ? 'on' : 'off'); } catch { /* */ } };

    return (
        <div className="nw-overlay" role="dialog" aria-label="Nuffle's Wheel">
            {phase === 'landed' && <div className="nw-flash" key={`f${bursts}`} />}
            <div className={`nw-box card parchment ${phase === 'landed' ? 'nw-shake' : ''}`} key={`b${bursts}`}>
                <div className="nw-band" style={{ background: css(colours[roll.coach]) }}>
                    <span>{team}</span><span>{kind} {nth} of {ofTable.length}</span>
                </div>
                <div className="nw-title">{roll.table === 'prayer' ? "Nuffle's Wheel" : 'Desperate Measures'}</div>
                <div className="nw-stage">
                    <button className="nw-spin-area" disabled={phase !== 'ready'} onClick={() => spin(0)} aria-label="Spin the wheel">
                        <Wheel entries={entries} table={roll.table} angle={angle} win={phase === 'landed' ? target : null} />
                    </button>
                    {phase === 'landed' && (
                        <div className="nw-sparks" key={`s${bursts}`} aria-hidden="true">
                            {Array.from({ length: 30 }, (_, i) => (
                                <i key={i} style={{ ['--a' as string]: `${(i * 360) / 30 + (i % 3) * 7}deg`, ['--d' as string]: `${110 + ((i * 37) % 90)}px`, ['--c' as string]: ['#FFE27A', '#F06A4F', '#FFF6DE', '#E0AC3A'][i % 4] }} />
                            ))}
                        </div>
                    )}
                    {phase === 'landed' && <div className="nw-bang" key={`w${bursts}`}>{BANGS[(idx * 7 + roll.results.length) % BANGS.length]}</div>}
                    {phase === 'dup' && <div className="nw-dup">{result}? Already granted! Round it goes again…</div>}
                </div>
                <div className="nw-result" aria-live="polite">
                    {phase === 'landed' ? <>
                        <div className="nw-name">{result}</div>
                        <div className="nw-detail">{roll.detail}</div>
                        {roll.results.length > 1 && <div className="nw-note">Re-rolled: {roll.results.slice(0, -1).join(', ')} (already granted).</div>}
                    </> : phase === 'ready' ? <div className="nw-detail">{team}: tap the wheel, or Spin, and see what Nuffle grants.</div>
                        : <div className="nw-detail">&nbsp;</div>}
                </div>
                <div className="btns two">
                    <button className="btn sec" onClick={onClose}>Skip</button>
                    {phase === 'landed'
                        ? <button className="btn pri" onClick={next}>{idx + 1 >= rolls.length ? 'To the pitch!' : 'Next'}</button>
                        : <button className="btn pri" disabled={phase !== 'ready'} onClick={() => spin(0)}>Spin!</button>}
                </div>
                <button className="nw-sound" onClick={toggleSound}>{sound ? 'Sound on' : 'Sound off'}</button>
            </div>
        </div>
    );
}
