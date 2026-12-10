"""Bake the weather overlays: one RGBA layer per weather and pitch, laid over the turf
(portrait; the app turns it for the landscape pitch), plus the tiles the falling snow
and rain are drawn with. Run: python3 tools/textures/weather.py
Writes into packages/web/public/assets/pitch/. Deterministic (fixed seeds).

The overlays follow the turf's own wear (gen.py), so the ice sets on the mud of the
scrums, the puddles gather there and the heat burns the thin grass first."""

import os
import numpy as np
from PIL import Image
from scipy import ndimage

from gen import CELL, CLASSIC, OUT, SEVENS, fbm, line_kernel, mix, smoothstep


def fields(cols, rows, hlines, vlines, scrums, **_):
    """The turf's wear and painted lines, worked out exactly as gen.turf does."""
    W, H = cols * CELL, rows * CELL
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)

    def band(row, sx, sy):
        return np.exp(-((yy - row * CELL) ** 2) / (2 * (sy * CELL) ** 2)) * np.exp(-((xx - W / 2) ** 2) / (2 * (sx * CELL) ** 2))
    g = sum(k * band(r, 2.0 if k == 1.0 else 1.5, 0.7 if k == 1.0 else 0.9) for r, k in scrums) \
        + 0.3 * band(1.3, 1.4, 0.5) + 0.3 * band(rows - 1.3, 1.4, 0.5)
    wear = g * 1.0 + 0.32 * fbm((H, W), 45, 4, seed=4) + 0.1 * fbm((H, W), 9, 2, seed=5)
    lw = CELL * 0.07
    lines = np.zeros((H, W), np.float32)
    for r in hlines:
        lines = np.maximum(lines, np.clip(lw / 2 - np.abs(yy - r * CELL) + 0.5, 0, 1))
    for c in vlines:
        lines = np.maximum(lines, np.clip(lw / 2 - np.abs(xx - c * CELL) + 0.5, 0, 1) * ((yy >= CELL) & (yy <= (rows - 1) * CELL)))
    m = lw / 2 + 3
    for d in (np.abs(yy - m), np.abs(yy - (H - m)), np.abs(xx - m), np.abs(xx - (W - m))):
        lines = np.maximum(lines, np.clip(lw / 2 - d + 0.5, 0, 1))
    return dict(W=W, H=H, xx=xx, yy=yy, wear=wear, dry=smoothstep(wear, 0.25, 0.7), bare=smoothstep(wear, 0.72, 0.98), lines=lines)


def blades(shape, seed, angle=1.05):
    rng = np.random.default_rng(seed)
    b = ndimage.convolve(ndimage.gaussian_filter(rng.standard_normal(shape).astype(np.float32), 0.6), line_kernel(5, angle))
    return b / b.std()


def blobs(W, H, n, seed, r0, r1, margin=0.5):
    """n soft irregular blobs scattered over the pitch: a field that is >1 inside each."""
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    f = np.zeros((H, W), np.float32)
    for _ in range(n):
        cx, cy = rng.uniform(margin * CELL, W - margin * CELL), rng.uniform(margin * CELL, H - margin * CELL)
        R = rng.uniform(r0, r1) * CELL
        ang = rng.uniform(0, np.pi)
        ca, sa = np.cos(ang), np.sin(ang)
        st = rng.uniform(1.0, 2.0)
        for _ in range(rng.integers(2, 5)):                      # a few lobes each
            ox, oy = rng.normal(0, 0.45) * R, rng.normal(0, 0.45) * R
            u = (xx - cx - ox) * ca + (yy - cy - oy) * sa
            v = -(xx - cx - ox) * sa + (yy - cy - oy) * ca
            r = R * rng.uniform(0.55, 1.0)
            f = np.maximum(f, r * r / ((u / st) ** 2 + v ** 2 + 1))
    return f


def cracks(shape, scale, seed, width=0.035):
    """A network of thin dark cracks: where smooth noise crosses zero."""
    n = fbm(shape, scale, 3, seed=seed, persistence=0.45)
    return np.clip(1 - np.abs(n) / width, 0, 1)


def rgba(rgb, a):
    return Image.fromarray(np.dstack([np.clip(rgb, 0, 255), np.clip(a, 0, 1) * 255]).astype(np.uint8), 'RGBA')


def over(rgb0, a0, rgb1, a1):
    """Layer (rgb1, a1) over (rgb0, a0): straight alpha."""
    a = a1 + a0 * (1 - a1)
    rgb = (rgb1 * a1[..., None] + rgb0 * (a0 * (1 - a1))[..., None]) / np.maximum(a, 1e-6)[..., None]
    return rgb, a


def blizzard(F, seed):
    W, H, xx, yy = F['W'], F['H'], F['xx'], F['yy']
    shape = (H, W)
    b = ndimage.gaussian_filter(blades(shape, seed), 1.2)
    # a soft blanket of snow, deeper in drifts and along the touchlines where it blows in; the grass shows in the thin spots
    drift = fbm(shape, 170, 4, seed=seed + 1)
    edge = np.exp(-np.minimum(xx, W - xx) / (CELL * 1.1)) * 0.45 + np.exp(-np.minimum(yy, H - yy) / (CELL * 0.8)) * 0.3
    cover = 0.62 + 0.12 * drift + 0.6 * edge + 0.04 * b + 0.04 * fbm(shape, 25, 2, seed=seed + 8)
    snow = smoothstep(cover, 0.25, 0.95)
    snow *= 1 - F['lines'] * 0.85 * (1 - F['bare'])                   # the groundsmen brushed the lines (none left in the mud)
    shade = ndimage.gaussian_filter(drift + 0.3 * fbm(shape, 30, 2, seed=seed + 9), 5)
    gy, gx = np.gradient(shade)
    lit = np.clip(0.6 - (gx + gy) * 25, 0, 1)                         # drifts lit from the top left, gently
    snow_rgb = mix(np.array([214, 224, 236], np.float32), np.array([244, 248, 252], np.float32), lit)
    rgb, a = snow_rgb, snow * 0.6
    # the churned mud of the scrums, frozen hard: dark slate under a frosting
    mud = F['bare'] * 0.85
    mud_rgb = mix(np.array([84, 92, 104], np.float32), np.array([170, 180, 194], np.float32), smoothstep(fbm(shape, 6, 2, seed=seed + 2), -0.3, 0.9))
    rgb, a = over(rgb, a, mud_rgb, mud * 0.4)
    # sheets of ice: dark, glassy, see-through, with white fractures and a cold sheen sliding across
    f = blobs(W, H, 3 if H < 1800 else 5, seed + 3, 0.4, 0.8) + 0.8 * smoothstep(F['wear'], 0.85, 1.15)
    f *= 1 + 0.18 * fbm(shape, 12, 2, seed=seed + 4)
    ice = smoothstep(f, 1.0, 1.35)
    sheen = 0.5 + 0.5 * np.sin((xx * 0.7 + yy) / (CELL * 0.55) + fbm(shape, 50, 2, seed=seed + 5) * 3)
    sheen = smoothstep(sheen, 0.7, 1.0)
    ice_rgb = mix(np.array([96, 136, 162], np.float32), np.array([226, 240, 250], np.float32), sheen * 0.75)
    crk = cracks(shape, 40, seed + 6, 0.025) * smoothstep(f, 1.2, 1.8)
    ice_rgb = mix(ice_rgb, np.array([236, 246, 252], np.float32), crk * 0.4)
    rgb, a = over(rgb, a, ice_rgb, ice * (0.28 + 0.12 * sheen + 0.08 * crk))
    return rgba(rgb, a)


def heat(F, seed):
    W, H, xx, yy = F['W'], F['H'], F['xx'], F['yy']
    shape = (H, W)
    b = blades(shape, seed)
    # the whole pitch parched to a tired olive, worst where the grass was thin already
    parch = np.clip(0.32 + 0.08 * fbm(shape, 180, 3, seed=seed + 1) + 0.18 * F['dry'], 0, 0.6)
    straw = mix(np.array([150, 140, 66], np.float32), np.array([196, 178, 100], np.float32), smoothstep(b, -0.4, 1.4))
    rgb, a = straw, parch
    # dead patches: the grass gone to straw, browned in the middle, ragged at the edge
    f = blobs(W, H, 4 if H < 1800 else 7, seed + 2, 0.4, 0.8) + 0.6 * F['dry']
    f *= 1 + 0.45 * fbm(shape, 6, 2, seed=seed + 3) + 0.15 * b
    dead = smoothstep(f, 0.95, 1.3)
    mid = smoothstep(f, 1.5, 3.0)
    dead_rgb = mix(np.array([186, 166, 94], np.float32), np.array([158, 128, 72], np.float32), mid * 0.6)
    dead_rgb *= (1 + 0.10 * b)[..., None]
    rgb, a = over(rgb, a, dead_rgb, dead * 0.4)
    # the mud of the scrums baked to cracked, dusty clay
    clay = F['bare']
    clay_rgb = mix(np.array([164, 128, 86], np.float32), np.array([194, 160, 114], np.float32), smoothstep(fbm(shape, 5, 2, seed=seed + 4), -0.4, 0.6))
    crk = np.maximum(cracks(shape, 22, seed + 5, 0.05), cracks(shape, 9, seed + 6, 0.06) * 0.6)
    clay_rgb = mix(clay_rgb, np.array([96, 68, 42], np.float32), crk * 0.5)
    rgb, a = over(rgb, a, clay_rgb, clay * 0.6)
    a *= 1 - F['lines'] * 0.95 * (1 - F['bare'])                      # the paint still shows, where there is any
    return rgba(rgb, a)


def rain(F, seed):
    W, H, xx, yy = F['W'], F['H'], F['xx'], F['yy']
    shape = (H, W)
    # soaked: the grass goes dark
    wet = np.clip(0.32 + 0.12 * fbm(shape, 120, 3, seed=seed + 1), 0, 1)
    rgb, a = np.array([8, 20, 14], np.float32) * np.ones((H, W, 3), np.float32), wet
    # the scrums churned to slurry
    mud = smoothstep(F['wear'], 0.5, 0.85)
    mud_rgb = mix(np.array([54, 38, 22], np.float32), np.array([84, 60, 36], np.float32), smoothstep(fbm(shape, 7, 2, seed=seed + 2), -0.3, 0.7))
    rgb, a = over(rgb, a, mud_rgb, mud * 0.5)
    # puddles: mostly in the mud, a few in the hollows of the grass; dark water with the grey sky sliding across it
    f = blobs(W, H, 3 if H < 1800 else 5, seed + 3, 0.25, 0.55) + 1.2 * smoothstep(F['wear'], 0.75, 1.1)
    f *= 1 + 0.25 * fbm(shape, 9, 2, seed=seed + 4)
    pud = smoothstep(f, 1.0, 1.3)
    sky = smoothstep(0.5 + 0.5 * np.sin((xx * 0.5 + yy) / (CELL * 1.4) + fbm(shape, 60, 2, seed=seed + 5) * 2), 0.45, 1.0)
    pud_rgb = mix(np.array([44, 56, 60], np.float32), np.array([96, 110, 116], np.float32), sky * 0.6)
    rim = pud * (1 - smoothstep(f, 1.0, 1.2))
    pud_rgb = mix(pud_rgb, np.array([40, 30, 18], np.float32), rim * 0.6)            # muddy rims
    rgb, a = over(rgb, a, pud_rgb, pud * 0.45)
    a *= 1 - F['lines'] * 0.6 * (1 - F['bare'])
    return rgba(rgb, a)


def sunny(F, seed):
    W, H, xx, yy = F['W'], F['H'], F['xx'], F['yy']
    shape = (H, W)
    # bright sun from the top left: a warm wash, a glare where it strikes, the far side in the stand's shadow
    d = np.hypot(xx / W, yy / H * 0.8)
    glare = np.exp(-(d ** 2) / 0.12)
    wash = np.clip(0.10 + 0.32 * glare + 0.05 * fbm(shape, 200, 2, seed=seed), 0, 1)
    rgb, a = np.array([255, 236, 170], np.float32) * np.ones((H, W, 3), np.float32), wash
    shadow = smoothstep(xx / W, 0.82, 1.0) * 0.28                              # the stand's shadow down one touchline
    rgb, a = over(rgb, a, np.array([20, 30, 50], np.float32) * np.ones_like(rgb), shadow)
    return rgba(rgb, a)


# ── what falls from the sky: seamless tiles, scrolled in the app ─────────────

T = 256


def snow_tile(seed, n, r0, r1, blur):
    rng = np.random.default_rng(seed)
    a = np.zeros((T, T), np.float32)
    yy, xx = np.mgrid[0:T, 0:T].astype(np.float32)
    for _ in range(n):
        cx, cy, r = rng.uniform(0, T), rng.uniform(0, T), rng.uniform(r0, r1)
        for ox in (-T, 0, T):
            for oy in (-T, 0, T):
                a = np.maximum(a, np.clip(r - np.hypot(xx - cx - ox, yy - cy - oy), 0, 1) * rng.uniform(0.6, 1.0))
    a = ndimage.gaussian_filter(a, blur, mode='wrap')
    a = a / max(a.max(), 1e-6)
    return rgba(np.full((T, T, 3), 250, np.float32), a * 0.95)


def rain_tile(seed, n):
    rng = np.random.default_rng(seed)
    a = np.zeros((T, T), np.float32)
    for _ in range(n):
        cx, cy, L = rng.uniform(0, T), rng.uniform(0, T), rng.uniform(14, 34)
        for t in np.linspace(0, 1, int(L * 2)):
            x, y = (cx - 0.18 * L * t) % T, (cy + L * t) % T                       # falling, slightly slanted
            a[int(y), int(x)] = max(a[int(y), int(x)], 0.35 + 0.65 * t)
    a = ndimage.gaussian_filter(a, 0.6, mode='wrap')
    a = np.clip(a / a.max() * 1.4, 0, 1)
    return rgba(np.full((T, T, 3), 214, np.float32) + np.array([0, 6, 16], np.float32), a * 0.55)


def main():
    import sys
    os.makedirs(OUT, exist_ok=True)
    for P in ((SEVENS,) if sys.argv[1:] == ['sevens'] else (SEVENS, CLASSIC)):
        F = fields(**P)
        for name, fn in (('blizzard', blizzard), ('heat', heat), ('rain', rain), ('sunny', sunny)):
            fn(F, 900).save(os.path.join(OUT, f'wx-{name}{P["suffix"]}.webp'), quality=82, method=6)
    snow_tile(1, 26, 1.2, 2.4, 0.7).save(os.path.join(OUT, 'snow-near.webp'), quality=88)
    snow_tile(2, 70, 0.6, 1.3, 0.5).save(os.path.join(OUT, 'snow-far.webp'), quality=88)
    rain_tile(3, 60).save(os.path.join(OUT, 'rain.webp'), quality=88)
    for f in sorted(os.listdir(OUT)):
        if f.startswith(('wx-', 'snow', 'rain')):
            print(f, os.path.getsize(os.path.join(OUT, f)) // 1024, 'KB')


if __name__ == '__main__':
    main()
