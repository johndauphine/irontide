"""Pack the simulated flipbooks and a few drawn sprites into WebP sheets for the game.

    python3 tools/fx_pack.py

Reads /tmp/fx/sims/*.npz (tools/fx_sims.py, fx_sprites.py and fx_flash.py). Each book becomes, in public/assets/fx:
    <book>_main.webp    256 px tiles: light from the right, heat, light from the left
    <book>_alpha.webp   256 px tiles: opacity
    <book>_low.webp     128 px tiles: light from the top, light from behind
    <book>_motion.webp   64 px tiles: motion to the next frame, 0.5 is none
Books of kind "color" have only <book>_main, which holds the square root of their linear colour.
flipbooks.json lists the books. Heat sits in green because WebP keeps that channel sharpest.
"""
from __future__ import annotations

import json
import logging
from pathlib import Path

import numpy as np
from PIL import Image

LOG = logging.getLogger("fx_pack")
SIMS = Path("/tmp/fx/sims")
OUT = Path(__file__).resolve().parent.parent / "public/assets/fx"
COLUMNS, SIZE = 8, 256
SIMULATED = ("explosion", "puff", "billow", "fire", "wisp", "dirt", "burst", "splash", "blood")


def spread(planes: np.ndarray, alpha: np.ndarray) -> np.ndarray:
    """Continue light values into the empty pixels around the smoke, so that filtering shows no dark rim."""
    weight, total = alpha + 1e-5, planes * (alpha + 1e-5)[..., None]
    out, trust = planes.copy(), np.clip(alpha * 25, 0, 1)[..., None]
    fill = np.zeros_like(planes)
    known = np.zeros_like(alpha)
    for size in (128, 64, 32, 16, 8, 4, 2):
        f = SIZE // size
        w = weight.reshape(-1, size, f, size, f).mean((2, 4))
        t = total.reshape(-1, size, f, size, f, planes.shape[-1]).mean((2, 4))
        grow = lambda a: a.repeat(f, 1).repeat(f, 2)  # noqa: E731
        take = (1 - known) * grow(np.clip(w * 60, 0, 1))
        fill += take[..., None] * grow(t / w[..., None])
        known += take
    fill += (1 - known)[..., None] * (total.sum((1, 2)) / weight.sum((1, 2))[:, None])[:, None, None]
    return out * trust + fill * (1 - trust)


def sheet(frames: np.ndarray, size: int) -> Image.Image:
    """Lay frames [n, 256, 256, c] (row 0 at the bottom) out as a grid of tiles, top row first."""
    n, f = len(frames), SIZE // size
    small = frames.reshape(n, size, f, size, f, -1).mean((2, 4))[:, ::-1]
    if small.shape[-1] == 2:
        small = np.concatenate([small, small.mean(-1, keepdims=True)], -1)[..., [0, 1, 2]]
    rows = -(-n // COLUMNS)
    grid = np.zeros((rows * size, COLUMNS * size, small.shape[-1]))
    for i, tile in enumerate(small):
        y, x = i // COLUMNS * size, i % COLUMNS * size
        grid[y:y + size, x:x + size] = tile
    pixels = (np.clip(grid, 0, 1) * 255 + .5).astype(np.uint8)
    return Image.fromarray(pixels.squeeze(-1) if pixels.shape[-1] == 1 else pixels)


def write(name: str, image: Image.Image, quality: int) -> int:
    """Save one sheet and return its size."""
    path = OUT / f"{name}.webp"
    image.save(path, quality=quality, method=6)
    return path.stat().st_size


def bounds(cover: np.ndarray, limit: float = .012, margin: float = .05) -> list[list[float]]:
    """Filled part of each frame (row 0 at the bottom) as left, bottom, right, top from -1 to 1, with room for motion."""
    out = []
    for frame in cover:
        rows, columns = np.nonzero(frame.max(1) > limit)[0], np.nonzero(frame.max(0) > limit)[0]
        if not len(rows):
            out.append([0, 0, 0, 0])
            continue
        edges = np.array([columns[0], rows[0], columns[-1] + 1, rows[-1] + 1]) / SIZE * 2 - 1
        out.append([round(float(v), 3) for v in np.clip(edges + [-margin, -margin, margin, margin], -1, 1)])
    return out


def flame(path: np.ndarray) -> np.ndarray:
    """Colour of burning powder gas by optical depth: deep orange rim, yellow body, white core. Square root of linear."""
    p = np.maximum(path, 0)[..., None]
    linear = np.clip(1 - np.exp(-p * np.array([1.9, .62, .15])), 0, 1) * np.clip(p * 2.2, 0, 1) ** 1.2
    return np.sqrt(linear)


def sprites() -> np.ndarray:
    """Drawn colour sprites: soft glow, spark streak (along Y) and a lens-like star for hot points."""
    y, x = np.meshgrid(np.linspace(-1, 1, SIZE), np.linspace(-1, 1, SIZE), indexing="ij")
    r = np.hypot(x, y)
    # The glow must reach zero smoothly: at a brightness of 30 even a faint edge shows as a disc.
    glow = (.010 / (r ** 2 + .010) * .55 + .45 * np.exp(-(r / .34) ** 2)) * np.clip(1 - r ** 2, 0, 1) ** 4
    # A spark is widest near its head and thins to a point at the tail.
    width = .16 * np.clip((y + 1) / 1.7, 0, 1) ** .8 * np.clip((1 - y) * 6, 0, 1) ** .5 + 1e-3
    core = np.exp(-(x / width) ** 2)
    streak = core * np.clip((y + 1) * .75, 0, 1) ** 1.3 * np.clip((1 - y) * 8, 0, 1)
    streak += .10 * np.exp(-(x / .30) ** 2) * np.clip(1 - np.abs(y), 0, 1)
    planes = [glow, streak]
    return np.sqrt(np.clip(np.stack(planes), 0, 1))[..., None].repeat(3, -1)


def main() -> None:
    """Pack every book that has been simulated."""
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    OUT.mkdir(parents=True, exist_ok=True)
    books, start, total, boxes = {}, 0, 0, []
    for name in SIMULATED:
        source = SIMS / f"{name}.npz"
        if not source.exists():
            LOG.warning("%s has not been simulated yet", name)
            continue
        f = np.load(source)["frames"].astype(np.float32)
        alpha, heat = np.clip(f[..., 3], 0, 1), f[..., 5]
        light = spread(np.clip(f[..., [0, 1, 2, 4]], 0, 1), alpha)
        hot = bool(heat.max() > .01)
        main_plane = np.stack([light[..., 0], heat if hot else light[..., :2].mean(-1), light[..., 1]], -1)
        # Motion is noisy where there is little smoke, so it is widened from the dense parts.
        motion = spread(f[..., 6:8], alpha)
        reach = float(np.percentile(np.abs(motion), 99.8)) + 1e-4
        size = write(f"{name}_main", sheet(main_plane, 256), 84) + write(f"{name}_alpha", sheet(alpha[..., None], 256), 84)
        size += write(f"{name}_low", sheet(light[..., 2:4], 128), 86) + write(f"{name}_motion", sheet(np.clip(motion / reach, -1, 1) * .5 + .5, 64), 92)
        books[name] = {"start": start, "count": len(f), "kind": "lit", "hot": hot, "motion": reach}
        boxes += bounds(np.maximum(alpha, heat if hot else 0))
        start += len(f); total += size
        LOG.info("%s: %d frames, %.0f kB", name, len(f), size / 1024)
    colours = {"sprites": sprites()}
    if (SIMS / "flash.npz").exists():
        flash = np.load(SIMS / "flash.npz")["frames"].astype(np.float32)[..., 5]
        colours["flash"] = flame(flash)
    for name, frames in colours.items():
        size = write(f"{name}_main", sheet(frames, 256), 92)
        books[name] = {"start": start, "count": len(frames), "kind": "color", "hot": False, "motion": 0}
        boxes += bounds(frames.max(-1), .03, .02)
        start += len(frames); total += size
        LOG.info("%s: %d frames, %.0f kB", name, len(frames), size / 1024)
    (OUT / "flipbooks.json").write_text(json.dumps({"columns": COLUMNS, "size": SIZE, "layers": start, "books": books, "bounds": boxes}))
    LOG.info("total %d layers, %.2f MB", start, total / 2 ** 20)


if __name__ == "__main__":
    main()
