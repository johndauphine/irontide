"""Put tactical leg work into motions.bin: python tools/enemies_tactical.py

The walking and crouching cycles come from the 100STYLE data set (Mason, Starke, Komura, CC BY 4.0), styles "Swat" and
"Crouched", already cut into loops and moved to the legs of a character by github.com/fen417/gpt-test. They hold the
hips and legs only. The trunk and head keep the sway of the Rocketbox clip with the same gait, brought into step with
the new legs. Run enemies_animations.py first, because this script adds to its file.
"""
from __future__ import annotations

import json
import struct
from pathlib import Path

import numpy as np
from scipy.spatial.transform import Rotation, Slerp

from enemies_common import LOG, OUT, setup_logging
from enemies_import import REST, TURN, between
from weapons_guns import Glb

SOURCE = Path("/tmp/dl/soldiers/tactical.glb")   # Plain copy of src/assets/infantry/regular.glb without meshopt.
#: Clip in the game: (clip in the source, clip that lends the trunk, clip it replaces or None)
CLIPS = {"walk": ("mocap_walk_F@1.1733", "walk"), "run": ("mocap_run_F@2.8652", "run"), "crouchwalk": ("mocap_crouch_F@0.6906", "walk")}
LEGS = {"Pelvis": "Hips", "L Thigh": "LeftUpLeg", "L Calf": "LeftLeg", "L Foot": "LeftFoot", "L Toe0": "LeftToeBase",
        "R Thigh": "RightUpLeg", "R Calf": "RightLeg", "R Foot": "RightFoot", "R Toe0": "RightToeBase"}


def local(node: dict) -> tuple[np.ndarray, Rotation, np.ndarray]:
    if "matrix" in node:
        m = np.array(node["matrix"]).reshape(4, 4).T; s = np.linalg.norm(m[:3, :3], axis=0)
        return m[:3, 3], Rotation.from_matrix(m[:3, :3] / s), s
    return np.array(node.get("translation", (0, 0, 0)), float), Rotation.from_quat(node.get("rotation", (0, 0, 0, 1))), np.array(node.get("scale", (1, 1, 1)), float)


def main() -> None:
    setup_logging()
    glb = Glb(SOURCE); doc = glb.doc; nodes = doc["nodes"]
    parent = {c: i for i, n in enumerate(nodes) for c in n.get("children", [])}
    find = lambda bone: next(i for i, n in enumerate(nodes) if n.get("name", "").rsplit("_", 1)[0] == f"mixamorig:{bone}")
    ids = {ours: find(theirs) for ours, theirs in LEGS.items()}
    rest = {n: np.array(p) for n, p in json.loads(REST.read_text())["joints"].items()}

    def world(index: int, pose: dict) -> np.ndarray:
        """4x4 matrix of a node. `pose` replaces the translation or rotation of some nodes."""
        t, r, s = local(nodes[index]); t = pose.get((index, "translation"), t); r = pose.get((index, "rotation"), r)
        m = np.eye(4); m[:3, :3] = r.as_matrix() * s; m[:3, 3] = t
        return (world(parent[index], pose) if index in parent else np.eye(4)) @ m

    def rotation(m: np.ndarray) -> np.ndarray:
        return m[:3, :3] / np.linalg.norm(m[:3, :3], axis=0)

    skin = doc["skins"][0]
    accessor = doc["accessors"][skin["inverseBindMatrices"]]; view = doc["bufferViews"][accessor["bufferView"]]
    inverse = np.frombuffer(glb.blob, np.float32, accessor["count"] * 16, view.get("byteOffset", 0) + accessor.get("byteOffset", 0)).reshape(-1, 4, 4).transpose(0, 2, 1).astype(float)
    bind = {n: np.linalg.inv(inverse[skin["joints"].index(i)]) for n, i in ids.items()}
    # The skin sits below nodes that turn it upright. Take the turn that brings the bind pose upright from its own joints.
    up = np.mean([bind[f"{s} Thigh"][:3, 3] - bind[f"{s} Foot"][:3, 3] for s in "LR"], 0)
    left = bind["L Thigh"][:3, 3] - bind["R Thigh"][:3, 3]
    def basis(u, l):
        y = u / np.linalg.norm(u); x = l - y * (l @ y); x /= np.linalg.norm(x); return np.stack([x, y, np.cross(x, y)], 1)
    upright = np.diag([-1.0, 1.0, -1.0]) @ basis(up, left).T   # Left at -X, facing -Z.
    bind_rotation = {n: upright @ rotation(m) for n, m in bind.items()}
    unit_scale = np.linalg.norm(rest["L Thigh"] - rest["L Foot"]) / np.linalg.norm(up)

    def corrected(name: str, tip: str | None) -> np.ndarray:
        """From the rest direction of our bone to that of the source bone."""
        if tip is None:
            return np.eye(3)
        return between(rest[tip] - rest[name], upright @ (bind[tip][:3, 3] - bind[name][:3, 3]))
    tips = {"L Thigh": "L Calf", "R Thigh": "R Calf", "L Calf": "L Foot", "R Calf": "R Foot"}
    fix = {n: corrected(n, tips.get(n)) for n in ids}

    path = OUT / "motions.bin"; raw = path.read_bytes(); length = struct.unpack("<I", raw[:4])[0]
    header, blob = json.loads(raw[4:4 + length]), bytearray(raw[4 + length:])
    tracks = header["tracks"]
    stored = {}
    for name, clip in header["clips"].items():
        size = clip["frames"] * len(tracks) * 4
        q = np.frombuffer(blob, np.int16, size, clip["offset"]).reshape(clip["frames"], -1, 4) / 32767
        p = np.frombuffer(blob, np.int16, clip["frames"] * 3, clip["offset"] + size * 2).reshape(-1, 3) / 8192
        stored[name] = (q.copy(), p.copy())

    def foot_path(q: np.ndarray) -> np.ndarray:
        """Forward position of the left ankle relative to the hips."""
        turn = lambda n: Rotation.from_quat(q[:, tracks.index(n)])
        return (turn("L Thigh").apply(rest["L Calf"] - rest["L Thigh"]) + turn("L Calf").apply(rest["L Foot"] - rest["L Calf"]))[:, 2]

    for name, (source, trunk) in CLIPS.items():
        animation = next(a for a in doc["animations"] if a["name"] == source)
        curves = {}
        for channel in animation["channels"]:
            sampler = animation["samplers"][channel["sampler"]]
            curves[channel["target"]["node"], channel["target"]["path"]] = (glb.accessor(sampler["input"]).ravel().astype(float), glb.accessor(sampler["output"]).astype(float))
        duration = max(t[-1] for t, _ in curves.values()); frames = round(duration * 30)
        q_out, p_out = np.zeros((frames, len(tracks), 4)), np.zeros((frames, 3))
        for f in range(frames):
            pose = {}
            for key, (times, values) in curves.items():
                at = np.clip(f / 30, times[0], times[-1])
                pose[key] = Slerp(times, Rotation.from_quat(values))(at) if key[1] == "rotation" else np.array([np.interp(at, times, values[:, k]) for k in range(3)])
            placed = {n: world(i, pose) for n, i in ids.items()}
            for n, m in placed.items():
                q_out[f, tracks.index(n)] = Rotation.from_matrix(TURN @ rotation(m) @ bind_rotation[n].T @ fix[n]).as_quat()
            p_out[f] = placed["Pelvis"][:3, 3]
        p_out = p_out @ TURN.T
        speed = float(source.split("@")[1])
        # The world of the source is in its own units: measure the legs in the first frame.
        first = {n: world(i, {}) for n, i in ids.items()}
        p_out *= np.linalg.norm(rest["L Thigh"] - rest["L Calf"]) / np.linalg.norm(first["L Thigh"][:3, 3] - first["L Calf"][:3, 3])
        p_out -= p_out.mean(0) * [1, 0, 1]
        legs = [tracks.index(n) for n in ids]
        lent, _ = stored[trunk]
        # Trunk of the other clip, in step: the left foot is furthest forward at the same moment.
        shift = np.argmin(foot_path(q_out)) / frames - np.argmin(foot_path(lent)) / len(lent)
        for t in range(len(tracks)):
            if t not in legs:
                where = ((np.arange(frames) / frames - shift) % 1) * len(lent)
                ring = np.concatenate([lent[:, t], lent[:1, t]])
                q_out[:, t] = Slerp(np.arange(len(ring)), Rotation.from_quat(ring))(where).as_quat()
        for f in range(1, frames):
            flip = (q_out[f] * q_out[f - 1]).sum(-1) < 0; q_out[f][flip] *= -1
        # Set the mean height of the hips so that the lower ankle is at its rest height during most of the cycle.
        turn = lambda n: Rotation.from_quat(q_out[:, tracks.index(n)])
        ankles = np.stack([turn("Pelvis").apply(rest[f"{s} Thigh"] - rest["Pelvis"]) + turn(f"{s} Thigh").apply(rest[f"{s} Calf"] - rest[f"{s} Thigh"])
                           + turn(f"{s} Calf").apply(rest[f"{s} Foot"] - rest[f"{s} Calf"]) for s in "LR"])[..., 1]
        p_out[:, 1] += np.percentile(rest["L Foot"][1] - ankles.min(0), 90 if name == "run" else 50) - np.median(p_out[:, 1])
        LOG.info("%s: %d frames, %.2f m/s, hips %.3f m, left foot %.2f to %.2f m, knee %.0f degrees", name, frames, speed, p_out[:, 1].mean(),
                 foot_path(q_out).min(), foot_path(q_out).max(),
                 np.degrees((Rotation.from_quat(q_out[:, tracks.index("L Thigh")]).inv() * Rotation.from_quat(q_out[:, tracks.index("L Calf")])).magnitude().max()))
        header["clips"][name] = {"offset": 0, "frames": frames, "fps": 30, "speed": speed, "direction": -1.0}
        stored[name] = (q_out, p_out)
    blob = bytearray()
    for name, (q, p) in stored.items():
        header["clips"][name]["offset"] = len(blob)
        blob += np.round(q * 32767).astype(np.int16).tobytes() + np.round(p * 8192).astype(np.int16).tobytes()
        blob += b"\0" * (-len(blob) % 4)
    text = json.dumps(header, separators=(",", ":")).encode(); text += b" " * (-len(text) % 4)
    path.write_bytes(struct.pack("<I", len(text)) + text + bytes(blob))


if __name__ == "__main__":
    main()
