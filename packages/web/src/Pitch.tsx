// The board. Pure rendering + raw pointer events; Match decides what they mean.
// Orientation 'v' (phone): home attacks up, row 0 at the top.
// Orientation 'h' (desktop): the same pitch turned sideways, row 0 on the left.

import { BB7, type Coach, type MatchState, type Sq } from '@bb/rules';
import { useRef, type ReactNode } from 'react';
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
    reach:  { background: 'rgba(255,255,255,.13)', margin: 2, borderRadius: 5 },
    marked: { background: 'rgba(255,255,255,.10)', boxShadow: 'inset 0 0 0 2px rgba(255,90,95,.85)', margin: 2, borderRadius: 5 },
    rush:   { border: '1.5px dashed rgba(255,255,255,.45)', margin: 2, borderRadius: 5 },
    path:   { background: 'rgba(245,197,24,.18)', borderRadius: 6 },
    dest:   { border: '2px dashed rgba(245,197,24,.8)', borderRadius: 7 },
    sel:    { border: '2px solid #F5C518', borderRadius: 7, boxShadow: '0 0 0 3px rgba(245,197,24,.25)' },
    target: { border: '2px solid #FF5A5F', borderRadius: 7 },
    push:   { border: '2px solid #F5C518', background: 'rgba(245,197,24,.22)', borderRadius: 7 },
    band0:  { background: 'rgba(111,155,255,.30)' },
    band1:  { background: 'rgba(111,155,255,.20)' },
    band2:  { background: 'rgba(111,155,255,.12)' },
    band3:  { background: 'rgba(111,155,255,.06)' },
};

export function Pitch(p: Props) {
    useSpritesReady();
    const { state, orientation: o, cell } = p;
    const size = pitchSize(o, cell);
    const press = useRef<{ t: number; q: Sq; fired: boolean } | null>(null);

    const sqAt = (e: React.PointerEvent | React.MouseEvent) => {
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        return fromPx(e.clientX - r.left, e.clientY - r.top, o, cell);
    };

    const stripe = `${2 * cell}px`;
    const bg: React.CSSProperties = {
        width: size.w, height: size.h,
        backgroundColor: '#2D6A39',
        backgroundImage: [
            'linear-gradient(to right, rgba(255,255,255,.09) 1px, transparent 1px)',
            'linear-gradient(to bottom, rgba(255,255,255,.09) 1px, transparent 1px)',
            o === 'v' ? 'linear-gradient(to bottom, transparent 50%, rgba(0,0,0,.07) 50%)'
                      : 'linear-gradient(to right, transparent 50%, rgba(0,0,0,.07) 50%)',
        ].join(','),
        backgroundSize: `${cell}px ${cell}px, ${cell}px ${cell}px, ${o === 'v' ? `100% ${stripe}` : `${stripe} 100%`}`,
    };

    const line = (a: number, horizontalInV: boolean, color: string, thick = 2): React.CSSProperties => {
        // horizontalInV: a line across the pitch at row boundary `a` (else: down the pitch at column boundary `a`)
        const across = o === 'v' ? horizontalInV : !horizontalInV;
        return across
            ? { position: 'absolute', left: 0, top: a * cell - thick / 2, width: size.w, height: thick, background: color }
            : { position: 'absolute', top: 0, left: a * cell - thick / 2, width: thick, height: size.h, background: color };
    };
    const zone = (row: number, team: Coach): React.CSSProperties => {
        const { left, top } = toPx({ x: 0, y: row }, o, cell);
        return { position: 'absolute', left, top, width: o === 'v' ? size.w : cell, height: o === 'v' ? cell : size.h, background: css(p.colours[team], 0.25) };
    };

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
            <div style={zone(0, 'away')} />
            <div style={zone(BB7.rows - 1, 'home')} />
            <div style={line(BB7.rows / 2, true, 'rgba(255,255,255,.55)')} />
            <div style={line(7, true, 'rgba(255,255,255,.75)')} />
            <div style={line(13, true, 'rgba(255,255,255,.75)')} />
            <div style={line(2, false, 'rgba(255,255,255,.28)')} />
            <div style={line(BB7.cols - 2, false, 'rgba(255,255,255,.28)')} />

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
