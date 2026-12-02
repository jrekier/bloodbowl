// Tinted player sprites, ported from v1's sprites.js: the base layer is drawn
// as-is, the armour layer keeps each pixel's lightness and takes the team
// colour's hue and saturation. Results are cached as data URLs.

import { useEffect, useState } from 'react';
import type { RGB, SpriteRef } from './teams';

const sheets = new Map<string, Promise<HTMLImageElement>>();
const cache = new Map<string, string>();
const listeners = new Set<() => void>();

function loadSheet(url: string) {
    let p = sheets.get(url);
    if (!p) {
        p = new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = reject;
            img.src = '/' + url.replace(/^\//, '');
        });
        sheets.set(url, p);
    }
    return p;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h / 6, s, l];
}
function hslToRgb(h: number, s: number, l: number): [number, number, number] {
    if (s === 0) return [l * 255, l * 255, l * 255];
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    const f = (t: number) => {
        if (t < 0) t += 1; if (t > 1) t -= 1;
        if (t < 1 / 6) return p + (q - p) * 6 * t;
        if (t < 1 / 2) return q;
        if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
        return p;
    };
    return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
}

async function build(sprite: SpriteRef, colour: RGB): Promise<string> {
    const img = await loadSheet(sprite.sheet);
    const { base, armour } = sprite;
    const W = Math.max(base.w, armour.w), H = Math.max(base.h, armour.h);
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, base.x, base.y, base.w, base.h, 0, 0, base.w, base.h);

    const a = document.createElement('canvas');
    a.width = armour.w; a.height = armour.h;
    const actx = a.getContext('2d')!;
    actx.drawImage(img, armour.x, armour.y, armour.w, armour.h, 0, 0, armour.w, armour.h);
    const data = actx.getImageData(0, 0, armour.w, armour.h);
    const d = data.data;
    const [th, ts] = rgbToHsl(...colour);
    const trim = sprite.armourTrimLeft ?? 0;
    for (let i = 0; i < d.length; i += 4) {
        if ((i / 4) % armour.w < trim) { d[i + 3] = 0; continue; }
        if (d[i + 3]! < 10) continue;
        const [, , l] = rgbToHsl(d[i]!, d[i + 1]!, d[i + 2]!);
        const [r, g, b] = hslToRgb(th, ts, l);
        d[i] = r; d[i + 1] = g; d[i + 2] = b;
    }
    actx.putImageData(data, 0, 0);
    ctx.drawImage(a, 0, 0);
    return c.toDataURL();
}

const keyOf = (s: SpriteRef, c: RGB) => `${s.sheet}|${s.base.x},${s.base.y}|${c.join(',')}`;

export function spriteUrl(sprite: SpriteRef, colour: RGB): string | undefined {
    const key = keyOf(sprite, colour);
    const hit = cache.get(key);
    if (hit !== undefined) return hit || undefined;
    cache.set(key, '');
    build(sprite, colour).then(url => { cache.set(key, url); listeners.forEach(l => l()); }).catch(() => {});
    return undefined;
}

/** Re-render when any sprite finishes building. */
export function useSpritesReady() {
    const [, tick] = useState(0);
    useEffect(() => {
        const l = () => tick(t => t + 1);
        listeners.add(l);
        return () => { listeners.delete(l); };
    }, []);
}
