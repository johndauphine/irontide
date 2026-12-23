"""Props, plants, decals and cables: everything that makes the place look used.

Hand-placed clusters come first, because composition and cover need intent. Scatter fills the edges.
"""
from __future__ import annotations

import math

import numpy as np

import level_parts as parts
import level_props as own
import level_sets as sets
from level_layout import Layout, Solid

RNG = np.random.default_rng(23)
#: Props that we model ourselves with the tileable surfaces.
OWN = {
    "pallet": parts.pallet, "rubble_a": lambda: parts.rubble(24, .8), "rubble_b": lambda: parts.rubble(38, 1.35), "planks_a": lambda: parts.plank_pile(6), "planks_b": lambda: parts.plank_pile(11), "sandbag": parts.sandbag,
    **{f"block_{k}": (lambda k=k: [own.concrete_block(seed=k, h=1.05), own.concrete_block(seed=k, h=1.05, detail=.6), own.concrete_block(seed=k, h=1.05, detail=.4)]) for k in range(3)},
    **{f"car_{k}": (lambda k=k, c=c: [own.covered_car(parts.srgb(*c), k), own.covered_car(parts.srgb(*c), k, .6), own.covered_car(parts.srgb(*c), k, .3)]) for k, c in enumerate(((.40, .41, .37), (.26, .33, .40), (.47, .42, .32)))},
    **{f"bottles_{k}": (lambda k=k, c=c: [own.bottle_crate(parts.srgb(*c), True, k), own.bottle_crate(parts.srgb(*c), False, k)]) for k, c in enumerate(((.56, .10, .07), (.10, .24, .42), (.66, .48, .10)))},
    **{f"fruit_{k}": (lambda k=k: own.produce(k)) for k in ("orange", "apple", "cabbage")},
    "tote": own.tote, **{f"carton_{k}": (lambda k=k, s=s: own.carton(*s, seed=k)) for k, s in enumerate(((.39, .34, .52), (.46, .28, .40), (.34, .40, .44)))}, "shelving": own.shelving, "cone": own.cone, "barricade": own.barricade, "lid": own.manhole_lid,
}
OWN_SIZE = {"pallet": (1.2, .144, .8), "rubble_a": (1.4, .25, 1.4), "rubble_b": (2.4, .3, 2.4), "planks_a": (2.2, .2, .7), "planks_b": (2.2, .36, .7), "sandbag": (.62, .17, .34), **{f"block_{k}": (1.6, 1.05, .62) for k in range(3)}, **{f"car_{k}": (1.86, 1.42, 4.46) for k in range(3)},
            **{f"bottles_{k}": (.41, .285, .31) for k in range(3)}, **{f"fruit_{k}": (.55, .2, .38) for k in ("orange", "apple", "cabbage")}, "tote": (.46, .42, .63), "carton_0": (.39, .34, .52), "carton_1": (.46, .28, .40), "carton_2": (.34, .40, .44), "shelving": (2.35, 2.25, .7), "cone": (.36, .7, .36), "barricade": (1.5, 1.0, .5), "lid": (.8, .06, .8)}
OWN_SURFACE = {"rubble_b": "brick", "sandbag": "dirt", **{f"block_{k}": "concrete" for k in range(3)}, **{f"car_{k}": "metal" for k in range(3)}, "shelving": "metal", "lid": "metal"}
#: Library props whose simplified form does not survive a close look, and what stands in for them.
SWAP = {"barrier": [f"block_{k}" for k in range(3)], "car": [f"car_{k}" for k in range(3)], "crate_plastic_red": ["bottles_0", "bottles_2"], "crate_plastic_pink": ["bottles_1"], "tote_blue": ["tote"], "shelf_wide": ["shelving"], "cardboard": [f"carton_{k}" for k in range(3)]}
SW = .12  # side walk height


def place_set(lay: Layout, name: str, x: float, z: float, yaw: float = 0, y: float = 0.0, **options) -> None:
    """Put a set piece of level_sets into the layout, with its collision."""
    lay.part("set", name=name, x=x, y=y, z=z, yaw=yaw, **options); c, s = math.cos(math.radians(yaw)), math.sin(math.radians(yaw))
    for bx, by, bz, w, h, d, surface in sets.SETS[name][1]: lay.solids.append(Solid(x + bx * c + bz * s, y + by, z - bx * s + bz * c, w, h, d, yaw, surface))


def _set_pieces(lay: Layout) -> None:
    """Large things that give every space its own shape. They fill the widest gaps in the cover."""
    put = lambda *a, **k: place_set(lay, *a, **k); p = lay.prop; tarp = lambda r, g, b: parts.srgb(r, g, b)
    # Yard.
    put("trailer", 4.3, 16.7, -90); put("scaffold", -32.4, 7.06, 0); put("skip", -41.6, 25.0, 78, tint=tarp(.20, .33, .42)); put("cargo", -8.5, 17.7, 82, seed=1); put("cargo", 42.9, 26.6, 92, seed=2, tint=tarp(.24, .33, .42)); put("cargo", -36.6, 10.0, 4, seed=5, tint=tarp(.44, .40, .30))
    put("pipes", -31.9, 22.7, 1); put("pipes", 15.3, 23.0, -2, rows=3); put("drum", 31.4, 21.0, 20); put("drum", 32.7, 22.7, 102); put("drum", -3.7, 22.3, 32); put("roof_sign", -36, 6.3, 0, 9.15)
    put("tank", 26.8, 12.3, 5); put("tank", 28.15, 12.45, -7); put("tank", 26.8, 12.3, 11, 1.19, fill=.3); put("tank", -23.2, 10.1, 12); put("tank", -24.6, 10.0, 3); put("heap", 34.6, 20.0, 0, seed=9, r=1.6, h=.7)
    # Market Street.
    put("scaffold", -14.5, -24.93, 0, SW, net=tarp(.24, .36, .44)); put("skip", -20.2, -21.2, 5); put("heap", -14.9, -21.4, 0, seed=4); put("heap", 13.0, -21.2, 0, seed=7, r=2.1, h=1.0); put("gabion", .4, -18.0, 90); put("gabion", 3.0, -21.5, 2)
    put("cargo", -40.4, -19.4, 96, seed=4); put("drum", 34.6, -17.0, 20); put("drum", -28.6, -18.4, 70); put("gabion", 40.3, -21.0, 90, n=1)
    # Alleys and court.
    put("skip", -23.4, -7.4, 86, tint=tarp(.30, .36, .30)); put("reels", 28.6, -13.0, 4); put("tank", 31.0, 13.2, 30, fill=.8); put("pipes", 26.2, -1.9, 88, rows=2, length=4.0); put("heap", -8.6, -30.4, 0, seed=12, r=1.3, h=.6); put("cargo", 40.0, -32.4, 2, seed=8)
    # Roofs, and wires over the alleys.
    put("cargo", 13.6, -11.6, 88, 3, seed=11, w=2.2, d=1.4, h=1.15); put("tank", 21.9, -8.9, 4, 3, fill=.4); put("tank", -14.2, -8.9, -5, 3); put("cargo", -39.0, -11.6, 4, 3, seed=13, tint=tarp(.24, .33, .42)); put("drum", -33.4, -6.4, 15, 3)
    for a, b, sag in (((-27, 5.6, 5.4), (-18, 6.6, 3.8), .5), ((-27, 7.4, .6), (-18, 5.2, -1.4), .6), ((-27, 4.4, -1.4), (-18, 7.2, -4.4), .5), ((24, 6.4, 8.6), (34, 7.2, 5.6), .6), ((24, 5.6, -2.2), (34, 8.0, -3.6), .7), ((24, 7.0, -5.6), (34, 5.4, -8.4), .5), ((-10, 5.4, -27), (-6.5, 6.2, -27.8), .3), ((11.5, 6.6, -28), (15, 5.6, -27.2), .3)): lay.cables.append((a, b, sag))
    # Hall.
    put("conveyor", -9.8, -.7, 0); put("press", 10.0, -2.6, 0); put("press", 15.6, 4.3, 180, tint=tarp(.40, .42, .40)); put("reels", -14.2, 6.1, 90); put("cargo", 19.1, -1.3, 8, seed=6, tint=tarp(.42, .38, .30))


def dress(lay: Layout) -> Layout:
    lay.decals, lay.cables, lay.plants = [], [], []

    def p(name, x, z, yaw=0.0, y=0.0, **kw):
        """Place a prop. Fixed ones get the stand-ins of SWAP, picked by their place."""
        if name in SWAP and not kw.get("dynamic"): name = SWAP[name][int(abs(x * 7.3 + z * 3.1)) % len(SWAP[name])]
        lay.prop(name, x, z, yaw, y, **kw)

    def decal(name, x, y, z, normal=(0, 1, 0), w=1.0, h=1.0, spin=0.0, tint=(1, 1, 1), alpha=1.0):
        """Flat decal. `spin` turns it in its plane, in degrees; on the ground 0 points its top to -Z."""
        lay.decals.append(dict(name=name, pos=(x, y, z), normal=normal, w=w, h=h, spin=spin, tint=tint, alpha=alpha))

    def ground(name, x, z, w, h=None, spin=None, tint=(1, 1, 1), y=0.0, alpha=1.0):
        decal(name, x, y, z, (0, 1, 0), w, h or w, RNG.uniform(0, 360) if spin is None else spin, tint, alpha)

    def pallets(x, z, count, yaw=0, y=0.0):
        for i in range(count): p("pallet", x + RNG.normal(0, .015), z + RNG.normal(0, .015), yaw + RNG.normal(0, 1.5), y + .146 * i)
        return y + .146 * count

    def bags(x, z, rows, yaw=0, y=0.0):
        """Cement bags in a brick bond on a pallet."""
        for r in range(rows):
            for i in range(4 if r < rows - 1 else 3):
                a, b = (-.3 + .6 * (i % 2), -.2 + .4 * (i // 2)); c, s = math.cos(math.radians(yaw)), math.sin(math.radians(yaw)); p("cement_bag", x + a * c + b * s, z - a * s + b * c, yaw + 90 + RNG.normal(0, 3) + (180 if RNG.random() < .5 else 0), y + .155 * r)

    def cluster(name, points, y=0.0, dynamic=False, jitter=180, **kw):
        for x, z in points: p(name, x, z, RNG.uniform(-jitter, jitter), y, dynamic=dynamic, **kw)

    def sandbags(x, z, yaw, length, rows=5, y=0.0):
        n = int(length / .56); c, s = math.cos(math.radians(yaw)), math.sin(math.radians(yaw))
        for r in range(rows):
            for i in range(n - (r % 2)):
                d = (i - (n - 1 - (r % 2)) / 2) * .56
                for row in (-.16, .16) if r < rows - 1 else (0,): p("sandbag", x + d * c + row * s, z - d * s + row * c, yaw + RNG.normal(0, 5), y + .145 * r, scale=float(RNG.uniform(.95, 1.06)))
        lay.solids.append(parts_solid(x, y, z, n * .56, rows * .15, .62, yaw, "dirt"))

    def parts_solid(x, y, z, w, h, d, yaw, surface): return Solid(x, y, z, w, h, d, yaw, surface)

    # ------------------------------------------------------------ container yard
    for x, z, yaw, kind in ((-16.2, 12.3, 8, 0), (-14.5, 12.5, -4, 1), (-27.5, 12.6, 82, 1), (-33.6, 15.3, 12, 0), (-8.4, 21.0, 90, 0), (-8.5, 22.7, 86, 1), (0.8, 21.6, 4, 1), (9.1, 21.9, 92, 0), (19.2, 22.8, 100, 1), (18.9, 14.6, 5, 0), (20.6, 14.7, -3, 0),
                            (27.6, 19.6, 90, 1), (28.4, 24.6, 14, 0), (36.0, 19.7, 86, 0), (35.9, 21.5, 95, 1), (-18.3, 22.0, 88, 0), (-26.5, 22.6, 3, 1), (-41.5, 18.6, 40, 1), (3.2, 30.4, 8, 1), (-15.8, 29.6, 96, 0), (22.0, 30.4, 6, 0), (38.2, 13.0, 20, 1), (-33.0, 30.2, -8, 0)):
        p("barrier_striped" if kind == 0 else "barrier", x, z, yaw)
    top = pallets(-23.2, 21.2, 3, 12); p("crate_long", -23.2, 21.2, 100, top)
    pallets(-21.6, 22.4, 6, 4); top = pallets(-9.0, 26.6, 1, 0); bags(-9.0, 26.6, 4, 0, top)
    top = pallets(1.2, 25.6, 1, 88); bags(1.2, 25.6, 5, 88, top); pallets(1.4, 27.1, 7, 80)
    p("crate_green", 1.0, 23.4, 14); p("crate_green", 1.05, 23.38, 8, .3); p("crate_green_open", -.2, 23.6, -30)
    for x, z in ((-18.6, 18.0), (-17.9, 18.3), (-18.3, 18.75), (9.3, 24.6), (9.0, 25.3), (21.2, 26.0), (20.9, 25.3), (36.6, 28.3), (37.3, 28.0), (-29.1, 24.1), (-28.4, 24.3), (-41.9, 25.6), (-41.3, 26.0)): p(("barrel_steel", "barrel_blue", "barrel_red")[int(RNG.integers(0, 3))], x, z, RNG.uniform(0, 360), dynamic=True)
    for x, z in ((-6.9, 25.0), (17.4, 21.2), (29.0, 15.3), (-38.8, 21.0)): p("barrel_red", x, z, RNG.uniform(0, 360), dynamic=True, explosive=True)
    p("car", -40.4, 14.2, 74); lay.solids[-1:] = lay.solids[-1:]
    p("generator", 19.4, 24.6, 200); p("flood_stand", 19.6, 26.1, 220); p("flood_stand", -15.2, 13.9, -40); p("hand_truck", 7.2, 25.2, 40); p("compressor", -31.8, 12.9, 85); p("welder", 21.7, 17.0, -70)
    for x, z, n in ((-42.6, 21.4, 5), (-42.1, 22.4, 3), (41.8, 17.2, 4), (12.3, 30.6, 3)):
        for i in range(n): p("tyre", x + RNG.normal(0, .03), z + RNG.normal(0, .03), RNG.uniform(0, 360), .165 * i, dynamic=False)
    cluster("tyre", ((-41.2, 21.0), (40.9, 17.9), (13.4, 30.9)), dynamic=True)
    for x, z in ((16.9, 12.1), (17.5, 12.6), (-3.9, 13.2), (25.8, 26.9), (26.3, 27.3)): p("jerry_red" if RNG.random() < .5 else "jerry_green", x, z, RNG.uniform(0, 360), dynamic=True)
    top = pallets(27.0, 27.0, 2, 10); p("cardboard", 26.7, 27.0, 5, top); p("cardboard", 27.3, 27.05, -12, top); p("cardboard", 27.0, 27.0, 40, top + .34)
    p("crate_wood", 28.3, 17.9, 40); p("crate_chest", 34.6, 18.3, 86); p("crate_chest", 34.7, 18.25, 80, .45); p("crate_long", 12.0, 20.6, 3); p("crate_long", 12.1, 20.55, -6, .46); p("crate_long", 10.6, 20.9, 74)
    p("planks_b", -28.0, 29.9, 12); p("planks_a", 34.8, 30.6, -20); p("rubble_b", -43.2, 29.6); p("rubble_a", 43.6, 21.4); p("rubble_a", -44.1, 12.0); p("rubble_b", 43.4, 30.6)
    # Dock: goods waiting for the hall.
    top = pallets(2.2, 11.6, 1, 2, .9); p("tote_blue", 1.9, 11.5, 0, top); p("tote_blue", 2.5, 11.6, 4, top); p("tote_blue", 2.2, 11.55, 92, top + .42)
    top = pallets(6.6, 11.3, 1, -3, .9); bags(6.6, 11.3, 3, -3, top); p("barrel_blue", 12.4, 11.2, 0, .9, dynamic=True); p("barrel_blue", 13.1, 11.5, 40, .9, dynamic=True); p("trashcan", 14.9, 10.7, 20, .9); p("crate_chest", 8.6, 11.0, 90, .9)
    p("pole", 7.6, 31.3, 90); p("pole_b", -21.5, 31.4, 90); p("pole", 36.4, 31.2, 90); p("pole_b", -43.0, 31.3, 90)
    for a, b in ((-43.0, -21.5), (-21.5, 7.6), (7.6, 36.4)):
        for dz in (-.5, 0, .5): lay.cables.append(((a, 5.75, 31.3 + dz), (b, 5.75, 31.3 + dz), .9))

    # ------------------------------------------------------------ factory hall
    for x, yaw in ((-15.4, 0), (-12.9, 0)): p("shelf_wide", x, 9.05, 180)
    p("shelf_wide", 1.6, 9.0, 180); p("shelf_wide", 4.1, 9.0, 180); p("rack", 7.0, 9.1, 180); p("rack", 8.0, 9.1, 178); p("shelf_tall", 9.2, 9.15, 180)
    for x, y, name in ((-15.9, .62, "cardboard"), (-15.2, .62, "tote_black"), (-15.6, 1.3, "cardboard"), (-14.9, 1.3, "cardboard"), (-13.3, .62, "tote_blue"), (-12.6, 1.3, "cardboard"), (1.1, 1.3, "cardboard"), (1.8, 1.3, "tote_blue"), (4.4, .62, "cardboard"), (3.7, 1.3, "toolbox")): p(name, x, 9.05, RNG.uniform(-10, 10) + (90 if name == "tote_blue" else 0), y)
    p("drill", -1.6, 8.7, 180); p("desk", -3.6, 8.9, 180); p("vice", -4.3, 8.75, 170, .79); p("toolbox", -3.2, 8.9, 190, .79); p("tool_cart", -.2, 7.9, 60); p("stool", -3.4, 8.0, 20); p("can", -2.8, 8.7, 0, .79); p("oil_tin", -3.9, 9.1, 30, .79)
    p("cart", 1.2, 6.3, 24); p("tote_black", 1.2, 6.3, 24, .3); p("utility_blue", 4.0, 2.5, 0); p("powerbox", 4.0, 2.95, 0, 1.45); p("compressor", -11.2, 4.9, 12); p("welder", 9.9, 3.3, 150); p("hand_truck", -12.0, 8.9, 200)
    for x, z, yaw, kind in ((-7.6, 3.9, 90, 0), (-4.6, -1.6, 4, 1), (7.4, -1.0, 88, 1), (13.4, 2.8, 8, 0), (17.9, 5.6, 94, 1), (-14.6, -1.4, 85, 0)): p("barrier_striped" if kind == 0 else "barrier", x, z, yaw)
    top = pallets(-1.4, 3.6, 1, 6); bags(-1.4, 3.6, 5, 6, top); top = pallets(-2.9, 3.9, 1, -4); bags(-2.9, 3.9, 3, -4, top); pallets(-1.2, 1.9, 8, 86)
    p("crate_long", 8.6, 5.6, 12); p("crate_long", 8.6, 5.6, 5, .46); p("crate_long", 9.9, 5.8, 84); p("crate_green", 7.4, 5.5, 32); p("crate_green", 7.35, 5.52, 24, .3)
    p("crate_chest", 14.8, -1.9, 0); p("crate_chest", 15.5, -1.8, 7); p("crate_chest", 15.1, -1.85, 95, .46); p("crate_wood", 1.8, -2.3, 14); p("crate_wood", 1.75, -2.3, 28, .35); p("crate_wood", 2.8, -2.2, -20)
    for x, z in ((-12.6, 1.8), (-13.2, 2.4), (12.7, 6.7), (13.4, 6.4), (13.1, 7.2), (20.8, -1.8), (21.4, -2.2)): p(("barrel_steel", "barrel_blue")[int(RNG.integers(0, 2))], x, z, RNG.uniform(0, 360), dynamic=True)
    p("barrel_red", 5.9, 1.9, 30, dynamic=True, explosive=True); p("barrel_red", 12.1, 7.4, 0)
    cluster("cardboard", ((-9.6, -.7), (-7.4, -.66)), .87, dynamic=True); cluster("cardboard", ((16.6, 1.3), (17.1, 1.8), (4.8, -2.9)), dynamic=True); cluster("tyre", ((11.4, .1), (-16.5, 6.6)), dynamic=True)
    p("extinguisher", -7.0, 9.3, 180); p("extinguisher", 23.1, -1.4, -90); p("ladder", -16.9, 3.6, 90, 0, pitch=-14); p("spade", -17.2, 4.7, 90, .5, pitch=-12); p("broom", 10.4, 9.2, 180, 0); p("trashcan_rust", 11.0, 9.0, 0); p("trashcan_rust", 23.0, 7.6, 60)
    p("sofa", 20.6, 7.9, 200); p("tv", 22.7, 4.6, -90, .8); p("desk", 22.6, 4.9, -90); p("chair_plastic", 21.5, 4.6, 100); p("chair_plastic", 19.4, 6.6, 20)
    for x in (-15, -9, -3, 3, 9, 15, 21): p("lamp_hang", x, -1.6, 0, 7.95); p("lamp_hang", x, 5.2, 0, 7.95)
    for x in (-12, 0, 12): p("lamp_cage", x, -6.6, 0, 2.72)
    # The travelling crane: turned so that it spans the hall.
    p("crane_beam", 6.6, .95, 90, 7.1, scale=1.3); p("crane_winch", 6.6, 2.6, 90, 5.3, scale=1.15)
    for i in range(9): p("duct_box", -16.4 + i * 1.8, 8.55, 90, 5.75)
    for x in (-13, -5.9): p("duct_vent", x, 8.2, 180, 5.75)
    # Mezzanine and passages.
    p("crate_green", -9.2, -7.1, 4, 3); p("crate_green", -9.2, -7.1, -7, 3.3); p("tote_black", -5.0, -7.2, 0, 3); p("cardboard", -4.0, -7.3, 20, 3); p("desk", 10.6, -7.2, 0, 3); p("chair_plastic", 10.4, -6.4, 170, 3); p("rack", 14.6, -7.4, 0, 3); p("crate_long", 18.4, -7.3, 3, 3); p("barrel_blue", 1.2, -7.2, 0, 3)
    p("powerbox", 6.4, -7.72, 0, 4.4); p("powerbox", -2.1, -7.72, 0, 1.5); p("utility_green", -1.0, -7.45, 0); p("utility_blue", .1, -7.45, 0)
    p("crate_wood", 6.7, -9.4, 90); p("crate_wood", 6.7, -9.4, 84, .35); top = pallets(6.9, -11.6, 4, 90); p("cardboard", 6.9, -11.6, 0, top); p("barrel_steel", 14.4, -12.9, 0, dynamic=True); p("trashbag", 14.4, -11.9, 0); p("hand_truck", 14.4, -9.0, -90)
    p("trashbag", -5.3, -9.2, 40); p("extinguisher", -3.55, -12.8, -90)

    # What the objectives and supply points stand for: a relay cabinet and open ammunition crates.
    p("utility_green", 29.5, 1.2, 0); p("crate_green_open", -7.2, 12.5, 14); p("crate_green", -5.9, 12.4, -6); p("crate_green_open", 16.2, 7.6, 160); p("crate_green", 14.9, 7.8, 172); p("crate_green_open", -21.9, -14.7, 184, SW); p("crate_green", -22.9, -14.7, 176, SW)
    p("stove_barrel", -39.0, 27.6, 0); p("stove_barrel", 31.2, -33.4, 0)

    # ------------------------------------------------------------ rooftops
    for x, z, yaw in ((-12.4, -11.4, 90), (.6, -10.6, 4), (9.6, -11.8, 86), (18.6, -10.8, 0)): sandbags(x, z, yaw, 2.4, 5, 3)
    for i in range(6): p("duct_box", -8.4 + i * 1.8, -8.75, 90, 3.42)
    p("duct_box_bend", 2.4, -8.75, 90, 3.42); p("aircon", -4.4, -13.3, 0, 3.42); p("aircon_clean", -3.2, -13.3, 0, 3.42); p("aircon", 13.2, -8.75, 0, 3.42)
    p("crate_green", 5.2, -12.7, 8, 3); p("crate_green_open", 4.1, -12.6, -16, 3); p("tote_black", 14.6, -13.0, 4, 3); p("gas_red", 7.6, -8.7, 0, 3); p("gas_red", 8.0, -8.8, 50, 3); p("bucket" if False else "jerry_green", 8.6, -8.7, 10, 3)
    p("planks_a", -1.6, -12.3, 80, 3); p("cardboard", 20.9, -13.1, 30, 3); p("chair_plastic", 16.4, -12.8, 150, 3); p("crate_plastic_red", 16.9, -13.3, 20, 3); p("camera", 23.6, -13.95, 200, 3.75)
    for x, z in ((-41, -11), (-35.4, -4.2), (-31.4, -12.2)): p("aircon", x, z, RNG.choice([0, 90]), 3.42)
    sandbags(-31.6, -10.3, 90, 2.4, 5, 3); sandbags(-37.6, -8.2, 0, 2.4, 5, 3); p("crate_long", -34.6, -12.6, 5, 3); p("tote_blue", -41.6, -6.4, 30, 3); p("planks_a", -29.6, -4.0, 10, 3)
    for i in range(4): p("duct_round", -43.4 + i * 1.42, -2.6, 90, 3.5)

    # ------------------------------------------------------------ market street
    for x, z, yaw, colors in ((-31.5, -23.6, 0, ((.20, .36, .40), (.78, .74, .64))), (-28.4, -23.5, 4, ((.66, .46, .16), (.80, .76, .66))), (4.6, -23.5, -3, ((.58, .20, .16), (.80, .75, .64))), (20.6, -23.6, 2, ((.24, .38, .26), (.78, .75, .66)))):
        lay.part("stall", x=x, z=z, yaw=yaw, colors=colors); lay.solids.append(parts_solid(x, SW, z, 2.4, .9, 1.1, yaw, "wood"))
        top = SW + .9; turned = lambda a, b: (x + a * math.cos(math.radians(yaw)) + b * math.sin(math.radians(yaw)), z - a * math.sin(math.radians(yaw)) + b * math.cos(math.radians(yaw)))
        def on(name, a, b, y, turn=0.0): q = turned(a, b); p(name, q[0], q[1], yaw + turn + RNG.normal(0, 2.5), y)
        for i, name in enumerate(("fruit_orange", "fruit_apple", "bottles_0", "fruit_cabbage")): on(name, -.86 + i * .58, .16, top)
        on("fruit_cabbage", -.80, -.27, top); on("bottles_1", -.20, -.25, top); on("bottles_1", -.21, -.24, top + .285, 5); on("carton_1", .42, -.24, top, 90); on("tote", 1.0, -.1, SW, 90)
        on("bottles_0", -1.0, .95, SW, 14); on("bottles_2", -1.0, .95, SW + .285, 8); on("fruit_orange", -.35, 1.02, SW, 4); on("fruit_apple", .3, 1.05, SW, -7); on("carton_0", -.4, -.1, SW, 12); on("carton_2", .1, -.05, SW, -9)
    for x, width, colors in ((-41.5, 2.7, ((.24, .34, .44), (.80, .77, .68))), (-20.5, 2.7, ((.62, .20, .16), (.80, .76, .66))), (-5.0, 2.7, ((.66, .46, .16), (.80, .76, .66))), (10.0, 2.7, ((.24, .34, .44), (.80, .77, .68))), (28.5, 2.7, ((.62, .20, .16), (.78, .74, .64))), (37.5, 2.7, ((.24, .38, .30), (.80, .76, .66)))):
        lay.part("awning", x=x, z=-24.94, width=width, y=2.95 + SW, colors=colors)
    # Shutters in the shop bays marked s / S, with signs above.
    shop = [(-25, "wDsSwsd"), (-10, "sSdSw"), (11.5, "WsDSsW"), (30, "SdSwS"), (45, "sDsWs")]; sign = 0
    for right, row in shop:
        for i, code in enumerate(row):
            x = right - 1.5 - 3 * i
            if code in "sS":
                p("shutter_window_tag" if code == "S" else "shutter_window", x, -24.96, 0, SW + 1.25, scale=1.2)
                if (i + right) % 2 < 1.2: decal(f"sign{sign % 6}", x, 2.92 + SW * 0, -24.86, (0, 0, 1), 2.7, .5); sign += 1
            if code == "p" or (code in "wW" and RNG.random() < .4): decal(f"poster{int(RNG.integers(0, 6))}", x - 1.28, 1.6, -24.985, (0, 0, 1), .5, .75, RNG.normal(0, 3))
    for x, tag in ((-16.5, "S"), (-13.5, "s"), (-7.5 + 9.0, "s"), (12.0 + 1.5, "s"), (16.5, "S")): p("shutter_window_tag" if tag == "S" else "shutter_window", x, -14.03, 180, SW + 1.25, scale=1.2)
    for x, z, yaw in ((-34.2, -17.6, 96), (13.6, -17.4, 88), (33.4, -21.2, -84)): p("car", x, z, yaw, tint=((.95, .95, 1), (1.25, 1.1, .9), (1.0, 1.15, 1.05))[int(abs(x)) % 3])
    for x, z, yaw, kind in ((-24.6, -19.6, 94, 0), (-24.5, -21.3, 88, 1), (-14.2, -18.2, 6, 1), (-12.5, -18.1, -5, 0), (-3.4, -21.0, 90, 0), (7.2, -17.6, 10, 1), (8.8, -17.8, -4, 0), (19.0, -20.2, 88, 1), (26.6, -18.4, 4, 0), (28.2, -18.3, -3, 1), (38.2, -18.6, 92, 0)): p("barrier_striped" if kind == 0 else "barrier", x, z, yaw)
    for x0 in (-44.0, 44.0):
        for i in range(6): p("barrier_striped" if i % 2 else "barrier", x0 + RNG.normal(0, .08), -21.6 + i * 1.62, 90 + RNG.normal(0, 4))
    for x in (-37.5, -19.0, -2.2, 16.5, 31.0): p("lamp_post", x, -22.75, 90, SW, scale=1.25)
    for x in (-33.4, -8.0, 23.0): p("lamp_post", x, -15.6, 90, SW, scale=1.25)
    for x, z in ((-39.4, -24.3), (-23.6, -24.4), (1.4, -24.4), (25.2, -24.3), (-1.6, -14.4), (17.8, -14.5)): p("trashcan" if RNG.random() < .5 else "trashcan_rust", x, z, RNG.uniform(0, 360), SW); p("trashbag", x + .62, z + .08, RNG.uniform(0, 360), SW); p("trashbag", x + .95, z - .12, RNG.uniform(0, 360), SW, scale=.85)
    for x, z, yaw in ((8.0, -23.6, 80), (34.4, -23.5, 10)): p("bistro", x, z, yaw, SW)
    p("hydrant", -10.4, -22.8, 0, SW); p("hydrant", 22.0, -15.0, 180, SW); p("utility_green", -22.8, -24.7, 0, SW); p("utility_blue", 14.6, -14.35, 180, SW); p("utility_green", 40.0, -24.7, 0, SW); p("payphone", -9.4 + 21.0, -24.88, 0, SW + 1.35)
    p("bench", -35.6, -15.0, 180, SW); p("bench", 2.6, -15.0, 180, SW); p("bench", 36.0, -24.4, 0, SW); p("picnic", -39.8, -16.0 + .9, 90, SW); p("planter", -36.6, -24.5, 0, SW); p("planter", 3.0, -24.6, 0, SW); p("planter", 27.2, -24.5, 0, SW)
    for x in (-36.6, 3.0, 27.2): lay.plants.append(("rooibos", x, SW + .3, -24.5, RNG.uniform(0, 360), .75))
    p("potted", -19.0, -24.4, 0, SW); p("potted", 12.8 - 3.2, -24.4, 60, SW, scale=1.1); p("potted", 30.6, -24.4, 120, SW)
    for x, z in ((-27.9, -14.9), (-28.6, -15.0), (0.2, -16.8), (30.9, -16.6)): p("trashcan_rust" if x < 0 else "barrel_steel", x, z, 0, SW if x < 0 else 0.0, dynamic=True)
    p("stove_barrel", -6.6, -19.3, 0); p("crate_wood", -5.4, -19.7, 25); p("crate_wood", -7.7, -18.6, -40); p("crate_long", 5.6, -21.4, 88); p("crate_long", 5.6, -21.4, 82, .46); p("crate_green", 25.2, -21.6, 30)
    top = pallets(-20.5, -16.9, 2, 4); p("crate_chest", -20.8, -16.9, 0, top); p("crate_chest", -20.2, -16.9, 6, top); p("barrel_red", -11.3, -17.2, 0, dynamic=True, explosive=True)
    # Air conditioners, lamps, pipes and cameras on the walls.
    for x, y in ((-43.0, 4.4), (-37.1, 7.4), (-31.0, 4.4), (-28.0, 7.5), (-19.0, 4.4), (-13.1, 4.5), (-22.0, 4.5), (5.4, 7.4), (-.5, 4.4), (8.6, 4.5), (2.5, 10.4), (18.1, 4.4), (24.0, 4.5), (33.1, 4.4), (39.0, 7.5), (42.0, 4.4), (36.0, 10.3)): p("aircon" if RNG.random() < .6 else "aircon_clean", x, -24.72, 0, y, small=False) if False else p("aircon" if RNG.random() < .6 else "aircon_clean", x, -24.74, 0, y)
    for x, h in ((-25.05, 9.6), (-9.9, 9.4), (11.4, 12.4), (29.9, 9.4), (-6.4, 12.4), (44.4, 12.4)):
        for k in range(int(h)): p("gutter_pipe", x - .25, -24.88, 0, k + .55)
    for x in (-33.8, -15.0, 3.6, 21.8, 39.8): p("lamp_street", x, -24.98, 0, 3.55)
    for x in (-10.4, -1.6, 13.4): p("lamp_wall", x, -14.02, 180, 2.95)
    for x, y in ((-31.0, 3.5), (0, 3.6), (30, 3.6)): p("camera", x, -24.7, 30, y)
    # Wires and pennants across the street.
    for a, b, y, sag in ((-41, -38, 7.2, .8), (-29, -25, 8.6, .9), (-17, -13, 6.6, .7), (-6.4, -4, 8.8, 1.0), (6, 9, 7.0, .8), (17, 13, 8.8, .9), (26, 29, 6.8, .8), (37, 35, 8.7, .9)): lay.cables.append(((a, y, -24.95), (b, max(4.2, y - 2.2) if -18 < b < 24 else y - .6, -14.0 if -18 < b < 24 or b < -27 or b > 34 else -14.0), sag))
    for x in (-19, 11, 31):
        lay.part("pennants", a=(x, 6.6, -24.95), b=(x + 2.5, 4.0 if -18 < x + 2.5 < 24 else 4.4, -14.0), sag=.9)

    # ------------------------------------------------------------ alleys and court
    for x, z, yaw in ((-18.6, 6.6, -90), (-18.6, -6.8, -90)): p("aircon", x + .28, z, -90, 4.0)
    p("shutter_door_tag", -18.05, 5.6, -90, 1.2); p("lamp_wall", -18.05, 4.0, -90, 3.2); p("lamp_wall", -26.95, 1.2, 90, 3.0); p("utility_blue", -26.6, 3.2, 90); p("powerbox", -26.93, 4.4, 90, 1.5); p("powerbox", -26.93, 5.2, 90, 1.5)
    p("trashcan_rust", -26.5, .6, 0); p("trashcan", -26.4, 1.4, 60); p("trashbag", -25.9, .8, 0); p("trashbag", -25.7, 1.6, 90); p("trashbag", -26.3, 2.1, 160, scale=.9); pallets(-18.9, 8.2, 5, 90); p("cardboard", -19.4, -4.3, 30); p("cardboard", -19.1, -3.8, 70); p("crate_plastic_red", -19.0, -5.2, 12); p("sofa", -19.0, -9.0 + 2.0, -90)
    p("barrier", -22.6, -3.4, 96); p("barrier_striped", -20.6, 3.0, 10); p("crate_long", -24.6, 7.6, 40); p("crate_chest", -23.4, -12.6, 10); p("crate_chest", -23.4, -12.6, 22, .46); p("barrel_blue", -19.2, 1.0 - 3.2, 0, dynamic=True); p("gas_round", -26.6, -1.0, 0); p("gas_red", -26.55, -.5, 0)
    for k in range(4): p("pipe2", -18.14, 9.2, -90, 1.0 + 1.95 * k); p("pipe2", -18.14, 8.7, -90, 1.0 + 1.95 * k)
    for k in range(9): p("gutter_pipe", -26.9, 6.7, 90, .5 + k)
    # Court: pipe bridge from the hall to the warehouse, tanks, spare parts.
    for z in (6.0, 6.45):
        for k in range(6): p("pipe2", 24.8 + 1.95 * k - .3, z, 0, 5.0, roll=90)
    for z in (6.2,): lay.part("pipebridge", x0=24, x1=34, z=z, y=4.8)
    for i in range(6): p("duct_round", 24.7 + 1.42 * i, -6.4, 90, 6.6)
    p("generator", 32.9, 4.9, 90); p("utility_green", 33.4, 1.6, -90); p("utility_blue", 33.4, .6, -90); p("compressor", 26.0, 8.0, 0); p("cart", 27.2, -10.6, 30); p("cement_bag", 27.2, -10.6, 30, .3); p("barrier", 28.6, -4.6, 6); p("barrier_striped", 30.3, -4.7, -4); p("barrier", 28.2, 5.4, 92); p("barrier_striped", 30.8, 9.0, 10)
    pallets(33.0, -8.2, 6, 0); top = pallets(33.0, -9.4, 2, 5); p("tote_blue", 32.8, -9.4, 0, top); p("tote_blue", 33.3, -9.4, 8, top); p("barrel_red", 32.8, -5.6, 0, dynamic=True, explosive=True); cluster("barrel_steel", ((33.2, -4.9), (32.6, -4.6)), dynamic=True); p("trashcan_rust", 33.4, -1.0, 0); p("crate_long", 25.4, 1.0 + 3.0, 88); p("crate_green", 31.6, -11.8, 14); p("crate_green", 31.6, -11.8, 5, .3); p("stepladder", 33.0, 7.4, 80); p("tyre", 25.0, -1.2, 0); p("tyre", 25.02, -1.18, 0, .165); p("rim", 25.7, -1.0, 0)
    p("shutter_door", 33.95, -11.0 + .5, -90, 1.2); p("lamp_wall", 33.95, -3.5, -90, 3.2); p("lamp_wall", 24.05, 5.0, 90, 3.2); p("lamp_security", 24.1, -3.6, 90, 4.4); p("camera", 33.7, 7.0, -120, 4.2)
    # Back alley.
    for x in (-34, 3.4, 33): lay.part("escape", x=x, z=-31, storeys=3)
    for x, z in ((-40, -34.4), (-24.6, -31.6), (-15.6, -34.4), (-2.6, -31.6), (8.4, -34.4), (19.4, -31.7), (27.2, -34.3), (40.6, -31.6)):
        p("trashcan" if RNG.random() < .4 else "trashcan_rust", x, z, RNG.uniform(0, 360)); p("trashbag", x + .7, z, RNG.uniform(0, 360)); p("trashbag", x + 1.1, z + .2, RNG.uniform(0, 360), scale=.9); p("cardboard", x - .8, z, RNG.uniform(0, 360))
    p("sofa", -19.0, -31.6, 180); p("tv", -17.4, -31.5, 170); p("bench", 11.0, -34.6, 0); p("barrier", -30.4, -33.0, 84); p("barrier_striped", 5.2, -33.4, 94); p("barrier", 24.0, -32.6, 88); p("crate_long", -5.0, -34.4, 4); p("crate_wood", 14.4, -31.0 + 1.6, 10); pallets(-37.0, -31.7, 5, 0); pallets(16.6, -34.4, 4, 3)
    p("barrier_striped", 13.4, -27.4, 6); p("crate_chest", -8.0, -28.6, 40); cluster("tyre", ((36.8, -34.2), (-27.4, -34.0)), dynamic=True); p("utility_blue", 29.0, -31.3, 180); p("gas_round", 35.4, -31.4, 0); p("gas_red", 35.9, -31.4, 0)
    for x in (-38, -12, 10, 36): p("lamp_wall", x, -34.98, 0, 3.0)
    for x, y in ((-40.2, 4.4), (-28.4, 7.3), (-20.8, 4.4), (-2, 4.4), (7, 7.4), (18.6, 4.4), (25.8, 7.4), (41.4, 4.4)): p("aircon", x, -31.26, 180, y)
    for a, b, y in ((-30, -31, 6.4), (-14, -12, 5.6), (1, -.5, 7.4), (21, 23, 6.0)): lay.part("laundry", a=(a, y, -34.95), b=(b, y - .2, -31.05))
    # ------------------------------------------------------------ outside the bounds
    for x, z, yaw in ((-52, -18.6, 84), (-56, -20.8, 95), (53, -17.6, 92), (57.5, -20.6, 86)): p("car", x, z, yaw)
    for x, z in ((49, 34), (-48, 36), (12, 38), (-15, 40), (31, 41)): p("pole", x, z, 90)

    _work_areas(lay, p, ground)
    _set_pieces(lay)
    _ground_decals(lay, ground, decal)
    _scatter(lay, ground)
    return lay


def _work_areas(lay: Layout, p, ground) -> None:
    """Small scenes that explain why things stand where they stand."""
    # Market Street, west end: a cable is being pulled into a manhole beside the fresh trench.
    ground("oil0", -25.2, -19.2, .95, alpha=1.0, tint=(.3, .3, .3)); ground("manhole1", -25.2, -19.2, .86, tint=(.05, .05, .05)); p("lid", -24.3, -18.7, 20)
    lay.cables.append(((-27.6, .03, -18.0), (-25.3, .02, -19.1), -.03)); lay.cables.append(((-27.4, .03, -18.2), (-25.2, .02, -19.3), -.05))
    for x, z, yaw in ((-24.2, -20.4, 0), (-26.2, -20.5, 30), (-23.2, -18.0, 80), (-29.9, -20.1, 10), (-22.6, -19.6, 45)): p("cone", x, z, yaw)
    p("barricade", -23.0, -20.6, 82); p("barricade", -30.2, -21.2, 96); p("toolbox", -26.2, -18.2, 40); p("spade", -26.7, -20.9, 20, .03, pitch=88); p("generator", -28.9, -21.0, 12); p("planks_a", -27.2, -21.6, 6); p("rubble_a", -24.6, -21.3, 0)
    # Market Street, east end: a delivery left half unpacked beside the stall.
    p("hand_truck", 23.4, -21.7, 200); p("carton_0", 22.9, -23.0, 10, SW); p("carton_1", 22.85, -23.0, 24, SW + .34); p("carton_2", 23.5, -23.3, -12, SW); p("pallet", 17.4, -23.2, 4, SW); p("fruit_apple", 17.1, -23.35, 3, SW + .146); p("fruit_orange", 17.75, -23.35, -4, SW + .146); p("fruit_cabbage", 17.12, -22.95, 2, SW + .146); p("fruit_orange", 17.12, -23.35, 6, SW + .32); p("tote", 18.6, -23.3, 82, SW); p("broom", 19.2, -24.6, 30, SW)
    # Yard: the lorry lane is closed around the pipe stack and the generator light.
    for x, z in ((-28.2, 20.4), (-29.6, 21.0), (-34.9, 21.0), (12.0, 21.5), (12.2, 24.6), (18.6, 24.2), (-7.0, 15.6), (-5.6, 15.4)): p("cone", x, z, 0)
    p("barricade", -28.8, 23.8, 60); p("barricade", 18.7, 25.2, 100); p("barricade", -6.2, 12.6, 4)
    # Hall: the coils are waiting for the press; one has been cut open on the bench beside it.
    p("carton_0", -16.6, 7.9, 12); p("carton_2", -16.55, 7.9, -6, .34); p("cone", -11.8, 7.1, 0); p("cone", -11.9, 4.0, 0); p("barricade", -16.9, 2.2, 80); p("planks_a", -13.8, 3.4, 8)


def _ground_decals(lay: Layout, ground, decal) -> None:
    """Road paint, covers, stains and wall dirt."""
    white, yellow = (.80, .79, .74), (.80, .56, .12)
    for x in np.arange(-43, 44, 5.0): ground("dash", x, -19.2, .16, 2.4, 90 + RNG.normal(0, .4), white)
    for x in (-11.5, -8.0, 13.3): ground("zebra", x if x != -8.0 else -8.2, -19.2, 3.0, 6.2, 0, white)
    for x, spin in ((-29, 90), (30, -90)): ground("arrow", x, -17.7 if spin > 0 else -20.8, .8, 3.8, -spin, white); ground("slow", x + (4.5 if spin > 0 else -4.5), -17.7 if spin > 0 else -20.8, 2.0, 2.6, -spin, white)
    for x, z in ((-20.0, -20.0), (6.2, -18.4), (24.0, -19.0), (-22.0, .8), (28.8, -1.2), (-33.2, 21.8), (14.6, 23.2)): ground(f"manhole{int(RNG.integers(0, 3))}", x, z, .8)
    for x, z in ((-37, -23.4), (18.6, -23.4), (-3.4, -14.9)): ground("manhole3", x, z, .7, spin=0, y=SW)
    # Yard: lane paint, bay numbers, hatched keep-clear zones.
    for a, b, z in ((-44, -15, 13.5), (-7, 23, 13.95), (26, 44, 13.5)): ground("bar", (a + b) / 2, z, .14, b - a, 90, yellow)
    for x, z, w, h, spin in ((-9.0, 11.6, 5.6, 2.6, 0), (21.0, 11.8, 5.6, 2.8, 0), (-22, 11.4, 3.4, 2.2, 0), (29, 11.8, 5, 2.4, 0)): ground("hatch", x, z, w, h, spin, yellow)
    ground("clear", -9.0, 14.2, 3.2, 1.1, 0, white); ground("no", 20.0, 14.4, 1.2, 1.0, 0, white); ground("entry", 21.6, 14.4, 2.0, 1.0, 0, white)
    for x, z, spin in ((-16, 19.8, 0), (21.2, 20.6, 180), (28.6, 22.2, 0), (-39.6, 19.8, 180)): ground("arrow", x, z, .8, 3.6, spin, white)
    for x, z, w in ((-24.5, 16.9, 6.6), (10.2, 16.2, 7.0), (34, 24.4, 6.4)): ground("bar", x, z, .12, w, 90, white)
    # Hall: worn walkway lines and hatching.
    for z in (-3.6, 2.9): ground("bar", 3, z, .12, 38, 90, yellow)
    for x, z in ((-9, 7.8), (21, 7.8)): ground("hatch", x, z, 3.2, 3.0, 0, yellow)
    ground("grid", 6.4, 1.2, 4.2, 4.2, 45, yellow)
    # Tyre marks and tar seams.
    for x, z, length, spin in ((-20, 20.8, 14, 95), (-2.4, 21.0, 12, 80), (16.4, 16.0, 15, 97), (30, 21, 13, 15), (-34, 12.4, 14, 86), (3, 14.6, 13, 92), (-14, -18.4, 13, 91), (20, -19.8, 15, 88), (29, 2, 14, 4), (-22, 2, 13, 2), (21, 3, 9, 6), (-9, 4, 8, -8)):
        for d in (-.8, .8): a = math.radians(spin); ground("tyremark", x + d * math.cos(a), z - d * math.sin(a), .34, length, spin, (1, 1, 1), alpha=.8)
    for x, z, length, spin in ((-30, -18.6, 12, 84), (4, -20.2, 14, 93), (22, -16.8, 10, 70), (38, -19.8, 11, 95), (-14.8, 24.8, 9, 10), (6.6, 19.6, 11, 82), (27, 29.0, 12, 88), (-38, 27.6, 8, 40), (28.6, 13.6, 9, 78), (-24.6, 14.0, 8, 96)): ground("seam", x, z, .22, length, spin)
    for x, z, w, k in ((-8.6, 18.4, 2.4, 0), (2.4, 19.6, 1.8, 1), (19.8, 25.4, 2.2, 0), (-17.9, 19.2, 1.9, 2), (25.9, 20.0, 2.6, 1), (37, 27, 2.0, 0), (-31, 21.9, 2.8, 2), (-34, -17.7, 2.8, 0), (13.4, -17.6, 2.8, 1), (33.4, -21, 2.6, 2), (-1.8, 6.6, 2.0, 0), (9.4, 4.0, 1.6, 1), (-11, 5.0, 2.4, 0), (13.0, 6.9, 1.7, 2), (17, .4, 2.1, 1), (29, 3.6, 2.3, 0), (31, -7.6, 1.8, 2), (-22.8, 4.4, 2.0, 1), (-40, 14.6, 2.6, 0), (5.0, -1.4, 2.4, 2)): ground(f"oil{k}", x, z, w, alpha=.85)
    for x, z in ((-18, -14.9), (-32, -23.8), (22, -23.6), (0, -23.9), (38, -15.2)): ground("gum", x, z, 1.8, y=SW)
    for x, z in ((-27, -20.6), (10, -20.4), (-37, 11.8), (35, 11.4)): ground("damage", x, z, 1.7)
    # Dirt on walls: runs under sills and roofs, moss and splash at the feet.
    def along(z, x0, x1, normal, y0, height, names, step, prob=1.0, offset=.02):
        for x in np.arange(x0 + step / 2, x1, step):
            if RNG.random() < prob:
                name = names[int(RNG.integers(0, len(names)))]; decal(name, x + RNG.normal(0, .3), y0 + height / 2, z + offset * normal[2], normal, step * 1.02, height, 0, (1, 1, 1), float(RNG.uniform(.45, .85)))
    leaks, moss = ["leak0", "leak1", "leak2", "leak3"], ["moss0", "moss1", "moss2"]
    for x0, x1, top in ((-46, -25, 12), (-25, -10, 9), (-6.5, 11.5, 12), (15, 30, 9), (30, 45, 12)): along(-25, x0, x1, (0, 0, 1), top - 2.0, 1.9, leaks, 3.0, .75); along(-25, x0, x1, (0, 0, 1), SW, .8, moss, 3.0, .85, .05)
    along(10, -18, 24, (0, 0, 1), 7.0, 2.0, leaks, 3.0, .8); along(10, -18, -11, (0, 0, 1), .0, .9, moss, 3.0, 1, .06); along(-14, -18, 6, (0, 0, -1), SW, .8, moss, 3, .8, .06); along(-14, 12, 24, (0, 0, -1), SW, .8, moss, 3, .8, .06); along(-35, -45, 45, (0, 0, 1), 0, 1.0, moss, 3, .8, .06); along(-35, -45, 45, (0, 0, 1), 5, 2.4, leaks, 3, .5)
    along(7, -45, -27, (0, 0, 1), 6.8, 2.0, leaks, 3, .8); along(7, -45, -27, (0, 0, 1), 0, .9, moss, 3, .7, .06)
    def side(x, z0, z1, normal, y0, height, names, step, prob=1.0, offset=.02):
        for z in np.arange(z0 + step / 2, z1, step):
            if RNG.random() < prob: decal(names[int(RNG.integers(0, len(names)))], x + offset * normal[0], y0 + height / 2, z, normal, step * 1.02, height, 0, (1, 1, 1), float(RNG.uniform(.45, .85)))
    side(-18, -8, 10, (-1, 0, 0), 7, 2, leaks, 3, .9); side(34, -14, 10, (-1, 0, 0), 9.8, 2.1, leaks, 3, .8); side(34, -14, 10, (-1, 0, 0), 0, .9, moss, 3, .8, .06); side(24, -8, 10, (1, 0, 0), 7, 2, leaks, 3, .8); side(-27, -2, 7, (1, 0, 0), 6.8, 2, leaks, 3, .9); side(-45, 7, 32, (1, 0, 0), 1.6, 1.4, leaks, 3, .8, .06); side(-45, 7, 32, (1, 0, 0), 0, .9, moss, 3, .9, .06)
    for x, y in ((-13.4, 5.2), (-1, 5.3), (14.2, 5.1)): decal("rustrun", x, y, 10.03, (0, 0, 1), .5, 1.8)
    # Writing on the walls.
    for name, x, y, z, normal, w, h in (("spray0", -18.03, 1.7, 7.6, (-1, 0, 0), 2.4, 1.2), ("spray1", -26.97, 1.6, 6.0, (1, 0, 0), 2.0, 1.0), ("spray2", 33.97, 1.8, -5.0, (-1, 0, 0), 2.6, 1.3), ("spray3", -30.0, 1.6, 7.03, (0, 0, 1), 2.4, 1.2), ("spray0", 21.2, 1.7, -34.97, (0, 0, 1), 2.6, 1.3), ("spray2", -12.6, 1.6, -34.97, (0, 0, 1), 2.4, 1.2), ("spray1", 1.0, 1.5, 32.0, (0, 0, -1), .1, .1)): decal(name, x, y, z, normal, w, h, RNG.normal(0, 2))
    for name, x, y, z, normal, s in (("warn1", -26.9, 2.2, 4.8, (1, 0, 0), .34), ("warn3", -6.4, 2.6, 10.03, (0, 0, 1), .55), ("warn0", 18.6, 2.6, 10.03, (0, 0, 1), .55), ("warn1", 33.95, 2.0, 1.1, (-1, 0, 0), .34), ("round", -18.04, 2.3, 3.3, (-1, 0, 0), .55), ("warn2", 24.04, 2.4, 3.4, (1, 0, 0), .4), ("round", 11.4, 2.3, -14.06, (0, 0, -1), .55)): decal(name, x, y, z, normal, s, s)
    for i, (x, z, normal) in enumerate(((-16.4, -14.03, (0, 0, -1)), (-15.7, -14.03, (0, 0, -1)), (3.1, -14.03, (0, 0, -1)), (3.8, -14.03, (0, 0, -1)), (4.5, -14.03, (0, 0, -1)), (-18.03, -9.6, (-1, 0, 0)), (-18.03, -10.3, (-1, 0, 0)), (34 - .03, -12.6, (-1, 0, 0)))): decal(f"poster{i % 6}", x, 1.7, z, normal, .56, .84, RNG.normal(0, 2.5))
    for name, x, y, z, normal, w in (("mural0", 8.5, 1.72, -14.05, (0, 0, -1), 4.0), ("mural1", -8.0, 1.75, -14.05, (0, 0, -1), 2.7), ("mural2", -44.95, 1.75, 12.5, (1, 0, 0), 4.4), ("mural1", 34 - .04, 3.6, 7.6, (-1, 0, 0), 3.4), ("mural2", 12.6, .5, 12.64, (0, 0, 1), 3.0), ("mural0", -9.98, 7.4, -28.0, (1, 0, 0), 4.4), ("mural0", 15 - .02, 7.4, -28.0, (-1, 0, 0), 4.4)): decal(name, x, y, z, normal, w, w * .3, 0, (.86, .84, .76))
    # Shipping marks.
    for c in lay.containers:
        length = 6.06 if c.size == 20 else 12.19; a = math.radians(c.yaw); tint = (.86, .85, .80) if c.color not in ("white", "yellow") else (.12, .13, .15)
        for s in (1, -1):
            n = (s * math.sin(a), 0, s * math.cos(a)); right = (s * math.cos(a), 0, -s * math.sin(a)); at = lambda u, v, off=1.232: (c.x + n[0] * off + right[0] * u, c.y + v, c.z + n[2] * off + right[2] * u)
            decal(f"code{c.size // 40 + (c.color == 'rust')}", *at(length / 2 - 1.0, 2.2), n, 1.25, .47, 0, tint); decal(("brand0", "brand1", "brand2")[len(c.color) % 3], *at(-length * .08, 1.55), n, min(4.4, length * .55), min(1.1, length * .137), 0, tint)
            if not c.far: decal(leaks[int(RNG.integers(0, 4))], *at(0, 2.5 - .45), n, length * .9, .9, 0, (1.4, .9, .6), .6); decal("moss1", *at(0, .4), n, length * .95, .55, 0, (1.2, 1, .8), .7)
        e = (math.cos(a), 0, -math.sin(a))
        if not c.open and not c.far: decal("code0", c.x + e[0] * (length / 2 + .02) - e[2] * -.55, c.y + 2.2, c.z + e[2] * (length / 2 + .02) - e[0] * .55, e, .9, .34, 0, tint); decal("weights", c.x + e[0] * (length / 2 + .02) - e[2] * -.55, c.y + 1.55, c.z + e[2] * (length / 2 + .02) - e[0] * .55, e, .8, .5, 0, tint)


def _scatter(lay: Layout, ground) -> None:
    """Weeds, grit and paper along edges, where wind and neglect leave them."""
    def line(x0, z0, x1, z1, count, spread, kinds, y=0.0, scale=(.8, 1.8)):
        for _ in range(count):
            t = RNG.random(); n = (z1 - z0, x0 - x1); size = math.hypot(*n) or 1; d = abs(RNG.normal(0, spread)); lay.plants.append((kinds[int(RNG.integers(0, len(kinds)))], x0 + (x1 - x0) * t + n[0] / size * d, y, z0 + (z1 - z0) * t + n[1] / size * d, RNG.uniform(0, 360), RNG.uniform(*scale)))
    dry, green = ["grass_dry_a", "grass_dry_b", "grass_dry_a", "grass_a"], ["grass_a", "grass_b", "weed", "dandelion", "nettle", "grass_dry_a"]
    line(-45, 32.1, 45, 32.1, 190, .5, dry, scale=(1.0, 2.4)); line(-44.8, 32, -44.8, 8, 70, .45, dry + green, scale=(1, 2.2)); line(44.7, 10.5, 44.7, 32, 60, .5, dry, scale=(1, 2.4))
    line(-18, 10.05, -12.5, 10.05, 14, .12, green); line(-7, 10.05, -3.6, 10.05, 8, .12, green); line(-45, 7.1, -31, 7.1, 26, .16, green, scale=(1, 2)); line(-46, -34.9, 45, -34.9, 90, .16, green); line(45, -31.05, -45, -31.05, 60, .14, green); line(34 - .05, 9.8, 34 - .05, -13, 26, .13, green); line(-26.9, 6.5, -26.9, -1.5, 12, .14, green); line(-18.1, -7.5, -18.1, 9, 14, .1, green)
    line(-45, -22.38, 45, -22.38, 46, .05, ["grass_b", "weed", "dandelion"], 0, (.6, 1.2)); line(45, -16.02, -45, -16.02, 40, .05, ["grass_b", "weed", "dandelion"], 0, (.6, 1.2))
    for c in lay.containers:
        if c.y > 0 or c.far: continue
        length = 6.06 if c.size == 20 else 12.19; a = math.radians(c.yaw); ca, sa = math.cos(a), -math.sin(a)
        for s in (1, -1): ox, oz = -sa * 1.27 * s, ca * 1.27 * s; line(c.x + ox - ca * length / 2 * s, c.z + oz - sa * length / 2 * s, c.x + ox + ca * length / 2 * s, c.z + oz + sa * length / 2 * s, int(length * 1.1), .05, dry + ["weed"], scale=(.7, 1.6))
    for x, z, name, s in ((-44.0, 31.2, "bush", .8), (-38, 33.6, "bush_tall", 1), (-10.5, 33.8, "bush", .9), (13.6, 33.7, "bush_tall", .9), (33, 33.9, "bush", 1), (44.0, 31.4, "bush", .7), (-47, 22, "bush_tall", 1.2), (47, 21, "bush_tall", 1.1), (47.5, 11, "bush", 1), (-49, -29, "bush_tall", 1.5), (49, -30, "bush_tall", 1.4), (-52, 9, "bush_tall", 1.4), (-9, 34.6, "rooibos", 1.3), (30, 34.2, "rooibos", 1.4)): lay.plants.append((name, x, 0, z, RNG.uniform(0, 360), s))
    spots = [(-44, 44, 10.5, 32), (-44, 44, -22.2, -16.2), (-44, 44, -34.8, -31.2), (-26, -18.4, -13, 9), (24.4, 33.6, -13, 9)]
    for _ in range(150):
        x0, x1, z0, z1 = spots[int(RNG.choice(5, p=[.45, .22, .13, .09, .11]))]; ground(("litter0", "litter1", "litter1", "sand0", "sand1")[int(RNG.integers(0, 5))], RNG.uniform(x0, x1), RNG.uniform(z0, z1), RNG.uniform(1.2, 3.0), alpha=.9)
    for _ in range(130):
        x0, x1, z0, z1 = spots[int(RNG.choice(5, p=[.35, .33, .14, .09, .09]))]; ground(f"paper{int(RNG.integers(0, 2))}", RNG.uniform(x0, x1), RNG.uniform(z0, z1), RNG.uniform(.2, .34), tint=(.9, .88, .82))
    for _ in range(26): ground(("litter1", "sand1", "paper0", "sand0")[int(RNG.integers(0, 4))], RNG.uniform(-17, 23), RNG.uniform(-5, 9), RNG.uniform(.3, 2.0))
    for x in np.arange(-44, 44, 3.4): ground("litter0", x, -22.0 + RNG.normal(0, .1), 2.4, .9, 0); ground("litter0" if RNG.random() < .6 else "sand0", x, -16.4, 2.4, .8, 180)
    for _ in range(34): ground(("litter0", "litter1", "sand1")[int(RNG.integers(0, 3))], RNG.uniform(-44, 44), RNG.choice([-23.9, -15.0]) + RNG.normal(0, .3), RNG.uniform(1, 1.8), y=SW)
