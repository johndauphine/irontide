"""Reduce the soldiers' guns to one material and a few thousand triangles: python tools/enemies_guns.py [name ...]

Each gun becomes `gun_<name>.glb` with the nodes "gun" and "magazine", the origin at the pistol grip
and the muzzle toward -Z.
"""
from __future__ import annotations

import sys

import bpy
import numpy as np

from enemies_common import GUNS, LOG, OUT, WORK, setup_logging
from enemies_pack import pack

# name: (triangles to aim for, atlas size)
WANTED = {"rifle": (6500, 1024), "smg": (5500, 1024), "battle_rifle": (6500, 1024), "marksman": (8000, 1024), "pump_shotgun": (5000, 1024), "lmg": (8000, 1024)}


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
        # The sources are display pieces in clean bright steel. A used service rifle is dark, dull and slightly brown.
        shown = atlas["color"][y:y + h, x:x + w, :3]
        shown[:] = shown ** 1.25 * (0.92 - 0.18 * orm[..., 2:3]) * [1.0, 0.98, 0.95]
        orm[..., 1] = np.clip(orm[..., 1] * 0.7 + 0.22, 0.32, 0.9)
        atlas["orm"][y:y + h, x:x + w, :3] = orm
        where[m] = np.array([x, y, w, h]) / size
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
