"""Bake the tavern table behind every page: dark oak planks that tile in both directions.
Run: python3 tools/textures/table.py
Writes packages/web/src/table.webp, drawn at half size (see --table in styles.css). Deterministic.

Every noise field wraps, and boards end only at a drawn joint, so the edge of the tile never shows."""

import os
import numpy as np
from PIL import Image
from scipy import ndimage

OUT = os.path.join(os.path.dirname(__file__), '../../packages/web/src/table.webp')
W, H = 2560, 1152
# Plank heights (they add up to H) and where the boards of each row butt together.
ROWS = [(176, (420,)), (208, (1530,)), (184, (150, 1210)), (200, (2230,)), (168, (900,)), (216, (1900,))]


def noise(rng, h, sy, sx):
    """Smooth noise, unit variance, wrapping in x (rows are cut to planks, so y needs no wrap)."""
    n = ndimage.gaussian_filter(rng.standard_normal((h, W)).astype(np.float32), (sy, sx), mode=('reflect', 'wrap'))
    return n / n.std()


def board(h, seed, knot):
    """One board's height field in about -1..1: growth rings pulled along the plank, fine fibres, pores, maybe a knot."""
    rng = np.random.default_rng(seed)
    y, x = np.mgrid[0:h, 0:W].astype(np.float32)
    v = y / h + 0.11 * noise(rng, h, 60, 420) + 0.018 * noise(rng, h, 14, 130)
    eye = np.zeros_like(v)
    if knot is not None:
        kx, ky, r = knot
        dx = (x - kx + W / 2) % W - W / 2
        dy = y - ky * h
        d = np.sqrt((dx / 2.6) ** 2 + dy ** 2)
        v += 0.26 * np.sign(dy) * np.exp(-(d / (r * 2.2)) ** 2)      # the rings part around it
        eye = np.exp(-(d / r) ** 4)
    rings = np.sin(2 * np.pi * v * rng.uniform(4.5, 6.5) + rng.uniform(0, 6))
    fibre = noise(rng, h, 1.1, 90)
    pores = np.clip(noise(rng, h, 0.8, 16) - 1.7, 0, 1.5)
    return 0.34 * rings + 0.30 * fibre + 0.3 * noise(rng, h, 26, 300) - 0.55 * pores - 1.1 * eye


def main():
    rng = np.random.default_rng(11)
    img = np.zeros((H, W, 3), np.float32)
    top = 0
    for i, (h, joints) in enumerate(ROWS):
        x = np.arange(W)
        y = np.arange(h, dtype=np.float32)[:, None]
        row = np.zeros((h, W, 3), np.float32)
        for j, start in enumerate(joints):
            end = joints[(j + 1) % len(joints)]
            length = (end - start) % W or W
            along = (x - start) % W
            mine = along < length
            knot = (start + length * rng.uniform(.3, .7), rng.uniform(.35, .65), rng.uniform(9, 14)) if (i + j) % 3 == 1 else None
            g = board(h, 100 * i + j + 7, knot)
            tone = rng.uniform(.88, 1.1)
            warm = rng.uniform(-.02, .03)
            base = np.array([37 * (1 + warm), 26, 17.5 * (1 - warm)], np.float32) * tone
            c = base * (1 + .25 * g[..., None])
            near = np.maximum(np.minimum(along, length - 1 - along), 0)               # the butt joint: a fine dark gap, softly worn edges
            c *= (1 - .2 * np.exp(-near / 7.) - .4 * (near < 1.5))[None, :, None]
            row[:, mine] = c[:, mine]
        edge = np.minimum(y, h - 1 - y)                               # the gap between planks, a worn glint on the upper arris
        row *= (1 - .32 * np.exp(-edge / 6.) - .5 * (edge < 1.5))[..., None]
        row += (np.exp(-((y - 5) / 1.6) ** 2) * 4)[..., None] * np.array([1, .75, .5], np.float32)
        img[top:top + h] = row
        top += h
    img += np.random.default_rng(3).standard_normal((H, W, 1)).astype(np.float32) * .8   # keeps the dark tones from banding
    Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).save(OUT, quality=86, method=6)
    print(os.path.normpath(OUT), os.path.getsize(OUT) // 1024, 'KB')


if __name__ == '__main__':
    assert sum(h for h, _ in ROWS) == H
    main()
