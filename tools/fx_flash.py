"""Draw the muzzle flashes of eight shots, each seen along the barrel and from the side (barrel along +Y).

    python3 tools/fx_flash.py

Writes /tmp/fx/sims/flash.npz in the frame layout of fx_fluid.FRAME: the optical depth of the burning gas is in
the heat channel. tools/fx_pack.py gives it its colour. A flash is a small white core, torn tongues out of the
slots of the flash hider and thin glowing gas in between. Every tongue is a jet with ribs along its length, bent by
noise that grows with the distance from the muzzle.
"""
from __future__ import annotations

import logging
from pathlib import Path

import numpy as np

LOG = logging.getLogger("fx_flash")
OUT = Path("/tmp/fx/sims")
N, SIZE = 512, 256
MUZZLE = -.72  #: Height of the muzzle in the side views. effects.js anchors the picture there.
Y, X = np.meshgrid(np.linspace(-1, 1, N), np.linspace(-1, 1, N), indexing="ij")


def fbm(seed: int, slope: float, low: float, high: float) -> np.ndarray:
    """Tileable noise with a power-law spectrum and unit deviation."""
    rng = np.random.default_rng(seed)
    k = np.hypot(np.fft.fftfreq(N, 1 / N)[:, None], np.fft.rfftfreq(N, 1 / N)[None])
    gain = np.where((k >= low) & (k <= high), np.maximum(k, 1) ** -(slope + 1), 0)
    out = np.fft.irfft2(np.fft.rfft2(rng.standard_normal((N, N))) * gain, s=(N, N))
    return out / out.std()


def tongue(x: np.ndarray, y: np.ndarray, angle: float, length: float, width: float, seed: int) -> np.ndarray:
    """Optical depth of one jet from the origin. Angle 0 is +Y."""
    s, t = (x * np.sin(angle) + y * np.cos(angle)) / length, (x * np.cos(angle) - y * np.sin(angle)) / width
    along = np.clip(s, 0, 1)
    wide = (.42 + 1.6 * along) * (1 - along) ** .8 + 1e-3
    walk = np.cumsum(np.random.default_rng(seed).normal(size=400))
    ribs = np.convolve(walk - np.convolve(walk, np.ones(60) / 60, "same"), np.ones(3) / 3, "same")
    ribs = np.interp((t / wide * 2 + 4) * 50, np.arange(400), ribs / ribs.std())
    end = np.clip((1 - s) / .45, 0, 1) * np.clip(s / .02 + 1, 0, 1)
    body = np.exp(-(t / wide) ** 2 * 2.2) * end * np.clip(1 + .30 * ribs * np.clip(along * 3, 0, 1), .05, 2.4)
    return body * (1 - along) ** .9 * 1.25


def flash(seed: int, front: bool) -> np.ndarray:
    """One picture as optical depth."""
    rng, key = np.random.default_rng(seed), seed * 7
    big, fine = [fbm(key + i, 1.5, 2, 24) for i in (1, 2)], [fbm(key + i, 1.7, 7, 60) for i in (3, 4)]
    down = 0 if front else MUZZLE
    r = np.hypot(X, Y - down)
    bend = np.clip(r * 1.3, 0, 1) ** 1.3
    x, y = X + bend * (.060 * big[0] + .026 * fine[0]), Y - down + bend * (.060 * big[1] + .026 * fine[1])
    jets = np.zeros((N, N))
    if front:
        count, phase = int(rng.integers(5, 9)), rng.uniform(0, 2 * np.pi)
        for i in range(count):
            angle = phase + 2 * np.pi * i / count + rng.normal() * .16
            jets += rng.uniform(.6, 1.2) * tongue(x, y, angle, rng.uniform(.38, .93), rng.uniform(.10, .19), seed * 31 + i)
        near = np.hypot(x, y)
    else:
        jets += 1.5 * tongue(x, y, rng.normal() * .05, rng.uniform(1.05, 1.55), rng.uniform(.15, .22), seed * 31)
        for side in (-1, 1):
            for i in range(int(rng.integers(1, 3))):
                angle = side * (rng.uniform(.75, 1.15) if i == 0 else rng.uniform(1.25, 1.6))
                jets += rng.uniform(.6, 1.1) * tongue(x, y - .03 - .07 * i, angle, rng.uniform(.35, .72), rng.uniform(.10, .16), seed * 31 + i + 3 * side + 5)
        near = np.hypot(x, (y - .06) * .75)
    tear = np.clip(.95 + .36 * fbm(key + 5, 1.3, 4, 60) - .25 * np.clip(r - .3, 0, 1), 0, 2)
    core = 1.9 * np.exp(-(near / .073) ** 1.5) + .42 * np.exp(-(near / .21) ** 1.5) * np.clip(.75 + .32 * fine[1], 0, 2)
    return jets * .62 * tear + core * np.clip(1 + .15 * big[0], 0, 2)


def main() -> None:
    """Draw eight front views, then eight side views."""
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    pictures = [flash(100 + i, True) for i in range(8)] + [flash(200 + i, False) for i in range(8)]
    frames = np.zeros((16, SIZE, SIZE, 8), np.float32)
    frames[..., 3] = 1
    frames[..., 5] = np.stack(pictures).reshape(16, SIZE, 2, SIZE, 2).mean((2, 4))
    OUT.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(OUT / "flash.npz", frames=frames.astype(np.float16))
    LOG.info("16 flashes, peak depth %.1f", frames[..., 5].max())


if __name__ == "__main__":
    main()
