"""Ballistic effect pictures: sprays of grit, water and blood.

    python3 tools/fx_sprites.py        # takes about two minutes on one core

The sprays follow tens of thousands of grains and light them in 14 depth slices, in the same frame layout
as the gas simulations. Results go to /tmp/fx/sims next to those of tools/fx_sims.py.
"""
from __future__ import annotations

import logging
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter

LOG = logging.getLogger("fx_sprites")
OUT = Path("/tmp/fx/sims")
N = 512
_edge = np.clip(np.minimum(np.arange(N), N - 1 - np.arange(N)) / 26, 0, 1)
#: Fades every frame out before its border. It also hides that the blur wraps around.
MARGIN = np.minimum(_edge[:, None], _edge[None])


def halve(f: np.ndarray, size: int = 256) -> np.ndarray:
    """Average blocks of pixels down to `size`."""
    k = f.shape[0] // size
    return f.reshape(size, k, size, k, *f.shape[2:]).mean((1, 3))


def blur(f: np.ndarray, sigma: float) -> np.ndarray:
    """Gaussian blur of the last two axes."""
    fy, fx = np.fft.fftfreq(f.shape[-2])[:, None], np.fft.rfftfreq(f.shape[-1])[None]
    return np.maximum(np.fft.irfft2(np.fft.rfft2(f) * np.exp(-2 * (np.pi * sigma) ** 2 * (fx ** 2 + fy ** 2)), s=f.shape[-2:]), 0)


def light_slices(rho: np.ndarray) -> np.ndarray:
    """Light arriving from right, left, top, and back, plus opacity, for slices [z, y, x] with the viewer at the last slice."""
    through = lambda tau: .45 * np.exp(-tau * .8) + .25 * np.exp(-tau * .15) + .30  # noqa: E731
    before = lambda axis, back: (np.flip(np.cumsum(np.flip(rho, axis), axis), axis) if back else np.cumsum(rho, axis)) - rho / 2  # noqa: E731
    front = np.flip(np.cumsum(np.flip(rho, 0), 0), 0) - rho  # Only the slices in front, or dense grains would hide themselves.
    seen = np.exp(-front) * (1 - np.exp(-rho))
    alpha = seen.sum(0)
    side = [(seen * through(tau)).sum(0) / np.maximum(alpha, 1e-4) for tau in (before(2, True) * .25, before(2, False) * .25, before(1, True) * .25, before(0, False))]
    return np.stack([side[0], side[1], side[2], alpha, side[3]], -1)


def spray(name: str, seed: int, grains: int, fingers: int, frames: int, seconds: float, spread: float, speed: float, gravity: float,
          drag: float, origin: float, density: float, size: float, ring: float = 0, mist: float = .5, narrow: float = .05) -> None:
    """Grains thrown up in ragged fingers, in units of half a frame. Fine grains brake at once and hang as `mist`."""
    rng = np.random.default_rng(seed)
    angle, tilt = rng.uniform(0, 2 * np.pi, fingers), spread * np.sqrt(rng.uniform(ring, 1, fingers))
    power = rng.lognormal(0, .38, fingers) * (1 - .4 * tilt / spread)
    owner = rng.choice(fingers, grains, p=power / power.sum())
    way = np.stack([np.cos(angle) * np.sin(tilt), np.cos(tilt), np.sin(angle) * np.sin(tilt)], 1)[owner]
    way += rng.normal(0, narrow, (grains, 3)) * rng.uniform(.3, 2.2, fingers)[owner][:, None]
    radius = np.minimum(rng.lognormal(0, .62, grains), 5)  # Relative grain size: many specks, few clods.
    v0 = way * (speed * power[owner] * rng.beta(1.6, 1.5, grains))[:, None]
    k = np.clip(drag / radius ** .8, .4, 24)[:, None]
    life = seconds * rng.uniform(.5, 1.3, grains)
    g = np.array([0, -gravity, 0])
    slices, output = 14, []
    for index in range(frames):
        t = seconds * ((index + .8) / frames) ** 1.45
        gap = seconds * ((index + 1.8) / frames) ** 1.45 - t
        rho, flow = np.zeros((slices, N, N), np.float32), np.zeros((2, N, N), np.float32)
        fine = np.zeros((slices, N // 4, N // 4), np.float32)
        fade = np.clip((life - t) / (life * .4), 0, 1)
        v = (v0 - g / k) * np.exp(-k * t) + g / k
        # Each grain is a short streak, as in a photograph.
        for part in np.linspace(-.5, .5, 7):
            now = max(t + part * .010, 1e-4)
            p = (v0 - g / k) * (1 - np.exp(-k * now)) / k + g / k * now + [0, origin * 2 - 1, 0]
            px, py = (p[:, 0] + 1) * N / 2, (p[:, 1] + 1) * N / 2
            layer = np.clip(((p[:, 2] / spread * .9 + 1) * slices / 2).astype(int), 0, slices - 1)
            ok = (px > 4) & (px < N - 5) & (py > 4) & (py < N - 5) & (fade > 0)
            i, j = px[ok].astype(int), py[ok].astype(int)
            w = (radius[ok] ** 2 * fade[ok] / 7).astype(np.float32)
            np.add.at(rho, (layer[ok], j, i), w)
            np.add.at(flow[0], (j, i), w * v[ok, 0]); np.add.at(flow[1], (j, i), w * v[ok, 1])
            np.add.at(fine, (layer[ok], j // 4, i // 4), w)
        weight = rho.sum(0)
        solid = blur(rho, size) * density + blur(rho, size * 3) * density * .8
        soft = gaussian_filter(fine, (0, *[2.6 + 3.5 * t / seconds] * 2), mode="constant")  # No wrapping, or the ground shows up at the top.
        soft = soft.repeat(4, 1).repeat(4, 2)
        lit = light_slices((solid + blur(soft, 2) * density * mist * .10) * MARGIN)
        wide = blur(weight, 14) + 1e-6
        motion = [blur(f, 14) / wide * gap / 2 for f in flow]  # Two units are one frame width.
        frame = np.zeros((N, N, 8), np.float32)
        frame[..., [0, 1, 2, 3, 4]] = lit; frame[..., 6], frame[..., 7] = motion
        output.append(halve(frame))
    save(name, np.stack(output))


def save(name: str, frames: np.ndarray) -> None:
    """Store a book."""
    OUT.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(OUT / f"{name}.npz", frames=frames.astype(np.float16))
    LOG.info("%s: %d frames, peak alpha %.2f, motion %.3f", name, len(frames), frames[..., 3].max(), np.abs(frames[..., 6:]).max())


def main() -> None:
    """Make every picture of this file. The burst is the crown of earth around an explosion."""
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    spray("dirt", 7, 42000, 30, 20, .8, .50, 4.7, 5.0, 5.5, .10, .30, .62, mist=.9)
    spray("burst", 17, 110000, 74, 18, .9, 1.35, 5.3, 3.6, 5.2, .10, .20, .60, mist=1.1, narrow=.022)
    spray("splash", 11, 46000, 38, 20, .7, .62, 3.9, 6.4, 3.2, .08, .24, .66, ring=.10, mist=.35, narrow=.035)
    spray("blood", 13, 20000, 16, 14, .42, 1.0, 6.5, 2.2, 13, .42, .26, .60, mist=1.0, narrow=.09)


if __name__ == "__main__":
    main()
