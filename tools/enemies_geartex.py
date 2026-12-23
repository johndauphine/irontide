"""Paint the gear atlas: head or balaclava, helmet cover, source equipment and a trim sheet.

Atlas layout in pixels (2048 x 2048, y down):
    head (0, 0, 1024, 1024)            trim sheet (1024, 0, 2048, 1024), 4 x 4 swatches of 256
    glove (0, 1024, 1024, 2048)        helmet (1024, 1024, 1664, 1664)
    extra trim (1664, 1024, 2048, 1600), 2 x 3 swatches of 192
    backpack front (1024, 1664, 1408, 2048)   headset (1408, 1664, 2048, 1984)
"""
from __future__ import annotations

import numpy as np
from PIL import Image
from scipy import ndimage

from enemies_bodytex import Palette, camouflage, srgb
from enemies_common import SOURCE, Noise3, WORK, blur, height_to_normal, load, mix, normal_to_height, save, smooth
from enemies_hands import ARM

ATLAS = 2048
REGIONS = {"head": (0, 0, 1024, 1024), "trim": (1024, 0, 2048, 1024), "glove": (0, 1024, 1024, 2048),
           "helmet": (1024, 1024, 1664, 1664), "pack": (1024, 1664, 1408, 2048), "equipment": (1408, 1664, 2048, 1984)}
SWATCHES = ["cordura", "molle", "flap", "magazine", "polymer", "rubber", "metal", "knit",
            "webbing", "lens", "shemagh", "roll", "radio", "velcro", "pad", "buckle"]
EXTRA = ["padding", "can", "zip", "patch", "camo", "spare"]
HEADSET = np.array([0.512, 0.516])  # Share of the source equipment map that shows the headset, from its upper left corner.


def swatch_box(name: str) -> tuple[int, int, int, int]:
    """Pixel rectangle of a swatch or region."""
    if name in REGIONS:
        return REGIONS[name]
    if name in EXTRA:
        index = EXTRA.index(name); x0, y0 = 1664 + index % 2 * 192, 1024 + index // 2 * 192
        return x0, y0, x0 + 192, y0 + 192
    index = SWATCHES.index(name); x0, y0 = 1024 + index % 4 * 256, index // 4 * 256
    return x0, y0, x0 + 256, y0 + 256


def swatch_rect(name: str) -> tuple[float, float, float, float]:
    """UV rectangle (u0, v0, u1, v1), v up, of a trim swatch or a whole region, with a small inset."""
    x0, y0, x1, y1 = swatch_box(name)
    pad = 5
    return ((x0 + pad) / ATLAS, 1 - (y1 - pad) / ATLAS, (x1 - pad) / ATLAS, 1 - (y0 + pad) / ATLAS)


def box(u, v, x0, y0, x1, y1, soft=0.012):
    """Soft rectangle mask in 0..1 swatch coordinates."""
    return smooth(x0 - soft, x0 + soft, u) * smooth(x1 + soft, x1 - soft, u) * smooth(y0 - soft, y0 + soft, v) * smooth(y1 + soft, y1 - soft, v)


def stitches(u, v, y, count=34, width=0.006):
    """A row of thread dashes along u at height y."""
    return smooth(width, width * 0.4, np.abs(v - y)) * (np.sin(u * count * 2 * np.pi) > -0.2)


class Swatch:
    """Height, colour, roughness and metal of one square of the trim sheet."""

    def __init__(self, size: int, colour, roughness: float, seed: int, weave: float = 0.03):
        self.v, self.u = np.mgrid[0:size, 0:size].astype(np.float32) / size
        rng = np.random.default_rng(seed)
        grain = rng.normal(0, 1, (size, size)).astype(np.float32)
        self.height = blur(grain, 0.7) * weave * 4 + blur(rng.normal(0, 1, (size, size)).astype(np.float32), 9) * weave * 18
        self.tone = 1 + grain * weave + blur(rng.normal(0, 1, (size, size)).astype(np.float32), 22) * weave * 45
        self.colour = np.broadcast_to(np.asarray(colour, np.float32), (size, size, 3)).copy()
        self.rough = np.full((size, size), roughness, np.float32)
        self.metal = np.zeros((size, size), np.float32)

    def raise_(self, mask, height, tone=None, colour=None, rough=None, metal=None):
        """Lift the masked area and optionally repaint it."""
        self.height = self.height + mask * height
        if tone is not None: self.tone = self.tone * (1 + mask * (tone - 1))
        if colour is not None: self.colour = mix(self.colour, colour, mask)
        if rough is not None: self.rough = mix(self.rough, rough, mask)
        if metal is not None: self.metal = mix(self.metal, metal, mask)

    def finish(self, strength=1.3):
        """@return colour, normal, orm images. Cavities darken, raised edges catch wear."""
        cavity = self.height - blur(self.height, 5)
        shade = np.clip(1 + cavity * 0.13, 0.50, 1.16)
        colour = self.colour * (self.tone * shade)[..., None]
        normal = height_to_normal(self.height, strength)
        return colour, normal, np.dstack([np.clip(shade, 0, 1), np.clip(self.rough, 0.05, 1), self.metal])


def webbing_rows(s: Swatch, rows: int, u0=0.0, u1=1.0, v0=0.0, v1=1.0, tacks: int = 6, tone=0.93):
    """MOLLE rows: thin straps sewn down at intervals. Low contrast, or the panel reads as a brick wall."""
    for row in range(rows):
        top = v0 + (row + 0.16) * (v1 - v0) / rows
        bottom = v0 + (row + 0.70) * (v1 - v0) / rows
        s.raise_(box(s.u, s.v, u0, top, u1, bottom, 0.005), 1.5, tone=tone)
        s.raise_(box(s.u, s.v, u0, bottom, u1, bottom + 0.014, 0.008), -0.7, tone=0.72)
        for edge in (top + 0.012, bottom - 0.012):
            s.raise_(smooth(0.004, 0.002, np.abs(s.v - edge)) * box(s.u, s.v, u0, 0, u1, 1), 0.3, tone=0.93)
        for tack in range(tacks + 1):
            u = u0 + (u1 - u0) * tack / tacks
            s.raise_(box(s.u, s.v, u - 0.004, top, u + 0.004, bottom, 0.004), -0.9, tone=0.88)


def buckle(s: Swatch, u: float, v: float, w=0.13, h=0.1):
    """Side-release buckle in dark polymer."""
    dark = srgb(34, 34, 33)
    s.raise_(box(s.u, s.v, u - w / 2, v - h / 2, u + w / 2, v + h / 2, 0.012), 5, tone=1, colour=dark, rough=0.45)
    s.raise_(box(s.u, s.v, u - w * 0.22, v - h * 0.30, u + w * 0.22, v + h * 0.30, 0.012), -3, tone=0.6)


def trim(palette: Palette, seed: int) -> dict:
    """@return swatch name to (colour, normal, orm)."""
    vest, dark, out = palette.vest, srgb(46, 46, 45), {}

    def new(colour, roughness, weave=0.03, size=256):
        return Swatch(size, colour, roughness, seed + len(out) * 7, weave)

    s = new(vest, 0.86)
    for y in (0.05, 0.95):
        s.raise_(stitches(s.u, s.v, y), 1.2, tone=1.25)
        s.raise_(smooth(0.012, 0.004, np.abs(s.v - y * 0.9 - 0.05 * (1 if y > .5 else 0))), -1, tone=0.8)
    out["cordura"] = s.finish()

    s = new(vest, 0.84); webbing_rows(s, 6); out["molle"] = s.finish()

    s = new(vest * 1.04, 0.84)  # Pouch lid: bound edges, two rows of thread and a hook-and-loop shadow.
    for x in (0.045, 0.955):
        s.raise_(smooth(0.045, 0.035, np.abs(s.u - x)), 3, tone=0.86)
        s.raise_(stitches(s.v, s.u, x + (0.05 if x < 0.5 else -0.05), 46, 0.010), 1.0, tone=1.32)
    s.raise_(smooth(0.050, 0.040, s.v - 0.95 + 0.05) * 0 + smooth(0.93, 0.945, s.v), 3, tone=0.86)
    s.raise_(stitches(s.u, s.v, 0.905, 24, 0.010), 1.0, tone=1.32)
    out["flap"] = s.finish()

    s = new(srgb(46, 46, 44), 0.55, 0.012)  # Polymer rifle magazine with ribs.
    for k in range(7):
        s.raise_(smooth(0.030, 0.016, np.abs(s.v - 0.16 - k * 0.12)) * box(s.u, s.v, 0.1, 0, 0.9, 1), 3, tone=1.1)
    s.raise_(box(s.u, s.v, 0, 0, 1, 0.06), 3, tone=1.15)
    out["magazine"] = s.finish()

    s = new(dark, 0.52, 0.012); s.raise_(smooth(0.012, 0.004, np.abs(s.v - 0.5)), -2, tone=0.6)
    for x in (0.12, 0.88):
        s.raise_(smooth(0.035, 0.028, np.hypot(s.u - x, s.v - 0.25)), 2, tone=1.2, metal=0.6, rough=0.4)
    out["polymer"] = s.finish()

    s = new(srgb(30, 30, 30), 0.78, 0.03); out["rubber"] = s.finish()

    s = new(srgb(74, 72, 68), 0.38, 0.02); s.metal[:] = 0.9; out["metal"] = s.finish()

    s = new(palette.cloth[0] * 0.8, 0.95, 0.03)
    s.raise_(np.abs(np.sin(s.u * np.pi * 40)) * (0.6 + 0.4 * np.abs(np.sin(s.v * np.pi * 46 + np.floor(s.u * 40) * 1.57))), 1.6)
    out["knit"] = s.finish()

    s = new(vest * 0.85, 0.8, 0.04)
    for x in (0.06, 0.94):
        s.raise_(smooth(0.02, 0.008, np.abs(s.u - x)), 1.8, tone=1.12)
        s.raise_(stitches(s.v, s.u, x + (0.05 if x < .5 else -.05), 40, 0.012), 1.2, tone=1.35)
    s.raise_(np.sin(s.v * 2 * np.pi * 52) * 0.5 + 0.5, 0.8)
    out["webbing"] = s.finish()

    s = new(srgb(16, 26, 24), 0.08, 0.0)
    ring = np.hypot(s.u - .5, s.v - .5)
    s.raise_(smooth(0.40, 0.44, ring), 4, colour=dark, rough=0.5)
    out["lens"] = s.finish()

    sand = palette.dirt * 0.80
    s = new(sand, 0.95, 0.05)
    grid = np.maximum(smooth(0.10, 0.05, np.abs((s.u * 9 + s.v * 9) % 1 - 0.5)), smooth(0.10, 0.05, np.abs((s.u * 9 - s.v * 9) % 1 - 0.5)))
    s.raise_(grid, 0.8, tone=1, colour=palette.cloth[0] * 0.55)
    s.raise_(np.abs(np.sin(s.u * np.pi * 60)), 0.5)
    out["shemagh"] = s.finish()

    s = new(palette.cloth[0] * 0.9, 0.9, 0.05)
    for y in (0.28, 0.72):
        s.raise_(box(s.u, s.v, 0, y - 0.05, 1, y + 0.05, 0.01), 4, tone=0.7, colour=dark)
    out["roll"] = s.finish()

    s = new(srgb(44, 45, 42), 0.5, 0.012)  # Radio face with keypad and small screen.
    s.raise_(box(s.u, s.v, 0.2, 0.12, 0.8, 0.30), -2, colour=srgb(20, 26, 22), rough=0.2)
    for a in range(3):
        for b in range(4):
            s.raise_(box(s.u, s.v, 0.24 + a * 0.2, 0.42 + b * 0.12, 0.36 + a * 0.2, 0.49 + b * 0.12, 0.01), 3, tone=1.7)
    out["radio"] = s.finish()

    s = new(vest * 0.62, 0.98, 0.09); out["velcro"] = s.finish()

    s = new(palette.pads, 0.48, 0.02)  # Hard knee cap with rivets and a raised grip pattern.
    ring = np.hypot((s.u - .5) * 1.05, (s.v - .5) * 0.95)
    s.raise_(smooth(0.46, 0.40, ring), 5)
    s.raise_(smooth(0.30, 0.27, ring) * (np.abs(((s.u + s.v) * 8) % 1 - 0.5) > 0.12) * (np.abs(((s.u - s.v) * 8) % 1 - 0.5) > 0.12), 2.4, tone=1.08)
    for angle in np.arange(6) * np.pi / 3 + 0.5:
        s.raise_(smooth(0.03, 0.022, np.hypot(s.u - .5 - .36 * np.cos(angle), s.v - .5 - .38 * np.sin(angle))), 2, colour=srgb(110, 108, 100), rough=0.4, metal=0.8)
    out["pad"] = s.finish()

    s = new(vest * 0.85, 0.8, 0.03); buckle(s, 0.5, 0.5, 0.75, 0.6); out["buckle"] = s.finish()

    s = Swatch(512, vest * 0.95, 0.86, seed + 400)  # Backpack front: zipped pockets, MOLLE and straps.
    s.raise_(box(s.u, s.v, 0.07, 0.50, 0.93, 0.95, 0.02), 7)
    s.raise_(box(s.u, s.v, 0.07, 0.10, 0.93, 0.44, 0.02), 6)
    webbing_rows(s, 3, 0.10, 0.90, 0.60, 0.93, 7)
    webbing_rows(s, 2, 0.10, 0.62, 0.20, 0.42, 4)
    s.raise_(box(s.u, s.v, 0.66, 0.21, 0.89, 0.40, 0.006), 2, tone=0.62, rough=0.98)
    for y in (0.555, 0.145):
        s.raise_(box(s.u, s.v, 0.08, y - 0.012, 0.92, y + 0.012, 0.004), -2, colour=dark, tone=0.7)
        s.raise_(box(s.u, s.v, 0.80, y - 0.008, 0.84, y + 0.05, 0.004), 3, colour=dark * 1.4)
    for x in (0.22, 0.78):
        s.raise_(box(s.u, s.v, x - 0.028, 0, x + 0.028, 1, 0.005), 4, tone=0.72)
        buckle(s, x, 0.47, 0.085, 0.07)
    out["pack"] = s.finish(1.6)

    s = new(vest * 0.92, 0.92, 0.045, 192)  # Spacer mesh and foam, quilted.
    s.raise_(np.abs(np.sin(s.u * np.pi * 24)) * np.abs(np.sin(s.v * np.pi * 24)), 1.2)
    for y in (0.32, 0.66):
        s.raise_(smooth(0.03, 0.0, np.abs(s.v - y)), -4, tone=0.80)
        s.raise_(stitches(s.u, s.v, y, 24, 0.010), 1.5, tone=1.3)
    for e in (s.u, 1 - s.u, s.v, 1 - s.v):
        s.raise_(smooth(0.055, 0.045, e), 3, tone=0.80)
    out["padding"] = s.finish()

    s = new(srgb(92, 98, 84), 0.48, 0.02, 192)  # Smoke canister with a coloured band.
    s.metal[:] = 0.5
    s.raise_(box(s.u, s.v, -1, 0.30, 2, 0.40, 0.004), 0.4, tone=1, colour=srgb(150, 120, 52), rough=0.6, metal=0)
    s.raise_(smooth(0.6, 0.9, blur(np.random.default_rng(seed).normal(0, 1, s.u.shape).astype(np.float32), 5) * 9), -0.5, tone=0.7, rough=0.7)
    out["can"] = s.finish()

    s = new(vest, 0.85, 0.035, 192)  # Zipped pocket.
    s.raise_(box(s.u, s.v, 0.10, 0.20, 0.90, 0.88, 0.02), 5)
    s.raise_(box(s.u, s.v, 0.08, 0.135, 0.92, 0.185, 0.008), -2, tone=0.55)
    s.raise_(box(s.u, s.v, 0.08, 0.152, 0.92, 0.168, 0.003) * (np.sin(s.u * 2 * np.pi * 46) > 0), 3, colour=dark * 1.3, tone=1, rough=0.45)
    s.raise_(box(s.u, s.v, 0.80, 0.14, 0.86, 0.30, 0.006), 4, colour=dark, tone=1, rough=0.6)
    webbing_rows(s, 2, 0.12, 0.88, 0.40, 0.84, 4)
    out["zip"] = s.finish()

    s = new(palette.mask * 1.15, 0.94, 0.06, 192)  # Subdued unit tab: a wave over an anchor-like bar.
    for e in (s.u, 1 - s.u, s.v, 1 - s.v):
        s.raise_(smooth(0.075, 0.060, e), 2.5, tone=0.62)
    thread = dark * 0.9
    s.raise_(smooth(0.045, 0.030, np.abs(s.v - 0.36 - 0.07 * np.sin(s.u * 2 * np.pi * 2))) * box(s.u, s.v, 0.18, 0, 0.82, 1), 2.5, colour=thread, tone=1)
    s.raise_(box(s.u, s.v, 0.22, 0.60, 0.78, 0.70, 0.01), 2.5, colour=thread, tone=1)
    out["patch"] = s.finish()

    grid = np.stack([(s.u - 0.5) * 0.24, np.zeros_like(s.u), (0.5 - s.v) * 0.24], -1).astype(np.float32)
    s = new(vest, 0.88, 0.03, 192); s.colour = camouflage(grid + 3, palette, seed + 9); out["camo"] = s.finish()
    return out


def head(folder: str, prefix: str, position: np.ndarray, inside: np.ndarray, palette: Palette, mask_style: str, seed: int):
    """Face texture, with a balaclava or half mask painted over it from the body position."""
    textures = SOURCE / folder / "Textures"
    size = (1024, 1024)
    colour = load(next(textures.glob(f"{prefix}_head_color*.tga")), size)
    normal = load(textures / f"{prefix}_head_normal.tga", size) * 2 - 1
    specular = load(textures / f"{prefix}_head_specular.tga", size).mean(2)
    x, y, z = position[..., 0], position[..., 1], position[..., 2]
    light = colour.mean(2)
    v, u = np.mgrid[0:1024, 0:1024] / 1024
    face = (v < 0.69)  # Below this the sheet holds the eyes, mouth and goggles.
    if mask_style == "balaclava":  # Leaves one opening around both eyes.
        opening = smooth(1.12, 0.92, np.hypot(x / 0.066, (z - 1.690) / 0.0195)) * smooth(-0.04, -0.07, y)
        cover = (1 - opening) * face
    elif mask_style == "gaiter":
        cover = smooth(1.668, 1.662, z + np.abs(x) * -0.12 + 0.05 * np.clip(y + 0.1, 0, 1)) * face
    else:
        cover = np.zeros_like(x)
    cover = blur(cover.astype(np.float32), 0.8)
    ribs = np.sin(np.arctan2(x, -y) * 95)
    knit_height = ribs * 0.5 + np.sin(z * 2 * np.pi / 0.0042) * 0.25
    noise = Noise3(seed)
    folds = noise(position * np.array([1, 1, 2.2], np.float32), 26, 3)
    height = normal_to_height(normal)
    broad = np.clip(1 + (height - blur(height, 14)) / (height.std() * 4 + 1e-3), 0.7, 1.2)
    cloth = palette.mask * ((0.88 + 0.12 * ribs) * (0.80 + 0.40 * folds) * broad)[..., None]
    edge = blur(cover, 5) * (1 - cover)
    # Skin: the photo, a warmer red where blood is close (nose, lids, ears), fine pores and a little grime.
    redness = np.clip(blur(colour[..., 0] - colour[..., 1], 6) - blur(colour[..., 0] - colour[..., 1], 60), 0, 0.06)[..., None]
    grey = colour.mean(2, keepdims=True)
    skin = np.clip((colour * 0.74 + grey * 0.26) * np.array([1.0, 0.97, 0.95], np.float32) + redness * np.array([0.5, -0.2, -0.1], np.float32), 0, 1) * palette.skin * (1 - 0.9 * edge)[..., None]
    pores = np.random.default_rng(seed + 1).normal(0, 1, x.shape).astype(np.float32)
    pores = np.minimum(blur(pores, 0.9) - blur(pores, 2.4), 0) * 3
    skin = skin * (1 + pores * 0.10 - 0.16 * smooth(0.52, 0.75, noise(position, 40, 3)))[..., None]
    out = mix(np.where(face[..., None], skin, colour), cloth, cover)
    knit = height_to_normal(knit_height * 1.5 + folds * 22, 0.70)
    soft = np.dstack([blur(normal[..., 0], 5), blur(normal[..., 1], 5), normal[..., 2]]) * np.array([0.7, 0.7, 1], np.float32)
    normal = normal * np.array([1.25, 1.25, 1], np.float32) + height_to_normal(pores, 0.55) * np.array([1, 1, 0], np.float32) * face[..., None]
    normal = mix(normal, soft + knit * np.array([1, 1, 0], np.float32), cover)
    normal /= np.linalg.norm(normal, axis=2, keepdims=True)
    rough = mix(np.clip(0.62 - specular * 0.55 - pores * 0.06, 0.36, 0.7), 0.95, cover)
    lens = (u > 0.205) & (u < 0.545) & (v > 0.74) & (v < 0.85) if prefix == "sm002" else np.zeros_like(x, bool)
    eye = np.hypot(u - 0.263, v - 0.93) < 0.05
    if prefix == "sm004":  # Smoked shooting glasses with a matt frame.
        lens = (v > 0.95) & (u > 0.455) & (u < 0.625) & (light > 0.22)
        out = np.where(((v > 0.90) & (u > 0.335))[..., None], srgb(30, 30, 31), out)
    rough = np.where(lens, 0.05, np.where(eye, 0.12, rough))
    if prefix == "sm002":  # Goggles: a dark frame and an amber smoked lens, darker toward the top.
        frame_area = (v > 0.665) & (u > 0.30) & ~lens
        out = np.where((frame_area | ((v > 0.665) & (u > 0.205) & ~lens & ~eye))[..., None], np.clip(out, 0, 1) * 0.62 * srgb(230, 226, 214), out)
        glassy = (light < 0.44) & lens
        out = np.where(glassy[..., None], srgb(62, 40, 18) * (0.55 + 0.9 * (v[..., None] - 0.74) / 0.11), out)
        lens = glassy
        rough = np.where(lens, 0.05, np.where(eye, 0.12, np.where(v > 0.665, 0.6, 0) + np.where(v > 0.665, 0, rough)))
    else:
        out = np.where(lens[..., None], srgb(20, 21, 24), out)
    return out, normal, np.dstack([np.clip(1 - edge, 0, 1), np.clip(rough, 0.05, 1), np.zeros_like(rough)])


def helmet(position: np.ndarray, palette: Palette, seed: int):
    """Fabric helmet cover painted from the 3D position on the shell."""
    x, y, z = position[..., 0], position[..., 1], position[..., 2]
    noise = Noise3(seed + 5)
    rng = np.random.default_rng(seed)
    weave = rng.normal(0, 1, x.shape).astype(np.float32)
    height = blur(weave, 0.8) * 0.12 + noise(position, 60, 3) * 5
    colour = camouflage(position * 1.4, palette, seed + 3) * (1 + weave * 0.03 + (noise(position, 25, 3) - 0.5) * 0.35)[..., None]
    rough = np.full(x.shape, 0.9, np.float32)

    def paint(mask, lift, tone, new_colour=None, new_rough=None):
        nonlocal height, colour, rough
        height = height + mask * lift
        colour = mix(colour * (1 + mask * (tone - 1))[..., None], new_colour, mask) if new_colour is not None else colour * (1 + mask * (tone - 1))[..., None]
        if new_rough is not None: rough = mix(rough, new_rough, mask)

    for offset in (-0.052, 0.052):  # Cover seams from front to back.
        paint(smooth(0.0022, 0.0008, np.abs(x - offset)) * (z > 1.74), -4, 0.6)
        paint(smooth(0.0012, 0.0004, np.abs(np.abs(x) - 0.057)) * (np.sin(y * 1400) > -0.2) * (z > 1.74), 2, 1.25)
    top = smooth(0.030, 0.028, np.abs(x)) * smooth(0.040, 0.038, np.abs(y - 0.015)) * (z > 1.80)
    side = smooth(0.030, 0.028, np.abs(y - 0.02)) * smooth(0.016, 0.0145, np.abs(z - 1.785)) * (np.abs(x) > 0.07)
    back = smooth(0.036, 0.034, np.abs(x)) * smooth(0.018, 0.0165, np.abs(z - 1.775)) * (y > 0.06)
    for patch in (top, side, back):
        paint(patch, 5, 1, palette.vest * 0.6 * (1 + weave * 0.09)[..., None], 0.98)
    rim = np.zeros_like(x)
    cavity = height - blur(height, 4)
    shade = np.clip(1 + cavity * 0.10, 0.5, 1.25)
    dust = smooth(0.48, 0.7, noise(position + 3, 20, 4)) * 0.22
    colour = mix(colour * shade[..., None], palette.dirt, dust + rim)
    return colour, height_to_normal(height, 0.7), np.dstack([np.clip(shade, 0, 1), rough, np.zeros_like(rough)])


def equipment(folder: str, prefix: str, palette: Palette, seed: int):
    """Radio, headset and side pouches of the source soldiers, with the camouflage removed."""
    textures, size = SOURCE / folder / "Textures", (1280, 640)
    colour = load(textures / f"{prefix}_equipment_color_acu.tga", size)
    normal = load(textures / f"{prefix}_equipment_normal.tga", size) * 2 - 1
    specular = load(textures / f"{prefix}_equipment_specular.tga", size).mean(2)
    light = colour.mean(2)
    v, u = np.mgrid[0:640, 0:1280] / np.array([640, 1280]).reshape(2, 1, 1)
    cloth = smooth(0.20, 0.27, blur(light, 6)) * (u > 0.26)
    height = normal_to_height(normal)
    cavity = np.clip(1 + (height - blur(height, 10)) / (height.std() * 5 + 1e-3), 0.5, 1.3)
    seams = smooth(0.04, 0.2, light) * 0.6 + 0.4
    grain = np.random.default_rng(seed).normal(0, 0.03, light.shape)
    fabric = palette.vest * (cavity * seams * np.clip(blur(light, 7) / (blur(light, 40) + 0.03), 0.7, 1.25) + grain)[..., None]
    hard = np.repeat(light[..., None], 3, 2) * srgb(236, 230, 212) * 0.85
    out = mix(hard, fabric, cloth)
    return out, normal, np.dstack([np.clip(cavity * seams, 0.3, 1), mix(0.55 - specular * 0.4, 0.86, cloth), np.zeros_like(light)])


def glove_maps(palette: Palette, seed: int):
    """The player's glove in the colours of this soldier: woven back, leather palm, moulded guards."""
    folder = ARM.parent
    read = lambda kind: np.asarray(Image.open(folder / f"glove_{kind}.webp").convert("RGB").resize((1024, 1024), Image.Resampling.LANCZOS), np.float32) / 255
    colour, normal, orm = read("color"), read("normal") * 2 - 1, read("orm")
    light = colour.mean(2)
    leather = smooth(0.07, 0.13, blur(colour[..., 0] - colour[..., 2], 1.0))
    detail = light / (blur(light, 28) + 0.02)
    guard = smooth(0.17, 0.13, blur(light, 1.0)) * (1 - leather)
    grime = 0.90 + 0.25 * (blur(np.random.default_rng(seed).normal(0, 1, light.shape).astype(np.float32), 14) * 14).clip(-1, 1) * 0.5
    fabric = palette.gloves * (np.clip(detail, 0.55, 1.5) * grime)[..., None]
    hide = palette.leather * (np.clip(detail, 0.5, 1.4) * grime * (0.8 + 0.35 * np.clip(light / 0.45, 0, 1)))[..., None]
    out = mix(fabric, hide, leather)
    out = mix(out, srgb(40, 40, 41) * (0.6 + 2.2 * light)[..., None], guard)
    normal = normal * np.array([1.35, 1.35, 1], np.float32)
    rough = mix(mix(np.full_like(light, 0.86), 0.58 - 0.10 * (detail - 1), leather), 0.42, guard)
    return out, normal / np.linalg.norm(normal, axis=2, keepdims=True), np.dstack([orm[..., 0], np.clip(rough, 0.25, 1), np.zeros_like(light)])


def paint_gear(name: str, folder: str, prefix: str, positions: dict, palette: Palette, mask_style: str, seed: int) -> dict:
    """Paint every region and write the three atlas maps. @return paths by kind."""
    maps = [np.zeros((ATLAS, ATLAS, 3), np.float32) for _ in range(3)]
    maps[1][...] = (0, 0, 1)
    maps[2][...] = (1, 0.8, 0)

    def place(region, images):
        x0, y0, x1, y1 = swatch_box(region)
        zoom = (y1 - y0) / images[0].shape[0], (x1 - x0) / images[0].shape[1]
        for target, image in zip(maps, images):
            target[y0:y1, x0:x1] = image if zoom == (1, 1) else np.dstack([ndimage.zoom(blur(image[..., k], 0.35 / zoom[0]), zoom, order=1) for k in range(3)])

    place("head", head(folder, prefix, positions["head"], None, palette, mask_style, seed))
    place("helmet", helmet(positions["helmet"], palette, seed))
    place("equipment", [m[:round(HEADSET[1] * 640), :round(HEADSET[0] * 1280)] for m in equipment("Military_Male_01", "sm002", palette, seed)])
    place("glove", glove_maps(palette, seed))
    for region, images in trim(palette, seed).items():
        place(region, images)
    paths = {kind: WORK / f"{name}_gear_{kind}.png" for kind in ("color", "normal", "orm")}
    save(maps[0], paths["color"])
    save(maps[1] * 0.5 + 0.5, paths["normal"])
    save(maps[2], paths["orm"], 1024)
    return paths
