"""Take the gun movement of an animator's reload and draw into src/weapons/takes.js.

    python tools/weapons_takes.py --source scene.gltf

Source: "FPS AK-74m animations" by Cransh, CC BY 4.0. Its magazine rocks into the gun and ours slides straight up a well,
so only the movement of the gun is used. `WARPS` moves the moments of the source, such as the magazine leaving, to the
moments in clips.js. `LIFT` adds the pose that shows the magazine well to the player.
"""
from __future__ import annotations

import argparse
import logging
import sys
from pathlib import Path

import numpy as np
from scipy.spatial.transform import Rotation

sys.path.insert(0, str(Path(__file__).resolve().parent))
from weapons_handarm import Gltf  # noqa: E402

LOG = logging.getLogger("weapons_takes")
OUT = Path(__file__).resolve().parent.parent / "src/weapons/takes.js"
SCALE = 0.36                                   # Source units to metres at the hand size of the game.
TURN = np.diag([-1.0, 1.0, -1.0])              # The source looks along +z.
#: name: (source clip, source moments, moments in the game, number of keys, share of LIFT)
WARPS = {
    "reload": ("AK_Reload", (0, 0.12, 0.437, 0.500, 0.735, 0.79, 0.95, 1), (0, 0.045, 0.215, 0.275, 0.745, 0.79, 0.95, 1), 34, 1.0),
    "reloadEmpty": ("AK_Reload_full", (0, 0.09, 0.335, 0.367, 0.56, 0.60, 0.74, 0.767, 0.80, 0.95, 1), (0, 0.035, 0.105, 0.135, 0.592, 0.63, 0.735, 0.760, 0.80, 0.95, 1), 40, 1.0),
    "draw": ("AK_Draw", (0, 1), (0, 1), 14, 0.0),
}
LIFT = np.array([-0.072, 0.040, 0.030, 9.0, 9.0, -4.0])   # x, y, z in metres and pitch, yaw, roll in degrees.


class Take:
    """Samples world transforms of a node in one clip."""

    def __init__(self, gltf: Gltf, name: str):
        self.nodes = gltf.doc["nodes"]; self.parent = {c: i for i, n in enumerate(self.nodes) for c in n.get("children", [])}
        clip = next(a for a in gltf.doc["animations"] if a["name"].endswith("|" + name)); self.tracks = {}
        for channel in clip["channels"]:
            s = clip["samplers"][channel["sampler"]]
            self.tracks[channel["target"]["node"], channel["target"]["path"]] = gltf.accessor(s["input"]).ravel().astype(float), gltf.accessor(s["output"]).astype(float)
        self.length = max(t[-1] for t, _ in self.tracks.values())

    def value(self, node: int, path: str, default, time: float):
        if (node, path) not in self.tracks:
            return np.array(self.nodes[node].get(path, default), float)
        times, values = self.tracks[node, path]; k = int(np.clip(np.searchsorted(times, time) - 1, 0, max(len(times) - 2, 0)))
        if len(times) == 1:
            return values[0]
        f = np.clip((time - times[k]) / (times[k + 1] - times[k]), 0, 1); a, b = values[k], values[k + 1]
        return a * (1 - f) + (-b if path == "rotation" and a @ b < 0 else b) * f

    def world(self, name: str, share: float):
        node = next(i for i, n in enumerate(self.nodes) if n.get("name") == name); out = np.eye(4)
        while node is not None:
            if "matrix" in self.nodes[node]:
                m = np.array(self.nodes[node]["matrix"], float).reshape(4, 4).T
            else:
                m = np.eye(4); t = share * self.length
                m[:3, :3] = Rotation.from_quat(self.value(node, "rotation", (0, 0, 0, 1), t)).as_matrix() * self.value(node, "scale", (1, 1, 1), t); m[:3, 3] = self.value(node, "translation", (0, 0, 0), t)
            out = m @ out; node = self.parent.get(node)
        return out[:3, :3] / np.linalg.norm(out[:3, :3], axis=0), out[:3, 3]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--source", type=Path, required=True); args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    gltf = Gltf(args.source); r0, p0 = Take(gltf, "AK_Idle").world("PBody_058", 0)
    lines = []
    for name, (clip, source, game, count, share) in WARPS.items():
        take = Take(gltf, clip); times = np.unique(np.concatenate([np.linspace(0, 1, count), game]).round(3)); keys = []
        for t in times[np.concatenate([[True], np.diff(times) > 0.006])]:
            r, p = take.world("PBody_058", np.interp(t, game, source)); d = TURN @ r @ r0.T @ TURN
            yaw, pitch, roll = Rotation.from_matrix(d).as_euler("YXZ", degrees=True); s = lambda a, b: (lambda x: x * x * (3 - 2 * x))(np.clip((t - a) / (b - a), 0, 1))  # noqa: E731
            key = np.concatenate([TURN @ (p - p0) * SCALE, [pitch, yaw, roll]]) + LIFT * share * s(0.03, 0.20) * (1 - s(0.78, 0.95))
            keys.append(f"[{t:.3f}, {key[0]:.4f}, {key[1]:.4f}, {key[2]:.4f}, {key[3]:.1f}, {key[4]:.1f}, {key[5]:.1f}]")
        lines.append(f"  {name}: [\n    " + ",\n    ".join(", ".join(keys[i:i + 5]) for i in range(0, len(keys), 5)) + ",\n  ],")
        LOG.info("%s: %d keys from %.2f s", name, len(keys), take.length)
    OUT.write_text("/**\n * Gun movement of an animator, as [time, x, y, z, pitch, yaw, roll] keys for clips.js. Written by tools/weapons_takes.py.\n * Source: \"FPS AK-74m animations\" by Cransh, CC BY 4.0 (docs/credits/weapons.md).\n */\nexport const TAKES = {\n" + "\n".join(lines) + "\n};\n")


if __name__ == "__main__":
    main()
