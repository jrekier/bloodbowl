// The board. Pure rendering + raw pointer events; Match decides what they mean.
// Orientation 'v' (phone): home attacks up, row 0 at the top.
// Orientation 'h' (desktop): the same pitch turned sideways, row 0 on the left.

import { BB7, type Coach, type MatchState, type Sq } from '@bb/rules';
import { memo, useRef, type ReactNode } from 'react';
import { hash, type Scar } from './decor';
import { spriteUrl, useSpritesReady } from './sprites';
import { css, rosterPlayer, type RGB, type Roster } from './teams';

export type Orientation = 'v' | 'h';

export interface Overlay {
    at: Sq;
    kind: 'reach' | 'marked' | 'rush' | 'path' | 'dest' | 'sel' | 'target' | 'push' | 'band0' | 'band1' | 'band2' | 'band3';
}
export interface Badge { at: Sq; text: string; tone: 'gold' | 'white' | 'red' }

interface Props {
    state: MatchState;
    rosters: Record<Coach, Roster>;
    colours: Record<Coach, RGB>;
    orientation: Orientation;
    cell: number;
    overlays: Overlay[];
    badges: Badge[];
    dots: Sq[];
    dimmed: Set<string>;          // player ids drawn faded (already acted)
    scars?: Scar[];
    onSquare: (q: Sq, how: 'tap' | 'context' | 'long') => void;
    onHover?: (q: Sq | null) => void;
    children?: ReactNode;         // extra layers positioned in pitch pixels (the wheel)
}

export const pitchSize = (o: Orientation, cell: number) =>
    o === 'v' ? { w: BB7.cols * cell, h: BB7.rows * cell } : { w: BB7.rows * cell, h: BB7.cols * cell };

export const toPx = (q: Sq, o: Orientation, cell: number) =>
    o === 'v' ? { left: q.x * cell, top: q.y * cell } : { left: q.y * cell, top: q.x * cell };

function fromPx(px: number, py: number, o: Orientation, cell: number): Sq | null {
    const a = Math.floor(px / cell), b = Math.floor(py / cell);
    const q = o === 'v' ? { x: a, y: b } : { x: b, y: a };
    return q.x >= 0 && q.x < BB7.cols && q.y >= 0 && q.y < BB7.rows ? q : null;
}

const OVERLAY_STYLE: Record<Overlay['kind'], React.CSSProperties> = {
    reach:  { background: 'rgba(255,244,214,.20)', margin: 2, borderRadius: 4 },
    marked: { background: 'rgba(255,244,214,.12)', boxShadow: 'inset 0 0 0 2px rgba(200,36,28,.95)', margin: 2, borderRadius: 4 },
    rush:   { border: '2px dashed rgba(255,244,214,.6)', margin: 2, borderRadius: 4 },
    path:   { background: 'rgba(232,184,58,.28)', borderRadius: 5 },
    dest:   { border: '2.5px dashed #E8B83A', borderRadius: 6 },
    sel:    { border: '2.5px solid #E8B83A', borderRadius: 6, boxShadow: '0 0 0 2px rgba(42,26,13,.7), 0 0 10px rgba(232,184,58,.6)' },
    target: { border: '2.5px solid #D2281E', borderRadius: 6, boxShadow: '0 0 0 2px rgba(42,26,13,.6)' },
    push:   { border: '2.5px solid #E8B83A', background: 'rgba(232,184,58,.28)', borderRadius: 6 },
    band0:  { background: 'rgba(255,226,140,.34)' },
    band1:  { background: 'rgba(255,226,140,.22)' },
    band2:  { background: 'rgba(255,226,140,.13)' },
    band3:  { background: 'rgba(255,226,140,.06)' },
};

// ── the turf, drawn once per size: grass, mud, chalk, heraldic end zones ──

const W = BB7.cols, H = BB7.rows;

/** A hand-drawn line from a to b: wobbles a little, like it was chalked by a goblin. */
function wobble(x0: number, y0: number, x1: number, y1: number, cell: number, seed: number) {
    const n = Math.max(2, Math.round(Math.hypot(x1 - x0, y1 - y0) / (cell * 0.6)));
    const nx = -(y1 - y0), ny = x1 - x0, len = Math.hypot(nx, ny) || 1;
    let d = `M${x0.toFixed(1)} ${y0.toFixed(1)}`;
    for (let i = 1; i <= n; i++) {
        const t = i / n, j = i === n ? 0 : (hash(seed * 97 + i) - 0.5) * cell * 0.09;
        d += `L${(x0 + (x1 - x0) * t + (nx / len) * j).toFixed(1)} ${(y0 + (y1 - y0) * t + (ny / len) * j).toFixed(1)}`;
    }
    return d;
}

/** An irregular blob (mud, blood, divots), radius r around (cx, cy). */
function blob(cx: number, cy: number, r: number, seed: number, rough = 0.35, points = 11) {
    let d = '';
    for (let i = 0; i < points; i++) {
        const a = (i / points) * Math.PI * 2, rr = r * (1 - rough / 2 + hash(seed * 31 + i) * rough);
        d += `${i ? 'L' : 'M'}${(cx + Math.cos(a) * rr).toFixed(1)} ${(cy + Math.sin(a) * rr * 0.85).toFixed(1)}`;
    }
    return d + 'Z';
}

const Turf = memo(function Turf({ cell, o, home, away }: { cell: number; o: Orientation; home: string; away: string }) {
    const w = W * cell, h = H * cell;
    const flip = o === 'h' ? 'matrix(0 1 1 0 0 0)' : undefined;     // (x, y) → (y, x): the same pitch turned sideways
    const chalk = 'rgba(246,240,222,.86)';
    const lines: string[] = [];
    let seed = 1;
    for (const row of [1, 7, 10, 13, 19]) lines.push(wobble(2, row * cell, w - 2, row * cell, cell, seed++));
    for (const col of [2, W - 2]) lines.push(wobble(col * cell, cell, col * cell, (H - 1) * cell, cell, seed++));
    lines.push(wobble(3, 3, w - 3, 3, cell, seed++), wobble(w - 3, 3, w - 3, h - 3, cell, seed++), wobble(w - 3, h - 3, 3, h - 3, cell, seed++), wobble(3, h - 3, 3, 3, cell, seed++));
    const mud: string[] = [];
    // worn ground where the scrums happen: both lines of scrimmage and midfield, mostly down the middle
    for (let i = 0; i < 22; i++) {
        const row = [6.6, 7.4, 10, 12.6, 13.4][i % 5]!;
        const x = (5.5 + (hash(i * 7 + 3) - 0.5) * (i % 3 ? 5 : 8)) * cell, y = (row + (hash(i * 13 + 5) - 0.5) * 1.3) * cell;
        mud.push(blob(x, y, cell * (0.3 + hash(i * 3 + 1) * 0.45), i + 40, 0.6, 13));
    }
    const grid: string[] = [];
    for (let x = 1; x < W; x++) grid.push(`M${x * cell} 0V${h}`);
    for (let y = 1; y < H; y++) grid.push(`M0 ${y * cell}H${w}`);
    const stripes = Array.from({ length: H / 2 }, (_, i) => <rect key={i} x={0} y={(2 * i + 1) * cell} width={w} height={cell} fill={i % 2 ? 'rgba(0,0,0,.07)' : 'rgba(255,255,200,.035)'} />);
    const vw = o === 'h' ? h : w, vh = o === 'h' ? w : h;
    return (
        <svg className="turf" width={vw} height={vh} viewBox={`0 0 ${vw} ${vh}`} aria-hidden="true">
            <defs>
                <filter id="grain" x="0" y="0" width="100%" height="100%">
                    <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="3" />
                    <feColorMatrix values="0 0 0 0 0.1  0 0 0 0 0.18  0 0 0 0 0.05  0 0 0 0.5 0" />
                    <feComposite in2="SourceGraphic" operator="in" />
                </filter>
                <filter id="patchy" x="0" y="0" width="100%" height="100%">
                    <feTurbulence type="fractalNoise" baseFrequency="0.018" numOctaves="3" seed="8" />
                    <feColorMatrix values="0 0 0 0 0.42  0 0 0 0 0.45  0 0 0 0 0.16  0 0 0 0.9 -0.42" />
                    <feComposite in2="SourceGraphic" operator="in" />
                </filter>
                <filter id="rough"><feTurbulence type="fractalNoise" baseFrequency="0.09" numOctaves="2" seed="2" /><feDisplacementMap in="SourceGraphic" scale={cell * 0.22} /></filter>
                <filter id="chalky"><feTurbulence type="fractalNoise" baseFrequency="0.7" numOctaves="1" seed="5" result="n" /><feDisplacementMap in="SourceGraphic" in2="n" scale="2.2" /></filter>
                <pattern id="herald-home" width={cell * 0.7} height={cell * 0.7} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                    <rect width={cell * 0.35} height={cell * 0.7} fill="rgba(0,0,0,.16)" />
                </pattern>
                <pattern id="herald-away" width={cell * 0.7} height={cell * 0.7} patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
                    <rect width={cell * 0.35} height={cell * 0.7} fill="rgba(0,0,0,.16)" />
                </pattern>
            </defs>
            <g transform={flip}>
                <rect width={w} height={h} fill="#456F2C" />
                {stripes}
                <rect width={w} height={h} fill="#000" filter="url(#patchy)" />
                <g filter="url(#rough)" opacity={0.7}>
                    {mud.map((d, i) => <path key={i} d={d} fill={i % 4 ? '#6B4A2A' : '#4E331B'} opacity={i % 4 ? 0.7 : 0.8} />)}
                </g>
                <rect y={0} width={w} height={cell} fill={away} opacity={0.5} />
                <rect y={0} width={w} height={cell} fill="url(#herald-away)" />
                <rect y={h - cell} width={w} height={cell} fill={home} opacity={0.5} />
                <rect y={h - cell} width={w} height={cell} fill="url(#herald-home)" />
                <rect width={w} height={h} fill="#000" filter="url(#grain)" opacity={0.55} />
                <path d={grid.join('')} stroke="rgba(20,30,10,.22)" strokeWidth={1} />
                <g filter="url(#chalky)" fill="none" stroke={chalk} strokeWidth={Math.max(2, cell * 0.05)} strokeLinecap="round">
                    {lines.map((d, i) => <path key={i} d={d} opacity={i === 2 ? 0.6 : i >= 7 ? 0.5 : 0.9} />)}
                </g>
            </g>
        </svg>
    );
});

/** The mess the match leaves behind: divots, blood, the odd puddle of Troll vomit. */
function ScarLayer({ scars, cell, o }: { scars: Scar[]; cell: number; o: Orientation }) {
    const w = W * cell, h = H * cell;
    const vw = o === 'h' ? h : w, vh = o === 'h' ? w : h;
    return (
        <svg className="turf" width={vw} height={vh} viewBox={`0 0 ${vw} ${vh}`} aria-hidden="true">
            <g transform={o === 'h' ? 'matrix(0 1 1 0 0 0)' : undefined}>
                {scars.map(sc => {
                    const cx = (sc.at.x + 0.5 + (hash(sc.n * 5) - 0.5) * 0.5) * cell, cy = (sc.at.y + 0.5 + (hash(sc.n * 7) - 0.5) * 0.5) * cell;
                    if (sc.kind === 'divot') return (
                        <g key={sc.n} opacity={0.85}>
                            <path d={blob(cx, cy, cell * 0.3, sc.n, 0.6)} fill="#4A3019" />
                            <path d={blob(cx + cell * 0.05, cy - cell * 0.04, cell * 0.17, sc.n + 9, 0.6)} fill="#2E1D0E" />
                            {[0, 1, 2].map(i => <path key={i} d={blob(cx + (hash(sc.n * 11 + i) - 0.5) * cell * 0.9, cy + (hash(sc.n * 17 + i) - 0.5) * cell * 0.9, cell * 0.06, sc.n + i, 0.5, 6)} fill="#5C4024" />)}
                        </g>
                    );
                    const fill = sc.kind === 'blood' ? '#7E0F0B' : '#8C9A23';
                    return (
                        <g key={sc.n} opacity={sc.kind === 'blood' ? 0.82 : 0.7}>
                            <path d={blob(cx, cy, cell * 0.32, sc.n, 0.75, 14)} fill={fill} />
                            {[0, 1, 2, 3].map(i => {
                                const a = hash(sc.n * 23 + i) * Math.PI * 2, r = cell * (0.35 + hash(sc.n * 29 + i) * 0.3);
                                return <circle key={i} cx={cx + Math.cos(a) * r} cy={cy + Math.sin(a) * r} r={cell * (0.03 + hash(sc.n + i) * 0.04)} fill={fill} />;
                            })}
                        </g>
                    );
                })}
            </g>
        </svg>
    );
}

export function Pitch(p: Props) {
    useSpritesReady();
    const { state, orientation: o, cell } = p;
    const size = pitchSize(o, cell);
    const press = useRef<{ t: number; q: Sq; fired: boolean } | null>(null);

    const sqAt = (e: React.PointerEvent | React.MouseEvent) => {
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        return fromPx(e.clientX - r.left, e.clientY - r.top, o, cell);
    };

    const bg: React.CSSProperties = { width: size.w, height: size.h };

    const ball = state.ball;
    return (
        <div
            className="pitch"
            style={bg}
            onPointerDown={e => {
                const q = sqAt(e);
                if (!q || e.button !== 0) return;
                const rec = { t: window.setTimeout(() => { rec.fired = true; p.onSquare(q, 'long'); }, 450), q, fired: false };
                press.current = rec;
            }}
            onPointerUp={e => {
                const rec = press.current;
                press.current = null;
                if (!rec) return;
                clearTimeout(rec.t);
                if (rec.fired) return;
                const q = sqAt(e);
                if (q) p.onSquare(q, 'tap');
            }}
            onPointerLeave={() => { if (press.current) { clearTimeout(press.current.t); press.current = null; } p.onHover?.(null); }}
            onPointerMove={e => {
                if (press.current) { const q = sqAt(e); if (!q || q.x !== press.current.q.x || q.y !== press.current.q.y) { clearTimeout(press.current.t); press.current = null; } }
                if (e.pointerType === 'mouse') p.onHover?.(sqAt(e));
            }}
            onContextMenu={e => { e.preventDefault(); const q = sqAt(e); if (q) p.onSquare(q, 'context'); }}
        >
            <Turf cell={cell} o={o} home={css(p.colours.home)} away={css(p.colours.away)} />
            {p.scars && p.scars.length > 0 && <ScarLayer scars={p.scars} cell={cell} o={o} />}

            {p.overlays.map((ov, i) => {
                const { left, top } = toPx(ov.at, o, cell);
                const s = OVERLAY_STYLE[ov.kind];
                const m = (s.margin as number) ?? 0;
                return <div key={i} style={{ position: 'absolute', left: left + m, top: top + m, width: cell - 2 * m, height: cell - 2 * m, boxSizing: 'border-box', ...s, margin: 0 }} />;
            })}

            {Object.values(state.players).map(pl => {
                if (!pl.at) return null;
                const { left, top } = toPx(pl.at, o, cell);
                const r = rosterPlayer(p.rosters[pl.team], pl);
                const url = r ? spriteUrl(r.sprite, p.colours[pl.team]) : undefined;
                const down = pl.state === 'prone' || pl.state === 'stunned';
                return (
                    <div key={pl.id} className="token" style={{ left, top, width: cell, height: cell, opacity: p.dimmed.has(pl.id) ? 0.5 : 1 }}>
                        <span className="token-base" style={{ background: css(p.colours[pl.team]) }} />
                        {url
                            ? <img className="px" src={url} alt={pl.name} style={{ height: cell * 0.86, transform: down ? `rotate(${pl.state === 'stunned' ? -90 : 90}deg)` : undefined, filter: down ? 'saturate(.5) brightness(.85)' : undefined }} />
                            : <span className="token-fallback" style={{ background: css(p.colours[pl.team]) }}>{pl.name[0]}</span>}
                        {pl.state === 'stunned' && <span className="token-tag">S</span>}
                        {pl.distracted && <span className="token-tag dz">zz</span>}
                        {ball.carrier === pl.id && <span className="ball carried" style={{ width: cell * 0.3, height: cell * 0.3 }} />}
                    </div>
                );
            })}

            {ball.at && !ball.carrier && (() => {
                const { left, top } = toPx(ball.at, o, cell);
                const d = cell * 0.36;
                return <span className="ball" style={{ left: left + (cell - d) / 2, top: top + (cell - d) / 2, width: d, height: d }} />;
            })()}

            {p.dots.map((q, i) => {
                const { left, top } = toPx(q, o, cell);
                const d = Math.max(8, cell * 0.26);
                return <span key={i} className="dot" style={{ left: left + (cell - d) / 2, top: top + (cell - d) / 2, width: d, height: d }} />;
            })}

            {p.badges.map((b, i) => {
                const { left, top } = toPx(b.at, o, cell);
                return <span key={i} className={`badge ${b.tone}`} style={{ left: left + cell * 0.5, top: top - 7 }}>{b.text}</span>;
            })}

            {p.children}
        </div>
    );
}
