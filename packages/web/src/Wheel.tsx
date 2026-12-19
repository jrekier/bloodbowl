// The v1 action wheel, forged in iron and trimmed with gold: donut slices sized to the number of legal
// actions, a centre that closes it, kept inside the pitch.

import { contextFromTouch } from './touch';

export interface WheelItem {
    key: string;
    label: string;
    accent: string;
    fill?: string;
    icon: string;            // svg path
    shortcut?: string;
    onPick: () => void;
}

export const ICONS = {
    block: 'M5 5l14 14M19 5L5 19',
    blitz: 'M13 3L5 13h6l-1 8 8-10h-6z',
    foul: 'M7 20l3-9 4 3 3-11',
    special: 'M12 3l2.5 6 6.5.5-5 4.2 1.6 6.3L12 16.6 6.4 20l1.6-6.3-5-4.2 6.5-.5z',
    stop: 'M7 7h10v10H7z',
    stand: 'M12 20V8M7 12l5-5 5 5M7 4h10',
    pass: 'M4 18L18 6M18 6h-7M18 6v7',
    handoff: 'M4 12h10M10 8l4 4-4 4M18 6v12',
    ttm: 'M6 20c2-6 6-10 12-12M14 4l4 4-4 4M6 14a2 2 0 1 0 0-.01',
    back: 'M10 6l-6 6 6 6M4 12h16',
    secure: 'M4 12a8 5 0 1 0 16 0a8 5 0 1 0-16 0M9 12h6M10 10.5v3M14 10.5v3',
    punt: 'M5 19l5-1 3-6-2-4M13 12l4 1M15 6a2.5 2.5 0 1 0 .01 0M8 8l3 0',
};

interface Props {
    cx: number; cy: number;          // centre in pitch pixels
    bounds: { w: number; h: number };
    items: WheelItem[];
    onClose: () => void;
    radius?: number;
}

export function Wheel({ cx, cy, bounds, items, onClose, radius = 108 }: Props) {
    const ri = Math.round(radius * 0.36), ro = radius;
    const x = Math.max(ro, Math.min(bounds.w - ro, cx)), y = Math.max(ro, Math.min(bounds.h - ro, cy));
    const n = items.length;
    const sweep = (2 * Math.PI) / n, gap = n > 1 ? 0.045 : 0;
    const C = ro + 2, W = 2 * C;
    const pt = (r: number, a: number) => [C + r * Math.cos(a), C + r * Math.sin(a)] as const;

    return (
        <div className="wheel-layer" onPointerDown={e => { e.stopPropagation(); if (e.target === e.currentTarget) onClose(); }}
             onPointerUp={e => e.stopPropagation()} onContextMenu={e => { e.preventDefault(); if (!contextFromTouch(e)) onClose(); }}>
            <div style={{ position: 'absolute', left: x - C, top: y - C, width: W, height: W }}>
                <svg width={W} height={W} viewBox={`0 0 ${W} ${W}`} aria-hidden="true" style={{ position: 'absolute', inset: 0, filter: 'drop-shadow(0 6px 8px rgba(0,0,0,.6))' }}>
                    {items.map((it, i) => {
                        const a0 = -Math.PI / 2 + i * sweep + gap / 2, a1 = a0 + sweep - gap;
                        const large = a1 - a0 > Math.PI ? 1 : 0;
                        if (n === 1) return <circle key={it.key} cx={C} cy={C} r={(ri + ro) / 2} fill="none" stroke={it.fill ?? '#2B2520'} strokeWidth={ro - ri} />;
                        const [x0, y0] = pt(ro, a0), [x1, y1] = pt(ro, a1), [x2, y2] = pt(ri, a1), [x3, y3] = pt(ri, a0);
                        return <path key={it.key} d={`M${x0} ${y0}A${ro} ${ro} 0 ${large} 1 ${x1} ${y1}L${x2} ${y2}A${ri} ${ri} 0 ${large} 0 ${x3} ${y3}Z`}
                                     fill={it.fill ?? '#2B2520'} stroke="#E0AC3A" strokeOpacity={0.8} strokeWidth={2} />;
                    })}
                    <circle cx={C} cy={C} r={ri - 4} fill="#EAD9B0" stroke="#2A1A0D" strokeWidth={2} />
                    <circle cx={C} cy={C} r={ro + 0.5} fill="none" stroke="#2A1A0D" strokeWidth={2} />
                </svg>
                {items.map((it, i) => {
                    const mid = -Math.PI / 2 + (i + 0.5) * sweep;
                    const [lx, ly] = n === 1 ? [C, C - (ri + ro) / 2] : pt((ri + ro) / 2, mid);
                    return (
                        <button key={it.key} className="wheel-btn" style={{ left: lx - 36, top: ly - 30 }} onClick={it.onPick}>
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={it.accent} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={it.icon} /></svg>
                            <span>{it.label.split('|').map((l, j) => <span key={j} style={{ display: 'block' }}>{l}</span>)}{it.shortcut && <kbd className="mini">{it.shortcut}</kbd>}</span>
                        </button>
                    );
                })}
                <button className="wheel-close" aria-label="Close" style={{ left: C - 18, top: C - 18 }} onClick={onClose}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
                </button>
            </div>
        </div>
    );
}
