"""Drawn and ballistic effect pictures: muzzle flashes, glow, sparks, and sprays of grit, water and blood.

    python3 tools/fx_sprites.py        # takes about two minutes on one core

The sprays follow tens of thousands of grains and light them in 14 depth slices, in the same frame layout
as the gas simulations. Results go to /tmp/fx/sims next to those of tools/fx_sims.py.
"""
from __future__ import annotations

import logging
from pathlib import Path

import numpy as np

LOG = logging.getLogger("fx_sprites")
OUT = Path("/tmp/fx/sims")
N = 512
Y, X = np.meshgrid(np.linspace(-1, 1, N), np.linspace(-1, 1, N), indexing="ij")
R, A = np.hypot(X, Y), np.arctan2(Y, X)


def fbm(seed: int, slope: float, low: float, high: float = 1e9) -> np.ndarray:
    """Tileable noise with unit deviation."""
    rng = np.random.default_rng(seed)
    k = np.hypot(np.fft.fftfreq(N, 1 / N)[:, None], np.fft.rfftfreq(N, 1 / N)[None])
    spec = np.fft.rfft2(rng.standard_normal((N, N))) * np.where((k >= low) & (k <= high), np.maximum(k, 1) ** -(slope + 1), 0)
    out = np.fft.irfft2(spec, s=(N, N))
    return out / out.std()


def sample(field: np.ndarray, u: np.ndarray, v: np.ndarray) -> np.ndarray:
    """Bilinear look-up with wrap-around. u and v are in tiles."""
    x, y = (u % 1) * N, (v % 1) * N
    i, j = np.floor(x).astype(int), np.floor(y).astype(int)
    a, b = x - i, y - j
    i0, i1, j0, j1 = i % N, (i + 1) % N, j % N, (j + 1) % N
    return (field[j0, i0] * (1 - a) + field[j0, i1] * a) * (1 - b) + (field[j1, i0] * (1 - a) + field[j1, i1] * a) * b


def smooth(a: float, b: float, x: np.ndarray) -> np.ndarray:
    """Smooth ramp from 0 at a to 1 at b."""
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def jet(along: np.ndarray, across: np.ndarray, length: float, width: float) -> np.ndarray:
    """A tapering tongue of gas: fat close to the port, then drawn out to a point."""
    t = np.clip(along / length, 0, 1.2)
    w = width * (.35 + 1.9 * t) * np.clip(1 - t, 0, 1) ** .75 + 1e-3
    return np.exp(-(across / w) ** 2) * smooth(-.01, .03, along) * np.clip(1.15 - t, 0, 1) ** 1.2


def flash(seed: int, side: bool) -> np.ndarray:
    """Optical depth of the burning gas of one shot, from the front or from the side (barrel along +Y, port at y = -0.68)."""
    rng = np.random.default_rng(seed)
    x, y = X, Y + (.68 if side else 0)
    r, a = np.hypot(x, y), np.arctan2(y, x)
    # Turbulence is stretched along the flow, so it is sampled in polar space.
    flow = lambda s, around, out: sample(fbm(s, 1.15, 3), a / (2 * np.pi) * around, np.log(r + .05) * out)  # noqa: E731
    coarse, fine = flow(seed + 1, 1, .22), flow(seed + 2, 2, .35)
    grow = smooth(.05, .5, r)
    bend = a + .16 * coarse * grow + .07 * fine * grow
    stretch = r * (1 + .10 * fine * grow)
    gas = np.zeros_like(r)
    if side:
        arms = [(np.pi / 2 + rng.normal(0, .05), rng.uniform(.95, 1.45), .085, 1.5)]
        for sign in (-1, 1):
            for _ in range(int(rng.integers(1, 3))):
                arms.append((np.pi / 2 + sign * rng.uniform(.45, 1.15), rng.uniform(.30, .68), .055, .9))
    else:
        count = int(rng.integers(3, 6)); phase = rng.uniform(0, 2 * np.pi)
        arms = [(phase + 2 * np.pi * i / count + rng.normal(0, .15), rng.uniform(.45, .92), rng.uniform(.045, .075), 1.0) for i in range(count)]
        arms += [(rng.uniform(0, 2 * np.pi), rng.uniform(.2, .45), .03, .6) for _ in range(4)]
    for angle, length, width, power in arms:
        off = np.angle(np.exp(1j * (bend - angle)))
        forward = np.cos(off) > 0
        gas += power * forward * jet(stretch * np.cos(off), stretch * np.sin(off), length, width)
    core = .085 if side else .12
    gas += 1.8 * np.exp(-(stretch / (core * (1 + .20 * coarse))) ** 2)
    # A thin torn veil of unburnt gas glows orange around the jets.
    veil = np.exp(-(r / (.42 if side else .40)) ** 2 * (1 + .5 * coarse)) * np.clip(.40 + .45 * coarse + .35 * fine, 0, 2)
    gas = gas * np.clip(1 + .38 * fine + .22 * coarse, .08, 3) + .16 * veil
    return np.clip(gas, 0, None) * smooth(1.0, .82, np.maximum(np.abs(X), np.abs(Y)))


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
    through = lambda tau: .60 * np.exp(-tau * .8) + .40 * np.exp(-tau * .15)  # noqa: E731
    before = lambda axis, back: (np.flip(np.cumsum(np.flip(rho, axis), axis), axis) if back else np.cumsum(rho, axis)) - rho / 2  # noqa: E731
    seen = np.exp(-before(0, True)) * (1 - np.exp(-rho))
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
        soft = blur(fine, 2.6 + 3.5 * t / seconds).repeat(4, 1).repeat(4, 2)
        lit = light_slices(solid + blur(soft, 2) * density * mist * .10)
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
    """Make every picture of this file."""
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    planes = [halve(flash(500 + 20 * i, i >= 8)) for i in range(16)]
    frames = np.zeros((16, 256, 256, 8), np.float32)
    frames[..., 5], frames[..., 3] = np.stack(planes), 1
    save("flash", frames)
    spray("dirt", 7, 42000, 30, 20, .8, .50, 5.6, 6.0, 5.5, .10, .30, .62, mist=.9)
    spray("splash", 11, 46000, 38, 20, .7, .62, 4.9, 8.0, 3.2, .08, .24, .66, ring=.10, mist=.35, narrow=.035)
    spray("blood", 13, 20000, 16, 14, .42, 1.0, 6.5, 2.2, 13, .42, .26, .60, mist=1.0, narrow=.09)


if __name__ == "__main__":
    main()
