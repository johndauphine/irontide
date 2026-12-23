"""Quantises the level geometry into vertex streams and hands them to level_pack.mjs for compression."""
from __future__ import annotations

import json
import logging
import os
import subprocess
from pathlib import Path

import numpy as np
from PIL import Image

import level_dressing as dressing
import level_ground
import level_kit as kit

LOG = logging.getLogger("level.export")
OUT = Path(__file__).resolve().parent.parent / "public/assets/level"
WORK = Path("/tmp/level/pack")
STREAMS = [("pos", "<i2", 4), ("nor", "i1", 4), ("uv", "<f4", 2), ("uv1", "<u2", 2), ("col", "u1", 4), ("lay", "u1", 4)]


class Batch:
    """Geometries with one vertex layout that the game draws together."""
    def __init__(self, name: str):
        self.name = name; self.data = {k: [] for k, _, _ in STREAMS}; self.index = []; self.items = []; self.v = self.i = 0

    def add(self, c, tri=None, **extra) -> int:
        """Quantise a chunk (or some of its triangles) and return the geometry number."""
        tri = c.tri if tri is None else tri; used, inverse = np.unique(tri, return_inverse=True); tri = inverse.reshape(-1, 3); p = c.pos[used]
        low, high = p.min(0), p.max(0); origin = np.round((low + high) / 2, 2); reach = np.abs(p - origin).max(); scale = next(s for s in (.0001, .0005, .001, .002, .004, .01) if reach / s < 32700)
        uv1 = np.full((len(used), 2), 0.0) if c.uv1 is None else c.uv1[used]; has = np.ones(len(used)) if c.uv1 is not None and c.light is not None else np.zeros(len(used))
        if c.uv1 is not None: has = (uv1[:, 0] >= 0).astype(float) * (c.uv1.max() > 0)
        cols = dict(pos=np.concatenate([np.round((p - origin) / scale), np.zeros((len(p), 1))], 1), nor=np.concatenate([np.round(c.nor[used] * 127), np.zeros((len(p), 1))], 1), uv=np.round(c.uv[used] * 16384) / 16384, uv1=np.clip(np.round(np.maximum(uv1, 0) * 65535), 0, 65535),
                    col=np.clip(np.round(np.sqrt(np.clip(c.color[used] / [2, 2, 2, 1], 0, 1)) * 255), 0, 255), lay=np.concatenate([c.layer[used], has[:, None], c.flag[used][:, None]], 1))
        raw = np.concatenate([np.ascontiguousarray(cols[k].astype(t)).view("u1").reshape(len(p), -1) for k, t, _ in STREAMS], 1); unique, first, back = np.unique(raw, axis=0, return_index=True, return_inverse=True); back = back.ravel()
        tri = back[tri]; tri = tri[(tri[:, 0] != tri[:, 1]) & (tri[:, 1] != tri[:, 2]) & (tri[:, 0] != tri[:, 2])]
        for k, t, _ in STREAMS: self.data[k].append(cols[k][first].astype(t))
        self.index.append(tri.astype("<u4").ravel()); self.items.append(dict(v=[self.v, len(first)], i=[self.i, tri.size], o=[float(x) for x in origin], s=scale, **extra)); self.v += len(first); self.i += tri.size
        return len(self.items) - 1


def split_large(c, limit: float = 13.0) -> None:
    """Halve long triangles, so that every cell of the near area stays small enough for millimetre positions."""
    for _ in range(12):
        p = c.pos[c.tri]; edge = np.linalg.norm(p - np.roll(p, -1, 1), axis=2); mid = p.mean(1); long = (edge.max(1) > limit) & (np.abs(mid[:, 0]) < 60) & (mid[:, 2] > -50) & (mid[:, 2] < 46)
        if not long.any(): return
        t, k = c.tri[long], edge[long].argmax(1); row = np.arange(len(t)); a, b, o = t[row, k], t[row, (k + 1) % 3], t[row, (k + 2) % 3]; first = len(c.pos); new = first + row
        for name in ("pos", "nor", "uv", "uv1", "color"): v = getattr(c, name); setattr(c, name, np.concatenate([v, (v[a] + v[b]) / 2]))
        c.layer = np.concatenate([c.layer, c.layer[a]]); c.flag = np.concatenate([c.flag, c.flag[a]]); c.tri = np.concatenate([c.tri[~long], np.stack([a, new, o], 1), np.stack([new, b, o], 1)])


def cells(batch: Batch, chunks: list) -> None:
    """Regroup the triangles of all chunks into square cells for culling."""
    from level_mesh import merge
    for solid in (True, False):
        group = [c for c in chunks if c.shadow == solid]
        if not group: continue
        uv1 = [c.uv1 if c.uv1 is not None else np.full((len(c.pos), 2), -1.0) for c in group]; lit = merge(group); lit.uv1 = np.concatenate(uv1); lit.light = ("mixed",)
        split_large(lit); mid = lit.pos[lit.tri].mean(1); near = (np.abs(mid[:, 0]) < 52) & (mid[:, 2] > -40) & (mid[:, 2] < 38); size = np.where(near, 15.0, 80.0); key = np.stack([np.floor((mid[:, 0] + 52.5) / size), np.floor((mid[:, 2] + 37.5) / size), near], 1).astype(int)
        used = np.unique(lit.tri[near]); lit.pos[used] = np.round(lit.pos[used], 3)  # one grid for all near cells, or cracks open between them
        for k in np.unique(key, axis=0): batch.add(lit, lit.tri[(key == k).all(1)], far=int(not k[2]))


def export(art: dict) -> None:
    WORK.mkdir(parents=True, exist_ok=True); batches = {k: Batch(k) for k in ("arch", "own", "prop", "cut", "decal", "ground", "glass")}
    cells(batches["arch"], art["chunks"]); batches["glass"].add(art["glass"]); kinds = {}
    ground = art["ground"]; mid = ground.pos[ground.tri].mean(1); key = np.floor((mid[:, [0, 2]] + 60) / 30).astype(int)
    for k in np.unique(key, axis=0): batches["ground"].add(ground, ground.tri[(key == k).all(1)])
    decals = art["decals"]; mid = decals.pos[decals.tri].mean(1); key = np.floor((mid[:, [0, 2]] + 60) / 30).astype(int)
    for k in np.unique(key, axis=0): batches["decal"].add(decals, decals.tri[(key == k).all(1)])
    for name, lods in art["library"].items():
        size = kit.prop(name) if name not in dressing.OWN else None; item = kit.PROPS.get(name)
        low, high = (np.array(size["min"]), np.array(size["max"])) if size else (lambda c: (c.pos.min(0), c.pos.max(0)))(lods[0]["own"])
        kinds[name] = dict(lods=[{k: batches[k].add(c) for k, c in lod.items()} for lod in lods], min=low.round(3).tolist(), max=high.round(3).tolist(), surface=item.surface if item else dressing.OWN_SURFACE.get(name, "wood"), small=bool(item and item.small))
    names = list(kinds); order = {n: i for i, n in enumerate(names)}
    rows = [[order[p["name"]], *[round(float(v), 3) for v in p["pos"]], *[round(float(v), 1) for v in p["rot"]], round(float(p["scale"]), 3), *[round(float(t), 2) for t in p["tint"]], 2 if p["explosive"] else 1 if p["dynamic"] else 0] for p in art["instances"]]
    blob, streams, offset = [], [], 0
    for b in batches.values():
        entry = dict(name=b.name, vertices=b.v, indices=b.i, items=b.items, streams={})
        for k, t, width in STREAMS: raw = np.concatenate(b.data[k]).astype(t).tobytes(); entry["streams"][k] = [offset, len(raw)]; blob.append(raw); offset += len(raw)
        raw = np.concatenate(b.index).astype("<u4").tobytes(); entry["index"] = [offset, len(raw)]; blob.append(raw); offset += len(raw); streams.append(entry); LOG.info("%-7s %4d geometries %7d vertices %7d triangles", b.name, len(b.items), b.v, b.i // 3)
    info = art["info"]; data = dict(batches=streams, kinds=[dict(name=n, **kinds[n]) for n in names], instances=rows, counts=info["counts"], metal=info["metal"], tile=info["tile"], layers=info["arch"], ground=list(GROUND_RECT()), mirror=list(level_ground.MIRROR))
    (WORK / "raw.bin").write_bytes(b"".join(blob)); (WORK / "raw.json").write_text(json.dumps(data))
    c = art["control"]; Image.fromarray((np.clip(c, 0, 1) * 255).astype("u1")).save(OUT / "ground.webp", quality=93, method=6)
    env = {**os.environ, "MESHOPT": os.environ.get("MESHOPT", "/tmp/level/npm/node_modules/meshoptimizer/index.js")}
    done = subprocess.run(["node", str(Path(__file__).with_name("level_pack.mjs")), str(WORK), str(OUT)], env=env, capture_output=True, text=True)
    if done.returncode: raise RuntimeError(done.stderr)
    LOG.info("%s", done.stdout.strip())


def GROUND_RECT() -> tuple:
    from level_art import GROUND
    return GROUND
