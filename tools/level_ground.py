"""Two small maps that the ground and window shaders read.

    wear.webp     8 texels per metre like ground.webp: dirt around things, distance to repairs, distance to cracks.
                  Distances instead of colours keep the edges sharp at this low resolution.
    mirror.webp   2 texels per metre: height of the level from above (upper half) and the colour of its walls (lower
                  half), for the reflections in windows and puddles.
"""
from __future__ import annotations

import logging
import math
from pathlib import Path

import numpy as np
from PIL import Image

from level_textures import noise

LOG = logging.getLogger("level.ground")
OUT = Path(__file__).resolve().parent.parent / "public/assets/level"
MIRROR = (-90.0, 90.0, -64.0, 64.0)  # x0, x1, z0, z1
MIRROR_TOP = 30.0                    # metres that the value 1 stands for
SCALE = 8

#: Repaired areas: centre x, z, length along the turned x axis, width, degrees.
REPAIRS = [(-27.4, -19.0, 7.5, 1.1, 3), (-21.5, -17.9, 1.1, 3.2, 0), (-13.6, -19.6, 4.6, 2.6, -2), (-3.0, -18.0, 2.4, 1.6, 4), (4.5, -19.3, 1.0, 6.0, 0), (12.2, -20.4, 5.2, 1.4, -1), (17.4, -18.2, 3.0, 2.2, 2),
           (24.0, -20.5, 6.8, .9, 1), (24.6, -17.3, 2.2, 1.9, -3), (33.0, -18.8, 3.8, 2.8, 2), (-36.6, -20.2, 5.0, 1.2, -2), (-40, -17.6, 2.4, 2.0, 5), (-33.0, 17.2, 6.4, 1.2, 8), (-26.4, 15.0, 2.4, 1.9, -5), (-7.6, 19.5, 1.0, 7.4, 2),
           (1.2, 15.0, 5.6, 1.3, -2), (9.6, 26.2, 3.4, 2.4, 6), (18.4, 21.6, 1.2, 8.0, -3), (27.8, 17.4, 4.6, 1.6, 4), (35.4, 26.4, 3.0, 2.6, -8), (-17.2, 24.2, 2.6, 1.8, 3), (-22.4, -10.4, 1.0, 4.4, 1), (-24.6, 3.0, 2.0, 1.4, -4)]


def grid(area: tuple, scale: float) -> tuple[np.ndarray, np.ndarray]:
    """World x and z of every texel centre."""
    x0, x1, z0, z1 = area; zz, xx = np.mgrid[0:int((z1 - z0) * scale), 0:int((x1 - x0) * scale)]
    return x0 + (xx + .5) / scale, z0 + (zz + .5) / scale


def box_distance(x, z, cx, cz, w, d, yaw=0.0) -> np.ndarray:
    """Signed distance to a turned rectangle, below zero inside. Turns like Three.js yaw."""
    c, s = math.cos(math.radians(yaw)), math.sin(math.radians(yaw)); dx, dz = x - cx, z - cz; u, v = np.abs(dx * c - dz * s) - w / 2, np.abs(dx * s + dz * c) - d / 2
    return np.hypot(np.maximum(u, 0), np.maximum(v, 0)) + np.minimum(np.maximum(u, v), 0)


def cracks(x, z, rng) -> np.ndarray:
    """Distance to a net of wandering cracks with side branches."""
    out = np.full(x.shape, 9.0)
    def segment(a, b):
        low, high = np.minimum(a, b) - .3, np.maximum(a, b) + .3; j0, j1 = np.searchsorted(z[:, 0], (low[1], high[1])); i0, i1 = np.searchsorted(x[0], (low[0], high[0]))
        if j1 <= j0 or i1 <= i0: return
        px, pz = x[j0:j1, i0:i1] - a[0], z[j0:j1, i0:i1] - a[1]; d = b - a; t = np.clip((px * d[0] + pz * d[1]) / max(d @ d, 1e-9), 0, 1); out[j0:j1, i0:i1] = np.minimum(out[j0:j1, i0:i1], np.hypot(px - t * d[0], pz - t * d[1]))
    def walk(p, heading, length, depth):
        steps = int(length / .22)
        for _ in range(steps):
            heading += rng.normal(0, .30); q = p + .22 * np.array([math.cos(heading), math.sin(heading)]); segment(p, q); p = q
            if depth < 2 and rng.random() < .10: walk(p, heading + rng.choice([-1, 1]) * rng.uniform(.6, 1.4), length * rng.uniform(.2, .45), depth + 1)
    for x0, x1, z0, z1, count in ((-45, 45, -22, -16.4, 34), (-38, 44, 11, 30, 46), (-26, -18.5, -13, 9, 7), (24.5, 33.5, -13, 10, 8)):
        for _ in range(count): walk(np.array([rng.uniform(x0, x1), rng.uniform(z0, z1)]), rng.uniform(0, 6.28), rng.uniform(1.5, 6), 0)
    return out


def wear(lay, area: tuple) -> None:
    """Write wear.webp for a dressed layout."""
    x, z = grid(area, SCALE); rng = np.random.default_rng(41); near = np.full(x.shape, 9.0)
    for s in lay.solids:   # everything that rests on the ground
        if s.y > .2 or s.clip or s.h < .12 or max(s.w, s.d) > 60: continue
        reach = max(s.w, s.d) / 2 + 1.6; j0, j1 = np.searchsorted(z[:, 0], (s.z - reach * 1.45, s.z + reach * 1.45)); i0, i1 = np.searchsorted(x[0], (s.x - reach * 1.45, s.x + reach * 1.45))
        if j1 > j0 and i1 > i0: near[j0:j1, i0:i1] = np.minimum(near[j0:j1, i0:i1], box_distance(x[j0:j1, i0:i1], z[j0:j1, i0:i1], s.x, s.z, s.w, s.d, s.yaw))
    tile = lambda n, size: n[(z * 512 / size).astype(int) % 512, (x * 512 / size).astype(int) % 512]; rough = tile(noise(512, 8, 401), 9)
    dirt = np.exp(-np.maximum(near, 0) / (.10 + .22 * rough)) * (.62 + .5 * rough)
    for kerb, side in ((-22.4, 1), (-16.0, -1)): d = (z - kerb) * side; dirt = np.maximum(dirt, np.where((d > -.05) & (d < 2.5), np.exp(-np.maximum(d, 0) / (.09 + .30 * rough ** 2)) * (.55 + .6 * rough), 0))
    patch = np.full(x.shape, 9.0)
    for cx, cz, w, d, yaw in REPAIRS: patch = np.minimum(patch, box_distance(x, z, cx, cz, w, d, yaw))
    image = np.stack([dirt, .5 - patch / 2, cracks(x, z, rng) / .5], 2); Image.fromarray((np.clip(image, 0, 1) * 255 + .5).astype("u1")).save(OUT / "wear.webp", quality=94, method=6)
    LOG.info("wear.webp: %d KB", (OUT / "wear.webp").stat().st_size // 1024)


def mirror(chunks: list, means: np.ndarray) -> None:
    """Write mirror.webp from the finished geometry. `means` is the mean linear colour per layer."""
    x0, x1, z0, z1 = MIRROR; scale = 2; w, h = int((x1 - x0) * scale), int((z1 - z0) * scale); height = np.zeros(w * h); color = np.zeros((w * h, 3)); weight = np.full(w * h, 1e-6)
    ground = np.array([.075, .072, .068]); rng = np.random.default_rng(3)
    for c in chunks:
        if c.name in ("cable", "pennants", "laundry", "rail"): continue
        p = c.pos[c.tri]; area = np.linalg.norm(np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]), axis=1) / 2; count = np.maximum(1, np.ceil(area * 14)).astype(int); own = np.repeat(np.arange(len(p)), count)
        a, b = rng.random((2, len(own))); flip = a + b > 1; a[flip], b[flip] = 1 - a[flip], 1 - b[flip]; q = p[own, 0] + (p[own, 1] - p[own, 0]) * a[:, None] + (p[own, 2] - p[own, 0]) * b[:, None]
        i, j = np.floor((q[:, 0] - x0) * scale).astype(int), np.floor((q[:, 2] - z0) * scale).astype(int); ok = (i >= 0) & (j >= 0) & (i < w) & (j < h); cell = j[ok] * w + i[ok]
        np.maximum.at(height, cell, q[ok, 1]); first = c.tri[own[ok], 0]; tone = np.clip(means[c.layer[first, 0]] * np.clip(c.color[first, :3], 0, 2), 0, .8); solid = c.flag[first] != 1; share = area[own[ok]] / count[own[ok]] * solid
        for k in range(3): np.add.at(color[:, k], cell, tone[:, k] * share)
        np.add.at(weight, cell, share)
    tone = color / weight[:, None]; tone[height < .3] = ground; height[height < .3] = 0
    image = np.concatenate([np.repeat((height / MIRROR_TOP)[:, None], 3, 1), np.sqrt(tone)]).reshape(2 * h, w, 3); Image.fromarray((np.clip(image, 0, 1) * 255 + .5).astype("u1")).save(OUT / "mirror.webp", quality=92, method=6)
    LOG.info("mirror.webp: %d KB, %d x %d", (OUT / "mirror.webp").stat().st_size // 1024, w, 2 * h)
