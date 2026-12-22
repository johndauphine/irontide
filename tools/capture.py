"""Take deterministic pictures of the game in headless Chromium.

The page runs in harness mode, so its frame loop is stopped and only the frames you ask
for are simulated and drawn. The software renderer is slow, which makes this important.

Examples:
    python tools/capture.py --views courtyard,alley                    # named views from the level
    python tools/capture.py --script /tmp/me/ads.js --params "only=ui,render,weapons"

A script is the body of an async JavaScript function with these names in scope:
    game          window.__game: ctx, step(frames, dt), render(), freeCamera(view), logs()
    shot(name)    draw one frame and save the canvas as <out>/<name>.jpg
    hud(name)     the same, but a full page screenshot that includes the HTML HUD
Pages in a sandbox folder work too: --page sandbox/fx.html (it must set window.__game).

Only two captures run at once across all callers. Extra ones wait for a slot.
"""
from __future__ import annotations

import argparse
import asyncio
import base64
import fcntl
import logging
import subprocess
import time
import urllib.request
from pathlib import Path

from playwright.async_api import async_playwright

LOG = logging.getLogger("capture")
ROOT = Path(__file__).resolve().parent.parent
SERVER = "http://127.0.0.1:5173"
SLOTS = 2
CHROME_ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"]


def ensure_server() -> None:
    """Start the Vite dev server if nothing answers on its port."""
    with open("/tmp/irontide_server.lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        for attempt in range(40):
            try:
                urllib.request.urlopen(SERVER, timeout=2).close()
                return
            except OSError:
                if attempt == 0:
                    LOG.info("starting the dev server")
                    with open("/tmp/irontide_server.log", "a") as output:
                        subprocess.Popen(["npx", "vite"], cwd=ROOT, stdout=output,
                                         stderr=output, start_new_session=True)
                time.sleep(0.5)
    raise RuntimeError("the dev server did not start; see /tmp/irontide_server.log")


def acquire_slot():
    """Wait for one of the capture slots. Keep the returned file open while capturing."""
    while True:
        for index in range(SLOTS):
            handle = open(f"/tmp/irontide_capture_{index}.lock", "w")
            try:
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
                return handle
            except BlockingIOError:
                handle.close()
        time.sleep(0.5)


def views_script(names: list[str]) -> str:
    """Script that photographs named views from the level data."""
    return f"""
      for (const name of {names!r}) {{
        const view = game.ctx.world.views[name];
        if (!view) throw new Error('no view named ' + name);
        game.freeCamera(view); game.step(2); await shot(name);
      }}"""


async def run(args: argparse.Namespace, script: str) -> int:
    """Open the page, run the script and report the errors logged by the page."""
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    width, height = (int(v) for v in args.size.split("x"))
    problems: list[str] = []
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=args.chrome, args=CHROME_ARGS)
        page = await browser.new_page(viewport={"width": width, "height": height})
        page.on("pageerror", lambda e: problems.append(f"pageerror: {e}"))
        page.on("console", lambda m: m.type in ("error", "warning") and problems.append(f"{m.type}: {m.text[:500]}"))

        async def save(name: str, data: str) -> None:
            (out / f"{name}.jpg").write_bytes(base64.b64decode(data.split(",", 1)[1]))
            LOG.info("saved %s", out / f"{name}.jpg")

        async def screenshot(name: str) -> None:
            await page.screenshot(path=out / f"{name}.jpg", type="jpeg", quality=92)
            LOG.info("saved %s", out / f"{name}.jpg")

        await page.expose_function("__save", save)
        await page.expose_function("__screenshot", screenshot)
        await page.goto(f"{SERVER}/{args.page}?harness=1&quality={args.quality}&{args.params}")
        await page.wait_for_function("window.__game?.ready", timeout=args.timeout * 1000)
        started = time.monotonic()
        result = await page.evaluate("""async (body) => {
            const game = window.__game;
            const canvas = document.querySelector('canvas');
            const shot = async (name) => { game.render(); await __save(name, canvas.toDataURL('image/jpeg', 0.93)); };
            const hud = async (name) => { game.render(); await __screenshot(name); };
            const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
            return await new AsyncFunction('game', 'shot', 'hud', body)(game, shot, hud);
        }""", script)
        LOG.info("script finished in %.1f s, returned %s", time.monotonic() - started, result)
        await browser.close()
    for problem in dict.fromkeys(problems):
        LOG.warning(problem)
    return 1 if any(p.startswith(("pageerror", "error")) for p in problems) else 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--views", help="comma-separated names of level views")
    parser.add_argument("--script", help="path of a JavaScript file to run")
    parser.add_argument("--page", default="", help="page to open, default index.html")
    parser.add_argument("--params", default="", help="extra URL parameters, such as only=render,world")
    parser.add_argument("--quality", default="high")
    parser.add_argument("--size", default="1280x720")
    parser.add_argument("--out", default=str(ROOT / "shots"))
    parser.add_argument("--timeout", type=int, default=100, help="seconds to wait for the page to load")
    parser.add_argument("--chrome", default="/opt/pw-browsers/chromium", help="Chromium executable")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    script = Path(args.script).read_text() if args.script else views_script((args.views or "").split(","))
    slot = acquire_slot()
    try:
        ensure_server()
        return asyncio.run(run(args, script))
    finally:
        slot.close()


if __name__ == "__main__":
    raise SystemExit(main())
