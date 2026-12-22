"""Simulate the smoke, dust, fire and explosion flipbooks. Results go to /tmp/fx/sims/<name>.npz.

    tools/heavy.sh python3 tools/fx_sims.py explosion puff billow fire wisp flash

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


def play(gas: Gas, times: np.ndarray, dt: float, before_step, shoot) -> list[np.ndarray]:
    """Step to each time in turn and photograph the gas. `shoot(gap)` gets the time to the next frame."""
    now, frames = 0.0, []
    for index, moment in enumerate(times):
        while now < moment - 1e-6:
            step = min(dt, moment - now)
            before_step(now, step)
            now += step
        gap = times[min(index + 1, len(times) - 1)] - moment
        frames.append(shoot(gap))
    return frames


def explosion() -> None:
    """A ground burst: a lumpy hot core expands fast, rolls up and cools into dark smoke."""
    n, depth = 184, 152
    gas = Gas(n, n, depth, floor=True)
    cx, cy, cz = n / 2, n * 0.20, depth / 2
    lumps = noise(gas.shape, 1, 1.5, 3, 24)
    dx, dy, dz = gas.x - cx, (gas.y - cy) * 1.1, gas.z - cz
    r = np.sqrt(dx ** 2 + dy ** 2 + dz ** 2) + 1e-3
    # Directional jets break the ball into a few uneven fists.
    rng = np.random.default_rng(5)
    jets = np.zeros(gas.shape, np.float32)
    for _ in range(11):
        v = rng.normal(size=3); v[1] = abs(v[1]) * 0.9 + 0.15; v /= np.linalg.norm(v)
        jets += rng.uniform(.5, 1.2) * np.exp(9 * ((dx * v[0] + dy * v[1] + dz * v[2]) / r - 1))
    radius = n * 0.085 * (1 + 0.14 * lumps + 0.35 * jets)
    core = np.clip((radius - r) / 3 + 0.5, 0, 1)
    gas.rho[:] = core * 1.5 * np.clip(1 + 0.3 * lumps, .4, 2)
    gas.temp[:] = core * np.clip(1.05 + 0.18 * lumps, .5, 1.4)
    push = 150 * np.clip(r / radius, 0, 1) * core * (0.55 + 0.8 * jets)
    turbulent = swirl(gas.shape, 9, 6)
    for field, axis, t in ((gas.u, dx, turbulent[0]), (gas.v, dy, turbulent[1]), (gas.w, dz, turbulent[2])):
        field[:] = push * axis / r + 16 * t * core

    def advance(now: float, dt: float) -> None:
        # Burning gas keeps expanding for a moment, then only heat drives it.
        gas.div[:] = np.clip(gas.temp - .35, 0, 1) * 7.5 * np.exp(-now * 9) * (gas.rho > .02)
        gas.step(dt, buoyancy=105, weight=3, confinement=11, drag=0.9, iterations=26)
        cooling = 0.55 + 1.5 * np.clip(gas.temp, 0, 1.2) ** 3 + 0.9 * np.clip(0.5 - gas.rho, 0, .5)
        gas.temp[:] *= np.exp(-dt * cooling * 1.45)
        gas.rho[:] *= np.exp(-dt * (0.10 + 0.5 * np.clip(0.12 - gas.rho, 0, .12) / .12))
        gas.fade_edges()

    times = 1.75 * (np.arange(48) / 47) ** 1.6 + 0.012
    save("explosion", play(gas, times, 1 / 70, advance,
                           lambda gap: march(gas, 0.16, glow=0.42, motion=gap, cold=.2)), n)


def puff() -> None:
    """Dust thrown off a wall by a bullet: many thin ragged streamers of fine powder that slow, fray and hang.

    The powder is unevenly dense from the start. The flow draws that out into threads, which keeps the cloud
    from looking like cotton wool.
    """
    n, depth = 184, 152
    gas = Gas(n, n, depth)
    dx, dy, dz = gas.x - n / 2, gas.y - n / 2, gas.z - depth / 2
    r = np.sqrt(dx ** 2 + dy ** 2 + dz ** 2) + 1e-3
    lumps, grit = noise(gas.shape, 21, 1.3, 4, 40), noise(gas.shape, 22, .5, 9, 60)
    rng = np.random.default_rng(3)
    jets = np.zeros(gas.shape, np.float32)
    for _ in range(46):
        v = rng.normal(size=3); v /= np.linalg.norm(v)
        jets += rng.uniform(.15, 1.1) * np.exp(rng.uniform(30, 90) * ((dx * v[0] + dy * v[1] + dz * v[2]) / r - 1))
    jets = np.minimum(jets, 1.6)
    radius = n * .085 * (1 + .22 * lumps + .75 * jets)
    core = np.clip((radius - r) / 5 + .5, 0, 1)
    gas.rho[:] = core * np.clip(.75 + .5 * lumps + .75 * grit, .02, 3.2)
    push = 640 * core * np.clip(r / radius, 0, 1) * (.30 + 1.0 * jets)
    turbulent = swirl(gas.shape, 31, 9)
    for field, axis, t in ((gas.u, dx, turbulent[0]), (gas.v, dy, turbulent[1]), (gas.w, dz, turbulent[2])):
        field[:] = push * axis / r + 85 * t * core

    def advance(now: float, dt: float) -> None:
        gas.div[:] = 13 * np.exp(-now * 9) * np.clip(gas.rho, 0, 1)
        gas.step(dt, weight=2.0, confinement=5 * np.exp(-now * 2.5), drag=1.5, iterations=24)
        # Thin powder falls out first, so the outline frays instead of ending in round lobes.
        gas.rho[:] *= np.exp(-dt * (.45 + 3.2 * np.clip(.22 - gas.rho, 0, .22) / .22))
        gas.fade_edges()

    times = 1.9 * (np.arange(32) / 31) ** 1.7 + .012
    save("puff", play(gas, times, 1 / 70, advance, lambda gap: march(gas, .085, motion=gap)), n)


def billow() -> None:
    """A thick slow ball of smoke that keeps rolling, for columns, smoke grenades and haze."""
    n, depth = 176, 144
    gas = Gas(n, n, depth)
    dx, dy, dz = gas.x - n / 2, gas.y - n * .36, gas.z - depth / 2
    lumps = noise(gas.shape, 41, 1.5, 3, 40)
    r = np.sqrt(dx ** 2 + dy ** 2 + dz ** 2) / (n * .20 * (1 + .22 * lumps))
    core = np.clip((1 - r) * 5, 0, 1)
    gas.rho[:] = core * np.clip(.9 + .35 * lumps, .15, 2)
    gas.temp[:] = core * np.clip(1 + .3 * lumps, .3, 2)
    for field, t in zip((gas.u, gas.v, gas.w), swirl(gas.shape, 51, 4)):
        field[:] = 17 * t * np.clip(1.4 - r, 0, 1)

    def advance(now: float, dt: float) -> None:
        gas.div[:] = .22 * np.clip(gas.rho, 0, 1)
        gas.step(dt, buoyancy=16, confinement=5, drag=.25, iterations=24)
        gas.temp[:] *= np.exp(-dt * .7)
        gas.rho[:] *= np.exp(-dt * (.04 + .5 * np.clip(.08 - gas.rho, 0, .08) / .08))
        gas.fade_edges()

    def warm(now: float, dt: float) -> None:
        advance(now, dt)

    play(gas, np.array([.55]), 1 / 30, warm, lambda gap: None)  # Skip the smooth start.
    times = 2.6 * (np.arange(32) / 31) ** 1.15
    save("billow", play(gas, times, 1 / 30, advance, lambda gap: march(gas, .10, motion=gap)), n)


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


def flash() -> None:
    """Burning powder gas of eight shots, each seen from the side (barrel along +Y) and along the barrel.

    Drawn flashes look like stars or lightning. Real ones are torn, billowing gas, so this is simulated too:
    a fast jet out of the port, a few weaker ones out of the slots of the flash hider, and afterburning in between.
    """
    n = 144
    sides, fronts = [], []
    for shot in range(8):
        rng = np.random.default_rng(300 + shot)
        gas = Gas(n, n, n)
        port = .16 * n
        dx, dy, dz = gas.x - n / 2, gas.y - port, gas.z - n / 2
        r = np.sqrt(dx ** 2 + dy ** 2 + dz ** 2) + 1e-3
        ball = np.clip((7.5 - r) / 3 + .5, 0, 1)
        slots, phase = int(rng.integers(3, 6)), rng.uniform(0, 2 * np.pi)
        aim = np.zeros(gas.shape, np.float32)
        for i in range(slots):
            a = phase + 2 * np.pi * i / slots
            v = np.array([np.cos(a), rng.uniform(.35, .8), np.sin(a)]); v /= np.linalg.norm(v)
            aim += rng.uniform(.25, .75) * np.exp(9 * ((dx * v[0] + dy * v[1] + dz * v[2]) / r - 1))
        aim += 2.0 * np.exp(6 * (dy / r - 1))
        turbulent = swirl(gas.shape, 900 + 7 * shot, 5)
        fine = noise(gas.shape, 950 + shot, 1.0, 5, 40)
        speed, steps = rng.uniform(19, 28), int(rng.integers(15, 20))
        side, front = np.zeros((n, n), np.float32), np.zeros((n, n), np.float32)
        for step in range(steps):
            power = np.clip(1.5 - step / (steps * .75), 0, 1)
            push = ball * power
            for field, axis, t in ((gas.u, dx, turbulent[0]), (gas.v, dy, turbulent[1]), (gas.w, dz, turbulent[2])):
                field[:] = field * (1 - push) + push * speed * aim * axis / r + .9 * t * np.clip(gas.rho * 3, 0, 1)
            gas.rho[:] = np.maximum(gas.rho, push * np.clip(1 + .35 * fine, .3, 2))
            gas.temp[:] = np.maximum(gas.temp, push)
            # Unburnt gas catches fire in the open air and swells unevenly.
            gas.div[:] = .20 * np.clip(gas.temp - .15, 0, 1) * np.clip(1 + .8 * fine, 0, 3) 
            gas.step(.8, confinement=.7, drag=.09, iterations=22)
            gas.temp[:] = np.maximum(gas.temp - .030 - .07 * np.clip(.35 - gas.rho, 0, 1), 0)
            gas.fade_edges()
            # A shutter stays open for the whole flash, so the picture is the sum of all its moments.
            glow = np.clip(gas.temp - .06, 0, 1) ** 2 * gas.rho
            side += glow.sum(0); front += glow.sum(1)
        for path, pile in ((side, sides), (front, fronts)):
            frame = np.zeros((n, n, 8), np.float32)
            # The square root keeps the thin outer gas visible next to the core.
            frame[..., 3], frame[..., 5] = 1, 1.7 * path / np.percentile(path[path > .02 * path.max()], 95)
            pile.append(frame)
        LOG.info("flash %d of 8", shot + 1)
    save("flash", fronts + sides, n)


RECIPES = {f.__name__: f for f in (explosion, puff, billow, fire, wisp, flash)}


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
