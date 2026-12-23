"""Foreground props that must hold up at arm's length: cable drum, covered car, concrete block, crates, shelves.

They use the tileable surfaces of the buildings, so they cost no texture memory. Each builder returns a chunk around
the bottom centre; those with a `detail` argument also serve as coarser levels of detail.
"""
from __future__ import annotations

import math

import numpy as np

from level_mesh import Chunk, beam, box, make, merge, place, quad, tube
from level_parts import DARK, GALV, STEEL, YELLOW, srgb

RUBBER = (.022, .022, .024)
CREAM = (.95, .88, .78)


def smooth(pos: np.ndarray, tri: np.ndarray, same: np.ndarray | None = None) -> np.ndarray:
    """Area-weighted vertex normals. `same` names vertices that share a place, for example at a seam."""
    p = pos[tri]; face = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]); key = np.arange(len(pos)) if same is None else same; nor = np.zeros_like(pos)
    for k in range(3): np.add.at(nor, key[tri[:, k]], face)
    nor = nor[key]
    return nor / np.maximum(np.linalg.norm(nor, axis=1, keepdims=True), 1e-9)


def sheet(points: np.ndarray, uv: np.ndarray, layer: str, closed=False, flip=False, **kw) -> Chunk:
    """Smooth surface through a grid of points (rows, columns, 3). `closed` joins the last column to the first."""
    rows, cols = points.shape[:2]; idx = np.arange(rows * cols).reshape(rows, cols); a, b, c, d = idx[:-1, :-1].ravel(), idx[:-1, 1:].ravel(), idx[1:, 1:].ravel(), idx[1:, :-1].ravel()
    tri = np.concatenate([np.stack([a, b, c], 1), np.stack([a, c, d], 1)]); tri = tri[:, ::-1] if flip else tri; pos = points.reshape(-1, 3); same = np.arange(len(pos))
    if closed: same[idx[:, -1]] = idx[:, 0]
    return make(pos, smooth(pos, tri, same), uv.reshape(-1, 2), tri, layer, **kw)


def lathe(profile, n: int, layer: str, wraps: int = 1, tile: float = 1.6, wobble=None, **kw) -> Chunk:
    """Turned surface around the Z axis from (radius, z) points. The texture runs around it a whole number of times."""
    p = np.asarray(profile, "f8"); a = np.linspace(0, 2 * math.pi, n + 1); run = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]
    r = p[:, :1] * (1 if wobble is None else wobble(a)[None, :]); points = np.stack([r * np.cos(a), r * np.sin(a), np.repeat(p[:, 1:], n + 1, 1)], 2)
    uv = np.stack([np.tile(a / (2 * math.pi) * wraps, (len(p), 1)), np.repeat(run[:, None] / tile, n + 1, 1)], 2)
    return sheet(points, uv, layer, closed=True, **kw)


def ring(r0: float, r1: float, z: float, side: int, n: int, layer: str, wobble=None, tile: float = 1.6, shift=(0, 0), **kw) -> Chunk:
    """Flat ring in the plane z, facing `side`, with a planar texture."""
    a = np.linspace(0, 2 * math.pi, n + 1); w = np.ones_like(a) if wobble is None else wobble(a); inner = np.stack([r0 * np.cos(a), r0 * np.sin(a), np.full_like(a, z)], 1); outer = np.stack([r1 * w * np.cos(a), r1 * w * np.sin(a), np.full_like(a, z)], 1)
    points = np.stack([inner, outer]); c = sheet(points, points[..., :2] / tile + np.array(shift), layer, flip=side > 0, **kw); c.nor[:] = [0, 0, side]
    return c


def drum(r=.75, w=.84, cable=RUBBER, seed=0, tail=True) -> list[Chunk]:
    """Wooden cable drum on its rim, axle along Z: chipped flanges with bolts, black cable laid turn by turn, a loose end."""
    rng = np.random.default_rng(seed); p = []; n = 56; thick = .052
    for s in (-1, 1):
        phase = rng.uniform(0, 6.28, 5); nick = np.zeros(n + 1)
        for _ in range(9): k = int(rng.integers(0, n)); nick[k:k + int(rng.integers(1, 3))] = rng.uniform(.008, .028)
        nick[-1] = nick[0]; wob = lambda a, nick=nick, phase=phase: 1 - .004 * (1 + np.sin(a * 3 + phase[0])) - (np.interp(a, np.linspace(0, 2 * math.pi, n + 1), nick) if len(a) == n + 1 else 0)
        outside, inside = s * w / 2, s * (w / 2 - thick); shift = rng.uniform(0, 1, 2); tone = tuple(c * rng.uniform(.80, .95) for c in CREAM)
        p += [ring(.055, r - .012, outside, s, n, "planks", wob, shift=shift, tint=tone), ring(.3, r - .012, inside, -s, n, "planks", wob, shift=shift + .3, tint=tuple(c * .8 for c in tone))]
        edge = [(r - .012, outside), (r, outside - s * .012), (r, inside + s * .012), (r - .012, inside)]
        for a, b, t in zip(edge, edge[1:], (.95, .62, .9)): p.append(lathe([a, b], n, "planks", 3, wobble=wob, flip=s < 0, tint=tuple(c * t for c in CREAM)))
        # Batten boards across the planks, bolts through both flanges, and a steel plate around the axle hole.
        for x in (-.36, .36): half = math.sqrt((r - .03) ** 2 - (abs(x) + .06) ** 2); p.append(box(x - .06, x + .06, -half, half, min(outside, outside + s * .022), max(outside, outside + s * .022), "planks", bevel=.004, tint=tuple(c * rng.uniform(.62, .8) for c in CREAM)))
        for a in np.arange(.4, 6.6, math.pi / 3): x, y, z = .30 * math.cos(a), .30 * math.sin(a), outside + (s * .022 if abs(abs(.30 * math.cos(a)) - .36) < .07 else 0); p += [tube([(x, y, z), (x, y, z + s * .004)], .034, 10, caps=True, tint=GALV, under="rust", damage=.7), tube([(x, y, z), (x, y, z + s * .022)], .017, 6, caps=True, tint=GALV, under="rust", damage=.6), tube([(x, y, z + s * .02), (x, y, z + s * .04)], .009, 6, caps=True, tint=STEEL)]
        p += [ring(.05, .135, outside + s * .006, s, 18, "paint", tint=STEEL, under="rust", damage=.72), lathe([(.135, outside), (.135, outside + s * .006)], 18, "paint", flip=s < 0, tint=STEEL, under="rust", damage=.7), lathe([(.05, outside + s * .006), (.05, outside - s * .3)], 14, "paint", flip=s > 0, tint=(.02, .02, .02))]
    # Cable: one round ridge per turn. Two layers, the upper one ends halfway and leaves a step.
    size = .036; turns = int((w - 2 * thick - .02) / size); z0 = -turns * size / 2; full = int(turns * rng.uniform(.55, .8)); prof = []
    for k in range(turns):
        base = r * (.66 if k < full else .60)
        prof += [(base + .5 * size * math.sin(t), z0 + size * (k + .5 - .5 * math.cos(t))) for t in np.linspace(.12, math.pi - .12, 5)]
    p.append(lathe(prof, 40, "paint", 2, tint=cable, under="rust", damage=0))
    if tail:   # The loose end hangs down and lies in loops on the ground.
        base = r * .66 + size / 2; z = z0 + size * (full + .5); s = 1 if rng.random() < .5 else -1
        line = [(s * base * math.cos(a), base * math.sin(a), z) for a in np.linspace(.9, 0, 5)] + [(s * (base + .02), -.25, z + .01), (s * (base + .06), -r + .08, z + .03)]
        for a in np.linspace(0, 11.2, 26): q = .22 + .012 * a; line.append((s * (base + .32 - q * math.cos(a)), -r + .018 + .0032 * a, z + .05 + q * math.sin(a) * 1.15))
        p.append(tube(line, size / 2, 7, tint=cable))
    for s in (-1, 1):   # Wedges keep it from rolling.
        for z in (-w / 2 + .06, w / 2 - .06): v = [(s * .20, -r, z), (s * .50, -r, z), (s * .47, -r + .13, z)]; p += [quad([(v[0][0], v[0][1], z - .05), (v[0][0], v[0][1], z + .05), (v[2][0], v[2][1], z + .05), (v[2][0], v[2][1], z - .05)][::-s], "planks", tint=(.8, .7, .58)), quad([(v[1][0], v[1][1], z + .05), (v[1][0], v[1][1], z - .05), (v[2][0], v[2][1], z - .05), (v[2][0], v[2][1], z + .05)][::-s], "planks", tint=(.7, .6, .5)), *[make([v[0], v[1], v[2]] if f * s > 0 else [v[0], v[2], v[1]], [[0, 0, f]] * 3, np.array(v)[:, :2], [[0, 1, 2]], "planks", tint=(.75, .66, .55)) for f in (-1, 1)]]; p[-1].pos[:, 2] += .05; p[-2].pos[:, 2] -= .05
    return [place(merge(p, name="drum"), 0, r, 0)]


def covered_car(tint=srgb(.36, .37, .33), seed=1, detail=1.0) -> Chunk:
    """Saloon under a dust sheet, 4.4 m along Z: taut over roof and bonnet, folds in the skirt, a corded hem and straps."""
    from level_sets import wheel
    rng = np.random.default_rng(seed); L, W, n = 2.18, .87, int(112 * detail); inner = np.linspace(0, 1, max(8, int(20 * detail)))[:-1]; outer = np.linspace(0, 1, max(5, int(11 * detail)))
    along = [-2.18, -2.05, -1.2, -.95, -.2, .2, .95, 1.5, 2.05, 2.18]; tops = [.74, .82, .93, .97, 1.39, 1.43, 1.40, 1.05, .98, .84]
    def body(x, z):
        """Height of the car below the sheet."""
        top = np.interp(z, along, tops); belt = np.minimum(top, .93); cabin = np.clip((.80 - np.abs(x)) / .20, 0, 1); cabin = cabin * cabin * (3 - 2 * cabin)
        wrinkle = .010 * np.sin(z * 11 + 3 * np.sin(x * 5 + seed)) * np.sin(x * 7 + z * 2) + .008 * np.sin((x + z * .6) * 23 + seed)
        return belt + (top - belt) * cabin - .05 * np.clip(np.abs(x) / W - .8, 0, 1) * 5 * .2 + wrinkle * np.clip((top - .95) * 2 + .5, .3, 1)
    a = np.linspace(0, 2 * math.pi, n + 1); c, s = np.cos(a), np.sin(a); k = 7.0; q = (np.abs(c) ** k + np.abs(s) ** k) ** (-1 / k); fx, fz = q * c * W, q * s * L
    run = np.r_[0, np.cumsum(np.hypot(np.diff(fx), np.diff(fz)))]; phase = rng.uniform(0, 6.28, 6); turn = 2 * math.pi / run[-1]
    ridge = lambda f, p: 1 - np.abs(np.sin(run * turn * f / 2 + p)) ** .75     # sharp crests, wide valleys, and it closes after one turn
    fold = .55 * ridge(22, phase[0]) + .35 * ridge(36, phase[1]) + .25 * np.sin(run * turn * 9 + phase[2])
    corner = np.clip(np.minimum(np.abs(fx) / W, np.abs(fz) / L) * 4 - 3, 0, 1); nx, nz = np.sign(fx) * np.abs(c) ** (k - 1), np.sign(fz) * np.abs(s) ** (k - 1); size = np.hypot(nx, nz); nx, nz = nx / size, nz / size
    rows = [np.stack([fx * f, body(fx * f, fz * f), fz * f], 1) for f in inner]; edge = body(fx * .985, fz * .985) - .05; hem = np.clip(.055 + .05 * np.sin(run * turn * 5 + phase[3]) + .03 * np.sin(run * turn * 13 + phase[4]), .012, .2)
    for t in outer:
        push = (.018 + t ** 1.4 * (.12 * fold + .05) + corner * .10 * t) - .05 * math.sin(math.pi * t) * (1 - fold); y = edge + (hem - edge) * t; rows.append(np.stack([fx + nx * push, y, fz + nz * push], 1))
    points = np.stack(rows); radial = np.r_[np.linspace(-1.2, 0, len(inner) + 1)[:-1], outer * .85]; uv = np.stack([np.tile(run / 1.5, (len(rows), 1)), np.repeat(radial[:, None] / 1.5, n + 1, 1)], 2)
    uv[:len(inner)] = points[:len(inner), :, [0, 2]] / 1.5; uv[len(inner)] = points[len(inner), :, [0, 2]].T / 1.5
    top = sheet(points[:len(inner) + 1], uv[:len(inner) + 1], "tarp", closed=True, tint=tint); skirt_uv = uv[len(inner):].copy(); skirt_uv[0] = np.stack([run / 1.5, np.zeros(n + 1)], 1); skirt = sheet(points[len(inner):], skirt_uv, "tarp", closed=True, tint=tuple(v * .93 for v in tint)); p = [top, skirt]
    under = skirt.pos * [.985, 1, .985]; p.append(make(under, -skirt.nor, skirt.uv, skirt.tri[:, ::-1], "tarp", tint=tuple(v * .35 for v in tint)))
    # Average the normals where roof and skirt meet, or a hard line would run around the car.
    seam_a, seam_b = slice(len(inner) * (n + 1), (len(inner) + 1) * (n + 1)), slice(0, n + 1); both = top.nor[seam_a] + skirt.nor[seam_b]; both /= np.linalg.norm(both, axis=1, keepdims=True); top.nor[seam_a] = skirt.nor[seam_b] = both
    if detail >= .9:
        step = 2; p.append(tube(points[-1][::step], .013, 5, "tarp", tint=tuple(v * .6 for v in tint)))
        rope = srgb(.60, .54, .42)
        for z in (-1.25, .55, 1.62):   # Straps over the body, tied to eyelets above the hem.
            cross = [(x, float(body(np.array(x), np.array(z))) + .016, z + .01 * math.sin(x * 9)) for x in np.linspace(-W * .97, W * .97, 17)]; down = [(W + .10, .66, z), (W + .13, .32, z + .02)]
            p.append(tube([(-x, y, q) for x, y, q in down[::-1]] + cross + down, .011, 5, "tarp", tint=rope))
            for side in (-1, 1): p += [tube([(side * (W + .13), .34, z), (side * (W + .17), .25, z + .05), (side * (W + .15), .16, z + .03)], .008, 4, "tarp", tint=rope), tube([(side * (W + .13), .31, z - .02), (side * (W + .15), .33, z + .04), (side * (W + .13), .36, z)], .016, 5, "tarp", tint=rope)]
        for z in (-1.32, 1.36): p += [place(wheel(0, 0, .31, .2, side), side * (W - .13), 0, z, 90) for side in (-1, 1)]
        p.append(quad([(-W * .8, .22, -L * .9), (W * .8, .22, -L * .9), (W * .8, .22, L * .9), (-W * .8, .22, L * .9)], "paint", tint=(.01, .01, .01)))
    return merge(p, name="covered car")


def concrete_block(w=1.6, h=.86, d=.62, seed=0, detail=1.0) -> Chunk:
    """Cast concrete block, 1.6 m long: broken edges, a corner knocked off to the bars, lifting loops, fork slots."""
    rng = np.random.default_rng(seed); half = np.array([w, h, d]) / 2; phase = rng.uniform(0, 6.28, (3, 6)); freq = rng.uniform(3, 17, (3, 6)); p = []
    def noise(q, k): return sum(np.sin(q[..., 0] * freq[k, i] + q[..., 1] * freq[k, (i + 2) % 6] * 1.1 + q[..., 2] * freq[k, (i + 4) % 6] + phase[k, i]) / (1 + i * .35) for i in range(6)) / 3.2
    lost = half * [1 if rng.random() < .5 else -1, 1, 1 if rng.random() < .5 else -1]     # the corner that broke off
    def erode(q):
        """Cut the edges back by an uneven amount, then the lost corner by a rough plane."""
        q = q.copy(); cut = .010 + .012 * np.abs(noise(q, 0)) + .085 * np.clip(noise(q, 1) - .50, 0, 1) ** .8
        for i, j in ((0, 1), (1, 2), (0, 2)):
            over = np.abs(q[..., i]) + np.abs(q[..., j]) - (half[i] + half[j] - cut); over = np.clip(over, 0, None) / 2; q[..., i] -= np.sign(q[..., i]) * over; q[..., j] -= np.sign(q[..., j]) * over
        n = np.sign(lost) * [.55, .62, .56]; over = q @ n - (lost @ n - .20 + .035 * noise(q * 2.2, 2)); q -= np.clip(over, 0, None)[..., None] * n
        return q
    fine = lambda size, count: np.unique(np.r_[-size, -size + .018, -size + .05, -size + .10, np.linspace(-size + .16, size - .16, count), size - .10, size - .05, size - .018, size])
    count = [max(3, int(v * detail)) for v in (13, 7, 5)]
    if detail < .9: fine = lambda size, count: np.linspace(-size, size, count + 2)
    axes = [fine(half[i], count[i]) for i in range(3)]; tone = rng.uniform(.80, .98)
    for i in range(3):
        u, v = [(2, 1), (0, 2), (0, 1)][i]
        for side in (-1, 1):
            if i == 1 and side < 0: continue
            a, b = np.meshgrid(axes[u], axes[v]); q = np.zeros((*a.shape, 3)); q[..., i] = half[i] * side; q[..., u], q[..., v] = a, b; e = erode(q); deep = np.linalg.norm(e - q, axis=2)
            c = sheet(e, np.stack([a, -b], 2) / 2.2 + rng.uniform(0, 1, 2), "concrete_wall" if i != 1 else "concrete"); 
            if np.einsum("ij,j->", c.nor, np.eye(3)[i] * side) < 0: c.tri = c.tri[:, ::-1]; c.nor = -c.nor
            fresh = np.clip((deep.ravel() - .022) * 40, 0, 1)[:, None]; c.color[:, :3] = tone * np.array([[.98, .95, .89]]) * (1 - fresh) + np.array([[1.22, 1.17, 1.06]]) * fresh; p.append(c)
    if detail >= .9:
        # Bent bars in the broken corner.
        inner = lost - np.sign(lost) * [.17, .15, .13]
        for k in range(3): s = np.sign(lost); o = inner + rng.uniform(-.05, .05, 3) * [1, 1, 1]; t = s * [rng.uniform(.6, 1), rng.uniform(.1, .5), rng.uniform(.2, .6)]; t /= np.linalg.norm(t); up = np.array([0, rng.uniform(.3, .8), 0]); p.append(tube([o - t * .1, o + t * .08, o + t * .17 + up * .03, o + t * .24 + up * .10], .008, 6, "rust", caps=True, tint=(.8, .72, .66)))
        for x in (-w * .28, w * .28): p.append(tube([(x + .07 * math.cos(a), half[1] - .03 + .085 * math.sin(a), .01) for a in np.linspace(-.3, math.pi + .3, 9)], .009, 6, "rust", tint=(.75, .68, .62)))
        for x in (-w * .22, w * .22): p.append(box(x - .11, x + .11, -half[1] - .001, -half[1] + .085, -half[2] - .002, half[2] + .002, "paint", skip="yxX", tint=(.02, .02, .02)))
    c = merge(p, name="block"); c.pos[:, 1] += half[1]
    return c


def bottle_crate(tint=srgb(.55, .09, .07), bottles=True, seed=0) -> Chunk:
    """Moulded crate for 12 bottles, 0.40 x 0.30 x 0.29 m, walls with grip slots and slats."""
    rng = np.random.default_rng(seed); x, z, h, t, kw, p = .20, .15, .285, .011, dict(tint=tint), []
    p += [box(-x, x, 0, .012, -z, z, "paint", **kw)]
    for y0, y1, grow in ((0, .075, 0), (.225, h, .006)): p += [box(-x - grow, x + grow, y0, y1, s * z - t, s * z + t, "paint", bevel=.004, **kw) for s in (-1, 1)] + [box(s * x - t, s * x + t, y0, y1, -z, z, "paint", bevel=.004, **kw) for s in (-1, 1)]
    for a in (-.19, -.065, .065, .19): p += [box(a - .016, a + .016, .07, .23, s * z - t * .8, s * z + t * .8, "paint", skip="yY", **kw) for s in (-1, 1)]
    for a in (-.135, .135): p += [box(s * x - t * .8, s * x + t * .8, .07, .23, a - .02, a + .02, "paint", skip="yY", **kw) for s in (-1, 1)]
    p += [box(-x + .02, x - .02, .125, .15, s * z - .004, s * z + .004, "paint", **kw) for s in (-1, 1)] + [box(a - .003, a + .003, .01, .15, -z, z, "paint", tint=tuple(v * .8 for v in tint)) for a in (-.1, 0, .1)] + [box(-x, x, .01, .15, a - .003, a + .003, "paint", tint=tuple(v * .8 for v in tint)) for a in (-.05, .05)]
    if bottles:
        for i in range(4):
            for j in range(3):
                if rng.random() < .22: continue
                a, b = -.15 + .1 * i, -.1 + .1 * j; glass = srgb(.10, .13, .06) if rng.random() < .75 else srgb(.17, .10, .05); body = place(lathe([(.031, 0), (.033, .02), (.033, .155), (.014, .225), (.0135, .262)], 8, "paint", tint=glass), 0, 0, 0, 0, -90); p += [place(body, a, .014, b), tube([(a, .262, b), (a, .28, b)], .0165, 7, caps=True, tint=GALV)]
    return merge(p, name="crate")


def produce(kind="orange", seed=0) -> Chunk:
    """Slatted fruit tray, 0.55 x 0.38 m, heaped with goods."""
    rng = np.random.default_rng(seed); x, z, h, p = .275, .19, .15, []; wood = lambda: dict(tint=tuple(v * rng.uniform(.85, 1.15) for v in (1.0, .9, .74)))
    p += [box(-x, x, .0, .008, -z + i * .13, -z + .12 + i * .13, "planks", **wood()) for i in range(3)] + [box(-x, x, y, y + .055, s * z - .005, s * z + .005, "planks", **wood()) for s in (-1, 1) for y in (.02, .09)] + [box(s * x - .008, s * x + .008, .0, h, -z, z, "planks", **wood()) for s in (-1, 1)] + [box(s * (x - .02) - .015, s * (x - .02) + .015, 0, h + .02, q * (z - .017) - .012, q * (z - .017) + .012, "planks", **wood()) for s in (-1, 1) for q in (-1, 1)]
    r, colors = dict(orange=(.041, [srgb(.80, .36, .06), srgb(.76, .42, .08)]), apple=(.038, [srgb(.50, .07, .05), srgb(.50, .34, .08), srgb(.56, .12, .06)]), cabbage=(.075, [srgb(.30, .42, .16), srgb(.42, .50, .24)]))[kind]
    nx, nz = int((2 * x - .03) / (2 * r)), int((2 * z - .02) / (2 * r))
    for layer in range(2 if kind != "cabbage" else 1):
        for i in range(nx - layer):
            for j in range(nz - layer):
                if layer and rng.random() < .3: continue
                a = np.linspace(0, math.pi, 5); s = r * rng.uniform(.9, 1.08); ball = place(lathe([(s * math.sin(q) + 1e-4, -s * math.cos(q) * .93) for q in a], 7, "tarp", tint=tuple(v * rng.uniform(.8, 1.1) for v in colors[int(rng.integers(0, len(colors)))])), 0, 0, 0, rng.uniform(0, 360), rng.uniform(0, 360))
                p.append(place(ball, (i - (nx - layer - 1) / 2) * 2 * r + rng.normal(0, .004), h - .035 + layer * r * 1.35 + rng.normal(0, .005), (j - (nz - layer - 1) / 2) * 2 * r + rng.normal(0, .004)))
    if kind != "cabbage": p.append(box(-x + .01, x - .01, .06, h - .06, -z + .01, z - .01, "paint", skip="y", tint=(.03, .02, .01)))
    return merge(p, name="produce")


def tote(tint=srgb(.10, .20, .42)) -> Chunk:
    """Stackable plastic box, 0.46 x 0.63 m and 0.42 m high, with a rim, ribs and grips."""
    x, z, h, p, kw = .205, .29, .42, [], dict(tint=tint)
    wall = lambda s, a, b, f: quad([(-a, .0, s * b), (a, .0, s * b), (a * f, h, s * b * f), (-a * f, h, s * b * f)][::s], "paint", **kw)
    f = 1.08; p += [wall(1, x, z, f), wall(-1, x, z, f), place(wall(1, z, x, f), yaw=90), place(wall(-1, z, x, f), yaw=90), quad([(-x, .012, z), (x, .012, z), (x, .012, -z), (-x, .012, -z)], "paint", tint=tuple(v * .5 for v in tint))]
    for s in (-1, 1): p += [quad([tuple(np.array(v) * [.965, 1, .965]) for v in c.pos], "paint", tint=tuple(v * .55 for v in tint)) for c in []]
    inner = merge([wall(1, x, z, f), wall(-1, x, z, f), place(wall(1, z, x, f), yaw=90), place(wall(-1, z, x, f), yaw=90)]); inner.pos *= [.97, 1, .97]; inner.tri = inner.tri[:, ::-1]; inner.nor = -inner.nor; inner.color[:, :3] *= .55; p.append(inner)
    X, Z = x * f, z * f
    p += [box(-X - .02, X + .02, h - .03, h, s * Z - .008, s * Z + .02 if s > 0 else s * Z + .008, "paint", bevel=.004, **kw) if s > 0 else box(-X - .02, X + .02, h - .03, h, -Z - .02, -Z + .008, "paint", bevel=.004, **kw) for s in (-1, 1)] + [box(min(s * X - .008 * s, s * X + .02 * s), max(s * X - .008 * s, s * X + .02 * s), h - .03, h, -Z, Z, "paint", bevel=.004, **kw) for s in (-1, 1)]
    for s in (-1, 1):
        p += [beam((a, .03, s * (z + .006)), (a * 1.05, h - .03, s * (Z + .002)), .012, .014, up=(0, 0, 1), **kw) for a in np.linspace(-x * .9, x * .9, 5)] + [beam((s * (x + .006), .03, a), (s * (X + .002), h - .03, a * 1.05), .012, .014, up=(1, 0, 0), **kw) for a in np.linspace(-z * .92, z * .92, 7)]
        p += [box(-.075, .075, h - .115, h - .075, min(s * (Z + .012), s * (Z - .02)), max(s * (Z + .012), s * (Z - .02)), "paint", tint=(.015, .015, .018)), box(-.09, .09, h - .072, h - .06, min(s * (Z + .02), s * Z), max(s * (Z + .02), s * Z), "paint", **kw), box(-.05, .05, .12, .20, min(s * (z * 1.035), s * (z * 1.035 + .003)), max(s * (z * 1.035), s * (z * 1.035 + .003)), "paint", tint=srgb(.72, .71, .66))]
    return merge(p, name="tote")


def carton(w=.39, h=.34, d=.52, seed=0) -> Chunk:
    """Used cardboard box with tape, a lifted flap and soft corners."""
    rng = np.random.default_rng(seed); brown = tuple(v * rng.uniform(.9, 1.05) for v in srgb(.56, .43, .29)); x, z = w / 2, d / 2; n = 5; p = []
    for i, (a, b, sx, sz) in enumerate(((x, z, 1, 0), (x, z, -1, 0), (z, x, 0, 1), (z, x, 0, -1))):   # walls bulge a little
        u, v = np.meshgrid(np.linspace(-1, 1, n), np.linspace(0, 1, n)); out = rng.uniform(.004, .014) * (1 - u ** 2) * np.sin(v * math.pi); pts = np.stack([(a + out) * sx + b * u * -sz * 0 if sx else b * u, v * h, (a + out) * sz if sz else z * u], 2)
        c = sheet(pts, np.stack([u * (b if sx else a), -v * h], 2) / 1.5, "plaster", tint=brown)
        if c.nor[:, 0].mean() * sx + c.nor[:, 2].mean() * sz < 0: c.tri = c.tri[:, ::-1]; c.nor = -c.nor
        p.append(c)
    lift = float(rng.uniform(.004, .03)); p += [quad([(-x, h, z), (0, h + .002, z), (0, h + .002, -z), (-x, h, -z)], "plaster", tint=brown), quad([(0, h + lift, z), (x, h, z), (x, h, -z), (0, h + lift, -z)], "plaster", tint=tuple(v * 1.05 for v in brown)), quad([(0, h - .02, z), (0, h + lift, z), (0, h + lift, -z), (0, h - .02, -z)], "paint", tint=(.03, .025, .02))]
    tape = srgb(.66, .55, .36); p += [quad([(-.028, h + .004, z), (.006, h + .004, z), (.006, h + .004, -z), (-.028, h + .004, -z)], "paint", tint=tape)] + [quad([(-.026, h - .11, s * (z + .016)), (.026, h - .11, s * (z + .016)), (.026, h, s * (z + .004)), (-.026, h, s * (z + .004))][::s], "paint", tint=tape) for s in (-1, 1)]
    p += [box(x * .3, x * .8, h * .5, h * .74, z + .013, z + .0145, "paint", skip="xXyYz", tint=srgb(.78, .77, .72))]
    return merge(p, name="carton")


def shelving(w=2.35, h=2.31, d=.70, seed=0) -> Chunk:
    """Boltless rack: slotted angle posts, 3 cm boards on steel rails, braces. Boards at .60, 1.26, 1.72 and 2.25 m."""
    rng = np.random.default_rng(seed); p = []; x, z = w / 2, d / 2; steel = dict(tint=srgb(.22, .27, .31), under="rust", damage=.42)
    for sx in (-1, 1):
        for sz in (-1, 1): a, b = sx * x, sz * z; p += [box(min(a, a - sx * .045), max(a, a - sx * .045), 0, h, min(b, b - sz * .004), max(b, b - sz * .004), "paint", **steel), box(min(a, a - sx * .004), max(a, a - sx * .004), 0, h, min(b, b - sz * .045), max(b, b - sz * .045), "paint", **steel), box(a - sx * .025 - .045, a - sx * .025 + .045, 0, .006, b - sz * .025 - .045, b - sz * .025 + .045, "paint", **steel)] + [box(a - sx * .024 - .006, a - sx * .024 + .006, y, y + .022, b + sz * .0005 - .001, b + sz * .0005 + .001, "paint", tint=(.01, .01, .01)) for y in np.arange(.12, h, .16)]
        p += [beam((sx * (x - .003), .25, -z), (sx * (x - .003), 1.1, z), .004, .03, up=(1, 0, 0), **steel), beam((sx * (x - .003), 1.35, z), (sx * (x - .003), 2.15, -z), .004, .03, up=(1, 0, 0), **steel)]
    for y in (.14, .60, 1.26, 1.72, 2.25):
        p += [box(-x, x, y - .058, y - .004, min(s * z, s * (z - .022)), max(s * z, s * (z - .022)), "paint", bevel=.003, **steel) for s in (-1, 1)] + [box(min(s * x, s * (x - .022)), max(s * x, s * (x - .022)), y - .058, y - .004, -z, z, "paint", **steel) for s in (-1, 1)]
        n = 6; tone = rng.uniform(.8, 1.05); sag = lambda u: -.012 * (1 - u * u)
        for i in range(n):   # board with a visible edge, slightly bent by the load
            a, b = -1 + 2 * i / n, -1 + 2 * (i + 1) / n; f = lambda u, k, q: (u * (x - .012), y + sag(u) - k, q); zz = z - .006; k = dict(tint=(tone, tone * .92, tone * .82))
            p += [quad([f(a, 0, zz), f(b, 0, zz), f(b, 0, -zz), f(a, 0, -zz)], "planks", **k), quad([f(a, .03, -zz), f(b, .03, -zz), f(b, .03, zz), f(a, .03, zz)], "planks", tint=(tone * .7,) * 3), quad([f(a, .03, zz), f(b, .03, zz), f(b, 0, zz), f(a, 0, zz)], "planks", tint=(tone * 1.15, tone, tone * .8)), quad([f(b, .03, -zz), f(a, .03, -zz), f(a, 0, -zz), f(b, 0, -zz)], "planks", tint=(tone * 1.1, tone, tone * .8))]
    p += [beam((-x, .7, -z), (x, 1.7, -z), .003, .03, up=(0, 0, 1), **steel), beam((-x, 1.7, -z - .004), (x, .7, -z - .004), .003, .03, up=(0, 0, 1), **steel)]
    return merge(p, name="shelving")


def cone() -> Chunk:
    """Road cone, 0.7 m, scuffed, with a pale band."""
    n = 18; prof = [(.135, .035), (.115, .22), (.088, .40), (.058, .58), (.036, .70), (.018, .70)]; orange, pale = srgb(.74, .22, .06), srgb(.76, .74, .68); p = []
    for a, b, t in zip(prof, prof[1:], (orange, pale, orange, orange, orange)): p.append(place(lathe([a, b], n, "paint", tint=t), 0, 0, 0, 0, -90))
    p += [box(-.18, .18, 0, .03, -.18, .18, "paint", bevel=.008, tint=(.03, .03, .032)), place(lathe([(.155, .03), (.135, .045)], n, "paint", tint=orange), 0, 0, 0, 0, -90)]
    return merge(p, name="cone")


def barricade() -> Chunk:
    """Folding road barrier with striped boards, sand bags' worth of rust and a lamp."""
    p = []; steel = dict(tint=GALV, under="rust", damage=.5); red, white = srgb(.60, .09, .06), srgb(.76, .74, .69)
    for sx in (-.62, .62): p += [beam((sx, 0, sz * .24), (sx, 1.0, sz * .02), .035, .035, **steel) for sz in (-1, 1)] + [beam((sx, .32, -.17), (sx, .32, .17), .02, .025, **steel)]
    for y, lean in ((.80, .055), (.46, .13)):
        for s in (-1, 1):
            for k in range(10): a = -.75 + .15 * k; p.append(quad([(a, y - .1, s * (lean + .045)), (a + .15, y - .1, s * (lean + .045)), (a + .15 + (0 if k == 9 else .06), y + .1, s * (lean + .005)), (a + (0 if k == 0 else .06), y + .1, s * (lean + .005))][::s], "paint", tint=red if k % 2 else white, under="rust", damage=.16))
            p.append(quad([(-.75, y - .1, s * (lean + .032)), (.75, y - .1, s * (lean + .032)), (.75, y + .1, s * (lean - .008)), (-.75, y + .1, s * (lean - .008))][::-s], "planks", tint=(.6, .55, .48)))
    p += [tube([(.5, 1.0, 0), (.5, 1.06, 0)], .03, 8, tint=DARK), place(lathe([(.07, 1.06), (.075, 1.12), (.06, 1.19), (.001, 1.215)], 12, "paint", tint=srgb(.78, .42, .05)), .5, 0, 0, 0, -90)]
    return merge(p, name="barricade")


def manhole_lid() -> Chunk:
    """Cast iron lid lying beside its hole."""
    lid = [lathe([(.40, 0), (.40, .045), (.385, .055)], 28, "rust", 3, tint=(.6, .55, .5)), ring(.001, .385, .055, 1, 28, "tread", tint=(.42, .36, .32))]
    return place(merge(lid, name="lid"), 0, 0, 0, 0, -90)


def reels(count=3) -> list[Chunk]:
    """Coils of steel strip in a timber cradle, axes along X: rounded shoulders, wound layers on the faces, straps."""
    rng = np.random.default_rng(4); p = []; r, n = .62, 60
    for k in range(count):
        half, c = .4, []; turn = rng.uniform(0, 360); kw = dict(tint=srgb(.40, .41, .43), under="rust", damage=float(rng.uniform(.34, .5)))
        c += [lathe([(r, half - .02), (r, -half + .02)], n, "paint", 2, tile=2.0, **kw)] + [lathe([(r - .006, s * half), (r, s * (half - .02))][::s], n, "paint", 2, **kw) for s in (-1, 1)]
        for s in (-1, 1):   # the strip ends lie a little in or out, turn by turn
            edges = np.linspace(.30, r - .006, 15); depth = rng.normal(0, .005, 15); prof = []
            for a, b, o in zip(edges, edges[1:], depth): prof += [(a + .001, s * (half + o)), (b - .002, s * (half + o))]
            face = lathe(prof[::s], 44, "paint", 3, tile=2.0, tint=srgb(.33, .33, .34), under="rust", damage=.52); face.nor = face.nor * [.35, .35, 1]; face.nor /= np.linalg.norm(face.nor, axis=1, keepdims=True); c.append(face)
        c.append(lathe([(.30, -half), (.30, half)], 28, "paint", tint=(.05, .045, .04)))
        for z in (-.2, .2): c.append(lathe([(r + .003, z + .016), (r + .003, z - .016)], n, "paint", tint=srgb(.16, .17, .19)))
        c += [place(box(-.02, .02, r + .003, r + .014, z - .025, z + .025, "paint", tint=GALV, under="rust", damage=.4), roll=a) for z, a in ((-.2, 20), (.2, 12))]
        c.append(place(box(-.09, .09, r + .004, r + .005, -.12, .08, "paint", skip="xXzZy", tint=srgb(.74, .72, .62)), roll=48))
        p.append(place(place(merge(c), roll=turn * 0), (k - (count - 1) / 2) * 1.05, r + .12, 0, 90))
    w = count * .55; p += [box(-w, w, 0, .14, z - .09, z + .09, "planks", tint=(.7, .62, .52)) for z in (-.4, .4)] + [place(box(-w, w, -.07, .07, -.07, .07, "planks", tint=(.62, .55, .46)), 0, .2, z, 0, 45) for z in (-.42, .42)]
    return [merge(p, name="reels")]
