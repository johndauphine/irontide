"""Where everything stands in Saltworks. Pure data and small helpers, no Blender.

Coordinates are game coordinates: metres, X east, Y up, Z south. Yaw is in degrees around +Y.
The builder (level_build.py) turns this into render geometry, collision, navigation and gameplay data.

Plan, north at the top:

    z -35 .. -25   back alley behind the apartment row, with two gaps to the street
    z -25 .. -14   Market Street
    z -14 ..  -8   factory annex: low building whose roof (y = 3) is the rooftop route
    z  -8 ..  10   factory hall, with the west alley and the east court beside it
    z  10 ..  32   container yard, then the quay fence and the harbour
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field

BOUNDS = (-45.0, 45.0, -35.0, 32.5)  # x0, x1, z0, z1 of the playable area
STOREY = 3.0
ROOF_Y = 3.0


@dataclass
class Solid:
    """Oriented collision box. `y` is the bottom. `hidden` ones are pure player clips."""
    x: float; y: float; z: float
    w: float; h: float; d: float
    yaw: float = 0.0
    surface: str = "concrete"
    clip: bool = False
    see: bool = False       # does not block sight (fences, railings)


@dataclass
class Ramp:
    """Sloped slab for stairs: from (x0, y0, z0) to (x1, y1, z1), `w` wide."""
    x0: float; y0: float; z0: float
    x1: float; y1: float; z1: float
    w: float
    surface: str = "metal"


@dataclass
class Facade:
    """Row of 3 m kit modules. Starts at (x, z) and runs `along` its yaw direction.

    Seen from outside, the row runs from right to left, as in the kit. Outward is +Z at yaw 0.
    `rows` holds one string of module codes per storey, bottom first. See level_build.FACTORY and APARTMENT.
    """
    kit: str
    x: float; z: float; yaw: float
    rows: list
    y: float = 0.0
    tint: tuple = (1, 1, 1)
    crown: bool = True
    far: bool = False
    style: str = ""
    coat: tuple | None = None   # tint of old paint over the brick


@dataclass
class Container:
    """Shipping container. (x, z) is the centre, yaw 0 has the long side along X."""
    x: float; z: float; yaw: float
    size: int = 20
    y: float = 0.0
    color: str = "rust"
    open: str = ""          # "", "one" or "both": which door ends are open
    far: bool = False


@dataclass
class Prop:
    name: str
    x: float; y: float; z: float
    yaw: float = 0.0
    scale: float = 1.0
    dynamic: bool = False
    pitch: float = 0.0
    roll: float = 0.0
    tint: tuple = (1, 1, 1)
    explosive: bool = False


@dataclass
class Layout:
    solids: list = field(default_factory=list)
    ramps: list = field(default_factory=list)
    facades: list = field(default_factory=list)
    containers: list = field(default_factory=list)
    props: list = field(default_factory=list)
    parts: list = field(default_factory=list)      # (kind, kwargs) built by dedicated modellers
    enemy: list = field(default_factory=list)
    objectives: list = field(default_factory=list)
    views: dict = field(default_factory=dict)
    ladders: list = field(default_factory=list)    # bottom, top, normal
    emitters: list = field(default_factory=list)   # fires, steam and smoke for the effects system

    def box(self, x0, x1, y0, y1, z0, z1, surface="concrete", **kw):
        """Axis-aligned collision box from its limits."""
        self.solids.append(Solid((x0 + x1) / 2, y0, (z0 + z1) / 2, x1 - x0, y1 - y0, z1 - z0, 0.0, surface, **kw))

    def part(self, kind, **kw):
        self.parts.append((kind, kw))

    def prop(self, name, x, z, yaw=0.0, y=0.0, **kw):
        self.props.append(Prop(name, x, y, z, yaw, **kw))


def stair_rails(lay: Layout) -> None:
    """Collision for the hand rails of the steel stairs. They also keep the navigation from entering at the side."""
    for r in lay.ramps:
        if r.surface != "metal": continue
        run = math.hypot(r.x1 - r.x0, r.z1 - r.z0); fx, fz = (r.x1 - r.x0) / run, (r.z1 - r.z0) / run; n = max(1, round(run / 0.5))
        for side in (-1, 1):
            for k in range(n):
                a, b = k / n, (k + 1) / n; x = r.x0 + (r.x1 - r.x0) * (a + b) / 2 - fz * side * r.w / 2; z = r.z0 + (r.z1 - r.z0) * (a + b) / 2 + fx * side * r.w / 2
                low, high = r.y0 + (r.y1 - r.y0) * a, r.y0 + (r.y1 - r.y0) * b; along = run / n
                lay.solids.append(Solid(x, max(low - 0.05, 0), z, along if fx else 0.05, high + 1.0 - max(low - 0.05, 0), along if fz else 0.05, 0.0, "metal", see=True))


# ---------------------------------------------------------------- buildings

def apartments(lay: Layout) -> None:
    """Market Street, north side: four houses, with two gaps that lead to the back alley."""
    houses = [  # x_right, bays, storeys, tint, style
        (45, 5, 4, (0.93, 0.80, 0.62), "ochre"),
        (30, 5, 3, (0.80, 0.52, 0.40), "terracotta"),
        # gap x 11.5 .. 15
        (11.5, 6, 4, (0.86, 0.84, 0.78), "cream"),
        # gap x -10 .. -6.5
        (-10, 5, 3, (0.60, 0.68, 0.70), "blue"),
        (-25, 7, 4, (0.90, 0.72, 0.52), "sand"),
    ]
    grounds = {"ochre": "sDsWs", "terracotta": "SdSwS", "cream": "WsDSsW", "blue": "sSdSw", "sand": "wDsSwsd"}
    for x, bays, storeys, tint, style in houses:
        upper = [("wbdwbdw", "bwwdwwb", "dwbwdbw")[i % 3][:bays] for i in range(storeys - 1)]
        lay.facades.append(Facade("apartment", x, -25, 0, [grounds[style], *upper], tint=tint, style=style))
        lay.facades.append(Facade("apartment", x - bays * 3, -31, 180, ["pcpwcpp"[:bays], *["wcwpwcw"[:bays]] * (storeys - 1)], tint=tuple(c * 0.92 for c in tint), style=style))
        h = storeys * 3 + 0.75
        lay.box(x - bays * 3, x, 0, h, -31, -25, "plaster")
        lay.part("roof", x0=x - bays * 3, x1=x, z0=-31, z1=-25, y=h - 0.55, finish="tar")
        for end, yaw, xw in ((x, 90, x), (x - bays * 3, -90, x - bays * 3)):
            z = -31 if yaw == 90 else -25
            lay.facades.append(Facade("apartment", xw, z if yaw == -90 else -31, yaw, ["pp"] + ["pw"] * (storeys - 1), tint=tint, style=style))
    # Row behind the back alley closes the north side.
    for x, bays, storeys, tint in ((45, 10, 5, (0.72, 0.62, 0.54)), (15, 10, 4, (0.80, 0.76, 0.70)), (-15, 10, 5, (0.70, 0.55, 0.46))):
        rows = ["spcwspcdsp"[:bays], *[("wcwpwcwwpc", "cwwcwpwcww")[i % 2][:bays] for i in range(storeys - 1)]]
        lay.facades.append(Facade("factory", x, -35, 0, rows, tint=tint, style="rear"))
        lay.box(x - bays * 3, x, 0, storeys * 3 + 1, -37, -35, "brick")


def factory(lay: Layout) -> None:
    """The hall, x -18..24 and z -8..10, and its annex on the street, z -14..-8."""
    # Hall, south front: two gates and tall arched windows (they let the sun shafts in).
    lay.facades.append(Facade("factory", 24, 10, 0, ["GgTTTTTTTTGgTT", "UUUUUUUUUUUUUU", "VVVVVVVVVVVVVV"], tint=(0.92, 0.84, 0.80), style="hall"))
    lay.facades.append(Facade("factory", -18, 10, -90, ["wpGgpw", "wUUUUw", "wVVVVw"], tint=(0.92, 0.84, 0.80), style="hall"))
    lay.facades.append(Facade("factory", 24, -8, 90, ["wpGgpw", "wUUUUw", "wVVVVw"], tint=(0.92, 0.84, 0.80), style="hall"))
    lay.facades.append(Facade("factory", -18, -8, 180, ["..............", "wwwwwwwOwwwwww", "mmmmmmmmmmmmmm"], tint=(0.92, 0.84, 0.80), style="hall", y=0))
    # Annex, street front.
    lay.facades.append(Facade("factory", -18, -14, 180, ["dSspOsWSGgsSpw"], tint=(0.80, 0.74, 0.68), style="annex", coat=(.50, .60, .56)))
    lay.facades.append(Facade("factory", -18, -8, -90, ["wp"], tint=(0.80, 0.74, 0.68), style="annex", coat=(.50, .60, .56)))
    lay.facades.append(Facade("factory", 24, -14, 90, ["pw"], tint=(0.80, 0.74, 0.68), style="annex", coat=(.50, .60, .56)))
    lay.part("hall_shell", x0=-18, x1=24, z0=-8, z1=10, eave=9.0, ridge=11.6)
    lay.part("annex_shell", x0=-18, x1=24, z0=-14, z1=-8, y=ROOF_Y)

    wall = lambda *a, **k: lay.box(*a, "brick", **k)
    # South wall with two gate openings: x 18..24 and x -12..-6 each hold a 6 m gate module.
    for x0, x1 in ((-18, -10.66), (-7.34, 19.34), (22.66, 24)):
        wall(x0, x1, 0, 9, 9.6, 10)
    for x0, x1 in ((-10.66, -7.34), (19.34, 22.66)):
        wall(x0, x1, 2.7, 9, 9.6, 10)
    # West and east walls, one 3.3 m gate each, centred on z = 1.
    for xw in ((-18, -17.6), (23.6, 24)):
        wall(*xw, 0, 9, -8, -0.66); wall(*xw, 0, 9, 2.66, 10); wall(*xw, 2.7, 9, -0.66, 2.66)
    # North wall (hall / annex): corridor at x -6..-3 and loading room at x 9..15, roof door at x 3..4.3.
    for x0, x1 in ((-18, -5.7), (-3.3, 9.5), (14.5, 24)):
        wall(x0, x1, 0, 3, -8.2, -7.8)
    for x0, x1 in ((-18, 3.6), (5.4, 24)):
        wall(x0, x1, 3, 9, -8.2, -7.8)
    wall(3.6, 5.4, 5.35, 9, -8.2, -7.8)
    lay.part("roof_collision")
    # Annex: solid shops, the corridor and the loading room.
    for x0, x1 in ((-18, -6), (-3, 6), (15, 24)):
        lay.box(x0, x1, 0, 2.99, -14, -8.2, "brick")
    lay.box(-18, 24, 2.7, ROOF_Y, -14, -8, "concrete")
    wall(-6, -5.4, 0, 2.7, -14, -13.6); wall(-3.6, -3, 0, 2.7, -14, -13.6); wall(-5.4, -3.6, 2.33, 2.7, -14, -13.6)
    wall(6, 7.35, 0, 2.7, -14, -13.6); wall(10.65, 15, 0, 2.7, -14, -13.6)
    # Roof parapet, open at the stairs and the bridge.
    for x0, x1 in ((-18, 24),):
        lay.box(x0, x1, 3, 3.9, -14.1, -13.8, "brick")
    lay.box(-18, -17.7, 3, 3.9, -9.5, -8, "brick"); lay.box(-18, -17.7, 3, 3.9, -14, -11.1, "brick")
    lay.box(23.7, 24, 3, 3.9, -14, -10.4, "brick"); lay.box(23.7, 24, 3, 3.9, -9, -8, "brick")

    # Mezzanine along the north wall of the hall, stairs at its west end.
    lay.box(-18, 24, 2.8, 3.0, -7.8, -5.4, "metal")
    lay.ramps.append(Ramp(-8.0, 0, -4.7, -13.5, 3.0, -4.7, 1.3))
    lay.box(-15.2, -13.5, 2.8, 3.0, -5.4, -4.05, "metal")
    # The gap holds the top of a ladder.
    lay.box(-13.5, 2.5, 3.0, 4.05, -5.45, -5.4, "metal", see=True); lay.box(3.5, 22.5, 3.0, 4.05, -5.45, -5.4, "metal", see=True)
    lay.box(-17.6, -15.2, 3.0, 4.05, -5.45, -5.4, "metal", see=True)
    lay.box(-15.25, -15.2, 3.0, 4.05, -5.4, -4.05, "metal", see=True)
    lay.box(-15.2, -13.5, 3.0, 4.05, -4.1, -4.05, "metal", see=True)
    lay.ramps.append(Ramp(17.0, 0, -4.7, 22.5, 3.0, -4.7, 1.3))
    lay.box(22.5, 23.6, 2.8, 3.0, -5.4, -4.05, "metal")
    lay.box(22.5, 23.6, 3.0, 4.05, -4.1, -4.05, "metal", see=True)
    for a, b in ((-8.0, -13.5), (17.0, 22.5)):
        lay.part("stairs", x0=a, z0=-4.7, x1=b, z1=-4.7, y=3.0, w=1.3, landing=(min(b, b + (1.1 if b > 0 else -1.7)), max(b, b + (1.1 if b > 0 else -1.7)), -5.4, -4.05))
    lay.part("mezzanine", x0=-17.6, x1=23.6, z0=-7.8, z1=-5.4, y=3.0)
    for x in range(-15, 24, 6):
        lay.box(x - 0.1, x + 0.1, 0, 2.8, -5.6, -5.4, "metal")
    # Columns of the hall.
    for x in (-12, -6, 0, 6, 12, 18):
        lay.box(x - 0.15, x + 0.15, 0, 9, 1.0, 1.3, "metal")

    # East stairs from the annex roof to the court.
    lay.ramps.append(Ramp(24.75, 0, -4.6, 24.75, 3.0, -9.0, 1.4))
    lay.box(24, 25.5, 2.85, 3.0, -10.4, -9.0, "metal")
    lay.part("stairs", x0=24.75, z0=-4.6, x1=24.75, z1=-9.0, y=3.0, w=1.4, landing=(24, 25.5, -10.4, -9.0))
    # West bridge over the alley.
    lay.box(-26, -18, 2.85, 3.0, -11.1, -9.5, "metal")
    for z in (-11.1, -9.55):
        lay.box(-26, -18, 3.0, 4.05, z, z + 0.05, "metal", see=True)
    lay.part("bridge", x0=-26, x1=-18, z0=-11.1, z1=-9.5, y=3.0)


def west_block(lay: Layout) -> None:
    """Pump house: a low part with a usable roof and a tall part, west of the alley."""
    tint = (0.78, 0.76, 0.72); coat = (.86, .80, .68)
    lay.facades.append(Facade("factory", -45, -14, 180, ["pSwdSw"], tint=tint, style="pump", coat=coat))       # street side
    lay.facades.append(Facade("factory", -27, -14, 90, ["wpdp"], tint=tint, style="pump", coat=coat))
    lay.facades.append(Facade("factory", -27, 7, 0, ["pwppGg", "wcwwcw", "cwwcwc"], tint=(0.80, 0.72, 0.64), style="pump"))
    lay.facades.append(Facade("factory", -27, -2, 90, ["pwd", "wcw", "cwc"], tint=(0.80, 0.72, 0.64), style="pump"))
    lay.facades.append(Facade("factory", -45, -2, 180, ["......", "wcwwcw", "cwwcwc"], tint=(0.80, 0.72, 0.64), style="pump"))
    lay.box(-45, -27, 0, 3.0, -14, -2, "brick")
    lay.box(-45, -27, 0, 9.5, -2, 7, "brick")
    lay.box(-45, -27, 3.0, 3.9, -14.1, -13.8, "brick")
    lay.box(-27.3, -27, 3.0, 3.9, -14, -11.1, "brick"); lay.box(-27.3, -27, 3.0, 3.9, -7.2, -2, "brick")
    lay.box(-45.2, -45, 3.0, 5.4, -14, -2, "brick")
    lay.box(-27, -26, 2.85, 3.0, -11.1, -7.6, "metal")
    lay.ramps.append(Ramp(-26.35, 0, -2.6, -26.35, 3.0, -7.6, 1.3))
    lay.part("stairs", x0=-26.35, z0=-2.6, x1=-26.35, z1=-7.6, y=3.0, w=1.3, landing=(-27, -25.7, -11.1, -7.6))
    lay.part("roof", x0=-45, x1=-27, z0=-14, z1=-2, y=3.0, finish="tar", walk=True)
    lay.part("roof", x0=-45, x1=-27, z0=-2, z1=7, y=9.1, finish="tar")


def east_block(lay: Layout) -> None:
    """Tall warehouse that closes the loading court."""
    tint = (0.72, 0.68, 0.64)
    lay.facades.append(Facade("factory", 34, 10, -90, ["pGgwpTTd", "wUUwwUUw", "cUUccUUc", "mVVmmVVm"], tint=tint, style="ware"))
    lay.facades.append(Facade("factory", 46, 10, 0, ["wGgw", "wwww", "cwwc", "mccm"], tint=tint, style="ware"))
    lay.facades.append(Facade("factory", 34, -14, 180, ["wSdp", "wwww", "cwwc", "mccm"], tint=tint, style="ware"))
    lay.box(34, 46, 0, 12.6, -14, 10, "brick")
    lay.part("roof", x0=34, x1=46, z0=-14, z1=10, y=12.1, finish="tar")


# ---------------------------------------------------------------- yard

def yard(lay: Layout) -> None:
    c = lay.containers
    def stack(x, z, yaw, size, colors, **kw):
        for i, color in enumerate(colors):
            c.append(Container(x + (0.07 * i if i % 2 else 0), z, yaw, size, 2.59 * i, color, **(kw if i == 0 else {})))
    stack(-36, 24.5, 90, 20, ["blue", "rust"])
    stack(-30.5, 18.5, 0, 40, ["green"])
    stack(-24, 27, 0, 40, ["red", "white"])
    stack(-20.5, 15.2, 0, 20, ["yellow"])
    stack(-12, 22, 90, 40, ["teal", "red"])
    stack(-4, 28, 0, 20, ["white"])
    stack(-2.5, 17, 0, 20, ["rust"], open="both")
    stack(5, 23.5, 90, 20, ["blue", "yellow", "rust"])
    stack(14.6, 27.6, 0, 40, ["orange", "blue"])
    stack(13.5, 18.5, 0, 20, ["green"])
    stack(24, 22, 90, 40, ["red", "white"])
    stack(31.5, 28, 0, 20, ["blue"], open="one")
    stack(32.5, 16, 0, 20, ["white"])
    stack(39.5, 23, 90, 20, ["rust", "green"])
    # Outside the fence: stacks that frame the harbour.
    # Leave the centre berth one container high to keep the apron and ship visible.
    for x, colors, size in ((-38, ["red", "blue", "white"], 40), (-24.5, ["green", "rust"], 40), (-1, ["teal"], 40),
                            (24, ["rust", "blue"], 40), (39, ["yellow", "red", "green"], 40)):
        stack(x, 35, 0, size, colors, far=True)
    for x, z, colors in ((-49, 27, ["white", "red", "blue"]), (-49, 14.5, ["orange", "green"]), (49.5, 14, ["blue", "red", "rust"]), (49.5, 27.5, ["white", "teal"])):
        stack(x, z, 90, 40, colors, far=True)
    for item in c:
        length = 6.06 if item.size == 20 else 12.19
        if item.open == "both":
            # Walk-through container: two sides, roof and floor.
            lay.box(item.x - length / 2, item.x + length / 2, 0, 2.59, item.z - 1.22, item.z - 1.15, "metal")
            lay.box(item.x - length / 2, item.x + length / 2, 0, 2.59, item.z + 1.15, item.z + 1.22, "metal")
            lay.box(item.x - length / 2, item.x + length / 2, 2.45, 2.59, item.z - 1.22, item.z + 1.22, "metal")
            lay.box(item.x - length / 2, item.x + length / 2, 0, 0.12, item.z - 1.15, item.z + 1.15, "wood")
        elif not item.far:
            lay.solids.append(Solid(item.x, item.y, item.z, length, 2.59, 2.44, item.yaw, "metal"))
    # Quay fence, west wall and east fence.
    lay.part("fence", x0=-45, z0=32.4, x1=45, z1=32.4)
    lay.box(-45, 45, 0, 6, 32.4, 32.6, "metal", clip=True, see=True)
    lay.part("yardwall", x0=-45, z0=7, x1=-45, z1=32.4, h=3.0)
    lay.box(-45.3, -45, 0, 6, 7, 32.6, "concrete")
    lay.part("fence", x0=45, z0=10, x1=45, z1=32.4)
    lay.box(45, 45.2, 0, 6, 10, 32.6, "metal", clip=True, see=True)
    # Ends of the street and of the back alley.
    for x in (-45.2, 45):
        lay.box(x, x + 0.2, 0, 6, -35, -14, "concrete", clip=True, see=True)
    # Low concrete loading dock south of the hall: useful height variation.
    lay.box(0, 16, 0, 0.9, 10, 12.6, "concrete")
    lay.ramps.append(Ramp(-3.6, 0, 11.3, 0, 0.9, 11.3, 2.6, "concrete"))
    lay.part("dock", x0=0, x1=16, z0=10, z1=12.6, h=0.9, ramp=3.6)


def gameplay(lay: Layout) -> None:
    lay.enemy = [(-42, 0, -20), (42, 0, -20), (13.2, 0, -33), (-8.3, 0, -33), (-41, 0, 29), (41, 0, 29), (-42, 0, 10), (42, 0, 12.5),
                 (29, 0, -11), (-22, 0, -12), (20, 0, 30), (-15, 0, 30.5), (8, 0, 30.5), (-36, 3, -8), (20, 0, 4), (-30, 0, 30), (30, 0, 7.5), (-35, 0, -33), (36, 0, -33)]
    lay.objectives = [
        dict(id="comms", label="Relay cabinet", position=(29.5, 0, 2.5), radius=3),
        dict(id="crane", label="Crane controls", position=(4, 0, 4), radius=3),
        dict(id="manifest", label="Harbour office", position=(-34, 0, 13), radius=3),
        dict(id="market", label="Market checkpoint", position=(3, 0, -19), radius=3.5),
        dict(id="ammo_yard", label="Ammo", position=(-6.5, 0, 13.6), radius=1.8, kind="ammo"),
        dict(id="ammo_hall", label="Ammo", position=(15.5, 0, 6.8), radius=1.8, kind="ammo"),
        dict(id="ammo_street", label="Ammo", position=(-21, 0, -15.3), radius=1.8, kind="ammo"),
    ]
    lay.ladders = [dict(bottom=(19.5, 0.12, -14.2), top=(19.5, 3.92, -14.2), normal=(0, 0, -1)), dict(bottom=(3.0, 0, -5.34), top=(3.0, 3.0, -5.34), normal=(0, 0, 1))]
    for item in lay.ladders: lay.part("ladder", **item)
    lay.emitters = [dict(type=t, position=p, scale=s) for t, p, s in (
        ("barrel", (-6.6, 0.95, -19.3), 1.0), ("barrel", (-39.0, 0.9, 27.6), 1.0), ("barrel", (31.2, 0.9, -33.4), 0.9), ("embers", (-6.6, 1.1, -19.3), 1.0),
        ("steam", (-20.0, 0.05, -20.0), 0.9), ("steam", (24.0, 0.05, -19.0), 0.8), ("steam", (3.2, 3.9, -8.8), 0.9), ("steam", (29.0, 6.3, 6.2), 0.8), ("steam", (-14.4, 0.2, -34.6), 0.8), ("steam", (-31.0, 3.9, -4.4), 0.8),
        ("smoke", (-52.4, 1.0, -18.6), 1.3), ("smoke", (54.0, 1.0, -17.6), 1.2), ("haze", (3, 1.5, 1), 1.0), ("haze", (28, 1.0, -4), 1.0), ("haze", (-22, 1.0, 0), 1.0),
        ("column", (-72, 14, -66), 1.3), ("column", (78, 10, -70), 1.1), ("column", (40, 8, 92), 0.9))]
    v = lambda p, t, fov=68: dict(position=list(p), target=list(t), fov=fov)
    lay.views = {
        "yard": v((-39.5, 1.7, 12.2), (-8, 2.6, 21)),
        "street": v((-31.5, 1.7, -16.4), (10, 3.4, -21.5)),
        "spawn": v((-13.35, 1.7, 13.25), (8, 2.6, 12.5)),
        "factory": v((-15.8, 1.7, 7.8), (12, 2.4, -3)),
        "alley": v((-22.2, 1.7, 8.8), (-22.4, 3.0, -20)),
        "rooftop": v((-15.5, 4.7, -10.4), (14, 3.2, -19)),
        "overview": v((-47, 17, 34), (0, 0, 0), 62),
        "containers": v((-17.5, 1.7, 30.4), (2, 2.6, 14)),
        "court": v((28.8, 1.7, 13.5), (28.5, 3.2, -14)),
        "backalley": v((-7.6, 1.7, -33), (18, 3, -33)),
        "market": v((26, 1.7, -18), (-12, 3.4, -22.5)),
        "mezzanine": v((20, 4.7, -6.8), (-8, 1.6, 4)),
        "harbour": v((-6.5, 1.7, 14), (4, 4, 34)),
        "crossroads": v((17.6, 1.7, 23), (-10, 2.2, 12)),
        "tunnel": v((2.0, 1.7, 17.5), (-12, 1.7, 16.6)),
        "highstreet": v((40, 9, -16), (0, 2, -21), 60),
        "highyard": v((30, 11, 31), (-10, 0, 8), 62),
    }


FLOORS = [  # x0, x1, z0, z1, top, surface: the flat walkable ground, without overlaps
    (-46, 46, -37, -25, 0.0, "concrete"),
    (-46, 46, -25, -22.4, 0.12, "concrete"),
    (-46, 46, -22.4, -16.0, 0.0, "asphalt"),
    (-46, 46, -16.0, -14.0, 0.12, "concrete"),
    (-46, -18, -14, 10, 0.0, "asphalt"), (-18, 24, -14, 10, 0.0, "concrete"), (24, 46, -14, 10, 0.0, "concrete"),
    (-46, -38, 10, 33, 0.0, "dirt"), (-38, 46, 10, 29.8, 0.0, "asphalt"), (-38, 46, 29.8, 33, 0.0, "dirt"),
]


def build() -> Layout:
    """The complete layout. Dressing (props, decals) is added by level_dressing."""
    lay = Layout()
    apartments(lay)
    factory(lay)
    west_block(lay)
    east_block(lay)
    yard(lay)
    gameplay(lay)
    stair_rails(lay)
    return lay
