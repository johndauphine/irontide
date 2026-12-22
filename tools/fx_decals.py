"""Model bullet holes, scorch marks and blood as height fields and write the decal textures.

    python3 tools/fx_decals.py

Writes public/assets/fx/decals_color.webp (sRGB colour), decals_mask.webp (opacity, height, bare metal)
and decals_normal.webp, all as a grid of 5 x 4 tiles, plus decals.json with the tile list.
Height 0.5 is the wall. Lower is carved in and higher stands out.
"""
from __future__ import annotations

import json
import logging
from pathlib import Path

import numpy as np
from PIL import Image

LOG = logging.getLogger("fx_decals")
OUT = Path(__file__).resolve().parent.parent / "public/assets/fx"
N, TILE, COLUMNS = 512, 256, 5
Y, X = np.meshgrid(np.linspace(1, -1, N), np.linspace(-1, 1, N), indexing="ij")
R, A = np.hypot(X, Y), np.arctan2(Y, X)


def smooth(a: float, b: float, x: np.ndarray) -> np.ndarray:
    """Smooth ramp from 0 at a to 1 at b. Works with a > b too."""
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def fbm(seed: int, slope: float, low: float, high: float = 1e9, stretch: float = 1) -> np.ndarray:
    """Tileable noise with unit deviation. `stretch` > 1 draws it out along Y."""
    rng = np.random.default_rng(seed)
    fy, fx = np.fft.fftfreq(N, 1 / N)[:, None] * stretch, np.fft.rfftfreq(N, 1 / N)[None]
    k = np.hypot(fx, fy)
    spec = np.fft.rfft2(rng.standard_normal((N, N))) * np.where((k >= low) & (k <= high), np.maximum(k, 1) ** -(slope + 1), 0)
    out = np.fft.irfft2(spec, s=(N, N))
    return out / out.std()


def blur(f: np.ndarray, sigma: float) -> np.ndarray:
    """Gaussian blur, sigma in pixels."""
    fy, fx = np.fft.fftfreq(N)[:, None], np.fft.rfftfreq(N)[None]
    return np.fft.irfft2(np.fft.rfft2(f) * np.exp(-2 * (np.pi * sigma) ** 2 * (fx ** 2 + fy ** 2)), s=(N, N))


def facets(seed: int, count: int, jitter: float = .06) -> tuple[np.ndarray, np.ndarray]:
    """Voronoi cells with slightly bent borders: a random value and a random tilt height per cell."""
    rng = np.random.default_rng(seed)
    p = rng.uniform(-1.05, 1.05, (count, 2))
    px, py = X + jitter * fbm(seed + 1, 1.5, 3) * .5, Y + jitter * fbm(seed + 2, 1.5, 3) * .5
    d = np.stack([(px - a) ** 2 + (py - b) ** 2 for a, b in p])
    cell = d.argmin(0)
    tilt = rng.normal(size=(count, 2))[cell]
    return rng.uniform(0, 1, count)[cell], tilt[..., 0] * (px - p[cell, 0]) + tilt[..., 1] * (py - p[cell, 1])


def colour(*rgb: float) -> np.ndarray:
    """An sRGB colour that broadcasts over the tile."""
    return np.array(rgb, float)[None, None]


def crater(seed: int, rim: float, bore: float, depth: float, fresh, deep, dust, rough: float = 1, dust_amount: float = .55,
           cells: int = 90) -> tuple:
    """Brittle material: a ragged cone of broken facets around the bore, with powder around it."""
    value, tilt = facets(seed, cells)
    wobble = 1 + .16 * fbm(seed + 3, 1.2, 1, 9)[N // 2, ((A / np.pi + 1) * .5 * (N - 1)).astype(int)] + .30 * (value - .5)
    edge = rim * wobble
    inside = smooth(1.03, .93, R / edge)
    cone = np.clip(1 - R / edge, 0, 1)
    height = -inside * depth * (.16 + .84 * cone ** .8) * (1 + .5 * (value - .5)) + inside * tilt * .10 * rough + inside * fbm(seed + 5, 1.3, 8) * .006 * rough
    hole = smooth(bore * 1.25, bore * .8, R + .012 * fbm(seed + 6, 1.4, 4))
    height -= hole * depth * 1.6
    grain = fbm(seed + 7, .7, 14)
    shade = 1 + .10 * (value - .5) * 2 + .07 * grain - .22 * blur(inside * (value > .6), 3) * (value > .6)
    base = colour(*fresh) * shade[..., None]
    base = base * (1 - hole[..., None]) + colour(*deep) * hole[..., None]
    halo = np.clip(smooth(rim * 2.3, rim * .9, R + .10 * fbm(seed + 8, 1.6, 2)) * (.55 + .3 * fbm(seed + 9, 1.2, 5)), 0, 1) * dust_amount
    alpha = np.maximum(inside, halo)
    base = np.where(inside[..., None] > .5, base, colour(*dust) * (1 + .06 * grain)[..., None])
    # Short hairline cracks leave the rim.
    rng = np.random.default_rng(seed + 11)
    for _ in range(int(rng.integers(3, 6))):
        a = rng.uniform(-np.pi, np.pi)
        turn = np.angle(np.exp(1j * (A - a - .22 * (R - rim) * fbm(seed + 12, 2, 2))))
        line = np.exp(-(turn * R / .006) ** 2) * smooth(.85, .97, R / edge) * smooth(rim * rng.uniform(1.4, 2.1), rim * 1.1, R)
        height -= line * .025; alpha = np.maximum(alpha, line * .85); base = base * (1 - .75 * line[..., None])
    return base, alpha, height, np.zeros_like(R)


def metal(seed: int) -> tuple:
    """A punched hole: bent-in dish, torn bright lip, paint flaked off around it."""
    lip = .17 * (1 + .10 * fbm(seed, 1.2, 1, 6)[0, ((A / np.pi + 1) * .5 * (N - 1)).astype(int)])
    hole = smooth(lip * 1.06, lip * .9, R)
    dish = -.10 * np.exp(-(np.maximum(R - lip, 0) / .16) ** 1.4)
    rim = np.exp(-((R - lip * 1.18) / .028) ** 2) * (.75 + .3 * fbm(seed + 1, 1, 6))
    height = dish + .055 * rim - hole * .45 + .004 * fbm(seed + 2, 1, 12)
    value, _ = facets(seed + 3, 170, .05)
    flake = smooth(1.05, .95, R / (lip * (1.75 + 1.3 * (value - .4))))
    steel = colour(.66, .65, .63) * (1 + .10 * fbm(seed + 4, .8, 10))[..., None]
    soot = np.exp(-(R / .42) ** 2) * (.55 + .2 * fbm(seed + 5, 1.5, 3))
    base = np.where((flake > .5)[..., None], steel, colour(.10, .095, .09))
    base = base * (1 - hole[..., None]) + .012 * hole[..., None]
    alpha = np.maximum.reduce([flake, hole, np.clip(soot * .75, 0, 1)])
    return base, alpha, height, flake * (1 - hole)


def wood(seed: int) -> tuple:
    """Fibres torn along the grain (Y), pale inside, with raised splinters."""
    fibre = fbm(seed, .5, 14, 1e9, 14)
    # Each fibre breaks at its own height, which gives the ragged ends above and below.
    ends = fbm(seed + 1, .35, 7)
    up, down = ends[60, :][None], ends[300, :][None]
    reach = np.where(Y > 0, .42 + .20 * up, .36 + .20 * down) * np.exp(-(X / .21) ** 2)
    torn = smooth(1.05, .90, np.abs(Y) / np.maximum(reach, .03)) * smooth(.30, .24, np.abs(X + .03 * ends))
    bore = smooth(.115, .085, np.hypot(X, Y * .8) + .010 * fibre)
    height = -torn * (.10 + .05 * fibre) - bore * .34 + smooth(.2, .9, torn) * smooth(.98, .7, torn) * .12
    base = colour(.72, .55, .35) * (1 + .16 * fibre)[..., None] * (1 - .35 * smooth(.5, 1, np.exp(-(R / .2) ** 2)))[..., None]
    base = base * (1 - bore[..., None]) + colour(.035, .025, .018) * bore[..., None]
    crack = np.exp(-((X + .02 * fbm(seed + 3, 2, 2)) / .007) ** 2) * smooth(.95, .3, np.abs(Y))
    height -= crack * .05
    base = base * (1 - .8 * (crack * (1 - torn))[..., None])
    return base, np.maximum(torn, crack * .8), height, np.zeros_like(R)


def glass(seed: int) -> tuple:
    """Star of cracks with crushed white glass at the centre."""
    rng = np.random.default_rng(seed)
    bent = A + .10 * fbm(seed, 2, 2) * R
    line = np.zeros_like(R)
    spokes = np.sort(rng.uniform(-np.pi, np.pi, 19))
    for a in spokes:
        off = np.abs(np.angle(np.exp(1j * (bent - a)))) * R
        line = np.maximum(line, np.exp(-(off / .0055) ** 1.5) * smooth(rng.uniform(.45, 1.0), .2, R))
    sector = np.searchsorted(spokes, bent)
    for ring in (.17, .27, .42, .62):
        r = ring * (1 + .16 * rng.normal(size=20)[sector])
        line = np.maximum(line, np.exp(-(np.abs(R - r) / .005) ** 1.5) * (rng.random(20)[sector] < .68))
    crush = smooth(.20, .06, R + .03 * fbm(seed + 1, 1, 5))
    hole = smooth(.075, .055, R + .01 * fbm(seed + 2, 1, 4))
    facet = rng.normal(size=(20,))[sector]
    alpha = np.clip(line * .8 + crush * (.8 + .15 * fbm(seed + 3, .5, 20)) + .05 * smooth(.9, .3, R) * (facet > .4), 0, 1)
    base = colour(.78, .84, .84) * (1 + .15 * fbm(seed + 4, .5, 20))[..., None] * (1 - hole[..., None]) + .02 * hole[..., None]
    return base, np.maximum(alpha, hole), -.03 * line + .02 * crush * fbm(seed + 5, .5, 14) - .4 * hole, np.zeros_like(R)


def soil(seed: int) -> tuple:
    """Shallow scoop with a loose wall of crumbs."""
    lumps = fbm(seed, .9, 7)
    scoop = smooth(.42, .1, R + .05 * fbm(seed + 1, 1.4, 3))
    bank = np.exp(-((R - .47) / .13) ** 2) * np.clip(.6 + .6 * lumps, 0, 2)
    base = colour(.25, .195, .14) * (1 + .22 * lumps)[..., None] * (1 - .45 * scoop[..., None])
    alpha = np.clip(smooth(.86, .36, R + .10 * fbm(seed + 2, 1.2, 4)) * (1.05 + .22 * lumps), 0, 1)
    return base, alpha, -.17 * scoop + .07 * bank + .012 * lumps, np.zeros_like(R)


def fabric(seed: int) -> tuple:
    """Small burnt hole with frayed threads."""
    fray = .13 * (1 + .25 * np.sin(A * 23) * (fbm(seed, .5, 6) * .5) + .15 * fbm(seed + 1, 1, 4))
    hole = smooth(fray * 1.08, fray * .9, R)
    singe = np.clip(np.exp(-(R / .24) ** 2) * (.8 + .2 * fbm(seed + 2, 1, 6)), 0, 1)
    base = colour(.055, .045, .04) * (1 - .7 * hole[..., None])
    return base, np.maximum(hole, singe * .7), -.25 * hole + .03 * np.exp(-((R - fray * 1.2) / .03) ** 2), np.zeros_like(R)


def scorch(seed: int) -> tuple:
    """Soot thrown outward in streaks, with ash and grit left near the middle."""
    # Noise in polar space gives rays. It is blended with plain noise near the centre, where rays pinch.
    column, row = ((A / np.pi + 1) * .5 * (N - 1)).astype(int), np.clip(R * 60, 0, N - 1).astype(int)
    rays = blur(fbm(seed, .55, 9, 90, 2)[row, column], 1.6)
    patch = fbm(seed + 1, 1.6, 2)
    reach = R / (.70 + .085 * rays * smooth(.1, .5, R) + .09 * patch)
    soot = np.clip(1.25 * np.exp(-(reach * 1.3) ** 1.9), 0, 1)
    grit = fbm(seed + 2, .4, 30)
    ash = smooth(.45, .05, R + .1 * patch) * np.clip(.35 + .35 * fbm(seed + 3, 1.2, 6), 0, 1)
    base = colour(.055, .048, .042) * (1 + .25 * grit)[..., None] * (1 - ash[..., None]) + colour(.23, .21, .19) * ash[..., None]
    specks = (fbm(seed + 4, .3, 40) > 2.35) * smooth(1.0, .5, R)
    alpha = np.clip(soot * (.86 + .10 * grit + .10 * patch) + blur(specks.astype(float), .8) * .8, 0, 1) * smooth(1.0, .9, R)
    return base, alpha, -.03 * np.exp(-(R / .25) ** 2) + .006 * grit * soot, np.zeros_like(R)


def blood(seed: int) -> tuple:
    """Impact spatter: a wet middle, stretched drops flung outward and a fine mist."""
    rng = np.random.default_rng(seed)
    film = np.zeros_like(R)
    lead = rng.uniform(-np.pi, np.pi)
    for _ in range(420):
        far = rng.beta(1.3, 2.4) * .92
        a = lead + rng.normal(0, 1.1)
        size = rng.lognormal(-4.55, .62) * (1.35 - far)
        cx, cy = far * np.cos(a), far * np.sin(a)
        along, across = (X - cx) * np.cos(a) + (Y - cy) * np.sin(a), -(X - cx) * np.sin(a) + (Y - cy) * np.cos(a)
        long = 1 + 2.2 * far
        film = np.maximum(film, np.clip(1.25 - np.sqrt((along / long) ** 2 + across ** 2) / size, 0, 1))
    middle = np.clip(1.6 - R / (.17 * (1 + .30 * fbm(seed + 1, 1.3, 2))), 0, 1)
    film = np.maximum(film, middle)
    mist = (fbm(seed + 2, .1, 60) > 2.2) * smooth(.8, .1, R) * .8
    alpha = np.clip(smooth(.12, .42, film) * (.88 + .1 * film) + blur(mist.astype(float), .7), 0, 1)
    base = colour(.27, .018, .014) * (1.05 - .55 * smooth(.3, 1, film))[..., None]
    return base, alpha, .045 * np.sqrt(np.clip(film, 0, 1)), np.zeros_like(R)


def tiles() -> list[tuple[str, tuple]]:
    """Every decal as (surface, layers), in atlas order. A surface with several tiles picks one at random."""
    concrete = dict(fresh=(.66, .64, .60), deep=(.05, .047, .043), dust=(.74, .72, .68))
    return [
        *(("concrete", crater(s, rim, .075, .20, **concrete)) for s, rim in ((1, .40), (31, .33))),
        *(("metal", metal(s)) for s in (61, 81)),
        *(("wood", wood(s)) for s in (101, 121)),
        *(("brick", crater(s, rim, .08, .23, (.63, .35, .26), (.06, .035, .028), (.68, .46, .38), 1.2)) for s, rim in ((141, .43), (161, .36))),
        *(("plaster", crater(s, rim, .085, .14, (.80, .77, .71), (.07, .06, .05), (.88, .86, .82), .55, .5, 46)) for s, rim in ((181, .50), (201, .42))),
        *(("glass", glass(s)) for s in (221, 241)),
        ("dirt", soil(261)),
        ("asphalt", crater(281, .36, .07, .17, (.36, .355, .35), (.03, .03, .03), (.50, .49, .47), 1.7, .4, 170)),
        ("fabric", fabric(301)),
        *(("scorch", scorch(s)) for s in (321, 341)),
        *(("blood", blood(s)) for s in (361, 381, 401)),
    ]


def main() -> None:
    """Build the grids and write them."""
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    items = tiles()
    rows = -(-len(items) // COLUMNS)
    sheets = {k: np.zeros((rows * TILE, COLUMNS * TILE, 3)) for k in ("color", "mask", "normal")}
    border = smooth(1.0, .95, np.maximum(np.abs(X), np.abs(Y)))
    names: dict[str, list[int]] = {}
    for index, (name, (base, alpha, height, bare)) in enumerate(items):
        # Light reaches the bottom of a hole less than its rim.
        sunk = np.clip(blur(height, 9) - height, 0, 1)
        base = np.clip(base, 0, 1) * np.exp(-sunk * 9 - np.clip(-height - .06, 0, 1) * 2.4)[..., None]
        gy, gx = np.gradient(height, 2 / N)
        normal = np.stack([-gx, gy, np.full_like(gx, .75)], -1)
        normal /= np.linalg.norm(normal, axis=-1, keepdims=True)
        parts = {"color": base, "mask": np.stack([alpha * border, .5 + height, bare], -1), "normal": normal * .5 + .5}
        top, left = index // COLUMNS * TILE, index % COLUMNS * TILE
        for key, value in parts.items():
            pixels = np.clip(value, 0, 1).reshape(TILE, N // TILE, TILE, N // TILE, 3).mean((1, 3))
            sheets[key][top:top + TILE, left:left + TILE] = pixels
        names.setdefault(name, []).append(index)
    OUT.mkdir(parents=True, exist_ok=True)
    for key, sheet in sheets.items():
        path = OUT / f"decals_{key}.webp"
        Image.fromarray((sheet * 255 + .5).astype(np.uint8)).save(path, quality=90, method=6)
        LOG.info("%s %.0f kB", path.name, path.stat().st_size / 1024)
    (OUT / "decals.json").write_text(json.dumps({"tile": TILE, "columns": COLUMNS, "count": len(items), "surfaces": names}))


if __name__ == "__main__":
    main()
