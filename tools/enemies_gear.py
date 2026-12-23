"""Model the tactical gear that is worn over the source soldiers.

Everything is built from a few parametric shapes (rounded boxes, ribbons, tubes, fitted shells) that
are shrink-fitted to the body with ray casts. Coordinates are Blender's: Z up, the soldier faces -Y,
his right hand is at -X. Each part names the trim swatch it uses and how it follows the skeleton.
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from scipy import ndimage

from enemies_geartex import swatch_rect


@dataclass
class Part:
    """Triangles with per-corner UVs. `bind` is a bone name, 'rigid' (one blend for all) or 'near' (per vertex)."""
    vertices: np.ndarray
    triangles: np.ndarray
    uv: np.ndarray
    bind: str = "rigid"
    sharp: float = 50.0
    region: str = ""
    anchor: tuple | None = None  # Rigid parts take their bone weights here, so that joined parts never drift apart.
    tag: str = ""                # Name of the option this part belongs to, see Look.variants in enemies_build.py.

    def moved(self, matrix: np.ndarray, offset) -> "Part":
        """Rotate by a 3 x 3 matrix, then translate."""
        self.vertices = self.vertices @ np.asarray(matrix).T + np.asarray(offset)
        return self


def tagged(tag: str, parts) -> list[Part]:
    """Mark parts that only some versions of a soldier wear."""
    parts = parts if isinstance(parts, list) else [parts]
    for part in parts:
        part.tag = tag
    return parts


def frame(normal, up=(0, 0, 1)) -> np.ndarray:
    """Columns (right, up, out) of a frame whose +Z looks along `normal`."""
    z = np.asarray(normal, float) / (np.linalg.norm(normal) + 1e-12)
    x = np.cross(up, z); x /= max(np.linalg.norm(x), 1e-9)
    return np.stack([x, np.cross(z, x), z], 1)


def tilt(degrees: float) -> np.ndarray:
    """Rotation in the plane of a pouch front."""
    a = np.radians(degrees)
    return np.array([[np.cos(a), -np.sin(a), 0], [np.sin(a), np.cos(a), 0], [0, 0, 1]])


def map_uv(points: np.ndarray, swatch: str) -> np.ndarray:
    """Place 0..1 coordinates into a swatch."""
    u0, v0, u1, v1 = swatch_rect(swatch)
    return np.stack([u0 + (u1 - u0) * np.clip(points[..., 0], 0, 1), v0 + (v1 - v0) * np.clip(points[..., 1], 0, 1)], -1)


def grid_triangles(rows: int, columns: int, wrap: bool = False) -> np.ndarray:
    """Triangles of a (rows x columns) vertex grid, counter-clockwise when u goes right and v goes up."""
    triangles = []
    for r in range(rows - 1):
        for c in range(columns if wrap else columns - 1):
            a, b = r * columns + c, r * columns + (c + 1) % columns
            d, e = a + columns, b + columns
            triangles += [(a, b, e), (a, e, d)]
    return np.array(triangles)


def rounded_box(width, height, depth, front="cordura", side="cordura", radius=0.008, puff=0.0, cells=3, bind="rigid",
                taper=1.0, metre=4.0, back=False) -> Part:
    """Soft box from z=0 to z=depth. `puff` bulges the front, `taper` scales the width at the bottom."""
    size = np.array([width, height, depth]) / 2
    radius = min(radius, size.min() * 0.95)
    vertices, triangles, uvs, count = [], [], [], 0
    for axis in range(3):
        for sign in (-1, 1):
            if axis == 2 and sign < 0 and not back:
                continue  # The back lies against the body.
            a, b = (axis + 1) % 3, (axis + 2) % 3
            la = [-1, *np.linspace(-1 + radius / size[a], 1 - radius / size[a], cells if a != 2 else 2), 1]
            lb = [-1, *np.linspace(-1 + radius / size[b], 1 - radius / size[b], cells if b != 2 else 2), 1]
            p = np.zeros((len(lb) * len(la), 3))
            p[:, a], p[:, b], p[:, axis] = np.tile(la, len(lb)), np.repeat(lb, len(la)), sign
            p *= size
            t = grid_triangles(len(lb), len(la))
            if sign < 0:
                t = t[:, ::-1]
            if axis == 2:
                uv, swatch = p[:, :2] / size[:2] * 0.5 + 0.5, front if sign > 0 else side
            else:
                other = 1 if axis == 0 else 0
                uv = np.stack([p[:, 2] * metre + 0.5, p[:, other] * metre + 0.5], 1) if axis == 0 else np.stack([p[:, 0] * metre + 0.5, p[:, 2] * metre + 0.5], 1)
                swatch = side
            inner = np.clip(p, -(size - radius), size - radius)
            delta = p - inner
            length = np.linalg.norm(delta, axis=1, keepdims=True)
            p = inner + np.where(length > 1e-9, delta / np.maximum(length, 1e-9) * radius, 0)
            vertices.append(p); triangles.append(t + count); uvs.append(map_uv(uv, swatch)[t]); count += len(p)
    v = np.concatenate(vertices)
    q = v / size
    v[:, 2] += puff * np.clip(1 - q[:, 0] ** 2, 0, 1) * np.clip(1 - q[:, 1] ** 2, 0, 1) * (q[:, 2] > 0)
    v[:, 0] *= 1 + (taper - 1) * (0.5 - q[:, 1] * 0.5)
    v[:, 2] += depth / 2
    return Part(v, np.concatenate(triangles), np.concatenate(uvs), bind)


def tube(points, radius, swatch="rubber", sides=6, bind="rigid", caps=True) -> Part:
    """Round cable or bar along a polyline. `radius` may be one value per point."""
    points = np.asarray(points, float)
    radii = np.broadcast_to(radius, len(points))
    rings, uvs = [], []
    tangent = np.gradient(points, axis=0)
    up = np.array([0.13, 0.21, 0.97])
    along = np.r_[0, np.cumsum(np.linalg.norm(np.diff(points, axis=0), axis=1))]
    for p, t, r, s in zip(points, tangent, radii, along):
        m = frame(t, up)
        angles = np.arange(sides) / sides * 2 * np.pi
        rings.append(p + (np.outer(np.cos(angles), m[:, 0]) + np.outer(np.sin(angles), m[:, 1])) * r)
        uvs.append(np.stack([0.15 + 0.7 * np.abs(np.arange(sides) / sides * 2 - 1), np.full(sides, (s * 4) % 1.0 if along[-1] > .25 else s * 4)], 1))
    vertices, uv = np.concatenate(rings), np.concatenate(uvs)
    triangles = grid_triangles(len(points), sides, wrap=True)
    if caps:
        n = len(vertices)
        vertices = np.vstack([vertices, points[0], points[-1]]); uv = np.vstack([uv, [0.5, 0.5], [0.5, 0.5]])
        last = n - sides
        triangles = np.vstack([triangles, [(n, (k + 1) % sides, k) for k in range(sides)],
                               [(n + 1, last + k, last + (k + 1) % sides) for k in range(sides)]])
    return Part(vertices, triangles, map_uv(uv, swatch)[triangles], bind, 60)


def ribbon(points, normals, width, thickness=0.004, swatch="webbing", bind="near", repeat=0.12) -> Part:
    """Webbing strap along a polyline, lying on the surface with the given normals."""
    points, normals = np.asarray(points, float), np.asarray(normals, float)
    normals = normals / np.linalg.norm(normals, axis=1, keepdims=True)
    tangent = np.gradient(points, axis=0); tangent /= np.linalg.norm(tangent, axis=1, keepdims=True)
    side = np.cross(tangent, normals); side /= np.linalg.norm(side, axis=1, keepdims=True)
    widths = np.broadcast_to(width, len(points))[:, None] / 2
    lip = normals * thickness
    corners = [points - side * widths - lip * 0.6, points - side * widths * 0.96 + lip, points + side * widths * 0.96 + lip, points + side * widths - lip * 0.6]
    vertices = np.stack(corners, 1).reshape(-1, 3)
    along = np.r_[0, np.cumsum(np.linalg.norm(np.diff(points, axis=0), axis=1))] / repeat
    triangles, uvs = [], []
    across = [0, 0.03, 0.97, 1]
    for k in range(len(points) - 1):
        base = np.floor(along[k] + 1e-6)
        v0, v1 = along[k] - base, min(along[k + 1] - base, 1)
        for c in range(3):
            a, b, d, e = k * 4 + c, k * 4 + c + 1, k * 4 + c + 4, k * 4 + c + 5
            triangles += [(a, b, e), (a, e, d)]
            uvs += [[(across[c], v0), (across[c + 1], v0), (across[c + 1], v1)], [(across[c], v0), (across[c + 1], v1), (across[c], v1)]]
    part = Part(vertices, np.array(triangles), map_uv(np.array(uvs), swatch), bind, 40)
    first = vertices[list(triangles[2])]
    if np.dot(np.cross(first[1] - first[0], first[2] - first[0]), normals[0]) < 0:
        part.triangles, part.uv = part.triangles[:, ::-1], part.uv[:, ::-1]
    return part


class Fitter:
    """Ray casts against the body in its rest pose."""

    def __init__(self, vertices: np.ndarray, triangles: np.ndarray):
        self.tree = BVHTree.FromPolygons([Vector(v) for v in vertices], [tuple(int(i) for i in t) for t in triangles])

    def ray(self, origin, direction, limit=0.6):
        """@return hit point as an array, or None."""
        hit = self.tree.ray_cast(Vector(origin), Vector(direction).normalized(), limit)[0]
        return None if hit is None else np.array(hit)

    def torso(self, angles: np.ndarray, heights: np.ndarray, sigma=1.5, centre=(0.0, 0.01)) -> np.ndarray:
        """Smoothed radius of the torso per (height, angle). Angle 0 is the front (-Y), positive toward +X."""
        radii = np.zeros((len(heights), len(angles)))
        for i, z in enumerate(heights):
            for j, a in enumerate(angles):
                d = np.array([np.sin(a), -np.cos(a), 0])
                start = np.array([centre[0], centre[1], z]) + d * 0.27
                hit = self.ray(start, -d, 0.27)
                radii[i, j] = 0.13 if hit is None else np.hypot(hit[0] - centre[0], hit[1] - centre[1])
        wrap = "wrap" if angles[-1] - angles[0] > 6 else "nearest"
        smoothed = ndimage.gaussian_filter(ndimage.maximum_filter(radii, 3, mode=("nearest", wrap)), sigma, mode=("nearest", wrap))
        return np.maximum(smoothed, radii)

    def on_torso(self, angle, z, offset=0.0, centre=(0.0, 0.01)):
        """Point and outward normal on the torso."""
        near = np.linspace(-0.12, 0.12, 3)
        radius = self.torso(angle + near, np.array([z - 0.02, z, z + 0.02]), 0.7, centre)[1, 1] + offset
        d = np.array([np.sin(angle), -np.cos(angle), 0])
        return np.array([centre[0], centre[1], z]) + d * radius, d


def fitted_shell(fit: Fitter, angles, heights, offset, thickness, swatch, uv_scale=(1, 1), bind="near", centre=(0.0, 0.01), width=None) -> Part:
    """Panel wrapped around the torso with closed edges. `width(z)` scales the angles, to taper the panel."""
    angles, heights = np.asarray(angles, float), np.asarray(heights, float)
    closed = angles[-1] - angles[0] > 6.2
    base = fit.torso(angles, heights, 1.4, centre)
    rows, columns = len(heights), len(angles)

    def surface(extra):
        grid = np.zeros((rows, columns, 3))
        for i, z in enumerate(heights):
            a = angles * (width(z) if width else 1)
            r = np.interp(a, angles, base[i]) + extra
            grid[i] = np.stack([centre[0] + np.sin(a) * r, centre[1] - np.cos(a) * r, np.full(columns, z)], 1)
        return grid
    outer, inner = surface(offset + thickness), surface(offset - 0.02)
    v = np.linspace(0, 1, rows); u = np.linspace(0, 1, columns)
    uv = np.stack([np.tile(u, rows), np.repeat(v, columns)], 1)
    t = grid_triangles(rows, columns)
    corner = uv[t] * np.array(uv_scale)
    corner = corner - np.floor(corner.min(1, keepdims=True) + 1e-6)
    parts_v, parts_t, parts_uv = [outer.reshape(-1, 3)], [t], [map_uv(corner, swatch)]
    count = rows * columns

    def edge(outer_line, inner_line, flip):
        nonlocal count
        n = len(outer_line)
        # A narrow chamfer keeps the edge from looking like cut cardboard.
        middle = outer_line * 0.75 + inner_line * 0.25
        line = np.vstack([outer_line, middle, inner_line])
        tt = grid_triangles(3, n)
        if flip:
            tt = tt[:, ::-1]
        uu = np.stack([np.tile(np.linspace(0, 1, n), 3), np.repeat([0.12, 0.09, 0.02], n)], 1)
        parts_v.append(line); parts_t.append(tt + count); parts_uv.append(map_uv(uu, "cordura")[tt]); count += len(line)
    edge(outer[0], inner[0], True); edge(outer[-1], inner[-1], False)
    if not closed:
        edge(outer[:, 0], inner[:, 0], False); edge(outer[:, -1], inner[:, -1], True)
    return Part(np.concatenate(parts_v), np.concatenate(parts_t), np.concatenate(parts_uv), bind, 45)


def shoulder_path(fit: Fitter, x: float, front_z=1.40, back_z=1.42, offset=0.012, steps=11):
    """Path over the shoulder from chest to back at a given x, with normals."""
    centre = np.array([x, 0.02, 1.36])
    points, normals = [], []
    for a in np.linspace(np.radians(-62), np.radians(242), 60):
        d = np.array([0, -np.cos(a), np.sin(a)])
        hit = fit.ray(centre + d * 0.32, -d, 0.32)
        if hit is not None:
            points.append(hit); normals.append(d)
    points, normals = np.array(points), np.array(normals)
    points = ndimage.gaussian_filter1d(points, 2.2, axis=0, mode="nearest") + normals * offset
    top = int(points[:, 2].argmax())
    front = next(i for i in range(top, -1, -1) if points[i, 2] < front_z or i == 0)
    back = next(i for i in range(top, len(points)) if points[i, 2] < back_z or i == len(points) - 1)
    pick = np.linspace(front, back, steps).round().astype(int)
    return points[pick], normals[pick]


def pouch(fit, angle, z, size, swatch="flap", offset=0.016, turn=0.0, puff=0.006, **options) -> Part:
    """Rounded box standing on the torso surface, flat against its local normal."""
    point, normal = fit.on_torso(angle, z, offset)
    return rounded_box(*size, front=swatch, puff=puff, back=True, **options).moved(frame(normal) @ tilt(turn), point)


def block(width, height, depth, swatch, top=0.86, **options) -> Part:
    """Five-sided chamfered block for buckles, plates and caps, ten times cheaper than a rounded box."""
    w, h = width / 2, height / 2
    ring = np.array([(-w, -h), (w, -h), (w, h), (-w, h)])
    points = np.vstack([np.c_[ring, np.zeros(4)], np.c_[ring, np.full(4, depth * 0.6)], np.c_[ring * top, np.full(4, depth)]])
    t = [(r * 4 + a, r * 4 + b, r * 4 + 4 + b) for r in (0, 1) for a, b in ((0, 1), (1, 2), (2, 3), (3, 0))]
    t += [(r * 4 + a, r * 4 + 4 + b, r * 4 + 4 + a) for r in (0, 1) for a, b in ((0, 1), (1, 2), (2, 3), (3, 0))]
    t = np.array([*t, (8, 9, 10), (8, 10, 11)])
    uv = np.clip(points[:, :2] / [width, height] + 0.5, 0, 1)
    return Part(points, t, map_uv(uv, swatch)[t], options.get("bind", "rigid"), 30)


def sag(part: Part, height: float, amount: float) -> Part:
    """Let the contents of a soft box settle: the lower front hangs outward and slightly down."""
    v = part.vertices
    low = np.clip(0.5 - v[:, 1] / height, 0, 1)
    v[:, 2] += amount * np.sin(low ** 0.8 * np.pi * 0.86) * (v[:, 2] > 0.006)
    v[:, 1] -= amount * 0.45 * low * np.clip(1 - (2 * v[:, 0] / (np.ptp(v[:, 0]) + 1e-6)) ** 2, 0, 1) * (v[:, 2] > 0.006)
    return part


def flap_pouch(fit, angle, z, size, offset=0.016, turn=0.0, cover=0.42, strap=True, cloth="cordura", droop=0.006) -> list[Part]:
    """Closed pouch: a sagging bag, a separate lid that stands off the bag, and a strap with a buckle."""
    width, height, depth = size
    point, normal = fit.on_torso(angle, z, offset)
    basis = frame(normal) @ tilt(turn)
    bag = sag(rounded_box(width, height, depth, front="molle" if height > 0.11 else cloth, side=cloth, radius=min(0.010, depth * 0.3), puff=0.006, cells=3, back=True), height, droop)
    top, low, front = height / 2, height * (0.5 - cover), depth + 0.0035
    path = np.array([(top - 0.012, 0.000), (top + 0.003, depth * 0.10), (top + 0.0055, depth * 0.45), (top + 0.0045, depth * 0.85), (top - 0.004, front + 0.002),
                     (top - height * cover * 0.45, front + 0.0065), (low + 0.012, front + 0.0075), (low, front + 0.0105)])
    points = np.c_[np.zeros(len(path)), path]
    normals = np.array([(0, 0.4, 0), (0, 1, 0), (0, 1, 0), (0, 1, 0.35), (0, 0.6, 1), (0, 0, 1), (0, 0, 1), (0, 0.1, 1.0)], float)
    normals[0] = (0, 1, -0.2)
    total = np.linalg.norm(np.diff(points, axis=0), axis=1).sum()
    lid = ribbon(points, normals, width * np.array([0.98, 1.0, 1.05, 1.06, 1.06, 1.06, 1.05, 1.0]), 0.0028, "flap", "rigid", total * 1.001)
    parts = [bag, lid]
    if strap:
        drop = np.array([(top - 0.010, front + 0.0062), (top - height * cover * 0.5, front + 0.0100), (low, front + 0.0140), (low - 0.016, front + 0.0095), (low - height * 0.24, front + 0.0085)])
        tape = ribbon(np.c_[np.zeros(len(drop)), drop], [(0, 0, 1)] * len(drop), min(0.024, width * 0.32), 0.0022, "webbing", "rigid")
        clip = block(min(0.030, width * 0.42), 0.024, 0.0075, "buckle").moved(np.eye(3), (0, low - 0.008, front + 0.0115))
        parts += [tape, clip]
    return [p.moved(basis, point) for p in parts]


def magazine_pouch(fit, angle, z, offset=0.016, tall=0.135, showing=0.050, width=0.072, turn=0.0) -> list[Part]:
    """Open pouch with the top of a magazine sticking out, held down by a bungee with a pull tab."""
    point, normal = fit.on_torso(angle, z, offset)
    basis = frame(normal) @ tilt(turn)
    body = sag(rounded_box(width, tall, 0.030, "molle", "cordura", radius=0.008, puff=0.005, cells=3), tall, 0.003)
    mag = rounded_box(width * 0.80, tall, 0.021, "magazine", "magazine", radius=0.004, cells=2).moved(np.eye(3), (0, showing, 0.005))
    plate = block(width * 0.84, 0.026, 0.010, "polymer").moved(np.stack([[1, 0, 0], [0, 0, -1], [0, 1, 0]], 1).T, (0, tall / 2 + showing - 0.003, 0.0155))
    rim = ribbon(np.c_[np.linspace(-0.5, 0.5, 5) * width * 1.01, np.full(5, tall / 2 - 0.007), np.array([0.018, 0.0335, 0.0355, 0.0335, 0.018])],
                 [(-0.6, 0, 1), (-0.1, 0, 1), (0, 0, 1), (0.1, 0, 1), (0.6, 0, 1)], 0.018, 0.0022, "webbing", "rigid")
    cord = [(x, y, d) for x, y, d in ((-width * 0.30, tall / 2 - 0.010, 0.037), (-width * 0.22, tall / 2 + 0.020, 0.030), (0, tall / 2 + showing + 0.0085, 0.017), (width * 0.22, tall / 2 + 0.020, 0.030), (width * 0.30, tall / 2 - 0.010, 0.037))]
    pull = block(0.015, 0.024, 0.005, "polymer").moved(np.eye(3), (0, tall / 2 + showing * 0.62, 0.0275))
    return [p.moved(basis, point) for p in (body, mag, plate, rim, tube(cord, 0.0022, "rubber", 4, caps=False), pull)]


def grenade_pouch(fit, angle, z, offset=0.016) -> list[Part]:
    """Smoke canister in a short sleeve with a retaining strap."""
    point, normal = fit.on_torso(angle, z, offset)
    basis = frame(normal)
    can = [(0, y, 0.026) for y in (-0.055, -0.052, 0.052, 0.056, 0.057, 0.070, 0.072)]
    sleeve = [(0, y, 0.025) for y in (-0.062, -0.058, 0.0, 0.022, 0.024)]
    strap = np.array([(0.030, -0.004), (0.052, 0.012), (0.074, 0.020), (0.076, 0.034), (0.055, 0.054), (0.020, 0.0565)])
    return [p.moved(basis, point) for p in (tube(can, [0.018, 0.0225, 0.0225, 0.019, 0.010, 0.010, 0.008], "can", 12), tube(sleeve, [0.020, 0.0265, 0.0275, 0.0270, 0.0235], "cordura", 12),
                                            ribbon(np.c_[np.zeros(6), strap], [(0, 0, -1), (0, 1, -1), (0, 1, 0), (0, 1, 0.4), (0, 0.5, 1), (0, 0, 1)], 0.018, 0.002, "webbing", "rigid"))]


def medical_pouch(fit, angle, z, offset=0.010) -> list[Part]:
    """Zipped pouch with a tourniquet held across its front by elastic."""
    point, normal = fit.on_torso(angle, z, offset)
    basis = frame(normal)
    bar = [(x, 0.0, 0.066 - abs(x) * 0.1) for x in (-0.058, -0.02, 0.02, 0.058)]
    parts = [sag(rounded_box(0.115, 0.145, 0.050, "zip", "cordura", 0.014, puff=0.010, cells=3, back=True), 0.145, 0.006), tube(bar, [0.007, 0.009, 0.009, 0.007], "rubber", 6)]
    for x in (-0.034, 0.034):
        parts.append(ribbon([(x, -0.030, 0.062), (x, -0.012, 0.071), (x, 0.0, 0.0755), (x, 0.012, 0.071), (x, 0.030, 0.062)], [(0, -0.3, 1), (0, -0.8, 1), (0, 0, 1), (0, 0.8, 1), (0, 0.3, 1)], 0.018, 0.0018, "webbing", "rigid"))
    return [p.moved(basis, point) for p in parts]


def name_panel(fit, angle, z, size=(0.095, 0.045), offset=0.020) -> list[Part]:
    """Hook-and-loop field on the chest with a subdued unit tab."""
    point, normal = fit.on_torso(angle, z, offset)
    basis = frame(normal)
    return [block(*size, 0.0035, "velcro", 0.97).moved(basis, point), block(size[0] * 0.60, size[1] * 0.62, 0.0030, "patch", 0.96).moved(basis, point + normal * 0.0034)]


def plate_carrier(fit, front_swatch="molle") -> list[Part]:
    """Front and back plate bags, shoulder straps with pads and a cummerbund."""
    parts = []
    heights = np.linspace(1.115, 1.445, 9)

    def taper(z):  # Shooter's cut: narrower above the armpits.
        return 1 - 0.42 * float(np.clip((z - 1.31) / 0.12, 0, 1)) ** 1.3
    front = np.linspace(-0.92, 0.92, 11)
    parts.append(fitted_shell(fit, front, heights, 0.000, 0.020, front_swatch, (2, 2), "near", width=taper))
    parts.append(back_plate(fit, taper, front_swatch))
    parts.append(fitted_shell(fit, np.linspace(-np.pi, np.pi, 33), np.array([1.075, 1.085, 1.145, 1.215, 1.225]), 0.0, 0.010, "molle", (8, 0.8), "near"))
    for x in (-0.106, 0.106):
        points, normals = shoulder_path(fit, x, steps=15)
        parts.append(ribbon(points, normals, 0.052, 0.006, "cordura", repeat=0.25))
        middle = slice(4, -4)
        pad_points, pad_normals = points[middle], normals[middle]
        count = len(pad_points)
        swell = np.sin(np.linspace(0.12, np.pi - 0.12, count))
        parts.append(ribbon(pad_points + pad_normals * (0.004 + 0.007 * swell[:, None]), pad_normals, 0.050 + 0.020 * swell ** 0.6, 0.008, "padding", repeat=0.25))
        for k in (count // 2 - 2, count // 2 + 1):  # Keepers for cables.
            n, p = pad_normals[k], pad_points[k] + pad_normals[k] * 0.0185
            across = np.linspace(-0.034, 0.034, 4)
            parts.append(ribbon([p + [v, 0, 0] - n * (abs(v) * 0.12) for v in across], [n] * 4, 0.020, 0.0020, "webbing", "near"))
        for k in (1, -2):
            parts.append(block(0.044, 0.030, 0.010, "buckle", bind="near").moved(frame(normals[k]), points[k] + normals[k] * 0.006))
        parts[-1].bind = parts[-2].bind = "rigid"
    return parts


def back_plate(fit, taper, swatch) -> Part:
    """Same as the front plate, turned to face backward."""
    class Turned:
        """View of the fitter that looks at the soldier's back."""
        @staticmethod
        def torso(angles, heights, sigma, centre):
            return fit.torso(np.asarray(angles) + np.pi, heights, sigma, centre)
    shell = fitted_shell(Turned, np.linspace(-0.92, 0.92, 11), np.linspace(1.115, 1.475, 9), 0.000, 0.020, swatch, (2, 2), "near", width=taper)
    centre = np.array([0.0, 0.01, 0])
    shell.vertices = (shell.vertices - centre) * [-1, -1, 1] + centre
    return shell


def belt(fit, z=0.985) -> list[Part]:
    """Padded battle belt with a buckle."""
    ring = fitted_shell(fit, np.linspace(-np.pi, np.pi, 33), np.array([z - 0.028, z - 0.022, z + 0.022, z + 0.028]), 0.0, 0.010, "webbing", (16, 1), "near")
    point, normal = fit.on_torso(0.0, z, 0.010)
    return [ring, rounded_box(0.062, 0.050, 0.014, "buckle", radius=0.005).moved(frame(normal), point)]


def thigh_rig(fit, side: int, holster=True) -> list[Part]:
    """Drop-leg holster (right) or pouch (left) with two leg straps and a hanger to the belt."""
    parts, bone = [], f"Bip01 {'L' if side > 0 else 'R'} Thigh"
    centre = np.array([0.098 * side, 0.0])
    for z in (0.695, 0.775):
        angles = np.linspace(0, 2 * np.pi, 25)[:-1]
        reach = np.zeros(24)
        for lift in (-0.018, 0.0, 0.018):  # The strap spans hollows and never dips into a fold.
            for k, a in enumerate(angles):
                hit = fit.ray(np.array([*centre, z + lift]), np.array([np.sin(a), -np.cos(a), 0]), 0.2)
                reach[k] = max(reach[k], 0.09 if hit is None else np.hypot(*(hit[:2] - centre)))
        reach = np.minimum(reach, np.median(reach) * 1.18)  # Rays on the inside may reach the other leg.
        reach = np.maximum(ndimage.gaussian_filter1d(ndimage.maximum_filter1d(reach, 3, mode="wrap"), 1.2, mode="wrap"), reach) + 0.004
        ring = np.array([[centre[0] + np.sin(a) * r, centre[1] - np.cos(a) * r, z] for a, r in zip([*angles, 0], [*reach, reach[0]])])
        parts.append(ribbon(ring, [(np.sin(a), -np.cos(a), 0) for a in [*angles, 0]], 0.036, 0.0035, "webbing", "near", 0.12))
        front = ring[2 if side > 0 else -3]
        parts.append(block(0.044, 0.034, 0.009, "buckle").moved(frame([side * 0.5, -0.86, 0]), front + np.array([side * 0.5, -0.86, 0]) * 0.002))
    d = np.array([side, -0.05, 0.0]); d /= np.linalg.norm(d)
    hit = fit.ray(np.array([*centre, 0.76]), d, 0.3)
    basis = frame(d)
    if holster:
        parts.append(rounded_box(0.115, 0.19, 0.012, "polymer", "polymer", 0.005, cells=2, bind=bone).moved(basis, hit + d * 0.002))
        parts.append(rounded_box(0.058, 0.150, 0.036, "polymer", "polymer", 0.010, cells=2, bind=bone, taper=0.72).moved(basis, hit + basis @ [0.0, -0.018, 0.012]))
        parts.append(rounded_box(0.034, 0.085, 0.028, "magazine", "rubber", 0.007, cells=2, bind=bone).moved(basis @ tilt(-14 * side), hit + basis @ [0.024 * -side, 0.078, 0.014]))
        parts.append(rounded_box(0.040, 0.034, 0.026, "metal", "metal", 0.005, cells=2, bind=bone).moved(basis, hit + basis @ [-0.004, 0.066, 0.016]))
    else:
        parts.append(rounded_box(0.12, 0.155, 0.045, "zip", radius=0.012, puff=0.012, bind=bone).moved(basis, hit + d * 0.004))
    for y in (-0.03, 0.03):
        top = fit.ray([0.05 * side, y, 0.985], [side, 0, 0], 0.4)
        path = np.linspace([hit[0] + side * 0.006, y, 0.83], [top[0] + side * 0.012, y, 0.985], 4)
        parts.append(ribbon(path, [d] * 4, 0.026, 0.003, bind="near"))
    return parts


def knee_pads(fit) -> list[Part]:
    """Hard caps over the knees with two straps each."""
    parts = []
    for side in (-1, 1):
        centre = np.array([0.108 * side, -0.012])
        rows, columns = 7, 7
        grid = np.zeros((rows, columns, 3))
        for i, z in enumerate(np.linspace(0.415, 0.575, rows)):
            for j, a in enumerate(np.linspace(-1.05, 1.05, columns)):
                d = np.array([np.sin(a), -np.cos(a), 0])
                hit = fit.ray(np.array([*centre, z]), d, 0.2)
                r = 0.075 if hit is None else np.hypot(*(hit[:2] - centre))
                grid[i, j] = (r, a, z)
        grid[..., 0] = ndimage.gaussian_filter(grid[..., 0], 1.6, mode="nearest")
        v, h = np.mgrid[-1:1:rows * 1j, -1:1:columns * 1j]
        edge = np.clip(np.maximum(np.abs(v) ** 3 * 0.9 + np.abs(h) ** 3 * 0.9, 0), 0, 1)
        r = grid[..., 0] + 0.024 * (1 - edge) + 0.002
        a = grid[..., 1] * (1 - 0.22 * np.abs(v) ** 3)
        points = np.stack([centre[0] + np.sin(a) * r, centre[1] - np.cos(a) * r, grid[..., 2]], -1).reshape(-1, 3)
        t = grid_triangles(rows, columns)
        uv = np.stack([h.ravel() * 0.5 + 0.5, v.ravel() * 0.5 + 0.5], 1)
        bone = f"Bip01 {'L' if side > 0 else 'R'} Calf"
        parts.append(Part(points, t, map_uv(uv, "pad")[t], "near", 70))
        for z in (0.435, 0.555):
            ring, normals = [], []
            for a in np.linspace(0.9, 2 * np.pi - 0.9, 13):
                d = np.array([np.sin(a), -np.cos(a), 0])
                hit = fit.ray(np.array([*centre, z]), d, 0.2)
                ring.append((hit if hit is not None else np.array([*centre, z]) + d * 0.075) + d * 0.003); normals.append(d)
            parts.append(ribbon(ndimage.gaussian_filter1d(np.array(ring), 0.8, axis=0, mode="nearest"), normals, 0.030, 0.003, bind="near"))
    return parts


def neck_cloth(swatch, radius, height, z=1.545, lumps=0.010, seed=1, slope=0.12, bind="near") -> Part:
    """Gaiter or scarf: a few rolled, uneven folds around the neck."""
    rng = np.random.default_rng(seed)
    columns, rows = 26, 13
    a = np.linspace(0, 2 * np.pi, columns)
    phase = rng.random((4, 2)) * 6.28
    points = np.zeros((rows, columns, 3))
    for i, t in enumerate(np.linspace(0, 1, rows)):
        fold = np.abs(np.sin(t * np.pi * 2.6 + 0.6 * np.sin(a + phase[0, 0]))) * 0.55 + 0.45
        belly = np.sin(np.clip(t * 1.04, 0, 1) * np.pi) ** 0.5
        r = radius + lumps * fold * belly * 1.8 + lumps * 0.6 * np.sin(a * 3 + phase[1, 0] + t * 4) * belly - 0.018 * (1 - belly)
        front = np.cos(a)  # a = 0 is the front (-Y).
        points[i] = np.stack([np.sin(a) * r * 1.0, 0.004 - np.cos(a) * r * 1.12, z + (t - 0.5) * height - slope * front * 0.12 * (1 - t) - 0.012 * front], 1)
    t = grid_triangles(rows, columns)
    uv = np.stack([np.tile(np.linspace(0, 3, columns), rows), np.repeat(np.linspace(0, 1, rows), columns)], 1)
    corner = uv[t]; corner[..., 0] -= np.floor(corner[..., 0].min(1, keepdims=True) + 1e-6)
    return Part(points.reshape(-1, 3), t, map_uv(corner, swatch), bind, 80)


HELMET_CENTRE = np.array([0.0, -0.016, 1.712])


def helmet(night_vision=True, cover=True) -> list[Part]:
    """High-cut ballistic helmet with side rails, front shroud, battery pack and optional goggles tube pair."""
    columns, rows = 30, 9
    azimuth = np.linspace(0, 2 * np.pi, columns)
    semi = np.array([0.112, 0.138, 0.122])
    front = np.cos(azimuth)

    def rim(a):  # Height of the lower edge around the head: brow, high over the ears, low at the nape.
        c = np.cos(a)
        ear = np.exp(-((np.abs(np.sin(a)) - 1) / 0.32) ** 2)
        return 0.004 + 0.012 * np.clip(c, 0, 1) - 0.046 * np.clip(-c, 0, 1) ** 1.2 + 0.030 * ear * (c > -0.55)
    low = ndimage.gaussian_filter1d(rim(azimuth[:-1]), 1.0, mode="wrap"); low = np.r_[low, low[0]]
    points, uv = [], []
    for i in range(rows):
        t = i / (rows - 1)
        z = low + (semi[2] - low) * np.sin(t * np.pi / 2)
        level = np.clip(z / semi[2], -1, 1)
        ring = np.sqrt(np.clip(1 - np.abs(level) ** 2.3, 0, 1)) if i < rows - 1 else np.zeros(columns)
        points.append(np.stack([np.sin(azimuth) * semi[0] * ring, -np.cos(azimuth) * semi[1] * ring, z], 1))
        polar = 0.48 * (1 - t) ** 0.92
        uv.append(np.stack([0.5 + np.sin(azimuth) * polar, 0.5 + front * polar], 1))
    inner = points[0] * [0.90, 0.91, 1] + [0, 0, 0.004]
    lip = points[0] * [0.985, 0.987, 1] - [0, 0, 0.005]
    vertices = np.concatenate([inner, lip, *points]) + HELMET_CENTRE
    edge_uv = np.stack([0.5 + np.sin(azimuth) * 0.495, 0.5 + front * 0.495], 1)
    all_uv = np.concatenate([edge_uv, edge_uv, *uv])
    t = grid_triangles(rows + 2, columns)
    shell = Part(vertices, t, map_uv(all_uv, "helmet")[t], "Bip01 Head", 75, "helmet")
    parts = [shell]

    def on_shell(a, z, lift=0.0):
        level = np.clip(z / semi[2], -1, 1); r = np.sqrt(1 - np.abs(level) ** 2.3)
        p = np.array([np.sin(a) * semi[0] * r, -np.cos(a) * semi[1] * r, z])
        n = p / semi ** 2; n /= np.linalg.norm(n)
        return p + n * lift + HELMET_CENTRE, n
    head = {"bind": "Bip01 Head"}
    for side in (-1, 1):  # Accessory rails above the ears.
        path = [on_shell(side * a, z, 0.002) for a, z in ((0.85, 0.022), (1.15, 0.036), (1.57, 0.044), (2.0, 0.036), (2.3, 0.016))]
        parts.append(ribbon([p for p, _ in path], [n for _, n in path], 0.022, 0.009, "polymer", "Bip01 Head", 0.3))
    p, n = on_shell(0, 0.050, 0.0)
    parts.append(rounded_box(0.044, 0.050, 0.010, "polymer", "polymer", 0.004, cells=2, **head).moved(frame(n), p))
    parts.append(rounded_box(0.026, 0.024, 0.012, "metal", "metal", 0.003, cells=2, **head).moved(frame(n), p + n * 0.008))
    p, n = on_shell(np.pi, 0.010, 0.0)
    parts.append(rounded_box(0.080, 0.046, 0.026, "velcro", "cordura", 0.007, **head).moved(frame(n), p))
    for x in (-1, 1):  # Bungees from the shroud to the rails.
        path = [on_shell(x * a, z, 0.004)[0] for a, z in ((0.18, 0.052), (0.45, 0.060), (0.8, 0.052), (1.1, 0.045))]
        parts.append(tube(path, 0.0025, "rubber", 4, "Bip01 Head", False))
    if night_vision:
        p, n = on_shell(0, 0.066, 0.016)
        # Stowed upward: the tubes point to the sky, slightly forward.
        axis = np.array([0, 0.18, 0.98]); axis /= np.linalg.norm(axis)
        base = p + np.array([0, -0.014, 0.006])
        parts.append(rounded_box(0.030, 0.040, 0.030, "polymer", "polymer", 0.005, cells=2, **head).moved(frame([0, -1, 0.3]), base + [0, 0.022, -0.016]))
        parts.append(rounded_box(0.074, 0.020, 0.022, "polymer", "polymer", 0.005, cells=2, **head).moved(frame([0, -1, 0.4]), base + [0, -0.002, 0.004]))
        for x in (-0.027, 0.027):
            start = base + np.array([x, -0.012, -0.014])
            stations = np.array([-0.003, 0.0, 0.012, 0.014, 0.032, 0.034, 0.047, 0.049])
            radii = [0.010, 0.0150, 0.0150, 0.0128, 0.0128, 0.0158, 0.0158, 0.0130]
            parts.append(tube([start + axis * s for s in stations], radii, "polymer", 10, "Bip01 Head"))
            lens = tube([start + axis * 0.0485, start + axis * 0.0500], [0.0132, 0.0128], "lens", 10, "Bip01 Head")
            parts.append(lens)
    return parts


def boonie(seed=3) -> list[Part]:
    """Soft wide-brimmed hat."""
    columns, rows = 30, 11
    a = np.linspace(0, 2 * np.pi, columns)
    profile = [(1.66, 0.012), (1.64, 0.010), (1.02, 0.030), (0.99, 0.036), (1.0, 0.055), (0.99, 0.075), (0.93, 0.098), (0.80, 0.108), (0.55, 0.113), (0.3, 0.115), (0.0, 0.116)]
    points, uv = [], []
    wave = 0.010 * np.sin(a * 2 + 0.7) + 0.006 * np.sin(a * 5 + 2) - 0.010 * np.cos(2 * a)
    for i, (r, z) in enumerate(profile):
        droop = wave * max(0, r - 1) * 1.6
        points.append(np.stack([np.sin(a) * 0.106 * r, -np.cos(a) * 0.128 * r, z + droop], 1))
        polar = 0.48 * (1 - i / (rows - 1)) ** 0.8
        uv.append(np.stack([0.5 + np.sin(a) * polar, 0.5 + np.cos(a) * polar], 1))
    under = points[0] * [0.62, 0.62, 1] + [0, 0, 0.012]
    drop = np.array([0, 0.004, -0.030])
    vertices = (np.concatenate([under, *points])) * [0.96, 0.96, 1] + HELMET_CENTRE + drop
    t = grid_triangles(rows + 1, columns)
    all_uv = np.concatenate([uv[2], *uv])
    band = [(np.array([np.sin(x) * 0.1045, -np.cos(x) * 0.1255, 0.048]) + drop + HELMET_CENTRE, (np.sin(x), -np.cos(x), 0)) for x in a]
    return [Part(vertices, t, map_uv(all_uv, "helmet")[t], "Bip01 Head", 60, "helmet"),
            ribbon([p for p, _ in band], [n for _, n in band], 0.022, 0.003, "webbing", "Bip01 Head", 0.12)]


def radio(fit, angle=1.75, z=1.20) -> list[Part]:
    """Handheld radio in a side pouch with a long whip antenna and a press-to-talk cable."""
    point, normal = fit.on_torso(angle, z, 0.014)
    basis = frame(normal)
    top = point + basis @ [0.0, 0.10, 0.018]
    whip = [top, top + [0, 0.004, 0.05], top + [0, 0.02, 0.16], top + [0.0, 0.05, 0.27]]
    talk, talk_normal = fit.on_torso(0.55, 1.36, 0.030)
    cable = np.array([top + [0, -0.01, 0], top + [0.0, -0.06, 0.06], talk + talk_normal * 0.02 + [0.02, 0, 0.05], talk + talk_normal * 0.012])
    dense = np.stack([np.interp(np.linspace(0, 3, 10), range(4), cable[:, k]) for k in range(3)], 1)
    dense = ndimage.gaussian_filter1d(dense, 1.0, axis=0, mode="nearest")
    return [rounded_box(0.072, 0.13, 0.036, "molle", radius=0.007).moved(basis, point),
            rounded_box(0.056, 0.16, 0.026, "radio", "polymer", 0.005, cells=2).moved(basis, point + basis @ [0, 0.028, 0.005]),
            tube(whip, [0.0055, 0.004, 0.003, 0.0022], "rubber", 5),
            tube(dense, 0.0032, "rubber", 5, "near"),
            rounded_box(0.034, 0.052, 0.020, "polymer", "polymer", 0.006, cells=2).moved(frame(talk_normal), talk)]


def back_plane(fit, z: float, offset=0.016):
    """Lie flat on the back plate: a plane through its upper and lower edge. @return point at height z, frame and bone anchor."""
    high, low = (fit.on_torso(np.pi, height, offset)[0] for height in (1.43, 1.17))
    along = (high - low) / np.linalg.norm(high - low)
    point = np.array([0, np.interp(z, [low[2], high[2]], [low[1], high[1]]), z])
    return point, frame([0, along[2], -along[1]]), tuple(low * 0.4 + high * 0.6)


def back_panel(fit, z, size, **options) -> Part:
    """Flat pouch over the whole back plate."""
    point, basis, anchor = back_plane(fit, z)
    part = rounded_box(*size, back=True, **options).moved(basis, point)
    part.anchor = anchor
    return part


def backpack(fit, scale=1.0, bedroll=False) -> list[Part]:
    """Assault pack or large ruck on the back plate, with side pockets and compression straps."""
    w, h, d = 0.27 * scale, 0.40 * scale, 0.13 * scale
    origin, basis, anchor = back_plane(fit, 1.480 - h / 2 + 0.02 * scale)
    out, up = basis[:, 2], basis[:, 1]
    at = lambda x, y, z: origin + np.array([x, 0, 0]) + up * y + out * z
    parts = [rounded_box(w, h, d, "pack", "cordura", 0.045 * scale, puff=0.022, cells=5, metre=2.2, back=True).moved(basis, at(0, 0, 0)),
             rounded_box(w * 0.74, h * 0.40, 0.055 * scale, "zip", "cordura", 0.022, puff=0.010, cells=4).moved(basis, at(0, -h * 0.20, d * 0.96))]
    for side in (-1, 1):
        parts.append(rounded_box(d * 0.72, h * 0.46, 0.040, "zip", "cordura", 0.014, puff=0.010, cells=3).moved(frame([side, 0.1, 0]), at(side * w * 0.485, -h * 0.16, d * 0.5)))
        for z in (-0.02, 0.28):
            reach = np.linspace(0.01, d * 1.02, 4)
            parts.append(ribbon([at(side * (w * 0.505 + (0.012 if z < 0 else 0)), h * z, v) for v in reach], [(side, 0, 0)] * 4, 0.022, 0.003, bind="rigid"))
    handle = [at(x, h * 0.5 + 0.022 * (1 - (x / 0.05) ** 2) - 0.004, 0.03) for x in np.linspace(-0.05, 0.05, 6)]
    parts.append(tube(handle, 0.007, "webbing", 6, caps=False))
    if bedroll:
        roll = [at(x, -h * 0.5 - 0.050, d * 0.55) for x in np.linspace(-w * 0.62, w * 0.62, 6)]
        parts.append(tube(roll, [0.050, 0.056, 0.053, 0.053, 0.056, 0.050], "roll", 12))
    for part in parts:
        part.anchor = anchor
    return parts


def limb_plate(fit, start, end, out, span=(0.02, 0.62), turn=1.25, thickness=0.014, swatch="molle", bind="near", rows=6, columns=9) -> Part:
    """Curved soft armour around the outside of a limb. `out` is the side it covers."""
    start, end = np.asarray(start), np.asarray(end)
    axis = (end - start) / np.linalg.norm(end - start)
    out = np.asarray(out, float) - axis * np.dot(out, axis); out /= np.linalg.norm(out)
    side = np.cross(axis, out)
    radius, places = np.zeros((rows, columns)), np.linspace(*span, rows)
    angles = np.linspace(-turn, turn, columns)
    for i, t in enumerate(places):
        for j, a in enumerate(angles):
            d = out * np.cos(a) + side * np.sin(a)
            origin = start + (end - start) * t
            hit = fit.ray(origin + d * 0.16, -d, 0.16)
            radius[i, j] = 0.062 if hit is None else min(np.dot(hit - origin, d), 0.090)
    radius = np.maximum(ndimage.gaussian_filter(ndimage.maximum_filter(radius, 3), 1.0, mode="nearest"), radius)

    def surface(extra):
        # Sides are drawn in toward the lower edge, like a shaped flap.
        return np.array([[start + (end - start) * t + (out * np.cos(a * w) + side * np.sin(a * w)) * (radius[i, j] + extra)
                          for j, a in enumerate(angles)] for i, t in enumerate(places) for w in [1 - 0.30 * (i / (rows - 1)) ** 2]])
    outer, inner = surface(0.004 + thickness), surface(-0.004)
    grid = np.pad(outer, ((1, 1), (1, 1), (0, 0)), mode="edge")
    rim = np.pad(inner, ((1, 1), (1, 1), (0, 0)), mode="edge")
    grid[0], grid[-1], grid[:, 0], grid[:, -1] = rim[0], rim[-1], rim[:, 0], rim[:, -1]
    t = grid_triangles(rows + 2, columns + 2)
    v, u = np.mgrid[1:0:(rows + 2) * 1j, 0:1:(columns + 2) * 1j]
    part = Part(grid.reshape(-1, 3), t, map_uv(np.stack([u.ravel(), v.ravel()], 1), swatch)[t], bind, 60)
    p = part.vertices[t[len(t) // 2]]
    if np.dot(np.cross(p[1] - p[0], p[2] - p[0]), out) < 0:
        part.triangles, part.uv = part.triangles[:, ::-1], part.uv[:, ::-1]
    return part


def collar(swatch="cordura") -> Part:
    """Stand-up ballistic collar, open at the throat."""
    columns = 25
    angles = np.linspace(0.42, 2 * np.pi - 0.42, columns)
    profile = [(0.100, 1.468), (0.122, 1.470), (0.124, 1.510), (0.118, 1.556), (0.110, 1.562), (0.101, 1.556), (0.094, 1.500)]
    rows = []
    for r, z in profile:
        rows.append(np.stack([np.sin(angles) * r, 0.022 - np.cos(angles) * r * 1.02, z + 0.016 * -np.cos(angles)], 1))
    t = grid_triangles(len(profile), columns)
    uv = np.stack([np.tile(np.linspace(0, 1, columns), len(profile)), np.repeat(np.linspace(0, 1, len(profile)), columns)], 1)
    return Part(np.concatenate(rows), t, map_uv(uv, swatch)[t], "near", 50)


def face_guard() -> list[Part]:
    """Armoured jaw guard bolted to the helmet rails."""
    columns, parts = 17, []
    angles = np.linspace(-1.42, 1.42, columns)
    vent = np.exp(-(angles / 0.55) ** 2)
    profile = [(0.90, -0.026), (0.985, -0.024), (1.02, -0.045), (1.03, -0.075), (0.97, -0.108), (0.88, -0.118)]
    points = []
    for scale, z in profile:
        rise = 0.050 * np.clip((np.abs(angles) - 0.85) / 0.57, 0, 1) ** 1.5  # The arms climb to the rails.
        nose = 0.010 * vent
        points.append(np.stack([np.sin(angles) * 0.104 * scale, -np.cos(angles) * (0.139 * scale + nose) - 0.004, z + rise * (0.6 + 0.4 * (z > -0.05))], 1))
    t = grid_triangles(len(profile), columns)[:, ::-1]
    uv = np.stack([np.tile(np.linspace(0, 1, columns), len(profile)), np.repeat(np.linspace(0, 1, len(profile)), columns)], 1)
    parts.append(Part(np.concatenate(points) + HELMET_CENTRE, t, map_uv(uv, "polymer")[t], "Bip01 Head", 40))
    for x in (-0.5, -0.25, 0, 0.25, 0.5):  # Breathing slots.
        n = np.array([np.sin(x), -np.cos(x), 0])
        p = np.array([np.sin(x) * 0.106, -np.cos(x) * (0.142 + 0.010 * np.exp(-(x / 0.55) ** 2)) - 0.004, -0.066]) + HELMET_CENTRE
        parts.append(rounded_box(0.014, 0.034, 0.006, "rubber", "rubber", 0.002, cells=2, bind="Bip01 Head").moved(frame(n), p - n * 0.001))
    for side in (-1, 1):
        p = np.array([side * 0.108, -0.020, 0.024]) + HELMET_CENTRE
        parts.append(rounded_box(0.044, 0.040, 0.012, "metal", "metal", 0.004, cells=2, bind="Bip01 Head").moved(frame([side, 0, 0]), p - [side * 0.004, 0, 0]))
    return parts


def shell_loops(fit, angle=-0.95, z=1.16) -> list[Part]:
    """Row of shotgun shells or pistol magazines on the cummerbund."""
    parts = []
    for k in range(3):
        point, normal = fit.on_torso(angle - k * 0.23, z, 0.012)
        basis = frame(normal)
        parts.append(rounded_box(0.036, 0.105, 0.026, "molle", radius=0.005, cells=2).moved(basis, point))
        parts.append(rounded_box(0.028, 0.10, 0.018, "magazine", "magazine", 0.003, cells=2).moved(basis, point + basis @ [0, 0.036, 0.004]))
    return parts


def shoulder_guard(fit, side: str, sign: int) -> list[Part]:
    """Two soft armour leaves over the upper arm. They follow the arm alone, so they never tear on the vest."""
    start, end = fit.joints[f"{side} UpperArm"], fit.joints[f"{side} Forearm"]
    parts, bone = [], f"Bip01 {side} UpperArm"
    for span, turn, thickness in (((0.30, 0.66), 1.05, 0.010), ((0.07, 0.46), 1.20, 0.018)):
        parts.append(limb_plate(fit, start, end, (sign, 0, 0.55), span, turn, thickness, "padding", bone, 6, 9))
    parts.append(limb_strap(fit, start, end, 0.50, bone))
    return parts


def limb_strap(fit, start, end, share, bone, width=0.028) -> Part:
    """Webbing around a limb."""
    axis = (end - start) / np.linalg.norm(end - start)
    out = np.cross(axis, (0, 1, 0)); out /= np.linalg.norm(out); side = np.cross(axis, out)
    origin, points, normals = start + (end - start) * share, [], []
    for a in np.linspace(0, 2 * np.pi, 15):
        d = out * np.cos(a) + side * np.sin(a)
        hit = fit.ray(origin + d * 0.16, -d, 0.16)
        points.append(origin + d * ((0.06 if hit is None else min(np.dot(hit - origin, d), 0.085)) + 0.004)); normals.append(d)
    return ribbon(np.array(points), normals, width, 0.003, "webbing", bone)


def cap(peak=True) -> list[Part]:
    """Soft patrol cap."""
    columns = 26
    a = np.linspace(0, 2 * np.pi, columns)
    profile = [(1.0, 0.000), (1.005, 0.030), (1.03, 0.058), (0.98, 0.080), (0.80, 0.098), (0.50, 0.107), (0.0, 0.110)]
    drop, points, uv = np.array([0, 0.006, -0.006]), [], []
    for i, (r, z) in enumerate(profile):
        slump = 0.006 * np.sin(a * 2 + 0.6) * (i / 6) + 0.003 * np.sin(a * 5 + i)
        points.append(np.stack([np.sin(a) * 0.092 * r, -np.cos(a) * 0.112 * r, z + slump], 1))
        polar = 0.48 * (1 - i / (len(profile) - 1)) ** 0.8
        uv.append(np.stack([0.5 + np.sin(a) * polar, 0.5 + np.cos(a) * polar], 1))
    under = points[0] * [0.90, 0.90, 1] + [0, 0, 0.004]
    t = grid_triangles(len(profile) + 1, columns)
    parts = [Part(np.concatenate([under, *points]) + HELMET_CENTRE + drop, t, map_uv(np.concatenate([uv[0], *uv]), "helmet")[t], "Bip01 Head", 60)]
    if peak:
        b = np.linspace(-0.95, 0.95, 13)
        rows = []
        for reach, lift in ((0.0, 0.004), (0.35, 0.002), (0.70, -0.004), (1.0, -0.012), (0.98, -0.0155), (0.0, 0.0)):
            grow = reach * 0.066 * np.cos(b * 1.35) ** 0.5
            rows.append(np.stack([np.sin(b) * (0.092 + grow * 0.35), -np.cos(b) * (0.1115 + grow), 0.006 + lift - 0.010 * np.abs(np.sin(b)) ** 2 * reach], 1))
        t = grid_triangles(len(rows), len(b))[:, ::-1]
        u = np.stack([np.tile(np.linspace(0.2, 0.8, len(b)), len(rows)), np.repeat(np.linspace(0.75, 0.95, len(rows)), len(b))], 1)
        parts.append(Part(np.concatenate(rows) + HELMET_CENTRE + drop, t, map_uv(u, "helmet")[t], "Bip01 Head", 50))
    return parts
