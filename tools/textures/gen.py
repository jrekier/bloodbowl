"""Bake the pitch textures: turf (portrait and landscape, Sevens and Classic) and
the mess sprites (blood, divots, vomit). Run: python3 tools/textures/gen.py
(or `... gen.py classic` / `... gen.py sevens` for one turf alone).
Writes into packages/web/public/assets/pitch/. Deterministic (fixed seeds)."""

import os
import sys
import numpy as np
from PIL import Image
from scipy import ndimage

OUT = os.path.join(os.path.dirname(__file__), '../../packages/web/public/assets/pitch')
CELL = 80

# Pitch shapes: size, painted lines (rows and wide-zone columns) and where the scrums wear the grass.
# Sevens follows the official mat: mown in a chequerboard, no halfway line, chequered end zones (tinted with the
# team colours in the app). The trapdoors are a separate sprite, shown only once Treacherous Trapdoor is in play.
SEVENS = dict(cols=11, rows=20, hlines=(1, 7, 13, 19), vlines=(2, 9), scrums=((7, 1.0), (13, 1.0), (10, 0.55)), suffix='',
              mow='checker', checks=3)
CLASSIC = dict(cols=15, rows=26, hlines=(1, 13, 25), vlines=(4, 11), scrums=((13, 1.0), (12, 0.6), (14, 0.6)), suffix='-11')


def wear_field(xx, yy, W, rows, scrums):
    """Where the grass is worn: the scrums at the lines of scrimmage and midfield, a little in the end zones."""
    def band(row, sx, sy):
        return np.exp(-((yy - row * CELL) ** 2) / (2 * (sy * CELL) ** 2)) * np.exp(-((xx - W / 2) ** 2) / (2 * (sx * CELL) ** 2))
    g = sum(k * band(r, 2.0 if k == 1.0 else 1.5, 0.7 if k == 1.0 else 0.9) for r, k in scrums) \
        + 0.3 * band(1.3, 1.4, 0.5) + 0.3 * band(rows - 1.3, 1.4, 0.5)
    shape = xx.shape
    return g * 1.0 + 0.32 * fbm(shape, 45, 4, seed=4) + 0.1 * fbm(shape, 9, 2, seed=5)


def line_field(xx, yy, W, H, rows, hlines, vlines):
    """Coverage of the painted lines (before wear): touchlines, end zone and scrimmage lines, wide zones."""
    lw = CELL * 0.07
    def hline(y):
        return np.clip(lw / 2 - np.abs(yy - y) + 0.5, 0, 1)
    def vline(x, y0=0, y1=H):
        return np.clip(lw / 2 - np.abs(xx - x) + 0.5, 0, 1) * ((yy >= y0) & (yy <= y1))
    alpha = np.zeros(xx.shape, np.float32)
    for r in hlines:
        alpha = np.maximum(alpha, hline(r * CELL))
    for c in vlines:
        alpha = np.maximum(alpha, vline(c * CELL, CELL, (rows - 1) * CELL))
    m = lw / 2 + 3
    alpha = np.maximum.reduce([alpha, hline(m), hline(H - m), vline(m), vline(W - m)])
    return alpha


def fbm(shape, scale, octaves=4, seed=0, persistence=0.5):
    """Smooth value noise in [-1, 1], features about `scale` px wide."""
    rng = np.random.default_rng(seed)
    h, w = shape
    out = np.zeros(shape, np.float32)
    amp, total = 1.0, 0.0
    for o in range(octaves):
        s = max(1.0, scale / (2 ** o))
        gh, gw = int(h / s) + 3, int(w / s) + 3
        g = rng.standard_normal((gh, gw)).astype(np.float32)
        up = ndimage.zoom(g, (h / (gh - 3) * 1.0, w / (gw - 3) * 1.0), order=3)[:h, :w]
        if up.shape != shape:
            up = np.pad(up, ((0, h - up.shape[0]), (0, w - up.shape[1])), mode='edge')
        out += amp * up
        total += amp
        amp *= persistence
    out /= total
    return np.clip(out / (np.std(out) * 2.5 + 1e-6), -1, 1)


def smoothstep(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def line_kernel(length, angle):
    k = np.zeros((length, length), np.float32)
    c = (length - 1) / 2
    for i in np.linspace(-c, c, length * 3):
        x = int(round(c + i * np.cos(angle)))
        y = int(round(c + i * np.sin(angle)))
        k[y, x] = 1
    return k / k.sum()


def mix(a, b, t):
    t = t[..., None] if np.ndim(t) == 2 else t
    return a * (1 - t) + b * t


def trapdoor(seed=0, C=160):
    """The trapdoor sprite (Treacherous Trapdoor), one square at C px: a wooden hatch set into the turf,
    planks, two iron straps along the pitch, a ring pull, a dark frame and its soft shadow. Portrait; the app turns it."""
    v, u = np.mgrid[0:C, 0:C].astype(np.float32)
    inset = C * 0.1
    inside = (u >= inset) & (u <= C - inset) & (v >= inset) & (v <= C - inset)
    f = C / 80 * 4
    frame = (u >= inset - f) & (u <= C - inset + f) & (v >= inset - f) & (v <= C - inset + f)
    shadow = ndimage.gaussian_filter(np.roll(frame, (int(f), int(f)), (0, 1)).astype(np.float32), C / 40) * (~frame)
    n = 4
    pw = (C - 2 * inset) / n
    k = np.floor((v - inset) / pw)
    grain = fbm((C, C), C / 26, 2, seed=seed + 40)
    streak = np.sin((u + 14 * grain + k * 13) * 0.45) * 0.5 + 0.5
    img = mix(np.array([92, 64, 38], np.float32), np.array([128, 92, 56], np.float32), np.clip(0.35 + 0.4 * streak + 0.15 * np.cos(k * 2.1), 0, 1))
    gap = np.abs((v - inset) % pw) < C / 50
    img = mix(img, np.array([34, 24, 14], np.float32), gap.astype(np.float32) * 0.85)
    img = np.where((frame & ~inside)[..., None], np.array([30, 22, 14], np.float32), img)
    for sv in (0.3, 0.7):
        w = C * 0.045
        strap = inside & (np.abs(u - sv * C) < w)
        iron = np.array([70, 70, 74], np.float32) * (1 + 0.15 * np.clip((sv * C - u) / w, -1, 1))[..., None]
        img = np.where(strap[..., None], iron, img)
        for rv in (0.2, 0.4, 0.6, 0.8):
            rivet = inside & (np.hypot(v - rv * C, u - sv * C) < C / 36)
            img = np.where(rivet[..., None], np.array([150, 150, 150], np.float32), img)
    d = np.hypot(u - C * 0.5, v - C * 0.5)
    ring = inside & (np.abs(d - C * 0.085) < C / 44)
    img = np.where(ring[..., None], np.array([46, 44, 44], np.float32), img)
    a = np.where(frame, 1.0, shadow * 0.45)
    img = np.where(frame[..., None], img, 0)
    return Image.fromarray(np.dstack([np.clip(img, 0, 255), np.clip(a, 0, 1) * 255]).astype(np.uint8), 'RGBA')


def turf(cols, rows, hlines, vlines, scrums, suffix, mow='stripes', checks=0):
    W, H = cols * CELL, rows * CELL
    rng = np.random.default_rng(7)
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)

    # ── grass: colour drift, mowing stripes (blade direction), blades ──
    base = np.array([56, 90, 40], np.float32)
    yellow = np.array([84, 98, 46], np.float32)
    blue = np.array([42, 82, 46], np.float32)
    if mow == 'checker':                                             # the mat's warmer, olive grass
        base, yellow, blue = base + [10, 2, -2], yellow + [10, 4, -2], blue + [8, 4, -4]
    drift = fbm((H, W), 260, 4, seed=1)
    col = np.where(drift[..., None] > 0, mix(base, yellow, drift * 0.55), mix(base, blue, -drift * 0.5))

    fine = rng.standard_normal((H, W)).astype(np.float32)
    if mow == 'checker':                                             # mown square by square, the official mat's look
        stripe = ((yy // CELL + xx // CELL) % 2).astype(np.float32)
    else:
        stripe = ((yy // (2 * CELL)) % 2).astype(np.float32)       # one stripe every two squares
    fine_s = ndimage.gaussian_filter(fine, 0.6)
    blades_a = ndimage.convolve(fine_s, line_kernel(5, 1.05))
    blades_b = ndimage.convolve(fine_s, line_kernel(5, -1.05))
    blades = np.where(stripe > 0, blades_a, blades_b)
    blades /= blades.std()
    clumps = fbm((H, W), 7, 2, seed=2)
    light = 1 + 0.085 * (stripe * 2 - 1) + 0.045 * blades + 0.05 * clumps + 0.04 * fbm((H, W), 40, 3, seed=3) + 0.025 * fine
    grass = col * light[..., None]
    # odd bright blade tips and dark gaps
    tips = (rng.random((H, W)) > 0.993).astype(np.float32)
    tips = ndimage.convolve(tips, line_kernel(5, 1.05)) * 5
    grass = grass + np.clip(tips, 0, 1)[..., None] * np.array([18, 20, 8])

    # ── wear: the scrums at both lines of scrimmage and midfield, worst in the middle ──
    wear = wear_field(xx, yy, W, rows, scrums)
    dry = smoothstep(wear, 0.25, 0.7)
    bare = smoothstep(wear, 0.72, 0.98)

    dry_col = np.array([104, 104, 58], np.float32) * (1 + 0.06 * blades + 0.06 * clumps + 0.04 * fine)[..., None]
    soil_n = fbm((H, W), 18, 4, seed=6)
    wet = smoothstep(fbm((H, W), 70, 3, seed=8), 0.1, 0.6)
    soil = mix(np.array([96, 70, 44], np.float32), np.array([58, 40, 24], np.float32), np.clip(0.5 + 0.5 * soil_n, 0, 1) * 0.7 + wet * 0.4)
    stones = (rng.random((H, W)) > 0.9985).astype(np.float32)
    stones = ndimage.gaussian_filter(stones, 0.8) * 9
    soil = soil + np.clip(stones, 0, 1)[..., None] * np.array([22, 18, 12])
    soil *= (1 + 0.06 * fine)[..., None]
    # surviving tufts in the mud
    tufts = smoothstep(fbm((H, W), 5, 2, seed=9), 0.35, 0.6) * (1 - smoothstep(wear, 0.8, 1.1))

    img = mix(grass, dry_col, dry * 0.7)
    img = mix(img, soil, bare * (1 - tufts * 0.7))

    # ── end zones: a painted chequer, light and dark; the app tints the light checks with the team colours ──
    if checks:
        c = CELL / checks
        chk = ((xx // c + yy // c) % 2).astype(np.float32)
        ez = ((yy < CELL) | (yy >= H - CELL)).astype(np.float32)
        ez_wear = np.clip(0.9 + 0.3 * fbm((H, W), 10, 3, seed=11) - bare * 0.6, 0, 1)
        tone = mix(np.array([40, 38, 34], np.float32), np.array([150, 146, 136], np.float32), chk)
        tone = tone * (1 + 0.05 * blades + 0.04 * fine)[..., None]
        img = mix(img, tone, ez * ez_wear * 0.88)

    # ── painted lines: straight, a bit worn, fading where the mud is ──
    alpha = line_field(xx, yy, W, H, rows, hlines, vlines)
    paint_wear = np.clip(0.95 + 0.35 * fbm((H, W), 12, 3, seed=10) - 0.25 * np.abs(fine) * 0.4 - bare * 0.75 - dry * 0.15, 0, 1)
    alpha *= paint_wear
    paint = mix(np.array([238, 238, 226], np.float32), img, 0.12)
    img = mix(img, paint, alpha * 0.92)

    # ── light: a soft falloff to the edges, as under stadium lamps ──
    vx, vy = (xx / W - 0.5) * 2, (yy / H - 0.5) * 2
    img *= (1 - 0.13 * (vx ** 2 * 0.6 + vy ** 2 * 0.4))[..., None]

    img = np.clip(img, 0, 255).astype(np.uint8)
    Image.fromarray(img).save(os.path.join(OUT, f'turf-v{suffix}.webp'), quality=86, method=6)
    Image.fromarray(np.ascontiguousarray(img.transpose(1, 0, 2))).save(os.path.join(OUT, f'turf-h{suffix}.webp'), quality=86, method=6)


# ── the mess ──────────────────────────────────────────────────────────────

S = 192   # sprite size; drawn at about one square


def splat(seed, rgb_dark, rgb_mid, rgb_rim, gloss=0.16, droplets=60, size=0.15):
    """A splash that has soaked into turf: ragged core, grass poking through, fine spatter thrown forward."""
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    ang = rng.uniform(0, 2 * np.pi)                          # the way he fell
    dx, dy = np.cos(ang), np.sin(ang)
    cx, cy = S / 2 - dx * S * 0.07, S / 2 - dy * S * 0.07
    R = S * size * rng.uniform(0.85, 1.15)
    field = np.zeros((S, S), np.float32)
    def ball(px, py, r, stretch=1.0, ca=1.0, sa=0.0):
        uu = (xx - px) * ca + (yy - py) * sa
        vv = -(xx - px) * sa + (yy - py) * ca
        return r * r / ((uu / stretch) ** 2 + vv ** 2 + 1)
    field += ball(cx, cy, R, 1.2, dx, dy)
    for _ in range(rng.integers(5, 9)):
        sp = rng.normal(0, 1.0); ca, sa = np.cos(ang + sp), np.sin(ang + sp)
        t = rng.uniform(0.4, 1.4)
        field += ball(cx + ca * R * t, cy + sa * R * t, R * rng.uniform(0.22, 0.45), rng.uniform(1, 2.5), ca, sa)
    # ragged edge: the turf breaks it up
    field *= 1 + 0.35 * fbm((S, S), 5, 2, seed=seed + 1) + 0.15 * fbm((S, S), 16, 2, seed=seed + 5)
    a = np.clip((field - 1) * 3, 0, 1)
    depth = np.clip((field - 1) / 3, 0, 1)
    # spatter: lots of small drops, a few big ones, elongated the further they flew
    for _ in range(droplets):
        t = rng.uniform(1.2, 3.8) if rng.random() < 0.75 else rng.uniform(0.6, 1.6)
        sp = rng.normal(0, 0.45 if t > 1.2 else 1.6); ca, sa = np.cos(ang + sp), np.sin(ang + sp)
        px, py = cx + ca * R * t, cy + sa * R * t
        r = max(0.9, R * (rng.pareto(2.2) * 0.05 + 0.03) / (t ** 0.6))
        st = 1 + rng.uniform(0, 1.6) * max(0, t - 1.3)
        f = ball(px, py, r, st, ca, sa)
        a = np.maximum(a, np.clip((f - 1) * 3, 0, 1))
        depth = np.maximum(depth, np.clip((f - 1) / 8, 0, 0.35))
    a *= (np.hypot(xx - S / 2, yy - S / 2) < S / 2 - 3)
    # soaked in: blades of grass show through, more so at the thin edges
    blades = ndimage.convolve(rng.standard_normal((S, S)).astype(np.float32), line_kernel(5, 1.05))
    blades /= blades.std()
    soak = np.clip(1 - (0.22 + 0.4 * (1 - smoothstep(depth, 0.05, 0.4))) * smoothstep(blades, 0.3, 1.6), 0, 1)
    a = a * soak * (0.78 + 0.2 * smoothstep(depth, 0.0, 0.5))
    t = smoothstep(depth, 0.0, 0.7)
    rgb = mix(np.array(rgb_rim, np.float32), mix(np.array(rgb_mid, np.float32), np.array(rgb_dark, np.float32), t), smoothstep(depth, 0.0, 0.1))
    rgb *= (1 + 0.07 * fbm((S, S), 10, 2, seed=seed + 2))[..., None]
    # still wet: a few tiny glints on the thickest part
    glint = smoothstep(fbm((S, S), 4, 2, seed=seed + 4), 0.72, 0.9) * smoothstep(depth, 0.35, 0.7)
    rgb = rgb + glint[..., None] * np.array([255, 200, 190]) * gloss
    out = np.dstack([np.clip(rgb, 0, 255), np.clip(a, 0, 1) * 255]).astype(np.uint8)
    return Image.fromarray(out, 'RGBA')


def divot(seed):
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    cx, cy = S / 2, S / 2
    R = S * 0.21 * rng.uniform(0.85, 1.15)
    ang = rng.uniform(0, 2 * np.pi)
    dx, dy = np.cos(ang), np.sin(ang)
    u = (xx - cx) * dx + (yy - cy) * dy
    v = -(xx - cx) * dy + (yy - cy) * dx
    d = np.sqrt((u / 1.5) ** 2 + v ** 2) + R * 0.28 * fbm((S, S), 14, 3, seed=seed + 1)
    hole = np.clip((R - d) / 1.0, 0, 1)
    depth = np.clip((R - d) / R, 0, 1)
    soil_n = fbm((S, S), 6, 3, seed=seed + 2)
    lip = np.clip(ndimage.shift(hole, (5, 4), order=1) - hole * 0, 0, 1)
    soil = mix(np.array([92, 64, 38], np.float32), np.array([30, 19, 10], np.float32), np.clip(depth * 0.8 + 0.2 * soil_n + (1 - ndimage.shift(hole, (-5, -4), order=1)) * 0.5, 0, 1))
    # torn, yellowed grass fringe around the hole
    fringe = np.clip((R * 1.35 - d) / 3, 0, 1) * (1 - hole)
    fringe *= smoothstep(fbm((S, S), 4, 2, seed=seed + 3), 0.0, 0.5) * 0.8
    fringe_col = np.array([138, 134, 72], np.float32)
    # the lifted clod, thrown in the direction of the fall
    px, py = cx + dx * R * 1.9, cy + dy * R * 1.9
    uu, vv = (xx - px) * dx + (yy - py) * dy, -(xx - px) * dy + (yy - py) * dx
    rc = R * 0.55
    dc = np.sqrt((uu / 1.3) ** 2 + vv ** 2) + rc * 0.35 * fbm((S, S), 8, 2, seed=seed + 4)
    clod = np.clip((rc - dc) / 1.2, 0, 1)
    clod_col = mix(np.array([50, 82, 36], np.float32), np.array([74, 96, 44], np.float32), np.clip(0.5 + fbm((S, S), 3, 1, seed=seed + 5) * 0.5, 0, 1))
    under = np.clip(clod - ndimage.shift(clod, (-3, -2), order=1), 0, 1)        # the earthy underside showing at the edge
    clod_col = mix(clod_col, np.array([84, 60, 36], np.float32), under * 0.9)
    clod_shadow = ndimage.shift(clod, (4, 3), order=1) * (1 - clod)
    clod_shadow = ndimage.gaussian_filter(clod_shadow, 2.5)
    hole_shadow = ndimage.gaussian_filter(np.clip((R * 1.08 - d) / 2, 0, 1), 3) * (1 - hole) * 0.5
    rgb = np.zeros((S, S, 3), np.float32)
    a = np.zeros((S, S), np.float32)
    # layer: shadows, fringe, hole, clod
    a = np.maximum(a, (clod_shadow + hole_shadow) * 0.8)
    rgb = mix(rgb, fringe_col, fringe)
    a = np.maximum(a, fringe * 0.9)
    rgb = mix(rgb, soil, hole)
    a = np.maximum(a, hole)
    rgb = mix(rgb, clod_col, clod)
    a = np.maximum(a, clod)
    crumbs = np.zeros((S, S), np.float32)
    for _ in range(14):
        t = rng.uniform(1.1, 2.6); sp = rng.normal(0, 0.8)
        px, py = cx + np.cos(ang + sp) * R * t, cy + np.sin(ang + sp) * R * t
        r = rng.uniform(1.2, 3.2)
        crumbs = np.maximum(crumbs, np.clip((r - np.hypot(xx - px, yy - py)) / 1.0, 0, 1))
    crumbs *= (1 - clod) * (1 - hole)
    rgb = mix(rgb, np.array([74, 52, 30], np.float32), crumbs)
    a = np.maximum(a, crumbs)
    out = np.dstack([np.clip(rgb, 0, 255), a * 255]).astype(np.uint8)
    return Image.fromarray(out, 'RGBA')


def main():
    os.makedirs(OUT, exist_ok=True)
    if sys.argv[1:] == ['classic']:
        turf(**CLASSIC)
        return
    if sys.argv[1:] == ['sevens']:
        turf(**SEVENS)
        trapdoor().save(os.path.join(OUT, 'trapdoor.webp'), quality=90)
        return
    turf(**SEVENS)
    turf(**CLASSIC)
    for i in range(6):
        splat(100 + i * 7, (52, 2, 4), (98, 8, 10), (110, 22, 16)).save(os.path.join(OUT, f'blood-{i}.webp'), quality=90, lossless=False)
    for i in range(3):
        splat(300 + i * 11, (104, 110, 34), (142, 146, 52), (150, 150, 64), gloss=0.25, droplets=30, size=0.15).save(os.path.join(OUT, f'goo-{i}.webp'), quality=90)
    trapdoor().save(os.path.join(OUT, 'trapdoor.webp'), quality=90)
    for i in range(4):
        divot(500 + i * 13).save(os.path.join(OUT, f'divot-{i}.webp'), quality=90)
    for f in sorted(os.listdir(OUT)):
        print(f, os.path.getsize(os.path.join(OUT, f)) // 1024, 'KB')


if __name__ == '__main__':
    main()
