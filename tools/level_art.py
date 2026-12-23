"""Joins layout, parts, props, plants and decals into the runtime geometry and the bake scene."""
from __future__ import annotations

import json
import logging
import math
import pickle
from pathlib import Path

import bpy  # noqa: F401  (makes mathutils importable)
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from PIL import Image

import level_dressing as dressing
import level_ground
import level_kit as kit
import level_layout as layout
import level_mesh as mesh
import level_parts as parts
import level_sets as sets
from level_textures import noise

LOG = logging.getLogger("level.art")
WORK = Path("/tmp/level")
PAGE = 2048
GROUND = (-60.0, 60.0, -44.0, 45.0)  # x0, x1, z0, z1 of the detailed ground


def structures(lay) -> tuple[list, list]:
    """All fixed architecture, and the transparent hall panes."""
    out, glass = [], []
    for f in lay.facades:
        out.append(parts.facade(f))
        if f.style == "hall" and (panes := parts.hall_glass(f)): glass.append(panes)
    for c in lay.containers: out += parts.container(c)
    out += parts.lined_gates()
    single = dict(roof=parts.roof, hall_shell=parts.hall_shell, annex_shell=parts.annex_shell, mezzanine=parts.mezzanine, stairs=parts.stairs, bridge=parts.bridge, yardwall=parts.yardwall, dock=parts.dock,
                  stall=parts.stall, awning=parts.awning, pennants=parts.pennants, laundry=parts.laundry, ladder=parts.ladder, pipebridge=parts.pipebridge)
    for kind, kw in lay.parts:
        if kind in single: out += single[kind](**kw)
        elif kind == "set": out += sets.build(**kw)
        elif kind == "fence": fence(lay, **kw)
        elif kind == "escape": escape(lay, **kw)
    out += parts.pavement(-75, -6.5, -25, -22.4, -22.4) + parts.pavement(-6.5, 75, -25, -22.4, -22.4) + parts.pavement(-75, 75, -16, -14, -16)
    out += [parts.cable(a, b, s) for a, b, s in lay.cables] + parts.skyline()
    # Street beyond the road blocks.
    out += parts.block(-75, -46.2, -40, -25, 13, "plaster", (.86, .76, .62), "Z") + parts.block(46.2, 76, -40, -25, 15, "plaster", (.74, .60, .50), "Z") + parts.block(-75, -46, -14, -1, 9, "brick", (.8, .74, .68), "z") + parts.block(46.2, 76, -14, -3, 10, "brick", (.8, .74, .68), "z")
    return out, glass


def fence(lay, x0, z0, x1, z1) -> None:
    n = round(math.hypot(x1 - x0, z1 - z0) / 1.93); yaw = -math.degrees(math.atan2(z1 - z0, x1 - x0))
    for i in range(n + 1):
        t = i / n; x, z = x0 + (x1 - x0) * t, z0 + (z1 - z0) * t; lay.prop("fence_post", x, z, yaw, 1.26)
        if i < n: lay.prop("fence_panel", x + (x1 - x0) / n / 2, z + (z1 - z0) / n / 2, yaw + dressing.RNG.normal(0, .6), 1.24)


def escape(lay, x, z, storeys) -> None:
    for k in range(1, storeys): 
        y = 3.0 * k + .1; lay.prop("escape_platform", x, z - .74, 180, y - .28); lay.prop("escape_rail", x, z - .72, 180, y + .55)
        if k < storeys - 1: lay.prop("escape_stairs", x, z - .8, 180, y + 1.62)
    lay.prop("escape_ladder", x + 1.9, z - 1.2, 180, 3.6, scale=.8)


# ---------------------------------------------------------------- ground

def ground_control() -> np.ndarray:
    """Weights per ground texel: concrete slab, gravel, puddle. 8 texels per metre."""
    x0, x1, z0, z1 = GROUND; w, h = int((x1 - x0) * 8), int((z1 - z0) * 8); zz, xx = np.mgrid[0:h, 0:w]; x, z = x0 + (xx + .5) / 8, z0 + (zz + .5) / 8
    tile = lambda n, scale: n[(z * 512 / scale).astype(int) % 512, (x * 512 / scale).astype(int) % 512]
    big, mid, fine = tile(noise(512, 4, 301), 38), tile(noise(512, 6, 302), 13), tile(noise(512, 10, 303), 4.1); ragged = (big - .5) * 2.4 + (mid - .5) * 1.6 + (fine - .5) * .7
    def rect(a, b, c, d, soft=1.0, rag=1.0): return np.clip(np.minimum(np.minimum(x - a, b - x), np.minimum(z - c, d - z)) / soft + .5 + ragged * rag, 0, 1)
    slab = np.maximum.reduce([rect(-18.2, 24.2, -14.2, 10.2, .1, 0), rect(-14, 26, 9, 14.2, .25, .12), rect(23.5, 34.5, -14, 11, .3, .25), rect(-60, 60, 39.5, 46, .3, .1), rect(-60, 60, -36, -30.5, .4, .3), rect(-32, -25, -14, 8, .4, .4), rect(8.0, 16, -31, -24, .3, .2), rect(-11, -6, -31, -24, .3, .2)])
    slab = np.maximum(slab, rect(-30, -8, 16.5, 22.5, .3, .5) * .9)
    gravel = np.maximum.reduce([rect(-60, -39.5, 8, 60, 2.2, 1.2), rect(-60, 60, 30.4, 39.8, 1.4, .9), rect(40.5, 60, 9, 60, 2.0, 1.1), np.clip((big - .74) * 7 + (fine - .5), 0, 1) * (z > 13.5), rect(-60, 60, -44, -34.4, .3, .4)])
    inside = (x > -18) & (x < 24) & (z > -14) & (z < 10); gravel = np.where(inside, np.clip((fine - .80) * 3, 0, 1) * .35, gravel); slab = np.where(gravel > .5, slab * (1 - gravel), slab)
    pool = np.zeros_like(x); rng = np.random.default_rng(5)
    for px, pz, r in ((-34.5, -20.6, 2.6), (-30.8, -16.9, 1.4), (-6.0, -17.6, 1.9), (3.5, -21.0, 1.5), (16.5, -21.7, 2.2), (30.5, -17.4, 2.0), (-23.0, 6.0, 2.0), (-20.6, -7.6, 1.6), (27.4, 6.6, 2.3), (31.3, -2.2, 1.5), (-37.2, 15.4, 3.0), (-30.0, 14.4, 1.7), (-15.6, 17.0, 1.9), (-8.6, 14.9, 1.5), (-15.8, 26.0, 2.2), (1.6, 19.6, 1.4), (9.4, 14.9, 2.2), (20.8, 19.6, 2.0), (28.2, 25.2, 2.5), (37.0, 16.4, 2.4), (17.0, 23.6, 1.6), (-9.0, 29.8, 1.8), (-2.0, -33.2, 1.6), (22.0, -32.8, 1.8), (-29, -33, 1.6), (4.6, 7.0, 1.2), (-13.6, 3.6, 1.1)):
        d = np.hypot((x - px) / r, (z - pz) / (r * rng.uniform(.5, .8))); pool = np.maximum(pool, np.clip((1.05 - d + ragged * .34) * 1.5, 0, 1))
    pool = np.maximum(pool, np.clip((mid - .82) * 5, 0, 1) * .5 * ~inside)
    return np.stack([slab, gravel, pool], 2).astype("f4")


def ground(control: np.ndarray, lay) -> mesh.Chunk:
    """Grid of 1 m, sunk under the puddles, without the cells that buildings hide."""
    x0, x1, z0, z1 = GROUND; nx, nz = int(x1 - x0), int(z1 - z0); xs, zs = np.linspace(x0, x1, nx + 1), np.linspace(z0, z1, nz + 1); zz, xx = np.meshgrid(zs, xs, indexing="ij")
    c = control[np.clip(((zz - z0) * 8).astype(int), 0, control.shape[0] - 1), np.clip(((xx - x0) * 8).astype(int), 0, control.shape[1] - 1)]; rng = np.random.default_rng(6)
    inside = (xx > -19) & (xx < 25) & (zz > -15) & (zz < 11); y = -.045 * c[..., 2] + rng.normal(0, .006, xx.shape) * ~inside - .012 * c[..., 1]; y[inside] = 0
    y = np.where(zz > 44.6, -.12, y); pos = np.stack([xx, y, zz], 2).reshape(-1, 3); idx = np.arange((nx + 1) * (nz + 1)).reshape(nz + 1, nx + 1); a, b, d, e = idx[:-1, :-1].ravel(), idx[:-1, 1:].ravel(), idx[1:, :-1].ravel(), idx[1:, 1:].ravel()
    hidden = np.zeros(nx * nz, bool); cx, cz = xx[:-1, :-1].ravel() + .5, zz[:-1, :-1].ravel() + .5
    for s in lay.solids:
        if s.yaw == 0 and s.y == 0 and s.h > 2.5 and not s.clip and s.surface in ("brick", "plaster"): hidden |= (abs(cx - s.x) < s.w / 2 - .6) & (abs(cz - s.z) < s.d / 2 - .6)
    hidden |= (cz > -24.6) & (cz < -23.4) | (cz > -14.7) & (cz < -14.3)  # the row under the curb stays, or the sky shows between the stones
    keep = ~hidden; tri = np.concatenate([np.stack([a, d, e], 1)[keep], np.stack([a, e, b], 1)[keep]]); c = mesh.make(pos, np.tile([0, 1.0, 0], (len(pos), 1)), pos[:, [0, 2]], tri, "asphalt", light=("plane", (0, 1, 0)), density=11.5, name="ground")
    return c


# ---------------------------------------------------------------- light charts

def assign_charts(chunks: list) -> None:
    """Pack all charts into one page. The density is scaled so that the page is well used."""
    owners = []
    for c in chunks:
        if c.light: mesh.chart(c); owners += [(c, ch) for ch in c.charts]
    low, high, best = .3, 1.6, None
    for _ in range(9):
        k = (low + high) / 2; sizes = [(max(3, math.ceil(ch["w"] * c.density * k) + 1), max(3, math.ceil(ch["h"] * c.density * k) + 1)) for c, ch in owners]
        try: spots = mesh.pack(sizes, PAGE); best = (k, sizes, spots); low = k
        except (OverflowError, IndexError): high = k
    k, sizes, spots = best
    for (c, ch), (w, h), (x, y) in zip(owners, sizes, spots):
        ch["cell"] = (x + 1, y + 1, w, h); p = c.pos[ch["mask"]]; c.uv1[ch["mask"]] = chart_uv(ch, p)
    LOG.info("lightmap: %d charts, density x %.2f (ground %.1f texels per metre), %.0f%% used", len(owners), k, 11.5 * k, 100 * sum(w * h for w, h in sizes) / PAGE ** 2)


def chart_uv(ch: dict, p: np.ndarray) -> np.ndarray:
    """Lightmap coordinates of world points on a chart; row 0 is the top of the image."""
    x, y, w, h = ch["cell"]; u = np.clip((p @ ch["right"] - ch["u0"]) / ch["w"], 0, 1); v = np.clip((p @ ch["up"] - ch["v0"]) / ch["h"], 0, 1)
    return np.stack([(x + .5 + u * (w - 1)) / PAGE, (y + h - .5 - v * (h - 1)) / PAGE], 1)


# ---------------------------------------------------------------- decals

def decal_mesh(lay, chunks: list, table: dict) -> mesh.Chunk:
    """All decals as one mesh. Each quad borrows the lightmap chart of the surface under it."""
    pos, tri, owner = [], [], []; offset = 0; lit = [c for c in chunks if c.charts]
    for i, c in enumerate(lit): pos.append(c.pos); tri.append(c.tri + offset); owner += [i] * len(c.tri); offset += len(c.pos)
    pos, tri = np.concatenate(pos), np.concatenate(tri); tree = BVHTree.FromPolygons(pos.tolist(), tri.tolist()); out = []; missing = 0
    for d in lay.decals:
        n = np.asarray(d["normal"], "f8"); n /= np.linalg.norm(n); up = np.array([0, 0, -1.0]) if abs(n[1]) > .9 else np.array([0, 1.0, 0]); right = np.cross(up, n); a = math.radians(d["spin"]); u, v = right * math.cos(a) + up * math.sin(a), up * math.cos(a) - right * math.sin(a)
        entry = table[f"decal/{d['name']}"]; x, y, w, h = entry["rect"]; c0 = np.asarray(d["pos"], "f8"); lift = .006 if abs(n[1]) > .9 else 0
        corners = np.array([c0 - u * d["w"] / 2 - v * d["h"] / 2, c0 + u * d["w"] / 2 - v * d["h"] / 2, c0 + u * d["w"] / 2 + v * d["h"] / 2, c0 - u * d["w"] / 2 + v * d["h"] / 2]) + n * lift
        c = mesh.make(corners, np.tile(n, (4, 1)), [[x, y + h], [x + w, y + h], [x + w, y], [x, y]], [[0, 1, 2], [0, 2, 3]], 0, tint=d["tint"], damage=d["alpha"]); c.layer[:] = entry["layer"]
        hit = tree.ray_cast(Vector(c0 + n * .12), Vector(-n), .5); c.uv1 = np.full((4, 2), -1.0)
        if hit[0] is not None:
            surface = lit[owner[hit[2]]]; best = max(surface.charts, key=lambda ch: ch["axis"] @ n)
            if best["axis"] @ n > .7: c.uv1 = chart_uv(best, corners)
        missing += c.uv1[0, 0] < 0; out.append(c)
    LOG.info("decals: %d, %d without a light chart", len(out), missing); uv1 = np.concatenate([c.uv1 for c in out]); joined = mesh.merge(out, name="decals"); joined.uv1 = uv1
    return joined


# ---------------------------------------------------------------- props

def atlas(parts_list: list, source: str, table: dict, kind: str) -> mesh.Chunk | None:
    """Parts of one prop LOD that belong to a texture set, with UVs moved into their page."""
    out = []
    for p in parts_list:
        entry = table[f"{source}/{p.material}"]
        if entry["set"] != kind: continue
        x, y, s = entry["rect"]; uv = p.uv
        if s < 1: uv = uv - np.floor(np.median(uv, 0)); uv = np.clip(uv, .002, .998)
        c = mesh.make(p.pos, p.nor, np.array([x, y]) + uv * s, p.tri, 0); c.layer[:] = entry["layer"]; c.flag[:] = mesh.FOLIAGE if kit.is_plant(source) else 0; out.append(c)
    return mesh.merge(out) if out else None


def library(names: set, table: dict) -> dict:
    """LOD geometry of every used prop: {name: [{own|prop|cut: Chunk}]}."""
    out = {}
    for name in sorted(names):
        if name in dressing.OWN: made = dressing.OWN[name](); out[name] = [dict(own=c) for c in (made if isinstance(made, list) else [made])]; continue
        saved = kit.prop(name); item = kit.PROPS[name]; lods = []
        for level in saved["lods"]: lods.append({k: c for k in ("prop", "cut") if (c := atlas(level, item.source, table, k)) is not None})
        out[name] = lods
    return out


def prop_size(name: str) -> np.ndarray:
    if name in dressing.OWN_SIZE: return np.array(dressing.OWN_SIZE[name])
    s = kit.prop(name); return np.array(s["max"]) - np.array(s["min"])


def add_prop_solids(lay) -> None:
    """Collision boxes for the fixed props that can stop a person or a bullet."""
    for p in lay.props:
        if p.dynamic or p.name in ("sandbag", "planks_a", "rubble_a"): continue
        item = kit.PROPS.get(p.name); size = prop_size(p.name) * p.scale
        if item and (item.collide == "none" or item.small): continue
        lay.solids.append(layout.Solid(p.x, p.y, p.z, size[0], size[1], size[2], p.yaw, item.surface if item else dressing.OWN_SURFACE.get(p.name, "wood")))
    for c in lay.props:
        if c.name == "lamp_post": lay.solids.append(layout.Solid(c.x, 0, c.z, .2, 4, .2, 0, "metal"))
        if c.name.startswith("pole"): lay.solids.append(layout.Solid(c.x, 0, c.z, .28, 6, .28, 0, "wood"))


def dressed_layout():
    """Layout with props and their collision, the same for the data and the art stage."""
    parts.RNG = np.random.default_rng(11); sets.RNG = np.random.default_rng(77); dressing.RNG = np.random.default_rng(23); lay = dressing.dress(layout.build()); add_prop_solids(lay)
    return lay


def build() -> dict:
    """Everything the exporter and the baker need. Saved to /tmp/level/art.pkl."""
    info = json.loads((WORK / "materials.json").read_text()); table = info["materials"]; lay = dressed_layout(); chunks, glass = structures(lay)
    control = ground_control(); floor = ground(control, lay); assign_charts([*chunks, floor]); decals = decal_mesh(lay, [*chunks, floor], table)
    level_ground.wear(lay, GROUND); means = np.array([(np.asarray(Image.open(WORK / f"pages/arch{i:02}_c.png").convert("RGB").resize((64, 64))) / 255.0) ** 2.2 for i in range(len(info["arch"]))]).mean((1, 2)); level_ground.mirror(chunks, means)
    names = {p.name for p in lay.props} | {p[0] for p in lay.plants}; lib = library(names, table)
    instances = [dict(name=p.name, pos=(p.x, p.y, p.z), rot=(p.yaw, p.pitch, p.roll), scale=p.scale, tint=p.tint, dynamic=p.dynamic, explosive=p.explosive) for p in lay.props]
    instances += [dict(name=n, pos=(x, y, z), rot=(yaw, 0, 0), scale=s, tint=(1, 1, 1), dynamic=False, explosive=False) for n, x, y, z, yaw, s in lay.plants]
    LOG.info("structures: %d chunks, %d triangles; props: %d instances of %d kinds", len(chunks), sum(len(c.tri) for c in chunks), len(instances), len(lib))
    art = dict(chunks=chunks, glass=mesh.merge(glass), ground=floor, control=control, decals=decals, library=lib, instances=instances, info=info); (WORK / "art.pkl").write_bytes(pickle.dumps(art))
    return art
