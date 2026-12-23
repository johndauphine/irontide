"""Gloved hands with finger bones for the soldiers, taken from the first-person arm (tools/weapons_arms.py).

The hands of the source bodies are mittens with painted fingers. The game already owns a modelled tactical glove, so
the soldiers wear the same one with fewer triangles. Hand space follows WebXR: -Z toward the finger tips, +Y the back
of the hand, and a right hand has its thumb at -X. A left hand is the right one mirrored in X.
"""
from __future__ import annotations

import os
import struct
import subprocess
from functools import lru_cache
from pathlib import Path

import numpy as np

from enemies_common import WORK
from weapons_guns import Glb

ARM = Path(__file__).resolve().parent.parent / "public/assets/weapons/arm.glb"
FINGERS = ["thumb", "index", "middle", "ring", "pinky"]
SCALE = 1.05          # Gloves over big hands: slightly larger than the player's own, which reads better at a distance.
PALM = np.array([0, -0.0175, -0.074]) * SCALE
WRIST = 0.044         # How far the glove runs up the forearm before the sleeve hides it.
RADII = {"thumb": (0.0120, 0.0106, 0.0096), "index": (0.0098, 0.0088, 0.0080), "middle": (0.0100, 0.0090, 0.0082),
         "ring": (0.0096, 0.0086, 0.0078), "pinky": (0.0088, 0.0078, 0.0072)}
MIRROR = np.diag([-1.0, 1.0, 1.0])


def chain_names(finger: str) -> list[str]:
    """The three moving bones of a finger and its tip, in the names of the arm."""
    if finger == "thumb":
        return ["thumb-metacarpal", "thumb-phalanx-proximal", "thumb-phalanx-distal", "thumb-tip"]
    return [f"{finger}-finger-phalanx-{part}" for part in ("proximal", "intermediate", "distal")] + [f"{finger}-finger-tip"]


BONES = [f"{finger}{joint}" for finger in FINGERS for joint in range(3)]


def look(forward, up) -> np.ndarray:
    """Rotation with -Z along `forward` and +Y toward `up`, as columns."""
    z = -np.asarray(forward, float); z /= np.linalg.norm(z)
    x = np.cross(up, z); x /= np.linalg.norm(x)
    return np.stack([x, np.cross(z, x), z], 1)


def quaternion_matrix(q) -> np.ndarray:
    x, y, z, w = q
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)], [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
                     [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)]])


def simplify(position, normal, uv, triangles, target: int) -> np.ndarray:
    """Fewer triangles over the same vertices."""
    WORK.mkdir(parents=True, exist_ok=True)
    source, result = WORK / f"glove_in_{os.getpid()}.bin", WORK / f"glove_out_{os.getpid()}.bin"
    with source.open("wb") as out:
        out.write(struct.pack("<IIII", len(position), len(triangles) * 3, 1, target))
        for array, kind in ((position, np.float32), (np.hstack([normal, uv]), np.float32), (triangles, np.uint32)):
            out.write(np.asarray(array).astype(kind).tobytes())
    subprocess.run(["node", str(Path(__file__).with_name("enemies_simplify.mjs")), str(source), str(result)], check=True)
    return np.frombuffer(result.read_bytes(), np.uint32)[1:].reshape(-1, 3).astype(int)


@lru_cache(1)
def glove(target: int = 2700) -> dict:
    """The right glove in hand space.

    @return vertices, normals, uv (v up), triangles, weights (n, 17: hand, forearm, then BONES), `frames`: the rest
    rotation of each finger bone, `points`: rest position of the three joints and the tip of every finger.
    """
    glb = Glb(ARM)
    nodes = glb.doc["nodes"]
    world, index = {}, {n["name"]: i for i, n in enumerate(nodes)}

    def visit(i, parent):
        m = np.eye(4); m[:3, :3] = quaternion_matrix(nodes[i].get("rotation", (0, 0, 0, 1))); m[:3, 3] = nodes[i].get("translation", (0, 0, 0))
        world[i] = parent @ m
        for child in nodes[i].get("children", []):
            visit(child, world[i])
    visit(index["upper"], np.eye(4))
    to_hand = np.linalg.inv(world[index["hand"]])
    primitive = next(m for m in glb.doc["meshes"] if m["name"] == "glove")["primitives"][0]
    at = {k: glb.accessor(v) for k, v in primitive["attributes"].items()}
    position = at["POSITION"].astype(float) @ to_hand[:3, :3].T + to_hand[:3, 3]
    normal = at["NORMAL"].astype(float) @ to_hand[:3, :3].T
    uv = at["TEXCOORD_0"].astype(float) * [1, -1] + [0, 1]
    triangles = glb.accessor(primitive["indices"]).reshape(-1, 3).astype(int)
    joints = [nodes[i]["name"] for i in glb.doc["skins"][0]["joints"]]
    slot = {"fore": 1, "twist": 1, "upper": 1}
    for f, finger in enumerate(FINGERS):
        for j, name in enumerate(chain_names(finger)):
            slot[name] = 2 + f * 3 + min(j, 2)
    weights = np.zeros((len(position), 17))
    source = at["WEIGHTS_0"].astype(float)
    for k in range(4):
        np.add.at(weights, (np.arange(len(position)), [slot.get(joints[j], 0) for j in at["JOINTS_0"][:, k]]), source[:, k])
    keep = (position[triangles][..., 2] < WRIST).all(1)
    triangles = simplify(position, normal, uv, triangles[keep], target)
    frames, points = {}, {}
    for finger in FINGERS:
        chain = [to_hand @ world[index[n]] for n in chain_names(finger)]
        frames[finger] = [m[:3, :3] for m in chain[:3]]
        points[finger] = [m[:3, 3] * SCALE for m in chain]
    return {"vertices": position * SCALE, "normals": normal, "uv": uv, "triangles": triangles, "weights": weights, "frames": frames, "points": points}


def rest_frame(joints: dict, side: str) -> np.ndarray:
    """Rotation of the hand in the rest pose of a source body (Blender axes), from its knuckles."""
    wrist = joints[f"{side} Hand"]
    forward = joints[f"{side} Finger2"] - wrist
    across = joints[f"{side} Finger1"] - joints[f"{side} Finger4"]  # Toward the thumb.
    back = np.cross(forward, across) if side == "R" else np.cross(across, forward)
    return look(forward, back)


def attach(joints: dict, side: str) -> dict:
    """The glove of one side in body space, plus its finger joints. Winding is corrected for the mirrored hand."""
    g = glove()
    frame, wrist = rest_frame(joints, side), joints[f"{side} Hand"]
    flip = MIRROR if side == "L" else np.eye(3)
    m = frame @ flip
    triangles = g["triangles"][:, ::-1] if side == "L" else g["triangles"]
    return {"vertices": g["vertices"] @ m.T + wrist, "normals": g["normals"] @ m.T, "uv": g["uv"], "triangles": triangles, "weights": g["weights"],
            "joints": {f"{side} {finger}{j}": m @ g["points"][finger][j] + wrist for finger in FINGERS for j in range(3)}}
