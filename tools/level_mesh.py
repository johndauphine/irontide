"""Geometry helpers of the level builder: chunks with material layers, simple solids and lightmap charts."""
from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np

from level_textures import ARCH, ARCH_INDEX

TILE = {row[0]: row[4] for row in ARCH}
#: Shading flags per vertex (vertex attribute `layer`, fourth byte).
PLAIN, GLASS, TWO_TONE, FOLIAGE = 0, 1, 2, 3


@dataclass
class Chunk:
    """Triangles that share one lightmap treatment.

    light: None for probe light, ("front", origin yaw) for one chart in the wall plane, ("box",) for up to six charts.
    """
    pos: np.ndarray; nor: np.ndarray; uv: np.ndarray; tri: np.ndarray
    layer: np.ndarray          # n x 2: base layer and the layer under it
    color: np.ndarray          # n x 4: tint and damage, 0..1
    flag: np.ndarray           # n
    light: tuple | None = None
    density: float = 9.0
    shadow: bool = True
    name: str = ""
    uv1: np.ndarray | None = None
    bake: np.ndarray | None = None  # triangles that own their lightmap texels
    charts: list | None = None


def make(pos, nor, uv, tri, layer="concrete", under=None, tint=(1, 1, 1), damage=0.0, flag=PLAIN, **kw) -> Chunk:
    n = len(pos); a = ARCH_INDEX[layer] if isinstance(layer, str) else layer; b = a if under is None else ARCH_INDEX[under]
    return Chunk(np.asarray(pos, "f8"), np.asarray(nor, "f8"), np.asarray(uv, "f8"), np.asarray(tri, "i8").reshape(-1, 3), np.tile([a, b], (n, 1)),
                 np.tile([*tint, damage], (n, 1)).astype("f8"), np.full(n, flag), **kw)


def merge(chunks: list, **kw) -> Chunk:
    """Join chunks. Lighting settings come from the first one unless given."""
    offsets = np.cumsum([0] + [len(c.pos) for c in chunks]); first = chunks[0]
    data = {k: np.concatenate([getattr(c, k) for c in chunks]) for k in ("pos", "nor", "uv", "layer", "color", "flag")}
    base = dict(light=first.light, density=first.density, shadow=first.shadow, name=first.name) | kw
    return Chunk(tri=np.concatenate([c.tri + o for c, o in zip(chunks, offsets)]), **data, **base)


def rotation(yaw=0.0, pitch=0.0, roll=0.0) -> np.ndarray:
    """Three.js matrix for Euler order YXZ, in degrees."""
    y, x, z = np.radians([yaw, pitch, roll]); cy, sy, cx, sx, cz, sz = math.cos(y), math.sin(y), math.cos(x), math.sin(x), math.cos(z), math.sin(z)
    ry = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]]); rx = np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]]); rz = np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]])
    return ry @ rx @ rz


def place(c: Chunk, x=0.0, y=0.0, z=0.0, yaw=0.0, pitch=0.0, roll=0.0, scale=1.0) -> Chunk:
    """Move a chunk in place and return it."""
    m = rotation(yaw, pitch, roll); c.pos = c.pos * scale @ m.T + [x, y, z]; c.nor = c.nor @ m.T
    return c


def quad(corners, layer="concrete", tile=None, **kw) -> Chunk:
    """Flat quad from four corners, counter-clockwise from the front. UVs are in metres / tile."""
    p = np.asarray(corners, "f8"); e1, e2 = p[1] - p[0], p[3] - p[0]; n = np.cross(e1, e2); n /= max(np.linalg.norm(n), 1e-9)
    t = tile or TILE.get(layer, 2.0); u = e1 / max(np.linalg.norm(e1), 1e-9); v = np.cross(n, u)
    # World anchored UVs, so neighbouring quads continue the pattern.
    uv = np.stack([p @ u, -(p @ v)], 1) / t
    return make(p, np.tile(n, (4, 1)), uv - np.floor(uv.min(0)), [[0, 1, 2], [0, 2, 3]], layer, **kw)


def box(x0, x1, y0, y1, z0, z1, layer="concrete", skip="", tile=None, bevel=0.0, **kw) -> Chunk:
    """Axis-aligned box. `skip` names faces to leave out: x X y Y z Z (lower case is the negative side)."""
    faces = {"x": [(x0, y0, z0), (x0, y0, z1), (x0, y1, z1), (x0, y1, z0)], "X": [(x1, y0, z1), (x1, y0, z0), (x1, y1, z0), (x1, y1, z1)],
             "y": [(x0, y0, z0), (x1, y0, z0), (x1, y0, z1), (x0, y0, z1)], "Y": [(x0, y1, z1), (x1, y1, z1), (x1, y1, z0), (x0, y1, z0)],
             "z": [(x1, y0, z0), (x0, y0, z0), (x0, y1, z0), (x1, y1, z0)], "Z": [(x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]}
    parts = [quad(c, layer, tile) for k, c in faces.items() if k not in skip]
    if bevel:
        # Narrow 45 degree strips along the upper edges catch the light like a real worn edge.
        b = bevel
        parts = [quad(c, layer, tile) for k, c in dict(
            x=[(x0, y0, z0 + b), (x0, y0, z1 - b), (x0, y1 - b, z1 - b), (x0, y1 - b, z0 + b)], X=[(x1, y0, z1 - b), (x1, y0, z0 + b), (x1, y1 - b, z0 + b), (x1, y1 - b, z1 - b)],
            z=[(x1 - b, y0, z0), (x0 + b, y0, z0), (x0 + b, y1 - b, z0), (x1 - b, y1 - b, z0)], Z=[(x0 + b, y0, z1), (x1 - b, y0, z1), (x1 - b, y1 - b, z1), (x0 + b, y1 - b, z1)],
            Y=[(x0 + b, y1, z1 - b), (x1 - b, y1, z1 - b), (x1 - b, y1, z0 + b), (x0 + b, y1, z0 + b)], a=[(x0, y1 - b, z0 + b), (x0, y1 - b, z1 - b), (x0 + b, y1, z1 - b), (x0 + b, y1, z0 + b)],
            b=[(x1, y1 - b, z1 - b), (x1, y1 - b, z0 + b), (x1 - b, y1, z0 + b), (x1 - b, y1, z1 - b)], c=[(x1 - b, y1 - b, z0), (x0 + b, y1 - b, z0), (x0 + b, y1, z0 + b), (x1 - b, y1, z0 + b)],
            d=[(x0 + b, y1 - b, z1), (x1 - b, y1 - b, z1), (x1 - b, y1, z1 - b), (x0 + b, y1, z1 - b)], e=[(x0, y0, z1 - b), (x0 + b, y0, z1), (x0 + b, y1 - b, z1), (x0, y1 - b, z1 - b)],
            f=[(x1 - b, y0, z1), (x1, y0, z1 - b), (x1, y1 - b, z1 - b), (x1 - b, y1 - b, z1)], g=[(x1, y0, z0 + b), (x1 - b, y0, z0), (x1 - b, y1 - b, z0), (x1, y1 - b, z0 + b)],
            h=[(x0 + b, y0, z0), (x0, y0, z0 + b), (x0, y1 - b, z0 + b), (x0 + b, y1 - b, z0)]).items() if k not in skip]
    c = merge(parts); paint(c, layer, **kw)
    return c


def paint(c: Chunk, layer=None, under=None, tint=None, damage=None, flag=None, light="keep", density=None, shadow=None, name=None) -> Chunk:
    """Change material settings of a whole chunk."""
    if layer is not None: c.layer[:, 0] = c.layer[:, 1] = ARCH_INDEX[layer]
    if under is not None: c.layer[:, 1] = ARCH_INDEX[under]
    if tint is not None: c.color[:, :3] = tint
    if damage is not None: c.color[:, 3] = damage
    if flag is not None: c.flag[:] = flag
    if light != "keep": c.light = light
    if density is not None: c.density = density
    if shadow is not None: c.shadow = shadow
    if name is not None: c.name = name
    return c


def beam(a, b, w, h=None, layer="paint", up=(0, 1, 0), caps=True, **kw) -> Chunk:
    """Square bar between two points; `w` across and `h` along `up`."""
    a, b = np.asarray(a, "f8"), np.asarray(b, "f8"); h = h or w; d = b - a; length = np.linalg.norm(d); d = d / length
    up = np.asarray(up, "f8"); side = np.cross(d, up)
    if np.linalg.norm(side) < 1e-3: side = np.cross(d, [1, 0, 0])
    side /= np.linalg.norm(side); top = np.cross(side, d)
    c = box(-w / 2, w / 2, -h / 2, h / 2, 0, length, layer, skip="" if caps else "zZ", **kw); m = np.stack([side, top, d], 1)
    if np.linalg.det(m) < 0: m[:, 0] *= -1
    c.pos = c.pos @ m.T + a; c.nor = c.nor @ m.T
    return c


def profile(a, b, w, h, t=0.02, layer="paint", up=(0, 1, 0), **kw) -> Chunk:
    """I-beam between two points: two flanges and a web."""
    a, b = np.asarray(a, "f8"), np.asarray(b, "f8"); d = (b - a) / np.linalg.norm(b - a); up = np.asarray(up, "f8"); side = np.cross(d, up); side /= np.linalg.norm(side); top = np.cross(side, d)
    return merge([beam(a + top * (h - t) / 2, b + top * (h - t) / 2, w, t, layer, up, **kw), beam(a - top * (h - t) / 2, b - top * (h - t) / 2, w, t, layer, up, **kw), beam(a, b, t, h - 2 * t, layer, up, caps=False, **kw)])


def tube(points, r, sides=8, layer="paint", caps=False, tile=None, **kw) -> Chunk:
    """Round pipe or cable through points."""
    p = np.asarray(points, "f8"); rings, nors, uvs, tris = [], [], [], []; run = 0.0; t = tile or TILE.get(layer, 2.0); last = None
    for i, q in enumerate(p):
        d = p[min(i + 1, len(p) - 1)] - p[max(i - 1, 0)]; d /= np.linalg.norm(d)
        s = np.cross(d, [0, 1, 0]) if last is None else last - d * (last @ d)
        if np.linalg.norm(s) < 1e-3: s = np.cross(d, [1, 0, 0])
        s /= np.linalg.norm(s); last = s; u = np.cross(d, s)
        if i: run += np.linalg.norm(q - p[i - 1])
        for k in range(sides + 1):
            a = 2 * math.pi * k / sides; n = s * math.cos(a) + u * math.sin(a); rings.append(q + n * r); nors.append(n); uvs.append((k / sides * max(2 * math.pi * r, 0.25) / t, run / t))
    w = sides + 1
    for i in range(len(p) - 1):
        for k in range(sides):
            a, b = i * w + k, i * w + k + 1; tris += [[a, b, b + w], [a, b + w, a + w]]
    c = make(rings, nors, uvs, tris, layer, **kw)
    if caps:
        for end, sign in ((0, -1), (len(p) - 1, 1)):
            d = (p[1] - p[0]) if end == 0 else (p[-1] - p[-2]); d = d / np.linalg.norm(d) * sign; ring = np.asarray(rings[end * w:end * w + sides]); m = len(ring)
            fan = [[0, k, k + 1] if sign > 0 else [0, k + 1, k] for k in range(1, m - 1)]; c = merge([c, make(ring, np.tile(d, (m, 1)), (ring - p[end])[:, [0, 2]] / t, fan, layer, **kw)])
    return c


def panel(origin, u, v, width, height, holes=(), depth=0.0, layer="plaster", tile=None, reveal=None, **kw) -> Chunk | None:
    """Wall rectangle with rectangular holes. `u` and `v` are unit vectors, `u` x `v` points to the viewer.

    Holes are (u0, u1, v0, v1). With `depth`, the hole edges get reveals that go back into the wall.
    """
    origin, u, v = (np.asarray(a, "f8") for a in (origin, u, v)); n = np.cross(u, v)
    us = sorted({0.0, width, *(min(max(h[i], 0), width) for h in holes for i in (0, 1))}); vs = sorted({0.0, height, *(min(max(h[i], 0), height) for h in holes for i in (2, 3))}); parts = []
    for a, b in zip(us, us[1:]):
        run = None
        for c, d in [*zip(vs, vs[1:]), (None, None)]:
            solid = c is not None and not any(h[0] < (a + b) / 2 < h[1] and h[2] < (c + d) / 2 < h[3] for h in holes)
            if solid: run = (run[0], d) if run else (c, d)
            elif run:
                parts.append(quad([origin + u * a + v * run[0], origin + u * b + v * run[0], origin + u * b + v * run[1], origin + u * a + v * run[1]], layer, tile)); run = None
    if depth:
        for h in holes:
            a, b, c, d = h; at = lambda s, t, k: origin + u * s + v * t - n * k * depth
            edges = [((a, c), (a, d)), ((a, d), (b, d)), ((b, d), (b, c))] + ([((b, c), (a, c))] if c > 0.01 else [])
            for (s0, t0), (s1, t1) in edges: parts.append(quad([at(s0, t0, 1), at(s0, t0, 0), at(s1, t1, 0), at(s1, t1, 1)][::-1], reveal or layer, tile))
    if not parts: return None
    c = merge(parts); paint(c, None, **kw)
    return c


def corrugated(length, height, pitch=0.278, depth=0.036, layer="paint", **kw) -> Chunk:
    """Trapezoid sheet in the XY plane, facing +Z, centred on X, with its outer ridges at z = 0."""
    count = max(1, round(length / pitch)); step = length / count; shape = [(0.0, 0.0), (0.27, 0.0), (0.5, -depth), (0.77, -depth), (1.0, 0.0)]; parts = []
    for i in range(count):
        for (a, za), (b, zb) in zip(shape, shape[1:]):
            x0, x1 = -length / 2 + (i + a) * step, -length / 2 + (i + b) * step; parts.append([(x0, 0, za), (x1, 0, zb), (x1, height, zb), (x0, height, za)])
    p = np.array(parts); n = np.cross(p[:, 1] - p[:, 0], p[:, 3] - p[:, 0]); n /= np.linalg.norm(n, axis=1, keepdims=True); k = len(p); t = TILE[layer]
    pos = p.reshape(-1, 3); return make(pos, np.repeat(n, 4, 0), np.stack([pos[:, 0] / t, -pos[:, 1] / t], 1), (np.arange(k)[:, None, None] * 4 + np.array([[0, 1, 2], [0, 2, 3]])).reshape(-1, 3), layer, **kw)


# ---------------------------------------------------------------- lightmap charts

AXES = [np.array(a, "f8") for a in ((1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1))]


def explode(c: Chunk, side: np.ndarray) -> tuple[Chunk, np.ndarray]:
    """Give each triangle group its own vertices, so that a vertex never serves two charts."""
    key = np.stack([c.tri.ravel(), np.repeat(side, 3)], 1); unique, inverse = np.unique(key, axis=0, return_inverse=True); v = unique[:, 0]
    for k in ("pos", "nor", "uv", "layer", "color", "flag"): setattr(c, k, getattr(c, k)[v])
    c.tri = inverse.reshape(-1, 3)
    return c, unique[:, 1]


def chart(c: Chunk) -> None:
    """Split a chunk into planar charts. Fills c.charts with [corner, u, v, width, height, vertex mask, direction]."""
    a, b, d = c.pos[c.tri[:, 0]], c.pos[c.tri[:, 1]], c.pos[c.tri[:, 2]]; n = np.cross(b - a, d - a); area = np.linalg.norm(n, axis=1); n = n / np.maximum(area, 1e-12)[:, None]
    if c.light[0] == "front":
        m = rotation(c.light[1]); axes = [m[:, 2]]; ups = [np.array([0.0, 1, 0])]; side = np.zeros(len(c.tri), int); facing = n @ axes[0] > 0.55
    elif c.light[0] == "plane":
        axes = [np.asarray(c.light[1], "f8")]; up = np.array([0, 0, -1.0]) if abs(axes[0][1]) > 0.9 else np.array([0, 1.0, 0]); up = up - axes[0] * (up @ axes[0]); ups = [up / np.linalg.norm(up)]
        side = np.zeros(len(c.tri), int); facing = n @ axes[0] > 0.3
    else:
        m = rotation(c.light[1] if len(c.light) > 1 else 0); axes = [m @ x for x in AXES]; side = np.argmax(n @ np.array(axes).T, axis=1); facing = np.ones(len(c.tri), bool)
        ups = [np.array([0.0, 1, 0]) if abs(x[1]) < 0.9 else m @ np.array([0, 0, -1.0]) for x in axes]
    c, vside = explode(c, side); c.charts = []; c.uv1 = np.zeros((len(c.pos), 2))
    for s in np.unique(side):
        axis, up = axes[s], ups[s]; right = np.cross(up, axis); mask = vside == s; p = c.pos[mask]; u, v = p @ right, p @ up
        c.charts.append(dict(axis=axis, right=right, up=up, u0=u.min(), v0=v.min(), w=max(np.ptp(u), 0.02), h=max(np.ptp(v), 0.02), mask=mask, depth=float((p @ axis).max())))
    # A triangle bakes only when nothing of the same chunk covers it in its chart direction.
    c.bake = facing & (area > 1e-8)
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    tree = BVHTree.FromPolygons(c.pos.tolist(), c.tri.tolist())
    centers = (c.pos[c.tri[:, 0]] + c.pos[c.tri[:, 1]] + c.pos[c.tri[:, 2]]) / 3
    for i in np.nonzero(c.bake)[0]:
        axis = axes[side[i]]
        if tree.ray_cast(Vector(centers[i] + axis * 0.004), Vector(axis), 0.4 if c.light[0] == "box" else 1.2)[0] is not None: c.bake[i] = False


def pack(charts: list[tuple], size: int, pad: int = 2) -> list[tuple[int, int]]:
    """Skyline packing of (width, height) texel rectangles into one square page."""
    order = sorted(range(len(charts)), key=lambda i: (-charts[i][1], -charts[i][0])); sky = [(0, 0, size)]; out = [None] * len(charts)
    for i in order:
        w, h = charts[i][0] + pad, charts[i][1] + pad; best = None
        for k in range(len(sky)):
            x = sky[k][0]
            if x + w > size: break
            y, m, left = 0, k, w
            while left > 0: y = max(y, sky[m][1]); left -= sky[m][2] if m > k else sky[m][2]; m += 1
            if y + h <= size and (best is None or (y + h, x) < best[:2]): best = (y + h, x, y, k)
        if best is None: raise OverflowError(f"lightmap page {size} is full at chart {len([o for o in out if o])} of {len(charts)}")
        top, x, y, k = best; out[i] = (x, y); new = [(x, top, w)]; end = x + w; rest = []
        for sx, sy, sw in sky:
            if sx + sw <= x or sx >= end: rest.append((sx, sy, sw)); continue
            if sx < x: rest.append((sx, sy, x - sx))
            if sx + sw > end: rest.append((end, sy, sx + sw - end))
        sky = sorted(rest + new); joined = [sky[0]]
        for s in sky[1:]:
            if s[1] == joined[-1][1]: joined[-1] = (joined[-1][0], s[1], joined[-1][2] + s[2])
            else: joined.append(s)
        sky = joined
    return out
