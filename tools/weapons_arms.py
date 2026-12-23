"""Build the first-person arm: a tactical glove and a cloth-simulated sleeve on one skeleton.

Source mesh: the generic hand of the WebXR input profiles (MIT). It is subdivided, inflated into a glove, given a
knuckle guard, pads and strap, and extended by a forearm. Every surface detail is painted by code.
The game mirrors the right arm to get the left one.

    python tools/weapons_arms.py --hand right.glb --sleeve sleeve.npy --out public/assets/weapons
"""
from __future__ import annotations

import argparse
import json
import logging
import struct
import sys
from pathlib import Path

import numpy as np
from scipy.spatial.transform import Rotation

sys.path.insert(0, str(Path(__file__).resolve().parent))
import weapons_texlib as tx  # noqa: E402

LOG = logging.getLogger("weapons_arms")
FINGERS = ["thumb", "index", "middle", "ring", "pinky"]
AXIS = np.array([0.0345, 0.0, 0.004])  # Centre line of the forearm (x, z), taken from the open end of the hand mesh.
ELBOW_Y, SHOULDER_Y, WRIST_Y = 0.335, 0.62, 0.056
SIZE = 2048


def read_hand(path: Path):
    """Return positions, faces, weights and joint frames of the source hand."""
    raw = path.read_bytes()
    n = struct.unpack("<I", raw[12:16])[0]
    doc, blob = json.loads(raw[20:20 + n]), raw[28 + n:]
    kinds = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
    count = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}

    def accessor(i):
        a = doc["accessors"][i]
        v = doc["bufferViews"][a["bufferView"]]
        dtype, width = np.dtype(kinds[a["componentType"]]), count[a["type"]]
        start = v.get("byteOffset", 0) + a.get("byteOffset", 0)
        stride = v.get("byteStride", dtype.itemsize * width)
        rows = np.frombuffer(blob, np.uint8)[start:]
        index = np.arange(a["count"])[:, None] * stride + np.arange(dtype.itemsize * width)
        return np.frombuffer(rows[index].tobytes(), dtype).reshape(a["count"], width)

    primitive = doc["meshes"][0]["primitives"][0]
    attributes = primitive["attributes"]
    skin = doc["skins"][0]
    names = [doc["nodes"][i]["name"] for i in skin["joints"]]
    joints, weights = accessor(attributes["JOINTS_0"]).astype(int), accessor(attributes["WEIGHTS_0"]).astype(np.float64)
    if weights.max() > 1.5:
        weights = weights / np.iinfo(accessor(attributes["WEIGHTS_0"]).dtype).max
    position = accessor(attributes["POSITION"]).astype(np.float64)
    dense = np.zeros((len(position), len(names)))
    np.add.at(dense, (np.repeat(np.arange(len(position)), 4), joints.ravel()), weights.ravel())
    frames = {}
    for i in skin["joints"]:
        node = doc["nodes"][i]
        frames[node["name"]] = (np.array(node["translation"], float), Rotation.from_quat(node["rotation"]).as_matrix())
    return position, accessor(primitive["indices"]).reshape(-1, 3).astype(int), dense, names, frames


def subdivide_and_unwrap(position, faces, weights):
    """Weld, extend the wrist, subdivide once and unwrap with Blender. Returns corner-indexed arrays."""
    import bpy

    key = np.round(position * 1e6).astype(np.int64)
    _, first, inverse = np.unique(key, axis=0, return_index=True, return_inverse=True)
    inverse = inverse.ravel()
    position, weights, faces = position[first], weights[first], inverse[faces]
    faces = faces[(faces[:, 0] != faces[:, 1]) & (faces[:, 1] != faces[:, 2]) & (faces[:, 0] != faces[:, 2])]
    # Remove the cap that closes the wrist, then continue the open edge up the forearm so the sleeve never shows a hollow arm.
    n = np.cross(position[faces[:, 1]] - position[faces[:, 0]], position[faces[:, 2]] - position[faces[:, 0]])
    faces = faces[~((position[faces][..., 1].min(1) > 0.058) & (n[:, 1] > 0.85 * np.linalg.norm(n, axis=1)))]
    edges = {}
    for tri in faces:
        for a, b in ((tri[0], tri[1]), (tri[1], tri[2]), (tri[2], tri[0])):
            edges[(a, b)] = True
    boundary = {a: b for a, b in edges if (b, a) not in edges}
    start = max(boundary, key=lambda a: position[a][1])
    loop, at = [start], boundary[start]
    while at != start:
        loop.append(at)
        at = boundary[at]
    LOG.info("wrist loop: %d vertices, centre %s", len(loop), position[loop].mean(0).round(4))
    extra_p, extra_w, extra_f, previous = [], [], [], loop
    for ring in range(1, 6):
        base = len(position) + len(extra_p)
        for v in loop:
            p = position[v].copy()
            p[1] += (0.080 + ring * 0.010 - p[1]) * min(1.0, 0.45 + ring * 0.2)
            extra_p.append(p)
            extra_w.append(weights[v])
        current = [base + i for i in range(len(loop))]
        for i in range(len(loop)):
            a, b, c, d = previous[i], previous[(i + 1) % len(loop)], current[(i + 1) % len(loop)], current[i]
            extra_f += [(b, a, d), (b, d, c)]
        previous = current
    position = np.concatenate([position, extra_p])
    weights = np.concatenate([weights, extra_w])
    faces = np.concatenate([faces, extra_f])

    bpy.ops.wm.read_factory_settings(use_empty=True)
    mesh = bpy.data.meshes.new("hand")
    mesh.from_pydata(position.tolist(), [], faces.tolist())
    obj = bpy.data.objects.new("hand", mesh)
    bpy.context.scene.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    for j in range(weights.shape[1]):
        group = obj.vertex_groups.new(name=str(j))
        for v in np.nonzero(weights[:, j] > 1e-4)[0]:
            group.add([int(v)], float(weights[v, j]), "REPLACE")
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.tris_convert_to_quads(face_threshold=1.0, shape_threshold=1.0)
    bpy.ops.object.mode_set(mode="OBJECT")
    modifier = obj.modifiers.new("s", "SUBSURF")
    modifier.levels = 1
    bpy.ops.object.modifier_apply(modifier="s")
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=1.25, island_margin=0.004, area_weight=0.0, correct_aspect=False)
    bpy.ops.mesh.quads_convert_to_tris()
    bpy.ops.object.mode_set(mode="OBJECT")
    mesh = obj.data
    n = len(mesh.vertices)
    p, w = np.zeros(n * 3), np.zeros((n, weights.shape[1]))
    mesh.vertices.foreach_get("co", p)
    for v in mesh.vertices:
        for g in v.groups:
            w[v.index, g.group] = g.weight
    corners, uv = np.zeros(len(mesh.loops), int), np.zeros(len(mesh.loops) * 2)
    mesh.loops.foreach_get("vertex_index", corners)
    mesh.uv_layers.active.data.foreach_get("uv", uv)
    uv = uv.reshape(-1, 2)
    uv[:, 1] = 1 - uv[:, 1]
    return p.reshape(-1, 3), w / np.maximum(w.sum(1, keepdims=True), 1e-6), corners.reshape(-1, 3), uv.reshape(-1, 3, 2)


def vertex_normals(p, faces):
    n = np.zeros_like(p)
    face = np.cross(p[faces[:, 1]] - p[faces[:, 0]], p[faces[:, 2]] - p[faces[:, 0]])
    for k in range(3):
        np.add.at(n, faces[:, k], face)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)


class GloveDesign:
    """The glove as functions of position, normal and bone weights. All lengths are metres."""

    def __init__(self, names, frames):
        self.names, self.frames = names, frames
        self.dorsal = np.stack([frames[n][1][:, 1] for n in names])
        self.knuckles = [frames[f"{f}-finger-phalanx-proximal"][0] for f in FINGERS[1:]]

    def side(self, n, w):
        """+1 on the back of the hand or finger, -1 on the palm."""
        d = w @ self.dorsal
        d = d / np.linalg.norm(d, axis=-1, keepdims=True)
        return (d * n).sum(-1)

    def finger_weight(self, w, finger):
        prefix = "thumb-phalanx" if finger == "thumb" else f"{finger}-finger-phalanx"
        ids = [i for i, n in enumerate(self.names) if n.startswith(prefix) or n == f"{finger}{'' if finger == 'thumb' else '-finger'}-tip"]
        return w[..., ids].sum(-1)

    def bones(self, finger):
        if finger == "thumb":
            return ["thumb-phalanx-proximal", "thumb-phalanx-distal", "thumb-tip"]
        return [f"{finger}-finger-phalanx-{s}" for s in ("proximal", "intermediate", "distal")] + [f"{finger}-finger-tip"]

    def local(self, p, bone):
        """Position in a joint frame: x across, y dorsal, z along the bone toward the tip."""
        origin, basis = self.frames[bone]
        q = (p - origin) @ basis
        q = q * np.array([1.0, 1.0, -1.0])
        return q

    def guard(self, p):
        """Knuckle guard: signed distance (negative inside) of its outline on the back of the hand."""
        total = np.zeros(p.shape[:-1])
        for i, k in enumerate(self.knuckles):
            centre = k + np.array([0, 0.004, 0])
            radius = [0.0112, 0.0118, 0.0112, 0.0098][i]
            d = np.hypot((p[..., 1] - centre[1]) * 0.82, p[..., 2] - centre[2]) - radius
            total += np.exp(-d * 420)
        return -np.log(np.maximum(total, 1e-30)) / 420

    def strap(self, p):
        return np.abs(p[..., 1] - 0.052) - 0.0105

    def finger_pads(self, p, w, s):
        """Moulded rubber bars on the back of each finger."""
        h = np.zeros(p.shape[:-1])
        for finger in FINGERS:
            fw = tx.smooth(0.45, 0.75, self.finger_weight(w, finger))
            chain = self.bones(finger)
            for a, b in zip(chain[:-1], chain[1:]):
                q = self.local(p, a)
                length = np.linalg.norm(self.frames[b][0] - self.frames[a][0])
                if a.endswith("distal") and finger != "thumb":
                    continue
                centres = [0.55] if length < 0.031 else [0.42, 0.70]
                half = 0.0042 if len(centres) == 2 else 0.0052
                if finger == "thumb":
                    centres, half = [0.52], 0.0058
                for c in centres:
                    dx = np.abs(q[..., 0]) - 0.0058
                    dz = np.abs(q[..., 2] - c * length) - half
                    d = np.hypot(np.maximum(dx + 0.002, 0), np.maximum(dz + 0.002, 0)) - 0.002 + np.minimum(np.maximum(dx, dz) + 0.002, 0)
                    h = np.maximum(h, tx.smooth(0.0006, -0.0010, d) * fw * tx.smooth(0.15, 0.45, s))
        return h

    def macro(self, p, n, w):
        """Displacement that the low mesh itself carries."""
        s = self.side(n, w)
        hand = 1 - np.clip(sum(self.finger_weight(w, f) for f in FINGERS), 0, 1)
        body = tx.smooth(0.25, 0.6, s) * tx.smooth(-0.0001, 0.0001, 1.0)
        guard = tx.smooth(0.0008, -0.0022, self.guard(p)) * body
        crown = np.zeros(p.shape[:-1])
        for k in self.knuckles:
            crown = np.maximum(crown, tx.smooth(0.0115, 0.002, np.hypot(p[..., 1] - k[1], p[..., 2] - k[2])))
        h = 0.0010 + guard * (0.0024 + 0.0020 * crown)
        h += tx.smooth(0.0008, -0.0008, self.strap(p)) * 0.0017
        h += self.finger_pads(p, w, s) * 0.0011
        # Heel and thumb pads on the palm.
        for centre, radius in (((0.02, 0.020, 0.030), 0.017), ((0.012, 0.010, -0.018), 0.016), ((0.02, -0.020, 0.012), 0.015)):
            d = np.linalg.norm((p - np.array(centre)) * np.array([0.5, 0.8, 1.0]), axis=-1)
            h += tx.smooth(radius, radius * 0.72, d) * tx.smooth(-0.2, -0.55, s) * hand * 0.0012
        h += tx.smooth(0.090, 0.075, p[..., 1]) * tx.smooth(0.066, 0.073, p[..., 1]) * 0.0010
        return h

    def paint(self, p, n, w, metres):
        """Full-detail height plus colour, roughness and occlusion."""
        s = self.side(n, w)
        fingers = np.clip(sum(self.finger_weight(w, f) for f in FINGERS), 0, 1)
        h = self.macro(p, n, w)
        wobble = tx.noise(p, 90) * 0.04
        gy, gx = np.gradient(s)
        slope = np.maximum(np.hypot(gx, gy) / metres, 18.0)
        seam = np.clip((s + 0.18 + wobble) / slope, -0.02, 0.02)  # Distance to the palm seam.
        palm = tx.smooth(0.0002, -0.0002, seam)
        guard = self.guard(p)
        on_guard = tx.smooth(0.0002, -0.0004, guard) * tx.smooth(0.25, 0.4, s)
        pads = self.finger_pads(p, w, s)
        on_pad = tx.smooth(0.25, 0.5, pads)
        strap = tx.smooth(0.0003, -0.0003, self.strap(p))
        hem = tx.smooth(0.0715, 0.0725, p[..., 1])
        soft = (1 - on_guard) * (1 - on_pad)

        # Broad folds: fabric bunches between the knuckles, on the thumb web and around the wrist.
        fold = tx.fbm(p * np.array([1, 0.55, 1.3]), 85, 3)
        h += (1 - np.abs(fold) * 1.6) * 0.00055 * soft * (1 - strap) * (1 - 0.35 * fingers)
        h += np.sin(p[..., 1] * 900 + tx.noise(p, 60) * 3.0) * 0.00022 * tx.smooth(0.030, 0.040, p[..., 1]) * tx.smooth(0.047, 0.040, p[..., 1])

        crease = np.zeros_like(h)
        for finger in FINGERS:
            fw = tx.smooth(0.3, 0.6, self.finger_weight(w, finger))
            for bone in self.bones(finger)[:-1]:
                q = self.local(p, bone)
                a = q[..., 2] + tx.noise(p, 160) * 0.0009
                lines = sum(np.exp(-((a - o) / 0.00075) ** 2) * g for o, g in ((0, 1.0), (0.0031, 0.55), (-0.0030, 0.6)))
                crease = np.maximum(crease, lines * fw * tx.smooth(0.1, -0.35, s))
                if not bone.endswith("proximal") or finger == "thumb":
                    rib = tx.smooth(0.0085, 0.006, np.abs(a)) * fw * tx.smooth(0.05, 0.35, s) * (1 - on_pad)
                    h += (0.5 + 0.5 * np.sin(q[..., 2] * 2 * np.pi / 0.0021)) * 0.00042 * rib
        h -= crease * 0.00065

        # Seam between palm leather and back fabric, with a double row of stitches.
        line = np.exp(-(seam / 0.00045) ** 2)
        lip = np.exp(-((np.abs(seam) - 0.0011) / 0.0007) ** 2)
        open_area = soft * (1 - strap) * (1 - hem)
        h += (lip * 0.00028 - line * 0.00055) * open_area
        along = p[..., 1] * 0.9 + p[..., 0] * 0.35 + p[..., 2] * 0.2
        dash = tx.smooth(-0.25, 0.15, np.sin(along * 2 * np.pi / 0.0025))
        thread = np.exp(-((seam + 0.0022) / 0.00034) ** 2) * dash
        # Stitch rows along the strap and hem.
        ring = np.arctan2(p[..., 2] - AXIS[2], p[..., 0] - AXIS[0]) * 0.034
        dash_ring = tx.smooth(-0.25, 0.15, np.sin(ring * 2 * np.pi / 0.0025))
        thread_strap = np.exp(-((self.strap(p) + 0.0018) / 0.00034) ** 2) * dash_ring + np.exp(-((p[..., 1] - 0.0752) / 0.00034) ** 2) * dash_ring
        threads = np.clip(thread * open_area + thread_strap, 0, 1)
        h += threads * 0.00030
        h -= np.exp(-((self.strap(p) + 0.0018) / 0.0008) ** 2) * 0.00016 * strap

        # Fine surface: twill on the back, pebbled leather on the palm, moulded texture on rubber.
        across = np.where(np.abs(n[..., 0]) > np.abs(n[..., 2]), p[..., 2], p[..., 0])
        tau = 2 * np.pi
        weave = np.sin((across + p[..., 1]) * tau / 0.00105) * np.sin((across - p[..., 1] * 0.6) * tau / 0.0009)
        grain = tx.fbm(p, 1500, 2)
        pebble = np.abs(tx.fbm(p, 900, 2))
        fabric = soft * (1 - palm) * (1 - strap)
        leather = soft * palm * (1 - strap)
        web = np.sin(ring * tau / 0.0012) * 0.5 + np.sin(p[..., 1] * tau / 0.0016) * 0.5
        h += fabric * (grain * 0.00002) - leather * tx.smooth(0.12, 0.0, pebble) * 0.00006 + strap * web * 0.00006
        # Grip print on the palm and fingertips: small raised hexagon-like dots.
        dots = np.sin(p[..., 1] * tau / 0.0030) * np.sin(p[..., 2] * tau / 0.0030)
        grip_zone = leather * tx.smooth(-0.55, -0.8, s) * tx.smooth(0.034, 0.028, p[..., 1])
        dot_mask = tx.smooth(0.35, 0.55, dots) * grip_zone
        h += dot_mask * 0.00016
        # Guard: bevelled channels between the knuckle plates and small vents.
        channel = np.zeros_like(h)
        for a, b in zip(self.knuckles[:-1], self.knuckles[1:]):
            middle = (a[2] + b[2]) / 2
            channel = np.maximum(channel, np.exp(-((p[..., 2] - middle) / 0.0009) ** 2))
        h -= channel * on_guard * 0.0011
        for k in self.knuckles:
            for offset in (0.0068, 0.0092):
                slot = np.maximum(np.abs(p[..., 1] - k[1] - offset) - 0.0005, np.abs(p[..., 2] - k[2]) - 0.0035)
                h -= tx.smooth(0.0002, -0.0002, slot) * on_guard * 0.0009
        moulded = np.clip(on_guard + on_pad, 0, 1)
        h += moulded * grain * 0.000025

        base = tx.fbm(p, 45, 4)
        fine = tx.fbm(p, 420, 3)
        cloth = tx.mix(np.array([0.082, 0.063, 0.040]), np.array([0.126, 0.099, 0.065]), np.clip(0.5 + base * 0.7 + fine * 0.3, 0, 1))
        hide = tx.mix(np.array([0.034, 0.032, 0.030]), np.array([0.062, 0.057, 0.050]), np.clip(0.5 + base * 0.7 + fine * 0.35, 0, 1))
        rubber = np.array([0.019, 0.0195, 0.020]) * (1 + 0.25 * fine[..., None])
        band = np.array([0.036, 0.037, 0.036]) * (1 + 0.3 * web[..., None])
        colour = tx.mix(cloth, hide, palm)
        colour = tx.mix(colour, band, strap)
        colour = tx.mix(colour, np.array([0.055, 0.052, 0.046]) * np.ones_like(cloth), hem)
        colour = tx.mix(colour, rubber, moulded)
        colour = tx.mix(colour, hide * 0.55, dot_mask)
        colour = tx.mix(colour, np.array([0.150, 0.125, 0.088]) * (0.8 + 0.4 * dash[..., None]), threads)
        # Wear: dust in the hollows, polished leather where the glove touches the gun, scuffed plate edges.
        cavity = height_cavity(h, 6 / 1000 / metres) + 0.6 * height_cavity(h, 1.4 / 1000 / metres)
        colour = colour * np.clip(1 - 900 * np.maximum(-cavity, 0) * 0.55, 0.42, 1)[..., None]
        scuff = moulded * 0.6 * tx.smooth(0.00025, 0.0006, cavity) * tx.smooth(-0.1, 0.5, fine + base * 0.5)
        colour = tx.mix(colour, np.array([0.075, 0.073, 0.068]) * np.ones_like(cloth), scuff * 0.7)
        dirt = tx.smooth(0.05, 0.6, tx.fbm(p, 70, 4) + 0.2 * fine) * (0.25 + 0.2 * palm)
        colour = tx.mix(colour, np.array([0.120, 0.098, 0.070]) * np.ones_like(cloth), dirt * (1 - 0.85 * moulded) * 0.55)
        rough = 0.93 * np.ones_like(h)
        rough = tx.mix(rough, 0.66 + 0.14 * fine, palm * (1 - strap))
        rough = tx.mix(rough, 0.50 + 0.12 * fine + 0.1 * base, moulded)
        rough = np.clip(rough + dirt * 0.18 - scuff * 0.05, 0.3, 1)
        occlusion = np.clip(1 - 1000 * np.maximum(-cavity, 0) * 0.8 - line * open_area * 0.35, 0.25, 1)
        # Which grain the game lays over the surface: 0 leather, 0.5 knit, 1 none (rubber, webbing).
        kind = np.clip(tx.mix(0.5 * fabric, 1.0, np.clip(moulded + strap + hem, 0, 1)), 0, 1)
        return h, colour, rough, occlusion, kind


def height_cavity(h, sigma):
    """Height above the local average: negative in hollows, positive on edges."""
    from scipy import ndimage
    return h - ndimage.gaussian_filter(h, float(np.median(sigma)))


def sleeve_mesh(path: Path):
    """Turn the cloth simulation into arm space, add the cuff, and return the low mesh and the dense grid."""
    grid = np.load(path)  # rows (along) x columns (around) x 3, Blender z is the arm axis
    rows, columns, _ = grid.shape
    p = np.stack([grid[..., 0] + AXIS[0], grid[..., 2], -grid[..., 1] + AXIS[2]], -1)
    # The simulated sleeve is roomy. Taken in, it leaves the hand in view when the arm reaches forward.
    centre = np.array([AXIS[0], 0, AXIS[2]])
    offset = (p - centre) * np.array([1, 0, 1])
    slim = np.interp(p[..., 1], [0.05, 0.12, 0.30, 0.45], [0.80, 0.80, 0.86, 0.95])[..., None]
    return p - offset * (1 - slim)


def paint_sleeve(p):
    """Ripstop field cloth with an original broken-up pattern, a hemmed cuff and a flat-felled seam."""
    rows, columns, _ = p.shape
    from scipy import ndimage
    size_v, size_u = SIZE, SIZE
    wrapped = np.concatenate([p, p[:, :1]], 1)
    v = np.linspace(0, rows - 1, size_v)
    u = np.linspace(0, columns, size_u)
    vv, uu = np.meshgrid(v, u, indexing="ij")
    dense = np.stack([ndimage.map_coordinates(wrapped[..., k], [vv, uu], order=3, mode="nearest") for k in range(3)], -1)
    s = np.linspace(0, 1, size_v)[:, None] * 0.594 * np.ones((1, size_u))      # Rest length along the arm.
    a = np.linspace(0, 1, size_u)[None, :] * 0.40 * np.ones((size_v, 1))         # Rest length around it.
    flat = np.stack([s, a, np.zeros_like(s)], -1)
    ring = np.stack([s, 0.0637 * np.cos(a / 0.0637), 0.0637 * np.sin(a / 0.0637)], -1)  # Periodic noise domain.
    tau = 2 * np.pi
    h = np.zeros_like(s)
    # The weave itself is finer than a texel. The game lays it over the surface as a tile, see src/weapons/detail.js.
    pitch_a, pitch_s = 0.40 / 72, 0.0055
    da = np.abs((a / pitch_a) % 1 - 0.5) * pitch_a
    ds = np.abs((s / pitch_s) % 1 - 0.5) * pitch_s
    rip = np.maximum(tx.smooth(0.0005, 0.0002, da), tx.smooth(0.0005, 0.0002, ds))
    h += rip * 0.00009
    h += tx.fbm(ring, 160, 4) * 0.00035
    cuff = tx.smooth(0.0400, 0.0394, s)
    h += cuff * 0.0012
    dash_a = tx.smooth(-0.25, 0.15, np.sin(a * tau / 0.0025))
    thread = sum(np.exp(-((s - c) / 0.0003) ** 2) for c in (0.0030, 0.0370, 0.0350)) * dash_a
    h -= sum(np.exp(-((s - c) / 0.0009) ** 2) for c in (0.0030, 0.0360)) * 0.00025
    seam_a = 0.40 * 0.62
    dash_s = tx.smooth(-0.25, 0.15, np.sin(s * tau / 0.0025))
    long_seam = tx.smooth(0.0052, 0.0046, np.abs(a - seam_a)) * (1 - cuff)
    h += long_seam * 0.0006
    thread = thread + (np.exp(-((np.abs(a - seam_a) - 0.0034) / 0.0003) ** 2)) * dash_s * (1 - cuff)
    # Button tab on the cuff.
    tab = np.maximum(np.abs(a - 0.40 * 0.18) - 0.026, np.abs(s - 0.0195) - 0.0125)
    on_tab = tx.smooth(0.0003, -0.0003, tab)
    h += on_tab * 0.0014
    thread = thread + np.exp(-((tab + 0.0024) / 0.0003) ** 2) * np.where(np.abs(s - 0.0195) > 0.0095, dash_a, dash_s)
    thread = np.clip(thread, 0, 1)
    h += thread * 0.00028

    q = ring * np.array([0.72, 1.0, 1.0])
    drift = np.stack([tx.fbm(q + 3, 14, 3), tx.fbm(q + 7, 14, 3), tx.fbm(q + 11, 14, 3)], -1) * 0.018
    one, two, three = tx.fbm(q + drift, 17, 4), tx.fbm(q * 1.0 + drift + 5.1, 21, 4), tx.fbm(q + drift * 1.5 + 9.7, 30, 4)
    base = np.array([0.128, 0.122, 0.080]) * np.ones_like(dense)
    colour = tx.mix(base, np.array([0.083, 0.088, 0.053]), tx.smooth(0.05, 0.075, one))
    colour = tx.mix(colour, np.array([0.187, 0.158, 0.103]), tx.smooth(0.16, 0.185, two))
    colour = tx.mix(colour, np.array([0.050, 0.046, 0.032]), tx.smooth(0.24, 0.26, three))
    threadwise = 1 + 0.03 * tx.noise(flat * np.array([1, 0.05, 1]), 1000) + 0.03 * tx.noise(flat * np.array([0.05, 1, 1]), 1000)
    colour = colour * (threadwise * (1 - 0.10 * rip))[..., None]
    colour = tx.mix(colour, np.array([0.115, 0.105, 0.072]) * np.ones_like(colour), thread)
    cavity = height_cavity(h, 9)
    wear = tx.smooth(0.0002, 0.0007, cavity) * 0.35
    colour = tx.mix(colour, np.array([0.15, 0.135, 0.10]) * np.ones_like(colour), wear)
    colour = colour * np.clip(1 + cavity * 650, 0.5, 1.0)[..., None]
    dust = tx.smooth(0.1, 0.6, tx.fbm(ring, 26, 4)) * 0.28
    colour = tx.mix(colour, np.array([0.20, 0.165, 0.12]) * np.ones_like(colour), dust)
    rough = np.clip(0.90 + 0.06 * tx.fbm(ring, 300, 2), 0.7, 1)
    return dense, h, colour, rough, cavity


def radial_occlusion(dense):
    """Fold occlusion from the cloth shape: how far each texel lies below the smoothed surface."""
    from scipy import ndimage
    radius = np.hypot(dense[..., 0] - AXIS[0], dense[..., 2] - AXIS[2])
    result = np.ones_like(radius)
    for sigma, gain in ((24, 45.0), (70, 38.0)):
        low = ndimage.gaussian_filter(radius, sigma, mode=("nearest", "wrap"))
        result *= np.clip(1 - gain * np.maximum(low - radius, 0), 0.35, 1)
    return result


def write_glb(path: Path, meshes, bones):
    """Write skinned meshes. `meshes`: (name, position, normal, uv, joints, weights, faces). `bones`: (name, parent, matrix)."""
    blob, views, accessors = bytearray(), [], []

    def add(array, kind, target=None):
        while len(blob) % 4:
            blob.append(0)
        views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": array.nbytes, **({"target": target} if target else {})})
        blob.extend(array.tobytes())
        codes = {"float32": 5126, "uint16": 5123, "uint8": 5121, "uint32": 5125}
        accessor = {"bufferView": len(views) - 1, "componentType": codes[array.dtype.name], "count": len(array), "type": kind}
        if kind == "VEC3":
            accessor |= {"min": array.min(0).tolist(), "max": array.max(0).tolist()}
        accessors.append(accessor)
        return len(accessors) - 1

    nodes = []
    for name, parent, matrix in bones:
        local = np.linalg.inv(bones[parent][2]) @ matrix if parent is not None else matrix
        nodes.append({"name": name, "translation": local[:3, 3].tolist(), "rotation": Rotation.from_matrix(local[:3, :3]).as_quat().tolist()})
    for i, (_, parent, _) in enumerate(bones):
        if parent is not None:
            nodes[parent].setdefault("children", []).append(i)
    inverse = np.stack([np.linalg.inv(m).T for _, _, m in bones]).astype(np.float32).reshape(-1, 16)
    skin = {"joints": list(range(len(bones))), "inverseBindMatrices": add(inverse, "MAT4"), "skeleton": 0}
    materials, gltf_meshes, roots = [], [], [0]
    for name, position, normal, uv, joints, weights, faces in meshes:
        attributes = {
            "POSITION": add(position.astype(np.float32), "VEC3", 34962), "NORMAL": add(normal.astype(np.float32), "VEC3", 34962),
            "TEXCOORD_0": add(uv.astype(np.float32), "VEC2", 34962), "JOINTS_0": add(joints.astype(np.uint8), "VEC4", 34962),
            "WEIGHTS_0": add(weights.astype(np.float32), "VEC4", 34962),
        }
        materials.append({"name": name, "pbrMetallicRoughness": {"metallicFactor": 0, "roughnessFactor": 1}})
        index = add(faces.ravel().astype(np.uint16), "SCALAR", 34963)
        gltf_meshes.append({"name": name, "primitives": [{"attributes": attributes, "indices": index, "material": len(materials) - 1}]})
        nodes.append({"name": name, "mesh": len(gltf_meshes) - 1, "skin": 0})
        roots.append(len(nodes) - 1)
    doc = {"asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": roots}], "nodes": nodes, "meshes": gltf_meshes,
           "materials": materials, "skins": [skin], "accessors": accessors, "bufferViews": views, "buffers": [{"byteLength": len(blob)}]}
    text = json.dumps(doc, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    blob.extend(b"\0" * (-len(blob) % 4))
    path.write_bytes(struct.pack("<III", 0x46546C67, 2, 28 + len(text) + len(blob)) + struct.pack("<II", len(text), 0x4E4F534A) + text
                     + struct.pack("<II", len(blob), 0x004E4942) + bytes(blob))


def top_four(weights):
    order = np.argsort(-weights, 1)[:, :4]
    values = np.take_along_axis(weights, order, 1)
    return order, values / values.sum(1, keepdims=True)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--hand", type=Path, required=True)
    parser.add_argument("--sleeve", type=Path, required=True, help="grid saved by weapons_cloth.py")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--geometry-only", action="store_true")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")

    position, faces, weights, names, frames = read_hand(args.hand)
    position, weights, corners, uv = subdivide_and_unwrap(position, faces, weights)
    design = GloveDesign(names, frames)
    normal = vertex_normals(position, corners)
    lift = design.macro(position, normal, weights)
    shaped = position + normal * lift[:, None]
    shaped_normal = vertex_normals(shaped, corners)
    # Split vertices where the UV has seams.
    key = np.concatenate([corners.reshape(-1, 1).astype(float), uv.reshape(-1, 2).round(6)], 1)
    _, first, inverse = np.unique(key, axis=0, return_index=True, return_inverse=True)
    vertex, tris, uvs = corners.ravel()[first], inverse.ravel().reshape(-1, 3), uv.reshape(-1, 2)[first]
    LOG.info("glove: %d triangles, %d vertices", len(tris), len(vertex))

    if not args.geometry_only:
        fields, mask = tx.rasterise(uvs, tris, {"p": position[vertex], "n": normal[vertex], "w": weights[vertex], "lift": lift[vertex]}, SIZE)
        area3 = np.linalg.norm(np.cross(position[vertex][tris[:, 1]] - position[vertex][tris[:, 0]], position[vertex][tris[:, 2]] - position[vertex][tris[:, 0]]), axis=1).sum()
        e1, e2 = uvs[tris[:, 1]] - uvs[tris[:, 0]], uvs[tris[:, 2]] - uvs[tris[:, 0]]
        metres = np.sqrt(area3 / np.abs(e1[:, 0] * e2[:, 1] - e1[:, 1] * e2[:, 0]).sum()) / SIZE
        LOG.info("glove: %.3f mm per texel, %.0f%% of the map used", metres * 1000, mask.mean() * 100)
        fields = {k: tx.fill(v, mask) for k, v in fields.items()}
        fields["n"] /= np.maximum(np.linalg.norm(fields["n"], axis=-1, keepdims=True), 1e-6)
        height, colour, rough, occlusion, kind = design.paint(fields["p"], fields["n"], fields["w"], metres)
        detail = tx.fill(height - fields["lift"], mask)
        tx.save_webp(args.out / "glove_normal.webp", tx.normal_map(detail, metres), 92)
        tx.save_webp(args.out / "glove_color.webp", tx.to_srgb(tx.fill(colour, mask)), 88)
        tx.save_webp(args.out / "glove_orm.webp", tx.fill(np.stack([occlusion, rough, kind], -1), mask), 88)

    # Bones: upper arm, forearm, a twist bone at the wrist that takes half of the hand's roll, then the hand itself.
    def frame(origin, basis=np.eye(3)):
        m = np.eye(4)
        m[:3, :3], m[:3, 3] = basis, origin
        return m

    wrist_basis = frames["wrist"][1]
    along = lambda y: np.array([AXIS[0], y, AXIS[2]])  # noqa: E731
    bones = [("upper", None, frame(along(SHOULDER_Y), wrist_basis)), ("fore", 0, frame(along(ELBOW_Y), wrist_basis)),
             ("twist", 1, frame(along((ELBOW_Y + WRIST_Y) / 2), wrist_basis)), ("hand", 1, frame(along(WRIST_Y), wrist_basis))]
    index = {"wrist": 3}
    for finger in FINGERS:
        parent = 3
        stem = "thumb" if finger == "thumb" else f"{finger}-finger"
        for part in ("metacarpal", "phalanx-proximal", "phalanx-intermediate", "phalanx-distal", "tip"):
            name = f"{stem}-{part}"
            if name not in frames:
                continue
            bones.append((name, parent, frame(*frames[name])))
            parent = index[name] = len(bones) - 1
    remap = np.zeros((len(position), len(bones)))
    for j, name in enumerate(names):
        remap[:, index[name]] += weights[:, j]

    def arm_weights(y):
        """Weights of upper, fore, twist and hand along the arm axis."""
        w = np.zeros((len(y), len(bones)))
        hand = tx.smooth(0.092, 0.052, y)
        twist = tx.smooth(0.250, 0.110, y) * (1 - hand)
        upper = tx.smooth(ELBOW_Y - 0.045, ELBOW_Y + 0.045, y)
        w[:, 3], w[:, 2], w[:, 0] = hand, twist, upper
        w[:, 1] = 1 - hand - twist - upper
        return np.maximum(w, 0)

    cuff_side = tx.smooth(0.060, 0.080, position[:, 1])[:, None]
    remap = remap * (1 - cuff_side) + arm_weights(position[:, 1]) * cuff_side
    joints, values = top_four(remap)

    # Sleeve: dense simulated cloth baked onto a lighter grid.
    cloth = sleeve_mesh(args.sleeve)
    rows, columns, _ = cloth.shape
    low_rows, low_columns = 62, 44
    from scipy import ndimage
    wrapped = np.concatenate([cloth, cloth[:, :1]], 1)
    vv, uu = np.meshgrid(np.linspace(0, rows - 1, low_rows + 1), np.linspace(0, columns, low_columns + 1), indexing="ij")
    low = np.stack([ndimage.map_coordinates(wrapped[..., k], [vv, uu], order=1) for k in range(3)], -1)
    low[:, -1] = low[:, 0]
    # Fold the cuff inward so the opening has thickness.
    inner = []
    for step, (inset, back) in enumerate(((0.0022, 0.000), (0.0034, 0.010), (0.0050, 0.035))):
        ring = low[0].copy()
        radial = ring - np.array([AXIS[0], 0, AXIS[2]]) * [1, 0, 1]
        radial[:, 1] = 0
        radial /= np.linalg.norm(radial, axis=1, keepdims=True)
        ring = ring - radial * inset
        ring[:, 1] += back
        inner.append(ring)
    grid = np.concatenate([np.stack(inner[::-1]), low])
    gv = np.concatenate([[0.05, 0.02, 0.004], np.linspace(0, 1, low_rows + 1)])
    gu = np.linspace(0, 1, low_columns + 1)
    grid_uv = np.stack(np.meshgrid(gu, gv, indexing="xy"), -1)
    r, c = grid.shape[:2]
    a = (np.arange(r - 1)[:, None] * c + np.arange(c - 1)).ravel()
    quads = np.stack([a, a + 1, a + c + 1, a + c], 1)
    sleeve_faces = np.concatenate([quads[:, [0, 1, 2]], quads[:, [0, 2, 3]]])
    flat = grid.reshape(-1, 3)
    sn = vertex_normals(flat, sleeve_faces).reshape(r, c, 3)
    sn[:, 0] = sn[:, -1] = sn[:, 0] + sn[:, -1]
    sn = sn.reshape(-1, 3) / np.linalg.norm(sn.reshape(-1, 3), axis=1, keepdims=True)
    probe = (flat[r // 2 * c] - along(flat[r // 2 * c][1])) @ sn[r // 2 * c]
    if probe < 0:
        sleeve_faces, sn = sleeve_faces[:, ::-1], -sn
    LOG.info("sleeve: %d triangles", len(sleeve_faces))
    sj, sw = top_four(arm_weights(flat[:, 1]))

    if not args.geometry_only:
        dense, h, colour, rough, cavity = paint_sleeve(cloth)
        # High-resolution normals expressed in the frame of the low mesh.
        lv, lu = np.meshgrid(np.linspace(0, low_rows, SIZE), np.linspace(0, low_columns, SIZE), indexing="ij")
        low_n = sn.reshape(r, c, 3)[3:]
        ln = np.stack([ndimage.map_coordinates(low_n[..., k], [lv, lu], order=1) for k in range(3)], -1)
        ln /= np.linalg.norm(ln, axis=-1, keepdims=True)
        ps = np.stack([ndimage.map_coordinates(low[..., k], [lv, lu], order=1) for k in range(3)], -1)
        du = np.gradient(ps, axis=1)
        du = np.stack([ndimage.uniform_filter(du[..., k], 40, mode=("nearest", "wrap")) for k in range(3)], -1)
        dv = np.gradient(ps, axis=0)
        dv = np.stack([ndimage.uniform_filter(dv[..., k], 40, mode=("nearest", "wrap")) for k in range(3)], -1)
        tu = np.linalg.norm(du, axis=-1)
        tv = np.linalg.norm(dv, axis=-1)
        dense = np.stack([ndimage.gaussian_filter(dense[..., k], 5, mode=("nearest", "wrap")) for k in range(3)], -1)
        hn = np.cross(np.gradient(dense, axis=1), np.gradient(dense, axis=0))
        hn *= np.sign((hn * ln).sum(-1).mean())
        hn /= np.maximum(np.linalg.norm(hn, axis=-1, keepdims=True), 1e-12)
        t, b = du / tu[..., None], -dv / tv[..., None]
        tangent = np.stack([(hn * t).sum(-1), (hn * b).sum(-1), np.maximum((hn * ln).sum(-1), 0.2)], -1)
        gy, gx = np.gradient(h)
        tangent[..., 0] -= gx / np.median(tu) * tangent[..., 2]
        tangent[..., 1] += gy / np.median(tv) * tangent[..., 2]
        tangent /= np.linalg.norm(tangent, axis=-1, keepdims=True)
        occlusion = radial_occlusion(dense) * np.clip(1 + cavity * 700, 0.5, 1)
        colour = colour * (0.55 + 0.45 * occlusion[..., None])
        tx.save_webp(args.out / "sleeve_normal.webp", tangent * 0.5 + 0.5, 90)
        tx.save_webp(args.out / "sleeve_color.webp", tx.to_srgb(colour), 86)
        tx.save_webp(args.out / "sleeve_orm.webp", np.stack([occlusion, rough, np.full_like(rough, 0.5)], -1), 80)

    write_glb(args.out / "arm.glb", [
        ("glove", shaped[vertex], shaped_normal[vertex], uvs, joints[vertex], values[vertex], tris),
        ("sleeve", flat, sn, grid_uv.reshape(-1, 2), sj, sw, sleeve_faces),
    ], bones)
    LOG.info("wrote %s", args.out / "arm.glb")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
