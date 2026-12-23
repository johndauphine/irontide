"""The KV-4 Harrow: a modern 5.56 mm rifle with a slotted handguard, modelled from scratch.

Used by weapons_kit.py, which bakes and paints it. Game space: metres, Y up, muzzle toward -Z, origin at the grip.
The bore is y = 0.0525 and the rail top y = 0.0835, so the optic, the magazine and the clips keep their places.
"""
from __future__ import annotations

import math

import numpy as np
from mathutils import Matrix
from PIL import Image, ImageDraw, ImageFont

import weapons_texlib as tx
from weapons_kit import ANODISED, BRASS, COAT, EARTH, PHOSPHATE, POLYMER, RUBBER, STEEL, box, cut, dense, extrude, lathe, profile, soften, turn_x

BORE = 0.0525
REAR, FRONT = 0.0360, -0.1720            # Ends of the upper receiver.
GUARD_FRONT, MUZZLE = -0.4300, -0.5150
RAIL = [(0.0086, 0.0742), (0.0106, 0.0764), (0.0106, 0.0790), (0.0079, 0.0818), (0.0079, 0.0835)]


def turn_y(degrees):
    return Matrix.Rotation(math.radians(degrees), 4, "Y")


def turn_z(degrees):
    return Matrix.Rotation(math.radians(degrees), 4, "Z")


def slots(z0, z1):
    """Cross slots of an accessory rail, 5.2 mm wide every 10 mm, on one shared grid."""
    first = math.ceil(z0 / 0.010)
    return [box((0.05, 0.0062, 0.0052), (0, 0.0835, i * 0.010 + 0.005), ANODISED, 0) for i in range(first, int(z1 / 0.010))]


def capsule(length, width, depth, at, material=ANODISED, rotation=None):
    """A slot with round ends along Z, cut into a face that looks along local X."""
    points = [(math.cos(a) * width / 2 + sign * (length - width) / 2, math.sin(a) * width / 2)
              for sign, start in ((1, -90), (-1, 90)) for a in (math.radians(start + k * 22.5) for k in range(9))]
    obj = profile(points, depth, material, 0)
    matrix = Matrix.Translation(at) @ (rotation or Matrix.Identity(4))
    obj.data.transform(matrix)
    return obj


def screw(x, y, z, radius=0.0022, side=1, socket=True):
    """Button-head screw on a side face."""
    head = lathe([(x, radius), (x + side * 0.0007, radius), (x + side * 0.0012, radius * 0.72), (x + side * 0.0012, 0.0)], PHOSPHATE, (y, z), axis="x", count=18)
    if socket:
        cut(head, lathe([(x + side * 0.0004, radius * 0.48), (x + side * 0.0030, radius * 0.48)], PHOSPHATE, (y, z), axis="x", count=6))
    return head


def pin(y, z, half, radius):
    """Cross pin with a dished, chamfered end on both sides."""
    return lathe([(-half - 0.0002, 0.0), (-half - 0.0005, radius * 0.62), (-half - 0.0005, radius * 0.82), (-half, radius), (half, radius), (half + 0.0005, radius * 0.82), (half + 0.0005, radius * 0.62), (half + 0.0002, 0.0)], PHOSPHATE, (y, z), axis="x", count=24)


def upper():
    section = [(0.0138, 0.0372), (0.0156, 0.0392), (0.0163, 0.0430), (0.0163, 0.0600), (0.0148, 0.0655), (0.0118, 0.0702), (0.0086, 0.0712), *RAIL]
    body = extrude(section, FRONT, REAR, COAT, 0.0009, 2)
    # The rear steps down behind the rail, where the charging handle sits.
    cut(body, *slots(FRONT, 0.012), box((0.05, 0.0200, 0.0300), (0, 0.0850, 0.0300), COAT, 0, 1, turn_x(0)),
        box((0.0150, 0.0100, 0.0600), (0, 0.0700, 0.0400), COAT, 0),
        lathe([(-0.18, 0.0120), (-0.15, 0.0120)], COAT, (0, BORE), count=32))
    # Ejection port with its hinged cover, the brass deflector and the forward assist.
    cut(body, box((0.0140, 0.0165, 0.0600), (0.0140, 0.0545, -0.0960), COAT, 0.0))
    # Long milled relief on each side, which breaks up the slab.
    for side in (-1, 1):
        cut(body, *[box((0.0016, 0.0052, length), (side * 0.0166, 0.0625, z), COAT, 0, 1, turn_z(side * 14)) for z, length in ((-0.1460, 0.0300), (0.0060, 0.0360))])
    cut(body, box((0.0014, 0.0140, 0.0900), (-0.0166, 0.0500, -0.0950), COAT, 0))
    cover = box((0.0016, 0.0155, 0.0610), (0.0185, 0.0385, -0.0960), COAT, 0.0006, 2, turn_z(16))
    rod = lathe([(-0.1290, 0.0012), (-0.0630, 0.0012)], PHOSPHATE, (0.0172, 0.0450), count=12)
    latch = box((0.0016, 0.0060, 0.0080), (0.0194, 0.0355, -0.0960), PHOSPHATE, 0.0005, 2, turn_z(16))
    deflector = profile([(-0.0640, 0.0455), (-0.0480, 0.0455), (-0.0450, 0.0520), (-0.0520, 0.0610), (-0.0640, 0.0625)], 0.0085, COAT, 0.0016, 3, 0.0185)
    assist = lathe([(0.0010, 0.0066), (0.0260, 0.0066), (0.0270, 0.0056), (0.0270, 0.0048), (0.0310, 0.0048), (0.0320, 0.0062), (0.0350, 0.0062), (0.0360, 0.0050), (0.0360, 0.0)], COAT, (0.0170, 0.0560), count=32)
    # Handguard collar with clamp ears.
    collar = lathe([(FRONT - 0.0001, 0.0150), (FRONT - 0.0001, 0.0172), (FRONT + 0.0030, 0.0178), (FRONT + 0.0085, 0.0178), (FRONT + 0.0100, 0.0168), (FRONT + 0.0100, 0.0150)], COAT, (0, BORE), count=48, closed=True)
    pins = [lathe([(-0.0172, 0.0), (-0.0174, 0.0030), (-0.0168, 0.0034), (-0.0150, 0.0034)], PHOSPHATE, (0.0405, z), axis="x", count=20) for z in ()]
    return [body, cover, rod, latch, deflector, assist, collar, *pins]


def lower():
    main = profile([(-0.0880, 0.0374), (-0.0880, 0.0130), (-0.0830, 0.0098), (-0.0310, 0.0098), (-0.0250, 0.0060), (-0.0215, -0.0040), (0.0060, -0.0040), (0.0130, 0.0040), (0.0210, 0.0150), (0.0290, 0.0215), (0.0395, 0.0265), (0.0430, 0.0310), (0.0430, 0.0374)], 0.0268, COAT, 0.0022, 3)
    well = profile([(-0.1640, 0.0374), (-0.1650, 0.0330), (-0.1610, 0.0250), (-0.1602, 0.0020), (-0.1645, -0.0080), (-0.1640, -0.0112), (-0.0868, -0.0140), (-0.0848, -0.0110), (-0.0860, 0.0000), (-0.0850, 0.0374)], 0.0296, COAT, 0.0026, 3)
    lip = profile([(-0.1660, -0.0058), (-0.1668, -0.0112), (-0.0850, -0.0145), (-0.0836, -0.0092)], 0.0322, COAT, 0.0012, 2)
    hole = box((0.0232, 0.0640, 0.0645), (0, 0.0100, -0.1225), COAT, 0)
    hole2 = box((0.0232, 0.0640, 0.0645), (0, 0.0100, -0.1225), COAT, 0)
    # Sunken panels with a raised frame, and grip cuts at the front of the well.
    panels = []
    for side in (-1, 1):
        panels += [profile([(-0.1530, 0.0290), (-0.1530, 0.0040), (-0.1490, -0.0010), (-0.1020, -0.0032), (-0.0965, 0.0020), (-0.0965, 0.0190), (-0.1060, 0.0290)], 0.0014, COAT, 0, 1, side * 0.0150)]
        panels += [box((0.0030, 0.0150, 0.0014), (side * 0.0150, 0.0090, -0.1562 - i * 0.0028), COAT, 0) for i in range(2)]
    cut(well, hole, *panels)
    cut(lip, hole2)
    for side in (-1, 1):
        cut(main, profile([(-0.0780, 0.0290), (-0.0780, 0.0180), (-0.0720, 0.0140), (-0.0400, 0.0140), (-0.0350, 0.0190), (-0.0350, 0.0290)], 0.0010, COAT, 0, 1, side * 0.0136))
    # Tower that holds the buffer tube, with the stepped ring around it.
    tower = lathe([(0.0290, 0.0175), (0.0300, 0.0186), (0.0420, 0.0186), (0.0432, 0.0176), (0.0432, 0.0)], COAT, (0, 0.0475), count=48)
    cut(tower, box((0.06, 0.0400, 0.0600), (0, 0.0865, 0.0400), COAT, 0))
    guard = profile([(-0.0870, -0.0090), (-0.0870, -0.0125), (-0.0820, -0.0170), (-0.0760, -0.0212), (-0.0420, -0.0212), (-0.0330, -0.0175), (-0.0215, -0.0060), (-0.0215, -0.0010), (-0.0260, -0.0030), (-0.0360, -0.0140), (-0.0430, -0.0176), (-0.0740, -0.0176), (-0.0800, -0.0130)], 0.0120, COAT, 0.0014, 2)
    parts = [main, well, lip, tower, guard]
    for y, z, half, radius in ((0.0310, 0.0270, 0.0142, 0.0036), (0.0318, -0.1580, 0.0156, 0.0036), (0.0215, -0.0350, 0.0136, 0.0019), (0.0235, -0.0560, 0.0136, 0.0019), (0.0040, -0.0850, 0.0066, 0.0013)):
        parts.append(pin(y, z, half, radius))
    for y, z, x in ((0.0310, 0.0270, -0.0134), (0.0318, -0.1580, -0.0148)):   # Raised bosses around the takedown pins.
        parts += [lathe([(x * s, 0.0058), (x * s + s * -0.0010, 0.0058), (x * s + s * -0.0015, 0.0050), (x * s + s * -0.0015, 0.0036)], COAT, (y, z), axis="x", count=32) for s in (1, -1)]
    # Selector: a round hub with a tapered paddle, both sides.
    for side in (-1, 1):
        hub = lathe([(side * 0.0130, 0.0056), (side * 0.0150, 0.0056), (side * 0.0157, 0.0048), (side * 0.0157, 0.0)], PHOSPHATE, (0.0245, -0.0080), axis="x", count=28)
        cut(hub, lathe([(side * 0.0153, 0.0016), (side * 0.0200, 0.0016)], PHOSPHATE, (0.0245, -0.0080), axis="x", count=6))
        paddle = profile([(-0.0080, 0.0290), (-0.0115, 0.0285), (-0.0245, 0.0268), (-0.0262, 0.0252), (-0.0262, 0.0232), (-0.0245, 0.0220), (-0.0115, 0.0205), (-0.0080, 0.0200)], 0.0030, PHOSPHATE, 0.0008, 2, side * 0.0158)
        cut(paddle, *[box((0.0012, 0.0100, 0.0009), (side * 0.0174, 0.0245, -0.0250 + i * 0.0020), PHOSPHATE, 0) for i in range(4)])
        parts += [hub, paddle]
    # Bolt catch: a long lever with a ribbed upper paddle and a round lower pad.
    parts += [profile([(-0.0890, 0.0400), (-0.0775, 0.0400), (-0.0765, 0.0385), (-0.0770, 0.0300), (-0.0800, 0.0280), (-0.0805, 0.0170), (-0.0785, 0.0150), (-0.0785, 0.0080), (-0.0805, 0.0062), (-0.0868, 0.0062), (-0.0888, 0.0080), (-0.0888, 0.0150), (-0.0868, 0.0170), (-0.0865, 0.0280), (-0.0898, 0.0300), (-0.0900, 0.0385)], 0.0030, PHOSPHATE, 0.0009, 2, -0.0164)]
    cut(parts[-1], *[box((0.0014, 0.0011, 0.02), (-0.0181, 0.0320 + i * 0.0022, -0.0835), PHOSPHATE, 0) for i in range(3)])
    parts += [box((0.0040, 0.0040, 0.0150), (-0.0148, 0.0225, -0.0835), COAT, 0.0008), lathe([(-0.0905, 0.0010), (-0.0765, 0.0010)], PHOSPHATE, (-0.0165, 0.0225), count=12)]
    # Magazine release: a fence and button on the right, the lever on the left.
    parts += [lathe([(0.0136, 0.0046), (0.0160, 0.0046), (0.0165, 0.0040), (0.0165, 0.0)], PHOSPHATE, (0.0180, -0.0790), axis="x", count=24, flutes=0),
              profile([(-0.0990, 0.0218), (-0.0990, 0.0150), (-0.0960, 0.0130), (-0.0905, 0.0130), (-0.0900, 0.0218)], 0.0020, PHOSPHATE, 0.0006, 2, -0.0153),
              profile([(-0.0880, 0.0260), (-0.0700, 0.0260), (-0.0690, 0.0240), (-0.0860, 0.0238)], 0.0040, COAT, 0.0006, 2, 0.0145)]
    return parts


def trigger():
    return [profile([(-0.0480, 0.0120), (-0.0560, 0.0120), (-0.0565, 0.0040), (-0.0585, -0.0030), (-0.0620, -0.0100), (-0.0605, -0.0135), (-0.0575, -0.0140), (-0.0545, -0.0090), (-0.0520, -0.0010)], 0.0064, PHOSPHATE, 0.0014, 3)]


def grip():
    body = profile([(-0.0200, -0.0015), (-0.0205, -0.0120), (-0.0160, -0.0175), (-0.0120, -0.0230), (0.0010, -0.0450), (0.0110, -0.0660), (0.0205, -0.0880), (0.0230, -0.0930), (0.0290, -0.0945), (0.0560, -0.0865), (0.0580, -0.0820),
                    (0.0500, -0.0600), (0.0405, -0.0380), (0.0330, -0.0190), (0.0310, -0.0080), (0.0350, 0.0010), (0.0440, 0.0090), (0.0440, 0.0120), (0.0330, 0.0145), (0.0230, 0.0120), (0.0090, -0.0010)], 0.0290, EARTH, 0.0085, 5)
    soften(body)
    cut(body, *[box((0.05, 0.0016, 0.0016), (0, -0.0250 - i * 0.0085, -0.0112 + i * 0.0040), EARTH, 0, 1, turn_x(-25)) for i in range(6)])  # Ridges on the front strap.
    cut(body, box((0.0180, 0.0200, 0.0220), (0, -0.0960, 0.0400), EARTH, 0, 1, turn_x(-16)))
    plate = box((0.0200, 0.0030, 0.0270), (0, -0.0878, 0.0385), POLYMER, 0.0008, 2, turn_x(-16))
    return [body, plate]


def charging_handle():
    """T-shaped handle with an extended, serrated latch on the left. It lies in the channel behind the rail."""
    shaft = box((0.0125, 0.0065, 0.0560), (0, 0.0716, 0.0080), ANODISED, 0.0010)
    wings = profile([(0.0330, 0.0672), (0.0335, 0.0752), (0.0395, 0.0762), (0.0450, 0.0752), (0.0455, 0.0672)], 0.0360, ANODISED, 0.0014, 3)
    cut(wings, box((0.0170, 0.0040, 0.0060), (0, 0.0768, 0.0455), ANODISED, 0), *[box((0.02, 0.02, 0.0070), (side * 0.0230, 0.0710, 0.0330), ANODISED, 0, 1, turn_y(side * -28)) for side in (-1, 1)])
    parts = [shaft, wings]
    for side, reach in ((-1, 0.0120), (1, 0.0070)):
        x = side * (0.0178 + reach / 2)
        latch = extrude([(-reach / 2 - 0.0030, 0.0680), (reach / 2 - 0.0010, 0.0676), (reach / 2, 0.0690), (reach / 2, 0.0738), (reach / 2 - 0.0010, 0.0750), (-reach / 2 - 0.0030, 0.0746)], 0.0345, 0.0438, ANODISED, 0.0010, 2, mirror=False)
        if side < 0:
            latch.data.transform(Matrix.Diagonal((-1, 1, 1, 1)))
            latch.data.flip_normals()
        latch.data.transform(Matrix.Translation((x, 0, 0)))
        cut(latch, *[box((0.0009, 0.0040, 0.02), (side * (0.0205 + i * 0.0022), 0.0765, 0.0400), ANODISED, 0) for i in range(int(reach / 0.0024))], *[box((0.0009, 0.02, 0.0040), (side * (0.0205 + i * 0.0022), 0.0710, 0.0452), ANODISED, 0) for i in range(int(reach / 0.0024))])
        parts.append(latch)
    parts.append(lathe([(0.0748, 0.0016), (0.0766, 0.0016), (0.0768, 0.0)], PHOSPHATE, (-0.0150, 0.0395), axis="y", count=14))
    return parts


def handguard():
    """Slim free-floating tube with a full top rail and M-LOK style slots on seven faces."""
    section = [(0.0085, 0.0298), (0.0150, 0.0345), (0.0197, 0.0425), (0.0197, 0.0600), (0.0150, 0.0690), (0.0086, 0.0716), *RAIL]
    body = extrude(section, GUARD_FRONT, FRONT - 0.0004, ANODISED, 0.0010, 2)
    cut(body, *slots(GUARD_FRONT + 0.012, FRONT - 0.002), lathe([(GUARD_FRONT - 0.01, 0.0158), (FRONT + 0.01, 0.0158)], ANODISED, (0, 0.0510), count=40))
    # Slanted nose: the lower half ends further back.
    cut(body, box((0.08, 0.0500, 0.0500), (0, 0.0200, GUARD_FRONT - 0.0190), ANODISED, 0, 1, turn_x(-24)))
    centres = [GUARD_FRONT + 0.0300 + i * 0.0400 for i in range(6)]
    for i, z in enumerate(centres):
        cutters = [capsule(0.0320, 0.0070, 0.0140, (side * 0.0197, 0.0512, z)) for side in (-1, 1)]
        cutters.append(capsule(0.0320, 0.0070, 0.0140, (0, 0.0298, z), rotation=turn_z(90)))
        for side in (-1, 1):
            cutters.append(capsule(0.0240, 0.0046, 0.0120, (side * 0.0176, 0.0652, z + 0.0), rotation=turn_z(side * 28)))
            cutters.append(capsule(0.0240, 0.0052, 0.0120, (side * 0.0170, 0.0372, z + 0.0), rotation=turn_z(side * -58)))
        cut(body, *cutters)
    dense([body], 0.62)
    # Clamp section behind the slots: cross screws, an anti-rotation tab and a sling socket.
    clamp = [screw(side * 0.0197, 0.0385, FRONT - 0.0080 - i * 0.0110, 0.0023, side) for side in (-1, 1) for i in range(2)]
    socket = [lathe([(side * 0.0195, 0.0052), (side * 0.0203, 0.0052), (side * 0.0203, 0.0036), (side * 0.0170, 0.0036)], PHOSPHATE, (0.0560, FRONT - 0.0110), axis="x", count=32) for side in (-1, 1)]
    cover = [box((0.0020, 0.0090, 0.0700), (0.0202, 0.0512, z), POLYMER, 0.0008, 2) for z in (-0.3300,)]
    cut(cover[0], *[box((0.0010, 0.0013, 0.0640), (0.0215, 0.0482 + i * 0.0020, -0.3300), POLYMER, 0) for i in range(4)])
    return [body, *clamp, *socket, *cover]


def barrel():
    tube = lathe([(-0.1700, 0.0), (-0.1700, 0.0095), (-0.3000, 0.0095), (-0.3050, 0.0086), (-0.4180, 0.0086), (-0.4190, 0.0079), (-0.4590, 0.0079), (-0.4590, 0.0)], PHOSPHATE, (0, BORE), count=32)
    gas = lathe([(-0.1700, 0.0024), (-0.3300, 0.0024)], STEEL, (0, BORE + 0.0140), count=12)
    block = profile([(-0.3260, BORE - 0.0110), (-0.3260, BORE + 0.0150), (-0.3480, BORE + 0.0150), (-0.3520, BORE + 0.0110), (-0.3520, BORE - 0.0110)], 0.0190, PHOSPHATE, 0.0030, 2)
    # Muzzle device: a crush washer, a hex shoulder and three angled ports each side.
    washer = lathe([(-0.4560, 0.0), (-0.4560, 0.0098), (-0.4595, 0.0098), (-0.4595, 0.0)], PHOSPHATE, (0, BORE), count=32)
    brake = lathe([(-0.4595, 0.0050), (-0.4595, 0.0105), (-0.4610, 0.0112), (-0.4680, 0.0112), (-0.4700, 0.0104), (-0.5060, 0.0104), (-0.5075, 0.0112), (-0.5130, 0.0112), (MUZZLE, 0.0098), (MUZZLE, 0.0046), (-0.5080, 0.0036)], PHOSPHATE, (0, BORE), count=48, closed=True)
    cut(brake, *[box((0.05, 0.0092, 0.0068), (0, BORE + 0.0005, -0.4765 - i * 0.0115), PHOSPHATE, 0, 1, turn_x(0)) for i in range(3)],
        *[box((0.0030, 0.02, 0.0045), (x, BORE + 0.0110, -0.4790 - i * 0.0115), PHOSPHATE, 0) for i in range(2) for x in (-0.0040, 0.0040)],
        *[box((0.004, 0.012, 0.0072), (side * 0.0125, BORE, -0.4645), PHOSPHATE, 0) for side in (-1, 1)])
    return dense([tube, gas, block], 0.35) + dense([washer, brake], 0.62)


def sights():
    """Folded backup sights at both ends of the rail. They stay below the line of sight."""
    parts = []
    for z, way in ((-0.4110, 1), (0.0000, -1)):
        base = extrude([(0.0118, 0.0775), (0.0126, 0.0795), (0.0126, 0.0835), (0.0104, 0.0866), (0.0050, 0.0866)], z - 0.0130, z + 0.0130, POLYMER, 0.0010, 2)
        leaf = profile([(z - way * 0.0100, 0.0862), (z - way * 0.0090, 0.0905), (z + way * 0.0060, 0.0912), (z + way * 0.0110, 0.0890), (z + way * 0.0110, 0.0862)], 0.0130, POLYMER, 0.0011, 2)
        cut(leaf, box((0.0060, 0.0050, 0.0110), (0, 0.0915, z), POLYMER, 0))
        axle = lathe([(-0.0106, 0.0), (-0.0106, 0.0017), (0.0106, 0.0017), (0.0106, 0.0)], PHOSPHATE, (0.0885, z - way * 0.0070), axis="x", count=14)
        parts += dense([base, leaf, axle, screw(-0.0126, 0.0815, z, 0.0021, -1), screw(0.0126, 0.0815, z, 0.0021, 1)], 0.62 if z < -0.2 else 0.9)
    return parts


def stock():
    """Buffer tube, castle nut and a slim skeleton stock with a rubber pad."""
    axis = 0.0475
    tube = lathe([(0.0430, 0.0), (0.0430, 0.0143), (0.2300, 0.0143), (0.2300, 0.0)], ANODISED, (0, axis), count=48)
    fin = box((0.0100, 0.0080, 0.0900), (0, axis - 0.0165, 0.1100), ANODISED, 0.0010)
    cut(fin, *[lathe([(axis - 0.0260, 0.0024), (axis - 0.0180, 0.0024)], ANODISED, (0, 0.0720 + i * 0.0160), axis="y", count=16) for i in range(5)])
    plate = lathe([(0.0430, 0.0140), (0.0430, 0.0188), (0.0442, 0.0194), (0.0458, 0.0194), (0.0468, 0.0186), (0.0468, 0.0140)], PHOSPHATE, (0, axis), closed=True, count=48)
    loop = box((0.0062, 0.0130, 0.0042), (-0.0205, axis - 0.0070, 0.0450), PHOSPHATE, 0.0014, 3)
    cut(loop, lathe([(-0.03, 0.0032), (-0.01, 0.0032)], PHOSPHATE, (axis - 0.0080, 0.0450), axis="x", count=16))
    nut = lathe([(0.0470, 0.0140), (0.0470, 0.0176), (0.0480, 0.0182), (0.0560, 0.0182), (0.0570, 0.0174), (0.0570, 0.0140)], PHOSPHATE, (0, axis), closed=True, count=64)
    cut(nut, *[box((0.0052, 0.0060, 0.0060), (math.cos(a) * 0.0190, axis + math.sin(a) * 0.0190, 0.0560), PHOSPHATE, 0, 1, turn_z(math.degrees(a) + 90)) for a in (math.radians(30 + 60 * k) for k in range(6))])
    # The shell: a chamfered sleeve that tapers into a comb, then a truss down to the toe.
    shell = extrude([(0.0100, 0.0262), (0.0150, 0.0300), (0.0176, 0.0390), (0.0176, 0.0530), (0.0148, 0.0606), (0.0092, 0.0650)], 0.0960, 0.2420, EARTH, 0.0045, 4)
    soften(shell)
    cut(shell, lathe([(0.09, 0.0148), (0.2380, 0.0148)], EARTH, (0, axis), count=40),
        box((0.06, 0.03, 0.04), (0, 0.0120, 0.0930), EARTH, 0, 1, turn_x(38)),
        *[capsule(0.0300, 0.0066, 0.0050, (side * 0.0182, 0.0462, z)) for side in (-1, 1) for z in (0.1420, 0.1820)],
        *[box((0.0026, 0.0016, 0.0900), (side * 0.0172, 0.0338, 0.1720), EARTH, 0, 1, turn_z(side * -18)) for side in (-1, 1)])
    truss = profile([(0.1130, 0.0300), (0.1200, 0.0120), (0.1330, 0.0085), (0.1500, 0.0060), (0.2140, -0.0420), (0.2260, -0.0500), (0.2420, -0.0500), (0.2420, 0.0350)], 0.0236, EARTH, 0.0044, 4)
    soften(truss)
    cut(truss, profile([(0.1560, 0.0190), (0.1660, 0.0060), (0.2160, -0.0300), (0.2290, -0.0300), (0.2290, 0.0190)], 0.06, EARTH, 0.0040, 3),
        *[box((0.0030, 0.0022, 0.0170), (side * 0.0118, 0.0160 - i * 0.0042, 0.1330), EARTH, 0) for side in (-1, 1) for i in range(2)])
    lever = profile([(0.1220, 0.0100), (0.1240, 0.0020), (0.1300, -0.0010), (0.1520, 0.0000), (0.1540, 0.0040), (0.1420, 0.0110)], 0.0150, POLYMER, 0.0016, 2)
    socket = [lathe([(side * 0.0112, 0.0060), (side * 0.0126, 0.0060), (side * 0.0126, 0.0042), (side * 0.0090, 0.0042)], PHOSPHATE, (0.0265, 0.2300), axis="x", count=28) for side in (-1, 1)]
    pad = profile([(0.2415, 0.0660), (0.2520, 0.0650), (0.2560, 0.0560), (0.2560, -0.0440), (0.2510, -0.0540), (0.2415, -0.0545)], 0.0300, RUBBER, 0.0060, 4)
    soften(pad)
    cut(pad, *[box((0.04, 0.0020, 0.0040), (0, 0.0500 - i * 0.0080, 0.2565), RUBBER, 0) for i in range(12)])
    return [tube, fin, plate, loop, nut, shell, truss, lever, *socket, *dense([pad], 0.6)]


def bolt():
    carrier = lathe([(-0.1290, 0.0), (-0.1290, 0.0070), (-0.1240, 0.0076), (-0.1240, 0.0098), (-0.0100, 0.0098), (-0.0100, 0.0)], STEEL, (0, BORE), count=32)
    cut(carrier, *[box((0.0040, 0.0100, 0.0016), (0.0112, BORE, -0.0980 + i * 0.0040), STEEL, 0) for i in range(6)])
    key = box((0.0080, 0.0060, 0.0300), (0, BORE + 0.0110, -0.0700), PHOSPHATE, 0.0010)
    return dense([carrier, key], 0.6)


def build():
    """Nodes of the finished rifle: `body`, `bolt`, `handle` (charging handle) and `trigger`."""
    return {"body": [*upper(), *lower(), *grip(), *handguard(), *barrel(), *sights(), *stock()], "bolt": bolt(), "handle": charging_handle(), "trigger": trigger()}


# ---------------------------------------------------------------- markings
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
#: (text, side, z centre, y centre, letter height), all in metres. Every name is invented.
TEXTS = [
    ("KV-4 HARROW", -1, -0.1260, 0.0205, 0.0042), ("CAL 5.56 MM", -1, -0.1290, 0.0140, 0.0026), ("SER. IT 048213", -1, -0.1262, 0.0092, 0.0026), ("SALTWORKS ARMOURY", -1, -0.1245, 0.0048, 0.0019),
    ("SAFE", -1, -0.0085, 0.0338, 0.0021), ("SEMI", -1, 0.0075, 0.0245, 0.0021), ("AUTO", -1, -0.0085, 0.0165, 0.0021),
    ("SAFE", 1, -0.0085, 0.0338, 0.0021), ("SEMI", 1, 0.0075, 0.0245, 0.0021), ("IRONTIDE", 1, -0.1250, 0.0150, 0.0042), ("5.56", 1, -0.1250, 0.0080, 0.0032),
]


def markings(q, n):
    """Masks of the filled letters and of the engraving, projected from the sides onto the receiver."""
    filled, deep = np.zeros(q.shape[:-1]), np.zeros(q.shape[:-1])
    font = ImageFont.truetype(FONT, 64)
    for text, side, z, y, height in TEXTS:
        left, top, right, bottom = font.getbbox(text)
        width, tall = right - left, bottom - top
        image = Image.new("L", (width + 16, tall + 16))
        ImageDraw.Draw(image).text((8 - left, 8 - top), text, 255, font)
        pixels = np.asarray(image, np.float32) / 255
        scale = tall / height
        u = (q[..., 2] - z) * (-side) * scale + image.width / 2
        v = (y - q[..., 1]) * scale + image.height / 2
        face = (q[..., 0] * side > 0.012) & (n[..., 0] * side > 0.8) & (u >= 0) & (v >= 0) & (u < image.width - 1) & (v < image.height - 1)
        rows, columns = np.nonzero(face)
        from scipy import ndimage
        values = ndimage.map_coordinates(pixels, [v[face], u[face]], order=1)
        deep[rows, columns] = np.maximum(deep[rows, columns], values)
        filled[rows, columns] = np.maximum(filled[rows, columns], tx.smooth(0.35, 0.65, values))
    return filled, deep
