"""Build the enemy soldiers: python tools/enemies_build.py [--only rifleman] [--preview] [--no-textures]

Reads the Rocketbox soldiers, strips the U.S. Army kit, adds our own gear, repaints everything,
bakes ambient occlusion into the vertices, makes three levels of detail and writes
`public/assets/enemies/<look>.bin` with a JSON header (see `write_binary`) plus the source PNGs in
/tmp/enemies/w that `enemies_textures.sh` turns into KTX2.
"""
from __future__ import annotations

import argparse
import json
import logging
import math
import os
import struct
import subprocess
from dataclasses import dataclass, field
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
from scipy import ndimage
from scipy.spatial import cKDTree

import enemies_gear as gear
import enemies_geartex as geartex
import enemies_hands as hands
from enemies_bodytex import Palette, paint_body, srgb
from enemies_common import LOG, OUT, SOURCE, WORK, rasterize, setup_logging

BONES = ["Pelvis", "Spine", "Spine1", "Spine2", "Neck", "Head", "L Clavicle", "L UpperArm", "L Forearm", "L ForeTwist", "L Hand",
         "R Clavicle", "R UpperArm", "R Forearm", "R ForeTwist", "R Hand", "L Thigh", "L Calf", "L Foot", "L Toe0",
         "R Thigh", "R Calf", "R Foot", "R Toe0"]
PARENTS = [-1, 0, 1, 2, 3, 4, 4, 6, 7, 8, 8, 4, 11, 12, 13, 13, 0, 16, 17, 18, 0, 20, 21, 22]
BONES += [f"{side} {bone}" for side in "LR" for bone in hands.BONES]  # Fingers come last, so that the motion clips ignore them.
PARENTS += [(10 if side == "L" else 15) if joint == 0 else 24 + 15 * (side == "R") + finger * 3 + joint - 1
            for side in "LR" for finger in range(5) for joint in range(3)]
INDEX = {name: i for i, name in enumerate(BONES)}
TO_GAME = np.array([[-1, 0, 0], [0, 0, 1], [0, 1, 0]], float)  # Blender (Z up, facing -Y) to the game (Y up, facing -Z).
PREFIX = {"Military_Male_01": "sm002", "Military_Male_02": "sm024", "Military_Male_03": "sm004", "Military_Male_05": "sm022"}


@dataclass
class Look:
    """Recipe of one soldier type."""
    body: str
    head: str
    mask: str
    palette: Palette
    seed: int
    gear: callable = None
    headset: str = "all"              # Tag of the parts taken from the source heads. "" leaves them out.
    goggles: str = ""
    glasses: str = ""
    variants: tuple = ((),)           # Tags worn by each version of the soldier. Parts tagged "all" or "" are on every one.


def rifleman_gear(fit):
    """Three open rifle magazines, radio, medical pouch, holster. Helmet with night vision, or a cap; pack is optional."""
    g = gear
    parts = g.plate_carrier(fit) + g.belt(fit)
    parts += g.tagged("helmet", g.helmet(night_vision=False)) + g.tagged("nvg", g.helmet(night_vision=True)[len(g.helmet(False)):]) + g.tagged("cap", g.cap())
    for angle in (-0.44, -0.02, 0.40):
        parts += g.magazine_pouch(fit, angle, 1.142, 0.024, turn=angle * 5)
    parts += g.flap_pouch(fit, -0.20, 1.318, (0.115, 0.080, 0.024), 0.022, cover=0.5) + g.name_panel(fit, 0.34, 1.345)
    parts += g.medical_pouch(fit, 1.12, 1.135) + g.flap_pouch(fit, -1.08, 1.145, (0.088, 0.135, 0.050), 0.008) + g.grenade_pouch(fit, -1.55, 1.13, 0.012)
    parts += g.flap_pouch(fit, -1.32, 0.962, (0.080, 0.10, 0.042), -0.006) + g.flap_pouch(fit, 0.98, 0.958, (0.072, 0.115, 0.036), -0.006, strap=False) + g.flap_pouch(fit, 1.55, 0.960, (0.085, 0.10, 0.045), -0.006)
    parts += g.radio(fit, 1.76, 1.19) + g.thigh_rig(fit, -1) + g.tagged("pack", g.backpack(fit, 0.92)) + g.tagged("light", g.back_panel(fit, 1.30, (0.20, 0.24, 0.045), front="zip", puff=0.012, radius=0.02))
    parts.append(g.neck_cloth("knit", 0.076, 0.105, 1.555, 0.006, 2))
    return parts


def assaulter_gear(fit):
    """Dark kit for close quarters: pistol-calibre magazines, breaching pouch, knee caps, optional shoulder armour."""
    g = gear
    parts = g.plate_carrier(fit) + g.belt(fit) + g.helmet(night_vision=False) + g.knee_pads(fit)
    for angle in (-0.50, -0.22, 0.06, 0.34):
        parts += g.magazine_pouch(fit, angle, 1.130, 0.024, tall=0.125, showing=0.058, width=0.048)
    parts += g.flap_pouch(fit, 0.0, 1.318, (0.165, 0.090, 0.026), 0.022, cover=0.55) + g.grenade_pouch(fit, 0.66, 1.15, 0.022)
    parts += g.shell_loops(fit, -0.98, 1.15) + g.flap_pouch(fit, 1.16, 1.145, (0.10, 0.14, 0.055), 0.008)
    parts += g.flap_pouch(fit, 1.12, 0.960, (0.082, 0.12, 0.042), -0.006) + g.flap_pouch(fit, -1.15, 0.960, (0.072, 0.105, 0.042), -0.006) + g.flap_pouch(fit, 2.55, 0.960, (0.12, 0.11, 0.045), -0.006)
    parts += g.tagged("pack", g.back_panel(fit, 1.32, (0.24, 0.27, 0.060), front="pack", puff=0.012, radius=0.02)) + g.tagged("light", g.name_panel(fit, np.pi, 1.40, (0.16, 0.06), 0.022))
    parts += g.radio(fit, 1.95, 1.21) + g.thigh_rig(fit, -1) + g.tagged("pack", g.thigh_rig(fit, 1, holster=False))
    for side, sign in (("L", 1), ("R", -1)):
        parts += g.tagged("guard", g.shoulder_guard(fit, side, sign))
    return parts


def heavy_gear(fit):
    """Machine gunner: jaw guard, collar, shoulder, thigh and groin armour, belt boxes and an ammunition pack."""
    g = gear
    parts = g.plate_carrier(fit) + g.belt(fit) + g.helmet(night_vision=False) + g.tagged("jaw", g.face_guard()) + g.knee_pads(fit)
    parts.append(g.collar())
    for side, name in ((-1, "R"), (1, "L")):
        parts += g.shoulder_guard(fit, name, side)
        thigh, calf = fit.joints[f"{name} Thigh"], fit.joints[f"{name} Calf"]
        parts += g.tagged("jaw", [g.limb_plate(fit, thigh, calf, (side * 0.62, -1, 0), (0.30, 0.72), 0.85, 0.014, "padding", f"Bip01 {name} Thigh"), g.limb_strap(fit, thigh, calf, 0.60, f"Bip01 {name} Thigh", 0.034)])
    for angle in (-0.58, -0.20, 0.18, 0.56):
        parts += g.flap_pouch(fit, angle, 1.138, (0.076, 0.155, 0.044), 0.020, cover=0.36, droop=0.009)
    parts += g.flap_pouch(fit, -0.16, 1.318, (0.12, 0.080, 0.024), 0.022, cover=0.5) + g.name_panel(fit, 0.36, 1.345)
    for angle in (1.2, -1.2):
        parts += g.flap_pouch(fit, angle, 1.118, (0.125, 0.165, 0.068), 0.008, cover=0.34, droop=0.010)
    for angle in (0.95, -1.05, 1.70):
        parts += g.flap_pouch(fit, angle, 0.958, (0.092, 0.115, 0.046), -0.006)
    point, normal = fit.on_torso(0, 0.900, 0.010)
    parts.append(g.rounded_box(0.165, 0.165, 0.016, "padding", radius=0.007, puff=0.012, taper=0.62).moved(g.frame(normal + [0, 0, -0.12]), point))
    return parts + g.radio(fit, 1.80, 1.22) + g.thigh_rig(fit, -1) + g.tagged("pack", g.backpack(fit, 1.04)) + g.tagged("light", g.back_panel(fit, 1.30, (0.24, 0.27, 0.055), front="pack", puff=0.012, radius=0.02))


def marksman_gear(fit):
    """Light kit under a bush hat and a scarf, with a slim pack and a rolled mat, or a cap and no pack."""
    g = gear
    parts = g.plate_carrier(fit) + g.belt(fit) + g.tagged("hat", g.boonie()) + g.tagged("cap", g.cap())
    for angle in (-0.30, 0.10, 0.50):
        parts += g.flap_pouch(fit, angle, 1.140, (0.080, 0.125, 0.032), 0.022, turn=angle * 6, cover=0.40)
    parts += g.name_panel(fit, 0.30, 1.340) + g.medical_pouch(fit, 1.15, 1.130) + g.flap_pouch(fit, -1.10, 1.14, (0.085, 0.12, 0.045), 0.008) + g.flap_pouch(fit, 1.20, 0.960, (0.085, 0.11, 0.04), -0.006)
    parts += g.radio(fit, 1.80, 1.20) + g.thigh_rig(fit, -1) + g.tagged("pack", g.backpack(fit, 0.84, bedroll=True))
    parts.append(g.neck_cloth("shemagh", 0.086, 0.130, 1.535, 0.014, 7, 0.5))
    return parts


LOOKS = {
    "rifleman": Look("Military_Male_02", "Military_Male_03", "gaiter", Palette(
        cloth=[srgb(112, 107, 84), srgb(82, 85, 62), srgb(130, 119, 93), srgb(68, 58, 45), srgb(44, 45, 38)],
        vest=srgb(118, 103, 78), gloves=srgb(74, 72, 64), leather=srgb(146, 112, 74), mask=srgb(66, 72, 52), boots=srgb(118, 92, 62), pads=srgb(66, 66, 58)), 11, rifleman_gear,
        headset="all", glasses="all", variants=(("helmet", "nvg", "pack"), ("helmet", "light"), ("cap", "light"))),
    "assaulter": Look("Military_Male_01", "Military_Male_01", "balaclava", Palette(
        cloth=[srgb(104, 108, 112), srgb(74, 80, 86), srgb(132, 134, 132), srgb(48, 52, 58)], vest=srgb(74, 74, 70), gloves=srgb(56, 56, 56), leather=srgb(84, 78, 70),
        mask=srgb(44, 45, 48), boots=srgb(58, 54, 50), pads=srgb(44, 45, 46), dirt=srgb(112, 106, 96), dust=0.6), 23, assaulter_gear,
        headset="all", goggles="all", variants=(("guard", "pack"), ("light",), ("pack",))),
    "heavy": Look("Military_Male_05", "Military_Male_01", "balaclava", Palette(
        cloth=[srgb(134, 116, 88), srgb(104, 92, 68), srgb(154, 138, 108), srgb(76, 68, 52)], vest=srgb(98, 96, 72), gloves=srgb(82, 78, 66), leather=srgb(120, 94, 64),
        mask=srgb(88, 78, 60), boots=srgb(98, 74, 52), pads=srgb(62, 66, 54), camo_scale=0.8), 37, heavy_gear, headset="", goggles="all", variants=(("jaw", "pack"), ("light",))),
    "marksman": Look("Military_Male_05", "Military_Male_03", "gaiter", Palette(
        cloth=[srgb(150, 136, 104), srgb(116, 106, 76), srgb(98, 98, 68), srgb(82, 70, 50)],
        vest=srgb(98, 98, 70), gloves=srgb(88, 82, 66), leather=srgb(134, 106, 72), mask=srgb(92, 88, 66), boots=srgb(110, 90, 64), pads=srgb(66, 66, 58), camo_scale=0.7), 53, marksman_gear,
        headset="", glasses="all", variants=(("hat", "pack"), ("cap",), ("hat",))),
}


@dataclass
class Model:
    """Growing vertex soup. Corners are welded again when it is written."""
    position: list = field(default_factory=list)
    normal: list = field(default_factory=list)
    uv: list = field(default_factory=list)
    weights: list = field(default_factory=list)
    material: list = field(default_factory=list)
    tag: list = field(default_factory=list)

    def add(self, position, normal, uv, weights, material, tag=""):
        """Append (n, 3, k) arrays of triangle corners. `tag` names an optional part, see `Look.variants`."""
        self.position.append(position); self.normal.append(normal); self.uv.append(uv); self.weights.append(weights)
        self.material.append(np.full(len(position), material)); self.tag.append(np.full(len(position), tag, dtype="U12"))


def read_soldier(folder: str) -> dict:
    """Import one FBX and return corner arrays, weights on our bones and the rest skeleton."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.fbx(filepath=str(SOURCE / folder / "Export" / f"{folder}.fbx"))
    armature = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    mesh_object = next(o for o in bpy.data.objects if o.type == "MESH")
    joints = {b.name[6:]: np.array(armature.matrix_world @ b.head_local) for b in armature.data.bones}
    for side in "LR":
        joints[f"{side} ForeTwist"] = joints[f"{side} Forearm"] * 0.45 + joints[f"{side} Hand"] * 0.55
    evaluated = mesh_object.evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh = evaluated.to_mesh()
    mesh.calc_loop_triangles()
    matrix = np.array(mesh_object.matrix_world)
    vertices = np.array([v.co for v in mesh.vertices]) @ matrix[:3, :3].T + matrix[:3, 3]
    normals = np.array([n.vector for n in mesh.corner_normals]) @ np.linalg.inv(matrix[:3, :3])
    normals /= np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-9)
    uv = np.array([l.uv for l in mesh.uv_layers[0].data])
    triangles = np.array([t.vertices for t in mesh.loop_triangles]); loops = np.array([t.loops for t in mesh.loop_triangles])
    materials = [m.name.split("_", 1)[1] for m in mesh_object.data.materials]
    material = np.array([materials[t.material_index] for t in mesh.loop_triangles])

    names = {g.index: g.name[6:] for g in mesh_object.vertex_groups}
    parent = {b.name[6:]: (b.parent.name[6:] if b.parent else None) for b in armature.data.bones}

    def target(name):  # Facial bones follow the head and finger bones the hand.
        while name not in INDEX:
            name = parent[name]
        return INDEX[name]
    weights = np.zeros((len(vertices), len(BONES)), np.float32)
    for vertex in mesh_object.data.vertices:
        for group in vertex.groups:
            weights[vertex.index, target(names[group.group])] += group.weight
    for side in "LR":  # Half of the wrist twist goes to the forearm, or the sleeve would wring out.
        fore, twist = INDEX[f"{side} Forearm"], INDEX[f"{side} ForeTwist"]
        a, b = joints[f"{side} Forearm"], joints[f"{side} Hand"]
        t = np.clip((vertices - a) @ (b - a) / ((b - a) @ (b - a)), 0, 1)
        share = np.clip((t - 0.30) / 0.5, 0, 1)
        weights[:, twist] = weights[:, fore] * share
        weights[:, fore] *= 1 - share
    weights /= np.maximum(weights.sum(1, keepdims=True), 1e-6)
    down, u = 1 - uv[loops][..., 1].mean(1), uv[loops][..., 0].mean(1)
    outside = np.abs(vertices[triangles][..., 0]).min(1)
    bare = (material == "body") & (outside > 0.50) & ((down > HAND_ROW[folder]) & ((u < 0.26) | (u > 0.74)))
    return {"vertices": vertices, "triangles": triangles, "normals": normals[loops], "uv": uv[loops], "material": material,
            "weights": weights, "joints": joints, "islands": islands(len(vertices), triangles), "hands": bare}


HAND_ROW = {"Military_Male_01": 0.858, "Military_Male_02": 0.842, "Military_Male_03": 0.80, "Military_Male_05": 0.838}  # Where the skin of the hands starts in the UV map.


def islands(count: int, triangles: np.ndarray) -> np.ndarray:
    """Connected component label of every vertex."""
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    a = np.concatenate([triangles[:, 0], triangles[:, 1]]); b = np.concatenate([triangles[:, 1], triangles[:, 2]])
    return connected_components(coo_matrix((np.ones(len(a)), (a, b)), shape=(count, count)), directed=False)[1]


def to_region(uv: np.ndarray, region: str) -> np.ndarray:
    """Move 0..1 UVs of a source texture into its place in the gear atlas."""
    if region == "equipment":  # Only the corner with the headset is used.
        uv = np.clip((uv - [0, 1 - geartex.HEADSET[1]]) / geartex.HEADSET, 0, 1)
    x0, y0, x1, y1 = geartex.REGIONS[region]
    return np.stack([(x0 + uv[..., 0] * (x1 - x0)) / 2048, 1 - (y0 + (1 - uv[..., 1]) * (y1 - y0)) / 2048], -1)


def corner_normals(part: gear.Part) -> np.ndarray:
    """Smooth normals that break at edges sharper than the part allows."""
    v = part.vertices[part.triangles]
    face = np.cross(v[:, 1] - v[:, 0], v[:, 2] - v[:, 0])  # Area weighted.
    unit = face / np.maximum(np.linalg.norm(face, axis=1, keepdims=True), 1e-12)
    keys = np.round(v.reshape(-1, 3) / 2e-5).astype(np.int64)
    _, group = np.unique(keys, axis=0, return_inverse=True)
    group = group.reshape(-1, 3)
    members: dict[int, list[int]] = {}
    for t, row in enumerate(group):
        for g in set(row.tolist()):
            members.setdefault(g, []).append(t)
    limit = math.cos(math.radians(part.sharp))
    out = np.zeros_like(v)
    for t, row in enumerate(group):
        for c, g in enumerate(row):
            near = members[g]
            out[t, c] = face[near][unit[near] @ unit[t] > limit].sum(0) if np.any(face[t]) else (0, 0, 1)
    return out / np.maximum(np.linalg.norm(out, axis=2, keepdims=True), 1e-12)


def build_model(look: Look) -> tuple[Model, dict]:
    """Assemble body, head and gear. @return the model and the source data needed for painting."""
    body = read_soldier(look.body)
    head = body if look.head == look.body else read_soldier(look.head)
    model = Model()
    if look.body != "Military_Male_05":
        slim_torso(body)
    keep = (body["material"] == "body") & ~body["hands"]
    tri = body["triangles"][keep]
    model.add(body["vertices"][tri], body["normals"][keep], body["uv"][keep], body["weights"][tri], 0)

    for side in "LR":
        glove = hands.attach(body["joints"], side)
        body["joints"].update(glove["joints"])
        columns = [INDEX[f"{side} Hand"], INDEX[f"{side} ForeTwist"]] + [INDEX[f"{side} {b}"] for b in hands.BONES]
        w = np.zeros((len(glove["vertices"]), len(BONES)), np.float32); w[:, columns] = glove["weights"]
        t = glove["triangles"]
        model.add(glove["vertices"][t], glove["normals"][t], to_region(glove["uv"][t], "glove"), w[t], 1)

    tri, uv, island = head["triangles"], head["uv"], head["islands"][head["triangles"][:, 0]]
    keep = head["material"] == "head"
    down = 1 - uv[..., 1].mean(1)
    mouth = (uv[..., 0].mean(1) < 0.135) & (down > 0.6)
    face_island = np.bincount(island[keep]).argmax()
    is_eye = keep & (down > 0.87) & (uv[..., 0].mean(1) > 0.2) & (uv[..., 0].mean(1) < 0.325)
    extras = keep & (island != face_island) & ~is_eye
    vertices = head["vertices"].copy()
    if look.mask != "none":
        vertices = pad_face(head, vertices, look.mask)
    keep_main = keep & ~extras & (~mouth if look.mask != "none" else True)
    add = lambda chosen, verts, region, tag="": model.add(verts[tri[chosen]], head["normals"][chosen], to_region(uv[chosen], region), head["weights"][tri[chosen]], 1, tag)
    add(keep_main, vertices, "head")
    if look.mask != "none":
        seal_mouth(model)
    if look.glasses:
        add(extras, head["vertices"], "head", look.glasses)
    if look.goggles:  # Pull the goggles from the helmet down over the eyes.
        moved = head["vertices"].copy()
        lens = extras & (head["vertices"][tri].mean(1)[:, 1] < -0.075)
        used = np.unique(tri[lens]); pivot = moved[used].mean(0)
        angle = math.radians(-14)
        turn = np.array([[1, 0, 0], [0, math.cos(angle), -math.sin(angle)], [0, math.sin(angle), math.cos(angle)]])
        moved[used] = (moved[used] - pivot) @ turn.T * [0.95, 1, 1] + [0, -0.115, 1.687]
        add(lens, moved, "head", look.goggles)
    if look.headset:
        headset = read_soldier("Military_Male_01") if look.head != "Military_Male_01" else head
        chosen = (headset["material"] == "equipment") & (headset["vertices"][headset["triangles"]].mean(1)[:, 2] > 1.595) \
            & (np.abs(headset["vertices"][headset["triangles"]].mean(1)[:, 1]) < 0.16)
        labels = headset["islands"][headset["triangles"][:, 0]]
        low = {l for l in np.unique(labels[chosen]) if headset["vertices"][headset["triangles"][labels == l]][..., 2].min() < 1.58}
        chosen &= ~np.isin(labels, list(low))
        t = headset["triangles"][chosen]
        weights = np.zeros((len(t), 3, len(BONES)), np.float32); weights[..., INDEX["Head"]] = 1
        model.add(headset["vertices"][t] * [1.05, 1, 1] + [0, 0.002, 0.002], headset["normals"][chosen], to_region(headset["uv"][chosen], "equipment"), weights, 1, look.headset)

    # Gear is fitted to the body plus the parts of the head below the helmet.
    solid = body["material"] == "body"
    fit = gear.Fitter(body["vertices"], body["triangles"][solid])
    fit.joints = body["joints"]
    torso = np.unique(body["triangles"][solid])
    tree = cKDTree(body["vertices"][torso])
    for part in look.gear(fit):
        v = part.vertices
        if part.bind.startswith("Bip01"):
            w = np.zeros((len(v), len(BONES)), np.float32); w[:, INDEX[part.bind[6:]]] = 1
        else:
            points = (np.array([part.anchor]) if part.anchor else v.mean(0, keepdims=True)) if part.bind == "rigid" else v
            distance, near = tree.query(points, 8)
            share = 1 / (distance + 0.004) ** 2
            w = (body["weights"][torso[near]] * share[..., None]).sum(1) / share.sum(1)[:, None]
            w[:, [INDEX[f"{s} {b}"] for s in "LR" for b in ("UpperArm", "Forearm", "ForeTwist", "Hand")]] *= 0.12
            w = np.broadcast_to(w / w.sum(1, keepdims=True), (len(v), len(BONES)))
        model.add(v[part.triangles], corner_normals(part), part.uv, w[part.triangles].astype(np.float32), 1, part.tag)
        part_region.setdefault(part.region, []).append(part)
    return model, {"body": body, "head": head, "joints": body["joints"], "pad": vertices}


part_region: dict[str, list] = {}


def slim_torso(body: dict) -> None:
    """Pull the old load vest in to the jacket of a third soldier, so that our carrier is not worn over another one."""
    jacket = read_soldier("Military_Male_05")
    fit = gear.Fitter(jacket["vertices"], jacket["triangles"][jacket["material"] == "body"])
    angles, heights = np.linspace(-np.pi, np.pi, 49), np.linspace(0.96, 1.50, 28)
    radius = fit.torso(angles, heights, 0.8)
    v = body["vertices"]
    x, y = v[:, 0], v[:, 1] - 0.01
    a, r = np.arctan2(x, -y), np.hypot(x, y)
    limit = ndimage.map_coordinates(radius, [np.interp(v[:, 2], heights, np.arange(28)), np.interp(a, angles, np.arange(49))], order=1)
    trunk = body["weights"][:, [INDEX[b] for b in ("Pelvis", "Spine", "Spine1", "Spine2", "Neck")]].sum(1)
    inside = (v[:, 2] > 0.97) & (v[:, 2] < 1.49) & (trunk > 0.55)
    scale = np.where(inside & (r > limit), limit / np.maximum(r, 1e-6), 1)
    v[:, 0] *= scale
    v[:, 1] = y * scale + 0.01


def seal_mouth(model: Model) -> None:
    """Close the gap between the lips under a mask, where the inside of the mouth was removed."""
    position, uv, normal, weights = model.position[-1], model.uv[-1], model.normal[-1], model.weights[-1]
    keys = np.round(position.reshape(-1, 3) * 1e5).astype(np.int64)
    _, index = np.unique(keys, axis=0, return_inverse=True)
    index = index.reshape(-1, 3)
    edges = {}
    for t, row in enumerate(index):
        for c in range(3):
            edges[(row[c], row[(c + 1) % 3])] = (t, c)
    rim = [(t, c) for (a, b), (t, c) in edges.items() if (b, a) not in edges
           and position[t, c][1] < -0.08 and 1.595 < position[t, c][2] < 1.640]
    if not rim:
        return
    a = np.array([(t, (c + 1) % 3) for t, c in rim]); b = np.array(rim)
    middle = position[b[:, 0], b[:, 1]].mean(0)
    corner = lambda array, centre: np.stack([array[a[:, 0], a[:, 1]], array[b[:, 0], b[:, 1]], np.broadcast_to(centre, (len(rim), *np.shape(centre)))], 1)
    model.add(corner(position, middle), corner(normal, np.array([0, -1.0, 0])), corner(uv, uv[b[:, 0], b[:, 1]].mean(0)),
              corner(weights, weights[b[:, 0], b[:, 1]].mean(0)), 1)


def pad_face(head: dict, vertices: np.ndarray, mask: str) -> np.ndarray:
    """Cloth does not hug the lips: smooth the covered part of the face and push it outward by a few millimetres."""
    tri = head["triangles"][head["material"] == "head"]
    neighbours: dict[int, set] = {}
    for a, b, c in tri:
        for i, j, k in ((a, b, c), (b, c, a), (c, a, b)):
            neighbours.setdefault(i, set()).update((j, k))
    ids = np.array(list(neighbours))
    label = head["islands"]
    main = np.bincount(label[ids]).argmax()
    x, y, z = vertices.T
    covered = (z < 1.655) if mask == "gaiter" else ((z < 1.662) | (z > 1.712))
    amount = {i: covered[i] and label[i] == main and y[i] < 0.0 for i in ids}
    out = vertices.copy()
    for _ in range(5):
        step = out.copy()
        for i in ids:
            if amount[i]:
                step[i] = out[i] * 0.45 + out[list(neighbours[i])].mean(0) * 0.55
        out = step
    centre = np.array([0, 0.0, 1.64])
    for i in ids:
        if covered[i] and label[i] == main:
            d = (out[i] - centre) * [1, 1, 0.2]
            out[i] += d / (np.linalg.norm(d) + 1e-9) * (0.004 if y[i] < 0.04 else 0.002)
    return out


def ambient_occlusion(position: np.ndarray, normal: np.ndarray, triangles: np.ndarray, own: np.ndarray, rays: int = 40) -> np.ndarray:
    """Cosine-weighted hemisphere occlusion of the vertices in `own`, short range so that arms do not darken the trunk."""
    tree = BVHTree.FromPolygons([Vector(p) for p in position], [tuple(int(i) for i in t) for t in triangles])
    rng = np.random.default_rng(5)
    k = np.arange(rays) + 0.5
    r, phi = np.sqrt(k / rays), k * 2.399963
    local = np.stack([r * np.cos(phi), r * np.sin(phi), np.sqrt(1 - r * r)], 1)
    result = np.ones(len(own), np.float32)
    for i, (p, n) in enumerate(zip(position[own], normal[own])):
        basis = gear.frame(n, (0.3, 0.2, 0.93) if abs(n[2]) < 0.9 else (1, 0, 0))
        directions = local @ basis.T
        origin = Vector(p + n * 0.0025)
        blocked = 0.0
        for d in directions:
            hit = tree.ray_cast(origin, Vector(d), 0.30)[3]
            if hit is not None:
                blocked += 1 - (hit / 0.30) ** 0.7
        result[i] = 1 - blocked / rays
    return result


def layered_occlusion(mesh: dict, variants: tuple) -> np.ndarray:
    """Occlusion in which an optional part shades itself, but shades the body only if the first version wears it."""
    result = np.ones(len(mesh["position"]), np.float32)
    always = [i for i, n in enumerate(mesh["names"]) if n in ("", "all") or n in variants[0]]
    for i, name in enumerate(mesh["names"]):
        own = np.flatnonzero(mesh["vertex_tag"] == i)
        solid = np.isin(mesh["tag"], [*always, i])
        result[own] = ambient_occlusion(mesh["position"], mesh["normal"], mesh["triangles"][solid], own)
    return result


def weld(model: Model) -> dict:
    """Merge identical corners into indexed vertices, limited to four bones each."""
    position = np.concatenate(model.position).reshape(-1, 3)
    normal = np.concatenate(model.normal).reshape(-1, 3)
    uv = np.concatenate(model.uv).reshape(-1, 2)
    weights = np.concatenate(model.weights).reshape(-1, len(BONES))
    material = np.repeat(np.concatenate(model.material), 3)
    names, tag = np.unique(np.concatenate(model.tag), return_inverse=True)
    corner_tag = np.repeat(tag, 3)
    order = np.argsort(-weights, axis=1)[:, :4]
    top = np.take_along_axis(weights, order, 1)
    top /= np.maximum(top.sum(1, keepdims=True), 1e-6)
    key = np.hstack([np.round(position * 2e4), np.round(normal * 60), np.round(uv * 8192), material[:, None], corner_tag[:, None]]).astype(np.int64)
    _, first, inverse = np.unique(key, axis=0, return_index=True, return_inverse=True)
    triangles = inverse.reshape(-1, 3)
    good = (triangles[:, 0] != triangles[:, 1]) & (triangles[:, 1] != triangles[:, 2]) & (triangles[:, 0] != triangles[:, 2])
    return {"position": position[first], "normal": normal[first], "uv": uv[first], "joints": order[first], "weights": top[first],
            "material": material[::3][good], "triangles": triangles[good], "tag": tag[good], "names": [str(n) for n in names], "vertex_tag": corner_tag[first]}


def tangents(mesh: dict) -> np.ndarray:
    """Smooth per-vertex tangents (x, y, z, handedness). Without them three derives one frame per triangle and facets show."""
    t = mesh["triangles"]
    p, uv, n = mesh["position"], mesh["uv"], mesh["normal"]
    e1, e2 = p[t[:, 1]] - p[t[:, 0]], p[t[:, 2]] - p[t[:, 0]]
    d1, d2 = uv[t[:, 1]] - uv[t[:, 0]], uv[t[:, 2]] - uv[t[:, 0]]
    area = d1[:, 0] * d2[:, 1] - d1[:, 1] * d2[:, 0]
    sign = np.where(area < 0, -1.0, 1.0)
    along = (e1 * d2[:, 1:] - e2 * d1[:, 1:]) * sign[:, None]
    along /= np.maximum(np.linalg.norm(along, axis=1, keepdims=True), 1e-12)
    # Share the frame between vertices that only differ in UV, as long as the texture is not mirrored between them.
    key = np.hstack([np.round(p * 2e4), np.round(n * 60)]).astype(np.int64)
    group = np.unique(key, axis=0, return_inverse=True)[1].ravel()
    hand = np.zeros(len(p))
    for c in range(3):
        np.add.at(hand, t[:, c], sign)
    hand = np.where(hand < 0, -1.0, 1.0)
    own, shared = np.zeros_like(p), np.zeros((group.max() + 1, 2, 3))
    weight = np.linalg.norm(np.cross(e1, e2), axis=1, keepdims=True)
    for c in range(3):
        np.add.at(own, t[:, c], along * weight)
        np.add.at(shared, (group[t[:, c]], (hand[t[:, c]] > 0).astype(int)), along * weight)
    unit = lambda v: v / np.maximum(np.linalg.norm(v, axis=1, keepdims=True), 1e-12)
    common = unit(shared[group, (hand > 0).astype(int)])
    own = unit(own)
    out = np.where((own * common).sum(1, keepdims=True) > 0.6, common, own)  # Rotated islands keep their own frame.
    out = unit(out - n * (out * n).sum(1, keepdims=True))
    out[np.linalg.norm(out, axis=1) < 0.5] = (1, 0, 0)
    return np.hstack([out, hand[:, None]])


def simplify(mesh: dict, targets: list[int]) -> list[np.ndarray]:
    """Index lists of the coarser levels, from meshoptimizer (see enemies_simplify.mjs)."""
    WORK.mkdir(parents=True, exist_ok=True)
    source, result = WORK / f"simplify_in_{os.getpid()}.bin", WORK / f"simplify_out_{os.getpid()}.bin"
    attributes = np.hstack([mesh["normal"], mesh["uv"]]).astype(np.float32)
    with source.open("wb") as out:
        out.write(struct.pack("<III", len(mesh["position"]), len(mesh["triangles"]) * 3, len(targets)))
        out.write(np.array(targets, np.uint32).tobytes())
        out.write(mesh["position"].astype(np.float32).tobytes()); out.write(attributes.tobytes())
        out.write(mesh["triangles"].astype(np.uint32).tobytes())
    subprocess.run(["node", str(Path(__file__).with_name("enemies_simplify.mjs")), str(source), str(result)], check=True)
    data = np.frombuffer(result.read_bytes(), np.uint32)
    levels, cursor = [], 0
    for _ in targets:
        count = int(data[cursor]); levels.append(data[cursor + 1:cursor + 1 + count].reshape(-1, 3)); cursor += 1 + count
    return levels


def levels_of(mesh: dict, shares: tuple) -> list[np.ndarray]:
    """Coarser levels. Every optional part is reduced on its own, so that it can still be left out."""
    out = [[] for _ in shares]
    for tag in range(len(mesh["names"])):
        chosen = mesh["triangles"][mesh["tag"] == tag]
        for level, part in zip(out, simplify({**mesh, "triangles": chosen}, [min(len(chosen), max(40, int(len(chosen) * s))) for s in shares])):
            level.append(part)
    return [np.concatenate(level) for level in out]


def write_binary(path: Path, mesh: dict, occlusion: np.ndarray, levels: list[np.ndarray], joints: dict, variants: tuple,
                 hand_frames: dict | None = None, cloth: list | None = None) -> None:
    """Little-endian file: uint32 header length, JSON header, then the arrays the header lists.

    Positions are uint16 inside a bounding box. All levels share one vertex buffer.
    """
    position = mesh["position"] @ TO_GAME.T
    normal = mesh["normal"] @ TO_GAME.T
    tangent = tangents(mesh)
    tangent[:, :3] = tangent[:, :3] @ TO_GAME.T
    low, high = position.min(0), position.max(0)
    material_of = np.zeros(len(position), int)
    material_of[mesh["triangles"].ravel()] = np.repeat(mesh["material"], 3)
    weights = np.round(mesh["weights"] * 255).astype(int)
    weights[:, 0] += 255 - weights.sum(1)
    arrays = {
        "position": np.hstack([np.round((position - low) / (high - low) * 65535), np.zeros((len(position), 1))]).astype(np.uint16),
        "normal": np.hstack([np.round(normal * 127), np.zeros((len(position), 1))]).astype(np.int8),
        "tangent": np.round(tangent * 127).astype(np.int8),
        "uv": np.round(np.clip(mesh["uv"] * [1, -1] + [0, 1], 0, 1) * 65535).astype(np.uint16),
        "skinIndex": mesh["joints"].astype(np.uint8), "skinWeight": weights.astype(np.uint8),
        "occlusion": np.round(np.repeat(np.clip(occlusion, 0, 1)[:, None], 4, 1) * 255).astype(np.uint8),
    }
    header = {"count": len(position), "min": low.tolist(), "max": high.tolist(), "levels": [], "arrays": {},
              "bones": [{"name": n, "parent": PARENTS[i], "position": (TO_GAME @ joints[n]).round(5).tolist()} for i, n in enumerate(BONES)]}
    blob = bytearray()
    for name, array in arrays.items():
        header["arrays"][name] = {"offset": len(blob), "size": array.shape[1], "type": array.dtype.name}
        blob += array.tobytes()
        blob += b"\0" * (-len(blob) % 4)
    tag_of = mesh["vertex_tag"]
    for level in levels:  # One run of indices per material and optional part. The game joins the runs a version needs.
        runs = []
        for material in (0, 1):
            for tag, name in enumerate(mesh["names"]):
                part = level[(material_of[level[:, 0]] == material) & (tag_of[level[:, 0]] == tag)].astype(np.uint16)
                if len(part):
                    runs.append({"offset": len(blob), "count": int(part.size), "material": material, "tag": name})
                    blob += part.tobytes(); blob += b"\0" * (-len(blob) % 4)
        header["levels"].append(runs)
    header["variants"] = [["", "all", *v] for v in variants]
    header["hands"] = {side: (hand_frames[side] if hand_frames else TO_GAME @ hands.rest_frame(joints, side)).round(6).ravel().tolist() for side in "LR"}
    if cloth:  # Repeats of the cloth detail for the two materials, when the maps are not laid out like the painted ones.
        header["cloth"] = np.round(cloth, 2).tolist()
    text = json.dumps(header, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(struct.pack("<I", len(text)) + text + bytes(blob))
    LOG.info("%s: %d vertices, triangles per level %s, %.0f KB", path.name, len(position),
             [[sum(r["count"] for r in l if r["tag"] in v) // 3 for v in header["variants"]] for l in header["levels"]], path.stat().st_size / 1024)


def region_positions(model: Model, data: dict, look: Look) -> dict:
    """Body position for every texel that is painted in 3D."""
    body = data["body"]; keep = body["material"] == "body"
    tri = body["triangles"][keep]
    # The rest pose without curled fingers would be nicer for the gloves, but colour there is plain.
    positions = {"body": rasterize(body["uv"][keep], body["vertices"][tri].astype(np.float32), (2048, 2048))[0]}
    head = data["head"]; keep = head["material"] == "head"
    island = head["islands"][head["triangles"][:, 0]]
    keep &= island == np.bincount(island[keep]).argmax()
    keep &= (1 - head["uv"][..., 1].mean(1)) < 0.69
    positions["head"] = rasterize(head["uv"][keep], head["vertices"][head["triangles"][keep]].astype(np.float32), (1024, 1024))[0]
    shell = part_region["helmet"][0]
    x0, y0, x1, y1 = geartex.REGIONS["helmet"]
    size = x1 - x0
    uv = np.stack([(shell.uv[..., 0] * 2048 - x0) / size, 1 - ((1 - shell.uv[..., 1]) * 2048 - y0) / size], -1)
    positions["helmet"] = rasterize(uv, shell.vertices[shell.triangles].astype(np.float32), (size, size))[0]
    return positions


def preview(name: str, mesh: dict, occlusion: np.ndarray, views=((20, 0.95, 2.05), (200, 0.95, 2.05), (30, 1.55, 0.75))) -> None:
    """Render quick Cycles pictures of the assembled soldier in the rest pose."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    data = bpy.data.meshes.new(name)
    data.from_pydata(mesh["position"].tolist(), [], mesh["triangles"].tolist())
    layer = data.uv_layers.new(name="uv")
    layer.data.foreach_set("uv", mesh["uv"][mesh["triangles"].ravel()].astype(np.float32).ravel())
    colour = data.color_attributes.new("ao", "FLOAT_COLOR", "POINT")
    colour.data.foreach_set("color", np.repeat(occlusion[:, None], 4, 1).astype(np.float32).ravel())
    for kind in ("body", "gear"):
        material = bpy.data.materials.new(kind); material.use_nodes = True
        nodes, links = material.node_tree.nodes, material.node_tree.links
        shader = nodes["Principled BSDF"]

        def image(suffix, space):
            node = nodes.new("ShaderNodeTexImage"); node.image = bpy.data.images.load(str(WORK / f"{name}_{kind}_{suffix}.png")); node.image.colorspace_settings.name = space
            return node
        links.new(image("color", "sRGB").outputs[0], shader.inputs["Base Color"])
        split = nodes.new("ShaderNodeSeparateColor"); links.new(image("orm", "Non-Color").outputs[0], split.inputs[0])
        links.new(split.outputs[1], shader.inputs["Roughness"]); links.new(split.outputs[2], shader.inputs["Metallic"])
        bump = nodes.new("ShaderNodeNormalMap"); links.new(image("normal", "Non-Color").outputs[0], bump.inputs["Color"]); links.new(bump.outputs[0], shader.inputs["Normal"])
        data.materials.append(material)
    data.polygons.foreach_set("material_index", mesh["material"].astype(np.int32))
    data.normals_split_custom_set_from_vertices(mesh["normal"].tolist())
    scene.collection.objects.link(bpy.data.objects.new(name, data))
    scene.render.engine = "CYCLES"; scene.cycles.samples = 24; scene.cycles.use_denoising = True
    scene.render.threads_mode = "FIXED"; scene.render.threads = 3
    world = bpy.data.worlds.new("w"); scene.world = world; world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.5, 0.6, 0.75, 1); world.node_tree.nodes["Background"].inputs[1].default_value = 0.8
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN")); sun.data.energy = 4.5; sun.data.color = (1, 0.88, 0.7)
    sun.rotation_euler = (math.radians(55), 0, math.radians(-35)); scene.collection.objects.link(sun)
    camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera")); scene.collection.objects.link(camera); scene.camera = camera
    camera.data.type = "ORTHO"; scene.render.resolution_x, scene.render.resolution_y = 660, 960
    for index, (azimuth, z, scale) in enumerate(views):
        a = math.radians(azimuth); camera.data.ortho_scale = scale
        camera.location = (5 * math.sin(a), -5 * math.cos(a), z); camera.rotation_euler = (math.pi / 2, 0, a)
        scene.render.filepath = str(WORK / f"{name}_view{index}.png")
        bpy.ops.render.render(write_still=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--only", help="comma-separated looks")
    parser.add_argument("--preview", action="store_true", help="render pictures to /tmp/enemies/w")
    parser.add_argument("--no-mesh", action="store_true", help="paint only and keep the model from the last run")
    parser.add_argument("--no-textures", action="store_true", help="keep the PNGs from the last run")
    args = parser.parse_args()
    setup_logging()
    for name, look in LOOKS.items():
        if args.only and name not in args.only.split(","):
            continue
        part_region.clear()
        model, data = build_model(look)
        mesh = weld(model)
        LOG.info("%s: %d triangles", name, len(mesh["triangles"]))
        if not args.no_textures:
            positions = region_positions(model, data, look)
            paint_body(PREFIX[look.body], look.body, positions["body"], look.palette, look.seed, name)
            geartex.paint_gear(name, look.head, PREFIX[look.head], positions, look.palette, look.mask, look.seed)
            LOG.info("%s: textures painted", name)
        if args.no_mesh:
            continue
        occlusion = layered_occlusion(mesh, look.variants)
        levels = [mesh["triangles"], *levels_of(mesh, (0.40, 0.14))]
        write_binary(OUT / f"{name}.bin", mesh, occlusion, levels, data["joints"], look.variants)
        if args.preview:
            preview(name, mesh, occlusion)


if __name__ == "__main__":
    main()
