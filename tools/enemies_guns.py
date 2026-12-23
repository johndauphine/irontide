"""Reduce the soldiers' guns to one material and a few thousand triangles: python tools/enemies_guns.py [name ...]

Each gun becomes `gun_<name>.glb` with the nodes "gun" and "magazine", the origin at the pistol grip
and the muzzle toward -Z.
"""
from __future__ import annotations

import sys

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from scipy.spatial import cKDTree

from enemies_common import GUNS, LOG, OUT, WORK, Noise3, blur, mix, rasterize, setup_logging, smooth
from enemies_pack import pack

# name: (triangles to aim for, atlas size)
WANTED = {"rifle": (7500, 1024), "smg": (5500, 1024), "battle_rifle": (6500, 1024), "marksman": (8000, 1024), "pump_shotgun": (5000, 1024), "lmg": (8000, 1024)}


def socket_image(material, name: str) -> np.ndarray | None:
    """Pixels (h, w, 4) of the image that feeds a socket of the principled shader, looking through helper nodes."""
    shader = next(n for n in material.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    stack = [l.from_node for l in shader.inputs[name].links]
    while stack:
        node = stack.pop()
        if node.type == "TEX_IMAGE" and node.image:
            image = node.image
            pixels = np.empty(len(image.pixels), np.float32); image.pixels.foreach_get(pixels)
            return pixels.reshape(image.size[1], image.size[0], 4)
        stack += [l.from_node for socket in node.inputs for l in socket.links]
    return None


def tile(pixels, width, height, fallback) -> np.ndarray:
    """Box-resample to (height, width, 3), or fill with a constant."""
    if pixels is None:
        return np.broadcast_to(np.asarray(fallback, np.float32), (height, width, 3))
    rows = np.linspace(0, pixels.shape[0], height + 1).astype(int); columns = np.linspace(0, pixels.shape[1], width + 1).astype(int)
    summed = np.add.reduceat(np.add.reduceat(pixels[..., :3], rows[:-1], 0), columns[:-1], 1)
    return summed / (np.diff(rows)[:, None, None] * np.diff(columns)[None, :, None])


def srgb(*rgb: int) -> np.ndarray:
    return np.array(rgb, np.float32) / 255


def sharp_edges(corners: np.ndarray, spacing: float = 0.0012) -> np.ndarray:
    """Points along every convex edge sharper than 35 degrees: that is where the finish wears off first."""
    _, index = np.unique(np.round(corners.reshape(-1, 3) * 2e4).astype(np.int64), axis=0, return_inverse=True)
    index = index.reshape(-1, 3)
    face = np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0])
    face /= np.maximum(np.linalg.norm(face, axis=1, keepdims=True), 1e-12)
    centre, open_edges, points = corners.mean(1), {}, []
    for t, row in enumerate(index):
        for c in range(3):
            key = (min(row[c], row[(c + 1) % 3]), max(row[c], row[(c + 1) % 3]))
            other = open_edges.pop(key, None)
            if other is None:
                open_edges[key] = t
            elif face[t] @ face[other] < 0.82 and face[t] @ (centre[other] - centre[t]) < 0:
                a, b = corners[t, c], corners[t, (c + 1) % 3]
                points.append(a + (b - a) * np.linspace(0, 1, 2 + int(np.linalg.norm(b - a) / spacing))[:, None])
    return np.concatenate(points)


def openness(corners: np.ndarray, normals: np.ndarray, rays: int = 20, reach: float = 0.035) -> np.ndarray:
    """Short-range occlusion per triangle corner: 1 in the open, 0 in a closed gap."""
    tree = BVHTree.FromPolygons(corners.reshape(-1, 3).tolist(), np.arange(len(corners) * 3).reshape(-1, 3).tolist())
    flat, inverse = np.unique(np.round(np.hstack([corners.reshape(-1, 3) * 2000, normals.reshape(-1, 3) * 4])).astype(np.int64), axis=0, return_inverse=True)
    first = np.zeros(len(flat), int); first[inverse.ravel()] = np.arange(corners.shape[0] * 3)
    k = np.arange(rays) + 0.5
    r, phi = np.sqrt(k / rays), k * 2.399963
    local = np.stack([r * np.cos(phi), r * np.sin(phi), np.sqrt(1 - r * r)], 1)
    result = np.zeros(len(flat))
    for i, c in enumerate(first):
        p, n = corners.reshape(-1, 3)[c], normals.reshape(-1, 3)[c]
        x = np.cross((0.3, 0.2, 0.93) if abs(n[2]) < 0.9 else (1, 0, 0), n); x /= np.linalg.norm(x) + 1e-9
        directions = local @ np.stack([x, np.cross(n, x), n])
        result[i] = 1 - sum(tree.ray_cast(Vector(p + n * 0.0006), Vector(d), reach)[0] is not None for d in directions) / rays
    return result[inverse.ravel()].reshape(-1, 3)


def refinish(name: str, meshes: list, atlas: dict, size: int) -> None:
    """Repaint the atlas in place as a used service weapon: blued steel, bright worn edges, oiled wood, dust in the gaps."""
    corners, normals, uvs = [], [], []
    for o in meshes:
        mesh = o.data; mesh.calc_loop_triangles()
        matrix = np.array(o.matrix_world)
        loops = np.array([t.loops for t in mesh.loop_triangles]); index = np.array([t.vertices for t in mesh.loop_triangles])
        v = np.array([x.co for x in mesh.vertices]) @ matrix[:3, :3].T + matrix[:3, 3]
        n = np.array([x.vector for x in mesh.corner_normals]) @ np.linalg.inv(matrix[:3, :3])
        corners.append(v[index]); normals.append(n[loops] / np.maximum(np.linalg.norm(n[loops], axis=2, keepdims=True), 1e-9))
        uvs.append(np.array([l.uv for l in mesh.uv_layers[0].data])[loops])
    corners, normals, uvs = (np.concatenate(a) for a in (corners, normals, uvs))
    reach = openness(corners, normals)
    order = np.argsort(reach.mean(1))  # Mirrored parts share texels with hidden ones. The visible side is painted last and wins.
    corners, uvs, reach = corners[order], uvs[order], reach[order]
    fields, _ = rasterize(uvs, np.dstack([corners, reach]).astype(np.float32), (size, size))
    fields = fields[::-1]  # Blender stores images from the bottom row up.
    p, gap = fields[..., :3], np.clip(1 - fields[..., 3], 0, 0.75)
    distance = cKDTree(sharp_edges(corners)).query(p.reshape(-1, 3), distance_upper_bound=0.01, workers=3)[0].reshape(size, size)

    colour, orm = atlas["color"][..., :3].copy(), atlas["orm"][..., :3].copy()
    noise = Noise3(31)
    coarse, fine = noise(p, 60, 3), noise(p, 420, 3)
    light = colour.mean(2)
    ratio = np.clip(light / (blur(light, 14) + 0.02), 0.55, 1.6)  # Scratches and seams of the source, without its large blotches.
    wood = smooth(0.06, 0.12, blur(colour[..., 0] - colour[..., 2], 1.5)) * smooth(0.6, 0.3, orm[..., 2])
    metal = smooth(0.25, 0.6, orm[..., 2]) * (1 - wood)
    steel = srgb(64, 65, 68) * (ratio ** 0.8 * (0.86 + 0.32 * coarse))[..., None]
    polymer = srgb(50, 50, 50) * (ratio ** 0.6 * (0.9 + 0.2 * coarse))[..., None]
    grain = np.clip(light / (blur(light, 40) + 0.02), 0.5, 1.5)
    timber = srgb(116, 72, 44) * (grain * (0.75 + 0.45 * coarse))[..., None]
    out = mix(mix(polymer, steel, metal), timber, wood)
    rough = mix(mix(0.62 + 0.10 * (fine - 0.5), 0.40 + 0.34 * (coarse - 0.45) + 0.16 * (fine - 0.5), metal), 0.46 + 0.2 * (coarse - 0.5), wood)

    worn = smooth(0.0026, 0.0003, distance - 0.0022 * (fine - 0.42)) * smooth(0.36, 0.56, coarse + (fine - 0.5) * 0.5)
    chips = smooth(0.70, 0.76, noise(p + 2, 260, 2)) * smooth(0.55, 0.7, coarse)
    bare = np.clip(worn + chips * 0.6, 0, 1)
    out = mix(out, srgb(166, 160, 150), bare * metal * 0.85)
    out = out * (1 + bare * (1 - metal) * 0.45)[..., None]
    rough = mix(rough, 0.30, bare * metal)
    dust = np.clip(gap * 1.3 - 0.25, 0, 1) * smooth(0.35, 0.6, noise(p + 5, 90, 3))
    out = mix(out * (1 - 0.55 * gap)[..., None], srgb(112, 100, 82), dust * 0.28)
    rough = np.clip(rough + dust * 0.3, 0.24, 0.95)
    atlas["color"][..., :3] = np.clip(out, 0, 1)
    atlas["orm"][..., :3] = np.dstack([1 - gap * 0.7, rough, np.clip(metal * (0.72 + 0.28 * bare) * (1 - dust), 0, 1)])
    LOG.info("%s: refinished, %.0f%% bare metal", name, bare.mean() * 100)


def convert(name: str, target: int, size: int) -> None:
    """Atlas the materials, merge the meshes and hand the result to gltfpack."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(GUNS / f"{name}.glb"))
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    for mesh in meshes:  # Drop scripts' leftovers that would double the size.
        matrix = mesh.matrix_world.copy(); mesh.parent = None; mesh.matrix_world = matrix
    materials = sorted({m.name for o in meshes for m in o.data.materials if m})
    area = {m: 0.0 for m in materials}
    for o in meshes:
        for p in o.data.polygons:
            area[o.data.materials[p.material_index].name] += p.area
    textured = sorted((m for m in materials if socket_image(bpy.data.materials[m], "Base Color") is not None), key=lambda m: -area[m])
    flat = [m for m in materials if m not in textured]
    half, strip = size // 2, 32 if flat else 0  # Plain colours only need a few texels at the bottom.
    cells = {1: [(0, strip, size, size - strip)], 2: [(0, half, size, half), (0, strip, size, half - strip)]}.get(len(textured)) or \
        [(0, half, size, half), (0, strip, half, half - strip), (half, strip, half // 2, half - strip), (half + half // 2, strip, half // 2, half - strip)]
    if len(textured) > 4:  # Small parts share the lower right quarter.
        rest = len(textured) - 2; rows = -(-rest // 2); high = (half - strip) // rows
        cells = cells[:2] + [(half + (i % 2) * half // 2, strip + (i // 2) * high, half // 2, high) for i in range(rest)]
    cells = cells[:len(textured)] + [(32 * i, 0, 32, 32) for i in range(len(flat))]
    materials = textured + flat
    atlas = {k: np.zeros((size, size, 4), np.float32) for k in ("color", "normal", "orm")}
    for a in atlas.values():
        a[..., 3] = 1
    where = {}
    for m, (x, y, w, h) in zip(materials, cells):
        material = bpy.data.materials[m]
        shader = next(n for n in material.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
        colour = tile(socket_image(material, "Base Color"), w, h, shader.inputs["Base Color"].default_value[:3])
        atlas["color"][y:y + h, x:x + w, :3] = colour
        atlas["normal"][y:y + h, x:x + w, :3] = tile(socket_image(material, "Normal"), w, h, (0.5, 0.5, 1))
        orm = tile(socket_image(material, "Roughness"), w, h, (1, shader.inputs["Roughness"].default_value, shader.inputs["Metallic"].default_value)).copy()
        orm[..., 0] = 1
        atlas["orm"][y:y + h, x:x + w, :3] = orm
        where[m] = np.array([x, y, w, h]) / size
    for o in meshes:
        if not o.data.uv_layers:
            o.data.uv_layers.new(name="UVMap")
        o.data.uv_layers[0].name = "UVMap"  # Equal names, or joining would keep separate layers.
        layer = o.data.uv_layers[0].data
        uv = np.empty(len(layer) * 2, np.float32); layer.foreach_get("uv", uv); uv = uv.reshape(-1, 2)
        for p in o.data.polygons:
            x, y, w, h = where[o.data.materials[p.material_index].name]
            loops = list(p.loop_indices)
            local = uv[loops] - np.floor(uv[loops].min(0) + 1e-4)
            uv[loops] = np.clip(local, 0, 1) * [w, h] + [x, y]
        layer.foreach_set("uv", uv.ravel())
        while len(o.data.uv_layers) > 1:
            o.data.uv_layers.remove(o.data.uv_layers[-1])
    refinish(name, meshes, atlas, size)
    images = {}
    for kind, pixels in atlas.items():
        image = bpy.data.images.new(f"{name}_{kind}", size, size)
        image.colorspace_settings.name = "sRGB" if kind == "color" else "Non-Color"
        image.pixels.foreach_set(pixels.ravel()); image.filepath_raw = str(WORK / f"gun_{name}_{kind}.png"); image.file_format = "PNG"; image.save()
        images[kind] = image
    merged = bpy.data.materials.new("gun"); merged.use_nodes = True
    nodes, links = merged.node_tree.nodes, merged.node_tree.links
    shader = nodes["Principled BSDF"]
    texture = {k: nodes.new("ShaderNodeTexImage") for k in images}
    for k, node in texture.items():
        node.image = images[k]
    links.new(texture["color"].outputs[0], shader.inputs["Base Color"])
    split = nodes.new("ShaderNodeSeparateColor"); links.new(texture["orm"].outputs[0], split.inputs[0])
    links.new(split.outputs[1], shader.inputs["Roughness"]); links.new(split.outputs[2], shader.inputs["Metallic"])
    bump = nodes.new("ShaderNodeNormalMap"); links.new(texture["normal"].outputs[0], bump.inputs["Color"]); links.new(bump.outputs[0], shader.inputs["Normal"])

    for o in meshes:
        o.data.materials.clear(); o.data.materials.append(merged)
        o.data.polygons.foreach_set("material_index", np.zeros(len(o.data.polygons), np.int32))
    groups = {"gun": [o for o in meshes if "magazine" not in o.name], "magazine": [o for o in meshes if "magazine" in o.name]}
    for label, objects in groups.items():
        if not objects:
            continue
        with bpy.context.temp_override(active_object=objects[0], selected_editable_objects=objects, object=objects[0], selected_objects=objects):
            bpy.ops.object.join()
        objects[0].name = label
        for modifier in list(objects[0].modifiers):
            objects[0].modifiers.remove(modifier)
    total = sum(len(o.data.loop_triangles) or sum(len(p.vertices) - 2 for p in o.data.polygons) for o in bpy.data.objects if o.type == "MESH")
    source = WORK / f"gun_{name}.glb"
    bpy.ops.export_scene.gltf(filepath=str(source), export_format="GLB", export_yup=True, export_apply=True)
    pack(source, OUT / f"gun_{name}.glb", "-kn", "-si", f"{min(1, target / total):.3f}", "-se", "0.03", "-vpf", "-cc", "-tq", "color,attrib,normal", "9")
    LOG.info("%s: %d triangles reduced to about %d", name, total, target)


if __name__ == "__main__":
    setup_logging()
    for gun in sys.argv[1:] or WANTED:
        convert(gun, *WANTED[gun])
