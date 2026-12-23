"""Fit downloaded soldiers to the game: python tools/enemies_import.py [--only rifleman] [--preview] [--no-textures]

The bodies are finished characters under CC BY 4.0 (see docs/credits/enemies.md). Each comes as one mesh on a 26 bone
skeleton, standing in a showcase pose. This script

1. turns every limb into the rest pose of the motion capture (the skeleton in `rest_pose.json`),
2. cuts the hands off, because they have no finger bones, and attaches the glove that the grips were solved for,
3. renames the bone weights to the bones of the game and splits the forearm for the wrist twist,
4. bakes occlusion, makes three levels of detail and writes `<look>.bin` in the format of enemies_build.py,
5. writes the maps as PNG for enemies_pack.py.

Everything here is in game axes: Y up, facing -Z, the soldier's left at -X.
"""
from __future__ import annotations

import argparse
import io
import json
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
from PIL import Image

import enemies_build as build
import enemies_hands as hands
from enemies_build import BONES, INDEX, TO_GAME, Model
from enemies_common import LOG, OUT, WORK, smooth, setup_logging
from weapons_guns import Glb

SOURCES = Path("/tmp/dl/soldiers")   # <name>.glb files, see docs/credits/enemies.md for where they come from.
REST = Path(__file__).with_name("rest_pose.json")
TURN = np.diag([-1.0, 1.0, -1.0])    # The sources face +Z.
FORWARD = np.array([0.0, 0.0, -1.0])
GLOVE_MAP = 1024
CLOTH_TILE = 0.022                   # Metres across one tile of the cloth detail, which has four ripstop squares.
TARGETS = (26000, 9500, 3000)        # Triangles per level.

#: Source bone to game bone. Whatever is missing follows its parent.
RENAME = {"Root": "Pelvis", "Hips": "Pelvis", "Spine": "Spine", "Spine1": "Spine1", "Spine2": "Spine2", "Neck": "Neck", "Head": "Head", "Eyes": "Head"}
for _side, _letter in (("Left", "L"), ("Right", "R")):
    RENAME |= {f"{_side}Shoulder": f"{_letter} Clavicle", f"{_side}Arm": f"{_letter} UpperArm", f"{_side}ForeArm": f"{_letter} Forearm",
               f"{_side}Hand": f"{_letter} Hand", f"{_side}Thumb": f"{_letter} Hand", f"{_side}UpLeg": f"{_letter} Thigh", f"{_side}Leg": f"{_letter} Calf",
               f"{_side}Foot": f"{_letter} Foot", f"{_side}ToeBase": f"{_letter} Toe0"}


@dataclass
class Recipe:
    """What one soldier type is made from."""
    source: str
    crop: tuple = (1.0, 1.0)          # Share of the atlas that is used, from its upper left corner.
    size: tuple = (2048, 2048)        # Size of the body maps.
    colour: str = ""                  # File with another colouring of the same atlas.
    tone: tuple = (1.0, 1.0, 1.0)     # Multiplied onto the colour map.
    saturation: float = 1.0
    lift: float = 0.0                 # Grey levels added to black, fading out at 90: near-black kit has no shape in shade.
    glove_tone: tuple = (1.0, 1.0, 1.0)
    scale: float = 1.03               # Brings the soldier to about 1.80 m, helmet included.
    cut: float = 0.0                  # Metres past the wrist joint where the sleeve ends.
    joints: dict = field(default_factory=dict)  # Joints that the source skeleton has in the wrong place, in source metres.
    hips: tuple = ()                  # Heights between which the weight moves from the pelvis to the thighs, for such a skeleton.


#: The automatic skeleton of this source has its hips at mid-thigh.
RIDGE = {"Pelvis": (0, 0.92, 0), "Spine": (0, 1.00, 0), "Spine1": (0, 1.12, 0), "Spine2": (0, 1.25, 0),
         "L Thigh": (-0.10, 0.88, 0), "R Thigh": (0.10, 0.88, 0), "L Calf": (-0.11, 0.48, -0.03), "R Calf": (0.11, 0.48, -0.03)}

RECIPES = {
    "rifleman": Recipe("op3", glove_tone=(1.7, 1.6, 1.4), lift=14, crop=(1.0, 0.5), size=(4096, 2048), saturation=0.62, tone=(0.92, 0.88, 0.80)),
    "assaulter": Recipe("op4", glove_tone=(1.1, 1.1, 1.1), scale=1.02, saturation=0.72, tone=(0.98, 0.96, 0.92)),
    "heavy": Recipe("op2", glove_tone=(1.15, 1.18, 1.1), lift=26, crop=(1.0, 0.5), size=(4096, 2048), scale=1.04, saturation=0.8),
    "marksman": Recipe("ridge", glove_tone=(1.5, 1.35, 1.1), lift=20, scale=1.04, saturation=0.72, tone=(1.06, 1.0, 0.92), joints=RIDGE, hips=(0.95, 0.76)),
}


def unit(v: np.ndarray) -> np.ndarray:
    return v / max(np.linalg.norm(v), 1e-9)


def frame(along: np.ndarray, across: np.ndarray) -> np.ndarray:
    """Columns: the bone direction, the hinge axis made perpendicular to it, and their cross product."""
    a = unit(along); b = unit(across - a * (across @ a))
    return np.stack([a, b, np.cross(a, b)], 1)


def between(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    """Smallest rotation that takes direction `a` to direction `b`."""
    a, b = unit(a), unit(b); v = np.cross(a, b); c = a @ b
    k = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + k + k @ k / max(1 + c, 1e-6)


def matrices(glb: Glb, index: int) -> np.ndarray:
    accessor = glb.doc["accessors"][index]; view = glb.doc["bufferViews"][accessor["bufferView"]]
    start = view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
    return np.frombuffer(glb.blob, np.float32, accessor["count"] * 16, start).reshape(-1, 4, 4).transpose(0, 2, 1).astype(float)


def read_source(recipe: Recipe) -> dict:
    """The most detailed mesh, its joints by game name and its weights on the game's bones."""
    glb = Glb(SOURCES / f"{recipe.source}.glb"); doc = glb.doc
    node = next(n for n in doc["nodes"] if n.get("name") == "personaje_LOD0")
    primitive = doc["meshes"][node["mesh"]]["primitives"][0]
    skin = doc["skins"][node["skin"]]
    names = [doc["nodes"][j]["name"] for j in skin["joints"]]
    rest = np.linalg.inv(matrices(glb, skin["inverseBindMatrices"]))[:, :3, 3] @ TURN.T
    joints = {RENAME[n]: p for n, p in zip(names, rest) if n not in ("Root", "Eyes") and "Thumb" not in n}
    joints |= {name: np.array(p, float) for name, p in recipe.joints.items()}
    at = {k: glb.accessor(v) for k, v in primitive["attributes"].items() if not k.startswith("_")}
    weights = np.zeros((len(at["POSITION"]), len(BONES)))
    column = np.array([INDEX[RENAME[n]] for n in names])
    for k in range(4):
        np.add.at(weights, (np.arange(len(weights)), column[at["JOINTS_0"][:, k]]), at["WEIGHTS_0"][:, k].astype(float))
    if recipe.hips:
        y, x = at["POSITION"][:, 1], -at["POSITION"][:, 0]
        columns = [INDEX["Pelvis"], INDEX["L Thigh"], INDEX["R Thigh"]]
        total = weights[:, columns].sum(1)
        leg = smooth(recipe.hips[0], recipe.hips[1], y); right = smooth(-0.03, 0.03, x)
        weights[:, columns] = np.stack([1 - leg, leg * (1 - right), leg * right], 1) * total[:, None]
    images = {}
    material = doc["materials"][primitive["material"]]; pbr = material["pbrMetallicRoughness"]
    for kind, slot in (("color", pbr["baseColorTexture"]), ("normal", material["normalTexture"]), ("orm", pbr["metallicRoughnessTexture"])):
        view = doc["bufferViews"][doc["images"][doc["textures"][slot["index"]]["source"]]["bufferView"]]
        start = view.get("byteOffset", 0)
        images[kind] = Image.open(io.BytesIO(glb.blob[start:start + view["byteLength"]])).convert("RGB")
    return {"position": at["POSITION"].astype(float) @ TURN.T, "normal": at["NORMAL"].astype(float) @ TURN.T, "uv": at["TEXCOORD_0"].astype(float),
            "triangles": glb.accessor(primitive["indices"]).reshape(-1, 3).astype(int), "weights": weights / weights.sum(1, keepdims=True),
            "joints": joints, "images": images}


def unpose(source: dict, rest: dict, scale: float) -> dict:
    """Turn the limbs from the showcase pose into the rest pose. @return the new joints of the 24 body bones."""
    old = source["joints"]
    turn = {name: np.eye(3) for name in BONES[:24]}
    for side in "LR":
        arm = [f"{side} {b}" for b in ("UpperArm", "Forearm", "Hand")]
        clavicle = f"{side} Clavicle"
        turn[clavicle] = between(old[arm[0]] - old[clavicle], rest[arm[0]] - rest[clavicle])
        was = [old[arm[1]] - old[arm[0]], old[arm[2]] - old[arm[1]]]
        goal = [rest[arm[1]] - rest[arm[0]], rest[arm[2]] - rest[arm[1]]]
        # The hinge of the elbow: the forearm folds forward, so the axis is perpendicular to the arm and to forward.
        hinge = np.cross(was[0], was[1]) if np.linalg.norm(np.cross(unit(was[0]), unit(was[1]))) > 0.3 else np.cross(was[0], FORWARD)
        for bone, before, after in zip(arm[:2], was, goal):
            turn[bone] = frame(after, np.cross(goal[0], FORWARD)) @ frame(before, hinge).T
        turn[f"{side} ForeTwist"] = turn[f"{side} Hand"] = turn[f"{side} Forearm"]
        chain = [f"{side} {b}" for b in ("Thigh", "Calf", "Foot", "Toe0")]
        for bone, tip in zip(chain[:2], chain[1:3]):
            turn[bone] = between(old[tip] - old[bone], rest[tip] - rest[bone])
        level = np.array([1, 0, 1])
        turn[chain[2]] = turn[chain[3]] = between((old[chain[3]] - old[chain[2]]) * level, (rest[chain[3]] - rest[chain[2]]) * level)
    joints = {"Pelvis": np.array(rest["Pelvis"])}
    for i, name in enumerate(BONES[:24]):
        if i and "ForeTwist" not in name:
            parent = BONES[build.PARENTS[i]].replace("ForeTwist", "Forearm")
            joints[name] = joints[parent] + turn[parent] @ (old[name] - old[parent]) * scale
    origin = {**joints, "Pelvis": joints["L Thigh"] * 0.5 + joints["R Thigh"] * 0.5}
    before = {**old, "Pelvis": old["L Thigh"] * 0.5 + old["R Thigh"] * 0.5}
    position, normal = np.zeros_like(source["position"]), np.zeros_like(source["normal"])
    for i, name in enumerate(BONES[:24]):
        w = source["weights"][:, i:i + 1]
        if w.any():
            position += w * ((source["position"] - before[name]) @ turn[name].T * scale + origin[name])
            normal += w * (source["normal"] @ turn[name].T)
    source["position"], source["normal"] = position, normal / np.maximum(np.linalg.norm(normal, axis=1, keepdims=True), 1e-9)
    # Stand on the floor under the hips of the clips. The leg lengths may differ, because the rig solves the legs itself.
    middle = joints["L Thigh"] * 0.5 + joints["R Thigh"] * 0.5
    shift = np.array([-middle[0], -np.percentile(source["position"][:, 1], 0.2), rest["L Thigh"][2] - middle[2]])
    source["position"] += shift
    joints = {name: p + shift for name, p in joints.items()}
    LOG.info("hips %.3f, ankles %.3f, top %.3f", joints["L Thigh"][1], joints["L Foot"][1], source["position"][:, 1].max())
    joints["Pelvis"] = np.array(rest["Pelvis"])
    for side in "LR":
        joints[f"{side} ForeTwist"] = joints[f"{side} Forearm"] * 0.45 + joints[f"{side} Hand"] * 0.55
    return joints


def split_forearm(source: dict, joints: dict) -> None:
    """Half of the wrist twist goes to the forearm, or the sleeve would wring out."""
    w = source["weights"]
    for side in "LR":
        fore, twist, hand = (INDEX[f"{side} {b}"] for b in ("Forearm", "ForeTwist", "Hand"))
        a, b = joints[f"{side} Forearm"], joints[f"{side} Hand"]
        t = np.clip((source["position"] - a) @ (b - a) / ((b - a) @ (b - a)), 0, 1)
        share = np.clip((t - 0.30) / 0.5, 0, 1)
        total = w[:, fore] + w[:, hand]   # The hand itself is gone. What is left of its weight belongs to the sleeve.
        w[:, twist] = total * share; w[:, fore] = total * (1 - share); w[:, hand] = 0


def cloth_repeat(source: dict, uv: np.ndarray) -> list:
    """Repeats of the cloth tile over the map in u and v, from the median texel density of the mesh."""
    t = source["triangles"]; p = source["position"]
    e1, e2 = p[t[:, 1]] - p[t[:, 0]], p[t[:, 2]] - p[t[:, 0]]
    d1, d2 = uv[t[:, 1]] - uv[t[:, 0]], uv[t[:, 2]] - uv[t[:, 0]]
    area = np.linalg.norm(np.cross(e1, e2), axis=1); flat = np.abs(d1[:, 0] * d2[:, 1] - d1[:, 1] * d2[:, 0])
    good = (area > 1e-7) & (flat > 1e-9)
    order = np.argsort((area / np.maximum(flat, 1e-12))[good]); weight = np.cumsum(area[good][order])
    metres = np.sqrt((area[good] / flat[good])[order][np.searchsorted(weight, weight[-1] / 2)])  # Metres per unit of a square map.
    return [metres / CLOTH_TILE] * 2


def assemble(name: str, recipe: Recipe, rest: dict, frames: dict) -> tuple[Model, dict, dict, list]:
    """Body without hands plus the gloves, in Blender axes as enemies_build expects."""
    source = read_source(recipe)
    joints = unpose(source, rest, recipe.scale)
    tri = source["triangles"]
    keep = np.ones(len(tri), bool)
    for side in "LR":
        wrist = joints[f"{side} Hand"]; along = unit(wrist - joints[f"{side} Forearm"])
        beyond = (source["position"] - wrist) @ along > recipe.cut
        own = source["weights"][:, [INDEX[f"{side} Hand"], INDEX[f"{side} Forearm"]]].sum(1) > 0.5
        keep &= ~(beyond & own)[tri].any(1)
    split_forearm(source, joints)
    uv = source["uv"] / recipe.crop
    uv = np.stack([uv[:, 0], 1 - uv[:, 1]], 1)
    repeat = cloth_repeat(source, uv)
    ratio = recipe.size[0] / recipe.size[1]
    repeat = [repeat[0] * np.sqrt(ratio), repeat[1] / np.sqrt(ratio)]
    back = TO_GAME  # Its own inverse up to transposition: rows are game axes.
    model = Model()
    t = tri[keep]
    model.add(source["position"][t] @ back, source["normal"][t] @ back, uv[t], source["weights"][t].astype(np.float32), 0)
    glove = hands.glove()
    for side in "LR":
        m = frames[side] @ (hands.MIRROR if side == "L" else np.eye(3))
        wrist = joints[f"{side} Hand"]
        t = glove["triangles"][:, ::-1] if side == "L" else glove["triangles"]
        w = np.zeros((len(glove["vertices"]), len(BONES)), np.float32)
        w[:, [INDEX[f"{side} Hand"], INDEX[f"{side} ForeTwist"]] + [INDEX[f"{side} {b}"] for b in hands.BONES]] = glove["weights"]
        model.add((glove["vertices"] @ m.T + wrist)[t] @ back, (glove["normals"] @ m.T)[t] @ back, glove["uv"][t], w[t], 1)
        joints |= {f"{side} {finger}{j}": m @ glove["points"][finger][j] + wrist for finger in hands.FINGERS for j in range(3)}
    return model, joints, source["images"], repeat


def paint(name: str, recipe: Recipe, images: dict) -> None:
    """Body maps cut from the atlas, and the glove maps of the first-person arm in the tone of the look."""
    if recipe.colour:
        images["color"] = Image.open(SOURCES / recipe.colour).convert("RGB")
    for kind, image in images.items():
        box = (0, 0, round(image.width * recipe.crop[0]), round(image.height * recipe.crop[1]))
        image = image.crop(box).resize(recipe.size, Image.LANCZOS)
        if kind == "color" and (recipe.tone != (1, 1, 1) or recipe.saturation != 1):
            pixels = np.asarray(image, np.float32); grey = pixels.mean(2, keepdims=True)
            image = Image.fromarray(np.clip((grey + (pixels - grey) * recipe.saturation) * recipe.tone, 0, 255).astype(np.uint8))
        if kind == "color" and recipe.lift:
            pixels = np.asarray(image, np.float32); dark = np.clip(1 - pixels.mean(2, keepdims=True) / 90, 0, 1)
            image = Image.fromarray(np.clip(pixels + recipe.lift * dark, 0, 255).astype(np.uint8))
        image.save(WORK / f"{name}_body_{kind}.png")
        image = Image.open(hands.ARM.with_name(f"glove_{kind}.webp")).convert("RGB").resize((1024, 1024), Image.LANCZOS)
        if kind == "color":
            image = Image.fromarray(np.clip(np.asarray(image, np.float32) * recipe.glove_tone, 0, 255).astype(np.uint8))
        image.save(WORK / f"{name}_gear_{kind}.png")


def levels_of(mesh: dict) -> list[np.ndarray]:
    """Three levels. The body is reduced on its own, so that the fingers keep their triangles."""
    out = [[] for _ in TARGETS]
    for material, shares in ((0, (1.0, 1.0, 1.0)), (1, (1.0, 0.34, 0.10))):
        chosen = mesh["triangles"][mesh["material"] == material]
        wanted = [min(len(chosen), t if material == 0 else int(len(chosen) * s)) for t, s in zip(TARGETS, shares)]
        for level, part in zip(out, build.simplify({**mesh, "triangles": chosen}, wanted)):
            level.append(part)
    return [np.concatenate(level) for level in out]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--only", help="comma-separated looks")
    parser.add_argument("--preview", action="store_true", help="render pictures to /tmp/enemies/w")
    parser.add_argument("--no-textures", action="store_true")
    args = parser.parse_args()
    setup_logging()
    pose = json.loads(REST.read_text())
    rest = {name: np.array(p) for name, p in pose["joints"].items()}
    frames = {side: np.array(m).reshape(3, 3) for side, m in pose["hands"].items()}
    for name, recipe in RECIPES.items():
        if args.only and name not in args.only.split(","):
            continue
        model, joints, images, repeat = assemble(name, recipe, rest, frames)
        mesh = build.weld(model)
        if not args.no_textures:
            paint(name, recipe, images)
        levels = levels_of(mesh)
        occlusion = build.ambient_occlusion(mesh["position"], mesh["normal"], mesh["triangles"], np.arange(len(mesh["position"])), rays=24)
        blender = {n: p @ TO_GAME for n, p in joints.items()}
        build.write_binary(OUT / f"{name}.bin", mesh, occlusion, levels, blender, ((),), hand_frames=frames, cloth=[repeat, [30, 30]])
        if args.preview:
            build.preview(name, mesh, occlusion)


if __name__ == "__main__":
    main()
