// What falls on the pitch, seen from above. A camera looking straight down sees a falling drop shrink and slide
// toward the middle of the view as it drops away toward the turf, then land: rain with a little splash ring,
// snow drifting down slowly and settling before it melts into the frost. Drawn on one canvas, screen-space,
// so it is the same for the portrait and the landscape pitch. Nothing moves for prefers-reduced-motion.

import { memo, useEffect, useRef } from 'react';

type Kind = 'rain' | 'snow';

interface Drop { gx: number; gy: number; z: number; v: number; ph: number; land: number }   // ground point, height (0 = turf), speed, sway phase; land: s since landing (−1 aloft)

/** Feel of each: spawn rate per square per second, start height, fall speed (height per s), how long a landing shows. */
const FEEL: Record<Kind, { rate: number; z0: [number, number]; v: [number, number]; linger: number }> = {
    rain: { rate: 0.5, z0: [0.35, 0.7], v: [1.6, 2.2], linger: 0.45 },
    snow: { rate: 0.22, z0: [0.4, 0.72], v: [0.11, 0.18], linger: 1.6 },
};

export const Sky = memo(function Sky({ kind, cell }: { kind: Kind; cell: number }) {
    const ref = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        const cv = ref.current;
        if (!cv || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        const ctx = cv.getContext('2d');
        if (!ctx) return;
        const f = FEEL[kind];
        let W = 0, H = 0, dpr = 1;
        const fit = () => {
            dpr = Math.min(2, devicePixelRatio || 1);
            W = cv.clientWidth; H = cv.clientHeight;
            cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
        };
        fit();
        const ro = new ResizeObserver(fit);
        ro.observe(cv);
        const drops: Drop[] = [];
        const rnd = (a: number, b: number) => a + Math.random() * (b - a);
        const spawn = (): Drop => ({ gx: Math.random() * W, gy: Math.random() * H, z: rnd(...f.z0), v: rnd(...f.v), ph: Math.random() * 6.3, land: -1 });
        // start mid-fall, so the sky isn't empty for the first second
        for (let i = 0, n = Math.round(f.rate * (W * H) / (cell * cell) * 1.2); i < n; i++) { const d = spawn(); d.z *= Math.random(); drops.push(d); }
        // where a point at height z (a share of the camera's height) lands on screen: pushed out from the centre
        const proj = (x: number, y: number, z: number): [number, number] => {
            const k = 1 / (1 - z);
            return [W / 2 + (x - W / 2) * k, H / 2 + (y - H / 2) * k];
        };
        let raf = 0, last = performance.now(), owed = 0;
        const frame = (now: number) => {
            const dt = Math.min(0.05, (now - last) / 1000);
            last = now;
            owed += f.rate * (W * H) / (cell * cell) * dt;
            for (; owed >= 1; owed--) drops.push(spawn());
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.clearRect(0, 0, W, H);
            for (let i = drops.length - 1; i >= 0; i--) {
                const d = drops[i]!;
                if (d.land >= 0) {
                    d.land += dt;
                    const t = d.land / f.linger;
                    if (t >= 1) { drops.splice(i, 1); continue; }
                    if (kind === 'rain') {
                        // the splash: a ring spreading on the turf
                        ctx.strokeStyle = `rgba(210,225,236,${0.42 * (1 - t)})`;
                        ctx.lineWidth = 1;
                        ctx.beginPath(); ctx.arc(d.gx, d.gy, cell * (0.04 + 0.14 * t), 0, 6.283); ctx.stroke();
                    } else {
                        // a flake settled on the frost, fading
                        ctx.fillStyle = `rgba(250,252,255,${0.75 * (1 - t)})`;
                        ctx.beginPath(); ctx.arc(d.gx, d.gy, cell * 0.04, 0, 6.283); ctx.fill();
                    }
                    continue;
                }
                d.z -= d.v * dt;
                if (kind === 'snow') { d.gx += Math.sin(now / 900 + d.ph) * cell * 0.25 * dt; d.gy += Math.cos(now / 1300 + d.ph) * cell * 0.12 * dt; }
                if (d.z <= 0) { d.z = 0; d.land = 0; continue; }
                const [x, y] = proj(d.gx, d.gy, d.z);
                const near = 1 / (1 - d.z);                                   // bigger the nearer the camera
                const fadeIn = Math.min(1, (f.z0[1] - d.z) * 8 + 0.2);
                if (kind === 'rain') {
                    // a streak along its path toward the turf, longer and fainter the nearer it is
                    const [x0, y0] = proj(d.gx, d.gy, Math.min(0.9, d.z + d.v * 0.035));
                    ctx.strokeStyle = `rgba(205,220,234,${0.5 * fadeIn / Math.sqrt(near)})`;
                    ctx.lineWidth = Math.max(0.8, cell * 0.018 * near);
                    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x, y); ctx.stroke();
                } else {
                    // near the camera a flake is bigger and out of focus: a soft halo round a fainter core
                    const r = cell * 0.04 * near;
                    ctx.fillStyle = `rgba(250,252,255,${0.22 * fadeIn})`;
                    ctx.beginPath(); ctx.arc(x, y, r * 1.6, 0, 6.283); ctx.fill();
                    ctx.fillStyle = `rgba(250,252,255,${0.9 * fadeIn / Math.sqrt(near)})`;
                    ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.fill();
                }
            }
            raf = requestAnimationFrame(frame);
        };
        raf = requestAnimationFrame(frame);
        return () => { cancelAnimationFrame(raf); ro.disconnect(); };
    }, [kind, cell]);
    return <canvas ref={ref} className="sky-fall" aria-hidden="true" />;
});
