"""Navigation grid, cover points and playable cells from the collision geometry.

Every grid column is probed from above, so floors under roofs, the mezzanine and the roof route all become
nodes. A node needs head room and enough distance to walls. Links join neighbours with a small step.
"""
from __future__ import annotations

import logging
import math

import bpy  # noqa: F401  (makes mathutils importable)
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

LOG = logging.getLogger("level.nav")
CELL = 0.5
HEAD = 1.85
RADIUS = 0.40
STEP = 0.42


def bvh(vertices: np.ndarray, triangles: np.ndarray) -> BVHTree:
    """Ray tree of a triangle soup in game coordinates."""
    return BVHTree.FromPolygons(vertices.tolist(), triangles.tolist())


def floors_at(tree: BVHTree, x: float, z: float, top: float = 4.6) -> list[float]:
    """Heights of all walkable floors in a column, from the top down."""
    found, y = [], top
    down = Vector((0, -1, 0))
    for _ in range(12):
        hit, normal, _, _ = tree.ray_cast(Vector((x, y, z)), down, 10)
        if hit is None:
            break
        if normal.y > 0.7:
            up = tree.ray_cast(hit + Vector((0, 0.02, 0)), Vector((0, 1, 0)), HEAD)
            if up[0] is None and (not found or abs(found[-1] - hit.y) > 0.2):
                found.append(hit.y)
        y = hit.y - 0.01
    return found


def build(tree: BVHTree, bounds, seed) -> dict:
    """Flood the walkable nodes from `seed`. Returns arrays for level.json."""
    x0, x1, z0, z1 = bounds
    nx, nz = int((x1 - x0) / CELL), int((z1 - z0) / CELL)
    nodes, index = [], {}
    around = [Vector((math.cos(a), 0, math.sin(a))) for a in np.linspace(0, 2 * math.pi, 12, endpoint=False)]
    for iz in range(nz):
        for ix in range(nx):
            x, z = x0 + (ix + 0.5) * CELL, z0 + (iz + 0.5) * CELL
            for y in floors_at(tree, x, z):
                clear = all(tree.ray_cast(Vector((x, y + h, z)), d, RADIUS)[0] is None for h in (0.5, 1.0, 1.6) for d in around)
                if clear:
                    index.setdefault((ix, iz), []).append(len(nodes))
                    nodes.append((ix, iz, y))
    # Flood fill from the player spawn, so that unreachable roofs and pockets are dropped.
    start = min(range(len(nodes)), key=lambda i: math.dist((x0 + (nodes[i][0] + .5) * CELL, nodes[i][2], z0 + (nodes[i][1] + .5) * CELL), seed))
    reached, stack = {start}, [start]
    while stack:
        ix, iz, y = nodes[stack.pop()]
        for dx in (-1, 0, 1):
            for dz in (-1, 0, 1):
                for other in index.get((ix + dx, iz + dz), ()):
                    if other not in reached and abs(nodes[other][2] - y) < STEP:
                        reached.add(other); stack.append(other)
    keep = sorted(reached)
    LOG.info("navigation: %d nodes of %d reachable", len(keep), len(nodes))
    return dict(cell=CELL, origin=[x0, z0], size=[nx, nz],
                nodes=[v for i in keep for v in (nodes[i][0], nodes[i][1], round(nodes[i][2] * 100))])


def cover(tree: BVHTree, nav: dict, limit: int = 220) -> list:
    """Points beside low or high blockers, spread out. The normal points from the blocker to the soldier."""
    out, x0, z0 = [], *nav["origin"]
    flat = np.array(nav["nodes"]).reshape(-1, 3)
    rng = np.random.default_rng(4); rng.shuffle(flat)
    for ix, iz, y in flat:
        x, z, y = x0 + (ix + .5) * CELL, z0 + (iz + .5) * CELL, y / 100
        if any(abs(o["position"][1] - y) < 1 and math.hypot(o["position"][0] - x, o["position"][2] - z) < 2.6 for o in out):
            continue
        for d in ((1, 0, 0), (-1, 0, 0), (0, 0, 1), (0, 0, -1)):
            low = tree.ray_cast(Vector((x, y + 0.55, z)), Vector(d), 0.95)[0]
            if low is None:
                continue
            high = tree.ray_cast(Vector((x, y + 1.45, z)), Vector(d), 1.1)[0] is not None
            if high:
                # High cover is only useful at a corner: one step to a side must open the view.
                side = Vector((d[2], 0, d[0]))
                opens = [s for s in (1, -1) if tree.ray_cast(Vector((x, y + 1.4, z)) + side * 1.1 * s, Vector(d), 5)[0] is None
                         and tree.ray_cast(Vector((x, y + 1.4, z)), side * s, 1.2)[0] is None]
                if not opens:
                    continue
            out.append(dict(position=[round(x, 2), round(y, 2), round(z, 2)], normal=[-d[0], 0, -d[2]], high=high))
            break
        if len(out) >= limit:
            break
    LOG.info("cover points: %d (%d high)", len(out), sum(o["high"] for o in out))
    return out
