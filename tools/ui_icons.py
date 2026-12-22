"""Draw the weapon icons of the HUD from the real gun models.

Each model is seen from its side, drawn back to front as flat triangles and saved as a white WebP. The
alpha channel holds the shading, so the interface can use the picture as a mask and pick the colour.

    tools/heavy.sh python tools/ui_icons.py carbine=/tmp/dl/fcw/.../carbine.glb pistol=...
"""
import logging
import sys
from pathlib import Path

import bpy
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

LOG = logging.getLogger("ui_icons")
OUT = Path(__file__).resolve().parent.parent / "public/assets/ui/guns"
WIDTH = 384  # Saved width in pixels. The HUD shows about 180 at 1080p and 360 at 4K.
OVERSAMPLE = 4
# Seen from the left in Blender axes: the gun points along +Y, so this light comes from above and in front.
LIGHT = np.array([0.55, 0.25, 0.8]) / np.linalg.norm([0.55, 0.25, 0.8])


def triangles(path: str) -> tuple[np.ndarray, np.ndarray]:
    """World-space corners (n, 3, 3) and normals (n, 3) of every visible mesh in a GLB."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=path)
    corners = []
    for obj in bpy.context.scene.objects:
        if obj.type != "MESH" or "muzzle" in obj.name.lower() or obj.hide_render:
            continue
        mesh = obj.data
        mesh.calc_loop_triangles()
        points = np.empty(len(mesh.vertices) * 3)
        mesh.vertices.foreach_get("co", points)
        matrix = np.array(obj.matrix_world)
        points = points.reshape(-1, 3) @ matrix[:3, :3].T + matrix[:3, 3]
        index = np.empty(len(mesh.loop_triangles) * 3, dtype=np.int32)
        mesh.loop_triangles.foreach_get("vertices", index)
        corners.append(points[index.reshape(-1, 3)])
    corners = np.concatenate(corners)
    normals = np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0])
    length = np.linalg.norm(normals, axis=1)
    keep = length > 1e-12
    return corners[keep], normals[keep] / length[keep, None]


def draw(path: str, target: Path) -> None:
    corners, normals = triangles(path)
    # The view looks along -X. Glancing faces turn darker, which draws the panel lines of the model.
    facing = np.abs(normals[:, 0])
    shade = 0.16 + 0.56 * facing**1.5 + 0.34 * np.clip(normals @ LIGHT, 0, 1)
    order = np.argsort(corners[:, :, 0].mean(axis=1))
    flat = corners[:, :, 1:]
    low, high = flat.min(axis=(0, 1)), flat.max(axis=(0, 1))
    size = WIDTH * OVERSAMPLE
    scale = (size - 16) / (high[0] - low[0])
    height = int((high[1] - low[1]) * scale) + 16
    image = Image.new("L", (size, height), 0)
    pen = ImageDraw.Draw(image)
    x = (flat[:, :, 0] - low[0]) * scale + 8
    y = height - ((flat[:, :, 1] - low[1]) * scale + 8)
    for i in order:
        pen.polygon([(x[i, k], y[i, k]) for k in range(3)], fill=int(min(1.0, shade[i]) * 255))
    alpha = image.resize((WIDTH, max(1, height // OVERSAMPLE)), Image.Resampling.LANCZOS).filter(ImageFilter.UnsharpMask(1.2, 60))
    result = Image.new("RGBA", alpha.size, (255, 255, 255, 0))
    result.putalpha(alpha)
    target.parent.mkdir(parents=True, exist_ok=True)
    result.save(target, quality=86, method=6)
    LOG.info("%s %s, %d triangles, %.1f kB", target.name, alpha.size, len(corners), target.stat().st_size / 1024)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    for argument in sys.argv[1:]:
        name, path = argument.split("=", 1)
        draw(path, OUT / f"{name}.webp")


if __name__ == "__main__":
    main()
