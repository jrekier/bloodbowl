// Dragging players during set-up: from the pitch or the bench, onto a square
// (or a team-mate, to swap) or back onto the bench. A press that doesn't move
// stays a tap, so tap-then-tap keeps working. Touch drags show the player above
// the finger and drop him where his feet are, so the thumb never hides the target.

import type { Sq } from '@bb/rules';
import { useSyncExternalStore } from 'react';

export interface DragState {
    id: string;
    x: number;              // pointer position (client px)
    y: number;
    touch: boolean;
    active: boolean;        // moved far enough to be a drag
    over: Sq | null;        // pitch square under the player's feet
    overBench: boolean;
}

let cur: DragState | null = null;
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };
const set = (d: DragState | null) => { cur = d; emit(); };

/** The pitch registers how to turn a client point into a square (it knows its orientation and size). */
let squareAt: ((x: number, y: number) => Sq | null) | null = null;
export const registerPitch = (f: ((x: number, y: number) => Sq | null) | null) => { squareAt = f; };

/** Clicks that follow a drag are swallowed (a dragged bench chip must not also toggle). */
let swallowUntil = 0;
export const swallowClick = () => Date.now() < swallowUntil;

export function useDrag() {
    return useSyncExternalStore(cb => { listeners.add(cb); return () => listeners.delete(cb); }, () => cur);
}

/** How far above the finger the dragged player floats, in px (touch only). */
export const LIFT = 56;
const THRESHOLD = 6;

export function startDrag(e: React.PointerEvent, id: string, h: {
    onDrop: (id: string, to: Sq | 'bench') => void;
    onActive?: () => void;
    onTap?: () => void;
}) {
    if (e.button !== 0) return;
    e.stopPropagation();
    const touch = e.pointerType !== 'mouse';
    const x0 = e.clientX, y0 = e.clientY, pid = e.pointerId;
    set({ id, x: x0, y: y0, touch, active: false, over: null, overBench: false });

    const where = (x: number, y: number) => {
        const fy = touch ? y - LIFT * 0.45 : y;                  // the feet of the floating player
        const over = squareAt?.(x, fy) ?? null;
        const el = document.elementFromPoint(x, y);
        return { over, overBench: !over && !!el?.closest('.bench') };
    };
    const move = (ev: PointerEvent) => {
        if (ev.pointerId !== pid || !cur) return;
        let active = cur.active;
        if (!active && Math.hypot(ev.clientX - x0, ev.clientY - y0) > THRESHOLD) { active = true; h.onActive?.(); }
        if (active) { ev.preventDefault(); set({ ...cur, x: ev.clientX, y: ev.clientY, active, ...where(ev.clientX, ev.clientY) }); }
    };
    const end = (ev: PointerEvent) => {
        if (ev.pointerId !== pid) return;
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', end);
        window.removeEventListener('pointercancel', cancel);
        const d = cur;
        set(null);
        if (!d) return;
        if (!d.active) { h.onTap?.(); return; }
        swallowUntil = Date.now() + 60;     // just the click that ends this drag
        const w = where(ev.clientX, ev.clientY);
        if (w.over) h.onDrop(d.id, w.over);
        else if (w.overBench) h.onDrop(d.id, 'bench');
    };
    const cancel = (ev: PointerEvent) => {
        if (ev.pointerId !== pid) return;
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', end);
        window.removeEventListener('pointercancel', cancel);
        set(null);
    };
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', cancel);
}
