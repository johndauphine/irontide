"""Simulate the sleeve: a cloth tube around an arm is pushed together and twisted, which makes real folds.

Writes a (rows, columns, 3) grid as .npy for weapons_arms.py. Blender's z axis runs from the cuff to the shoulder.

    tools/heavy.sh python tools/weapons_cloth.py --out /tmp/weapons/sleeve.npy
"""
from __future__ import annotations

import argparse
import logging
import math
from pathlib import Path

import bpy
import numpy as np

LOG = logging.getLogger("weapons_cloth")
COLUMNS, ROWS = 80, 120
CUFF, SHOULDER = 0.080, 0.66
ARM = ([0.05, 0.10, 0.20, 0.30, 0.36, 0.45, 0.70], [0.031, 0.033, 0.043, 0.047, 0.044, 0.050, 0.058])
CLOTH = ([0.080, 0.11, 0.14, 0.20, 0.32, 0.45, 0.70], [0.0375, 0.0385, 0.0455, 0.0520, 0.0560, 0.0610, 0.0700])


def tube(name, z, radius, columns):
    """Open tube of quads along z."""
    points = [(r * math.cos(2 * math.pi * i / columns), r * math.sin(2 * math.pi * i / columns), h) for h, r in zip(z, radius) for i in range(columns)]
    faces = [(j * columns + i, j * columns + (i + 1) % columns, (j + 1) * columns + (i + 1) % columns, (j + 1) * columns + i) for j in range(len(z) - 1) for i in range(columns)]
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(points, [], faces)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--shorten", type=float, default=0.080, help="metres of cloth pushed into folds")
    parser.add_argument("--twist", type=float, default=0.30, help="radians")
    parser.add_argument("--bending", type=float, default=5.0, help="stiffness; higher makes broader folds")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    z = np.linspace(CUFF, SHOULDER, ROWS + 1)
    sleeve = tube("sleeve", z, np.interp(z, *CLOTH), COLUMNS)
    za = np.linspace(0.03, 0.71, 41)
    arm = tube("arm", za, np.interp(za, *ARM), 32)
    arm.modifiers.new("collision", "COLLISION")
    arm.collision.thickness_outer, arm.collision.cloth_friction = 0.002, 12

    pinned = sleeve.vertex_groups.new(name="pin")
    vertices = sleeve.data.vertices
    pinned.add([v.index for v in vertices if v.co.z < CUFF + 0.028 or v.co.z > SHOULDER - 0.02], 1, "REPLACE")
    sleeve.shape_key_add(name="rest")
    pushed = sleeve.shape_key_add(name="pushed")
    c, s = math.cos(args.twist), math.sin(args.twist)
    rng = np.random.default_rng(3)
    ripple = [(rng.uniform(20, 70), rng.uniform(0, 6.3), rng.integers(1, 4)) for _ in range(10)]
    for v in vertices:
        x, y, h = v.co
        if h > SHOULDER - 0.02:
            pushed.data[v.index].co = (x * c - y * s, x * s + y * c, h - args.shorten)
        elif h > CUFF + 0.028:
            # A small uneven start decides where the folds break.
            a = math.atan2(y, x)
            grow = 1 + 0.012 * sum(math.sin(f * h + p + n * a) for f, p, n in ripple) / 3
            sleeve.data.shape_keys.key_blocks["rest"].data[v.index].co = (x * grow, y * grow, h)
    pushed.value = 0
    pushed.keyframe_insert("value", frame=1)
    pushed.value = 1
    pushed.keyframe_insert("value", frame=30)

    modifier = sleeve.modifiers.new("cloth", "CLOTH")
    settings = modifier.settings
    settings.quality, settings.mass, settings.vertex_group_mass = 6, 0.3, "pin"
    settings.tension_stiffness = settings.compression_stiffness = 40
    settings.shear_stiffness, settings.bending_stiffness = 12, args.bending
    settings.tension_damping = settings.compression_damping = 8
    settings.shear_damping, settings.bending_damping, settings.air_damping = 5, 0.8, 2
    settings.effector_weights.gravity = 0.4
    collide = modifier.collision_settings
    collide.collision_quality, collide.distance_min = 2, 0.002
    collide.use_self_collision, collide.self_distance_min = True, 0.003
    scene.gravity = (-9.8, 0, 0)
    for frame in range(1, 47):
        scene.frame_set(frame)
    result = bpy.data.meshes.new_from_object(sleeve.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    points = np.zeros(len(result.vertices) * 3)
    result.vertices.foreach_get("co", points)
    np.save(args.out, points.reshape(ROWS + 1, COLUMNS, 3))
    LOG.info("saved %s", args.out)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
