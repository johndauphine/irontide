"""Model and texture the hand-built weapon parts: pistol, optics, polymer magazine and shotgun shell.

Everything is original geometry in game space (metres, Y up, -Z toward the muzzle), so exported files need no transform.
Each asset becomes one GLB whose nodes share one 2K texture set painted by code from baked edge and occlusion masks.

    tools/heavy.sh python tools/weapons_kit.py --out public/assets/weapons [--only pistol]
"""
from __future__ import annotations

import argparse
import logging
import math
import sys
from pathlib import Path

import bpy
import bmesh
import numpy as np
from scipy import ndimage
from mathutils import Matrix, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import weapons_texlib as tx  # noqa: E402
from weapons_glb import write_static_glb  # noqa: E402

LOG = logging.getLogger("weapons_kit")
POLYMER, ANODISED, STEEL, BRASS, RUBBER, EARTH, RED, WHITE, COAT, PHOSPHATE = range(10)


# ---------------------------------------------------------------- modelling helpers
def finish(mesh_or_bm, material, bevel=0.0, segments=2, angle=30):
    """Wrap a bmesh as an object, bevel its hard edges and remember its material number."""
    mesh = bpy.data.meshes.new("part")
    bmesh.ops.recalc_face_normals(mesh_or_bm, faces=mesh_or_bm.faces)
    mesh_or_bm.to_mesh(mesh)
    mesh_or_bm.free()
    obj = bpy.data.objects.new("part", mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj["bevel"], obj["segments"], obj["angle"], obj["mat"] = bevel, segments, angle, material
    return obj


def box(size, at, material, bevel=0.0008, segments=2, rotation=None):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1, matrix=Matrix.Diagonal((*size, 1)))
    if rotation:
        bmesh.ops.transform(bm, matrix=rotation, verts=bm.verts)
    bmesh.ops.translate(bm, vec=at, verts=bm.verts)
    return finish(bm, material, bevel, segments)


def profile(points, width, material, bevel=0.001, segments=2, x=0.0):
    """Extrude a side-view outline of (z, y) points to a width centred on x."""
    bm = bmesh.new()
    a = [bm.verts.new((x - width / 2, y, z)) for z, y in points]
    b = [bm.verts.new((x + width / 2, y, z)) for z, y in points]
    bm.faces.new(a)
    bm.faces.new(b[::-1])
    for i in range(len(points)):
        j = (i + 1) % len(points)
        bm.faces.new((a[i], b[i], b[j], a[j]))
    return finish(bm, material, bevel, segments)


def lathe(sections, material, centre=(0, 0), axis="z", count=48, closed=False, bevel=0.0, flutes=0, flute_depth=0.0, flute_range=(0, 0)):
    """Revolve (position along axis, radius) pairs. `closed` joins the last section to the first, for tubes."""
    bm = bmesh.new()
    rings = []
    for along, radius in sections:
        ring = []
        for i in range(count):
            angle = 2 * math.pi * i / count
            r = radius
            if flutes and flute_range[0] <= along <= flute_range[1] and radius > 0.001:
                r -= flute_depth * (0.5 + 0.5 * math.copysign(1, math.sin(angle * flutes)))
            u, v = r * math.cos(angle), r * math.sin(angle)
            point = {"z": (centre[0] + u, centre[1] + v, along), "y": (centre[0] + u, along, centre[1] + v), "x": (along, centre[0] + u, centre[1] + v)}[axis]
            ring.append(bm.verts.new(point))
        rings.append(ring)
    pairs = list(zip(rings[:-1], rings[1:])) + ([(rings[-1], rings[0])] if closed else [])
    for a, b in pairs:
        for i in range(count):
            j = (i + 1) % count
            bm.faces.new((a[i], a[j], b[j], b[i]))
    if not closed:
        bm.faces.new(rings[0])
        bm.faces.new(rings[-1][::-1])
    return finish(bm, material, bevel, 2, 35)


def extrude(section, z0, z1, material, bevel=0.0008, segments=2, mirror=True):
    """Extrude a front-view outline of (x, y) points along the bore. `mirror` takes the right half, bottom to top."""
    if mirror:
        section = list(section) + [(-x, y) for x, y in reversed(section)]
    bm = bmesh.new()
    a, b = ([bm.verts.new((x, y, z)) for x, y in section] for z in (z0, z1))
    bm.faces.new(a)
    bm.faces.new(b[::-1])
    for i in range(len(section)):
        j = (i + 1) % len(section)
        bm.faces.new((a[i], b[i], b[j], a[j]))
    return finish(bm, material, bevel, segments)


def loft(sections, material, bevel=0.0):
    """Join closed rings of 3D points, first to last and back to the first: a hollow frame."""
    bm = bmesh.new()
    rings = [[bm.verts.new(p) for p in ring] for ring in sections]
    for a, b in zip(rings, rings[1:] + rings[:1]):
        for i in range(len(a)):
            j = (i + 1) % len(a)
            bm.faces.new((a[i], a[j], b[j], b[i]))
    return finish(bm, material, bevel, 2, 35)


def rounded(half_width, half_height, radius, y, z, steps=6):
    """Ring of points on a rounded rectangle."""
    ring = []
    for quarter, (sx, sy) in enumerate(((1, 1), (-1, 1), (-1, -1), (1, -1))):
        for k in range(steps + 1):
            angle = math.radians(90 * (quarter + k / steps))
            ring.append((sx * (half_width - radius) + radius * math.cos(angle), y + sy * (half_height - radius) + radius * math.sin(angle), z))
    return ring


def dense(objects, density):
    """Share of texture resolution. Parts far from the eye or hidden inside others take less."""
    for obj in objects:
        obj["density"] = density
    return objects


def soften(obj, after=0.0006):
    """Round the edges now, before small cuts would limit the bevel. Later cuts get their own fine edge."""
    bpy.context.view_layer.objects.active = obj
    modifier = obj.modifiers.new("round", "BEVEL")
    modifier.width, modifier.segments = obj["bevel"], obj["segments"]
    modifier.limit_method, modifier.angle_limit = "ANGLE", math.radians(20)
    bpy.ops.object.modifier_apply(modifier="round")
    obj["bevel"], obj["segments"] = after, 2
    return obj


def cut(obj, *cutters):
    """Boolean difference. The cutters are consumed."""
    for cutter in cutters:
        modifier = obj.modifiers.new("cut", "BOOLEAN")
        modifier.object, modifier.solver, modifier.operation = cutter, "EXACT", "DIFFERENCE"
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier="cut")
        bpy.data.objects.remove(cutter)
    return obj


def turn_x(degrees):
    return Matrix.Rotation(math.radians(degrees), 4, "X")


# ---------------------------------------------------------------- assets
def pistol():
    """Compact striker-fired 9 mm pistol. The slide top is y = 0.056 and the bore is y = 0.044."""
    nodes = {}
    slide = box((0.0262, 0.0285, 0.186), (0, 0.0428, -0.062), ANODISED, 0.0022, 3)
    chamfers = [box((0.012, 0.012, 0.2), (side * 0.0156, 0.0605, -0.062), ANODISED, 0, 1, Matrix.Rotation(math.radians(45), 4, "Z")) for side in (-1, 1)]
    port = box((0.03, 0.016, 0.031), (0.008, 0.0535, -0.058), ANODISED, 0)
    serrations = [box((0.0016, 0.03, 0.0018), (side * 0.0134, 0.0425, 0.0235 - i * 0.0046), ANODISED, 0, 1, turn_x(14)) for side in (-1, 1) for i in range(7)]
    front = [box((0.0016, 0.022, 0.0018), (side * 0.0134, 0.0425, -0.1405 + i * 0.0046), ANODISED, 0, 1, turn_x(14)) for side in (-1, 1) for i in range(5)]
    nose = [box((0.01, 0.05, 0.03), (side * 0.0165, 0.043, -0.158), ANODISED, 0, 1, Matrix.Rotation(math.radians(side * -14), 4, "Y")) for side in (-1, 1)]
    bore = lathe([(-0.17, 0.0074), (-0.13, 0.0074)], ANODISED, (0, 0.0440), count=32)
    window = [box((0.006, 0.0035, 0.022), (side * 0.0125, 0.0525, -0.112), ANODISED, 0) for side in (-1, 1)]
    cut(slide, *chamfers, port, *serrations, *front, *nose, bore, *window)
    rear = box((0.021, 0.0068, 0.0105), (0, 0.0595, 0.0205), STEEL, 0.0007)
    cut(rear, box((0.0036, 0.006, 0.02), (0, 0.0618, 0.0205), STEEL, 0), box((0.03, 0.01, 0.01), (0, 0.0655, 0.0145), STEEL, 0, 1, turn_x(-40)))
    post = box((0.0032, 0.0062, 0.0075), (0, 0.0592, -0.1465), STEEL, 0.0004)
    extractor = box((0.0012, 0.0045, 0.026), (0.0134, 0.0482, -0.028), STEEL, 0.0004)
    plate = box((0.019, 0.022, 0.0016), (0, 0.0425, 0.0314), POLYMER, 0.0006)
    nodes["slide"] = [slide, rear, post, extractor, plate]

    barrel = lathe([(-0.1575, 0.0046), (-0.158, 0.0066), (-0.157, 0.0069), (-0.05, 0.0069), (-0.05, 0.0046)], STEEL, (0, 0.0440), closed=True, count=32)
    hood = box((0.0145, 0.0135, 0.0325), (0, 0.0474, -0.058), STEEL, 0.0008)
    guide = lathe([(-0.1555, 0.0), (-0.156, 0.0032), (-0.150, 0.0036), (-0.05, 0.0036)], STEEL, (0, 0.0318), count=20)
    frame = profile([(-0.151, 0.0285), (-0.152, 0.0165), (-0.148, 0.0135), (-0.0875, 0.0115), (-0.030, 0.0120), (0.030, 0.0140), (0.0385, 0.0245), (0.0395, 0.0285)], 0.0268, POLYMER, 0.0018, 3)
    cut(frame, *[box((0.04, 0.0034, 0.0042), (0, 0.0142, -0.1385 + i * 0.0100), POLYMER, 0) for i in range(3)],
        *[box((0.006, 0.0022, 0.045), (side * 0.0145, 0.0192, -0.130), POLYMER, 0) for side in (-1, 1)])
    grip = profile([(-0.0320, 0.0160), (-0.0285, 0.0020), (-0.0225, -0.0170), (-0.0195, -0.0400), (-0.0085, -0.0760), (-0.0040, -0.0815), (0.0525, -0.0815), (0.0535, -0.0760),
                    (0.0465, -0.0520), (0.0440, -0.0300), (0.0375, -0.0120), (0.0300, 0.0010), (0.0300, 0.0080), (0.0410, 0.0165), (0.0445, 0.0225), (0.0400, 0.0262), (0.0100, 0.0260)], 0.0305, POLYMER, 0.0068, 5)
    cut(grip, box((0.0215, 0.03, 0.040), (0, -0.0850, 0.0200), POLYMER, 0, 1, turn_x(-17)))
    guard = profile([(-0.0280, 0.0150), (-0.0880, 0.0150), (-0.0915, 0.0105), (-0.0890, -0.0040), (-0.0835, -0.0150), (-0.0730, -0.0185), (-0.0400, -0.0180), (-0.0260, -0.0120)], 0.0125, POLYMER, 0.0022, 3)
    cut(guard, profile([(-0.0285, 0.0120), (-0.0800, 0.0120), (-0.0835, 0.0060), (-0.0815, -0.0035), (-0.0765, -0.0105), (-0.0700, -0.0132), (-0.0420, -0.0130), (-0.0300, -0.0085)], 0.05, POLYMER, 0.003, 3))
    stop = profile([(-0.0305, 0.0255), (-0.004, 0.0250), (-0.0015, 0.0222), (-0.005, 0.0195), (-0.0305, 0.0210)], 0.0022, STEEL, 0.0005, 2, -0.0148)
    takedown = box((0.0292, 0.0036, 0.0085), (0, 0.0232, -0.066), STEEL, 0.0008)
    release = lathe([(-0.0172, 0.0040), (-0.0150, 0.0044), (0.0150, 0.0044), (0.0162, 0.0040)], POLYMER, (0.0010, -0.0205), axis="x", count=20)
    pins = [lathe([(-0.01365, 0.0015), (0.01365, 0.0015)], STEEL, (y, z), axis="x", count=14) for y, z in ((0.0205, -0.0465), (0.0175, 0.0160))]
    nodes["body"] = [barrel, hood, guide, frame, grip, guard, stop, takedown, release, *pins]
    trigger = profile([(-0.0440, 0.0140), (-0.0530, 0.0140), (-0.0560, 0.0060), (-0.0590, -0.0010), (-0.0585, -0.0075), (-0.0550, -0.0080), (-0.0535, -0.0030), (-0.0490, 0.0050)], 0.0068, POLYMER, 0.0012, 2)
    nodes["trigger"] = [trigger]
    shell = profile([(-0.0010, 0.0050), (0.0310, 0.0050), (0.0545, -0.0800), (0.0190, -0.0800)], 0.0205, STEEL, 0.0022, 3)
    base = profile([(0.0025, -0.0895), (0.0070, -0.0812), (0.0580, -0.0812), (0.0605, -0.0845), (0.0580, -0.0925), (0.0060, -0.0935)], 0.0290, POLYMER, 0.0022, 3)
    bullet = cartridge((0, 0.0085, 0.0150), 0.0048, 0.0190, 0.0105)
    nodes["magazine"] = [shell, base, *bullet]
    glow = [lathe([(0.0258, 0.0), (0.02595, 0.0011)], WHITE, (x, 0.0600), count=14) for x in (-0.0058, 0.0058)] + [lathe([(-0.14270, 0.0), (-0.14265, 0.0011)], WHITE, (0, 0.0600), count=14)]
    nodes["slide"] += glow
    return nodes


def cartridge(at, radius, case, bullet, axis_tilt=0):
    """Brass case at the rear and a copper bullet toward -Z."""
    x, y, z = at
    brass = lathe([(z, radius * 0.8), (z, radius), (z - 0.0012, radius), (z - 0.0018, radius * 0.88), (z - 0.0026, radius * 0.98), (z - case, radius * 0.97)], BRASS, (x, y), count=20)
    tip = lathe([(z - case + 0.001, radius * 0.90), (z - case - bullet * 0.4, radius * 0.82), (z - case - bullet * 0.8, radius * 0.45), (z - case - bullet, radius * 0.12)], BRASS, (x, y), count=20)
    return [brass, tip]


def rail_mount(length, base_y, top_y, width=0.021):
    """Clamp that grips an accessory rail, with a cross bolt and a throw lever."""
    z = 0.0
    block = profile([(-length / 2, base_y), (-length / 2, base_y + 0.006), (-length / 2 + 0.004, top_y), (length / 2 - 0.004, top_y), (length / 2, base_y + 0.006), (length / 2, base_y)], width * 0.76, ANODISED, 0.0010)
    cut(block, box((0.05, (top_y - base_y) * 0.36, length * 0.42), (0, base_y + (top_y - base_y) * 0.56, z), ANODISED, 0.0))
    clamps = [box((0.0055, 0.0085, length * 0.94), (side * (width / 2 + 0.0005), base_y + 0.0020, z), ANODISED, 0.0012) for side in (-1, 1)]
    bolts = [lathe([(width / 2 + 0.002, 0.0044), (width / 2 + 0.0062, 0.0044), (width / 2 + 0.0066, 0.0036)], STEEL, (base_y + 0.0022, o), axis="x", count=6) for o in (-length * 0.26, length * 0.26)]
    lever = box((0.0030, 0.0070, length * 0.62), (-width / 2 - 0.0050, base_y + 0.0022, 0.002), ANODISED, 0.0010)
    return [block, *clamps, *bolts, lever]


def red_dot():
    """Enclosed reflex sight with a wide window. The optical axis is y = 0.044 above the rail top at y = 0.

    The housing widens toward the muzzle along the lines of sight, so the aiming eye sees a thin rim and no inner wall.
    """
    axis, rim = 0.0440, 0.0019
    w0, h0, w1, h1, back, front = 0.0170, 0.0138, 0.0194, 0.0158, 0.0100, -0.0110
    frame = loft([rounded(w0, h0, 0.0040, axis, back), rounded(w0 + rim * 0.7, h0 + rim * 0.7, 0.0050, axis, back + 0.0003), rounded(w0 + rim, h0 + rim, 0.0055, axis, back - 0.0012), rounded(w0 + rim + 0.0004, h0 + rim + 0.0003, 0.0055, axis, back - 0.0060),
                  rounded(w1 + rim, h1 + rim, 0.0060, axis, front + 0.0040), rounded(w1 + rim, h1 + rim, 0.0060, axis, front + 0.0010), rounded(w1 + rim * 0.6, h1 + rim * 0.6, 0.0054, axis, front - 0.0003), rounded(w1, h1, 0.0048, axis, front)], ANODISED)
    hood = profile([(front - 0.0045, axis + h1 + rim + 0.0004), (front - 0.0040, axis + h1 + 0.0002), (0.0030, axis + h1 - 0.0004 + 0.0006), (0.0050, axis + h0 + rim + 0.0006), (-0.0010, axis + h1 + rim + 0.0010)], 0.0240, ANODISED, 0.0006)
    # The electronics sit low, inside the outline of the slim riser.
    deck = profile([(0.0150, axis - h0 - 0.0068), (0.0150, axis - h0 - 0.0026), (0.0118, axis - h0 - 0.0012), (-0.0100, axis - h1 - 0.0016), (-0.0190, axis - h1 - 0.0020), (-0.0215, axis - h1 - 0.0046), (-0.0215, axis - h0 - 0.0068)], 0.0250, ANODISED, 0.0012, 3)
    cut(deck, *[box((0.0040, 0.0012, 0.0200), (side * 0.0135, axis - h0 - 0.0045, -0.0030), ANODISED, 0) for side in (-1, 1)])
    battery = lathe([(0.0118, 0.0058), (0.0148, 0.0058), (0.0154, 0.0050), (0.0154, 0.0)], ANODISED, (axis - h0 - 0.0072, -0.0080), axis="x", count=40, flutes=14, flute_depth=0.0005, flute_range=(0.0119, 0.0149))
    slot = box((0.0020, 0.0012, 0.0080), (0.0154, axis - h0 - 0.0072, -0.0080), ANODISED, 0)
    cut(battery, slot)
    buttons = [box((0.0016, 0.0042, 0.0058), (-0.0128, axis - h0 - 0.0040, z), RUBBER, 0.0006) for z in (0.0060, -0.0030, -0.0120)]
    screws = [lathe([(axis - h0 - 0.0016, 0.0), (axis - h0 - 0.0009, 0.0014)], PHOSPHATE, (x, 0.0125), axis="y", count=12) for x in (-0.0085, 0.0085)]
    riser = profile([(0.0145, axis - h0 - 0.0060), (0.0100, 0.0135), (0.0165, 0.0060), (0.0180, -0.0030), (-0.0230, -0.0030), (-0.0215, 0.0060), (-0.0150, 0.0135), (-0.0195, axis - h0 - 0.0060)], 0.0136, ANODISED, 0.0010)
    cut(riser, profile([(0.0070, 0.0075), (0.0040, 0.0150), (0.0075, 0.0200), (-0.0125, 0.0200), (-0.0090, 0.0150), (-0.0120, 0.0075)], 0.05, ANODISED, 0.0015))
    clamps = [box((0.0052, 0.0082, 0.0370), (side * 0.0112, 0.0014, -0.0025), ANODISED, 0.0013) for side in (-1, 1)]
    bolts = [lathe([(0.0135, 0.0042), (0.0168, 0.0042), (0.0174, 0.0034), (0.0174, 0.0)], PHOSPHATE, (0.0018, z), axis="x", count=6) for z in (0.0080, -0.0130)]
    lever = profile([(0.0135, 0.0040), (0.0120, 0.0062), (-0.0100, 0.0060), (-0.0130, 0.0030), (-0.0110, -0.0015), (0.0110, -0.0010)], 0.0026, ANODISED, 0.0008, 2, -0.0152)
    return {"body": [frame, hood, deck, battery, *buttons, *screws, riser, *clamps, *bolts, lever]}


def scope():
    """Variable-power rifle scope. The optical axis is y = 0.036 above the rail top at y = 0, and the eyepiece ends at z = 0.10."""
    axis = 0.0360
    outer = [(0.1000, 0.0196), (0.1000, 0.0214), (0.0980, 0.0222), (0.0800, 0.0222), (0.0780, 0.0212), (0.0740, 0.0212), (0.0600, 0.0190), (0.0480, 0.0166), (0.0460, 0.0150), (-0.0750, 0.0150), (-0.0790, 0.0158), (-0.1050, 0.0236), (-0.1090, 0.0250), (-0.1500, 0.0250), (-0.1520, 0.0240), (-0.1520, 0.0222)]
    inner = [(-0.1100, 0.0215), (-0.0700, 0.0130), (0.0400, 0.0130), (0.0880, 0.0192)]
    tube = lathe(outer + inner, ANODISED, (0, axis), closed=True, count=72)
    ring = lathe([(0.0560, 0.0170), (0.0560, 0.0206), (0.0430, 0.0206), (0.0430, 0.0140)], RUBBER, (0, axis), closed=True, count=96, flutes=24, flute_depth=0.0010, flute_range=(0.042, 0.057))
    fin = box((0.0040, 0.0120, 0.0110), (0, axis + 0.0225, 0.0495), RUBBER, 0.0012)
    eyecup = lathe([(0.1040, 0.0196), (0.1045, 0.0212), (0.1030, 0.0226), (0.0940, 0.0228), (0.0940, 0.0200)], RUBBER, (0, axis), closed=True, count=72)
    block = lathe([(-0.0160, 0.0150), (-0.0150, 0.0178), (0.0110, 0.0178), (0.0120, 0.0150)], ANODISED, (0, axis), count=48)
    cut(block, lathe([(-0.03, 0.0140), (0.03, 0.0140)], ANODISED, (0, axis), count=48))
    top = lathe([(axis + 0.0165, 0.0100), (axis + 0.0195, 0.0100), (axis + 0.0200, 0.0122), (axis + 0.0335, 0.0122), (axis + 0.0350, 0.0110), (axis + 0.0350, 0.0)], ANODISED, (0, -0.0020), axis="y", count=96, flutes=30, flute_depth=0.0006, flute_range=(axis + 0.024, axis + 0.0336))
    side = lathe([(0.0165, 0.0092), (0.0195, 0.0092), (0.0200, 0.0112), (0.0315, 0.0112), (0.0328, 0.0100), (0.0328, 0.0)], ANODISED, (axis, -0.0020), axis="x", count=96, flutes=28, flute_depth=0.0006, flute_range=(0.0225, 0.0316))
    focus = lathe([(-0.0165, 0.0100), (-0.0200, 0.0126), (-0.0290, 0.0126), (-0.0300, 0.0116), (-0.0300, 0.0)], ANODISED, (axis, -0.0020), axis="x", count=96, flutes=22, flute_depth=0.0007, flute_range=(-0.0291, -0.0199))
    mount = profile([(-0.0640, 0.0), (-0.0640, 0.0085), (-0.0600, 0.0125), (0.0300, 0.0125), (0.0340, 0.0085), (0.0340, 0.0)], 0.0190, ANODISED, 0.0012)
    cut(mount, *[box((0.05, 0.0070, 0.0200), (0, 0.0072, z), ANODISED, 0) for z in (-0.0370, -0.0080)])
    rings = []
    for z in (-0.0480, 0.0270):
        band = lathe([(z - 0.0085, 0.0149), (z - 0.0085, 0.0186), (z + 0.0085, 0.0186), (z + 0.0085, 0.0149)], ANODISED, (0, axis), closed=True, count=48)
        ears = [box((0.0060, 0.0110, 0.0165), (s * 0.0200, axis, z), ANODISED, 0.0010) for s in (-1, 1)]
        leg = box((0.0190, 0.0130, 0.0165), (0, 0.0165, z), ANODISED, 0.0012)
        cut(leg, lathe([(z - 0.03, 0.0156), (z + 0.03, 0.0156)], ANODISED, (0, axis), count=48))
        heads = [lathe([(axis + 0.0052, 0.0021), (axis + 0.0068, 0.0021), (axis + 0.0070, 0.0016)], STEEL, (s * 0.0208, z + o), axis="y", count=12) for s in (-1, 1) for o in (-0.0045, 0.0045)]
        rings += [band, *ears, leg, *heads]
    clamps = [box((0.0055, 0.0085, 0.0200), (s * 0.0110, 0.0010, z), ANODISED, 0.0012) for s in (-1, 1) for z in (-0.0480, 0.0190)]
    nuts = [lathe([(0.0130, 0.0048), (0.0180, 0.0048), (0.0186, 0.0040)], STEEL, (0.0012, z), axis="x", count=6) for z in (-0.0480, 0.0190)]
    return {"body": [tube, ring, fin, eyecup, block, top, side, focus, mount, *rings, *clamps, *nuts]}


def magazine():
    """Curved polymer 30-round magazine in the carbine's space. The feed lips sit at y = 0.045."""
    front, back = [], []
    for i in range(15):
        t = i / 14
        y = 0.036 - 0.186 * t
        bend = -0.030 * max(0, t - 0.22) ** 1.6 * 1.5
        front.append((-0.1535 + bend, y))
        back.append((-0.0920 + bend * 1.06, y))
    body = profile(front + back[::-1], 0.0222, POLYMER, 0.0024, 3)
    ribs = []
    for side in (-1, 1):
        for i in range(6):
            y = -0.052 - i * 0.0145
            t = (0.036 - y) / 0.186
            bend = -0.030 * max(0, t - 0.22) ** 1.6 * 1.5
            for z in (-0.1375, -0.1228, -0.1081):
                ribs.append(box((0.0014, 0.0112, 0.0117), (side * 0.0113, y, z + bend), POLYMER, 0.0009, 2, turn_x(-math.degrees(0.0) + 9 * t)))
    foot = box((0.0275, 0.0125, 0.0720), (0, -0.1525, -0.1550), POLYMER, 0.0028, 3, turn_x(-10))
    lips = [box((0.0035, 0.0090, 0.0500), (side * 0.0085, 0.0385, -0.1190), POLYMER, 0.0010) for side in (-1, 1)]
    rounds = cartridge((0.0022, 0.0420, -0.0960), 0.0047, 0.0440, 0.0125) + cartridge((-0.0026, 0.0350, -0.0960), 0.0047, 0.0440, 0.0125)
    return {"magazine": [body, *ribs, foot, *lips, *rounds]}


def shell():
    """12-gauge shell, axis along Z, crimp toward -Z, centred on the origin."""
    head = lathe([(0.0290, 0.0085), (0.0290, 0.0111), (0.0276, 0.0111), (0.0272, 0.0102), (0.0130, 0.0102), (0.0126, 0.0100)], BRASS, count=36)
    hull = lathe([(0.0126, 0.0098), (-0.0270, 0.0098), (-0.0290, 0.0088), (-0.0282, 0.0060), (-0.0262, 0.0)], RED, count=36)
    return {"shell": [head, hull]}


def rail():
    """Short accessory rail that carries a sight on the shotgun. The top is y = 0.0085, the base sinks into the receiver."""
    base = profile([(-0.0480, -0.0060), (-0.0480, 0.0040), (-0.0450, 0.0085), (0.0450, 0.0085), (0.0480, 0.0040), (0.0480, -0.0060)], 0.0208, ANODISED, 0.0007)
    cut(base, *[box((0.05, 0.0032, 0.0053), (0, 0.0075, -0.0400 + i * 0.0100), ANODISED, 0) for i in range(9)],
        *[box((0.0040, 0.0040, 0.12), (side * 0.0115, 0.0028, 0), ANODISED, 0, 1, Matrix.Rotation(math.radians(45), 4, "Z")) for side in (-1, 1)])
    return {"body": [base]}


def carbine():
    """The rifle lives in its own file."""
    from weapons_carbine import build
    return build()


ASSETS = {"carbine": (carbine, 2048), "rail": (rail, 512), "pistol": (pistol, 2048), "red_dot": (red_dot, 2048), "scope": (scope, 2048), "polymag": (magazine, 1024), "shell": (shell, 256)}


# ---------------------------------------------------------------- baking and painting
def assemble(nodes):
    """Apply bevels, join all parts into one object and tag each face with its node and material."""
    parts = []
    for index, objects in enumerate(nodes.values()):
        for obj in objects:
            bpy.context.view_layer.objects.active = obj
            if obj["bevel"] > 0:
                modifier = obj.modifiers.new("bevel", "BEVEL")
                modifier.width, modifier.segments = obj["bevel"], obj["segments"]
                modifier.limit_method, modifier.angle_limit = "ANGLE", math.radians(obj["angle"])
                modifier.use_clamp_overlap = True
                bpy.ops.object.modifier_apply(modifier="bevel")
            mesh = obj.data
            layer = mesh.attributes.new("density", "FLOAT", "FACE")
            layer.data.foreach_set("value", [obj.get("density", 1.0)] * len(mesh.polygons))
            for name, value in (("node", index), ("mat", obj["mat"])):
                layer = mesh.attributes.new(name, "INT", "FACE")
                layer.data.foreach_set("value", [value] * len(mesh.polygons))
            mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
            # Nodes stand apart while baking, so a slide never darkens the frame below it.
            mesh.transform(Matrix.Translation((index * 1.0, 0, 0)))
            parts.append(obj)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in parts:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    obj = parts[0]
    modifier = obj.modifiers.new("edges", "EDGE_SPLIT")
    modifier.split_angle = math.radians(38)
    bpy.ops.object.modifier_apply(modifier="edges")
    modifier = obj.modifiers.new("normals", "WEIGHTED_NORMAL")
    modifier.keep_sharp = True
    bpy.ops.object.modifier_apply(modifier="normals")
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.quads_convert_to_tris()
    bpy.ops.uv.smart_project(angle_limit=1.15, island_margin=0.0015, area_weight=0.0, correct_aspect=False)
    bpy.ops.object.mode_set(mode="OBJECT")
    mesh = obj.data
    density = np.zeros(len(mesh.polygons))
    mesh.attributes["density"].data.foreach_get("value", density)
    if np.ptp(density) > 0:
        layer = mesh.uv_layers.active.data
        uv = np.zeros(len(mesh.loops) * 2)
        layer.foreach_get("uv", uv)
        layer.foreach_set("uv", (uv.reshape(-1, 2) * np.repeat(density, 3)[:, None]).ravel())
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.uv.select_all(action="SELECT")
        bpy.ops.uv.pack_islands(rotate=True, scale=True, margin_method="FRACTION", margin=0.0015)
        bpy.ops.object.mode_set(mode="OBJECT")
    return obj


def bake_masks(obj, size):
    """Bake ambient occlusion (red) and convex edges (green) with Cycles."""
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 6
    scene.render.threads_mode, scene.render.threads = "FIXED", 3
    material = bpy.data.materials.new("bake")
    material.use_nodes = True
    tree = material.node_tree
    tree.nodes.clear()
    image = bpy.data.images.new("masks", size, size, float_buffer=True)
    image.colorspace_settings.name = "Non-Color"
    target = tree.nodes.new("ShaderNodeTexImage")
    target.image = image
    tree.nodes.active = target
    outside, inside = tree.nodes.new("ShaderNodeAmbientOcclusion"), tree.nodes.new("ShaderNodeAmbientOcclusion")
    outside.samples = inside.samples = 6
    outside.inputs["Distance"].default_value = 0.014
    inside.inside = True
    inside.inputs["Distance"].default_value = 0.0011
    combine, emission, output = tree.nodes.new("ShaderNodeCombineColor"), tree.nodes.new("ShaderNodeEmission"), tree.nodes.new("ShaderNodeOutputMaterial")
    tree.links.new(outside.outputs["AO"], combine.inputs[0])
    tree.links.new(inside.outputs["AO"], combine.inputs[1])
    tree.links.new(combine.outputs[0], emission.inputs["Color"])
    tree.links.new(emission.outputs[0], output.inputs[0])
    obj.data.materials.clear()
    obj.data.materials.append(material)
    scene.render.bake.margin = 6
    bpy.ops.object.bake(type="EMIT")
    pixels = np.zeros(size * size * 4, np.float32)
    image.pixels.foreach_get(pixels)
    return pixels.reshape(size, size, 4)[::-1]


def paint(name, size, p, n, mat, node, masks, metres):
    """Height, colour, ORM of every texel from its material, position and baked masks."""
    q = p.copy()
    q[..., 0] -= np.round(node)
    occlusion = np.clip(masks[..., 0], 0, 1)
    edge = np.clip((1 - masks[..., 1]) * 1.9 - 0.25, 0, 1)
    base, fine, grain = tx.fbm(q, 60, 4), tx.fbm(q, 520, 3), tx.fbm(q, 1900, 2)
    tau = 2 * np.pi
    height = grain * 0.000003
    white = np.ones(p.shape)
    colour, rough, metal = white * 0.03, np.full(mat.shape, 0.6), np.zeros(mat.shape)

    def put(number, c, r, m):
        nonlocal colour, rough, metal
        mask = np.abs(mat - number) < 0.5
        colour = np.where(mask[..., None], np.broadcast_to(np.asarray(c, dtype=float), p.shape) if np.ndim(c) < 3 else c, colour)
        rough, metal = np.where(mask, r, rough), np.where(mask, m, metal)

    put(POLYMER, np.array([0.022, 0.0225, 0.0235]) * (1 + 0.18 * base[..., None] + 0.10 * fine[..., None]), 0.60 + 0.08 * fine + 0.05 * base, 0.0)
    put(ANODISED, np.array([0.0115, 0.0120, 0.0135]) * (1 + 0.14 * base[..., None] + 0.08 * fine[..., None]), 0.52 + 0.05 * fine + 0.05 * base, 0.35)
    # Parkerised receiver: matt, faintly mottled and slightly green-grey, so it separates from the bluer anodised parts.
    put(COAT, np.array([0.0140, 0.0143, 0.0142]) * (1 + 0.20 * base[..., None] + 0.12 * fine[..., None]), 0.61 + 0.06 * fine + 0.06 * base, 0.30)
    put(PHOSPHATE, np.array([0.050, 0.050, 0.052]) * (1 + 0.2 * fine[..., None]), 0.44 + 0.08 * fine, 0.85)
    put(STEEL, np.array([0.24, 0.235, 0.225]) * (1 + 0.2 * fine[..., None]), 0.36 + 0.12 * fine, 1.0)
    put(BRASS, np.array([0.72, 0.46, 0.20]) * (1 + 0.15 * fine[..., None] + 0.15 * base[..., None]), 0.30 + 0.12 * fine, 1.0)
    put(RUBBER, np.array([0.016, 0.016, 0.0165]) * (1 + 0.2 * fine[..., None]), 0.82, 0.0)
    put(EARTH, np.array([0.082, 0.064, 0.043]) * (1 + 0.14 * base[..., None] + 0.06 * fine[..., None]), 0.63 + 0.06 * fine, 0.0)
    put(RED, np.array([0.33, 0.022, 0.016]) * (1 + 0.12 * fine[..., None]), 0.42, 0.0)
    put(WHITE, [0.45, 0.62, 0.42], 0.5, 0.0)

    if name == "pistol":
        # Moulded stipple on the grip panels, with a clean border.
        lean = (q[..., 1] + 0.03) * 0.30
        across = q[..., 2] + lean
        zone = np.maximum(np.abs(across - 0.0130) - 0.0205, np.abs(q[..., 1] + 0.0340) - 0.0340)
        on = tx.smooth(0.0003, -0.0003, zone) * (np.abs(mat - POLYMER) < 0.5) * (np.abs(node - 1) < 0.5)
        cells = np.maximum(tx.fbm(q, 1150, 1), 0)
        height += on * (cells * 0.00055 - 0.00015)
        colour = colour * (1 - 0.35 * on * tx.smooth(0.1, 0.0, cells))[..., None]
        rough = rough + 0.16 * on
        height -= tx.smooth(0.00035, 0.0001, np.abs(zone)) * 0.0002 * (np.abs(mat - POLYMER) < 0.5) * (np.abs(node - 1) < 0.5)
    if name == "polymag":
        body = np.abs(mat - POLYMER) < 0.5
        cells = np.maximum(tx.fbm(q, 1300, 1), 0)
        on = body * tx.smooth(0.0112, 0.0117, np.abs(q[..., 0]))
        height += on * cells * 0.0003
        rough = rough + 0.1 * on
    inner = {"scope": (0.0360, 0.0217)}.get(name)
    if inner:
        # The inside of a sight is matt black against stray light.
        radius = np.hypot(q[..., 0], q[..., 1] - inner[0])
        outward = (q[..., 0] * n[..., 0] + (q[..., 1] - inner[0]) * n[..., 1]) / np.maximum(radius, 1e-5)
        dark = tx.smooth(inner[1] + 0.0004, inner[1], radius) * tx.smooth(0.2, -0.2, outward) * (np.abs(mat - RUBBER) > 0.5)
        colour, rough, metal = tx.mix(colour, white * 0.004, dark), tx.mix(rough, 0.95, dark), metal * (1 - dark)
    if name == "red_dot":
        inside = tx.smooth(0.0200, 0.0190, np.abs(q[..., 0])) * tx.smooth(0.0165, 0.0159, np.abs(q[..., 1] - 0.0440)) * tx.smooth(0.0101, 0.0098, q[..., 2]) * tx.smooth(-0.0112, -0.0109, q[..., 2])
        toward = tx.smooth(0.1, -0.1, (q[..., 0] * n[..., 0] / 0.018 + (q[..., 1] - 0.0440) * n[..., 1] / 0.0145))
        dark = inside * toward
        colour, rough, metal = tx.mix(colour, white * 0.004, dark), tx.mix(rough, 0.95, dark), metal * (1 - dark)
    if name == "carbine":
        from weapons_carbine import markings
        # Moulded stipple on the grip, inside a clean border that follows its slant.
        along = q[..., 2] + q[..., 1] * 0.46 + 0.0035
        zone = np.maximum(np.abs(along - 0.0055) - 0.0135, np.abs(q[..., 1] + 0.0520) - 0.0300)
        held = (np.abs(mat - EARTH) < 0.5) & (q[..., 1] < -0.012) & (q[..., 2] < 0.08)
        cells = np.maximum(tx.fbm(q, 1000, 1), 0)
        on = tx.smooth(0.0003, -0.0003, zone) * held
        height += on * cells * 0.0005 - tx.smooth(0.0005, 0.0002, np.abs(zone)) * held * 0.0003
        colour = colour * (1 - 0.30 * on * tx.smooth(0.12, 0.0, cells) - 0.35 * held * tx.smooth(0.0005, 0.0002, np.abs(zone)))[..., None]
        rough = rough + 0.12 * on
        paint_mask, engraved = markings(q, n)
        height -= engraved * 0.00022
        colour = tx.mix(colour, np.array([0.34, 0.33, 0.30]) * white, paint_mask * tx.smooth(-0.75, -0.25, fine + base) * 0.8)
        rough, metal = tx.mix(rough, 0.75, paint_mask), metal * (1 - paint_mask)
    # Machining lines on metal, moulding grain on polymer.
    coated = (np.abs(mat - ANODISED) < 0.5) | (np.abs(mat - COAT) < 0.5)
    metallic = coated | (np.abs(mat - STEEL) < 0.5) | (np.abs(mat - PHOSPHATE) < 0.5)
    moulded = (np.abs(mat - POLYMER) < 0.5) | (np.abs(mat - EARTH) < 0.5)
    brushed = tx.noise(q * np.array([1.0, 1.0, 0.03]), 3200)
    height += metallic * brushed * 0.0000020
    height += moulded * tx.fbm(q, 1700, 2) * 0.000008

    # Handling wear: bare metal on worn edges, sheen on touched faces, dust in corners.
    broken = tx.smooth(-0.25, 0.45, fine + base * 0.9)
    edge = edge * tx.smooth(0.45, 0.8, occlusion)  # Wear needs contact, so nothing rubs inside a recess.
    if name == "red_dot":
        edge = edge * tx.smooth(0.0425, 0.0445, np.hypot(q[..., 0], (q[..., 1] - 0.0440) * 1.25) * 2)
    broken = broken * tx.smooth(-0.55, 0.35, tx.fbm(q, 24, 2))  # Whole regions stay fresh, handled ones are worn.
    worn = np.clip(edge * broken * 1.2, 0, 1) * coated
    scratch = tx.smooth(0.62, 0.70, np.abs(tx.noise(q * np.array([1.0, 1.0, 0.10]) + tx.noise(q, 30)[..., None] * 0.002, 900))) * tx.smooth(0.2, 0.6, base) * coated
    worn = np.clip(worn + scratch * 0.35, 0, 1)
    colour = tx.mix(colour, white * np.array([0.20, 0.195, 0.185]), worn * 0.8)
    rough, metal = tx.mix(rough, 0.34, worn), tx.mix(metal, 1.0, worn)
    rub = edge * broken * (moulded | (np.abs(mat - RUBBER) < 0.5))
    colour = tx.mix(colour, colour * 1.5 + 0.012, rub * 0.7)
    dust = tx.smooth(0.85, 0.35, occlusion) * tx.smooth(-0.5, 0.5, base + fine) * 0.42
    colour = tx.mix(colour, white * np.array([0.075, 0.064, 0.050]), dust * (np.abs(mat - WHITE) > 0.5) * 0.45)
    rough = np.clip(rough + dust * 0.3, 0.18, 1)
    prints = tx.smooth(0.15, 0.5, tx.fbm(q, 130, 3))
    rough = np.clip(rough - prints * 0.07 * (1 - dust), 0.16, 1)
    return height, colour, np.stack([occlusion, rough, np.clip(metal, 0, 1)], -1)


def export(name, build, size, out: Path, draft=False):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    nodes = build()
    obj = assemble(nodes)
    mesh = obj.data
    LOG.info("%s: %d triangles", name, len(mesh.polygons))
    masks = np.ones((256, 256, 2), np.float32) if draft else bake_masks(obj, max(size // 2, 256))
    masks = np.stack([ndimage.zoom(ndimage.gaussian_filter(masks[..., k], 0.6), size / len(masks), order=1) for k in range(2)], -1)
    count = len(mesh.loops)
    vertex, uv, normal = np.zeros(count, int), np.zeros(count * 2), np.zeros(count * 3)
    mesh.loops.foreach_get("vertex_index", vertex)
    mesh.uv_layers.active.data.foreach_get("uv", uv)
    mesh.corner_normals.foreach_get("vector", normal)
    co = np.zeros(len(mesh.vertices) * 3)
    mesh.vertices.foreach_get("co", co)
    node, mat = np.zeros(len(mesh.polygons), int), np.zeros(len(mesh.polygons), int)
    mesh.attributes["node"].data.foreach_get("value", node)
    mesh.attributes["mat"].data.foreach_get("value", mat)
    position, normal, uv = co.reshape(-1, 3)[vertex], normal.reshape(-1, 3), uv.reshape(-1, 2)
    uv[:, 1] = 1 - uv[:, 1]
    tris = np.arange(count).reshape(-1, 3)
    fields, mask = tx.rasterise(uv, tris, {"p": position, "n": normal, "mat": np.repeat(mat, 3), "node": np.repeat(node, 3)}, size)
    e1, e2 = uv[tris[:, 1]] - uv[tris[:, 0]], uv[tris[:, 2]] - uv[tris[:, 0]]
    area = np.linalg.norm(np.cross(position[tris[:, 1]] - position[tris[:, 0]], position[tris[:, 2]] - position[tris[:, 0]]), axis=1).sum()
    metres = np.sqrt(area / np.abs(e1[:, 0] * e2[:, 1] - e1[:, 1] * e2[:, 0]).sum()) / size
    LOG.info("%s: %.3f mm per texel, %.0f%% of the map used", name, metres * 1000, mask.mean() * 100)
    fields = {k: tx.fill(v, mask) for k, v in fields.items()}
    height, colour, orm = paint(name, size, fields["p"], fields["n"], fields["mat"], fields["node"], masks, metres)
    tx.save_webp(out / f"{name}_color.webp", tx.to_srgb(tx.fill(colour, mask)), 88)
    tx.save_webp(out / f"{name}_normal.webp", tx.normal_map(tx.fill(height, mask), metres), 90)
    tx.save_webp(out / f"{name}_orm.webp", tx.fill(orm, mask), 86)
    parts = []
    for index, key in enumerate(nodes):
        chosen = np.repeat(node == index, 3)
        parts.append((key, position[chosen] - np.array([index, 0, 0]), normal[chosen], uv[chosen]))
    write_static_glb(out / f"{name}.glb", parts, name)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--only", help="comma-separated asset names")
    parser.add_argument("--draft", action="store_true", help="small textures without the bake, to check shapes")
    args = parser.parse_args()
    sys.modules.setdefault("weapons_kit", sys.modules[__name__])  # The rifle imports these helpers back.
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    args.out.mkdir(parents=True, exist_ok=True)
    for name, (build, size) in ASSETS.items():
        if not args.only or name in args.only.split(","):
            export(name, build, size // 4 if args.draft else size, args.out, args.draft)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
