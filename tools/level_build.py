"""Builds the Saltworks level. Stages can run on their own:

    data       collision, navigation, cover, spawns -> level.json
    textures   texture arrays -> tex/*.ktx2, noise.webp
    art        geometry, light charts, decals, prop library -> scene.bin, scene.json, ground.webp
    bake       indirect light -> light.webp, light.json

Usage: python tools/level_build.py [stage ...]. Without arguments it runs all of them. Needs numpy, scipy, Pillow,
bpy (Blender as a module), gltfpack, the KTX tools (KTX_HOME) and meshoptimizer for node (MESHOPT). The sources
in docs/credits/level.md are expected under /tmp/dl. Run it through tools/heavy.sh.
"""
from __future__ import annotations

import json
import logging
import math
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
import level_layout as layout  # noqa: E402

LOG = logging.getLogger("level")
OUT = Path(__file__).resolve().parent.parent / "public/assets/level"
BOX = np.array([[x, y, z] for x in (-.5, .5) for y in (0, 1) for z in (-.5, .5)])
BOX_TRIS = np.array([[0, 1, 3], [0, 3, 2], [4, 6, 7], [4, 7, 5], [0, 4, 5], [0, 5, 1], [2, 3, 7], [2, 7, 6], [0, 2, 6], [0, 6, 4], [1, 5, 7], [1, 7, 3]])


def turn(points: np.ndarray, yaw: float) -> np.ndarray:
    """Rotate points around +Y by degrees, with the same sign as Three.js."""
    c, s = math.cos(math.radians(yaw)), math.sin(math.radians(yaw))
    x, y, z = points.T
    return np.stack([x * c + z * s, y, -x * s + z * c], 1)


def outward(v: np.ndarray, t: np.ndarray) -> np.ndarray:
    """Flip the triangles of a convex solid so that all of them face away from its centre."""
    a, b, c = v[t[:, 0]], v[t[:, 1]], v[t[:, 2]]
    flip = np.einsum("ij,ij->i", np.cross(b - a, c - a), a - v.mean(0)) < 0
    t = t.copy(); t[flip] = t[flip][:, ::-1]
    return t


def solid_mesh(lay: layout.Layout, sight: bool = False) -> list:
    """Collision triangles as (surface, vertices, triangles, see) items."""
    items = []
    for s in lay.solids:
        v = turn(BOX * [s.w, s.h, s.d], s.yaw) + [s.x, s.y, s.z]
        items.append((s.surface, v, BOX_TRIS, s.see or s.clip))
    for x0, x1, z0, z1, top, surface in layout.FLOORS:
        items.append((surface, BOX * [x1 - x0, 1, z1 - z0] + [(x0 + x1) / 2, top - 1, (z0 + z1) / 2], BOX_TRIS, False))
    for r in lay.ramps:
        a, b = np.array([r.x0, r.y0, r.z0]), np.array([r.x1, r.y1, r.z1])
        side = np.cross(b - a, [0, 1, 0]); side = side / np.linalg.norm(side) * r.w / 2
        top = np.array([a - side, a + side, b + side, b - side])
        v = np.concatenate([top, top - [0, 0.25, 0]])
        t = np.array([[0, 1, 2], [0, 2, 3], [4, 6, 5], [4, 7, 6], [0, 4, 5], [0, 5, 1], [1, 5, 6], [1, 6, 2], [2, 6, 7], [2, 7, 3], [3, 7, 4], [3, 4, 0]])
        items.append((r.surface, v, outward(v, t), False))
    return items


def stage_data() -> None:
    """Write level.json: everything the game logic needs, without any art."""
    import level_nav as nav
    import level_art
    lay = level_art.dressed_layout()
    items = solid_mesh(lay)
    offset, verts, tris = 0, [], []
    for _, v, t, _ in items:
        verts.append(v); tris.append(t + offset); offset += len(v)
    tree = nav.bvh(np.concatenate(verts), np.concatenate(tris))
    spawn = dict(position=[-13.35, 0, 13.25], yaw=round(math.radians(-88), 3))  # sightline down the dock, with both routes visible
    grid = nav.build(tree, layout.BOUNDS, spawn["position"])
    nodes = np.array(grid["nodes"], "f8").reshape(-1, 3); nodes = np.stack([layout.BOUNDS[0] + (nodes[:, 0] + .5) * nav.CELL, nodes[:, 2] / 100, layout.BOUNDS[2] + (nodes[:, 1] + .5) * nav.CELL], 1)
    for spot in [*lay.enemy, *(o["position"] for o in lay.objectives), spawn["position"]]:
        if np.linalg.norm(nodes - spot, axis=1).min() > .6: LOG.warning("no floor to stand on at %s", spot)
    collision = {}
    for surface, v, t, see in items:
        bucket = collision.setdefault(surface + ("*" if see else ""), dict(position=[], index=[]))
        bucket["index"] += (t + len(bucket["position"]) // 3).ravel().tolist()
        bucket["position"] += v.round(3).ravel().tolist()
    data = dict(bounds=layout.BOUNDS, views=lay.views, spawn=spawn, enemy=lay.enemy, objectives=lay.objectives, ladders=lay.ladders, emitters=lay.emitters,
                nav=grid, cover=nav.cover(tree, grid), collision=collision)
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "level.json").write_text(json.dumps(data, separators=(",", ":")))
    LOG.info("level.json: %d KB, %d solids", (OUT / "level.json").stat().st_size // 1024, len(lay.solids))


def stage_textures() -> None:
    """Paint and compress all texture layers."""
    import level_textures
    level_textures.main()


def stage_art() -> None:
    """Build all visible geometry and compress it."""
    import level_art
    import level_export
    import level_textures
    level_textures.main(table_only=True)
    level_export.export(level_art.build())


def stage_bake() -> None:
    """Bake the indirect light of the result of the art stage."""
    import level_bake
    level_bake.main()


STAGES = {"data": stage_data, "textures": stage_textures, "art": stage_art, "bake": stage_bake}

if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    for name in sys.argv[1:] or STAGES:
        STAGES[name]()
