"""Prepare the licensed gun models: drop parts, split nodes, regrade the finish, remove maker's marks and add wear.

The sources are game-ready GLBs whose parts already sit in gun space (origin at the grip, muzzle toward -Z).
Every map is repainted per texel from its 3D position, so a receiver can turn black while the furniture stays tan.

    tools/heavy.sh python tools/weapons_guns.py --source /tmp/dl/fcw/.../models --out public/assets/weapons [--only smg]
"""
from __future__ import annotations

import argparse
import io
import json
import logging
import struct
import sys
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

sys.path.insert(0, str(Path(__file__).resolve().parent))
import weapons_texlib as tx  # noqa: E402
from weapons_glb import write_static_glb  # noqa: E402

LOG = logging.getLogger("weapons_guns")
SIZE = 2048
BLACK, EARTH, DARK_STEEL, POLYMER, OLIVE = ([0.024, 0.0245, 0.026], [0.205, 0.150, 0.094], [0.050, 0.050, 0.051], [0.021, 0.0212, 0.022], [0.082, 0.086, 0.047])


class Glb:
    """Just enough of a GLB reader for these files."""

    def __init__(self, path: Path):
        raw = path.read_bytes()
        n = struct.unpack("<I", raw[12:16])[0]
        self.doc, self.blob = json.loads(raw[20:20 + n]), raw[28 + n:]

    def accessor(self, index):
        a = self.doc["accessors"][index]
        view = self.doc["bufferViews"][a["bufferView"]]
        dtype = np.dtype({5121: np.uint8, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}[a["componentType"]])
        width = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}[a["type"]]
        start = view.get("byteOffset", 0) + a.get("byteOffset", 0)
        stride = view.get("byteStride", dtype.itemsize * width)
        rows = np.frombuffer(self.blob, np.uint8)[start:]
        take = np.arange(a["count"])[:, None] * stride + np.arange(dtype.itemsize * width)
        return np.frombuffer(rows[take].tobytes(), dtype).reshape(a["count"], width)

    def image(self, texture):
        source = self.doc["images"][self.doc["textures"][texture["index"]]["source"]]
        view = self.doc["bufferViews"][source["bufferView"]]
        start = view.get("byteOffset", 0)
        picture = Image.open(io.BytesIO(self.blob[start:start + view["byteLength"]])).convert("RGB")
        return np.asarray(picture.resize((SIZE, SIZE), Image.LANCZOS), np.float32) / 255

    def parts(self):
        """Yield (node name, material index, position, normal, uv) with one row per triangle corner."""
        for node in self.doc["nodes"]:
            if "mesh" not in node:
                continue
            for primitive in self.doc["meshes"][node["mesh"]]["primitives"]:
                at = primitive["attributes"]
                if "TEXCOORD_0" not in at:
                    continue
                count = self.doc["accessors"][at["POSITION"]]["count"]
                index = self.accessor(primitive["indices"]).ravel().astype(int) if "indices" in primitive else np.arange(count)
                yield node["name"], primitive["material"], self.accessor(at["POSITION"])[index].astype(float), self.accessor(at["NORMAL"])[index].astype(float), self.accessor(at["TEXCOORD_0"])[index].astype(float)


@dataclass
class Gun:
    """Recipe for one gun."""

    source: str
    nodes: dict                      # (source node, material name) -> (output node, texture set)
    finish: object                   # function(set name, position, normal, luma, colour) -> list of (mask, colour, rough, metal, keep)
    erase: list = field(default_factory=list)   # boxes ((x0, y0, z0), (x1, y1, z1)) where stamped text is smoothed away
    prune: list = field(default_factory=list)   # boxes whose loose pieces are left out, for example hidden cartridges
    flat: float = 0.90                          # how squarely a surface must face sideways to be smoothed


def between(v, lo, hi, soft=0.0015):
    return tx.smooth(lo - soft, lo + soft, v) * tx.smooth(hi + soft, hi - soft, v)


def carbine_finish(name, p, n, luma, colour):
    x, y, z = p[..., 0], p[..., 1], p[..., 2]
    guard = between(z, -0.3560, -0.2010)
    stock = tx.smooth(0.0920, 0.0925, z)
    grip = tx.smooth(-0.022, -0.026, y - (z + 0.02) * 0.32) * tx.smooth(-0.0320, -0.0300, z) * tx.smooth(0.090, 0.088, z)
    steel = tx.smooth(-0.359, -0.361, z) + between(z, 0.044, 0.092)
    return [(np.ones_like(x), BLACK, 0.44, 0.40, 1.0), (np.clip(steel, 0, 1), DARK_STEEL, 0.42, 0.75, 0.8), (np.clip(guard + stock + grip, 0, 1), EARTH, 0.68, 0.0, 1.0)]


def smg_finish(name, p, n, luma, colour):
    x, y, z = p[..., 0], p[..., 1], p[..., 2]
    if name == "mag":
        return [(np.ones_like(x), [0.034, 0.034, 0.036], 0.40, 0.6, 1.0)]
    marks = tx.smooth(0.10, 0.25, colour[..., 0] - colour[..., 1])
    guard = between(z, -0.335, -0.166) * tx.smooth(0.0985, 0.0965, y)
    stock = tx.smooth(0.070, 0.072, z)
    lower = tx.smooth(0.047, 0.045, y) * tx.smooth(-0.092, -0.090, z)
    polymer = np.clip(guard + stock + lower, 0, 1)
    return [(np.ones_like(x), BLACK, 0.43, 0.45, 0.8), (polymer, POLYMER, 0.62, 0.0, 0.7), (marks, [0.42, 0.03, 0.02], 0.6, 0.0, 0.2)]


def shotgun_finish(name, p, n, luma, colour):
    y, z = p[..., 1], p[..., 2]
    polymer = np.clip(between(z, -0.447, -0.258) * tx.smooth(0.0440, 0.0425, y) + tx.smooth(0.0495, 0.0510, z), 0, 1)
    bead = tx.smooth(0.10, 0.25, colour[..., 0] - colour[..., 1])
    return [(np.ones_like(y), [0.026, 0.0262, 0.028], 0.37, 0.55, 0.8), (polymer, POLYMER, 0.64, 0.0, 0.8), (bead, [0.45, 0.04, 0.02], 0.5, 0.0, 0.2)]


def marksman_finish(name, p, n, luma, colour):
    if name == "mag":
        return [(np.ones_like(luma), BLACK, 0.46, 0.45, 0.8)]
    green = tx.smooth(0.012, 0.035, colour[..., 1] - colour[..., 2])
    return [(np.ones_like(luma), BLACK, 0.42, 0.50, 0.8), (green, OLIVE, 0.74, 0.0, 0.9)]


def frag_finish(name, p, n, luma, colour):
    band = tx.smooth(0.16, 0.30, colour[..., 0] - colour[..., 2]) * tx.smooth(0.02, 0.10, colour[..., 0] - colour[..., 1] + 0.08)
    metal = tx.smooth(0.0335, 0.0345, p[..., 1])
    return [(np.ones_like(luma), [0.066, 0.078, 0.034], 0.58, 0.0, 0.9), (band * (1 - metal), [0.52, 0.36, 0.05], 0.55, 0.0, 0.9), (metal, [0.16, 0.16, 0.155], 0.42, 0.9, 0.9)]


ANY = "*"  # Matches every node of a source file.

GUNS = {
    "frag": Gun("frag_grenade.glb", {ANY: ("body", "")}, frag_finish),
    "carbine": Gun("carbine.glb", {("body", "material"): ("body", "main"), ("bolt", "material"): ("bolt", "main")}, carbine_finish),
    "smg": Gun("smg.glb", {("body", "material"): ("body", "main"), ("bolt", "material"): ("bolt", "main"), ("magazine", "Maglow"): ("magazine", "mag")}, smg_finish,
               erase=[((-0.05, 0.062, -0.17), (0.05, 0.12, 0.02))]),
    "shotgun": Gun("pump_shotgun.glb", {("body", "R870"): ("body", "main"), ("shotgunpomp", "R870"): ("pump", "main")}, shotgun_finish,
                   erase=[((-0.03, 0.004, -0.150), (0.03, 0.060, 0.030)), ((-0.03, 0.045, -0.42), (0.03, 0.075, -0.15))], flat=0.35),
    "marksman": Gun("marksman.glb", {("body", "spr_a3g"): ("body", "main"), ("bolt", "spr_a3g"): ("bolt", "main"), ("body", "magazine"): ("magazine", "mag")}, marksman_finish,
                    erase=[((-0.03, 0.028, -0.30), (0.03, 0.075, -0.055))],
                    prune=[((-0.05, -0.05, -0.40), (0.05, 0.06, -0.24)), ((-0.0035, -0.012, -0.24), (0.0045, 0.0195, -0.15))]),
}


def bake_edges(position, normal, uv, size):
    """Occlusion and convex-edge masks through the same Cycles bake as the hand-built parts."""
    import bpy
    from weapons_kit import bake_masks

    bpy.ops.wm.read_factory_settings(use_empty=True)
    welded, inverse = np.unique(np.round(position, 6), axis=0, return_inverse=True)
    faces = inverse.reshape(-1, 3)
    good = (faces[:, 0] != faces[:, 1]) & (faces[:, 1] != faces[:, 2]) & (faces[:, 0] != faces[:, 2])
    mesh = bpy.data.meshes.new("gun")
    mesh.from_pydata(welded.tolist(), [], faces[good].tolist())
    layer = mesh.uv_layers.new(name="uv")
    flat = uv.reshape(-1, 3, 2)[good].reshape(-1, 2).copy()
    flat[:, 1] = 1 - flat[:, 1]
    layer.data.foreach_set("uv", flat.ravel())
    obj = bpy.data.objects.new("gun", mesh)
    bpy.context.scene.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    masks = np.stack([ndimage.gaussian_filter(m, 0.6) for m in bake_masks(obj, size)[..., :2].transpose(2, 0, 1)], -1)
    return np.stack([np.asarray(Image.fromarray(masks[..., k]).resize((SIZE, SIZE), Image.BICUBIC)) for k in range(2)], -1)


def refinish(gun: Gun, name: str, maps, position, normal, uv):
    """Return new colour, normal and ORM maps for one texture set."""
    colour, bump, orm = maps
    fields, mask = tx.rasterise(uv, np.arange(len(uv)).reshape(-1, 3), {"p": position, "n": normal}, SIZE)
    p, n = tx.fill(fields["p"], mask), tx.fill(fields["n"], mask)
    masks = bake_edges(position, normal, uv, 1024)
    luma = colour @ np.array([0.30, 0.59, 0.11])
    # Painted detail relative to its surroundings: this keeps seams, scratches and wear but drops large blotches.
    weight = np.maximum(ndimage.gaussian_filter(mask.astype(np.float32), 26), 1e-3)
    local = ndimage.gaussian_filter(luma * mask, 26) / weight
    ratio = np.clip(luma / np.maximum(local, 0.02), 0.25, 2.2)
    if gun.erase:
        stamped = np.zeros_like(luma)
        for lo, hi in gun.erase:
            stamped = np.maximum(stamped, np.prod([between(p[..., k], lo[k], hi[k], 0.002) for k in range(3)], axis=0))
        flatness = tx.smooth(gun.flat, gun.flat + 0.07, np.abs(n[..., 0])) * stamped
        ratio = tx.mix(ratio, 1.0, flatness)
        quiet = np.stack([ndimage.median_filter(bump[..., k], 25) for k in range(3)], -1)
        bump = tx.mix(bump, quiet, flatness)

    base, fine, grain = tx.fbm(p, 55, 4), tx.fbm(p, 480, 3), tx.fbm(p, 2300, 2)
    white = np.ones_like(p)
    out, rough, metal, polymer = white * 0.03, np.full(luma.shape, 0.5), np.zeros(luma.shape), np.zeros(luma.shape)
    for zone, tint, r, m, keep in gun.finish(name, p, n, luma, colour):
        shade = np.clip(1 + (ratio ** 1.25 - 1) * keep * (0.75 if m > 0.2 else 0.55), 0.35, 1.75)
        layer = np.array(tint) * white * (shade * (1 + 0.16 * base + 0.09 * fine))[..., None]
        out = tx.mix(out, layer, zone)
        rough = tx.mix(rough, r + 0.09 * fine + 0.06 * base - 0.10 * (ratio - 1), zone)
        metal = tx.mix(metal, m, zone)
        polymer = tx.mix(polymer, 1.0 if m < 0.2 else 0.0, zone)

    occlusion = np.clip(masks[..., 0], 0, 1)
    edge = np.clip((1 - masks[..., 1]) * 2.0 - 0.30, 0, 1)
    broken = tx.smooth(-0.30, 0.45, fine + base * 0.9)
    bare = np.clip(edge * broken * 1.2, 0, 1) * (1 - polymer)
    scratch = tx.smooth(0.64, 0.72, np.abs(tx.noise(p * np.array([1.0, 1.0, 0.12]) + tx.noise(p, 26)[..., None] * 0.003, 700))) * tx.smooth(0.05, 0.5, base) * (1 - polymer)
    bare = np.clip(bare + scratch * 0.45, 0, 1)
    out = tx.mix(out, white * np.array([0.26, 0.25, 0.235]), bare * 0.8)
    rough, metal = tx.mix(rough, 0.33, bare), tx.mix(metal, 1.0, bare)
    rub = edge * broken * polymer
    out = tx.mix(out, out * 1.6 + 0.02, rub * 0.7)
    dust = tx.smooth(0.86, 0.35, occlusion) * tx.smooth(-0.5, 0.5, base + fine)
    out = tx.mix(out, white * np.array([0.15, 0.122, 0.088]), dust * 0.30)
    rough = np.clip(rough + dust * 0.18 - tx.smooth(0.15, 0.5, tx.fbm(p, 120, 3)) * 0.07, 0.20, 1)
    metal = np.clip(metal * (1 - dust * 0.5), 0, 1)

    # Fine bead-blast grain over the source normals.
    metres = 0.00025
    detail = grain * (0.000010 + polymer * 0.000016)
    dy, dx = np.gradient(detail)
    tilt = bump * 2 - 1
    tilt[..., 0] -= dx / metres
    tilt[..., 1] += dy / metres
    tilt /= np.maximum(np.linalg.norm(tilt, axis=-1, keepdims=True), 1e-6)
    return tx.fill(out, mask), tx.fill(tilt * 0.5 + 0.5, mask), tx.fill(np.stack([occlusion, rough, metal], -1), mask)


def prune(position, boxes):
    """Mask of the corners to keep: every connected piece whose centre lies in one of the boxes goes away."""
    keep = np.ones(len(position), bool)
    if not boxes:
        return keep
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    _, point = np.unique(np.round(position * 1e5).astype(np.int64), axis=0, return_inverse=True)
    corner = point.ravel().reshape(-1, 3)
    count = corner.max() + 1
    links = coo_matrix((np.ones(len(corner) * 2), (corner[:, [0, 1]].ravel("F"), corner[:, [1, 2]].ravel("F"))), (count, count))
    _, label = connected_components(links, directed=False)
    label = np.repeat(label[corner[:, 0]], 3)
    for piece in np.unique(label):
        own = label == piece
        centre = (position[own].min(0) + position[own].max(0)) / 2
        if any((centre >= lo).all() and (centre <= hi).all() for lo, hi in np.asarray(boxes)):
            keep[own] = False
    return keep


def build(key: str, gun: Gun, source: Path, out: Path):
    glb = Glb(source / gun.source)
    materials = [m["name"] for m in glb.doc["materials"]]
    grouped, sets = {}, {}
    for node, material, position, normal, uv in glb.parts():
        target = gun.nodes.get((node, materials[material])) or gun.nodes.get(ANY)
        if not target:
            continue
        if target[0] == "magazine":
            keep = prune(position, gun.prune)
            position, normal, uv = position[keep], normal[keep], uv[keep]
        uv = uv - np.floor(uv.min(0) + 1e-6) if uv.max() > 1.5 else uv
        grouped.setdefault(target, []).append((position, normal, uv))
        sets.setdefault(target[1], (material, []))[1].append((position, normal, uv))
    LOG.info("%s: %d triangles", key, sum(len(p) for rows in grouped.values() for p, _, _ in rows) // 3)
    for name, (material, rows) in sets.items():
        pbr = glb.doc["materials"][material]
        maps = [glb.image(pbr["pbrMetallicRoughness"]["baseColorTexture"]), glb.image(pbr["normalTexture"]), glb.image(pbr["pbrMetallicRoughness"]["metallicRoughnessTexture"])]
        maps[0] = np.where(maps[0] <= 0.04045, maps[0] / 12.92, ((maps[0] + 0.055) / 1.055) ** 2.4)
        colour, bump, orm = refinish(gun, name, maps, *[np.concatenate([r[k] for r in rows]) for k in range(3)])
        stem = f"{key}_{name}" if name else key
        small = name != "main"
        for suffix, image, quality in (("color", tx.to_srgb(colour), 88), ("normal", bump, 90), ("orm", orm, 84)):
            if small:
                image = image.reshape(SIZE // 2, 2, SIZE // 2, 2, 3).mean((1, 3))
            tx.save_webp(out / f"{stem}_{suffix}.webp", image, quality)
    parts = [(f"{node}__{name}" if name else node, *[np.concatenate([r[k] for r in rows]) for k in range(3)]) for (node, name), rows in grouped.items()]
    write_static_glb(out / f"{key}.glb", parts, key)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--only", help="comma-separated gun ids")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    args.out.mkdir(parents=True, exist_ok=True)
    for key, gun in GUNS.items():
        if not args.only or key in args.only.split(","):
            build(key, gun, args.source, args.out)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
