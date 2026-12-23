"""Turn a finished pair of first-person arms into arm.glb: python tools/weapons_handarm.py --source scene.gltf

Source: "FPS AK-74m animations" by Cransh, CC BY 4.0 (see docs/credits/weapons.md): a glove and sleeve on one map.
The game needs one right arm on the skeleton that ArmRig.js, clips.js and poses.js know, so the script

1. takes the right arm in its bind pose and scales it to the hand size of the old skeleton,
2. turns every bone until the hand lies in the rest pose of that skeleton, which keeps all finger poses valid,
3. writes glove and sleeve as two meshes with the same map and the bone lengths of the new hand.

The game mirrors the result for the left hand.
"""
from __future__ import annotations

import argparse
import json
import logging
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.spatial.transform import Rotation

sys.path.insert(0, str(Path(__file__).resolve().parent))
import weapons_arms as arms  # noqa: E402
from weapons_guns import Glb  # noqa: E402

LOG = logging.getLogger("weapons_handarm")
ROOT = Path(__file__).resolve().parent.parent
SKELETON = Path(__file__).with_name("arm_rest.json")   # Bones of the first arm.glb: name, parent, matrix.
SIZE = 2048
GLOVE = 0.80   # The gloves are thick for their finger length: at this size the palm is as wide as the old one.
UPPER, FORE = 0.285, 0.279                             # Bone lengths that ArmRig.js solves with.
#: First bone number of each finger in the source: metacarpal, then three phalanges. The thumb has no fourth bone.
CHAINS = {"middle": 8, "index": 4, "ring": 12, "pinky": 16, "thumb": 20}
PARTS = ("metacarpal", "phalanx-proximal", "phalanx-intermediate", "phalanx-distal", "tip")
THUMB = ("metacarpal", "phalanx-proximal", "phalanx-distal", "tip")


class Gltf(Glb):
    """The same reader for a .gltf with a .bin beside it."""

    def __init__(self, path: Path):
        self.doc = json.loads(path.read_text()); self.blob = (path.parent / self.doc["buffers"][0]["uri"]).read_bytes()

    def matrices(self, index: int) -> np.ndarray:
        a = self.doc["accessors"][index]; view = self.doc["bufferViews"][a["bufferView"]]
        return np.frombuffer(self.blob, np.float32, a["count"] * 16, view.get("byteOffset", 0) + a.get("byteOffset", 0)).reshape(-1, 4, 4).transpose(0, 2, 1).astype(float)


def unit(v):
    return v / np.linalg.norm(v)


def basis(forward, back) -> np.ndarray:
    """Columns x, y, z with -z along `forward` and y toward `back`."""
    z = -unit(forward); x = unit(np.cross(back, z)); return np.stack([x, np.cross(z, x), z], 1)


def palm_frame(wrist, index, middle, pinky, thumb) -> np.ndarray:
    """Frame of a right hand from its knuckles. The thumb side is -x."""
    across = pinky - index
    return basis(middle - wrist, np.cross(across, -(middle - wrist)) * -1)


def stem(finger: str) -> str:
    return "thumb" if finger == "thumb" else f"{finger}-finger"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--out", type=Path, default=ROOT / "public/assets/weapons")
    parser.add_argument("--geometry-only", action="store_true")
    parser.add_argument("--tone", type=float, nargs=3, default=(1.0, 1.0, 1.0))
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    if not SKELETON.exists():
        save_skeleton(ROOT / "public/assets/weapons/arm.glb")
    old = {b["name"]: np.array(b["matrix"]) for b in json.loads(SKELETON.read_text())}
    order = [(b["name"], b["parent"]) for b in json.loads(SKELETON.read_text())]

    source = Gltf(args.source); doc = source.doc
    node = next(n for n in doc["nodes"] if "mesh" in n and doc["meshes"][n["mesh"]]["name"].startswith("arms"))
    skin = doc["skins"][node["skin"]]; names = [doc["nodes"][j]["name"] for j in skin["joints"]]
    primitive = doc["meshes"][node["mesh"]]["primitives"][0]; at = primitive["attributes"]
    position, normal, uv = (source.accessor(at[k]).astype(float) for k in ("POSITION", "NORMAL", "TEXCOORD_0"))
    triangles = source.accessor(primitive["indices"]).reshape(-1, 3).astype(int)
    joints, weights = source.accessor(at["JOINTS_0"]).astype(int), source.accessor(at["WEIGHTS_0"]).astype(float)
    if weights.max() > 1.5:
        weights /= {5121: 255, 5123: 65535}[doc["accessors"][at["WEIGHTS_0"]]["componentType"]]
    bind = {n: np.linalg.inv(m)[:3, 3] for n, m in zip(names, source.matrices(skin["inverseBindMatrices"])) if np.linalg.norm(m[:3, 0]) < 50}
    right = np.zeros(len(position))
    for k in range(4):
        right += weights[:, k] * np.array(["_R" in n or ".R" in n for n in names])[joints[:, k]]
    keep = (right > 0.5)[triangles].all(1)
    used = np.unique(triangles[keep]); index = np.full(len(position), -1); index[used] = np.arange(len(used))
    position, normal, uv, joints, weights, triangles = position[used], normal[used], uv[used], joints[used], weights[used], index[triangles[keep]]
    LOG.info("right arm: %d vertices, %d triangles, box %s %s", len(position), len(triangles), position.min(0).round(3), position.max(0).round(3))

    def bone(number: int) -> str:
        return next(n for n in names if n.startswith(f"Bone_R.{number:03d}_"))

    find = lambda start: next(n for n in names if n.startswith(start))  # noqa: E731
    points = {"hand": bind[find("Hand_R")], "twist": bind[find("BoneTwist_02.R")], "upper": bind[find("UpArm_R")]}
    owner = {find("Hand_R"): "hand", find("BoneTwist_01.R"): "twist", find("BoneTwist_02.R"): "twist", find("BoneTwist_03.R"): "fore",
             find("Forearm_R"): "fore", find("UpArm_R"): "upper", find("Arm_R"): "upper"}
    # The elbow itself is not stored, because its matrix is empty: take the start of the first twist bone.
    points["fore"] = bind[find("BoneTwist_03.R")]
    for finger, first in CHAINS.items():
        parts = THUMB if finger == "thumb" else PARTS
        for k, part in enumerate(parts[:-1]):
            name = f"{stem(finger)}-{part}"; points[name] = bind[bone(first + k)]; owner[bone(first + k)] = name
    dense = {name: np.zeros(len(position)) for name, _ in order}
    for k in range(4):
        for j, n in enumerate(names):
            if n in owner:
                dense[owner[n]] += weights[:, k] * (joints[:, k] == j)
            elif weights[joints[:, k] == j, k].sum() > 0:
                LOG.info("unmapped bone %s, weight %.1f", n, weights[joints[:, k] == j, k].sum())
    knuckle = lambda p, f: p[f"{f}-finger-phalanx-proximal"]  # noqa: E731
    at_old = {n: m[:3, 3] for n, m in old.items()}
    # Size from the fingers. The hand joint of the source lies up the sleeve, so the wrist is placed from the knuckles.
    phalanx = lambda p, f: np.linalg.norm(p[f"{f}-finger-phalanx-distal"] - knuckle(p, f))  # noqa: E731
    scale = np.mean([phalanx(at_old, f) / phalanx(points, f) for f in ("index", "middle", "ring")]) * GLOVE
    middle = knuckle(points, "middle")
    points["hand"] = middle + unit(points["hand"] - middle) * np.linalg.norm(knuckle(at_old, "middle") - at_old["hand"]) / scale
    # Tips: the farthest skin of each last bone along the finger.
    for finger in CHAINS:
        last = f"{stem(finger)}-phalanx-distal"
        chosen = position[dense[last] > 0.8]; along = unit(chosen.mean(0) - points[last])
        points[f"{stem(finger)}-tip"] = points[last] + along * (((chosen - points[last]) @ along).max() - 0.008 / scale)

    lengths = {f: [round(float(np.linalg.norm(points[f"{stem(f)}-{b}"] - points[f"{stem(f)}-{a}"]) * scale), 4) for a, b in zip((THUMB if f == "thumb" else PARTS)[:-1], (THUMB if f == "thumb" else PARTS)[1:])] for f in CHAINS}
    LOG.info("scale %.3f, elbow to wrist %.3f m, finger bones %s", scale, np.linalg.norm(points["hand"] - points["fore"]) * scale, lengths)
    frame = lambda p: palm_frame(p["hand"], knuckle(p, "index"), knuckle(p, "middle"), knuckle(p, "pinky"), p["thumb-phalanx-distal"])  # noqa: E731
    turn = {"hand": frame(at_old) @ frame(points).T}
    if np.linalg.det(turn["hand"]) < 0:
        raise SystemExit("the hands are mirrored")
    new = {"hand": at_old["hand"].copy()}
    # Forearm and upper arm: along the axis of the old skeleton, keeping the roll of the hand.
    axis_old = unit(at_old["hand"] - at_old["fore"])
    for name, a, b in (("fore", "fore", "hand"), ("upper", "upper", "fore")):
        d = turn["hand"] @ unit(points[b] - points[a])
        turn[name] = arms_between(d, axis_old) @ turn["hand"]
    turn["twist"] = turn["fore"]
    new["fore"] = new["hand"] - axis_old * np.linalg.norm(points["hand"] - points["fore"]) * scale
    new["twist"] = new["hand"] - axis_old * np.linalg.norm(points["hand"] - points["twist"]) * scale
    new["upper"] = new["fore"] - axis_old * np.linalg.norm(points["fore"] - points["upper"]) * scale
    for finger in CHAINS:
        parts = THUMB if finger == "thumb" else PARTS
        chain = [f"{stem(finger)}-{p}" for p in parts]
        # The metacarpals of the source start in the wrist. The first knuckle follows the hand as it is.
        start = chain[0] if finger == "thumb" else chain[1]
        turn[chain[0]] = turn["hand"]
        new[start] = new["hand"] + turn["hand"] @ (points[start] - points["hand"]) * scale
        moving = chain if finger == "thumb" else chain[1:]
        for a, b in zip(moving[:-1], moving[1:]):
            want, have = unit(at_old[b] - at_old[a]), turn["hand"] @ unit(points[b] - points[a])
            turn[a] = arms_between(have, want) @ turn["hand"]
            new[b] = new[a] + want * np.linalg.norm(points[b] - points[a]) * scale
        if finger != "thumb":
            new[chain[0]] = new["hand"] + (at_old[chain[0]] - at_old["hand"])

    moved, turned = np.zeros_like(position), np.zeros_like(normal); total = np.zeros(len(position))
    for name, w in dense.items():
        if name in turn and w.any() and name in new:
            pivot = points["hand"] if name.endswith("finger-metacarpal") else points[name]
            goal = new["hand"] if name.endswith("finger-metacarpal") else new[name]
            moved += w[:, None] * ((position - pivot) @ turn[name].T * scale + goal); turned += w[:, None] * (normal @ turn[name].T); total += w
    moved /= total[:, None]; turned /= np.linalg.norm(turned, axis=1, keepdims=True)

    # Bones keep the old rotations and take the new joints. Arm bones sit where ArmRig.js puts them at run time.
    bones, place = [], {}
    run_time = {"upper": at_old["hand"] - axis_old * (UPPER + FORE), "fore": at_old["hand"] - axis_old * FORE, "twist": at_old["hand"] - axis_old * FORE / 2}
    for i, (name, parent) in enumerate(order):
        m = old[name].copy(); m[:3, 3] = run_time.get(name, new[name]); bones.append((name, parent, m)); place[name] = i
    # Slide the sleeve along the arm so that its elbow lies on the elbow of the rig.
    along = (moved - at_old["hand"]) @ -axis_old
    LOG.info("sleeve reaches %.3f m behind the wrist, elbow of the source at %.3f m", along.max(), np.linalg.norm(new["hand"] - new["fore"]))
    matrix = np.zeros((len(position), len(bones)))
    for name, w in dense.items():
        matrix[:, place["hand" if name.endswith("finger-metacarpal") else name]] += w
    matrix /= matrix.sum(1, keepdims=True)
    reach = matrix[:, [place[n] for n in ("hand", "twist", "fore", "upper")]]
    s = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))  # noqa: E731
    behind = along > 0.03   # Arm weights by distance, because the runtime elbow is not where the source has it.
    elbow = s(FORE - 0.045, FORE + 0.045, along); twist = s(0.02, 0.05, along) * (1 - s(0.10, 0.20, along))
    fresh = np.stack([1 - s(0.02, 0.05, along), twist, np.maximum(1 - elbow - twist - (1 - s(0.02, 0.05, along)), 0), elbow], 1)
    matrix[np.ix_(behind, [place[n] for n in ("hand", "twist", "fore", "upper")])] = (fresh / fresh.sum(1, keepdims=True))[behind]
    del reach
    j4, w4 = arms.top_four(matrix)
    # The cuff of the glove divides the map: triangles that follow the arm are sleeve.
    sleeve = (along[triangles] > np.percentile(along, 0) + 1e9).all(1)
    parts = []
    for name, chosen in (("glove", ~sleeve), ("sleeve", sleeve)):
        t = triangles[chosen]
        if not len(t):
            continue
        ids = np.unique(t); remap = np.zeros(len(position), int); remap[ids] = np.arange(len(ids))
        parts.append((name, moved[ids], turned[ids], uv[ids], j4[ids], w4[ids], remap[t]))
    face = np.cross(moved[triangles[:, 1]] - moved[triangles[:, 0]], moved[triangles[:, 2]] - moved[triangles[:, 0]])
    LOG.info("faces that agree with their normals: %.0f%%", 100 * ((face * turned[triangles].mean(1)).sum(1) > 0).mean())
    arms.write_glb(args.out / "arm.glb", parts, bones)
    if not args.geometry_only:
        textures(args.source, doc, args.out, args.tone)


def arms_between(a, b) -> np.ndarray:
    """Smallest rotation from direction a to b."""
    a, b = unit(a), unit(b); v = np.cross(a, b); k = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + k + k @ k / max(1 + a @ b, 1e-6)


def save_skeleton(path: Path) -> None:
    """Keep the bones of the procedural arm, because the finger poses were authored for them."""
    nodes = Glb(path).doc["nodes"]; out = []

    def visit(i, parent, matrix):
        m = np.eye(4); m[:3, :3] = Rotation.from_quat(nodes[i].get("rotation", (0, 0, 0, 1))).as_matrix(); m[:3, 3] = nodes[i].get("translation", (0, 0, 0))
        world = matrix @ m; out.append({"name": nodes[i]["name"], "parent": parent, "matrix": world.round(7).tolist()}); me = len(out) - 1
        for child in nodes[i].get("children", []):
            visit(child, me, world)
    visit(next(i for i, n in enumerate(nodes) if n["name"] == "upper"), None, np.eye(4))
    SKELETON.write_text(json.dumps(out, indent=0))


def textures(source: Path, doc: dict, out: Path, tone) -> None:
    """The three maps at the size the game uses. Channels are already in the glTF order: roughness green, metal blue."""
    material = next(m for m in doc["materials"] if m["name"] == "arms"); pbr = material["pbrMetallicRoughness"]
    for suffix, slot, quality in (("color", pbr["baseColorTexture"], 90), ("normal", material["normalTexture"], 93), ("orm", pbr["metallicRoughnessTexture"], 88)):
        image = Image.open(source.parent / doc["images"][doc["textures"][slot["index"]]["source"]]["uri"]).convert("RGB").resize((SIZE, SIZE), Image.LANCZOS)
        if suffix == "color":
            image = Image.fromarray(np.clip(np.asarray(image, np.float32) * tone, 0, 255).astype(np.uint8))
        image.save(out / f"glove_{suffix}.webp", quality=quality, method=6)
        LOG.info("%s: %.0f KB", f"glove_{suffix}.webp", (out / f"glove_{suffix}.webp").stat().st_size / 1024)


if __name__ == "__main__":
    main()
