"""Numpy texture painting shared by the weapon asset scripts.

Meshes are rasterised into UV space, which gives every texel its 3D position, normal and bone weights.
Fabric, leather and metal are then painted as functions of those fields, so detail never shows a UV seam.
"""
from __future__ import annotations

from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage


def rasterise(uv: np.ndarray, tris: np.ndarray, attributes: dict[str, np.ndarray], size: int) -> tuple[dict[str, np.ndarray], np.ndarray]:
    """Interpolate per-corner attributes over UV space.

    `uv` and every attribute are indexed per vertex (already split at UV seams). Row 0 is the top of the image (v = 0, glTF).
    """
    keys = list(attributes)
    widths = [attributes[k].reshape(len(uv), -1).shape[1] for k in keys]
    stacked = np.concatenate([attributes[k].reshape(len(uv), -1) for k in keys], 1).astype(np.float32)
    out = np.zeros((size, size, stacked.shape[1]), np.float32)
    mask = np.zeros((size, size), bool)
    points = uv * size - 0.5
    for tri in tris:
        a, b, c = points[tri]
        lo = np.maximum(np.floor(np.minimum(np.minimum(a, b), c)).astype(int), 0)
        hi = np.minimum(np.ceil(np.maximum(np.maximum(a, b), c)).astype(int), size - 1)
        if (hi < lo).any():
            continue
        area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
        if abs(area) < 1e-9:
            continue
        x, y = np.meshgrid(np.arange(lo[0], hi[0] + 1), np.arange(lo[1], hi[1] + 1))
        w1 = ((x - a[0]) * (c[1] - a[1]) - (y - a[1]) * (c[0] - a[0])) / area
        w2 = ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) / area
        w0 = 1 - w1 - w2
        inside = (w0 >= -1e-3) & (w1 >= -1e-3) & (w2 >= -1e-3)
        if not inside.any():
            continue
        weights = np.stack([w0[inside], w1[inside], w2[inside]], 1).astype(np.float32)
        out[y[inside], x[inside]] = weights @ stacked[tri]
        mask[y[inside], x[inside]] = True
    result, start = {}, 0
    for key, width in zip(keys, widths):
        result[key] = out[..., start:start + width].squeeze() if width == 1 else out[..., start:start + width]
        start += width
    return result, mask


def fill(image: np.ndarray, mask: np.ndarray) -> np.ndarray:
    """Extend the painted texels over the empty ones, so mip levels never bleed background."""
    index = ndimage.distance_transform_edt(~mask, return_distances=False, return_indices=True)
    return image[index[0], index[1]]


def normal_map(height: np.ndarray, metres_per_texel: np.ndarray | float, strength: float = 1.0) -> np.ndarray:
    """Tangent-space normal map (glTF, +Y up) from a height field in metres."""
    dy, dx = np.gradient(height)
    scale = strength / metres_per_texel
    n = np.stack([-dx * scale, dy * scale, np.ones_like(height)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return n * 0.5 + 0.5


_RNG = np.random.default_rng(7)
_LATTICE = _RNG.random((64, 64, 64)).astype(np.float32) * 2 - 1
# The lattice is turned away from the axes. Gun surfaces lie along the axes, where an unturned lattice shows as a woven grid.
_TURN = np.linalg.qr(np.random.default_rng(3).normal(size=(3, 3)))[0].astype(np.float32)


def noise(p: np.ndarray, frequency: float) -> np.ndarray:
    """Tri-linear value noise in 3D with smooth interpolation, -1..1."""
    q = (p @ _TURN) * frequency + 100.0
    i = np.floor(q).astype(np.int32)
    f = q - i
    f = f * f * (3 - 2 * f)
    result = np.zeros(p.shape[:-1], np.float32)
    for corner in range(8):
        dx, dy, dz = corner & 1, corner >> 1 & 1, corner >> 2 & 1
        weight = (f[..., 0] if dx else 1 - f[..., 0]) * (f[..., 1] if dy else 1 - f[..., 1]) * (f[..., 2] if dz else 1 - f[..., 2])
        result += weight * _LATTICE[(i[..., 0] + dx) % 64, (i[..., 1] + dy) % 64, (i[..., 2] + dz) % 64]
    return result


def fbm(p: np.ndarray, frequency: float, octaves: int = 4, gain: float = 0.5) -> np.ndarray:
    """Fractal sum of `noise`, about -1..1."""
    total, amplitude, norm = np.zeros(p.shape[:-1], np.float32), 1.0, 0.0
    for _ in range(octaves):
        total += amplitude * noise(p, frequency)
        norm += amplitude
        amplitude *= gain
        frequency *= 2.03
    return total / norm


def smooth(lo: float, hi: float, x: np.ndarray) -> np.ndarray:
    """Hermite step. `lo` may be above `hi` for a falling edge."""
    t = np.clip((x - lo) / (hi - lo), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    """Blend two scalars or colours by a scalar field."""
    if np.ndim(a) and np.shape(a)[-1] == 3 or np.ndim(b) and np.shape(b)[-1] == 3:
        t = np.asarray(t)[..., None]
    return a * (1 - t) + b * t


def to_srgb(linear: np.ndarray) -> np.ndarray:
    linear = np.clip(linear, 0, 1)
    return np.where(linear <= 0.0031308, linear * 12.92, 1.055 * linear ** (1 / 2.4) - 0.055)


def save_webp(path: Path, image: np.ndarray, quality: int = 88) -> None:
    """Write a 0..1 image as WebP."""
    path.parent.mkdir(parents=True, exist_ok=True)
    data = (np.clip(image, 0, 1) * 255 + 0.5).astype(np.uint8)
    Image.fromarray(data).save(path, quality=quality, method=6)
