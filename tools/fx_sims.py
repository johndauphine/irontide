"""Simulate the smoke, dust, fire and explosion flipbooks. Results go to /tmp/fx/sims/<name>.npz.

    tools/heavy.sh python3 tools/fx_sims.py explosion puff billow fire wisp

Each file holds `frames` [n, 256, 256, 8] in the layout of fx_fluid.FRAME, row 0 at the bottom, with
motion in frame widths per frame. tools/fx_pack.py turns them into textures.
"""
from __future__ import annotations

import argparse
import logging
import os
import time
from pathlib import Path

# Spinning threads would stall the solver while other jobs share the processor.
os.environ.setdefault("OMP_WAIT_POLICY", "passive")
os.environ.setdefault("OMP_NUM_THREADS", "3")

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

from fx_fluid import Gas, march, noise, swirl

LOG = logging.getLogger("fx_sims")
OUT = Path("/tmp/fx/sims")
SIZE = 256


def resize(frame: np.ndarray, size: int = SIZE) -> np.ndarray:
    """Resample every channel of a square frame. Colour channels are weighted by opacity to avoid dark rims."""
    if frame.shape[0] == size:
        return frame
    alpha = frame[..., 3]
    channels = []
    for c in range(frame.shape[2]):
        plane = frame[..., c] if c in (3, 5) else frame[..., c] * (alpha + 1e-3)
        channels.append(np.asarray(Image.fromarray(plane).resize((size, size), Image.BICUBIC)))
    out = np.stack(channels, -1)
    for c in (0, 1, 2, 4, 6, 7):
        out[..., c] /= np.maximum(out[..., 3], 0) + 1e-3
    return out


def save(name: str, frames: list[np.ndarray], cells: int) -> None:
    """Store the frames, plus a contact sheet for the eye."""
    stack = np.stack([resize(f) for f in frames]).astype(np.float32)
    stack[..., 6:] /= cells
    OUT.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(OUT / f"{name}.npz", frames=stack.astype(np.float16))
    LOG.info("%s: %d frames, peak alpha %.2f, heat %.2f, motion %.3f", name, len(stack), stack[..., 3].max(),
             stack[..., 5].max(), np.abs(stack[..., 6:]).max())


def play(gas: Gas, times: np.ndarray, dt: float, before_step, photograph) -> list[np.ndarray]:
    """Step to each time in turn and photograph the gas. `photograph(gap)` gets the time to the next frame."""
    now, frames = 0.0, []
    for index, moment in enumerate(times):
        while now < moment - 1e-6:
            step = min(dt, moment - now)
            before_step(now, step)
            now += step
        gap = times[min(index + 1, len(times) - 1)] - moment
        frames.append(photograph(gap))
    return frames


def rays(gas: Gas, rng: np.random.Generator, count: int, sharp: tuple[float, float], size: tuple[float, float],
         offsets: tuple, up: bool = False) -> np.ndarray:
    """Bundles of random directions around a centre. They give a burst its uneven arms."""
    dx, dy, dz, r = offsets
    out = np.zeros(gas.shape, np.float32)
    for _ in range(count):
        v = rng.normal(size=3)
        if up:
            v[1] = abs(v[1]) * .8 + .05
        v /= np.linalg.norm(v)
        out += rng.uniform(*size) * np.exp(rng.uniform(*sharp) * ((dx * v[0] + dy * v[1] + dz * v[2]) / r - 1))
    return out


def shoot(gas: Gas, *args, blur: float = .8, **options) -> np.ndarray:
    """Photograph the gas through a slight blur. The solver leaves grain at the size of a cell, which looks like wool."""
    keep = gas.scalars.copy()
    for field in gas.scalars:
        field[:] = gaussian_filter(field, blur)
    frame = march(gas, *args, **options)
    gas.scalars[:] = keep
    return frame


def explosion(seed: int = 5, count: int = 40) -> None:
    """A ground burst: fuel swells to many times its size in a tenth of a second, so its skin breaks into cells.

    The skin mixes with air and cools first. It turns to soot while the fire still shows through the cracks.
    """
    n, depth = 180, 162
    gas, k = Gas(n, n, depth, floor=True), n / 184
    dx, dy, dz = gas.x - n / 2, gas.y - n * .20, gas.z - depth / 2
    r = np.sqrt(dx ** 2 + dy ** 2 + dz ** 2) + 1e-3
    lumps, middle, fine = noise(gas.shape, seed, 1.3, 4, 16), noise(gas.shape, seed + 9, 1.1, 13, 40), noise(gas.shape, seed + 1, .8, 16, 60)
    arms = rays(gas, np.random.default_rng(seed), 30, (14, 50), (.2, 1), (dx, dy, dz, r), up=True)
    core = np.clip((n * .092 * (1 + .18 * lumps + .13 * middle + .5 * arms) - r) / 2 + .5, 0, 1)
    gas.rho[:] = core * np.clip(1 + .35 * fine, .3, 2)
    gas.temp[:] = core * np.clip(1.02 + .2 * lumps + .46 * middle + .32 * fine, .1, 1.7)
    for field, axis, t in zip((gas.u, gas.v, gas.w), (dx, dy, dz), swirl(gas.shape, seed + 4, 7)):
        field[:] = core * (30 * k * t + n * .9 * arms * axis / r)

    def advance(now: float, dt: float) -> None:
        hot = np.clip(gas.temp, 0, 1.2) * (gas.rho > .05)
        gas.div[:] = 37 * np.exp(-now * 12) * np.clip(1 + .45 * fine + .55 * middle + .3 * lumps, 0, 3) * hot
        gas.step(dt, buoyancy=165 * k * min(1, now * 6), weight=2, confinement=(6 + 16 * np.exp(-now * 4)) * k, drag=1, iterations=24)
        skin = np.clip(.85 - gaussian_filter(gas.rho, 3), 0, .85) * min(1, now * 9)
        cooling = .7 + 9 * skin + 2.2 * np.clip(gas.temp, 0, 1.2) ** 2 + 3 * np.clip(.75 - gas.rho, 0, .75)
        gas.temp[:] *= np.exp(-dt * cooling * 1.25)
        gas.rho[:] *= np.exp(-dt * (.12 + .8 * np.clip(.15 - gas.rho, 0, .15) / .15))
        gas.fade_edges()

    times = 1.6 * (np.arange(count) / (count - 1)) ** 1.75 + .012
    save("explosion", play(gas, times, 1 / 100, advance,
                           lambda gap: shoot(gas, .16 / k, glow=.30 / k, motion=gap, cold=.12, blur=1)), n)


def puff() -> None:
    """Dust thrown off a wall by a bullet: thin, uneven arms that shoot out, stop, fray and hang."""
    n, depth = 176, 144
    gas, k = Gas(n, n, depth), n / 112
    dx, dy, dz = gas.x - n / 2, gas.y - n / 2, gas.z - depth / 2
    r = np.sqrt(dx ** 2 + dy ** 2 + dz ** 2) + 1e-3
    lumps = noise(gas.shape, 21, 1.3, 3, 40)
    arms = rays(gas, np.random.default_rng(21), 26, (10, 40), (.2, 1), (dx, dy, dz, r))
    q = r / (n * .115 * (1 + .8 * arms))
    gas.rho[:] = np.exp(-q ** 2) * np.clip(.6 + .6 * lumps, 0, 2.4) * 1.5
    core = np.exp(-q ** 2 * .7)
    for field, axis, t in zip((gas.u, gas.v, gas.w), (dx, dy, dz), swirl(gas.shape, 26, 4, 1.2)):
        field[:] = core * k * (260 * (.2 + 1.3 * arms) * axis / (n * .115) + 90 * t)

    def advance(now: float, dt: float) -> None:
        gas.div[:] = 9 * np.exp(-now * 7) * np.clip(gas.rho * 2, 0, 1)
        gas.step(dt, confinement=5 * k * np.exp(-now * 2), drag=2.2, iterations=22)
        gas.rho[:] *= np.exp(-dt * (.55 + 1.2 * np.clip(.15 - gas.rho, 0, .15) / .15))
        gas.fade_edges()

    times = 1.9 * (np.arange(32) / 31) ** 1.6 + .015
    save("puff", play(gas, times, 1 / 70, advance, lambda gap: shoot(gas, .065 / k, motion=gap)), n)


def billow() -> None:
    """A slow ragged body of smoke, for columns, smoke grenades and haze. Thin enough for soft, torn edges."""
    n, depth = 176, 144
    gas, k = Gas(n, n, depth), n / 112
    dx, dy, dz = gas.x - n / 2, gas.y - n * .38, gas.z - depth / 2
    r = np.sqrt(dx ** 2 + dy ** 2 + dz ** 2) + 1e-3
    lumps, big = noise(gas.shape, 43, 1.3, 3, 40), noise(gas.shape, 47, 1.5, 2, 6)
    q = r / (n * .155 * np.clip(1 + .25 * big, .5, 1.6))
    gas.rho[:] = np.exp(-q ** 4) * np.clip(.9 + .45 * lumps, .1, 2.2)
    gas.temp[:] = gas.rho * np.clip(1 + .4 * lumps, 0, 2)
    core = np.exp(-q ** 2 * .7)
    for field, axis, t in zip((gas.u, gas.v, gas.w), (dx, dy, dz), swirl(gas.shape, 48, 3, 1.2)):
        field[:] = core * k * (40 * axis / (n * .15) + 34 * t)

    def advance(now: float, dt: float) -> None:
        gas.div[:] = 3.2 * np.exp(-now * 2.6) * np.clip(gas.rho * 2, 0, 1)
        gas.step(dt, buoyancy=30 * k, confinement=9 * k, drag=.7, iterations=22)
        gas.temp[:] *= np.exp(-dt * .6)
        gas.rho[:] *= np.exp(-dt * (.10 + .7 * np.clip(.15 - gas.rho, 0, .15) / .15))
        gas.fade_edges()

    times = .35 + 2.1 * (np.arange(32) / 31)
    save("billow", play(gas, times, 1 / 45, advance, lambda gap: shoot(gas, .11 / k, motion=gap)), n)


def fire() -> None:
    """Barrel flames: a steady burner with flickering fuel. The end is cross-faded into the start so it loops."""
    nx, n, depth = 176, 176, 96
    gas = Gas(nx, n, depth, floor=True)
    dx, dz = gas.x - nx / 2, gas.z - depth / 2
    flicker = noise((96, depth, nx), 61, .9, 3, 26)
    bed = np.exp(-((dx / (nx * .22)) ** 2 + (dz / (depth * .23)) ** 2) ** 2) * (gas.y < 7)
    turbulent = swirl(gas.shape, 71, 7)
    breeze = noise((512,), 81, 1.0, 2, 14)

    def advance(now: float, dt: float) -> None:
        fuel = np.clip(.65 + .75 * flicker[int(now * 28) % 96][:, None, :], 0, 1.7) * bed
        gas.rho[:] = np.maximum(gas.rho, fuel)
        gas.temp[:] = np.maximum(gas.temp, fuel * 1.05)
        gas.div[:] = 2.2 * fuel
        gust = np.interp(now * 40 % 512, np.arange(512), breeze)
        gas.u += dt * (14 * gust + 40 * turbulent[0]) * np.clip(gas.temp, 0, 1)
        gas.w += dt * 40 * turbulent[2] * np.clip(gas.temp, 0, 1)
        gas.step(dt, buoyancy=230, confinement=12, drag=.5, iterations=24)
        gas.temp[:] = np.maximum(gas.temp - dt * (.86 + .8 * np.clip(.5 - gas.temp, 0, .5)), 0)
        gas.rho[:] *= np.exp(-dt * 1.4)
        gas.rho[gas.temp <= 0] *= .93
        gas.fade_edges()

    play(gas, np.array([1.2]), 1 / 60, advance, lambda gap: None)
    loop, blend = 32, 10
    raw = play(gas, np.arange(loop + blend) / 24, 1 / 72, lambda now, dt: advance(now + 1.2, dt),
               lambda gap: march(gas, .030, glow=.20, motion=1 / 24, cold=.03))
    frames = raw[blend:]  # frames[-blend:] fade into raw[:blend], which lead up to frames[0].
    for i in range(blend):
        t = (i + 1) / (blend + 1)
        frames[loop - blend + i] = frames[loop - blend + i] * (1 - t) + raw[i] * t
    save("fire", frames, nx)


def wisp() -> None:
    """A thin curling thread of smoke, for a hot muzzle after a burst."""
    n, depth = 176, 72
    gas = Gas(n, n, depth, floor=True)
    dx, dz = gas.x - n / 2, gas.z - depth / 2
    turbulent = swirl(gas.shape, 91, 4)
    sway = noise((512,), 95, 1.0, 2, 20)

    def advance(now: float, dt: float) -> None:
        shift = 3.5 * np.interp(now * 60 % 512, np.arange(512), sway)
        source = np.exp(-(((dx - shift) / 3.6) ** 2 + (dz / 3.6) ** 2)) * (gas.y < 5) * np.exp(-max(now - .9, 0) * 3)
        gas.rho[:] = np.maximum(gas.rho, source)
        gas.temp[:] = np.maximum(gas.temp, source)
        gas.u += dt * 45 * turbulent[0] * np.clip(gas.rho * 3, 0, 1)
        gas.w += dt * 45 * turbulent[2] * np.clip(gas.rho * 3, 0, 1)
        gas.step(dt, buoyancy=900, confinement=5, drag=.35, iterations=24)
        gas.temp[:] *= np.exp(-dt * .45)
        gas.rho[:] *= np.exp(-dt * .35)
        gas.fade_edges()

    times = .15 + 2.6 * (np.arange(24) / 23)
    save("wisp", play(gas, times, 1 / 50, advance, lambda gap: march(gas, .16, motion=gap)), n)


RECIPES = {f.__name__: f for f in (explosion, puff, billow, fire, wisp)}


def main() -> None:
    """Run the named recipes, or all of them."""
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("names", nargs="*", default=list(RECIPES), choices=list(RECIPES))
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    for name in args.names or RECIPES:
        started = time.monotonic()
        RECIPES[name]()
        LOG.info("%s took %.0f s", name, time.monotonic() - started)


if __name__ == "__main__":
    main()
