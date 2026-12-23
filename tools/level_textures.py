"""Packs all level textures into three sets of texture-array layers, compressed as KTX2 (ETC1S).

    arch    tileable surfaces and facade trims, one per layer (colour 2K, normal 1K, AO/roughness/height 1K)
    prop    pages with the textures of many props (colour 1K, normal 1K, AO/roughness/metal 512)
    cut     pages with alpha: plants, wire mesh and decals (colour + alpha 1K, normal.xy + roughness 512)

Every layer is its own file, because ETC1S shares one codebook per file. The game joins them into arrays.
Writes /tmp/level/materials.json: source material -> set, layer and UV rectangle.
"""
from __future__ import annotations

import json
import logging
import math
import os
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

import level_kit as kit

LOG = logging.getLogger("level.textures")
OUT = Path(__file__).resolve().parent.parent / "public/assets/level/tex"
TEX, KIT = Path("/tmp/dl/tex"), kit.SOURCE / "architecture"
KTX = Path(os.environ.get("KTX_HOME", next(Path("/tmp/level/ktx").glob("KTX-Software-*-x86_64"), Path("/usr"))))
WORK = Path("/tmp/level/pages")
SRGB, LINEAR = "R8G8B8_SRGB", "R8G8B8_UNORM"

# name: (source, neutral tone or None, metalness, metres per tile)
ARCH = [
    ("brick", "kit:modular_factory_facade_brick", "sober", 0.0, 3.0), ("trim", "kit:modular_factory_facade_trim_01", None, 0.0, 3.0),
    ("windows", "kit:modular_factory_facade_windows", None, 0.0, 3.0), ("doors", "kit:modular_factory_facade_doors", None, 0.0, 3.0),
    ("garage", "kit:modular_factory_facade_garage", None, 0.3, 3.0), ("objects", "kit:modular_urban_apartments_facade_objects", None, 0.0, 3.0),
    ("trim_a", "kit:modular_urban_apartments_facade_trim_01", "terracotta", 0.0, 3.0), ("trim_b", "kit:modular_urban_apartments_facade_trim_02", None, 0.0, 3.0),
    ("plaster", "white_plaster_02", 0.74, 0.0, 2.6), ("rubble", "wall_bricks_plaster", None, 0.0, 2.2),
    ("paint", "green_metal_rust", 0.72, 0.0, 2.0), ("rust", "rust_coarse_01", None, 0.0, 1.6),
    ("concrete", "dirty_concrete", None, 0.0, 2.6), ("concrete_wall", "concrete_wall_006", None, 0.0, 3.0),
    ("bitumen", "bitumen", None, 0.0, 3.0), ("corrugated", "worn_corrugated_iron", None, 0.55, 2.0),
    ("planks", "old_planks_02", None, 0.0, 1.6), ("tread", "metal_plate", None, 0.5, 1.2),
    ("asphalt", "asphalt_02", None, 0.0, 3.2), ("asphalt_fine", "asphalt_04", None, 0.0, 3.0),
    ("slab", "concrete_floor_damaged_01", 0.60, 0.0, 3.4), ("pavement", "concrete_pavement", None, 0.0, 2.4),
    ("gravel", "brown_mud_rocks_01", None, 0.0, 2.2), ("dirt", "stony_dirt_path", None, 0.0, 2.4),
    ("tarp", "tarp", None, 0.0, 1.5),
]
ARCH_INDEX = {row[0]: i for i, row in enumerate(ARCH)}
FACADE_LAYERS = {"brick_doors": "doors", "windows_glass": "glass", "facade_glass": "glass", "plaster": "plaster", "objects": "objects", "trim_01": None, "trim_02": "trim_b", "brick": "brick", "windows": "windows", "garage": "garage"}


def load(path: Path, size: int, mode: str = "RGB") -> np.ndarray:
    return np.asarray(Image.open(path).convert(mode).resize((size, size), Image.LANCZOS)).astype("f4") / 255


def save(array: np.ndarray, path: Path) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray((np.clip(array, 0, 1) * 255 + 0.5).astype("u1")).save(path, compress_level=1)
    return path


def luminance(rgb: np.ndarray) -> np.ndarray:
    return rgb @ np.array([0.3, 0.59, 0.11], "f4")


def arch_layer(index: int) -> list:
    """Colour, normal and AO/roughness/height images of one surface."""
    name, source, neutral, _, _ = ARCH[index]
    if source == "tarp":
        rng = np.random.default_rng(3); n = 2048
        yy, xx = np.mgrid[0:n, 0:n] / n
        weave = 0.5 + 0.25 * np.sin(xx * 2 * math.pi * 180) + 0.25 * np.sin(yy * 2 * math.pi * 180)
        folds = sum(np.sin(2 * math.pi * (xx * a + yy * b) + p) for a, b, p in ((3, 1, .3), (-2, 4, 1.7), (5, -1, 4.0), (1, 7, 2.2))) / 4
        grime = np.asarray(Image.fromarray((rng.random((64, 64)) * 255).astype("u1")).resize((n, n), Image.BICUBIC)).astype("f4") / 255
        tone = 0.72 + 0.05 * weave - 0.13 * np.clip(grime - 0.45, 0, 1)
        color = np.repeat(tone[..., None], 3, 2); h = folds * 0.5 + 0.5
        gy, gx = np.gradient(h * 26); normal = np.stack([-gx, gy, np.ones_like(gx)], 2); normal /= np.linalg.norm(normal, axis=2, keepdims=True)
        half = lambda a: a[::2, ::2]
        return [color, half(normal) * 0.5 + 0.5, half(np.stack([0.85 + 0.15 * h, 0.82 + 0 * h, h], 2))]
    if source.startswith("kit:"):
        base = source[4:]; folder = next(KIT.glob(f"*/2k/textures/{base}_diff_2k.jpg")).parent
        disp = None
    else:
        folder = next(TEX.glob(f"*/{source}/2k")); base = source; disp = folder / f"{base}_disp_2k.jpg"
    color = load(folder / f"{base}_diff_2k.jpg", 2048); normal = load(folder / f"{base}_nor_gl_2k.jpg", 1024); arm = load(folder / f"{base}_arm_2k.jpg", 1024)
    if isinstance(neutral, float):
        # Tintable: remove the hue, set the average tone, keep the contrast and a trace of warm dirt.
        lum = luminance(color); warm = color / np.maximum(lum[..., None], 0.02); warm = warm / warm.mean((0, 1))
        color = (lum / np.median(lum) * neutral)[..., None] * (1 + (np.clip(warm, 0.5, 1.8) - 1) * 0.35)
    elif neutral == "terracotta":
        # The kit paints its plaster orange. Take that hue out, so that every house can have its own colour.
        red = np.clip((color[..., 0] - color[..., 2] - 0.10) / 0.10, 0, 1)[..., None]
        lum = luminance(color)[..., None]; color = color * (1 - red) + red * lum / 0.47 * 0.74
    elif neutral == "sober":
        # Less orange, so that brick, rust and red paint do not melt into one colour.
        lum = luminance(color)[..., None]; color = (lum + (color - lum) * 0.62) * np.array([0.97, 0.96, 0.95], "f4")
    height = load(disp, 1024, "L") if disp and disp.exists() else np.asarray(Image.fromarray((luminance(color) * 255).clip(0, 255).astype("u1")).resize((1024, 1024))) / 255.0
    low, high = np.percentile(height, (1, 99)); height = np.clip((height - low) / max(high - low, 1e-3), 0, 1)
    return [color, normal, np.stack([arm[..., 0], arm[..., 1], height], 2)]


# ---------------------------------------------------------------- pages for props

def source_material(source: str, material: str) -> dict:
    """Image arrays of a Poly Haven material: colour (with alpha), normal, AO/roughness/metal."""
    path = kit.find(source); data, _ = kit.read(path)
    m = next(x for x in data["materials"] if x["name"] == material); pbr = m.get("pbrMetallicRoughness", {})
    def image(slot, mode):
        if not slot: return None
        return Image.open(path.parent / data["images"][data["textures"][slot["index"]]["source"]]["uri"]).convert(mode)
    color, alpha = image(pbr.get("baseColorTexture"), "RGBA"), m.get("alphaMode", "OPAQUE") != "OPAQUE"
    if alpha and color.getchannel("A").getextrema() == (255, 255):
        # The mirror holds JPEGs without the alpha map, but the background is black there, so its edge gives the outline.
        level = np.asarray(color)[..., :3].max(2).astype("f4") / 255; color.putalpha(Image.fromarray((np.clip((level - .055) / .07, 0, 1) * 255).astype("u1")))
    arm = image(pbr.get("metallicRoughnessTexture"), "RGB")
    if arm and np.asarray(arm)[..., 0].mean() < 12: arm = Image.merge("RGB", (Image.new("L", arm.size, 255), *arm.split()[1:]))  # no occlusion in the source reads as black
    return dict(color=color, normal=image(m.get("normalTexture"), "RGB"), arm=arm,
                factor=pbr.get("baseColorFactor", [0.5, 0.5, 0.5, 1]), alpha=alpha)


class Pages:
    """Quadtree packing of square tiles into 1K pages."""
    def __init__(self): self.pages, self.free = [], {1024: [], 512: [], 256: []}

    def place(self, size: int) -> tuple[int, int, int]:
        if not self.free[size]:
            if size == 1024: self.pages.append({}); return len(self.pages) - 1, 0, 0
            page, x, y = self.place(size * 2)
            self.free[size] += [(page, x, y + size), (page, x + size, y), (page, x + size, y + size), (page, x, y)][:0] or [(page, x + size, y + size), (page, x, y + size), (page, x + size, y)]
            return page, x, y
        return self.free[size].pop()


def fill_transparent(rgba: np.ndarray) -> np.ndarray:
    """Spread the leaf colour into transparent texels, so that mip levels have no dark fringe."""
    image = Image.fromarray((rgba * 255).astype("u1"), "RGBA"); rgb, a = rgba[..., :3], rgba[..., 3:]
    acc, weight = np.zeros_like(rgb), np.zeros_like(a)
    for r in (2, 6, 20, 60):
        pre = Image.fromarray((rgb * a * 255).astype("u1")).filter(ImageFilter.GaussianBlur(r)); w = Image.fromarray((a[..., 0] * 255).astype("u1")).filter(ImageFilter.GaussianBlur(r))
        p, q = np.asarray(pre) / 255.0, np.asarray(w)[..., None] / 255.0; share = 1.0 / r ** 2
        acc += p * share; weight += q * share
    del image
    spread = acc / np.maximum(weight, 1e-4)
    return np.concatenate([np.where(a > 0.5, rgb, np.where(weight > 1e-3, spread, rgb.mean((0, 1)))), a], 2)


def prop_pages() -> tuple[dict, list, list]:
    """Place the materials of all props. Returns the material table and the page jobs."""
    table, wanted = {}, {}
    for name, item in kit.PROPS.items():
        for part in kit.prop(name)["lods"][0]:
            key = f"{item.source}/{part.material}"
            size, alpha = wanted.get(key, (0, False)); wanted[key] = (max(size, item.tex), alpha or item.alpha)
    opaque, cut = Pages(), Pages(); jobs = {"prop": [], "cut": []}
    for key, (size, alpha) in sorted(wanted.items(), key=lambda kv: (-kv[1][0], kv[0])):
        source, material = key.split("/", 1); kind = "cut" if alpha else "prop"
        page, x, y = (cut if alpha else opaque).place(size)
        table[key] = dict(set=kind, layer=page, rect=[x / 1024, y / 1024, size / 1024])
        jobs[kind].append((page, x, y, size, source, material))
    return table, jobs["prop"], jobs["cut"], len(opaque.pages), len(cut.pages)


def paste(target: np.ndarray, image, x: int, y: int, size: int, default) -> None:
    scale = target.shape[0] / 1024; x, y, size = int(x * scale), int(y * scale), int(size * scale)
    channels = target.shape[2]
    target[y:y + size, x:x + size] = np.asarray(image.resize((size, size), Image.LANCZOS)).astype("f4")[..., :channels] / 255 if image else np.array(default, "f4")[:channels]


# ---------------------------------------------------------------- decals

FONT = "/usr/share/fonts"


def font(name: str, size: int):
    return ImageFont.truetype(str(next(Path(FONT).rglob(name))), size)


def noise(n: int, cells: int, seed: int, octaves: int = 5) -> np.ndarray:
    """Tileable fractal value noise in 0..1."""
    rng = np.random.default_rng(seed); out = np.zeros((n, n), "f4"); total = 0
    for o in range(octaves):
        c = cells * 2 ** o
        if c > n: break
        grid = rng.random((c, c)).astype("f4"); grid = np.pad(grid, 3, mode="wrap")
        big = Image.fromarray(grid).resize((n * (c + 6) // c, n * (c + 6) // c), Image.BICUBIC); m = 3 * n // c
        out += np.asarray(big)[m:m + n, m:m + n] * 0.5 ** o; total += 0.5 ** o
    out /= total; low, high = np.percentile(out, (0.5, 99.5))
    return np.clip((out - low) / (high - low), 0, 1)


def worn(image: Image.Image, seed: int, strength: float = 0.5) -> Image.Image:
    """Scratch and fade a printed decal."""
    a = np.asarray(image.convert("RGBA")).astype("f4") / 255; h, w = a.shape[:2]
    n = np.asarray(Image.fromarray(noise(512, 8, seed)).resize((w, h))); f = np.asarray(Image.fromarray(noise(512, 48, seed + 1, 3)).resize((w, h)))
    mask = np.clip((n * 0.6 + f * 0.6 - strength * 0.75) * 7, 0, 1); a[..., 3] *= mask
    a[..., :3] *= (0.72 + 0.28 * n)[..., None]
    return Image.fromarray((a * 255).astype("u1"), "RGBA")


SIGNS = [("KESTREL HARDWARE", "tools · rope · paint", (38, 62, 58), (232, 220, 186)), ("ORMOND TYRES", "fitted while you wait", (150, 48, 36), (240, 232, 214)),
         ("SALT & IRON CAFE", "breakfast from 5", (28, 46, 74), (236, 224, 196)), ("HARBOUR PHARMACY", "open late", (232, 228, 214), (28, 96, 62)),
         ("MARLOWE FISH", "wet fish · ice · bait", (206, 170, 72), (36, 40, 48)), ("QUAYSIDE LAUNDRY", "wash · dry · fold", (70, 110, 126), (240, 238, 228))]
POSTERS = [("TIDE\nMARKET", "every saturday, pier 4", (196, 84, 44), (244, 226, 190)), ("DOCKERS'\nBALL", "union hall, 21 june", (26, 38, 60), (232, 188, 82)), ("NO\nMORE\nSILOS", "save the harbour front", (226, 216, 194), (150, 34, 30)),
           ("LOST\nDOG", "answers to brine", (236, 234, 226), (40, 40, 40)), ("SEA\nLINES", "coast service, daily 07:40", (52, 104, 110), (238, 230, 210)), ("VOTE\nHOLLIS", "a dry harbour for all", (210, 196, 160), (34, 62, 110))]


def drawn_decals() -> dict[str, Image.Image]:
    """Signs, posters, stencils, stains and litter that no library has."""
    out = {}
    for i, (title, line, back, ink) in enumerate(SIGNS):
        im = Image.new("RGBA", (1024, 192), (*back, 255)); d = ImageDraw.Draw(im); d.rectangle([10, 10, 1013, 181], outline=(*ink, 255), width=5)
        size = 108
        while font("Caladea-Bold.ttf", size).getlength(title) > 930: size -= 4
        d.text((512, 82), title, font=font("Caladea-Bold.ttf", size), fill=(*ink, 255), anchor="mm"); d.text((512, 154), line, font=font("Carlito-Italic.ttf", 36), fill=(*ink, 255), anchor="mm")
        a = np.asarray(worn(im, 40 + i, 0.12)).copy(); a[..., 3] = 255; out[f"sign{i}"] = Image.fromarray(a, "RGBA")
    for i, (title, line, back, ink) in enumerate(POSTERS):
        im = Image.new("RGBA", (256, 384), (*back, 255)); d = ImageDraw.Draw(im)
        d.multiline_text((128, 170), title, font=font("Inter-Black.otf", 54 if "\n" in title else 60), fill=(*ink, 255), anchor="mm", align="center", spacing=0); d.rectangle([20, 318, 236, 321], fill=(*ink, 255))
        d.text((128, 344), line, font=font("Carlito-Regular.ttf", 19), fill=(*ink, 255), anchor="mm"); out[f"poster{i}"] = worn(im, 60 + i, 0.42)
    for i, (owner, number, line) in enumerate((("IRTU", "482 117 3", "22G1"), ("BRNU", "906 554 1", "45G1"), ("KSLU", "173 208 6", "22G1"))):
        im = Image.new("RGBA", (512, 192), (255, 255, 255, 0)); d = ImageDraw.Draw(im)
        d.text((10, 8), owner, font=font("Inter-Bold.otf", 74), fill=(255, 255, 255, 255)); d.text((222, 8), number, font=font("Inter-Bold.otf", 58), fill=(255, 255, 255, 255)); d.text((10, 104), line, font=font("Inter-Bold.otf", 56), fill=(255, 255, 255, 255)); out[f"code{i}"] = worn(im, 80 + i, 0.4)
    im = Image.new("RGBA", (512, 320), (255, 255, 255, 0)); d = ImageDraw.Draw(im)
    for k, text in enumerate(("MAX. GROSS   30.480 KG", "                         67.200 LB", "TARE               2.230 KG", "NET             28.250 KG", "CU. CAP.       33.2 CU.M")): d.text((8, 8 + k * 58), text, font=font("Inter-SemiBold.otf", 36), fill=(255, 255, 255, 255))
    out["weights"] = worn(im, 90, 0.35)
    for i, (word, sub) in enumerate((("NORDHAV", "LINE"), ("COASTAR", "FREIGHT"), ("BLUE KEEL", "SHIPPING"))):
        im = Image.new("RGBA", (1024, 256), (255, 255, 255, 0)); d = ImageDraw.Draw(im); size = 190
        while font("Inter-Black.otf", size).getlength(word) > 980: size -= 6
        d.text((512, 105), word, font=font("Inter-Black.otf", size), fill=(255, 255, 255, 255), anchor="mm"); d.text((512, 226), sub, font=font("Inter-Bold.otf", 44), fill=(255, 255, 255, 255), anchor="mm"); out[f"brand{i}"] = worn(im, 100 + i, 0.42)
    for i, (word, sub) in enumerate((("SALTWORKS", "HARBOUR DEPOT  -  EST. 1911"), ("GATE 2", "ALL GOODS REPORT TO OFFICE"), ("KEEP CLEAR", "CRANE MOVEMENT OVERHEAD"))):
        im = Image.new("RGBA", (1024, 256), (255, 255, 255, 0)); d = ImageDraw.Draw(im); size = 176
        while font("Inter-Black.otf", size).getlength(word) > 980: size -= 6
        d.text((512, 100), word, font=font("Inter-Black.otf", size), fill=(255, 255, 255, 255), anchor="mm"); d.text((512, 218), sub, font=font("Inter-Bold.otf", 42), fill=(255, 255, 255, 255), anchor="mm"); out[f"mural{i}"] = worn(im, 160 + i, .55)
    # Spray paint: soft strokes with drips.
    rng = np.random.default_rng(8)
    for i, (word, ink) in enumerate((("TIDE 9", (30, 30, 34)), ("no salt", (170, 40, 34)), ("KRAB", (214, 210, 200)), ("EXIT ->", (190, 60, 30)))):
        im = Image.new("RGBA", (512, 256), (*ink, 0)); d = ImageDraw.Draw(im); f = font("DejaVuSans-Bold.ttf" if i % 2 else "FreeSansBoldOblique.ttf", 120)
        layer = Image.new("L", (512, 256), 0); e = ImageDraw.Draw(layer); e.text((256, 112), word, font=f, fill=255, anchor="mm")
        for _ in range(9):
            x = int(rng.integers(70, 440)); y = int(rng.integers(110, 150)); e.line([x, y, x, y + int(rng.integers(20, 90))], fill=210, width=3)
        layer = layer.rotate(float(rng.uniform(-6, 6)), Image.BICUBIC).filter(ImageFilter.GaussianBlur(2.2)); im.putalpha(layer); out[f"spray{i}"] = worn(im, 110 + i, 0.22)
    # Oil and water stains, cracks, sand drifts: tinted by noise.
    yy, xx = np.mgrid[-1:1:512j, -1:1:512j]; radius = np.hypot(xx, yy)
    for i in range(3):
        n = noise(512, 4, 120 + i); a = np.clip((0.95 - radius + (n - 0.5) * 0.9) * 2.4, 0, 1) * (0.55 + 0.45 * noise(512, 16, 130 + i))
        out[f"oil{i}"] = Image.fromarray(np.dstack([np.full_like(a, 17), np.full_like(a, 15), np.full_like(a, 13), a * 225 * (0.8 if i else 1)]).astype("u1"), "RGBA")
    for i in range(2):
        n = noise(512, 5, 140 + i); g = noise(512, 40, 150 + i, 3); a = np.clip((0.9 - radius + (n - 0.5) * 1.1) * 1.6, 0, 1) * np.clip(g * 1.5, 0, 1)
        out[f"sand{i}"] = Image.fromarray(np.dstack([104 + 26 * g, 93 + 24 * g, 78 + 20 * g, a * 120]).astype("u1"), "RGBA")
    # Fallen leaves and grit. Each leaf has its own outline, a lit and a shaded half and a dark ground shadow.
    for i in range(2):
        im = Image.new("RGBA", (1024, 1024), (70, 58, 42, 0)); d = ImageDraw.Draw(im)
        for _ in range(900): x, y = rng.uniform(10, 1014, 2); r = rng.uniform(1, 4); t = int(rng.uniform(50, 130)); d.ellipse([x - r, y - r * .8, x + r, y + r * .8], fill=(t, int(t * .9), int(t * .75), 230))
        for _ in range(210 if i == 0 else 90):
            x, y = rng.normal(512, 235, 2).clip(50, 974); r = rng.uniform(16, 40); t = rng.uniform(0, 6.28); base = np.array([(128, 84, 40), (150, 112, 52), (88, 66, 40), (112, 60, 34), (104, 98, 50)][int(rng.integers(0, 5))]) * rng.uniform(.6, 1.1); wide = rng.uniform(.28, .5); curl = rng.uniform(-.4, .4)
            side = lambda s: [(u, s * wide * math.sin(math.pi * u ** .8) * (1 + .22 * math.sin(u * 26 + x)) + curl * u * (1 - u)) for u in np.linspace(0, 1, 13)]; put = lambda pts, o=0: [(x + o + r * ((u - .5) * 2 * math.cos(t) - 2 * v * math.sin(t)), y + o + r * ((u - .5) * 2 * math.sin(t) + 2 * v * math.cos(t))) for u, v in pts]
            up, down = side(1), side(-1); vein = [(u, curl * u * (1 - u)) for u in np.linspace(-.18, .95, 8)]; d.polygon(put(up + down[::-1], 3), fill=(18, 15, 11, 170)); d.polygon(put(up + vein[:0:-1]), fill=(*(base * 1.12).clip(0, 255).astype(int).tolist(), 255)); d.polygon(put(down + vein[:0:-1]), fill=(*(base * .78).astype(int).tolist(), 255)); d.line(put(vein), fill=(*(base * .5).astype(int).tolist(), 255), width=2)
        out[f"litter{i}"] = im.resize((512, 512), Image.LANCZOS)
    for i in range(2):
        w, h = 256, 256; a = np.asarray(Image.fromarray(noise(256, 3, 170 + i, 4))); im = Image.new("RGBA", (w, h), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
        d.polygon([(30, 20), (212, 34), (226, 226), (120, 236), (22, 214)] if i == 0 else [(16, 60), (236, 40), (240, 200), (30, 214)], fill=(206, 198, 180, 255)); f = font("Caladea-Regular.ttf", 13)
        for y in range(56, 200, 14): d.text((48, y), "the harbour board met on tuesday to"[: 16 + (y * 7) % 14], font=f, fill=(90, 86, 80, 255))
        b = np.asarray(im).astype("f4").copy(); b[..., :3] *= (0.62 + 0.5 * a)[..., None]; out[f"paper{i}"] = Image.fromarray(b.clip(0, 255).astype("u1"), "RGBA")
    # Tyre marks and a tar seam, both tile along x.
    n = noise(1024, 24, 180, 4); yy = np.linspace(-1, 1, 256)[:, None]; tread = (np.sin(np.arange(1024) * 2 * math.pi / 32 + np.abs(yy) * 6) > -0.2)
    band = np.clip(1.4 - np.abs(np.abs(yy) - 0.0) * 1.5, 0, 1); a = band * (0.35 + 0.65 * tread) * np.clip(n[:256] * 1.7 - 0.45, 0, 1)
    out["tyremark"] = Image.fromarray(np.dstack([np.full_like(a, 20), np.full_like(a, 19), np.full_like(a, 18), a * 170]).astype("u1"), "RGBA")
    wobble = np.interp(np.arange(1024), np.linspace(0, 1024, 17), np.r_[rng.uniform(-.35, .35, 16), 0]); wobble[-64:] = np.linspace(wobble[-65], wobble[0], 64); yy = np.linspace(-1, 1, 64)[:, None]
    a = np.clip((0.42 - np.abs(yy - wobble)) * 6, 0, 1); out["seam"] = Image.fromarray(np.dstack([np.full_like(a, 22), np.full_like(a, 22), np.full_like(a, 23), a * 255]).astype("u1"), "RGBA")
    return out


def library_decals() -> dict[str, tuple]:
    """ambientCG decals as (rgba, normal, roughness)."""
    sizes = {"Leaking001": ("leak0", 1024, 512), "Leaking003": ("leak1", 1024, 512), "Leaking004": ("leak2", 1024, 512), "Leaking005": ("leak3", 1024, 512), "Leaking006": ("rustrun", 128, 512), "Leaking007": ("moss0", 1024, 256), "Leaking008": ("moss1", 1024, 256),
             "Leaking009": ("moss2", 1024, 256), "Leaking010C": ("run", 256, 256), "ManholeCover003": ("manhole0", 512, 512), "ManholeCover006": ("manhole1", 512, 512), "ManholeCover009": ("manhole2", 512, 512), "ManholeCover011": ("manhole3", 512, 512), "ChewingGum001": ("gum", 512, 512),
             "AsphaltDamage001": ("damage", 512, 512), "Sign001": ("round", 256, 256), "Sign002": ("warn0", 256, 256), "Sign009": ("warn1", 256, 256), "Sign011": ("warn2", 256, 256), "Sign017": ("warn3", 256, 256)}
    out = {}
    for source, (name, w, h) in sizes.items():
        folder = next(TEX.glob(f"*/{source}/1K-JPG")); get = lambda kind, mode: Image.open(next(folder.glob(f"*_{kind}.jpg"))).convert(mode).resize((w, h), Image.LANCZOS)
        rgba = get("Color", "RGB").convert("RGBA"); rgba.putalpha(get("Opacity", "L")); out[name] = (rgba, get("NormalGL", "RGB"), get("Roughness", "L"))
    return out


def decal_pages(first: int) -> tuple[dict, list]:
    """Shelf-pack the decals into 1K pages, after `first` plant pages. The road sheet is a page of its own."""
    items = {name: (im, None, None) for name, im in drawn_decals().items()} | library_decals()
    table, pages, pad = {}, [], 4
    folder = next(TEX.glob("*/RoadLines019B/2K-JPG"))
    alpha = Image.open(next(folder.glob("*_Opacity.jpg"))).convert("L").resize((1024, 1024), Image.LANCZOS); tone = Image.open(next(folder.glob("*_Color.jpg"))).convert("L").resize((1024, 1024))
    t = np.asarray(tone).astype("f4"); t = (t / t.mean() * 205).clip(0, 255); sheet = np.dstack([t, t, t, np.asarray(alpha)]).astype("u1")
    pages.append([("road", Image.fromarray(sheet, "RGBA"), None, None, 0, 0)])
    # The road paint sheet: cells in units of the page.
    for name, (x, y, w, h) in dict(walker=(0, 0, .165, .165), arrow=(.555, .02, .06, .30), arrow_left=(.355, .02, .075, .30), slow=(.665, 0, .165, .1), lane=(.515, .56, .14, .09), no=(.2, .33, .1, .1), entry=(.165, .45, .17, .09), clear=(.35, .515, .14, .07),
                                   hatch=(0, .667, .333, .333), grid=(.34, .667, .325, .333), zebra=(.667, .667, .333, .333), bar=(.685, .333, .03, .333), dash=(.797, .333, .013, .333), chevron=(.875, .333, .075, .333), clearway=(.35, .36, .14, .06)).items():
        table[name] = dict(set="cut", layer=first, rect=[x, y, w, h])
    shelf_x = shelf_y = shelf_h = 0; pages.append([])
    for name, (im, normal, rough) in sorted(items.items(), key=lambda kv: (-kv[1][0].size[1], -kv[1][0].size[0], kv[0])):
        w, h = im.size
        if shelf_x + w > 1024: shelf_x, shelf_y, shelf_h = 0, shelf_y + shelf_h, 0
        if shelf_y + h > 1024: pages.append([]); shelf_x = shelf_y = shelf_h = 0
        pages[-1].append((name, im, normal, rough, shelf_x, shelf_y))
        table[name] = dict(set="cut", layer=first + len(pages) - 1, rect=[(shelf_x + pad * 0.25) / 1024, (shelf_y + pad * 0.25) / 1024, (w - pad * 0.5) / 1024, (h - pad * 0.5) / 1024])
        shelf_x += w; shelf_h = max(shelf_h, h)
    return table, pages


# ---------------------------------------------------------------- compression

def encode(source: Path, target: Path, fmt: str, quality: int, normal: bool = False) -> None:
    """One PNG to a mipmapped KTX2 layer."""
    target.parent.mkdir(parents=True, exist_ok=True)
    command = [str(KTX / "bin/ktx"), "create", "--format", fmt, "--generate-mipmap", "--mipmap-filter", "lanczos4", "--mipmap-wrap", "wrap", "--encode", "basis-lz", "--clevel", "3", "--qlevel", str(quality), "--threads", "1"]
    if normal: command += ["--normal-mode", "--normalize"]
    if "SRGB" not in fmt: command += ["--assign-tf", "linear"]
    done = subprocess.run([*command, str(source), str(target)], capture_output=True, text=True, env={**os.environ, "LD_LIBRARY_PATH": str(KTX / "lib")})
    if done.returncode: raise RuntimeError(done.stderr)


def main(table_only: bool = False) -> None:
    """Write materials.json, then (unless `table_only`) paint and compress every layer."""
    WORK.mkdir(parents=True, exist_ok=True); jobs = []
    table, props, cuts, prop_count, cut_count = prop_pages(); decals, pages = decal_pages(cut_count)
    table |= {f"decal/{k}": v for k, v in decals.items()}
    info = dict(arch=[r[0] for r in ARCH], metal=[r[3] for r in ARCH], tile=[r[4] for r in ARCH], counts=dict(arch=len(ARCH), prop=prop_count, cut=cut_count + len(pages)), materials=table)
    Path("/tmp/level/materials.json").write_text(json.dumps(info, indent=1))
    if table_only: return
    for i, row in enumerate(ARCH):
        color, normal, orh = arch_layer(i)
        jobs += [(save(color, WORK / f"arch{i:02}_c.png"), f"arch{i:02}_c", SRGB, 210, False), (save(normal, WORK / f"arch{i:02}_n.png"), f"arch{i:02}_n", LINEAR, 230, True), (save(orh, WORK / f"arch{i:02}_r.png"), f"arch{i:02}_r", LINEAR, 170, False)]
    for kind, entries, count in (("prop", props, prop_count), ("cut", cuts, cut_count)):
        for page in range(count):
            cut = kind == "cut"; color = np.zeros((1024, 1024, 4), "f4"); normal = np.full((1024, 1024, 3), 0.5, "f4"); arm = np.full((512, 512, 3), 0.7, "f4")
            for _, x, y, size, source, material in (e for e in entries if e[0] == page):
                m = source_material(source, material); srgb = [max(c, 0) ** (1 / 2.2) for c in m["factor"][:3]] + [1]
                paste(color, m["color"], x, y, size, srgb); paste(normal, m["normal"], x, y, size, (0.5, 0.5, 1)); paste(arm, m["arm"], x, y, size, (1, 0.5, 0))
                if cut and not m["alpha"]: color[y:y + size, x:x + size, 3] = 1
            if cut:
                color[0, 0, 3] = 0  # a fully opaque page would be stored without alpha and not fit into the array
                half = np.asarray(Image.fromarray((normal * 255).astype("u1")).resize((512, 512), Image.LANCZOS)) / 255.0
                jobs += [(save(fill_transparent(color), WORK / f"cut{page:02}_c.png"), f"cut{page:02}_c", "R8G8B8A8_SRGB", 200, False), (save(np.dstack([half[..., :2], arm[..., 1]]), WORK / f"cut{page:02}_n.png"), f"cut{page:02}_n", LINEAR, 190, False)]
            else:
                jobs += [(save(color[..., :3], WORK / f"prop{page:02}_c.png"), f"prop{page:02}_c", SRGB, 200, False), (save(normal, WORK / f"prop{page:02}_n.png"), f"prop{page:02}_n", LINEAR, 200, True), (save(arm, WORK / f"prop{page:02}_r.png"), f"prop{page:02}_r", LINEAR, 150, False)]
    for k, page in enumerate(pages):
        n = cut_count + k; color = np.zeros((1024, 1024, 4), "f4"); normal = np.full((1024, 1024, 3), (0.5, 0.5, 0.85), "f4")
        for name, im, nor, rough, x, y in page:
            w, h = im.size; color[y:y + h, x:x + w] = np.asarray(im) / 255.0
            if nor: normal[y:y + h, x:x + w, :2] = np.asarray(nor)[..., :2] / 255.0
            if rough: normal[y:y + h, x:x + w, 2] = np.asarray(rough) / 255.0
            if name.startswith("oil"): normal[y:y + h, x:x + w, 2] = 0.28
        small = np.asarray(Image.fromarray((normal * 255).astype("u1")).resize((512, 512), Image.LANCZOS)) / 255.0
        jobs += [(save(fill_transparent(color), WORK / f"cut{n:02}_c.png"), f"cut{n:02}_c", "R8G8B8A8_SRGB", 200, False), (save(small, WORK / f"cut{n:02}_n.png"), f"cut{n:02}_n", LINEAR, 190, False)]
    # Tileable noise for macro variation, blending and grime: large, medium, vertical drips, fine.
    drips = np.asarray(Image.fromarray(noise(512, 32, 203, 3)).resize((512, 512))); drips = np.stack([np.roll(drips, k, 0) for k in range(0, 60, 4)]).mean(0); drips = np.clip((drips - 0.3) / 0.4, 0, 1)
    save(np.dstack([noise(512, 4, 201), noise(512, 12, 202), drips, noise(512, 64, 204, 3)]), WORK / "noise.png"); Image.open(WORK / "noise.png").save(OUT.parent / "noise.webp", lossless=True)
    for old in OUT.glob("*.ktx2"):
        if old.stem not in {j[1] for j in jobs}: old.unlink()
    LOG.info("encoding %d layers: %s", len(jobs), info["counts"])
    def work(job):
        source, name, fmt, quality, normal = job; target, stamp = OUT / f"{name}.ktx2", WORK / f"{name}.stamp"
        import hashlib
        mark = hashlib.md5(source.read_bytes() + repr(job[2:]).encode()).hexdigest()
        if target.exists() and stamp.exists() and stamp.read_text() == mark: return
        encode(source, target, fmt, quality, normal); stamp.write_text(mark)
    with ThreadPoolExecutor(3) as pool: list(pool.map(work, jobs))
    LOG.info("textures: %.1f MB", sum(p.stat().st_size for p in OUT.glob("*.ktx2")) / 1e6)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    import sys
    main("--table" in sys.argv)
