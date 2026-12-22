"""Convert Rocketbox motion capture into one small binary: python tools/enemies_animations.py

Every bone rotation is stored as the global rotation relative to the rest pose, in game axes. That
makes the clips independent of the odd local axes of the Biped rig: the runtime skeleton has
unrotated rest bones, so these values are its global bone rotations.
"""
from __future__ import annotations

import json
import struct

import bpy
import numpy as np
from mathutils import Matrix

from enemies_build import BONES, TO_GAME
from enemies_common import ANIMATIONS, LOG, OUT, SOURCE, setup_logging

XY, STATIC = "all_animations_max_motextr_xy", "all_animations_max_motextr_static"
# name: (folder, file, loop, first frame, last frame)
CLIPS = {
    "idle": (STATIC, "m_idle_breathe_01", True, 0, 150),
    "look": (STATIC, "m_idle_look_around_01", True, 0, 210),
    "crouch": (STATIC, "m_crouch_idle", True, 0, 120),
    "stroll": (XY, "m_walk_slow_01", True, 0, None),
    "walk": (XY, "m_walk_neutral", True, 0, None),
    "walkfast": (XY, "m_walk_fast_01", True, 0, None),
    "run": (XY, "m_run_neutral_01", True, 0, None),
    "sprint": (XY, "m_run_fast_01", True, 0, None),
}
TRACKS = [b for b in BONES if "ForeTwist" not in b]


def import_fbx(path) -> bpy.types.Object:
    """Load a file into an empty scene and return its armature."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.fbx(filepath=str(path))
    return next(o for o in bpy.data.objects if o.type == "ARMATURE")


def quaternions(matrices: np.ndarray) -> np.ndarray:
    """(n, 3, 3) rotations to (n, 4) quaternions x, y, z, w."""
    out = np.array([Matrix(m).to_quaternion() for m in matrices])
    return out[:, [1, 2, 3, 0]]


def main() -> None:
    setup_logging()
    rest_rig = import_fbx(SOURCE / "Military_Male_01/Export/Military_Male_01.fbx")
    rest = {t: np.array((rest_rig.matrix_world @ rest_rig.data.bones[f"Bip01 {t}"].matrix_local).to_quaternion().to_matrix()) for t in TRACKS}
    header, blob = {"tracks": TRACKS, "clips": {}}, bytearray()
    for name, (folder, file, loop, first, last) in CLIPS.items():
        rig = import_fbx(ANIMATIONS / folder / f"{file}.max.fbx")
        scene = bpy.context.scene
        start, end = (int(v) for v in rig.animation_data.action.frame_range)
        end = min(end, start + last) if last else end
        rotations, pelvis = [], []
        for frame in range(start + first, end + 1):
            scene.frame_set(frame)
            pose = [np.array((rig.matrix_world @ rig.pose.bones[f"Bip01 {t}"].matrix).to_quaternion().to_matrix()) for t in TRACKS]
            rotations.append([TO_GAME @ (p @ rest[t].T) @ TO_GAME.T for p, t in zip(pose, TRACKS)])
            pelvis.append(TO_GAME @ np.array((rig.matrix_world @ rig.pose.bones["Bip01 Pelvis"].matrix).translation))
        rotations, pelvis = np.array(rotations), np.array(pelvis)
        count = len(pelvis)
        q = np.stack([quaternions(rotations[:, t]) for t in range(len(TRACKS))], 1)
        for k in range(1, count):  # Neighbouring frames on the same side, so linear blending works.
            flip = (q[k] * q[k - 1]).sum(-1) < 0
            q[k][flip] *= -1
        travel = pelvis[-1] - pelvis[0]
        duration = (count - 1) / 30
        speed = float(np.hypot(travel[0], travel[2]) / duration) if folder == XY else 0.0
        ramp = np.linspace(0, 1, count)[:, None]
        pelvis = pelvis - pelvis[0] * [1, 0, 1] - ramp * travel * [1, 0, 1]
        if loop:  # Spread the remaining mismatch over the end of the clip.
            blend = np.clip((ramp - 0.75) / 0.25, 0, 1) ** 2
            target = np.where((q[-1] * q[0]).sum(-1, keepdims=True) < 0, -q[0], q[0])
            q = q + blend[..., None] * (target - q[-1])
            pelvis = pelvis + blend * (pelvis[0] - pelvis[-1])
            q, pelvis = q[:-1], pelvis[:-1]
        q /= np.linalg.norm(q, axis=-1, keepdims=True)
        header["clips"][name] = {"offset": len(blob), "frames": len(q), "fps": 30, "speed": round(speed, 3), "direction": np.sign(travel[2]).item()}
        blob += np.round(q * 32767).astype(np.int16).tobytes()
        blob += np.round(pelvis * 8192).astype(np.int16).tobytes()
        blob += b"\0" * (-len(blob) % 4)
        LOG.info("%s: %d frames, %.2f m/s, travel %s, pelvis %.2f m", name, len(q), speed, travel.round(2), pelvis[:, 1].mean())
    text = json.dumps(header, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    (OUT / "motions.bin").write_bytes(struct.pack("<I", len(text)) + text + bytes(blob))


if __name__ == "__main__":
    main()
