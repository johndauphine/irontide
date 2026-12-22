"""Reads the CC0 source models, picks the parts we use and simplifies them into LODs.

A mesh is a `Part` list: one numpy geometry per source material. gltfpack does the simplification because
it respects normals and UV seams. Results are cached in /tmp/level/kit.
"""
from __future__ import annotations

import json
import logging
import pickle
import struct
import subprocess
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

LOG = logging.getLogger("level.kit")
SOURCE = Path("/tmp/dl/ph")
CACHE = Path("/tmp/level/kit")
GLTFPACK = Path(__file__).resolve().parent.parent / "node_modules/.bin/gltfpack"


@dataclass
class Part:
    material: str
    pos: np.ndarray
    nor: np.ndarray
    uv: np.ndarray
    tri: np.ndarray


def quaternion(q) -> np.ndarray:
    x, y, z, w = q
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                     [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


TYPES = {5120: "i1", 5121: "u1", 5122: "<i2", 5123: "<u2", 5125: "<u4", 5126: "<f4"}
WIDTH = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}


def read(path: Path) -> tuple[dict, bytes]:
    """glTF or GLB file as (json, binary)."""
    raw = path.read_bytes()
    if raw[:4] == b"glTF":
        size = struct.unpack_from("<I", raw, 12)[0]
        return json.loads(raw[20:20 + size]), raw[28 + size:]
    data = json.loads(raw)
    return data, (path.parent / data["buffers"][0]["uri"]).read_bytes()


def accessor(data: dict, blob: bytes, index: int) -> np.ndarray:
    a = data["accessors"][index]; view = data["bufferViews"][a["bufferView"]]
    kind, width = np.dtype(TYPES[a["componentType"]]), WIDTH[a["type"]]
    start = view.get("byteOffset", 0) + a.get("byteOffset", 0)
    stride = view.get("byteStride") or kind.itemsize * width
    rows = np.lib.stride_tricks.as_strided(np.frombuffer(blob, "u1", (a["count"] - 1) * stride + kind.itemsize * width, start),
                                           (a["count"], kind.itemsize * width), (stride, 1))
    out = np.ascontiguousarray(rows).view(kind).reshape(-1, width)
    return out.astype("f8") if a["componentType"] == 5126 else out


def nodes(path: Path) -> dict[str, list[Part]]:
    """Every mesh node in world space, by node name."""
    data, blob = read(path)
    names = [m.get("name", str(i)) for i, m in enumerate(data.get("materials", []))]
    out = {}

    def walk(i, matrix, owner=""):
        node = data["nodes"][i]; local = np.eye(4)
        if "matrix" in node: local = np.array(node["matrix"]).reshape(4, 4).T
        if "rotation" in node: local[:3, :3] = quaternion(node["rotation"])
        if "scale" in node: local[:3, :3] = local[:3, :3] * np.array(node["scale"])
        if "translation" in node: local[:3, 3] = node["translation"]
        matrix = matrix @ local
        if "mesh" in node:
            parts = []
            for p in data["meshes"][node["mesh"]]["primitives"]:
                at = p["attributes"]; m3 = matrix[:3, :3]
                nor = accessor(data, blob, at["NORMAL"]) @ np.linalg.inv(m3)
                parts.append(Part(names[p["material"]], accessor(data, blob, at["POSITION"]) @ m3.T + matrix[:3, 3],
                                  nor / np.maximum(np.linalg.norm(nor, axis=1, keepdims=True), 1e-9), accessor(data, blob, at["TEXCOORD_0"]).astype("f8"),
                                  accessor(data, blob, p["indices"]).astype("i8").reshape(-1, 3)))
            # gltfpack moves the second material of a mesh into an unnamed child node.
            out.setdefault(node.get("name") or owner or str(i), []).extend(parts)
        for child in node.get("children", []): walk(child, matrix, node.get("name") or owner)

    for root in data["scenes"][data.get("scene", 0)]["nodes"]: walk(root, np.eye(4))
    return out


def write_glb(path: Path, meshes: dict[str, list[Part]]) -> None:
    """Plain float GLB, only for the trip through gltfpack."""
    blob, views, accs, mats, out, nds = bytearray(), [], [], [], [], []

    def put(array, kind, component):
        array = np.ascontiguousarray(array)
        views.append(dict(buffer=0, byteOffset=len(blob), byteLength=array.nbytes)); blob.extend(array.tobytes())
        a = dict(bufferView=len(views) - 1, componentType=component, count=len(array) if kind != "SCALAR" else array.size, type=kind)
        if kind == "VEC3": a |= dict(min=array.min(0).tolist(), max=array.max(0).tolist())
        accs.append(a); return len(accs) - 1

    for name, parts in meshes.items():
        prims = []
        for p in parts:
            if p.material not in mats: mats.append(p.material)
            prims.append(dict(attributes=dict(POSITION=put(p.pos.astype("<f4"), "VEC3", 5126), NORMAL=put(p.nor.astype("<f4"), "VEC3", 5126), TEXCOORD_0=put(p.uv.astype("<f4"), "VEC2", 5126)),
                              indices=put(p.tri.astype("<u4").ravel(), "SCALAR", 5125), material=mats.index(p.material)))
        out.append(dict(primitives=prims)); nds.append(dict(mesh=len(out) - 1, name=name))
    pixel = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
    data = dict(asset=dict(version="2.0"), scene=0, scenes=[dict(nodes=list(range(len(nds))))], nodes=nds, meshes=out, images=[dict(uri=pixel)], textures=[dict(source=0)],
                materials=[dict(name=m, pbrMetallicRoughness=dict(baseColorTexture=dict(index=0))) for m in mats], accessors=accs, bufferViews=views, buffers=[dict(byteLength=len(blob))])
    text = json.dumps(data).encode(); text += b" " * (-len(text) % 4)
    path.write_bytes(struct.pack("<4sII", b"glTF", 2, 28 + len(text) + len(blob)) + struct.pack("<I4s", len(text), b"JSON") + text + struct.pack("<I4s", len(blob), b"BIN\0") + blob)


def simplify(meshes: dict[str, list[Part]], ratio: float, error: float = 0.02, aggressive: bool = False) -> dict[str, list[Part]]:
    """Reduce every mesh to about `ratio` of its triangles, never beyond the relative `error`."""
    CACHE.mkdir(parents=True, exist_ok=True)
    source, target = CACHE / "in.glb", CACHE / "out.glb"
    write_glb(source, meshes)
    command = [str(GLTFPACK), "-i", str(source), "-o", str(target), "-noq", "-kn", "-km", "-si", str(max(ratio, 1e-4)), "-se", str(error)]
    subprocess.run(command + (["-sa"] if aggressive else []), check=True, capture_output=True)
    return nodes(target)


def triangles(parts: list[Part]) -> int:
    return sum(len(p.tri) for p in parts)


# ---------------------------------------------------------------- prop catalogue

@dataclass
class Item:
    """One prop: where it comes from and how it is treated."""
    source: str
    nodes: tuple = ()          # keep nodes whose name ends with / contains one of these; empty keeps all
    skip: tuple = ()
    tex: int = 512             # size of its square in the texture pages
    tris: int = 1200
    collide: str = "box"       # box, none
    surface: str = "metal"
    alpha: bool = False        # uses the alpha-tested material
    center: bool = True        # put the origin at the bottom centre
    small: bool = False        # no shadow, hidden early
    error: float = 0.03
    turn: tuple = (0, 0, 0)    # Euler degrees applied to the source


I = Item
PROPS: dict[str, Item] = {
    "barrel_red": I("Barrel_01", tris=1100), "barrel_blue": I("Barrel_02", tris=900), "barrel_steel": I("barrel_03", tris=900),
    "barrier_striped": I("concrete_road_barrier", tex=1024, tris=1700, surface="concrete"), "barrier": I("concrete_road_barrier_02", tex=1024, tris=1500, surface="concrete"),
    "crate_long": I("wooden_military_crate", tex=1024, tris=2400, surface="wood"),
    "crate_green": I("old_military_crate", nodes=("_a",), tris=1800, surface="wood"), "crate_green_open": I("old_military_crate", nodes=("_b",), tris=1800, surface="wood"),
    "crate_wood": I("wooden_crate_01", tris=1500, surface="wood"), "crate_chest": I("wooden_crate_02", tris=1500, surface="wood"),
    "cardboard": I("cardboard_box_01", tris=700, surface="wood"), "cement_bag": I("cement_bag", tris=420, surface="dirt"),
    "tote_blue": I("industrial_pastic_container", tris=1400, surface="wood"), "tote_black": I("plastic_container", tris=900, surface="wood"),
    "jerry_red": I("metal_jerrycan", tris=1100, tex=256), "jerry_green": I("metal_jerrycan_green", tris=1100, tex=256), "jerry_plastic": I("plastic_jerrycan", tris=700, tex=256, surface="wood"),
    "trashcan": I("metal_trash_can", nodes=("can", "handle_left", "handle_right"), skip=("rust",), tris=1900), "trashcan_rust": I("metal_trash_can", nodes=("rust", "rust_handle_left", "rust_handle_right"), tris=1900),
    "trashcan_lid": I("metal_trash_can", nodes=("can_lid",), tris=700, collide="none"),
    "gas_red": I("propane_tank", tris=1100, tex=256), "gas_round": I("small_lpg_tank", tris=1200, tex=256), "trashbag": I("trashbag", tris=1300, surface="fabric"),
    "crate_plastic_red": I("plastic_crate_01", tris=2600, tex=256, surface="wood"), "crate_plastic_pink": I("plastic_crate_03", tris=2600, tex=256, surface="wood"),
    "can": I("can_rusted", tris=300, tex=256, small=True, collide="none"), "oil_tin": I("oil_tin", tris=400, tex=256, small=True, collide="none"), "gallon": I("plastic_bottle_gallon", tris=500, tex=256, small=True, collide="none"),
    "tyre": I("old_tyre", tris=1100, surface="fabric", turn=(90, 0, 0)), "rim": I("rusted_wheel_rim_01", tris=1100, tex=256, turn=(90, 0, 0), collide="none"),
    "car": I("covered_car", tex=1024, tris=7000, error=0.01), "utility_blue": I("utility_box_01", tris=1700, tex=1024), "utility_green": I("utility_box_02", tris=1900, tex=1024),
    "powerbox": I("power_box_01", tris=2200, collide="none", center=False), "aircon": I("exterior_aircon_unit", nodes=("rusted",), tris=2400, collide="none"), "aircon_clean": I("exterior_aircon_unit", nodes=("unit",), tris=2400, collide="none"),
    "generator": I("portable_generator", tris=6000, tex=1024), "extinguisher": I("korean_fire_extinguisher_01", tris=1700, tex=256, collide="none"),
    "hydrant": I("fire_hydrant", nodes=("aged",), tris=3000), "stove_barrel": I("barrel_stove", tris=1700),
    "hand_truck": I("hand_truck", tris=3400), "cart": I("industrial_storage_cart", tris=4200, tex=1024), "desk": I("metal_office_desk", tris=1800), "stool": I("metal_stool_01", tris=1200, tex=256, collide="none"),
    "shelf_wide": I("steel_frame_shelves_03", tris=2600), "shelf_tall": I("steel_frame_shelves_02", tris=1500), "rack": I("worn_metal_rack", tris=2200),
    "tool_cart": I("tool_cart", tris=4200), "chair_plastic": I("plastic_monobloc_chair_01", tris=1400, tex=256, collide="none"), "bistro": I("outdoor_table_chair_set_01", tris=4200, collide="none"),
    "picnic": I("wooden_picnic_table", tris=3000, surface="wood"), "bench": I("painted_wooden_bench", tris=630, surface="wood"), "sofa": I("sofa_02", tris=2000, surface="fabric"),
    "tv": I("Television_01", tris=900, tex=256, small=True, collide="none"), "payphone": I("korean_public_payphone_01", tris=2800, collide="none", center=False),
    "ladder": I("ladder_sectioned_01", nodes=("01", "02"), tris=2400, tex=256, collide="none"), "stepladder": I("wooden_ladder", tris=2200, collide="none"),
    "spade": I("rusted_spade_01", tris=900, tex=256, collide="none"), "sledge": I("sledgehammer_01", tris=700, tex=256, collide="none"), "broom": I("plastic_broom", tris=1200, tex=256, collide="none"),
    "tool_chest": I("metal_tool_chest", tris=2400, collide="none"), "toolbox": I("metal_toolbox", tris=2000, collide="none"), "compressor": I("old_military_compressor", tris=7000, tex=1024, error=0.02),
    "welder": I("portable_welding_cart", tris=4200), "drill": I("old_drill_press", tris=3000), "vice": I("bench_vice_01", tris=1500, tex=256, collide="none"),
    "lamp_hang": I("hanging_industrial_lamp", tris=2000, collide="none", center=False), "lamp_cage": I("caged_hanging_light", tris=4000, collide="none", center=False),
    "lamp_wall": I("industrial_wall_lamp", tris=1300, tex=256, collide="none", center=False), "lamp_security": I("security_light", tris=1500, tex=256, collide="none", center=False),
    "camera": I("security_camera_01", tris=1700, tex=256, collide="none", center=False), "lamp_street": I("street_lamp_02", tris=3000, collide="none", center=False),
    "lamp_post": I("street_lamp_01", tris=3600, collide="none"), "flood_stand": I("flood_lights", nodes=("standing_double_a_*",), tris=5000, tex=1024, collide="none"),
    "pole": I("modular_electricity_poles", nodes=("preset_01_*",), tris=6500, collide="none", tex=1024, error=0.006), "pole_b": I("modular_electricity_poles", nodes=("preset_02_*",), tris=5000, collide="none", tex=1024, error=0.006),
    "duct_round": I("modular_airduct_circular_01", nodes=("circular_triple",), tris=700, collide="none", tex=512, center=False), "duct_round_bend": I("modular_airduct_circular_01", nodes=("circular_bend_quater",), tris=500, collide="none", center=False),
    "duct_fan": I("modular_airduct_circular_01", nodes=("circular_fan",), tris=900, collide="none", center=False),
    "duct_box": I("modular_airduct_rectangular_01", nodes=("tripple_01",), tris=900, collide="none", center=False), "duct_box_bend": I("modular_airduct_rectangular_01", nodes=("bend_01",), tris=700, collide="none", center=False),
    "duct_vent": I("modular_airduct_rectangular_01", nodes=("vent_01",), tris=700, collide="none", center=False),
    **{f"pipe{i}": I("modular_industrial_pipes_01", nodes=(f"pipe0{i}",), tris=900, collide="none", center=False) for i in range(1, 9)},
    "gutter_pipe": I("modular_metal_gutter", nodes=("section",), tris=300, tex=256, collide="none", center=False),
    "crane_rails": I("overhead_crane", nodes=("rails",), tris=3000, tex=1024, collide="none", center=False, error=0.005), "crane_beam": I("overhead_crane", nodes=("crane",), tris=9000, tex=1024, collide="none", center=False, error=0.004),
    "crane_winch": I("overhead_crane", nodes=("winch",), tris=7000, tex=1024, collide="none", center=False, error=0.006),
    "shutter_window": I("rollershutter_window_01", nodes=("window_01",), tris=560, collide="none", center=False), "shutter_window_tag": I("rollershutter_window_01", nodes=("graffiti",), tris=560, collide="none", center=False, tex=1024),
    "shutter_mid": I("rollershutter_window_02", nodes=("window_02 ",), tris=560, collide="none", center=False), "shutter_mid_tag": I("rollershutter_window_02", nodes=("graffiti",), tris=560, collide="none", center=False),
    "shutter_door": I("rollershutter_door", nodes=("door",), tris=560, collide="none", center=False), "shutter_door_tag": I("rollershutter_door", nodes=("graffiti",), tris=560, collide="none", center=False, tex=1024),
    "escape_platform": I("modular_fire_escape", nodes=("platform_middle",), tris=1250, collide="none", center=False), "escape_rail": I("modular_fire_escape", nodes=("railing_middle",), tris=932, collide="none", center=False),
    "escape_stairs": I("modular_fire_escape", nodes=("stairs",), tris=2600, collide="none", center=False), "escape_ladder": I("modular_fire_escape", nodes=("ladder_bottom",), tris=632, collide="none", center=False),
    "fence_post": I("modular_chainlink_fence", nodes=("fence_post",), tris=300, collide="none", tex=512, center=False),
    "fence_panel": I("modular_chainlink_fence", nodes=("fence_double",), tris=900, collide="none", tex=512, alpha=True, center=False),
    "iron_gate": I("large_iron_gate", tris=6000, collide="none", tex=512, error=0.01),
    # Alpha-tested plants.
    "grass_a": I("grass_medium_01", nodes=("tall_a_LOD0",), tris=1200, alpha=True, small=True, collide="none"), "grass_b": I("grass_medium_01", nodes=("large_a_LOD0",), tris=1400, alpha=True, small=True, collide="none"),
    "grass_dry_a": I("grass_medium_02", nodes=("_e",), tris=1500, alpha=True, small=True, collide="none"), "grass_dry_b": I("grass_medium_02", nodes=("_d",), tris=1200, alpha=True, small=True, collide="none"),
    "nettle": I("nettle_plant", nodes=("tall_a_LOD0",), tris=1500, alpha=True, small=True, collide="none"), "weed": I("weed_plant_02", nodes=("_a_LOD0",), tris=900, alpha=True, small=True, collide="none"),
    "dandelion": I("dandelion_01", nodes=("_a_LOD0",), tris=1300, alpha=True, small=True, collide="none"), "rooibos": I("wild_rooibos_bush", nodes=("bush_a",), tris=3000, alpha=True, collide="none"),
    "bush": I("searsia_lucida", nodes=("_b_LOD0",), tris=6000, alpha=True, collide="none", tex=1024, error=0.2), "bush_tall": I("searsia_lucida", nodes=("_a_LOD0",), tris=7000, alpha=True, collide="none", tex=1024, error=0.2),
    "potted": I("potted_plant_02", tris=5000, alpha=True, collide="none", error=0.1), "planter": I("planter_box_01", tris=900, tex=256, surface="wood"),
    "branch": I("dry_branches_medium_01", nodes=("_a",), tris=700, tex=256, small=True, collide="none"),
}


def is_plant(source: str) -> bool:
    """True for sources that are plants, which let light through."""
    return source.startswith(("grass", "nettle", "weed", "dandelion", "wild", "searsia", "potted"))


def find(source: str) -> Path:
    return next(SOURCE.glob(f"*/{source}/1k/*.gltf"))


def pick(all_nodes: dict, item: Item) -> list[Part]:
    """The parts of the chosen nodes, joined by material."""
    base, chosen = item.source, []
    for name, parts in all_nodes.items():
        short = name.replace(base, "").lstrip("_") or name
        def match(p):
            return name.startswith(p[:-1]) or short.startswith(p[:-1]) if p.endswith("*") else name.endswith(p) or short == p
        if item.nodes and not any(match(p) for p in item.nodes): continue
        if any(p in short for p in item.skip): continue
        chosen += parts
    if not chosen: raise ValueError(f"no nodes for {item}")
    out = []
    for material in dict.fromkeys(p.material for p in chosen):
        same = [p for p in chosen if p.material == material]; offsets = np.cumsum([0] + [len(p.pos) for p in same])
        out.append(Part(material, *(np.concatenate([getattr(p, k) for p in same]) for k in ("pos", "nor", "uv")), np.concatenate([p.tri + o for p, o in zip(same, offsets)])))
    return out


def prop(name: str) -> dict:
    """LODs and size of one catalogue entry: {lods: [[Part]], size, min}. Cached."""
    item = PROPS[name]; cached = CACHE / f"{name}.pkl"
    stamp = repr(item)
    if cached.exists():
        saved = pickle.loads(cached.read_bytes())
        if saved["stamp"] == stamp: return saved
    parts = pick(nodes(find(item.source)), item)
    if any(item.turn):
        ax, ay, az = np.radians(item.turn)
        rx = np.array([[1, 0, 0], [0, np.cos(ax), -np.sin(ax)], [0, np.sin(ax), np.cos(ax)]]); ry = np.array([[np.cos(ay), 0, np.sin(ay)], [0, 1, 0], [-np.sin(ay), 0, np.cos(ay)]])
        rot = ry @ rx
        for p in parts: p.pos = p.pos @ rot.T; p.nor = p.nor @ rot.T
    low, high = (np.concatenate([p.pos for p in parts]).min(0), np.concatenate([p.pos for p in parts]).max(0))
    shift = np.array([(low[0] + high[0]) / 2, low[1], (low[2] + high[2]) / 2]) if item.center else (low + high) / 2 if len(item.nodes) else np.zeros(3)
    for p in parts: p.pos = p.pos - shift
    total = triangles(parts); lods = []
    for share, error in ((1, item.error), (0.35, item.error * 2.5), (0.1, item.error * 6)):
        want = min(1, item.tris * share / total)
        got = simplify({"m": parts}, want, error, item.alpha).get("m", lods[-1] if lods else parts) if want < 0.98 else parts
        if want < 0.98 and triangles(got) > item.tris * share * 1.6:
            got = simplify({"m": parts}, want, error * 2, True).get("m", got)
        lods.append(got)
    result = dict(stamp=stamp, lods=lods, min=(low - shift).tolist(), max=(high - shift).tolist())
    CACHE.mkdir(parents=True, exist_ok=True); cached.write_bytes(pickle.dumps(result))
    LOG.info("%-20s %6d -> %s  size %s", name, total, [triangles(x) for x in lods], np.round(high - low, 2).tolist())
    return result


def facade(kit: str, coarse: bool = False) -> dict[str, list[Part]]:
    """All modules of a facade kit around their own origin, flattened where the source only subdivides planes.

    `coarse` gives simpler windows, for floors that nobody sees from close by."""
    cached = CACHE / f"facade_{kit}{'_coarse' if coarse else ''}.pkl"
    if cached.exists(): return pickle.loads(cached.read_bytes())
    path = find(kit); data, _ = read(path)
    for node in data["nodes"]: node.pop("translation", None)
    local = path.with_name("local.gltf"); local.write_text(json.dumps(data))
    source = nodes(local)
    # Walls are flat grids: collapse them almost losslessly. Windows and trims lose only tiny bevels.
    walls = {k: v for k, v in source.items() if k.startswith("wall")}
    meshes = simplify(walls, 0.02, 0.0012) | simplify({k: v for k, v in source.items() if k not in walls}, 0.18 if coarse else 0.45, 0.02 if coarse else 0.004)
    CACHE.mkdir(parents=True, exist_ok=True); cached.write_bytes(pickle.dumps(meshes))
    LOG.info("%s: %d modules, %d triangles", kit, len(meshes), sum(triangles(m) for m in meshes.values()))
    return meshes


def main() -> None:
    """Fill the cache with everything the level can use."""
    for name in ("modular_factory_facade", "modular_urban_apartments_facade"): facade(name)
    for key in PROPS: prop(key)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    import level_kit  # so that pickles name this module and not __main__
    level_kit.main()
