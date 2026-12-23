"""Repaint the Rocketbox uniform textures as private military clothing.

The source photo textures carry U.S. Army digital camouflage, flags and name tapes. The folds and
seams are worth keeping, the pattern is not. So we split the brightness into folds (kept) and
pattern (dropped), integrate the normal map for cavities, and paint new cloth on top. New patterns
use 3D noise over the body position, which hides the UV seams.
"""
from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
from scipy import ndimage

from enemies_common import SOURCE, Noise3, blur, height_to_normal, load, mix, normal_to_height, save, smooth, WORK

SIZE = 2048


def srgb(*rgb: int) -> np.ndarray:
    """8-bit sRGB colour as floats. All painting happens in sRGB space, like the sources."""
    return np.array(rgb, np.float32) / 255


@dataclass
class Palette:
    """Colours and wear of one look."""
    cloth: list                       # Camouflage colours, from base to accents.
    vest: np.ndarray
    gloves: np.ndarray
    leather: np.ndarray               # Palms of the gloves.
    mask: np.ndarray                  # Knitted mask, scarf badge.
    boots: np.ndarray
    pads: np.ndarray
    dirt: np.ndarray = field(default_factory=lambda: srgb(118, 104, 84))
    camo_scale: float = 1.0
    skin: float = 0.92
    dust: float = 1.0


# Rectangles (x0, y0, x1, y1) on a 1000 x 1000 grid over the UV space of each source body.
PATCHES = {
    "sm002": [(138, 522, 212, 632), (793, 522, 872, 632), (468, 356, 532, 378), (555, 922, 588, 958)],
    "sm024": [(145, 528, 206, 662), (798, 510, 868, 628), (396, 546, 474, 568), (482, 580, 522, 625)],
    "sm004": [(140, 495, 212, 602), (785, 498, 866, 592), (476, 356, 524, 372), (556, 930, 588, 968)],
    "sm022": [(138, 508, 205, 612), (798, 512, 866, 612), (400, 545, 460, 565), (540, 542, 606, 566), (488, 588, 518, 620)],
}
VEST = {
    "sm024": [],
    "sm002": [(312, 112, 700, 712), (275, 230, 415, 550), (585, 230, 700, 550)],
    "sm004": [(312, 112, 700, 712), (275, 100, 415, 550), (585, 110, 735, 550), (0, 0, 40, 105), (960, 0, 1000, 105)],
    "sm022": [],
}
# Parts of the vests that still show the printed pattern or a name. Only their normal map gives detail.
PRINTED = {
    "sm024": [],
    "sm002": [(275, 230, 412, 550), (588, 230, 700, 550), (464, 350, 536, 382)],
    "sm004": [(275, 100, 412, 550), (588, 110, 735, 550), (464, 350, 536, 382)],
    "sm022": [],
}


def rectangle_mask(rectangles: list, feather: float = 2) -> np.ndarray:
    """Soft union of grid rectangles at texture size."""
    mask = np.zeros((SIZE, SIZE), np.float32)
    for x0, y0, x1, y1 in rectangles:
        a, b, c, d = (int(v * SIZE / 1000) for v in (x0, y0, x1, y1))
        mask[b:d, a:c] = 1
    return blur(mask, feather)


def camouflage(position: np.ndarray, palette: Palette, seed: int) -> np.ndarray:
    """Organic layered camouflage. Stretched sideways, like real multi-terrain patterns."""
    noise = Noise3(seed)
    # A slow warp bends the shapes, a fast one frays their edges like printed brush strokes.
    warp = np.stack([noise(position + k, 9, 2) - 0.5 for k in (0, 3.1, 7.7)], -1) * 0.10
    fray = np.stack([noise(position + k, 70, 3) - 0.5 for k in (1.3, 5.2, 9.9)], -1) * 0.022
    p = (position + warp + fray) * np.array([0.70, 0.70, 1.55], np.float32) * palette.camo_scale
    colour = np.broadcast_to(palette.cloth[0], position.shape).astype(np.float32)
    settings = [(12, 0.515, 0.004), (17, 0.565, 0.004), (26, 0.590, 0.004), (40, 0.635, 0.004)]
    for index, (tone, (frequency, threshold, edge)) in enumerate(zip(palette.cloth[1:], settings)):
        value = noise(p + 5.0 * (index + 1), frequency, 3)
        colour = mix(colour, tone, smooth(threshold - edge, threshold + edge, value))
    return colour


def paint_body(source: str, folder: str, position: np.ndarray, palette: Palette, seed: int, name: str) -> dict:
    """Paint colour, normal and occlusion-roughness-metal maps for one body.

    @param position (2048, 2048, 3) body position in metres for each texel, Z up, -Y front.
    @return paths of the written maps.
    """
    textures = SOURCE / folder / "Textures"
    colour = load(textures / f"{source}_body_color_acu.tga")
    normal = load(textures / f"{source}_body_normal.tga") * 2 - 1
    specular = load(textures / f"{source}_body_specular.tga").mean(2)
    r, g, b = colour[..., 0], colour[..., 1], colour[..., 2]
    light = colour @ np.array([0.3, 0.55, 0.15], np.float32)
    x, y, z = position[..., 0], position[..., 1], position[..., 2]

    # --- Region masks -------------------------------------------------------------------------
    arm = np.abs(x)
    tan = smooth(1.12, 1.28, blur(r, 2) / (blur(b, 2) + 0.02))
    boots = np.maximum(tan * smooth(0.36, 0.30, z), smooth(0.10, 0.08, z))
    hands = smooth(0.565, 0.585, arm) * smooth(1.12, 1.08, z)
    skin = smooth(1.45, 1.75, r / (b + 0.02)) * smooth(0.36, 0.40, arm) * (1 - hands) if source == "sm004" else np.zeros_like(x)
    skin = ndimage.median_filter(skin[::4, ::4], 7).repeat(4, 0).repeat(4, 1)
    skin = smooth(0.35, 0.65, blur(skin, 5))  # A clean hem instead of a smear.
    vest = rectangle_mask(VEST[source]) * (z > 0.9) if VEST[source] else np.zeros_like(x)
    patches = rectangle_mask(PATCHES[source])
    pads = np.zeros_like(x)
    if source == "sm004":
        pads = rectangle_mask([(168, 205, 252, 300), (750, 205, 832, 300)])
        straps = rectangle_mask([(0, 215, 170, 290), (248, 215, 280, 290), (724, 215, 755, 290), (830, 215, 1000, 290)])
        grey = smooth(0.05, 0.02, np.abs(blur(r - b, 1.5) - 0.05)) * smooth(0.006, 0.002, blur((light - blur(light, 3)) ** 2, 6))
        pads = np.maximum(pads, straps * grey)

    # --- Folds without the pattern ------------------------------------------------------------
    height = normal_to_height(normal)
    broad = height - blur(height, 26)
    fine = height - blur(height, 5)
    # Folds live in the normal and occlusion maps. Painting their light and shade into the colour makes cloth look waxed.
    crease = np.clip(1 + np.minimum(broad, 0) / (broad.std() * 4.5) + np.minimum(fine, 0) / (fine.std() * 9), 0.45, 1)
    cavity = 0.72 + 0.28 * crease + 0.03 * np.clip(broad / broad.std(), 0, 1.5)
    seams = smooth(0.03, 0.12, light) * 0.45 + 0.55  # Lines darker than any camouflage colour are real seams.
    noise = Noise3(seed + 50)
    weave = np.random.default_rng(seed).normal(0, 1, (SIZE, SIZE)).astype(np.float32)
    weave = (weave - blur(weave, 1.2)) * 0.030
    fading = 1.0 + 0.22 * (noise(position, 4, 3) - 0.5) * 2 + 0.10 * (noise(position, 30, 3) - 0.5)

    cloth = camouflage(position, palette, seed) * (cavity * seams * fading + weave)[..., None]
    detail = light / (blur(light, 40) + 0.03)
    detail = mix(detail, np.ones_like(detail), smooth(0.625, 0.600, arm))  # The cuffs show the old pattern.
    printed = rectangle_mask(PRINTED[source])
    calm = np.minimum(mix(light, np.clip(blur(light, 14), 0.3, 0.45) * cavity, printed), 0.62)  # White plastic buckles become dark polymer below.
    vest_light = np.clip(calm / 0.50, 0.12, 1.25) ** 0.9
    white = smooth(0.70, 0.82, light) * (1 - printed)
    vest_tone = mix(palette.vest * vest_light[..., None] * (0.75 + 0.25 * cavity)[..., None], srgb(40, 40, 38) * (0.6 + light)[..., None], white)
    glove_tone = palette.gloves * np.clip(detail, 0.35, 1.5)[..., None] * cavity[..., None]
    boot_light = np.clip(light / (blur(light, 120) + 0.03), 0.3, 1.45)
    boot_tone = palette.boots * boot_light[..., None] * (0.8 + 0.2 * cavity)[..., None]
    pad_tone = palette.pads * np.clip(detail, 0.4, 1.4)[..., None]
    patch_tone = palette.vest * 0.86 * (cavity * fading + weave * 2.5)[..., None]

    out = cloth
    out = mix(out, patch_tone, patches)
    out = mix(out, vest_tone, vest)
    out = mix(out, pad_tone, pads)
    out = mix(out, glove_tone, hands)
    out = mix(out, boot_tone, boots)
    grey_skin = light[..., None] * np.array([1.12, 0.96, 0.86], np.float32)
    out = mix(out, mix(colour, grey_skin, 0.55) * palette.skin, skin)

    # --- Dust: boots, shins, knees, seat and forearms, broken up by noise -----------------------
    dust = smooth(0.42, 0.02, z) * 0.55 + smooth(0.10, 0.0, np.abs(z - 0.50)) * smooth(0.02, -0.06, y) * 0.35
    dust = dust * smooth(0.38, 0.62, noise(position + 9, 13, 4)) * (1.25 - 0.35 * cavity) * (1 - skin)
    general = smooth(0.52, 0.72, noise(position + 31, 7, 4)) * 0.14 * (1 - skin)
    out = mix(out, palette.dirt * (0.75 + 0.25 * cavity)[..., None], np.clip(dust + general, 0, 0.6) * palette.dust)
    # Worn raised edges are a little lighter.
    out = out * (1 + np.clip(fine / (fine.std() * 6), 0, 0.5) * 0.22)[..., None]

    rough = 0.90 - 0.6 * weave - 0.05 * smooth(0.55, 0.7, noise(position + 4, 6, 3))
    rough = mix(rough, 0.82 - 0.35 * white, vest)
    rough = mix(rough, 0.68, hands)
    rough = mix(rough, np.clip(0.60 - 0.22 * (boot_light - 1), 0.42, 0.75), boots)
    rough = mix(rough, 0.50, pads)
    rough = mix(rough, 0.56 - specular * 0.4, skin)
    rough = np.clip(rough + dust * 0.3, 0.2, 1)
    occlusion = np.clip(crease * seams, 0.3, 1)

    # Flags are embroidered into the normal map too, so flatten it under the patches.
    flat = np.dstack([np.zeros_like(x), np.zeros_like(x), np.ones_like(x)])
    tape = rectangle_mask([(464, 350, 536, 382)]) if source in ("sm002", "sm004") else np.zeros_like(x)
    normal = mix(normal, flat, np.maximum(patches * 0.8, tape))
    grain = height_to_normal(blur(weave, 0.8), 4.0)
    normal = normal * np.array([1.45, 1.45, 1], np.float32) + grain * np.array([1, 1, 0], np.float32) * (1 - skin)[..., None] * 0.7
    normal /= np.linalg.norm(normal, axis=2, keepdims=True)

    paths = {kind: WORK / f"{name}_body_{kind}.png" for kind in ("color", "normal", "orm")}
    save(out, paths["color"])
    save(normal * 0.5 + 0.5, paths["normal"])
    save(np.dstack([occlusion, rough, np.zeros_like(rough)]), paths["orm"], 1024)
    return paths
