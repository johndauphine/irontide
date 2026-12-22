"""Shared helpers for the enemy asset scripts: images, noise, UV rasterising and Blender glue."""
from __future__ import annotations

import logging
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

SOURCE = Path("/tmp/dl/rb/Assets/Avatars/Professions")
ANIMATIONS = Path("/tmp/dl/rb_anim/Assets/Animations")
GUNS = Path("/tmp/dl/fcw/addons/fc_weapons/assets/models")
WORK = Path("/tmp/enemies/w")
OUT = Path(__file__).resolve().parent.parent / "public/assets/enemies"

LOG = logging.getLogger("enemies")


def setup_logging() -> None:
    """Send our own messages to stderr and keep Blender's chatter out of them."""
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")


def load(path: Path | str, size: tuple[int, int] | None = None) -> np.ndarray:
    """Read an RGB image as float32 in 0..1, optionally resized to (width, height)."""
    image = Image.open(path).convert("RGB")
    if size and image.size != size:
        image = image.resize(size, Image.Resampling.LANCZOS)
    return np.asarray(image, np.float32) / 255


def save(array: np.ndarray, path: Path, size: int | None = None) -> None:
    """Write a float image as PNG, optionally downsampled."""
    image = Image.fromarray((np.clip(array, 0, 1) * 255 + 0.5).astype(np.uint8))
    if size and image.width != size:
        image = image.resize((size, size * image.height // image.width), Image.Resampling.LANCZOS)
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path)


def smooth(edge0: float, edge1: float, x: np.ndarray) -> np.ndarray:
    """GLSL-style smoothstep."""
    t = np.clip((x - edge0) / (edge1 - edge0), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    """Linear blend with a mask of shape (h, w) over colours of shape (h, w, 3) or (3,)."""
    a, b = np.asarray(a, np.float32), np.asarray(b, np.float32)
    if max(a.ndim, b.ndim) >= 1 and np.ndim(t) == 2 and (a.shape[-1:] == (3,) or b.shape[-1:] == (3,)):
        t = t[..., None]
    return a * (1 - t) + b * t


def blur(array: np.ndarray, sigma: float) -> np.ndarray:
    """Gaussian blur over the image axes only."""
    return ndimage.gaussian_filter(array, (sigma, sigma) + (0,) * (array.ndim - 2))


class Noise3:
    """Smooth value noise over 3D points, tiled every 64 cells."""

    def __init__(self, seed: int):
        self.grid = np.random.default_rng(seed).random((64, 64, 64), np.float32)

    def __call__(self, points: np.ndarray, frequency: float, octaves: int = 1) -> np.ndarray:
        """@param points (..., 3) in metres. @return values around 0.5 with the shape of points[..., 0]."""
        total, weight, amplitude = 0.0, 0.0, 1.0
        flat = points.reshape(-1, 3).T
        for octave in range(octaves):
            sample = ndimage.map_coordinates(self.grid, flat * frequency * 2 ** octave + 17.3 * octave, order=2, mode="grid-wrap")
            total = total + sample * amplitude
            weight += amplitude
            amplitude *= 0.5
        return (total / weight).reshape(points.shape[:-1])


def height_to_normal(height: np.ndarray, strength: float) -> np.ndarray:
    """Tangent-space normals (Y up, as in glTF) from a height map whose rows go down."""
    dy, dx = np.gradient(height * strength)
    normal = np.dstack([-dx, dy, np.ones_like(height)])
    return normal / np.linalg.norm(normal, axis=2, keepdims=True)


def normal_to_height(normal: np.ndarray) -> np.ndarray:
    """Integrate a normal map (Y up) into a height map with a Fourier Poisson solver."""
    z = np.clip(normal[..., 2], 0.25, 1)
    p, q = -normal[..., 0] / z, normal[..., 1] / z  # dh/dx and dh/dy with y going down.
    rows, columns = p.shape
    u = np.fft.rfftfreq(columns)[None, :] * 2j * np.pi
    v = np.fft.fftfreq(rows)[:, None] * 2j * np.pi
    denominator = (np.abs(u) ** 2 + np.abs(v) ** 2)
    denominator[0, 0] = 1
    spectrum = -(u * np.fft.rfft2(p) + v * np.fft.rfft2(q)) / denominator
    spectrum[0, 0] = 0
    return np.fft.irfft2(spectrum, s=p.shape).astype(np.float32)


def rasterize(uv: np.ndarray, attributes: np.ndarray, size: tuple[int, int]) -> tuple[np.ndarray, np.ndarray]:
    """Draw triangles in UV space.

    @param uv (n, 3, 2) with v up. @param attributes (n, 3, k). @param size (width, height).
    @return image (h, w, k) with gaps filled from the nearest texel, and the covered mask.
    """
    width, height = size
    image = np.zeros((height, width, attributes.shape[2]), np.float32)
    mask = np.zeros((height, width), bool)
    points = np.stack([uv[..., 0] * width, (1 - uv[..., 1]) * height], -1) - 0.5
    for triangle, values in zip(points, attributes):
        x0, y0 = np.maximum(np.floor(triangle.min(0)), 0).astype(int)
        x1, y1 = np.minimum(np.ceil(triangle.max(0)), (width - 1, height - 1)).astype(int)
        if x1 < x0 or y1 < y0:
            continue
        a, b, c = triangle
        area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
        if abs(area) < 1e-9:
            continue
        xs, ys = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
        w1 = ((xs - a[0]) * (c[1] - a[1]) - (ys - a[1]) * (c[0] - a[0])) / area
        w2 = ((b[0] - a[0]) * (ys - a[1]) - (b[1] - a[1]) * (xs - a[0])) / area
        inside = (w1 >= -0.02) & (w2 >= -0.02) & (w1 + w2 <= 1.02)
        w0 = 1 - w1 - w2
        rows, columns = ys[inside], xs[inside]
        image[rows, columns] = w0[inside, None] * values[0] + w1[inside, None] * values[1] + w2[inside, None] * values[2]
        mask[rows, columns] = True
    if not mask.all() and mask.any():
        nearest = ndimage.distance_transform_edt(~mask, return_distances=False, return_indices=True)
        image = image[nearest[0], nearest[1]]
    return image, mask
