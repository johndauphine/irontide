"""Python side of the gas solver: compiles fx_fluid.c, steps it and ray-marches flipbook frames.

A frame has eight channels in 0..1 (see FRAME): light arriving from the right, left, top and back
(each already divided by opacity), opacity, heat (emission strength) and two motion components.
The game mixes the four light channels by sun direction, which gives smoke real volume.
"""
from __future__ import annotations

import ctypes
import logging
import subprocess
from pathlib import Path

import numpy as np

LOG = logging.getLogger("fx_fluid")
FRAME = ("right", "left", "top", "alpha", "back", "heat", "mvx", "mvy")
BUILD = Path("/tmp/fx/build")
_FLOATS = np.ctypeslib.ndpointer(np.float32, flags="C_CONTIGUOUS")
_library = None


def library() -> ctypes.CDLL:
    """Compile the C solver when it changed, then load it."""
    global _library
    if _library is None:
        source = Path(__file__).with_name("fx_fluid.c")
        target = BUILD / "fx_fluid.so"
        if not target.exists() or target.stat().st_mtime < source.stat().st_mtime:
            BUILD.mkdir(parents=True, exist_ok=True)
            subprocess.run(["gcc", "-O3", "-march=native", "-ffast-math", "-fopenmp", "-shared", "-fPIC",
                            str(source), "-o", str(target), "-lm"], check=True)
        _library = ctypes.CDLL(str(target))
        i, f = ctypes.c_int, ctypes.c_float
        _library.fluid_step.argtypes = [i, i, i, _FLOATS, _FLOATS, _FLOATS, _FLOATS, i, _FLOATS, _FLOATS, _FLOATS, f, f, f, i, i]
    return _library


class Gas:
    """Gas state. Arrays are indexed [z, y, x], Y up. Scalars: rho (smoke) and temp (heat)."""

    def __init__(self, nx: int, ny: int, nz: int, floor: bool = False) -> None:
        self.shape = (nz, ny, nx)
        self.u, self.v, self.w, self.p, self.div = (np.zeros(self.shape, np.float32) for _ in range(5))
        self.scalars = np.zeros((2, *self.shape), np.float32)
        self.floor = floor
        self.z, self.y, self.x = np.meshgrid(*(np.arange(n, dtype=np.float32) for n in self.shape), indexing="ij")

    @property
    def rho(self) -> np.ndarray:
        """Smoke density."""
        return self.scalars[0]

    @property
    def temp(self) -> np.ndarray:
        """Temperature, about 1 at its hottest."""
        return self.scalars[1]

    def step(self, dt: float, buoyancy: float = 0, weight: float = 0, confinement: float = 0,
             drag: float = 0, iterations: int = 40) -> None:
        """Advance by dt. Velocities are in cells per unit of time."""
        force = buoyancy * self.temp - weight * self.rho
        library().fluid_step(*self.shape[::-1], self.u, self.v, self.w, self.scalars, 2, force.astype(np.float32),
                             self.div, self.p, dt, confinement, drag, iterations, int(self.floor))

    def fade_edges(self, width: int = 10) -> None:
        """Thin the smoke near the sides so that no frame is cut off by its border."""
        for axis, n in enumerate(self.shape):
            ramp = np.clip(np.minimum(np.arange(n), n - 1 - np.arange(n)) / width, 0, 1)
            if axis == 1 and self.floor:
                ramp = np.clip((n - 1 - np.arange(n)) / width, 0, 1)
            self.scalars *= (ramp ** 0.15).astype(np.float32).reshape([-1 if a == axis else 1 for a in range(3)])


def noise(shape: tuple[int, ...], seed: int, slope: float = 1.8, low: float = 2, high: float = 1e9) -> np.ndarray:
    """Tileable noise with a power-law spectrum between two frequencies (cycles per volume). Unit deviation."""
    rng = np.random.default_rng(seed)
    axes = [np.fft.fftfreq(n, 1 / n) for n in shape[:-1]] + [np.fft.rfftfreq(shape[-1], 1 / shape[-1])]
    k = np.sqrt(sum(a ** 2 for a in np.meshgrid(*axes, indexing="ij")))
    spectrum = np.fft.rfftn(rng.standard_normal(shape))
    amplitude = np.where((k >= low) & (k <= high), np.maximum(k, 1) ** -(slope + (len(shape) - 1) / 2), 0)
    out = np.fft.irfftn(spectrum * amplitude, s=shape)
    return (out / out.std()).astype(np.float32)


def swirl(shape: tuple[int, int, int], seed: int, low: float, slope: float = 1.6) -> list[np.ndarray]:
    """Divergence-free random velocity (the curl of a noise potential), as [u, v, w]."""
    a, b, c = (noise(shape, seed + i, slope + 1, low) for i in range(3))
    grad = lambda f, axis: np.roll(f, -1, axis) - np.roll(f, 1, axis)  # noqa: E731
    field = [grad(c, 1) - grad(b, 0), grad(a, 0) - grad(c, 2), grad(b, 2) - grad(a, 1)]
    scale = 1 / np.sqrt(np.mean([f ** 2 for f in field]) + 1e-9)
    return [(f * scale).astype(np.float32) for f in field]


def march(gas: Gas, thickness: float, glow: float = 0, motion: float = 1, cold: float = 0.25) -> np.ndarray:
    """Ray-march along Z into one [ny, nx, 8] frame, row 0 at the bottom.

    `thickness` is optical depth per cell at density 1. `glow` scales the emission. Gas cooler than
    `cold` stays dark. `motion` converts velocity to cells moved until the next frame.
    """
    rho = np.maximum(gas.rho, 0) * thickness
    before = lambda tau, axis: np.cumsum(tau, axis) - tau * 0.5  # noqa: E731
    flip = lambda f, axis: np.flip(before(np.flip(f, axis), axis), axis)  # noqa: E731
    # A thin second lobe stands in for multiple scattering: light leaks deep into real smoke.
    through = lambda tau: 0.62 * np.exp(-tau * 0.85) + 0.38 * np.exp(-tau * 0.17)  # noqa: E731
    seen = np.exp(-flip(rho, 0) + rho * 0.5) * (1 - np.exp(-rho))  # The viewer is at +Z.
    alpha = seen.sum(0)
    safe = np.maximum(alpha, 1e-4)
    light = lambda tau: (seen * through(tau)).sum(0) / safe  # noqa: E731
    out = np.zeros((*alpha.shape, 8), np.float32)
    out[..., 0] = light(flip(rho, 2))
    out[..., 1] = light(before(rho, 2))
    out[..., 2] = light(flip(rho, 1))
    out[..., 4] = light(before(rho, 0))
    out[..., 3] = alpha
    if glow:
        hot = np.clip((gas.temp - cold) / (1 - cold), 0, 1.5)
        emit = glow * hot ** 2.2 * np.minimum(np.maximum(gas.rho, 0), 1.5)
        out[..., 5] = 1 - np.exp(-(np.exp(-flip(rho, 0) * 0.8) * emit).sum(0))
    out[..., 6] = (seen * gas.u).sum(0) / safe * motion
    out[..., 7] = (seen * gas.v).sum(0) / safe * motion
    return out
