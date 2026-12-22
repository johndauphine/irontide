"""Large set pieces that no library has: trailer, scaffold, skip, tanks, drums, pipe stacks, covered cargo, hall machines.

Every builder returns chunks around the origin, resting on y = 0. `SETS` adds the collision boxes, as
(x, y, z, width, height, depth, surface) in the same frame. level_dressing.place_set puts them into the layout.
"""
from __future__ import annotations

import math

import numpy as np

import level_parts as parts
from level_mesh import Chunk, beam, box, corrugated, make, merge, paint, place, profile, quad, tube
from level_parts import DARK, GALV, STEEL, YELLOW, srgb

RNG = np.random.default_rng(77)
RUBBER = (.028, .028, .03)


def worn(tint, damage=.4) -> dict:
    """Painted steel with rust under it."""
    return dict(tint=tint, under="rust", damage=damage)


def wheel(x, z, r=.5, w=.26, side=1) -> Chunk:
    """Truck wheel with its axle along Z; `side` is the outer direction."""
    ring = [(r * .62, -w / 2), (r * .94, -w / 2), (r, -w * .3), (r, w * .3), (r * .94, w / 2), (r * .62, w / 2), (r * .56, w * .2), (.12, w * .1)]; n = 20; pos, tri = [], []
    for k in range(n + 1):
        a = 2 * math.pi * k / n
        for q, d in ring: pos.append((q * math.cos(a), q * math.sin(a), d * side))
    m = len(ring)
    for k in range(n):
        for j in range(m - 1): a, b = k * m + j, k * m + j + 1; tri += [[a, b, b + m], [a, b + m, a + m]] if side < 0 else [[a, b + m, b], [a, a + m, b + m]]
    pos = np.array(pos); p = pos[np.array(tri)]; n_face = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]); nor = np.zeros_like(pos)
    for k in range(3): np.add.at(nor, np.array(tri)[:, k], n_face)
    nor /= np.maximum(np.linalg.norm(nor, axis=1, keepdims=True), 1e-9)
    c = make(pos, nor, pos[:, :2], tri, "paint", tint=RUBBER); hub = np.hypot(pos[:, 0], pos[:, 1]) < r * .6; c.color[hub, :3] = srgb(.45, .44, .42); return place(c, x, r, z)


def trailer(length=7.0, tint=srgb(.24, .33, .42)) -> list[Chunk]:
    """Curtain-side semi-trailer along X, its open tail at -X. Bed height 1.1 m, roof at 3.7 m."""
    hx, hz, bed, top = length / 2, 1.25, 1.12, 3.72; out, steel, frame = [], worn(srgb(.20, .20, .21), .3), worn(srgb(.62, .61, .58), .32)
    p = [box(-hx, hx, bed - .1, bed, -hz, hz, "planks", tint=(.55, .5, .45))] + [profile((-hx + .1, bed - .3, z), (hx - .1, bed - .3, z), .14, .36, .02, **steel) for z in (-.45, .45)] + [beam((x, bed - .16, -hz + .05), (x, bed - .16, hz - .05), .06, .1, **steel) for x in np.arange(-hx + .3, hx, .8)]
    p += [box(-hx, hx, bed - .2, bed + .02, s * hz - .03, s * hz + .03, "paint", bevel=.01, **frame) for s in (-1, 1)] + [box(-hx, hx, top - .16, top, s * hz - .05, s * hz + .05, "paint", bevel=.012, **frame) for s in (-1, 1)]
    p += [box(x - .05, x + .05, bed, top - .1, s * (hz - .02) - .05, s * (hz - .02) + .05, "paint", bevel=.012, **frame) for x in (-hx + .05, hx - .05) for s in (-1, 1)] + [box(-hx, -hx + .1, top - .16, top, -hz, hz, "paint", **frame), quad([(-hx, top, hz), (hx, top, hz), (hx, top, -hz), (-hx, top, -hz)], "tarp", tint=srgb(.60, .60, .57)), quad([(-hx, top - .02, -hz), (hx, top - .02, -hz), (hx, top - .02, hz), (-hx, top - .02, hz)], "tarp", tint=srgb(.42, .42, .40))]
    p.append(place(corrugated(2 * hz - .1, top - bed - .1, .3, .02, **frame), hx - .02, bed, 0, 90)); p.append(place(corrugated(2 * hz - .1, top - bed - .1, .3, .02, **frame), hx - .06, bed, 0, -90))
    # Curtains hang in shallow folds. The straps run over them.
    for s in (-1, 1):
        n = int(length * 7); xs = np.linspace(-hx + .1, hx - .1, n + 1); d = .035 * np.sin(xs * 9) + .02 * np.sin(xs * 23 + s); rows = [(bed - .06, .3), (bed + .5, 1), (2.6, .8), (top - .12, .1)]
        for (y0, a0), (y1, a1) in zip(rows, rows[1:]):
            for k in range(n):
                q = [(xs[k], y0, s * (hz + .03 + d[k] * a0)), (xs[k + 1], y0, s * (hz + .03 + d[k + 1] * a0)), (xs[k + 1], y1, s * (hz + .03 + d[k + 1] * a1)), (xs[k], y1, s * (hz + .03 + d[k] * a1))]
                p.append(quad(q if s > 0 else q[::-1], "tarp", tint=tint)); p.append(quad([(a, b, c - s * .012) for a, b, c in (q[::-1] if s > 0 else q)], "tarp", tint=tuple(t * .7 for t in tint)))
        p += [box(x - .025, x + .025, bed - .24, bed + 1.7, s * (hz + .075) - .006, s * (hz + .075) + .006, "paint", tint=(.02, .02, .022)) for x in np.arange(-hx + .5, hx - .3, .62)] + [box(x - .035, x + .035, bed - .1, bed + .06, s * (hz + .085) - .012, s * (hz + .085) + .012, "paint", tint=GALV) for x in np.arange(-hx + .5, hx - .3, .62)]
    for x in (-hx + 1.0, -hx + 2.15): p += [wheel(x, s * (hz - .16), .5, .28, s) for s in (-1, 1)] + [wheel(x, s * (hz - .5), .5, .26, s) for s in (-1, 1)] + [tube([(x, .5, -1), (x, .5, 1)], .07, 7, tint=DARK), beam((x, .55, .45), (x + .4, bed - .35, .45), .08, .12, **steel), beam((x, .55, -.45), (x + .4, bed - .35, -.45), .08, .12, **steel)]
    p += [box(-hx + .4, -hx + 2.75, 1.03, 1.05, s * .82 - .3, s * .82 + .3, "paint", tint=RUBBER) for s in (-1, 1)]
    for s in (-1, 1): p += [box(hx - 1.7, hx - 1.54, .12, bed - .2, s * .75 - .08, s * .75 + .08, "paint", **steel), box(hx - 1.78, hx - 1.46, 0, .04, s * .75 - .16, s * .75 + .16, "paint", **steel)]
    p += [beam((hx - 1.62, .7, -.75), (hx - 1.62, .7, .75), .05, .05, **steel), beam((-hx + .02, .52, -1.15), (-hx + .02, .52, 1.15), .07, .14, **worn(YELLOW, .4))]
    p += [box(-hx - .03, -hx, .86, .98, s * 1.0 - .16, s * 1.0 + .16, "paint", tint=srgb(.55, .08, .06)) for s in (-1, 1)]
    out.append(merge(p, name="trailer")); return out


def scaffold(length=7.5, levels=3, depth=1.1, net=srgb(.22, .42, .36)) -> list[Chunk]:
    """Tube scaffold along X against a wall at z = 0, open at street level, with planks and torn netting."""
    p, kw = [], dict(tint=GALV, under="rust", damage=.4); n = round(length / 2.5); xs = np.linspace(-length / 2, length / 2, n + 1); lift = 2.05; top = lift * levels + 1.0; cloth = []
    for x in xs:
        for z in (.12, depth): p += [tube([(x, 0, z), (x, top if z > .5 else top - .6, z)], .026, 7, **kw), box(x - .08, x + .08, 0, .012, z - .08, z + .08, "paint", **kw)]
        for k in range(1, levels + 1): p.append(tube([(x, lift * k - .06, -.02), (x, lift * k - .06, depth + .18)], .024, 6, **kw))
    for k in range(1, levels + 1):
        y = lift * k
        for z in (.12, depth): p.append(tube([(xs[0] - .2, y - .1, z), (xs[-1] + .2, y - .1, z)], .024, 6, **kw))
        p += [tube([(xs[0] - .15, y + h, depth + .03), (xs[-1] + .15, y + h, depth + .03)], .022, 6, **kw) for h in (.5, 1.0)]
        for i in range(n):
            for j in range(4):
                if RNG.random() < .08: continue
                a, b, z = xs[i] - .1 + RNG.normal(0, .05), xs[i + 1] + .1 + RNG.normal(0, .05), .2 + j * .235; t = RNG.uniform(.7, 1.1); p.append(place(box(a, b, y, y + .04, z, z + .215, "planks", tint=(t, t * .93, t * .84)), 0, 0, 0, float(RNG.normal(0, .5))))
        i = k % n; s = 1 if k % 2 else -1; p.append(tube([(xs[i] if s > 0 else xs[i + 1], y - lift, depth + .05), (xs[i + 1] if s > 0 else xs[i], y - .1, depth + .05)], .022, 6, **kw))
        # Netting on the outside of the upper lifts, sagging between the poles, with bays that were torn off.
        if k < levels or True:
            for i in range(n):
                if k == 1 and i != 0 or RNG.random() < .25: continue
                low = y - .02 if RNG.random() < .7 else y + float(RNG.uniform(.3, .9)); high = min(y + lift - .1, top); u = np.linspace(0, 1, 9); m = 6
                g = lambda a, b: (xs[i] + (xs[i + 1] - xs[i]) * a, low + (high - low) * b + .05 * math.sin(a * 9 + k) * (1 - b), depth + .06 + .12 * math.sin(a * math.pi) * math.sin(b * math.pi) + .03 * math.sin(a * 21 + b * 5))
                for a, b in zip(u, u[1:]):
                    for j in range(m): q = [g(a, j / m), g(b, j / m), g(b, (j + 1) / m), g(a, (j + 1) / m)]; cloth += [quad(q, "tarp", tint=net), quad([(v[0], v[1], v[2] - .006) for v in q[::-1]], "tarp", tint=tuple(t * .75 for t in net))]
    x = xs[-1] - .55; p += [tube([(x + s * .2, .05, depth + .5), (x + s * .2, lift + .9, depth + .12)], .02, 6, **kw) for s in (-1, 1)] + [tube([(x - .2, .05 + .3 * k, depth + .5 - .38 * (.3 * k) / (lift + .9)), (x + .2, .05 + .3 * k, depth + .5 - .38 * (.3 * k) / (lift + .9))], .014, 5, **kw) for k in range(1, 9)]
    return [merge(p + cloth, name="scaffold")]


def skip(load=True, tint=srgb(.60, .42, .12)) -> list[Chunk]:
    """Open waste skip, 3.4 m long along X, filled with rubble."""
    a, b, w, h, kw = 1.05, 1.7, .85, 1.25, worn(tint, .55); p = []
    side = lambda z, f: [quad([(-a, .1, z), (a, .1, z), (b, h, z), (-b, h, z)][::f], "paint", **kw)]
    p += side(w, 1) + side(-w, -1) + side(w - .03, -1) + side(-w + .03, 1); p += [quad([(-a, .1, -w), (-a, .1, w), (-b, h, w), (-b, h, -w)], "paint", **kw), quad([(a, .1, w), (a, .1, -w), (b, h, -w), (b, h, w)], "paint", **kw), quad([(-a, .1, w), (-a, .1, -w), (-b, h, -w), (-b, h, w)], "rust"), quad([(a, .1, -w), (a, .1, w), (b, h, w), (b, h, -w)], "rust"), quad([(-a, .1, -w), (a, .1, -w), (a, .1, w), (-a, .1, w)], "rust")]
    p += [beam((-b, h, s * w), (b, h, s * w), .09, .09, **kw) for s in (-1, 1)] + [beam((s * b, h, -w), (s * b, h, w), .09, .09, **kw) for s in (-1, 1)]
    for s in (-1, 1): p += [beam((x, .1, s * (w + .03)), (x * 1.35, h, s * (w + .03)), .06, .08, up=(0, 0, 1), **kw) for x in (-.8, 0, .8)] + [tube([(x, .95, s * w), (x, .95, s * (w + .16))], .05, 8, caps=True, tint=STEEL) for x in (-1.15, 1.15)] + [box(-a, a, 0, .1, s * .5 - .06, s * .5 + .06, "paint", **kw)]
    if load:
        n = 9; g = lambda i, j: (-1.6 + 3.2 * i / n, .95 + .32 * math.sin(math.pi * i / n) * math.sin(math.pi * j / 5) + float(np.random.default_rng(i * 31 + j).uniform(-.05, .09)), -w + .03 + (2 * w - .06) * j / 5)
        p += [quad([g(i, j + 1), g(i + 1, j + 1), g(i + 1, j), g(i, j)], "gravel") for i in range(n) for j in range(5)]
        for _ in range(26): s = RNG.uniform(.07, .2); p.append(place(box(-s, s, -s * .4, s * .4, -s * .6, s * .6, "brick" if RNG.random() < .6 else "concrete", tint=(.8, .75, .7)), RNG.uniform(-1.3, 1.3), 1.12 + RNG.uniform(0, .2), RNG.uniform(-.65, .65), RNG.uniform(0, 360), RNG.uniform(-40, 40), RNG.uniform(-40, 40)))
        for _ in range(6): p.append(place(box(-.9, .9, 0, .03, -.06, .06, "planks", tint=(.8, .72, .6)), RNG.uniform(-.5, .5), 1.3, RNG.uniform(-.3, .3), RNG.uniform(-50, 50), 0, RNG.uniform(-26, 26)))
    return [merge(p, name="skip")]


def tank(tint=srgb(.70, .70, .66), fill=.55) -> list[Chunk]:
    """Liquid container of 1000 litres: plastic bottle in a wire cage on a pallet, 1.0 x 1.2 m."""
    p = [paint(parts.pallet(), light=None)]; p[0].pos[:, 2] *= 1.2; w, d, y0, y1 = .55, .45, .16, 1.14; body = box(-w, w, y0, y1, -d, d, "paint", bevel=.06, tint=tint); p.append(body); p.append(box(-w - .003, w + .003, y0 + .02, y0 + (y1 - y0) * fill, -d - .003, d + .003, "paint", skip="yY", tint=tuple(t * .55 for t in tint)))
    p += [tube([(0, y1, 0), (0, y1 + .06, 0)], .11, 12, caps=True, tint=DARK), box(-.06, .06, y0 + .02, y0 + .14, d, d + .1, "paint", tint=srgb(.55, .1, .08)), box(-.2, .2, .62, .88, d + .03, d + .034, "paint", tint=srgb(.75, .74, .70))]
    for y in np.linspace(y0 + .02, y1 + .03, 6): p += [tube([(-w - .03, y, s * (d + .03)), (w + .03, y, s * (d + .03))], .009, 5, tint=GALV, under="rust", damage=.4) for s in (-1, 1)] + [tube([(s * (w + .03), y, -d - .03), (s * (w + .03), y, d + .03)], .009, 5, tint=GALV, under="rust", damage=.4) for s in (-1, 1)]
    for x in np.linspace(-w - .03, w + .03, 6): p += [tube([(x, y0, s * (d + .032)), (x, y1 + .03, s * (d + .032))], .009, 5, tint=GALV, under="rust", damage=.4) for s in (-1, 1)]
    for z in np.linspace(-d, d, 5): p += [tube([(s * (w + .032), y0, z), (s * (w + .032), y1 + .03, z)], .009, 5, tint=GALV, under="rust", damage=.4) for s in (-1, 1)]
    return [merge(p, name="tank")]


def drum(r=.75, w=.8, cable_tint=(.03, .03, .032)) -> list[Chunk]:
    """Wooden cable drum lying on its rim, axle along Z, half full of cable."""
    p = []
    for s in (-1, 1):
        n = 28; z0, z1 = s * w / 2, s * (w / 2 - .05); ring = lambda q, z: [(q * math.cos(2 * math.pi * k / n), q * math.sin(2 * math.pi * k / n), z) for k in range(n)]
        for z, f in ((z0, s), (z1, -s)):
            pos = np.array(ring(r, z)); p.append(make(pos, np.tile([0, 0, f], (n, 1)), pos[:, :2] / 1.2, [[0, k, k + 1] if f > 0 else [0, k + 1, k] for k in range(1, n - 1)], "planks", tint=(.95, .88, .78)))
        p.append(tube([(0, 0, min(z0, z1)), (0, 0, max(z0, z1))], r, n, "planks", tint=(.7, .64, .55))); p += [tube([(.45 * r * math.cos(a), .45 * r * math.sin(a), z0), (.45 * r * math.cos(a), .45 * r * math.sin(a), z0 + s * .02)], .03, 6, caps=True, tint=STEEL) for a in np.arange(0, 6.2, 1.57)] + [tube([(0, 0, z0 - s * .01), (0, 0, z0 + s * .015)], .09, 10, caps=True, tint=STEEL, under="rust", damage=.7)]
    m = 13; pitch = (w - .1) / m
    p += [tube([(0, 0, -w / 2 + .05 + pitch * k), (0, 0, -w / 2 + .05 + pitch * (k + .5)), (0, 0, -w / 2 + .05 + pitch * (k + 1))], r * .68 + .012 * (k % 2), 20, tint=cable_tint) for k in range(m)]
    return [place(merge(p, name="drum"), 0, r, 0)]


def pipes(length=5.6, rows=4, r=.16, tint=srgb(.40, .27, .21)) -> list[Chunk]:
    """Pyramid of steel pipes along X between posts."""
    p = []
    for k in range(rows):
        for i in range(rows + 1 - k):
            y, z = .1 + r + k * r * 1.75, (i - (rows - k) / 2) * r * 2.02; d = float(RNG.uniform(-.18, .18)); t = float(RNG.uniform(.75, 1.15)); c = tuple(v * t for v in tint)
            p += [tube([(-length / 2 + d, y, z), (length / 2 + d, y, z)], r, 12, "rust" if (i + k) % 3 else "paint", tint=(t, t, t) if (i + k) % 3 else c), paint(place(tube([(length / 2 + d, y, z), (-length / 2 + d, y, z)], r * .88, 10, "paint", tint=(.05, .04, .035)), 0, 0, 0))]
            inner = p[-1]; inner.tri = inner.tri[:, ::-1]; inner.nor = -inner.nor
    p += [box(x - .06, x + .06, 0, .1, -r * (rows + 1.6), r * (rows + 1.6), "planks", tint=(.7, .65, .58)) for x in (-length * .32, length * .32)] + [box(x - .04, x + .04, 0, 1.0, s * r * (rows + 1.35) - .04, s * r * (rows + 1.35) + .04, "paint", **worn(STEEL, .5)) for x in (-length * .32, length * .32) for s in (-1, 1)]
    return [merge(p, name="pipes")]


def cargo(w=2.6, d=1.7, h=1.45, tint=srgb(.25, .31, .23), seed=1) -> list[Chunk]:
    """Goods under a tied tarpaulin: a soft box with sharp hints of crates, folds at the skirt and ropes."""
    rng = np.random.default_rng(seed); nu, nv = 44, 12; p = []; bumps = [(rng.uniform(-.4, .4), rng.uniform(-.35, .35), rng.uniform(.14, .3), rng.uniform(-.3, .1)) for _ in range(5)]
    def top(x, z): return h + sum(b[3] * .55 * (1 / (1 + math.exp(-((b[2] - max(abs(x / w - b[0]), abs(z / d - b[1]))) * 40)))) for b in bumps) + .015 * math.sin(x * 9 + z * 5)
    def rim(a, t):   # t: 0 at the ground, 1 at the top edge
        c, s = math.cos(a), math.sin(a); k = 5.0; q = (abs(c) ** k + abs(s) ** k) ** (-1 / k); x, z = q * c * w / 2, q * s * d / 2; skirt = (1 - t) ** 2
        fold = 1 + skirt * (.07 + .055 * math.sin(a * 17 + seed) + .03 * math.sin(a * 31)) - .035 * math.sin(math.pi * t) * (1 + .5 * math.sin(a * 9)); return np.array([x * fold, top(x, z) * min(1, t * 1.02) if t else .015, z * fold])
    grid = []
    for j, t in enumerate((0, .1, .25, .45, .68, .86, .95, 1)): grid.append([rim(2 * math.pi * i / nu, t) for i in range(nu)])
    for f in (.93, .78, .55, .3, .0): grid.append([np.array([v[0] * f, top(v[0] * f, v[2] * f) + .03 * (1 - f), v[2] * f]) for v in grid[7]])
    g = np.array(grid); m = len(g); g2 = np.concatenate([g, g[:, :1]], 1); pos = g2.reshape(-1, 3); tri = []
    for j in range(m - 1):
        for i in range(nu): a, b, c, e = j * (nu + 1) + i, j * (nu + 1) + i + 1, (j + 1) * (nu + 1) + i + 1, (j + 1) * (nu + 1) + i; tri += [[a, c, b], [a, e, c]]
    tri = np.array(tri); q = pos[tri]; face = np.cross(q[:, 1] - q[:, 0], q[:, 2] - q[:, 0]); nor = np.zeros_like(pos)
    for k in range(3): np.add.at(nor, tri[:, k], face)
    seam = np.arange(m) * (nu + 1); both = nor[seam] + nor[seam + nu]; nor[seam] = nor[seam + nu] = both; nor[-(nu + 1):] = [0, 1, 0]; nor /= np.maximum(np.linalg.norm(nor, axis=1, keepdims=True), 1e-9)
    perimeter = np.linspace(0, 2 * (w + d), nu + 1); uv = np.stack([np.tile(perimeter, m), np.repeat(np.linspace(0, h + d / 2, m), nu + 1)], 1) / 1.5; c = make(pos, nor, uv, tri, "tarp", tint=tint); p.append(c)
    for x in (-w * .28, w * .24):   # ropes
        line = [(x, .05, d * .56), (x, h * .5, d / 2 + .02), (x, top(x, d * .46) - .02, d * .485), *[(x, top(x, z) + .02, z) for z in np.linspace(d * .42, -d * .42, 9)], (x, top(x, -d * .46) - .02, -d * .485), (x, h * .5, -d / 2 - .02), (x, .05, -d * .56)]; p.append(tube(line, .012, 5, "tarp", tint=srgb(.62, .54, .38)))
    return [merge(p, name="cargo")]


def gabion(w=1.25, h=1.35, n=2) -> list[Chunk]:
    """Row of earth-filled wire baskets with a cloth lining, along X."""
    p = []
    for k in range(n):
        x = (k - (n - 1) / 2) * w; lean = float(RNG.uniform(-.02, .02)); t = float(RNG.uniform(.88, 1.06)); b = box(-w / 2, w / 2, 0, h, -.55, .55, "tarp", skip="yY", tint=tuple(v * t for v in srgb(.56, .50, .38)))
        # Bulge: split the sides into a grid and push the middle out.
        cells = []; m = 6
        for f in range(4):
            q = b.pos[f * 4:f * 4 + 4]; e, u = q[1] - q[0], q[3] - q[0]; nrm = b.nor[f * 4]
            at = lambda i, j: q[0] + e * i / m + u * j / m + nrm * (.075 * math.sin(math.pi * i / m) * math.sin(math.pi * min(1, j / m * 1.15)) + .012 * math.sin(i * 7 + j * 3 + k))
            cells += [quad([at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)], "tarp", tint=tuple(v * t for v in srgb(.56, .50, .38))) for i in range(m) for j in range(m)]
            for i in range(0, m + 1): p.append(place(tube([at(i, 0) + nrm * .012, at(i, 3) + nrm * .012, at(i, m) + nrm * .012], .005, 4, tint=GALV, under="rust", damage=.5), x, 0, 0))
            for j in range(0, m + 1): p.append(place(tube([at(0, j) + nrm * .012, at(3, j) + nrm * .012, at(m, j) + nrm * .012], .005, 4, tint=GALV, under="rust", damage=.5), x, 0, 0))
        earth = lambda i, j: (-w / 2 + w * i / 4, h - .06 + .12 * math.sin(math.pi * i / 4) * math.sin(math.pi * j / 4) + .02 * math.sin(i * 5 + j * 3 + k), -.55 + 1.1 * j / 4)
        cells += [quad([earth(i, j + 1), earth(i + 1, j + 1), earth(i + 1, j), earth(i, j)], "dirt") for i in range(4) for j in range(4)]; p.append(place(merge(cells), x, 0, 0, 0, 0, math.degrees(lean)))
    return [merge(p, name="gabion")]


def heap(r=1.9, h=.85, seed=3) -> list[Chunk]:
    """Collapsed masonry: a mound of dirt with bricks, slabs and bent bars."""
    rng = np.random.default_rng(seed); n = 14; m = 5; p = []; high = lambda x, z: max(0.0, h * (1 - (math.hypot(x, z) / r) ** 1.5)) * (.8 + .3 * math.sin(x * 2.7 + seed) * math.cos(z * 3.1))
    at = lambda i, j: (lambda a, q: (q * math.cos(a), high(q * math.cos(a), q * math.sin(a)) - .02, q * math.sin(a)))(2 * math.pi * i / n, r * j / m * (1 + .12 * math.sin(i * 2.3)))
    p += [quad([at(i, j + 1), at(i, j), at(i + 1, j), at(i + 1, j + 1)], "gravel") for i in range(n) for j in range(m)]
    p = [c for c in p if np.isfinite(c.nor).all() and np.ptp(c.pos, 0).max() > 1e-6]
    for c in p:
        if c.nor[0, 1] < 0: c.tri = c.tri[:, ::-1]; c.nor = -c.nor
    for _ in range(95):
        q, a = r * 1.15 * math.sqrt(rng.random()), rng.random() * 6.28; x, z = q * math.cos(a), q * math.sin(a); big = rng.random() < .16; s = rng.uniform(.18, .42) if big else rng.uniform(.07, .13); t = rng.uniform(.6, 1.05)
        c = box(-s, s, -s * .28, s * .28, -s * .6, s * .6, "concrete" if big else "brick", tint=(t, t * .96, t * .9)); c.pos += rng.normal(0, s * .08, 3) * (np.abs(c.pos) > s * .27); p.append(place(c, x, high(x, z) + s * .18, z, rng.uniform(0, 360), rng.uniform(-35, 35), rng.uniform(-35, 35)))
    for _ in range(7): x, z, a = rng.uniform(-r * .5, r * .5), rng.uniform(-r * .5, r * .5), rng.uniform(0, 6.28); y = high(x, z); p.append(tube([(x, y - .1, z), (x + .2 * math.cos(a), y + .4, z + .2 * math.sin(a)), (x + .55 * math.cos(a), y + .62, z + .5 * math.sin(a))], .009, 5, "rust"))
    for _ in range(5): p.append(place(box(-.9, .9, 0, .035, -.07, .07, "planks", tint=(.7, .62, .52)), rng.uniform(-r * .5, r * .5), h * .7, rng.uniform(-r * .5, r * .5), rng.uniform(0, 360), 0, rng.uniform(-28, 28)))
    return [merge(p, name="heap")]


def conveyor(length=8.0, y=.82) -> list[Chunk]:
    """Roller conveyor along X with side guards, a motor and crates' worth of wear."""
    kw = worn(srgb(.20, .36, .42), .42); p = [profile((-length / 2, y - .08, s * .42), (length / 2, y - .08, s * .42), .06, .18, .012, **kw) for s in (-1, 1)]
    p += [tube([(x, y, -.4), (x, y, .4)], .038, 9, tint=GALV, under="rust", damage=.3) for x in np.arange(-length / 2 + .08, length / 2, .125)]
    for x in np.arange(-length / 2 + .4, length / 2, 1.8): p += [beam((x, 0, s * .42), (x, y - .16, s * .42), .06, .06, **kw) for s in (-1, 1)] + [beam((x, .25, -.42), (x, .25, .42), .04, .04, **kw)] + [box(x - .08, x + .08, 0, .012, s * .42 - .08, s * .42 + .08, "paint", **kw) for s in (-1, 1)]
    p += [tube([(-length / 2, y + .16, s * .5), (length / 2, y + .16, s * .5)], .018, 6, **worn(YELLOW, .4)) for s in (-1, 1)] + [beam((x, y - .05, s * .46), (x, y + .16, s * .5), .03, .03, **kw) for x in np.arange(-length / 2 + .4, length / 2, 1.8) for s in (-1, 1)]
    p += [box(.4, 1.05, .2, .6, -.7, -.46, "paint", bevel=.02, **worn(srgb(.55, .32, .12), .4)), tube([(.5, .4, -.95), (.95, .4, -.95)], .15, 12, caps=True, tint=STEEL), box(1.7, 1.95, .85, 1.35, -.62, -.5, "paint", bevel=.015, **worn(srgb(.55, .54, .48), .3)), tube([(1.8, 1.2, -.5), (1.8, 1.2, -.46)], .035, 10, caps=True, tint=srgb(.7, .08, .06)), tube([(1.88, 1.05, -.5), (1.88, 1.05, -.47)], .022, 8, caps=True, tint=srgb(.1, .45, .15))]
    return [merge(p, name="conveyor")]


def press(tint=srgb(.24, .38, .30)) -> list[Chunk]:
    """Hydraulic press, 3.4 m tall, with a control box, hoses and a guard rail."""
    kw = worn(tint, .4); p = [box(-1.1, 1.1, 0, .5, -.75, .75, "paint", bevel=.03, **kw), box(-1.1, 1.1, 2.35, 3.15, -.65, .65, "paint", bevel=.04, **kw)]
    p += [box(sx * .85 - .22, sx * .85 + .22, .5, 2.35, -.5, .5, "paint", bevel=.03, **kw) for sx in (-1, 1)] + [box(-.55, .55, .5, .72, -.5, .5, "paint", bevel=.01, tint=GALV, under="rust", damage=.35), box(-.5, .5, 1.32, 1.6, -.45, .45, "paint", bevel=.02, tint=STEEL, under="rust", damage=.3), tube([(0, 1.6, 0), (0, 2.35, 0)], .17, 16, tint=srgb(.70, .70, .70))] + [tube([(s * .38, 1.6, .2), (s * .38, 2.35, .2)], .05, 10, tint=srgb(.68, .68, .68)) for s in (-1, 1)]
    p += [box(-.7, .7, 3.15, 3.4, -.4, .4, "paint", bevel=.02, **worn(DARK, .3)), tube([(.35, 3.4, 0), (.35, 3.75, 0)], .2, 14, caps=True, **worn(srgb(.5, .3, .12), .4)), tube([(-.4, 3.35, .3), (-1.0, 3.3, .6), (-1.2, 2.5, .62), (-1.18, 1.3, .6), (-1.0, .6, .7)], .028, 7, tint=(.02, .02, .022)), tube([(-.5, 3.35, .3), (-1.1, 3.35, .7), (-1.28, 2.4, .66), (-1.25, 1.1, .66), (-1.05, .5, .72)], .022, 7, tint=(.02, .02, .022))]
    p += [box(1.12, 1.42, 1.0, 1.75, .1, .55, "paint", bevel=.015, **worn(srgb(.55, .54, .48), .3)), *[tube([(1.2 + .07 * k, 1.55, .55), (1.2 + .07 * k, 1.55, .58)], .022, 8, caps=True, tint=c) for k, c in enumerate((srgb(.7, .08, .06), srgb(.1, .45, .15), srgb(.7, .6, .1)))], beam((1.1, .5, .3), (1.1, 1.2, .3), .05, .05, **kw)]
    p += [box(-1.0, 1.0, 2.42, 2.62, .652, .656, "paint", **worn(YELLOW, .4)), box(-1.115, 1.115, .06, .16, -.76, .76, "paint", skip="yY", **worn(YELLOW, .55))]
    return [merge(p, name="press")]


def reels(count=3) -> list[Chunk]:
    """Coils of steel strip lying in a cradle, axes along X."""
    p = []
    for k in range(count):
        x = (k - (count - 1) / 2) * 1.05; r = .62; p += [tube([(x - .4, r + .12, 0), (x + .4, r + .12, 0)], r, 24, tint=srgb(.44, .44, .45), under="rust", damage=.45)]
        for s in (-1, 1):
            n = 24
            for q0, q1, t in ((.3, .4, .30), (.4, .5, .42), (.5, .62, .34)):
                for i in range(n): a, b = 2 * math.pi * i / n, 2 * math.pi * (i + 1) / n; f = [(x + s * .4, r + .12 + q0 * math.cos(a), q0 * math.sin(a)), (x + s * .4, r + .12 + q0 * math.cos(b), q0 * math.sin(b)), (x + s * .4, r + .12 + q1 * math.cos(b), q1 * math.sin(b)), (x + s * .4, r + .12 + q1 * math.cos(a), q1 * math.sin(a))]; p.append(quad(f if s < 0 else f[::-1], "paint", tint=srgb(t, t, t), under="rust", damage=.45))
        inner = tube([(x - .4, r + .12, 0), (x + .4, r + .12, 0)], .3, 16, tint=(.03, .03, .03)); inner.tri = inner.tri[:, ::-1]; inner.nor = -inner.nor; p.append(inner)
    w = count * .55; p += [box(-w, w, 0, .14, z - .09, z + .09, "planks", tint=(.7, .62, .52)) for z in (-.4, .4)] + [place(box(-w, w, -.07, .07, -.07, .07, "planks", tint=(.62, .55, .46)), 0, .2, z, 0, 45) for z in (-.42, .42)]
    return [merge(p, name="reels")]


STROKES = {  # letters as strokes in a box of 0..1 by 0..1
    "S": [(1, 1, 0, 1), (0, 1, 0, .5), (0, .5, 1, .5), (1, .5, 1, 0), (1, 0, 0, 0)], "A": [(0, 0, 0, 1), (0, 1, 1, 1), (1, 1, 1, 0), (0, .48, 1, .48)], "L": [(0, 1, 0, 0), (0, 0, 1, 0)], "T": [(0, 1, 1, 1), (.5, 1, .5, 0)],
    "W": [(0, 1, .18, 0), (.18, 0, .5, .7), (.5, .7, .82, 0), (.82, 0, 1, 1)], "O": [(0, 0, 0, 1), (0, 1, 1, 1), (1, 1, 1, 0), (1, 0, 0, 0)], "R": [(0, 0, 0, 1), (0, 1, 1, 1), (1, 1, 1, .5), (1, .5, 0, .5), (.45, .5, 1, 0)], "K": [(0, 0, 0, 1), (0, .42, 1, 1), (.3, .6, 1, 0)]}


def roof_sign(text="SALTWORKS", height=1.9, width=1.15, gap=.55) -> list[Chunk]:
    """Weathered steel letters on a truss, along X and facing +Z."""
    p, total = [], len(text) * (width + gap) - gap; frame = worn(DARK, .6)
    for y in (.35, 1.4, 2.4): p += [beam((-total / 2 - .3, y, -.25), (total / 2 + .3, y, -.25), .09, .09, **frame)]
    for x in np.linspace(-total / 2, total / 2, 7): p += [beam((x, 0, -.3), (x, 2.7, -.3), .09, .09, **frame), beam((x, 0, -1.6), (x, 2.3, -.35), .07, .07, **frame)]
    for k, letter in enumerate(text):
        x0 = -total / 2 + k * (width + gap); drop, lean = (.0, 0) if k != 6 else (-.22, -9)     # one letter hangs from its last bolt
        bits = [beam((a * width, b * height, 0), (c * width, d * height, 0), .16, .30, up=(0, 0, 1), **worn(srgb(.74, .70, .62), .46)) for a, b, c, d in STROKES[letter]]; p.append(place(merge(bits), x0, .55 + drop, 0, 0, 0, lean))
    return [merge(p, name="sign")]


#: name: (builder, collision boxes)
SETS = {
    "roof_sign": (roof_sign, []),
    "trailer": (trailer, [(-0.0, .75, 0, 7.0, 2.97, 2.6, "fabric"), (-1.95, 0, 0, 2.3, 1.0, 2.5, "metal"), (1.88, 0, 0, .3, .8, 1.8, "metal")]),
    "scaffold": (scaffold, [*[(x, 0, z, .06, 6, .06, "metal") for x in (-3.75, -1.25, 1.25, 3.75) for z in (.12, 1.1)], *[(0, 2.05 * k, .65, 7.6, .05, 1.0, "wood") for k in (1, 2, 3)]]),
    "skip": (skip, [(0, 0, 0, 3.1, 1.3, 1.75, "metal")]), "tank": (tank, [(0, 0, 0, 1.2, 1.2, 1.0, "metal")]), "drum": (drum, [(0, 0, 0, 1.3, 1.45, .8, "wood")]),
    "pipes": (pipes, [(0, 0, 0, 5.6, 1.0, 1.75, "metal")]), "cargo": (cargo, [(0, 0, 0, 2.6, 1.35, 1.7, "fabric")]), "gabion": (gabion, [(0, 0, 0, 2.5, 1.35, 1.15, "dirt")]),
    "heap": (heap, [(0, 0, 0, 2.6, .45, 2.6, "brick"), (0, .45, 0, 1.4, .35, 1.4, "brick")]), "conveyor": (conveyor, [(0, 0, 0, 8, .92, 1.0, "metal")]), "press": (press, [(0, 0, 0, 2.3, 3.2, 1.5, "metal")]), "reels": (reels, [(0, 0, 0, 3.2, 1.3, 1.25, "metal")]),
}


def build(name: str, x: float, y: float, z: float, yaw: float, **options) -> list[Chunk]:
    """The chunks of one set piece at its place, with its own light charts where it is large and boxy."""
    out = SETS[name][0](**options)
    for c in out: paint(c, light=None); place(c, x, y, z, yaw)
    return out
