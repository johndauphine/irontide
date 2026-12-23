"""Bakes sky light and all bounced light into one page: light.webp and light.json.

Direct sunlight is left out, because the render system adds it in real time with sharp shadows. Two Cycles
passes give the rest: "direct" with only the sky, and "indirect" with sky and sun. The sum is irradiance in the
units of src/render/lighting.js. The page stores sqrt(irradiance / range).

Environment: BAKE_SAMPLES (default 96), BAKE_PAGE (default 2048, smaller for previews), BAKE_THREADS (default 3).
"""
from __future__ import annotations

import json
import logging
import math
import os
import pickle
import time
from pathlib import Path

import bpy
import numpy as np
from PIL import Image
from scipy import ndimage

import level_art
import level_mesh as mesh

LOG = logging.getLogger("level.bake")
OUT = Path(__file__).resolve().parent.parent / "public/assets/level"
WORK = Path("/tmp/level")
SKY = Path("/tmp/render/sky_bake.hdr")  # written by src/render/sky_build.py
SUN, SUN_COLOR, SUN_POWER, SKY_POWER = (-0.6428, 0.5, 0.5803), (1.0, 0.83, 0.62), 10.0, 0.62
RANGE = 5.0
BOUNCE = 1.6  # albedo factor: games light their shadows more than reality, and more bounced colour does it best
LIFT = (1.22, .96, .012)  # factor, exponent and floor of the final curve, which opens the darkest corners


def blender(p: np.ndarray) -> np.ndarray:
    """Game coordinates to Blender coordinates."""
    return np.stack([p[:, 0], -p[:, 2], p[:, 1]], 1)


def albedo(info: dict) -> np.ndarray:
    """Mean linear colour of every tileable layer."""
    out = []
    for i in range(len(info["arch"])):
        a = np.asarray(Image.open(WORK / f"pages/arch{i:02}_c.png").convert("RGB").resize((128, 128))).astype("f4") / 255
        out.append((a ** 2.2).mean((0, 1)))
    return np.array(out)


def add_object(name: str, pos: np.ndarray, tri: np.ndarray, color: np.ndarray, material, uv: np.ndarray | None = None):
    """Mesh object with one colour per vertex and optional lightmap coordinates."""
    me = bpy.data.meshes.new(name); me.vertices.add(len(pos)); me.vertices.foreach_set("co", blender(pos).astype("f4").ravel())
    me.loops.add(tri.size); me.loops.foreach_set("vertex_index", tri.astype("i4").ravel()); me.polygons.add(len(tri)); me.polygons.foreach_set("loop_start", np.arange(0, tri.size, 3, dtype="i4"))
    me.update(calc_edges=True)
    rgba = np.concatenate([np.clip(color, 0, .8), np.ones((len(color), 1))], 1).astype("f4"); me.color_attributes.new("tone", "FLOAT_COLOR", "POINT").data.foreach_set("color", rgba.ravel())
    if uv is not None: me.uv_layers.new(name="light").data.foreach_set("uv", np.stack([uv[:, 0], 1 - uv[:, 1]], 1)[tri.ravel()].astype("f4").ravel())
    me.materials.append(material); o = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(o)
    return o


def scene(art: dict):
    """Blender scene: the lit surfaces, everything that only blocks light, sky and sun. Returns target, image, sun."""
    bpy.ops.wm.read_factory_settings(use_empty=True); s = bpy.context.scene; s.render.engine = "CYCLES"; c = s.cycles
    c.device = "CPU"; c.samples = int(os.environ.get("BAKE_SAMPLES", 96)); c.use_adaptive_sampling = False; c.use_denoising = False; c.max_bounces = c.diffuse_bounces = 4; c.sample_clamp_indirect = 12; c.caustics_reflective = c.caustics_refractive = False
    s.render.threads_mode = "FIXED"; s.render.threads = int(os.environ.get("BAKE_THREADS", 3))
    material = bpy.data.materials.new("level"); material.use_nodes = True; n, l = material.node_tree.nodes, material.node_tree.links; n.clear()
    tone = n.new("ShaderNodeVertexColor"); tone.layer_name = "tone"; bsdf = n.new("ShaderNodeBsdfDiffuse"); end = n.new("ShaderNodeOutputMaterial"); l.new(tone.outputs[0], bsdf.inputs[0]); l.new(bsdf.outputs[0], end.inputs[0])
    page = int(os.environ.get("BAKE_PAGE", 2048)); image = bpy.data.images.new("light", page, page, alpha=True, float_buffer=True); target_node = n.new("ShaderNodeTexImage"); target_node.image = image; n.active = target_node
    means = albedo(art["info"]); lit = [k for k in art["chunks"] if k.charts]; ground = art["ground"]; near, uvs, tris, colors, offset = [], [], [], [], 0; rest = [[], [], []]; far = 0

    def block(pos, tri, color):
        nonlocal far
        rest[0].append(pos); rest[1].append(tri + far); rest[2].append(color); far += len(pos)
    for k in lit:
        color = means[k.layer[:, 0]] * k.color[:, :3] * BOUNCE; color[k.flag == mesh.GLASS] = .03
        near.append(k.pos); uvs.append(k.uv1); tris.append(k.tri[k.bake] + offset); colors.append(color); offset += len(k.pos)
        if (~k.bake).any(): block(k.pos, k.tri[~k.bake], color)
    control = art["control"]; x0, _, z0, _ = level_art.GROUND; ix = np.clip(((ground.pos[:, 0] - x0) * 8).astype(int), 0, control.shape[1] - 1); iz = np.clip(((ground.pos[:, 2] - z0) * 8).astype(int), 0, control.shape[0] - 1); w = control[iz, ix]
    index = {name: i for i, name in enumerate(art["info"]["arch"])}; tone_g = means[index["asphalt"]] * .9 * BOUNCE * np.ones((len(ground.pos), 1)); tone_g += (means[index["slab"]] * .58 * BOUNCE - tone_g) * w[:, :1]; tone_g += (means[index["gravel"]] * .85 * BOUNCE - tone_g) * w[:, 1:2]
    near.append(ground.pos); uvs.append(ground.uv1); tris.append(ground.tri + offset); colors.append(tone_g)
    for k in art["chunks"]:
        if not k.charts: block(k.pos, k.tri, means[k.layer[:, 0]] * k.color[:, :3] * BOUNCE)
    # Fixed props. The coarsest level of detail is enough, but plants and mesh would block too much.
    for p in art["instances"]:
        if p["dynamic"]: continue
        lod = art["library"][p["name"]][-1]; m = mesh.rotation(p["rot"][0], p["rot"][1], p["rot"][2])
        for part, k in lod.items():
            if part != "cut": block(k.pos * p["scale"] @ m.T + p["pos"], k.tri, np.full((len(k.pos), 3), .2) * p["tint"])
    target = add_object("target", np.concatenate(near), np.concatenate(tris), np.concatenate(colors), material, np.concatenate(uvs))
    plain = material.copy(); plain.node_tree.nodes.remove(next(x for x in plain.node_tree.nodes if x.type == "TEX_IMAGE")); add_object("rest", np.concatenate(rest[0]), np.concatenate(rest[1]), np.concatenate(rest[2]), plain)
    world = bpy.data.worlds.new("sky"); s.world = world; world.use_nodes = True; wn, wl = world.node_tree.nodes, world.node_tree.links; env = wn.new("ShaderNodeTexEnvironment"); env.image = bpy.data.images.load(str(SKY)); back = next((x for x in wn if x.type == "BACKGROUND"), None) or wn.new("ShaderNodeBackground"); out = next((x for x in wn if x.type == "OUTPUT_WORLD"), None) or wn.new("ShaderNodeOutputWorld")
    back.inputs[1].default_value = SKY_POWER; wl.new(env.outputs[0], back.inputs[0]); wl.new(back.outputs[0], out.inputs[0])
    from mathutils import Vector
    lamp = bpy.data.lights.new("sun", "SUN"); lamp.energy = SUN_POWER; lamp.color = SUN_COLOR; lamp.angle = math.radians(.6); sun = bpy.data.objects.new("sun", lamp); sun.rotation_mode = "QUATERNION"; sun.rotation_quaternion = Vector((SUN[0], -SUN[2], SUN[1])).to_track_quat("Z", "Y"); s.collection.objects.link(sun)
    LOG.info("scene: %d lit triangles, %d others", sum(len(t) for t in tris), sum(len(t) for t in rest[1]))
    return target, image, sun


def bake(target, image, passes: set) -> np.ndarray:
    """One bake as irradiance (rows from the top), with -1 where no triangle covers the texel."""
    size = image.size[0]; image.pixels.foreach_set(np.full(size * size * 4, -1, "f4")); s = bpy.context.scene; bpy.context.view_layer.objects.active = target; target.select_set(True); began = time.time()
    s.render.bake.use_pass_color = False
    bpy.ops.object.bake(type="DIFFUSE", pass_filter=passes, margin=0, use_clear=False)
    out = np.empty(size * size * 4, "f4"); image.pixels.foreach_get(out); LOG.info("bake %s: %.0f s", passes, time.time() - began)
    return out.reshape(size, size, 4)[::-1, :, :3] * np.where(out.reshape(size, size, 4)[::-1, :, :1] < -.5, 1, math.pi)


def charts(art: dict, page: int) -> np.ndarray:
    """Chart number of every texel, 0 outside."""
    owner = np.zeros((page, page), "i4"); k = page / level_art.PAGE; number = 0
    for c in [*art["chunks"], art["ground"]]:
        for ch in c.charts or ():
            number += 1; x, y, w, h = ch["cell"]; owner[int(y * k):math.ceil((y + h) * k), int(x * k):math.ceil((x + w) * k)] = number
    return owner


def clean(light: np.ndarray, hit: np.ndarray, owner: np.ndarray, noise: float) -> np.ndarray:
    """Remove noise inside each chart and fill the texels that no triangle covers.

    The filter compares square roots, so it keeps contact shadows and never mixes two charts.
    """
    value = np.sqrt(np.maximum(light, 0)); value[~hit] = 0
    # Lone black or bright texels: compare with the median of the covered neighbours.
    middle = np.stack([ndimage.median_filter(value[..., k], 3) for k in range(3)], 2); odd = np.abs(value.mean(2) - middle.mean(2)) > .35 * np.maximum(middle.mean(2), .06); value[odd & hit] = middle[odd & hit]
    for reach in (1, 2, 3):
        total, weight = value * hit[..., None], hit.astype("f4"); sigma = noise / reach
        for dy in range(-1, 2):
            for dx in range(-1, 2):
                if not dx and not dy: continue
                other = np.roll(value, (dy * reach, dx * reach), (0, 1)); same = (np.roll(owner, (dy * reach, dx * reach), (0, 1)) == owner) & np.roll(hit, (dy * reach, dx * reach), (0, 1)) & hit
                w = same * np.exp(-((other - value).mean(2) / (sigma * np.maximum(value.mean(2), .1))) ** 2) * (.7 if dx and dy else 1); total = total + other * w[..., None]; weight = weight + w
        value = np.where(hit[..., None], total / np.maximum(weight, 1e-6)[..., None], value)
    near = ndimage.distance_transform_edt(~hit, return_distances=False, return_indices=True)
    return value[near[0], near[1]]


def main() -> None:
    art = pickle.loads((WORK / "art.pkl").read_bytes()); target, image, sun = scene(art); page = image.size[0]
    around = bake(target, image, {"INDIRECT"}); sun.hide_render = True; sky = bake(target, image, {"DIRECT"}); hit = around[..., 0] > -.5
    np.savez(WORK / "light.npz", around=around.astype("f2"), sky=sky.astype("f2"), hit=hit)
    hit &= (around + sky).max(2) > .0015  # black means inside a solid: borrow the light of the nearest free texel
    value = np.sqrt(LIFT[0] * clean(around + sky, hit, charts(art, page), .5) ** (2 * LIFT[1]) + LIFT[2]); code = np.clip(value / math.sqrt(RANGE), 0, 1)
    LOG.info("irradiance: median %.2f, 5%% below %.3f, %.2f%% clipped", np.median(value[hit]) ** 2, np.percentile(value[hit], 5) ** 2, 100 * (code[hit] >= 1).mean())
    rng = np.random.default_rng(1); Image.fromarray(np.floor(code * 255 + rng.random(code.shape)).clip(0, 255).astype("u1")).save(OUT / "light.webp", quality=95, method=5)
    (OUT / "light.json").write_text(json.dumps(dict(range=RANGE, page=page))); LOG.info("light.webp: %d KB", (OUT / "light.webp").stat().st_size // 1024)
