"""Modellers for buildings, containers, steelwork, ground and the harbour skyline."""
from __future__ import annotations

import math

import numpy as np

import level_kit as kit
from level_mesh import (FOLIAGE, GLASS, PLAIN, TWO_TONE, Chunk, beam, box, corrugated, make, merge, paint, panel, place, profile, quad, rotation, tube)

RNG = np.random.default_rng(11)


def srgb(r, g, b) -> tuple:
    """Tint that gives this sRGB colour on the neutral paint and plaster layers (tone 0.72, 0.48 linear)."""
    return tuple(min(1.0, ((c + 0.055) / 1.055) ** 2.4 / 0.48) for c in (r, g, b))


STEEL, DARK, YELLOW, GALV = srgb(.36, .38, .38), srgb(.16, .17, .18), srgb(.72, .55, .13), srgb(.52, .53, .53)
PAINTS = dict(rust=srgb(.50, .25, .17), blue=srgb(.18, .32, .47), green=srgb(.24, .37, .29), red=srgb(.55, .17, .14), white=srgb(.70, .69, .65), yellow=srgb(.74, .56, .20), teal=srgb(.18, .42, .43), orange=srgb(.70, .36, .14))

# ---------------------------------------------------------------- facades

F, A = "modular_factory_facade", "modular_urban_apartments_facade"
# code: (wall module, fitting modules, dado module)
FACTORY = {
    "p": ("wall_standard_standard_01", (), "dado_standard_standard_01"), "w": ("wall_window_centered_large_02", ("window_centered_large_02",), "dado_standard_standard_01"),
    "W": ("wall_window_centered_large_01", ("window_centered_large_01",), "dado_standard_standard_01"), "m": ("wall_window_centered_large_04", ("window_centered_large_04",), "dado_standard_standard_01"),
    "c": ("wall_window_centered_medium_02", ("window_centered_medium_02",), "dado_standard_standard_01"), "s": ("wall_window_centered_double_02", ("window_centered_double_02",), "dado_standard_standard_01"),
    "S": ("wall_standard_standard_01", (), "dado_standard_standard_01"), "d": ("wall_door_recessed_small_01", ("door_recessed_small_01",), "dado_door_recessed_small_01"),
    "D": ("wall_door_centered_large_01", ("door_centered_large_01",), "dado_door_centered_large_01"), "O": ("wall_door_centered_large_01", (), "dado_door_centered_large_01"),
    "T": ("wall_window_tall_large_01", ("window_tall_large_01",), "dado_standard_standard_01"), "U": ("wall_window_tall_large_02", ("window_tall_large_02",), None), "V": ("wall_window_tall_large_04", ("window_tall_large_04",), None),
    "G": ("wall_door_garage_centered_01", ("door_garage_centered_01",), "dado_garage_centered_01"), "q": ("wall_door_garage_centered_01", (), "dado_garage_centered_01"),
}
APARTMENT = {
    "p": ("wall_standard_standard_01", (), "dado_standard_standard_01"), "s": ("wall_standard_standard_01", (), "dado_standard_standard_01"), "S": ("wall_standard_standard_01", (), "dado_standard_standard_01"),
    "w": ("wall_window_centered_large_02", ("window_centered_large_02",), None), "W": ("wall_window_centered_large_02", ("window_centered_large_02",), "dado_standard_standard_01"),
    "b": ("wall_window_centered_double_02", ("window_centered_double_02",), None), "d": ("wall_window_centered_small_02", ("window_centered_small_02",), None), "c": ("wall_window_centered_small_03", ("window_centered_small_03",), None),
    "D": ("wall_door_centered_large_01", ("door_centered_large_01",), "dado_door_centered_large_01"), "e": ("wall_door_centered_small_01", ("door_centered_small_01",), "dado_door_centered_small_01"),
}


def module(name: str, which: str, tint, damage: float, coat=None, coarse=False) -> list[Chunk]:
    """Kit module as chunks in kit space. `coat` is the tint of a peeling coat of paint over the brick."""
    out = []
    for p in kit.facade(which, coarse)[name]:
        m = p.material.replace(which + "_", ""); layer, under, color, flag, hurt = "brick", None, (1, 1, 1), PLAIN, 0.0
        if "glass" in m:
            layer, flag = ("windows" if which == F else "objects"), GLASS
        elif which == F:
            layer = {"trim_01": "trim", "windows": "windows", "garage": "garage", "brick": "brick", "brick_doors": "doors"}[m]
            if layer == "brick" and coat: layer, color, under, hurt = "plaster", coat, "brick", damage   # old paint on brick
            elif layer == "brick": color, under, hurt = tint, "concrete", damage
            elif layer == "trim": color = tuple(0.5 + 0.5 * t for t in tint)
            elif layer == "windows": color = (0.82, 0.84, 0.80)
        else:
            layer = {"objects": "objects", "trim_01": "trim_a", "trim_02": "trim_b", "plaster": "plaster"}[m]
            if layer == "plaster": color, under, hurt = tint, "rubble", damage
            elif layer == "trim_a": color = tint
        c = make(p.pos, p.nor, p.uv, p.tri, layer, under, color, hurt, flag); out.append(c)
        if flag == GLASS: glazing(c, p.pos[:, 0] / 3 + 1, p.pos[:, 1] / 3)
    return out


def glazing(c: Chunk, u, v) -> Chunk:
    """Store the place in a 3 x 3 m bay (0..1) and a random number of the window where other surfaces keep their tint."""
    c.color[:, 0], c.color[:, 1], c.color[:, 2], c.color[:, 3] = 2 * np.clip(u, 0, 1) ** 2, 2 * np.clip(v, 0, 1) ** 2, 0, (int(RNG.integers(1, 255)) / 255) ** 2; c.flag[:] = GLASS
    return c


def boards() -> list[Chunk]:
    """Planks nailed over a window of the kit, in kit space."""
    out = []; y = .50
    while y < 2.05:
        h = float(RNG.uniform(.13, .20)); t = float(RNG.uniform(.55, .95)); a, b = -2.62 + RNG.normal(0, .05), -.38 + RNG.normal(0, .05)
        if RNG.random() > .16: out.append(place(place(box(a + 1.5, b + 1.5, -h / 2, h / 2, 0, .028, "planks", tint=(t, t * .92, t * .83)), roll=float(RNG.normal(0, 1.6))), -1.5, y + h / 2, .10 + float(RNG.uniform(0, .02))))
        y += h + float(RNG.uniform(.01, .05))
    return out


def facade(f) -> Chunk:
    """One facade row from the layout, as a single chunk with one lightmap chart."""
    which, codes = (F, FACTORY) if f.kit == "factory" else (A, APARTMENT); parts = []; bays = max(len(r) for r in f.rows)
    for level, row in enumerate(f.rows):
        for i, code in enumerate(row):
            if code in ".gy": continue          # empty bay, or the second half of a gate
            damage = float(np.clip(RNG.normal(0.34 if level == 0 else 0.24, 0.12), 0.05, 0.75)) * (1.0 if which == A else 0.55)
            wall, fittings, dado = codes[code]; names = [wall, *fittings] + ([dado] if level == 0 and dado and f.style != "inner" else [])
            if f.style == "hall": names = [n for n in names if not n.startswith("door_")]
            if f.style == "inner": names = [n for n in names if not n.startswith(("door_", "window_"))]
            if f.style == "annex" and code == "G": names = [n for n in names if not n.startswith("door_")]
            for name in names:
                for c in module(name, which, f.tint, damage if not f.coat else float(RNG.uniform(.42, .8)) - .12 * level, f.coat, level >= 2 or f.style == "rear" and level >= 1):
                    if f.style == "hall" and c.flag[0] == GLASS and code in "TUV": continue   # the hall windows get separate see-through glass
                    if f.style == "inner" and which == F: paint(c, "plaster", "brick", f.tint, damage + 0.12, TWO_TONE)
                    parts.append(place(c, -3.0 * i, 3.0 * level, 0))
            if f.style not in ("inner", "hall") and code in "wWbs" and fittings and RNG.random() < (.10 if level else .16): parts += [place(c, -3.0 * i, 3.0 * level, 0) for c in boards()]
        if f.style != "inner":
            trim = "cornice_standard_standard_01" if which == A else "cornice01_standard_standard_01" if level == 0 else None
            if trim and level < len(f.rows) - 1:
                for i, code in enumerate(row):
                    if code != ".": parts += [place(c, -3.0 * i, 3.0 * (level + 1) - 0.1, 0) for c in module(trim, which, f.tint, 0, None, level >= 1)]
    if f.crown and f.style != "inner":
        for i in range(bays): parts += [place(c, -3.0 * i, 3.0 * len(f.rows) - 0.02, 0) for c in module("crown_standard_standard_01", which, f.tint, 0, None, True)]
        # Parapet above the crown closes the wall towards the roof.
        parts.append(box(-3.0 * bays, 0, 3.0 * len(f.rows), 3.0 * len(f.rows) + (0.75 if which == A else 0.9), -0.28, 0.0, "plaster" if which == A else "brick", skip="y", tint=f.tint, under="rubble" if which == A else None, damage=0.25))
        parts.append(box(-3.0 * bays - 0.02, 0.02, 3.0 * len(f.rows) + (0.73 if which == A else 0.88), 3.0 * len(f.rows) + (0.8 if which == A else 0.96), -0.34, 0.07, "concrete", tint=(.8, .78, .74)))
    whole = merge(parts, light=("front", f.yaw), density=2.5 if f.far else 9.0 if f.style not in ("rear",) else 6.0, name=f"facade {f.style} {f.x:g} {f.z:g}")
    return place(whole, f.x, f.y, f.z, f.yaw)


# ---------------------------------------------------------------- container

def container(item) -> list[Chunk]:
    """Shipping container: corrugated skin, frame, corner castings, doors with locking bars."""
    length, w, h = (6.06 if item.size == 20 else 12.19), 2.44, 2.59; tint = PAINTS[item.color]; tint = tuple(t * float(RNG.uniform(0.86, 1.08)) for t in tint); hurt = float(RNG.uniform(0.10, 0.30) if item.color in ("white", "yellow") else RNG.uniform(0.16, 0.46))
    skin = dict(under="rust", tint=tuple(min(t, 1) for t in tint), damage=hurt); parts = []; hx, hz = length / 2, w / 2
    for s in (1, -1):
        parts.append(place(corrugated(length - 0.3, h - 0.27, **skin), 0, 0.15, s * (hz - 0.03), 0 if s > 0 else 180))
        parts += [box(-hx + .16, hx - .16, 0.0, 0.16, s * hz - (0.06 if s > 0 else 0), s * hz + (0 if s > 0 else 0.06), "paint", **skin), box(-hx + .16, hx - .16, h - 0.13, h - 0.02, s * hz - (0.06 if s > 0 else 0), s * hz + (0 if s > 0 else 0.06), "paint", **skin)]
        # Fork pockets: dark recesses in the bottom rail.
        for x in ((-1.03, 1.03) if item.size == 20 else (-1.5, 1.5)): parts.append(box(x - 0.18, x + 0.18, 0.02, 0.135, s * (hz + 0.001) - 0.002, s * (hz + 0.001) + 0.002, "paint", tint=(.02, .02, .02)))
    parts.append(place(corrugated(length - 0.3, w - 0.1, 0.42, 0.02, **skin), 0, h - 0.03, hz - 0.05, 0, -90))
    for x in (-hx, hx):
        for z in (-hz, hz):
            x0, z0 = (x, z) if x < 0 else (x - .16, z), None; a = x if x < 0 else x - 0.16; b = z if z < 0 else z - 0.14
            parts.append(box(a, a + .16, .1, h - .1, b, b + .14, "paint", skip="yY", bevel=0.012, **skin))
            for y in (0.0, h - 0.118): parts.append(box(a - .004, a + .178 - (.0 if x < 0 else .014), y, y + .12, b - .004, b + .158 - (0 if z < 0 else .014), "paint", under="rust", tint=tuple(t * .62 for t in skin["tint"]), damage=0.75))
        for y0, y1 in ((0.0, 0.14), (h - 0.14, h - 0.02)): parts.append(box(min(x, x - math.copysign(.1, x)), max(x, x - math.copysign(.1, x)), y0, y1, -hz + .13, hz - .13, "paint", **skin))
    opened = {"": (), "one": (1,), "both": (1, -1)}[item.open]
    if -1 not in opened: parts.append(place(corrugated(w - 0.28, h - 0.26, 0.26, **skin), -hx + 0.05, 0.13, 0, -90))
    def leaf() -> Chunk:
        """Door leaf: hinge at x = 0, runs to +X, faces +Z."""
        d = w / 2 - 0.14; bits = [place(corrugated(d, h - 0.3, 0.55, 0.03, **skin), d / 2, 0, 0.0), box(0, d, 0, h - 0.3, -0.055, -0.035, "paint", **skin)]
        for y in (0.12, 0.85, 1.55, 2.12): bits.append(box(-0.03, 0.09, y, y + 0.1, -0.02, 0.018, "paint", under="rust", tint=DARK, damage=.8))
        for x in (d * 0.30, d * 0.78):
            bits.append(tube([(x, -0.04, 0.035), (x, h - 0.26, 0.035)], 0.017, 7, tint=GALV, under="rust", damage=.45))
            for y in (0.05, 0.75, 1.45, 2.15): bits.append(box(x - .045, x + .045, y, y + .06, 0, .06, "paint", under="rust", tint=GALV, damage=.55))
            bits.append(beam((x, 0.98, .06), (x + .34, 0.94, .06), .012, .045, "paint", tint=GALV, damage=.4, under="rust")); bits.append(box(x + .2, x + .32, .86, 1.03, .0, .05, "paint", tint=GALV, under="rust", damage=.6))
        bits += [box(-0.012, 0.0, 0, h - .3, -0.03, 0.012, "paint", tint=(.02, .02, .02)), box(d - 0.004, d + 0.014, 0, h - .3, -0.03, 0.012, "paint", tint=(.02, .02, .02))]
        return merge(bits)
    shell, doors, lining = parts, [], []; ends = [1] if -1 not in opened else [1, -1]
    for e in ends:
        swing = 0 if e not in opened else 1
        for s in (1, -1):
            door = leaf()
            if s < 0:    # mirrored leaf
                door.pos[:, 0] *= -1; door.nor[:, 0] *= -1; door.tri = door.tri[:, ::-1]
            angle = 90 if not swing else (90 + s * -float(RNG.uniform(150, 172)))
            # Local +Z becomes +X of the container; hinges sit at the corner posts.
            (doors if swing else parts).append(place(place(door, 0, 0.14, 0, angle), hx - 0.03 + (0.05 if swing else 0), 0, s * (hz - 0.13) if not swing else s * (hz - 0.02)) if e > 0 else place(place(place(door, 0, .14, 0, angle), hx - .03 + (.05 if swing else 0), 0, s * (hz - .02)), 0, 0, 0, 180))
    if opened:
        inner = dict(under="rust", tint=tuple(t * .55 + .16 for t in skin["tint"]), damage=.5)
        for s in (1, -1): lining.append(place(corrugated(length - .3, h - .3, **inner), 0, .15, s * (hz - 0.085), 180 if s > 0 else 0))
        lining += [box(-hx + .02, hx - .02, h - .24, h - .05, min(s * (hz - .05), s * (hz - .15)), max(s * (hz - .05), s * (hz - .15)), "paint", skip="xX", **inner) for s in (1, -1)]
        lining += [place(corrugated(length - .3, w - .2, .42, .02, **inner), 0, h - .07, -hz + .1, 0, 90), box(-hx + .02, hx - .02, .02, .13, -hz + .08, hz - .08, "planks", skip="y", tint=(.8, .74, .66))]
        if -1 not in opened: lining.append(place(corrugated(w - .28, h - .3, .26, **inner), -hx + .1, .15, 0, 90))
    # Inside and outside face the same ways, so they need separate light charts. Open doors use the probes.
    out = []
    for group, light in ((shell, ("box", item.yaw)), (lining, ("box", item.yaw)), (doors, None)):
        if group: out.append(place(merge(group, light=light, density=2.0 if item.far else 6.0 if item.y > .1 else 9.0, name=f"container {item.x:g} {item.z:g} {item.y:g}"), item.x, item.y, item.z, item.yaw))
    return out


# ---------------------------------------------------------------- hall and annex

def hall_shell(x0, x1, z0, z1, eave, ridge) -> list[Chunk]:
    out = []; mid = (z0 + z1) / 2; half = (z1 - z0) / 2 + 0.35; slope = math.hypot(half, ridge - eave); white, green = srgb(.70, .69, .63), srgb(.34, .43, .37)
    # Inside faces with the same openings as the kit walls outside.
    from level_layout import Facade
    for f in (Facade("factory", x0, z1 - .4, 180, ["TTqgTTTTTTTTqg", "UUUUUUUUUUUUUU", "VVVVVVVVVVVVVV"], style="inner"), Facade("factory", x0 + .4, z0, 90, ["wpqgpw", "wUUUUw", "wVVVVw"], style="inner"), Facade("factory", x1 - .4, z1, -90, ["wpqgpw", "wUUUUw", "wVVVVw"], style="inner")):
        f.tint = white; f.crown = False; c = facade(f); c.density = 8; c.name = f"hall inside {f.yaw}"; out.append(c)
    # North wall towards the annex, with the corridor, the loading room, the roof door and high lights.
    holes = [(x - x0, y - x0, 0, 2.7) for x, y in ((-5.7, -3.3), (9.5, 14.5))] + [(3.6 - x0, 5.4 - x0, 3.0, 5.35)]
    out.append(panel((x0, 0, z0 + .2), (1, 0, 0), (0, 1, 0), x1 - x0, eave, holes, .4, "plaster", light=("front", 0), density=8, name="hall north")); paint(out[-1], "plaster", "brick", white, .38, TWO_TONE)
    # Gable ends, seen from both sides.
    for x, s in ((x0, -1), (x1, 1)):
        for k, layer in ((0.0, "brick"), (-s * .4, "plaster")):
            n = s if k == 0 else -s; p = [(x + k, eave - .1, z0 - .1), (x + k, eave - .1, z1 + .1), (x + k, ridge, mid)]; p = p if n < 0 else p[::-1]
            pos = np.array(p); out.append(make(pos, np.tile([n, 0, 0], (3, 1)), np.stack([pos[:, 2] * n, -pos[:, 1]], 1) / 3, [[0, 1, 2]], layer, "rubble", (.86, .78, .74) if k == 0 else white, .2, light=("front", 90 * n), density=5))
    # Roof: corrugated sheets with skylight strips on the sunny side and a few on the other one.
    for s in (1, -1):
        z_eave, up = mid + s * half, np.array([0, ridge - eave, -s * half]) / slope; u = np.array([1.0, 0, 0]) if s > 0 else np.array([-1.0, 0, 0]); start = x0 - .3 if s > 0 else x1 + .3; width = x1 - x0 + .6
        lights = [(a, a + 2.0, slope * .30, slope * .78) for a in (np.arange(2.6, width - 2, 6.0) if s > 0 else np.arange(5.6, width - 2, 12.0))]; normal = np.cross(u, up); origin = np.array([start, eave + .02, z_eave])
        for k, face in ((0.0, 1), (-.09, -1)):
            o = origin + normal * k
            c = panel(o, u, up, width, slope, lights, 0, "corrugated") if face > 0 else panel(o + u * width, -u, up, width, slope, [(width - b, width - a, c0, c1) for a, b, c0, c1 in lights], 0, "corrugated")
            c.uv = c.uv[:, ::1]; out.append(paint(c, "corrugated", "rust", (.62, .64, .64) if face > 0 else (.5, .5, .48), .42 if face > 0 else .3, light=("plane", tuple(normal * face)), density=3 if face > 0 else 5, name=f"hall roof {s} {face}"))
        for a, b, c0, c1 in lights:
            for v in np.linspace(c0, c1, 5): out.append(beam(origin + u * a + up * v, origin + u * b + up * v, .05, .1, tint=STEEL, damage=.4, under="rust"))
            for q in np.linspace(a, b, 3): out.append(beam(origin + u * q + up * c0, origin + u * q + up * c1, .05, .1, tint=STEEL, damage=.4, under="rust"))
        out.append(tube([origin + normal * .02 + up * -.05 + [0, -.05, 0], origin + u * width + normal * .02 + [0, -.1, 0]], .09, 8, tint=GALV, under="rust", damage=.35))
    out.append(box(x0 - .35, x1 + .35, ridge + .02, ridge + .1, mid - .3, mid + .3, "corrugated", tint=(.6, .6, .6)))
    steel = dict(under="rust", tint=srgb(.33, .40, .38), damage=.42)
    # Trusses, purlins, columns with their base plates, crane beams on brackets.
    for x in range(int(x0) + 6, int(x1), 6):
        a, b, top = (x, eave - .35, z0 + .25), (x, eave - .35, z1 - .45), (x, ridge - .3, mid); parts = [profile(a, b, .16, .2, **steel), beam((x, eave - .1, z0 + .2), top, .14, .14, **steel), beam((x, eave - .1, z1 - .4), top, .14, .14, **steel), beam((x, eave - .35, mid), top, .09, .09, **steel)]
        for t in (.25, .5, .75):
            for s in (-1, 1):
                z = mid + s * (half - .4) * (1 - t); y = eave - .1 + (ridge - .2 - eave) * t; parts += [beam((x, eave - .3, z), (x, y, z), .07, .07, **steel), beam((x, eave - .3, mid + s * (half - .4) * (1 - t + .25)), (x, y, z), .06, .06, **steel)]
        parts += [profile((x, 0, mid + .15), (x, eave - .4, mid + .15), .26, .26, .022, up=(0, 0, 1), **steel), box(x - .24, x + .24, 0, .03, mid - .09, mid + .39, "paint", **steel)]
        # Hazard band on the column foot.
        parts.append(box(x - .137, x + .137, .55, 1.0, mid + .013, mid + .287, "paint", under="rust", tint=YELLOW, damage=.45, skip="yY"))
        for z, s in ((z0 + .25, 1), (z1 - .45, -1)): parts += [profile((x, 0, z), (x, eave - .4, z), .2, .2, .02, up=(0, 0, 1), **steel), beam((x, 6.15, z), (x, 6.15, z + s * .7), .16, .3, **steel)]
        out.append(merge(parts, shadow=True, name="truss"))
    for t in (.15, .4, .65, .9):
        for s in (-1, 1): z = mid + s * half * (1 - t); y = eave + (ridge - eave) * t - .14; out.append(beam((x0 + .4, y, z), (x1 - .4, y, z), .08, .14, **steel))
    for z in (z0 + .95, z1 - 1.15): out.append(profile((x0 + .4, 6.5, z), (x1 - .4, 6.5, z), .22, .42, .028, **steel))
    # Conduits and a pipe run along the walls.
    for y, r in ((4.6, .05), (4.42, .035), (5.3, .09)): out.append(tube([(x0 + .5, y, z1 - .62), (x1 - .5, y, z1 - .62)], r, 8, tint=GALV if r < .06 else srgb(.40, .22, .16), under="rust", damage=.3))
    return out


def annex_shell(x0, x1, z0, z1, y) -> list[Chunk]:
    """Roof, parapets and the two interiors that link the street with the hall."""
    white, out = srgb(.66, .64, .57), []; roof = quad([(x0, y, z1), (x1, y, z1), (x1, y, z0), (x0, y, z0)], "asphalt_fine", tile=4.3, under="bitumen", damage=.45, light=("plane", (0, 1, 0)), density=9, name="annex roof", tint=(.36, .355, .36)); out.append(roof)
    for a, b, tint in ((x0, 3.4, (.80, .74, .68)), (5.6, x1, (.80, .74, .68))): out.append(paint(box(a, b, y, y + .9, z1 - .05, z1, "brick", skip="zxXYy"), None, density=8, light=("box",)))
    def room(a, b, za, zb, h, street_hole, hall_hole):
        inner = dict(light=("box",), density=8)
        room_parts = [panel((a, 0, zb), (0, 0, -1), (0, 1, 0), zb - za, h, (), 0, "plaster"), panel((b, 0, za), (0, 0, 1), (0, 1, 0), zb - za, h, (), 0, "plaster"),
                      panel((b, 0, zb), (-1, 0, 0), (0, 1, 0), b - a, h, [(b - hall_hole[1], b - hall_hole[0], 0, h)], 0, "plaster"), panel((a, 0, za), (1, 0, 0), (0, 1, 0), b - a, h, [(street_hole[0] - a, street_hole[1] - a, 0, 2.62)], 0, "plaster"),
                      quad([(a, h, za), (b, h, za), (b, h, zb), (a, h, zb)], "concrete")]
        room_parts = [r for r in room_parts if r]; c = merge(room_parts, **inner, name="room"); paint(c, None, "rubble", white, .42, TWO_TONE); out.append(c)
    room(-5.7, -3.3, -13.65, -8.2, 2.7, (-5.4, -3.6), (-5.7, -3.3)); room(6.0, 15.0, -13.65, -8.2, 2.7, (7.34, 10.66), (9.5, 14.5))
    for x in (7.5, 10.5, 13.5): out.append(profile((x, 2.58, -13.6), (x, 2.58, -8.3), .16, .22, .02, tint=STEEL, under="rust", damage=.4))
    # Lining of the outside openings.
    for a, b, h in ((7.34, 10.66, 2.74), (-5.4, -3.6, 2.33)): out += [box(a - .1, a, 0, h, -13.98, -13.6, "concrete", skip="yY"), box(b, b + .1, 0, h, -13.98, -13.6, "concrete", skip="yY"), box(a - .1, b + .1, h, h + .1, -13.98, -13.6, "concrete")]
    return out


def lined_gates() -> list[Chunk]:
    """Steel frames and rolled-up shutters in the open hall gates."""
    out = []
    for x, z, yaw in ((21, 9.8, 0), (-9, 9.8, 0), (-17.8, 1, -90), (23.8, 1, 90)):
        parts = [box(s * 1.66 - .07, s * 1.66 + .07, 0, 2.75, -.24, .16, "paint", under="rust", tint=YELLOW if abs(yaw) else STEEL, damage=.55) for s in (-1, 1)] + [box(-1.73, 1.73, 2.68, 2.8, -.24, .16, "paint", under="rust", tint=STEEL, damage=.5), tube([(-1.75, 2.98, -.42), (1.75, 2.98, -.42)], .23, 12, "garage", caps=True)]
        parts.append(box(-1.6, 1.6, 2.42, 2.7, -.05, -.02, "garage", tile=3)); parts[-1].uv[:, 1] = parts[-1].uv[:, 1] * .4 + .55
        out.append(place(merge(parts, name="gate frame"), x, 0, z, yaw))
    return out


def rail(points, height=1.05, posts=1.5, tint=YELLOW, damage=.45) -> Chunk:
    """Hand rail with mid rail, toe board and posts along a poly-line."""
    parts, p = [], [np.asarray(q, "f8") for q in points]; kw = dict(under="rust", tint=tint, damage=damage)
    for a, b in zip(p, p[1:]):
        up = np.array([0, 1.0, 0]); parts += [tube([a + up * height, b + up * height], .022, 7, **kw), tube([a + up * height * .55, b + up * height * .55], .016, 6, **kw)]
        if abs(a[1] - b[1]) < .01: parts.append(beam(a + up * .06, b + up * .06, .006, .12, **kw))
        n = max(1, round(np.linalg.norm(b - a) / posts)); parts += [tube([a + (b - a) * k / n, a + (b - a) * k / n + up * height], .02, 6, **kw) for k in range(n + 1)]
    return merge(parts, name="rail")


def ladder(bottom, top, normal) -> list[Chunk]:
    """Fixed steel ladder that the player can climb, with grab rails above its top."""
    b, t, n = np.asarray(bottom, "f8"), np.asarray(top, "f8"), np.asarray(normal, "f8"); side = np.cross([0, 1.0, 0], n) * .24; kw = dict(tint=YELLOW, under="rust", damage=.5); up = np.array([0, 1.0, 0]); parts = []
    for s in (-1, 1): parts.append(tube([b + side * s, t + side * s + up * .85, t + side * s + up * 1.0 - n * .12, t + side * s + up * 1.0 - n * .42, t + side * s + up * .85 - n * .52, t + side * s - n * .52], .021, 7, **kw))
    for k in range(int((t[1] - b[1]) / .3)): parts.append(tube([b - side + up * (.3 * k + .25), b + side + up * (.3 * k + .25)], .014, 6, tint=GALV, under="rust", damage=.5))
    for y in np.arange(.5, t[1] - b[1], 1.2): parts += [beam(b + side * s + up * y, b + side * s + up * y - n * .18, .035, .012, **kw) for s in (-1, 1)]
    return [merge(parts, name="ladder")]


def stairs(x0, z0, x1, z1, y, w, landing) -> list[Chunk]:
    """Steel stairs with open treads between two points, with rails and a landing."""
    a, b = np.array([x0, 0, z0], "f8"), np.array([x1, y, z1], "f8"); run = b - a; flat = np.array([run[0], 0, run[2]]); flat /= np.linalg.norm(flat); side = np.cross(flat, [0, 1, 0]); steps = round(y / .19); steel = dict(under="rust", tint=STEEL, damage=.45); parts = []
    for s in (-1, 1): parts.append(beam(a + side * s * w / 2 + [0, .02, 0], b + side * s * w / 2 + [0, -.1, 0], .05, .24, **steel))
    for k in range(1, steps + 1):
        c = a + run * (k - .5) / steps; c[1] = y * k / steps - .02; parts.append(beam(c - side * (w / 2 - .03), c + side * (w / 2 - .03), .27, .035, "tread", up=(0, 1, 0), tint=(.9, .85, .8)))
    out = [merge(parts, name="stairs")]
    for s in (-1, 1): out.append(rail([a + side * s * w / 2 + flat * .1, b + side * s * w / 2]))
    if landing:
        lx0, lx1, lz0, lz1 = landing; out.append(merge([box(lx0, lx1, y - .06, y - .005, lz0, lz1, "tread"), *[beam((q[0], y - .14, q[1]), (q[2], y - .14, q[3]), .08, .18, **steel) for q in ((lx0, lz0, lx1, lz0), (lx0, lz1, lx1, lz1), (lx0, lz0, lx0, lz1), (lx1, lz0, lx1, lz1))],
                                                        *[beam((px, 0, pz), (px, y - .1, pz), .1, .1, **steel) for px in (lx0 + .06, lx1 - .06) for pz in (lz0 + .06, lz1 - .06)]], name="landing"))
    return out


def deck(x0, x1, z0, z1, y, posts=(), brace=True) -> list[Chunk]:
    """Grating floor on a beam frame."""
    steel = dict(under="rust", tint=STEEL, damage=.45); parts = [box(x0, x1, y - .06, y - .005, z0, z1, "tread")]
    for z in (z0 + .05, z1 - .05): parts.append(profile((x0, y - .18, z), (x1, y - .18, z), .1, .24, .015, **steel))
    for x in np.arange(x0 + .1, x1, 2.0): parts.append(beam((x, y - .14, z0), (x, y - .14, z1), .06, .14, **steel))
    for x, z in posts:
        parts += [profile((x, 0, z), (x, y - .2, z), .14, .14, .015, up=(0, 0, 1), **steel), box(x - .14, x + .14, 0, .02, z - .14, z + .14, "paint", **steel)]
        if brace: parts += [beam((x, y - .9, z), (x + .7, y - .25, z), .05, .05, **steel), beam((x, y - .9, z), (x - .7, y - .25, z), .05, .05, **steel)]
    return [merge(parts, name="deck")]


def mezzanine(x0, x1, z0, z1, y) -> list[Chunk]:
    out = deck(x0, x1, z0, z1, y, [(x, z1 - .1) for x in range(-15, 24, 6)]); out.append(paint(quad([(x0, y - .05, z0), (x1, y - .05, z0), (x1, y - .05, z1), (x0, y - .05, z1)], "tread"), light=("plane", (0, -1, 0)), density=4))
    return out + [rail([(-13.5, y, z1 - .02), (2.5, y, z1 - .02)]), rail([(3.5, y, z1 - .02), (22.5, y, z1 - .02)]), rail([(-17.5, y, z1), (-15.2, y, z1), (-15.2, y, z1 + 1.33), (-13.55, y, z1 + 1.33)]), rail([(22.6, y, z1 + 1.33), (23.5, y, z1 + 1.33)]), *deck(-15.2, -13.5, -5.4, -4.05, y, [(-15.1, -4.15), (-13.6, -4.15)], False)]


def bridge(x0, x1, z0, z1, y) -> list[Chunk]:
    return [*deck(x0, x1, z0, z1, y, [(-22, z0 + .1), (-22, z1 - .1)]), rail([(x0, y, z0 + .03), (x1, y, z0 + .03)]), rail([(x0, y, z1 - .03), (x1, y, z1 - .03)])]


def roof(x0, x1, z0, z1, y, finish="tar", walk=False) -> list[Chunk]:
    return [quad([(x0, y, z1), (x1, y, z1), (x1, y, z0), (x0, y, z0)], "asphalt_fine", tile=4.3, under="bitumen", tint=(.36, .355, .36), damage=.42, light=("plane", (0, 1, 0)), density=9 if walk else 3, name="roof")]


def yardwall(x0, z0, x1, z1, h) -> list[Chunk]:
    """Precast concrete wall: posts, slabs and coping, slightly out of line."""
    a, b = np.array([x0, 0, z0], "f8"), np.array([x1, 0, z1], "f8"); n = round(np.linalg.norm(b - a) / 2.4); parts = []
    for k in range(n):
        p, q = a + (b - a) * k / n, a + (b - a) * (k + 1) / n; tilt = float(RNG.uniform(-.03, .03)); tone = float(RNG.uniform(.82, 1.02))
        for j in range(3): parts.append(place(box(-.05 + tilt * j, .05 + tilt * j, j * h / 3 + .01, (j + 1) * h / 3, 0, 2.3, "concrete", tint=(tone, tone * .98, tone * .94), under="rust" if j == 0 else None, damage=.2 if j == 0 else 0, bevel=.015), p[0] - .1, 0, p[2] + .05))
        parts.append(box(p[0] - .2, p[0] + .04, 0, h + .12, p[2] - .11, p[2] + .11, "concrete_wall", bevel=.02))
    parts.append(box(x0 - .22, x0 + .08, h, h + .08, z0, z1, "concrete", bevel=.02, tint=(.9, .88, .84)))
    return [merge(parts, light=("front", 90), density=9, name="yard wall")]


def dock(x0, x1, z0, z1, h, ramp) -> list[Chunk]:
    """Loading dock with a steel edge, rubber bumpers and a ramp."""
    body = box(x0, x1, 0, h, z0, z1, "concrete", skip="yzx", tint=(.96, .94, .9), bevel=0); wedge = [quad([(x0 - ramp, 0, z1), (x0, 0, z1), (x0, h, z1), (x0 - ramp, 0.0, z1)], "concrete"), quad([(x0 - ramp, 0, z1), (x0, h, z1), (x0, h, z0), (x0 - ramp, 0, z0)], "concrete")]
    out = [merge([body, *wedge], light=("box",), density=12, name="dock"), box(x0, x1 + .02, h - .12, h + .006, z1 - .1, z1 + .02, "paint", under="rust", tint=YELLOW, damage=.62), box(x1 - .1, x1 + .02, h - .12, h + .006, z0, z1, "paint", under="rust", tint=YELLOW, damage=.62)]
    for x in (4.2, 5.4, 9.2, 10.4): out.append(box(x - .13, x + .13, .3, .75, z1, z1 + .12, "paint", tint=(.02, .02, .022), bevel=.03))
    out.append(rail([(x1 - .05, h, z0 + .1), (x1 - .05, h, z1 - .15)])); return out


def pavement(x0, x1, z0, z1, curb_z, y=.12) -> list[Chunk]:
    """Raised side walk with separate curb stones along `curb_z`."""
    s = 1 if curb_z > (z0 + z1) / 2 else -1; edge = curb_z - s * .16; a, b = (z0, edge) if s > 0 else (edge, z1); n = round((x1 - x0) / 7); xs = np.linspace(x0, x1, n + 1); parts = [quad([(p, y, b), (q, y, b), (q, y, a), (p, y, a)], "pavement", under="gravel", damage=.22) for p, q in zip(xs, xs[1:])]
    # Edge of the slab, or the sky would show under it where a curb stone has sunk.
    parts += [quad([(p, y - .1, edge), (q, y - .1, edge), (q, y, edge), (p, y, edge)][::s], "pavement", tint=(.45, .42, .4)) for p, q in zip(xs, xs[1:])]
    x = x0
    while x < x1 - .01:
        n = min(1.0, x1 - x); d, t = float(RNG.uniform(-.012, .006)), float(RNG.uniform(.78, 1.05)); parts.append(box(x + .004, x + n - .004, -.1, y + d, min(edge, curb_z), max(edge, curb_z), "concrete", skip="y" + ("z" if s > 0 else "Z"), tint=(t, t * .98, t * .95), bevel=.02)); x += n
    return [merge(parts, light=("plane", (0, 1, 0)), density=12, name="pavement")]


def awning(x, z, width, depth=1.7, y=2.75, colors=((.62, .20, .16), (.80, .76, .66)), yaw=0) -> list[Chunk]:
    """Striped fabric awning with a scalloped front and two arms."""
    n = max(4, round(width / .3)); step = width / n; parts = []
    for i in range(n):
        a, b = -width / 2 + i * step, -width / 2 + (i + 1) * step; tint = srgb(*colors[i % 2]); sag = .03 * math.sin(i * 1.7); y1 = y - depth * .34
        front = [(a, y1 + sag, depth), (b, y1 + sag, depth), (b, y, 0), (a, y, 0)]; drop = [(a, y1 - .22, depth + .01), (b, y1 - .22, depth + .01), (b, y1 + sag, depth), (a, y1 + sag, depth)]
        for q in (front, drop): parts += [quad(q, "tarp", tint=tint), quad([(px, py - .008, pz) for px, py, pz in q[::-1]], "tarp", tint=tuple(t * .8 for t in tint))]
    for s in (-1, 1): parts.append(tube([(s * (width / 2 - .05), y - .75, .02), (s * (width / 2 - .05), y - depth * .34 - .02, depth - .03)], .014, 6, tint=STEEL))
    return [place(merge(parts, name="awning"), x, 0, z, yaw)]


def stall(x, z, yaw=0, colors=((.20, .36, .40), (.78, .74, .64))) -> list[Chunk]:
    """Market stall: trestle table with a frame and a sagging canvas roof."""
    parts = []; wood = dict(tint=(.95, .86, .74))
    for i in range(7): parts.append(box(-1.2, 1.2, .86, .9, -.55 + i * .16, -.41 + i * .16, "planks", tile=1.2, **wood))
    for sx in (-1.05, 1.05):
        for sz in (-.45, .48): parts += [beam((sx, 0, sz), (sx, .86, sz), .07, .07, "planks", **wood)]
        parts += [beam((sx, .3, -.45), (sx, .3, .48), .05, .09, "planks", **wood)]
        for sz in (-.75, .85): parts.append(tube([(sx * 1.2, 0, sz), (sx * 1.2, 2.35 if sz > 0 else 2.6, sz)], .02, 6, tint=GALV, under="rust", damage=.4))
    n = 10
    for i in range(n):
        a, b = -1.4 + i * .28, -1.4 + (i + 1) * .28; tint = srgb(*colors[i % 2])
        for j in range(4):
            za, zb = -.85 + j * .45, -.85 + (j + 1) * .45; f = lambda px, pz: 2.62 - (pz + .85) * .14 - .10 * math.sin((pz + .85) / 1.8 * math.pi) * (1 - (px / 1.6) ** 2)
            q = [(a, f(a, zb), zb), (b, f(b, zb), zb), (b, f(b, za), za), (a, f(a, za), za)]; parts += [quad(q, "tarp", tint=tint), quad([(p[0], p[1] - .008, p[2]) for p in q[::-1]], "tarp", tint=tuple(t * .8 for t in tint))]
        parts.append(quad([(a, f(a, .95) - .2, .96), (b, f(b, .95) - .2, .96), (b, f(b, .95), .95), (a, f(a, .95), .95)], "tarp", tint=tint))
    return [place(merge(parts, name="stall"), x, .12, z, yaw)]  # stands on the side walk


def pallet() -> Chunk:
    """Euro pallet, origin at the bottom centre."""
    parts = []; t = lambda: dict(tint=(lambda k: (k, k * .93, k * .85))(float(RNG.uniform(.75, 1.15))))
    for z in (-.36, 0, .36):
        parts.append(box(-.6, .6, 0, .022, z - .05, z + .05, "planks", **t())); parts += [box(x - .07, x + .07, .022, .1, z - .05, z + .05, "planks", **t()) for x in (-.52, 0, .52)]
    for x in (-.52, 0, .52): parts.append(box(x - .07, x + .07, .1, .122, -.4, .4, "planks", **t()))
    for z in (-.34, -.17, 0, .17, .34): parts.append(box(-.6, .6, .122, .144, z - .06, z + .06, "planks", **t()))
    return merge(parts, name="pallet")


def rubble(n=26, spread=1.1, layer="rubble") -> Chunk:
    """Heap of broken bricks and concrete lumps."""
    parts = []
    for i in range(n):
        r = spread * math.sqrt(RNG.random()); a = RNG.random() * 6.28; big = RNG.random() < .22; s = RNG.uniform(.1, .26) if big else RNG.uniform(.05, .12); kind = "concrete" if big else "brick"; high = max(0, .32 * (1 - r / spread)) * RNG.random()
        c = box(-s, s, -s * .4, s * .4, -s * .5, s * .5, kind, tint=(lambda k: (k, k * .95, k * .9))(float(RNG.uniform(.6, 1.05))))
        c.pos += RNG.normal(0, s * .10, 3) * (np.abs(c.pos) > s * .3); parts.append(place(c, r * math.cos(a), high + s * .3, r * math.sin(a), float(RNG.uniform(0, 360)), float(RNG.uniform(-30, 30)), float(RNG.uniform(-30, 30))))
    return merge(parts, name="rubble")


def plank_pile(n=7) -> Chunk:
    parts = [place(box(-1.1, 1.1, 0, .03, -.08, .08, "planks", tint=(lambda k: (k, k * .93, k * .86))(float(RNG.uniform(.7, 1.1)))), float(RNG.uniform(-.2, .2)), .032 * i, float(RNG.uniform(-.25, .25)), float(RNG.uniform(-14, 14)), 0, float(RNG.uniform(-1.5, 1.5))) for i in range(n)]
    return merge(parts, name="planks")


def sandbag() -> Chunk:
    """Filled sack, slightly flattened."""
    pos, uv, tri = [], [], []; w, h = 10, 7
    for j in range(h + 1):
        for i in range(w + 1):
            a, b = i / w * 2 * math.pi, (j / h - .5) * math.pi; f = lambda t, e: math.copysign(abs(t) ** e, t); pos.append((.31 * f(math.cos(b), .55) * f(math.cos(a), .6), .085 * f(math.sin(b), .7) + .085, .17 * f(math.cos(b), .55) * f(math.sin(a), .75))); uv.append((i / w, j / h * .5))
    for j in range(h):
        for i in range(w): a = j * (w + 1) + i; tri += [[a, a + w + 1, a + w + 2], [a, a + w + 2, a + 1]]
    pos = np.array(pos); nor = pos - [0, .085, 0]; nor = nor * [1, 5, 1.8]; nor /= np.maximum(np.linalg.norm(nor, axis=1, keepdims=True), 1e-6)
    return make(pos, nor, uv, tri, "tarp", tint=srgb(.55, .47, .34), name="sandbag")


# ---------------------------------------------------------------- outside the map

def gantry_crane(x, z, yaw=0, reach=26, tint=(.62, .30, .16)) -> list[Chunk]:
    """Ship-to-shore crane: portal legs, boom with ties, machine house and cab."""
    p = []; c = dict(under="rust", tint=srgb(*tint), damage=.35)
    for sx in (-7, 7):
        for sz in (0, 12): p.append(beam((sx, 0, sz), (sx * .82, 24, sz), .9, .9, **c)); p.append(box(sx - 1.4, sx + 1.4, 0, 1.0, sz - .5, sz + .5, "paint", tint=DARK))
        p += [beam((sx * .93, 9, 0), (sx * .93, 9, 12), .7, .8, **c), beam((sx * .93, 9, 0), (sx * .84, 23, 12), .4, .4, **c), beam((sx * .82, 24, 0), (0, 38, 5), .55, .55, **c)]
    p += [beam((-6, 24, z0), (6, 24, z0), .8, 1.0, **c) for z0 in (0, 12)]
    for sx in (-1.8, 1.8):
        p.append(beam((sx, 25, -14), (sx, 25, reach + 12), .5, 1.4, **c)); p += [beam((sx, 38, 5), (sx, 25.7, k), .16, .16, **c) for k in (-12, reach - 4, reach + 10)]
    p += [beam((-1.8, 25, k), (1.8, 25, k), .25, .5, **c) for k in range(-13, reach + 12, 4)]
    p += [box(-2.6, 2.6, 25.8, 29, -11, -4, "corrugated", tint=(.8, .8, .78)), box(-1.1, 1.1, 21.6, 24, 14, 16.4, "paint", tint=srgb(.7, .7, .66)), box(-1.0, 1.0, 22.2, 23.6, 16.41, 16.45, "windows", flag=GLASS)]
    p += [tube([(s, 24, 15), (s, 12, 15)], .05, 4, tint=DARK) for s in (-.8, .8)] + [box(-1.3, 1.3, 11.6, 12, 12.0, 18, "paint", tint=YELLOW)]
    return [place(merge(p, name="crane"), x, 0, z, yaw)]


def silo(x, z, r, h, tint=(.72, .70, .64)) -> list[Chunk]:
    body = tube([(0, 0, 0), (0, h, 0)], r, 20, "concrete", tint=srgb(*tint)); rings = [tube([(0, y, 0), (0, y + .25, 0)], r + .06, 20, "paint", tint=STEEL, under="rust", damage=.5) for y in np.arange(3, h, 4)]
    cone = tube([(0, h, 0), (0, h + .1, 0)], r, 20, "corrugated", caps=True); parts = [body, *rings, cone, box(-1.2, 1.2, h, h + 2.4, -1.2, 1.2, "corrugated"), beam((r * .9, h + 1.4, 0), (r + 5, h + 1.4, 0), .8, .8, tint=STEEL)]
    ladder = [beam((-.25, 0, r + .3), (-.25, h, r + .3), .05), beam((.25, 0, r + .3), (.25, h, r + .3), .05)]
    return [place(merge(parts + ladder, name="silo"), x, 0, z)]


def chimney(x, z, h=34, r=1.7) -> list[Chunk]:
    n = 8; ring = [tube([(0, h * k / n, 0), (0, h * (k + 1) / n, 0)], r * (1 - .045 * k), 16, "brick", tint=(.85, .72, .66)) for k in range(n)]
    return [place(merge([*ring, tube([(0, h - .9, 0), (0, h, 0)], r * .74, 16, "concrete"), *[tube([(0, y, 0), (0, y + .16, 0)], r * (1 - .045 * y / h * n) + .05, 16, tint=DARK) for y in np.arange(3, h, 3.4)]], name="chimney"), x, 0, z)]


def ship(x, z, yaw=0) -> list[Chunk]:
    """Container feeder at the quay: hull, deck load and bridge."""
    n = 14; L, W = 92, 15; pts = []
    for i in range(n + 1):
        t = i / n; wide = W / 2 * min(1, (1 - max(0, (t - .78) / .22) ** 1.8)) if t > .78 else W / 2; pts.append((-L / 2 + L * t, wide))
    p = []; hull, red = srgb(.16, .22, .30), srgb(.42, .14, .11)
    for (xa, wa), (xb, wb) in zip(pts, pts[1:]):
        for s in (1, -1):
            for y0, y1, tint in ((-3, .4, red), (.4, 7.5, hull)):
                f = 1 if y0 > 0 else .97; q = [(xa, y0, s * wa * f), (xb, y0, s * wb * f), (xb, y1, s * wb), (xa, y1, s * wa)]; p.append(quad(q if s > 0 else q[::-1], "paint", tile=9, under="rust", tint=tint, damage=.36))
        p.append(quad([(xa, 7.0, wa), (xb, 7.0, wb), (xb, 7.0, -wb), (xa, 7.0, -wa)], "paint", tint=srgb(.36, .22, .18)))
    p.append(quad([(-L / 2, -3, -W / 2), (-L / 2, -3, W / 2), (-L / 2, 7.5, W / 2), (-L / 2, 7.5, -W / 2)], "paint", tint=hull)); white = srgb(.74, .73, .68); keys = list(PAINTS)
    for k in range(5): p.append(box(-41 + k * .2, -31, 7 + 2.7 * k, 9.7 + 2.7 * k, -W / 2 + 1 + k * .3, W / 2 - 1 - k * .3, "paint", under="rust", tint=white, damage=.2)); p.append(box(-30.99, -30.95, 8.1 + 2.7 * k, 9.2 + 2.7 * k, -W / 2 + 2, W / 2 - 2, "windows", flag=GLASS, tile=6))
    p += [box(-41, -30, 20.5, 23, -W / 2 - .5, W / 2 + .5, "paint", tint=white), box(-29.99, -29.95, 21.2, 22.6, -W / 2, W / 2, "windows", flag=GLASS, tile=6), box(-39, -36, 23, 28, -2, 2, "paint", tint=srgb(.55, .2, .14)), beam((-33, 23, 0), (-33, 29, 0), .3, tint=white)]
    for bay in range(5):
        for row in range(5):
            for tier in range(int(RNG.integers(1, 5))): xb = -27 + bay * 12.6; zb = -5.2 + row * 2.6; p.append(box(xb, xb + 12.2, 7.2 + tier * 2.6, 9.75 + tier * 2.6, zb, zb + 2.44, "paint", tile=3, under="rust", tint=PAINTS[keys[int(RNG.integers(0, len(keys)))]], damage=.36, skip="y"))
    return [place(merge(p, name="ship", density=1.0), x, 0, z, yaw)]


def block(x0, x1, z0, z1, h, layer="brick", tint=(.8, .74, .7), faces="xXzZ") -> list[Chunk]:
    """Building outside the map: framed windows between pilasters, string courses, a cornice, and a busy roof line."""
    pale = tuple(.35 + .6 * t for t in tint); trim = dict(tint=pale, under="rubble", damage=.12); p = [box(x0, x1, 0, h, z0, z1, layer, skip="y", under="rubble", tint=tint, damage=.3)]
    for grow, y, high in ((.22, h - .55, .16), (.34, h - .39, .14), (.10, h - .25, .95)): p.append(box(x0 - grow, x1 + grow, y, y + high, z0 - grow, z1 + grow, "concrete" if grow > .1 else layer, tint=pale if grow > .1 else tint))
    p.append(box(x0 - .16, x1 + .16, h + .70, h + .80, z0 - .16, z1 + .16, "concrete", tint=pale))
    floors = np.arange(1.1, h - 2.3, 3.3)
    for f in faces:
        yaw = dict(x=-90, X=90, z=180, Z=0)[f]; width = (z1 - z0) if f in "xX" else (x1 - x0); origin = dict(x=(x0, z0), X=(x1, z1), z=(x1, z0), Z=(x0, z1))[f]; n = max(2, int(width // 3.1)); step = width / n; q = []
        for y in floors: q.append(box(0, width, y - .42, y - .28, 0, .10, "concrete", skip="xXz", **trim))
        for i in range(0, n + 1, 3): q.append(box(max(0, i * step - .22), min(width, i * step + .22), 0, h - .55, 0, .13, layer, skip="yYz", tint=tuple(.9 * t for t in tint)))
        for i in range(n):
            a = (i + .5) * step
            for y in floors:
                q += [box(a - .86, a - .74, y - .02, y + 1.72, 0, .09, "trim_b", skip="yz", tint=pale), box(a + .74, a + .86, y - .02, y + 1.72, 0, .09, "trim_b", skip="yz", tint=pale), box(a - .92, a + .92, y + 1.70, y + 1.92, 0, .16, "concrete", skip="z", tint=pale), box(a - .92, a + .92, y - .16, y - .02, 0, .18, "concrete", skip="z", tint=pale)]
                pane = quad([(a - .74, y - .02, .02), (a + .74, y - .02, .02), (a + .74, y + 1.72, .02), (a - .74, y + 1.72, .02)], "windows", tile=3); q.append(glazing(pane, (pane.pos[:, 0] - a) / 3 + .5, (pane.pos[:, 1] - y + .65) / 3))
                q += [box(a - .03, a + .03, y, y + 1.7, .02, .06, "trim_b", skip="yYz", tint=(.5, .48, .45)), box(a - .74, a + .74, y + .84, y + .90, .02, .06, "trim_b", skip="xXz", tint=(.5, .48, .45))]
        p.append(place(merge(q), origin[0], 0, origin[1], yaw))
    # Roof line: stair house, tanks on legs, chimneys with pots, vents, masts.
    at = lambda m=1.4: (float(RNG.uniform(x0 + m, x1 - m)), float(RNG.uniform(z0 + m, z1 - m))); steel = dict(tint=STEEL, under="rust", damage=.5)
    x, z = at(2.4); p += [box(x - 1.6, x + 1.6, h, h + 3.0, z - 1.3, z + 1.3, layer, tint=tint, skip="y"), box(x - 1.8, x + 1.8, h + 3.0, h + 3.16, z - 1.5, z + 1.5, "concrete", tint=pale)]
    for _ in range(2):
        x, z = at(1.8); r, high = float(RNG.uniform(.7, 1.2)), float(RNG.uniform(1.4, 2.2)); p += [tube([(x, h + 1.7, z), (x, h + 1.7 + high, z)], r, 12, "corrugated", caps=True, tint=(.66, .64, .60), under="rust", damage=.4)] + [beam((x + a * r * .7, h, z + b * r * .7), (x + a * r * .7, h + 1.75, z + b * r * .7), .12, **steel) for a in (-1, 1) for b in (-1, 1)]
    for _ in range(3): x, z = at(.8); y = h + float(RNG.uniform(1.6, 2.6)); p += [box(x - .5, x + .5, h, y, z - .35, z + .35, "brick", tint=(.75, .6, .52)), box(x - .58, x + .58, y, y + .12, z - .43, z + .43, "concrete", tint=pale)] + [tube([(x + a, y + .1, z), (x + a, y + .55, z)], .11, 8, "trim_a", tint=(.7, .4, .3)) for a in (-.28, .0, .28)]
    for _ in range(3): x, z = at(); y = h + float(RNG.uniform(3, 5.5)); p += [tube([(x, h, z), (x, y, z)], .035, 5, tint=STEEL)] + [beam((x - .5 + .06 * k, y - .3 * k - .1, z), (x + .5 - .06 * k, y - .3 * k - .1, z), .025, tint=STEEL) for k in range(4)]
    for _ in range(5): x, z = at(); s = float(RNG.uniform(.4, .9)); p.append(box(x - s, x + s, h, h + s * 1.4, z - s * .8, z + s * .8, "corrugated", tint=(.6, .6, .58), under="rust", damage=.3))
    return [merge(p, light=None, name="far block")]


def water_tower(x, z, y=0) -> list[Chunk]:
    p = [beam((sx * 1.9, y, sz * 1.9), (sx * 1.4, y + 9, sz * 1.4), .22, tint=STEEL, under="rust", damage=.5) for sx in (-1, 1) for sz in (-1, 1)] + [beam((-1.6 * a, y + k, -1.6 * b), (1.6 * a if b else -1.6, y + k + 3, 1.6 * b if b else 1.6), .08, tint=STEEL) for k in (1, 4) for a, b in ((1, 0), (0, 1))]
    p += [tube([(0, y + 9, 0), (0, y + 13, 0)], 2.4, 18, "planks", caps=True, tint=(.75, .66, .56)), *[tube([(0, k, 0), (0, k + .08, 0)], 2.44, 18, tint=DARK) for k in np.arange(y + 9.3, y + 13, .8)]]
    for i in range(18):
        a, b = 2 * math.pi * i / 18, 2 * math.pi * (i + 1) / 18; p.append(quad([(2.6 * math.cos(b), y + 13, 2.6 * math.sin(b)), (2.6 * math.cos(a), y + 13, 2.6 * math.sin(a)), (.05 * math.cos(a), y + 14.6, .05 * math.sin(a)), (.05 * math.cos(b), y + 14.6, .05 * math.sin(b))], "corrugated", tint=(.7, .6, .55), under="rust", damage=.5))
    return [place(merge(p, name="water tower"), x, 0, z)]


def cable(a, b, sag=.6, r=.012, n=14) -> Chunk:
    """Hanging wire."""
    a, b = np.asarray(a, "f8"), np.asarray(b, "f8"); t = np.linspace(0, 1, n)[:, None]; p = a + (b - a) * t; p[:, 1] -= sag * 4 * t[:, 0] * (1 - t[:, 0])
    return tube(p, r, 4, tint=(.02, .02, .022), name="cable", shadow=True)


def skyline() -> list[Chunk]:
    """Everything beyond the playable bounds."""
    out = [*gantry_crane(-30, 47, 0), *gantry_crane(18, 48, 0, tint=(.20, .34, .42)), *gantry_crane(66, 50, -8, tint=(.62, .30, .16)), *ship(8, 72, 0)]
    out += [*silo(58, 2, 4.2, 22), *silo(58, 11.5, 4.2, 22), *silo(67, 6.5, 4.2, 25), *chimney(-54, 2, 36), *chimney(43, -44, 40, 2.0), *water_tower(-31, 3, 9.1)]
    out += [*block(-80, -58, -36, -12, 16, tint=(.82, .70, .62), faces="XZ"), *block(-78, -56, 8, 30, 12, "concrete", (.8, .78, .72), "XZ"), *block(62, 84, -40, -14, 18, tint=(.78, .72, .66), faces="xZ"), *block(74, 96, 14, 40, 13, "concrete", (.84, .80, .72), "xzZ"),
            *block(-44, -16, -58, -46, 21, "concrete", (.86, .82, .76), "Z"), *block(-8, 20, -60, -47, 26, "brick", (.8, .68, .6), "Z"), *block(28, 56, -62, -50, 19, "concrete", (.78, .76, .72), "Z"), *block(-110, -88, -20, 16, 24, "concrete", (.7, .7, .7), "X"), *block(102, 124, -30, 10, 26, "concrete", (.72, .72, .72), "x")]
    # Quay: apron, edge beam with bollards, wall.
    out.append(merge([box(-110, 110, -3, -.12, 44.8, 46, "concrete", tint=(.8, .78, .74)), *[tube([(x, -.1, 45.4), (x, .45, 45.4)], .22, 10, caps=True, tint=DARK, under="rust", damage=.6) for x in range(-60, 61, 12)]], name="quay"))
    return out


def hall_glass(f) -> Chunk:
    """See-through panes of the tall hall windows. Some are missing."""
    out = []
    for level, row in enumerate(f.rows):
        for i, code in enumerate(row):
            if code not in "TUV" or RNG.random() < .22: continue
            for p in kit.facade(F)[FACTORY[code][1][0]]:
                if "glass" in p.material: out.append(place(make(p.pos, p.nor, p.uv, p.tri, "windows", tint=(float(RNG.uniform(.5, 1.0)),) * 3), -3.0 * i, 3.0 * level, 0))
    return place(merge(out, name="hall glass"), f.x, 0, f.z, f.yaw) if out else None


def pennants(a, b, sag) -> list[Chunk]:
    """String of small triangular flags."""
    a, b = np.asarray(a, "f8"), np.asarray(b, "f8"); n = int(np.linalg.norm(b - a) / .42); parts = [cable(a, b, sag, .006, 18)]; keys = [srgb(.62, .20, .16), srgb(.78, .74, .62), srgb(.18, .34, .44), srgb(.74, .56, .18)]; flat = (b - a) / np.linalg.norm(b - a)
    at = lambda t: a + (b - a) * t - np.array([0, sag * 4 * t * (1 - t), 0])
    for i in range(n):
        p, q = at((i + .15) / n), at((i + .85) / n); tip = (p + q) / 2 - [0, .3, 0] + np.cross(flat, [0, 1, 0]) * RNG.normal(0, .07); nor = np.cross(q - p, tip - p); nor /= np.linalg.norm(nor)
        for s, tri in ((1, [0, 1, 2]), (-1, [0, 2, 1])): parts.append(make([p, q, tip], np.tile(nor * s, (3, 1)), [[0, 0], [.2, 0], [.1, .2]], [tri], "tarp", tint=keys[i % 4]))
    return [merge(parts, name="pennants")]


def laundry(a, b) -> list[Chunk]:
    """Washing line with sheets and shirts."""
    a, b = np.asarray(a, "f8"), np.asarray(b, "f8"); d = b - a; size = np.linalg.norm(d); d = d / size; side = np.cross(d, [0, 1, 0]); parts = [cable(a, b, .18, .006, 10)]; x = .45; tones = [(.80, .79, .74), (.42, .50, .58), (.72, .62, .50), (.55, .28, .24), (.78, .78, .76), (.30, .36, .34)]
    while x < size - 1.1:
        w, h = float(RNG.uniform(.45, 1.0)), float(RNG.uniform(.55, 1.05)); tint = srgb(*tones[int(RNG.integers(0, 6))]); n = 5
        for i in range(n):
            f = lambda u, v: a + d * (x + u * w) + np.array([0, -.18 * 4 * ((x + u * w) / size) * (1 - (x + u * w) / size) - v * h, 0]) + side * (.05 * math.sin(u * 9 + x * 3) * v)
            for j in range(2):
                q = [f(i / n, (j + 1) / 2), f((i + 1) / n, (j + 1) / 2), f((i + 1) / n, j / 2), f(i / n, j / 2)]; parts += [quad(q, "tarp", tint=tint), quad(q[::-1], "tarp", tint=tint)]
        x += w + float(RNG.uniform(.06, .35))
    return [merge(parts, name="laundry")]


def pipebridge(x0, x1, z, y) -> list[Chunk]:
    """Light lattice girder that carries pipes over the court."""
    c = dict(under="rust", tint=STEEL, damage=.45); parts = [beam((x0, yy, z + s), (x1, yy, z + s), .09, .09, **c) for yy in (y, y + .75) for s in (-.55, .55)]; n = 7
    for i in range(n + 1):
        x = x0 + (x1 - x0) * i / n; parts += [beam((x, y, z - .55), (x, y, z + .55), .07, .07, **c), *[beam((x, y, z + s), (x, y + .75, z + s), .06, .06, **c) for s in (-.55, .55)]]
        if i < n: xx = x0 + (x1 - x0) * (i + 1) / n; parts += [beam((x, y if i % 2 else y + .75, z + s), (xx, y + .75 if i % 2 else y, z + s), .05, .05, **c) for s in (-.55, .55)]
    return [merge(parts, name="pipe bridge")]
