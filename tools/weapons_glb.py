"""Small GLB writer for unindexed corner data. It welds equal corners, so files stay compact."""
from __future__ import annotations

import json
import struct
from pathlib import Path

import numpy as np


def write_static_glb(path: Path, parts, material: str) -> None:
    """`parts` is a list of (node name, positions, normals, uvs), one row per triangle corner."""
    blob, views, accessors, meshes, nodes = bytearray(), [], [], [], []

    def add(array, kind, target):
        while len(blob) % 4:
            blob.append(0)
        views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": array.nbytes, "target": target})
        blob.extend(array.tobytes())
        accessor = {"bufferView": len(views) - 1, "componentType": {"float32": 5126, "uint16": 5123, "uint32": 5125}[array.dtype.name],
                    "count": len(array), "type": kind}
        if kind == "VEC3":
            accessor |= {"min": array.min(0).tolist(), "max": array.max(0).tolist()}
        accessors.append(accessor)
        return len(accessors) - 1

    for name, position, normal, uv in parts:
        rows = np.concatenate([position, normal, uv], 1).astype(np.float32)
        _, first, inverse = np.unique(np.round(rows, 5), axis=0, return_index=True, return_inverse=True)
        rows = rows[first]
        index = inverse.ravel().astype(np.uint16 if len(rows) < 65536 else np.uint32)
        attributes = {"POSITION": add(rows[:, :3].copy(), "VEC3", 34962), "NORMAL": add(rows[:, 3:6].copy(), "VEC3", 34962),
                      "TEXCOORD_0": add(rows[:, 6:].copy(), "VEC2", 34962)}
        meshes.append({"name": name, "primitives": [{"attributes": attributes, "indices": add(index, "SCALAR", 34963), "material": 0}]})
        nodes.append({"name": name, "mesh": len(meshes) - 1})
    doc = {"asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": list(range(len(nodes)))}], "nodes": nodes, "meshes": meshes,
           "materials": [{"name": material}], "accessors": accessors, "bufferViews": views, "buffers": [{"byteLength": len(blob)}]}
    text = json.dumps(doc, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    blob.extend(b"\0" * (-len(blob) % 4))
    path.write_bytes(struct.pack("<III", 0x46546C67, 2, 28 + len(text) + len(blob)) + struct.pack("<II", len(text), 0x4E4F534A) + text
                     + struct.pack("<II", len(blob), 0x004E4942) + bytes(blob))
