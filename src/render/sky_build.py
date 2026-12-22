"""Build the sky textures from a CC0 Poly Haven pure-sky HDRI.

Steps: decode the 2k source, move the sun to the elevation used by the game with a smooth vertical
remap (horizon and zenith stay fixed), rotate it to the game's azimuth, remove the sun disc (the
shader draws it, the directional light carries its energy), warm the horizon, scale so that the
cosine-weighted mean radiance is 1, and store the upper hemisphere as an 8-bit WebP.

Stored value = sqrt(x / (x + 1)). The shader inverts it. The texture starts at the zenith and ends
BELOW degrees under the horizon, so that filtering never samples past the edge.

    python -I src/render/sky_build.py
"""
import argparse
import json
import logging
from pathlib import Path

import numpy as np
from PIL import Image

LOG = logging.getLogger("sky_build")
ROOT = Path(__file__).resolve().parent.parent.parent
NAME = "kloofendal_38d_partly_cloudy_puresky"
SUN = np.array([-0.6428, 0.5, 0.5803])  # SUN_DIRECTION in src/shared/constants.js
BELOW = 6.0  # degrees stored under the horizon


def read_hdr(path: Path) -> np.ndarray:
    """Decode a run-length encoded Radiance file into linear float32 RGB."""
    data = path.read_bytes()
    cursor = data.index(b"\n\n") + 2
    end = data.index(b"\n", cursor)
    tokens = data[cursor:end].split()
    height, width = int(tokens[1]), int(tokens[3])
    cursor = end + 1
    out = np.zeros((height, width, 4), np.uint8)
    for y in range(height):
        cursor += 4
        for channel in range(4):
            x = 0
            while x < width:
                count = data[cursor]
                cursor += 1
                if count > 128:
                    out[y, x:x + count - 128, channel] = data[cursor]
                    cursor += 1
                    x += count - 128
                else:
                    out[y, x:x + count, channel] = np.frombuffer(data, np.uint8, count, cursor)
                    cursor += count
                    x += count
    return out[..., :3].astype(np.float32) * np.exp2(out[..., 3:].astype(np.float32) - 136)


def write_hdr(path: Path, image: np.ndarray) -> None:
    """Write an uncompressed Radiance file (read by Blender and by HDRLoader)."""
    peak = np.maximum(image.max(axis=2), 1e-9)
    exponent = np.ceil(np.log2(peak))
    mantissa = np.clip(image / np.exp2(exponent)[..., None] * 256, 0, 255)
    rgbe = np.concatenate([mantissa, (exponent + 128)[..., None]], axis=2).astype(np.uint8)
    header = f"#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y {image.shape[0]} +X {image.shape[1]}\n"
    path.write_bytes(header.encode() + rgbe.tobytes())


def sample(image: np.ndarray, u: np.ndarray, v: np.ndarray) -> np.ndarray:
    """Catmull-Rom lookup. u wraps, v clamps. Both are in texels."""
    height, width, _ = image.shape
    x0, y0 = np.floor(u - 0.5).astype(int), np.floor(v - 0.5).astype(int)
    fx, fy = u - 0.5 - x0, v - 0.5 - y0

    def weights(t):
        return [((-0.5 * t + 1) * t - 0.5) * t, (1.5 * t - 2.5) * t * t + 1,
                ((-1.5 * t + 2) * t + 0.5) * t, (0.5 * t - 0.5) * t * t]

    total = 0
    for j, wy in enumerate(weights(fy)):
        row = np.clip(y0 + j - 1, 0, height - 1)
        for i, wx in enumerate(weights(fx)):
            total = total + image[row, (x0 + i - 1) % width] * (wx * wy)[..., None]
    return total


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--source", type=Path, default=Path(f"/tmp/dl/hdri/{NAME}/{NAME}_2k.hdr"))
    parser.add_argument("--out", type=Path, default=ROOT / "public/assets/sky")
    parser.add_argument("--bake", type=Path, default=Path("/tmp/render/sky_bake.hdr"), help="lat-long copy for GI bakes")
    parser.add_argument("--width", type=int, default=4096)
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    source = read_hdr(args.source)
    src_h, src_w, _ = source.shape
    luminance = source.sum(axis=2)
    ys, xs = np.nonzero(luminance > luminance.max() * 0.3)
    source_elevation, source_u = 90 - (ys.mean() + 0.5) / src_h * 180, (xs.mean() + 0.5) / src_w
    elevation = np.degrees(np.arcsin(SUN[1]))
    # Same mapping as three.js equirectUv: u = atan2(z, x) / 2pi + 0.5
    sun_u = np.arctan2(SUN[2], SUN[0]) / (2 * np.pi) + 0.5
    LOG.info("source sun %.1f deg at u %.3f, game sun %.1f deg at u %.3f", source_elevation, source_u, elevation, sun_u)

    width, rows = args.width, round(args.width / 360 * (90 + BELOW))
    el = 90 - (np.arange(rows) + 0.5) / rows * (90 + BELOW)
    knots = np.array([elevation, source_elevation])
    up = np.clip(el, 0, 90)
    # Quadratic remap through (0, 0), (sun, source sun) and (90, 90): smooth and monotone.
    curve = (knots[1] - knots[0]) / (knots[0] * (90 - knots[0]))
    remapped = up + curve * up * (90 - up)
    u = ((np.arange(width) + 0.5) / width - sun_u + source_u) % 1 * src_w
    v = np.clip((90 - remapped) / 180 * src_h, 0, src_h / 2 - 2)
    # Tame the disc before filtering, so that no ringing appears around it.
    calm = np.minimum(source, 60 * np.median(source[: src_h // 2]))
    sky = np.maximum(sample(calm, *np.meshgrid(u, v)), 1e-4)

    azimuth = (np.arange(width) + 0.5) / width * 2 * np.pi - np.pi
    e = np.radians(np.maximum(el, 0))[:, None]
    direction = np.stack([np.cos(azimuth) * np.cos(e), np.broadcast_to(np.sin(e), (rows, width)), np.sin(azimuth) * np.cos(e)], -1)
    toward_sun = np.clip(direction @ SUN, 0, 1)
    warmth = np.clip(np.exp(-np.maximum(el, 0) / 14)[:, None] * (0.45 + 0.55 * toward_sun) + 0.5 * toward_sun ** 12, 0, 1)
    sky *= 1 + warmth[..., None] * (np.array([1.10, 0.98, 0.78]) - 1)

    weight = (np.sin(e) * np.cos(e))[:, 0] * (el > 0)
    mean = (sky.mean(axis=1) * weight[:, None]).sum(axis=0) / weight.sum()
    sky /= mean @ np.array([0.2126, 0.7152, 0.0722])
    rng = np.random.default_rng(1)
    code = np.sqrt(sky / (sky + 1)) * 255 + rng.uniform(-0.5, 0.5, sky.shape)
    args.out.mkdir(parents=True, exist_ok=True)
    Image.fromarray(np.clip(np.round(code), 0, 255).astype(np.uint8)).save(args.out / "sky.webp", quality=93, method=6)

    band = (el > 0.5) & (el < 7)
    horizon = sky[band].mean(axis=(0, 1))
    away = sky[band][toward_sun[band] < 0.1].mean(axis=0)
    info = {"degreesBelow": BELOW, "horizon": horizon.round(4).tolist(), "horizonAway": away.round(4).tolist(),
            "irradianceUp": (sky.mean(axis=1) * weight[:, None]).sum(axis=0).__truediv__(weight.sum()).round(4).tolist()}
    (args.out / "sky.json").write_text(json.dumps(info))
    LOG.info("%s, %.2f MB", info, (args.out / "sky.webp").stat().st_size / 1e6)

    # Full lat-long copy at 1k for Blender. Below the horizon it repeats the horizon, darkened to ground level.
    step = width // 1024
    small = sky[: rows // step * step].reshape(rows // step, step, 1024, step, 3).mean(axis=(1, 3))
    full = np.concatenate([small, np.repeat(small[-1:] * 0.35, 512 - len(small), axis=0)])
    args.bake.parent.mkdir(parents=True, exist_ok=True)
    write_hdr(args.bake, full.astype(np.float32))


if __name__ == "__main__":
    main()
