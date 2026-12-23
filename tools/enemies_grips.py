"""Close the soldiers' fingers on every gun: python tools/enemies_grips.py

A grip is authored as the place of the palm on the gun, the direction of the fingers and the direction of the back of
the hand. The fingers then bend joint by joint until their skin touches the real surface of the gun. The result goes to
`src/enemies/grips.json`: for each gun and grip the wrist in gun space and fifteen finger rotations in hand space.
Gun space: origin at the grip, +Y up, -Z toward the muzzle, metres.
"""
from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
import bpy  # noqa: F401  (makes mathutils importable)
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

from enemies_common import GUNS, LOG, setup_logging
from enemies_hands import FINGERS, MIRROR, PALM, RADII, SCALE, glove, look
from weapons_guns import Glb

TARGET = Path(__file__).resolve().parent.parent / "src/enemies/grips.json"
GUARD = {"fingers": (0.80, 0.16, -0.58), "back": (-0.30, -0.94, -0.16)}
MAGAZINE = {"fingers": (0.22, 0.30, -0.93), "back": (-0.94, -0.16, -0.26)}
PISTOL = {"fingers": (-0.14, -0.34, -0.93), "back": (0.97, 0.04, -0.16)}

HOLDS = {
    "rifle": {"right": {"at": (0.0150, -0.036, 0.046), **PISTOL}, "left": {"at": (-0.0165, 0.0060, -0.255), **GUARD}, "magazine": {"at": (-0.0140, -0.075, -0.152), **MAGAZINE}},
    "smg": {"right": {"at": (0.0150, -0.007, 0.028), **PISTOL}, "left": {"at": (-0.0195, 0.0345, -0.240), **GUARD}, "magazine": {"at": (-0.0135, -0.068, -0.160), **MAGAZINE}},
    "battle_rifle": {"right": {"at": (0.0150, -0.046, 0.030), **PISTOL}, "left": {"at": (-0.0165, 0.0270, -0.285), **GUARD}, "magazine": {"at": (-0.0140, -0.070, -0.162), **MAGAZINE}},
    "marksman": {"right": {"at": (0.0210, -0.018, 0.028), "fingers": (-0.16, -0.36, -0.92), "back": (0.96, 0.10, -0.20)},
                 "left": {"at": (-0.0180, 0.0030, -0.300), **GUARD}, "magazine": {"at": (-0.0120, -0.030, -0.185), **MAGAZINE}},
    "pump_shotgun": {"right": {"at": (0.0150, -0.015, 0.092), "fingers": (-0.14, -0.24, -0.96), "back": (0.97, 0.04, -0.16)},
                     "left": {"at": (-0.0140, 0.0050, -0.335), **GUARD}, "magazine": {"at": (-0.0200, -0.006, -0.060), **GUARD}},
    "lmg": {"right": {"at": (0.0150, 0.016, 0.000), **PISTOL}, "left": {"at": (-0.0190, 0.0420, -0.255), **GUARD}, "magazine": {"at": (-0.0300, 0.040, -0.100), **GUARD}},
}
# Degrees. Thumb: bend, spread, roll, middle, tip. Others: base, middle, tip, spread.
OPEN = {"thumb": (-14, 0, 0, 0, 0), **{f: (5, 5, 0, 0) for f in FINGERS[1:]}}
FIST = {"thumb": (20, 32, 0, 38, 30), "index": (20, 42, 24, 2), "middle": (92, 100, 62, 0), "ring": (92, 100, 62, 0), "pinky": (92, 100, 62, -2)}
WRAP = {"thumb": (34, 4, 0, 40, 34), "index": (62, 68, 44, 3), "middle": (72, 80, 52, 1), "ring": (82, 90, 60, -1), "pinky": (84, 90, 60, -4)}


def turn(axis: str, degrees: float) -> np.ndarray:
    return np.array(Matrix.Rotation(math.radians(degrees), 3, axis))


def links(finger: str, pose) -> tuple[list, list]:
    """Rotation of each bone and the positions of the joints and the tip in hand space."""
    g = glove()
    frames, points = g["frames"][finger], g["points"][finger]
    rotation, place, out, spots = np.eye(3), np.array(points[0]), [], [np.array(points[0])]
    for j in range(3):
        rest = frames[j] if j == 0 else frames[j - 1].T @ frames[j]
        if finger == "thumb":
            local = turn("Y", pose[1]) @ turn("Z", pose[2]) @ turn("X", -pose[0]) if j == 0 else turn("X", -pose[2 + j])
        else:
            local = (turn("Y", pose[3]) if j == 0 else np.eye(3)) @ turn("X", -pose[j])
        rotation = rotation @ rest @ local
        place = place + rotation @ (frames[j].T @ (np.array(points[j + 1]) - points[j]))
        out.append(rotation); spots.append(place)
    return out, spots


def close(finger: str, tree: BVHTree, wrist, frame, limit) -> list:
    """Bend one finger from OPEN toward `limit` until every bone touches the gun."""
    pose, joints = list(OPEN[finger]), (0, 3, 4) if finger == "thumb" else (0, 1, 2)
    for k in (1, 2) if finger == "thumb" else (3,):
        pose[k] = limit[k]
    radii = [r * SCALE * 0.94 for r in RADII[finger]]

    def contact(candidate):  # First bone that would sink into the gun, or 9.
        _, spots = links(finger, candidate)
        for j in range(3):
            for t in (0.8, 1) if j == 0 else (0.35, 0.7, 1):  # The pad below the knuckle is soft and may press in.
                p = frame @ (spots[j] * (1 - t) + spots[j + 1] * t) + wrist
                if (tree.find_nearest(Vector(p))[3] or 9) < radii[j] * (0.75 if j == 0 else 1):
                    return j
        return 9
    free = [True] * 3
    for _ in range(110):
        for j in range(3):
            if not free[j]:
                continue
            if j == 1 and pose[joints[1]] > pose[joints[0]] + 48 and free[0]:
                continue  # Knuckle and middle joint close together, as tendons do.
            trial = list(pose); trial[joints[j]] = min(limit[joints[j]], pose[joints[j]] + (1.1, 1.3, 0.9)[j])
            hit = contact(trial)
            if hit < 9 and hit >= j:
                free[j] = False
                if hit == j:
                    free[:j] = [False] * j
            else:
                pose = trial
            if pose[joints[j]] >= limit[joints[j]]:
                free[j] = False
        if not any(free):
            break
    return pose


def to_quaternion(m: np.ndarray, mirrored: bool) -> list:
    q = Matrix(m.tolist()).to_quaternion()
    s = -1 if mirrored else 1
    return [round(v, 4) for v in (q.x, q.y * s, q.z * s, q.w)]


def solve(tree: BVHTree, spec: dict, side: str, limits: dict, fixed=()) -> dict:
    """@return wrist position, hand rotation and finger rotations (relative to the rest pose, in hand space)."""
    flip = MIRROR if side == "L" else np.eye(3)
    frame = look(flip @ np.array(spec["fingers"]), flip @ np.array(spec["back"]))  # The left hand is solved as a right hand on a mirrored gun.
    wrist = flip @ np.array(spec["at"]) - frame @ PALM
    fingers, angles = [], {}
    for finger in FINGERS:
        pose = limits[finger] if finger in fixed else close(finger, tree, wrist, frame, limits[finger])
        angles[finger] = [round(v) for v in pose]
        for rotation, rest in zip(links(finger, pose)[0], glove()["frames"][finger]):
            fingers += to_quaternion(rotation @ rest.T, side == "L")
    LOG.info("   %s %s", side, angles)
    return {"wrist": [round(v, 5) for v in flip @ wrist], "hand": to_quaternion(frame, side == "L"), "fingers": fingers}


def main() -> None:
    setup_logging()
    out = {}
    for gun, holds in HOLDS.items():
        LOG.info(gun)
        corners = np.concatenate([p for _, _, p, _, _ in Glb(GUNS / f"{gun}.glb").parts()])
        corners = corners[np.repeat((np.ptp(corners.reshape(-1, 3, 3), axis=1).max(1) > 0), 3)]
        faces = np.arange(len(corners)).reshape(-1, 3).tolist()
        tree, mirrored = (BVHTree.FromPolygons((corners * s).tolist(), faces) for s in ((1, 1, 1), (-1, 1, 1)))
        out[gun] = {"right": solve(tree, holds["right"], "R", FIST, ("thumb", "index")), "left": solve(mirrored, holds["left"], "L", WRAP),
                    "magazine": solve(mirrored, holds["magazine"], "L", WRAP)}
    TARGET.write_text(json.dumps(out, separators=(",", ":")))
    LOG.info("%s: %.1f KB", TARGET.name, TARGET.stat().st_size / 1024)


if __name__ == "__main__":
    main()
