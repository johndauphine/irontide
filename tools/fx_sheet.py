"""Step effects through time in the real renderer and lay the pictures out as one sheet per effect.

    python3 tools/fx_sheet.py concrete metal explosion --times 30,80,200,500,1200

Each effect is played on a small test set (a wall and a floor) far from the level. Names: any surface
of the contract, or muzzle, flash, tracer, casing, explosion, blood, smoke, fire, wisp.
"""
from __future__ import annotations

import argparse
import json
import logging
import sys
from pathlib import Path

from PIL import Image, ImageDraw

import capture

LOG = logging.getLogger("fx_sheet")
#: Per effect: camera position and target relative to the set, effect position, normal.
WALL = ([1.55, 1.55, 1.75], [0.05, 1.36, 0.2], [0, 1.4, 0.0], [0, 0, 1])
FLOOR = ([0.9, 1.1, 3.4], [0, 0.32, 1.6], [0, 0, 1.6], [0, 1, 0])
VIEWS = {
    "dirt": FLOOR, "water": FLOOR, "asphalt": FLOOR,
    "explosion": ([2.0, 1.7, 15.0], [0, 2.0, 0], [0, 0.1, 2.5], [0, 1, 0]),
    "smoke": ([3.0, 1.7, 15.0], [0, 1.8, 0], [0, 0.1, 2.5], [0, 1, 0]),
    "fire": ([0.8, 1.6, 5.4], [0, 1.1, 1.6], [0, 0.85, 1.6], [0, 1, 0]),
    "blood": ([1.5, 1.6, 3.2], [0, 1.3, 0.9], [0, 1.35, 1.0], [-0.3, 0, -1]),
    "flash": ([1.1, 1.5, 3.3], [0, 1.4, 1.6], [0, 1.4, 1.6], [0.8, 0, 0.6]),
    "tracer": ([0.4, 1.6, 12.0], [0, 1.4, 0], [0.7, 1.4, 11.0], [-0.05, 0, -1]),
    "casing": ([1.0, 0.55, 2.7], [0.35, 0.2, 1.2], [-0.3, 0.8, 1.5], [0.3, 0.5, -0.1]),
    "wisp": ([0.1, 1.55, 2.3], [0, 1.45, 1.6], [0, 1.4, 1.6], [0, 1, 0]),
}
SCRIPT = """
const T = game.THREE, { scene, physics, fx } = game.ctx;
const origin = new T.Vector3(...CONFIG.origin);
const box = (w, h, d, x, y, z, color) => {
  const mesh = new T.Mesh(new T.BoxGeometry(w, h, d), new T.MeshStandardMaterial({ color, roughness: 0.9 }));
  mesh.position.set(x, y, z).add(origin); mesh.castShadow = mesh.receiveShadow = true;
  scene.add(mesh); mesh.updateMatrixWorld(true); physics?.addStatic?.(mesh, 'concrete');
};
box(40, 0.2, 40, 0, -0.1, 0, 0x6f6a62); box(5, 3, 0.3, 0, 1.5, -0.15, 0x5f564c); box(9, 5, 0.3, 8, 2.5, -9, 0x77706a);
for (const { name, view } of CONFIG.shots) {
  const [from, to, at, normal] = view.map((v) => new T.Vector3(...v));
  game.freeCamera({ position: from.add(origin).toArray(), target: to.add(origin).toArray(), fov: CONFIG.fov, hideViewmodel: !name.startsWith('muzzle') });
  fx.clear(); fx.atmosphere.emitters.length = 0;
  game.step(20); game.render(); game.render();
  fx.debug(name, name === 'muzzle' ? new T.Vector3(0.10, -0.075, -0.62) : at.add(origin), name === 'muzzle' ? new T.Vector3(0, 0.0, -1) : normal.normalize());
  let now = 0;
  for (const time of CONFIG.times) {
    const frames = Math.max(1, Math.round((time - now) * 0.06));
    game.step(frames); now += frames / 0.06;
    // Lights age while pictures are drawn, which the harness only does here.
    for (let i = 0; i < 2; i += 1) game.ctx.render?.lights?.update(frames / 120, game.ctx.camera);
    game.render(); await shot(name + '_' + String(time).padStart(5, '0'));
  }
}
return JSON.stringify({ calls: game.ctx.render?.info?.().calls, live: fx.pool.count });
"""


def main() -> int:
    """Capture the effects and build the sheets."""
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("names", nargs="+")
    parser.add_argument("--times", default="30,80,200,500,1200", help="milliseconds after the start")
    parser.add_argument("--out", default="/tmp/fx/shots")
    parser.add_argument("--size", default="800x450")
    parser.add_argument("--fov", type=float, default=50)
    parser.add_argument("--origin", default="0,0,0", help="where the test set stands")
    parser.add_argument("--server", default=capture.SERVER, help="a dev server that watches files shows your latest edits")
    parser.add_argument("--only", default="render,physics,fx", help="systems to load; add world to test with level lighting")
    parser.add_argument("--columns", type=int, default=3)
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    times = [int(t) for t in args.times.split(",")]
    config = {"times": times, "fov": args.fov, "origin": [float(v) for v in args.origin.split(",")],
              "shots": [{"name": n, "view": VIEWS.get(n, WALL)} for n in args.names]}
    script = out / f"{'_'.join(args.names)[:60]}.js"
    script.write_text(f"const CONFIG = {json.dumps(config)};{SCRIPT}")
    capture.SERVER = args.server
    sys.argv = ["capture", "--script", str(script), "--params", f"only={args.only}", "--size", args.size, "--out", str(out), "--timeout", "180"]
    code = capture.main()
    for name in args.names:
        pictures = [(t, out / f"{name}_{t:05d}.jpg") for t in times]
        pictures = [(t, Image.open(p)) for t, p in pictures if p.exists()]
        if not pictures:
            continue
        w, h = pictures[0][1].size
        rows = -(-len(pictures) // args.columns)
        sheet = Image.new("RGB", (w * args.columns, h * rows))
        for i, (t, picture) in enumerate(pictures):
            ImageDraw.Draw(picture).text((8, 8), f"{name} {t} ms", fill="white")
            sheet.paste(picture, (i % args.columns * w, i // args.columns * h))
        sheet.save(out / f"sheet_{name}.jpg", quality=88)
        LOG.info("sheet %s", out / f"sheet_{name}.jpg")
    return code


if __name__ == "__main__":
    raise SystemExit(main())
