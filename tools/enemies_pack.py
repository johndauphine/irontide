"""Compress the painted maps: python tools/enemies_pack.py [--only rifleman]

Each look becomes `<look>_maps.glb`: two tiny quads whose materials ("body", "gear") carry KTX2
textures. gltfpack only compresses textures that belong to a model, and GLTFLoader then builds the
materials for us. KTX2 stays compressed in video memory: 1 byte per pixel in place of 4.
"""
from __future__ import annotations

import argparse
import json
import subprocess
from pathlib import Path

import numpy as np

from enemies_common import LOG, OUT, WORK, setup_logging

# The npm build of gltfpack has no BasisU. This is the native release binary of the same project (MIT):
# https://github.com/zeux/meshoptimizer/releases/download/v1.0/gltfpack-ubuntu.zip
GLTFPACK = "/tmp/dl/gltfpack/gltfpack"


def pack(source: Path, target: Path, *options: str) -> None:
    """Run gltfpack with KTX2 output. Normal maps get the highest quality, because blocks show in the highlights."""
    subprocess.run([GLTFPACK, "-i", str(source), "-o", str(target), "-tc", "-tj", "2", *options], check=True,
                   stdout=subprocess.DEVNULL)
    LOG.info("%s: %.2f MB", target.name, target.stat().st_size / 1e6)


def quads(name: str) -> Path:
    """Write a glTF with one quad per material."""
    positions = np.array([[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], np.float32)
    uv = np.array([[0, 1], [1, 1], [1, 0], [0, 0]], np.float32)
    index = np.array([0, 1, 2, 0, 2, 3], np.uint32)
    blob = positions.tobytes() + uv.tobytes() + index.tobytes()
    (WORK / "quad.bin").write_bytes(blob)
    images, materials = [], []
    for kind in ("body", "gear"):
        base = len(images)
        images += [{"uri": f"{name}_{kind}_{suffix}.png"} for suffix in ("color", "normal", "orm")]
        materials.append({"name": kind, "pbrMetallicRoughness": {"baseColorTexture": {"index": base}, "metallicRoughnessTexture": {"index": base + 2}},
                          "normalTexture": {"index": base + 1}, "occlusionTexture": {"index": base + 2}})
    document = {
        "asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": [0, 1]}],
        "nodes": [{"mesh": 0, "name": "body"}, {"mesh": 1, "name": "gear"}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": 0, "TEXCOORD_0": 1}, "indices": 2, "material": m}]} for m in (0, 1)],
        "materials": materials, "textures": [{"source": i} for i in range(6)], "images": images,
        "buffers": [{"uri": "quad.bin", "byteLength": len(blob)}],
        "bufferViews": [{"buffer": 0, "byteOffset": 0, "byteLength": 48}, {"buffer": 0, "byteOffset": 48, "byteLength": 32}, {"buffer": 0, "byteOffset": 80, "byteLength": 24}],
        "accessors": [{"bufferView": 0, "componentType": 5126, "count": 4, "type": "VEC3", "min": [0, 0, 0], "max": [1, 1, 0]},
                      {"bufferView": 1, "componentType": 5126, "count": 4, "type": "VEC2"}, {"bufferView": 2, "componentType": 5125, "count": 6, "type": "SCALAR"}],
    }
    path = WORK / f"{name}_maps.gltf"
    path.write_text(json.dumps(document))
    return path


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--only")
    args = parser.parse_args()
    setup_logging()
    for name in (args.only or "rifleman,assaulter,heavy,marksman").split(","):
        pack(quads(name), OUT / f"{name}_maps.glb", "-kn", "-km", "-tq", "color", "9", "-tq", "attrib", "8", "-tq", "normal", "10")


if __name__ == "__main__":
    main()
