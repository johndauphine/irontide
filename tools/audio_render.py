"""Render the real audio system offline in headless Chromium and measure the result.

    python tools/audio_render.py firefight            one scene (see SCENES), writes /tmp/audio/render/<scene>.wav
    python tools/audio_render.py all --plots

The game's AudioSystem runs on an OfflineAudioContext with a small stand-in for the other systems. The context is
suspended 60 times per second of sound, and each time one game frame is simulated.
"""
from __future__ import annotations

import argparse
import asyncio
import base64
import functools
import http.server
import logging
import re
import subprocess
import threading
from pathlib import Path

import numpy as np
from playwright.async_api import async_playwright

from audio_build import ROOT, write_wav
from audio_dsp import RATE, load, peak, spectrum

LOG = logging.getLogger("audio_render")
OUT = Path("/tmp/audio/render")
CHROME = "/opt/pw-browsers/chromium"  # The same browser as tools/capture.py.

#: Scene name -> (seconds, room, JavaScript). `at(seconds, fn)` schedules, `S` holds the helpers below.
SCENES = {
    "carbine_auto": (5, "yard", "S.burst('carbine', 0.5, 30, 770, 30);"),
    "carbine_hall": (4, "hall", "S.burst('carbine', 0.5, 6, 770, 30);"),
    "guns": (12, "yard", "S.burst('carbine',0.5,1,770,30);S.burst('smg',2.5,1,860,30);S.burst('pistol',4.5,1,430,17);S.burst('shotgun',6.5,1,74,7);S.burst('marksman',9,1,52,5);"),
    "reload": (9, "street", """S.reload('carbine',0.3,2.1,[[0,'start'],[.1,'magout'],[.53,'magin'],[.77,'charge'],[.94,'end']]);
        S.reload('pistol',2.8,1.6,[[0,'start'],[.14,'magout'],[.6,'magin'],[.77,'charge'],[.94,'end']]);
        S.reload('shotgun',4.8,1.6,[[.1,'magin'],[.5,'magin'],[.8,'pumpback'],[.95,'pumpforward']]);S.reload('marksman',6.8,1.6,[[.2,'boltback'],[.55,'boltforward']]);"""),
    "enemies": (9, "yard", "S.enemy('rifleman',0.5,6,12,600);S.enemy('rusher',2,8,25,800);S.enemy('marksman',4,1,45,60);S.enemy('heavy',5.2,9,70,480);"),
    "steps": (6, "yard", "S.walk(0.3,2.4,'concrete',6);S.walk(3,2.4,'metal',4);"),
    "blast": (8, "yard", "S.explode(0.5,6);S.explode(5,45);"),
    "quiet": (20, "yard", "audio.setMusic(0.25);"),
    "music": (20, "yard", "at(0,()=>audio.setMusic(0.2));at(6,()=>audio.setMusic(0.5));at(12,()=>audio.setMusic(1));"),
    "bank_ui": (4, "yard", "S.emit(.3,'enemy:hit',{source:'player',enemy:null});S.emit(1,'enemy:hit',{source:'player',headshot:true,enemy:null});S.emit(1.6,'enemy:killed',{source:'player',enemy:null});at(2.4,()=>audio.play('ui.click'));at(2.9,()=>audio.play('ui.start'));"),
    "firefight": (20, "yard", """audio.setMusic(0.8);S.emit(.2,'mode:wave',{wave:1});
        for(let k=0;k<6;k++){S.burst('carbine',2+k*3.4,4+k%3*3,770,30-k*3);}
        for(let k=0;k<14;k++){S.enemy(['rifleman','rusher','heavy','breacher'][k%4],2.6+k*1.45,3+k%4,10+(k*13)%45,600);}
        S.walk(1,20,'concrete',4.5);S.explode(9,14);S.explode(17,38);
        for(let k=0;k<5;k++)S.emit(5+k*3.4,'enemy:killed',{source:'player',enemy:{position:S.v(5,0,-14),alive:false,health:0}});
        for(const [t,k,x,z] of [[3.4,'contact',-8,-12],[7.2,'grenade',10,-15],[12,'contact',-14,-16],[16.4,'down',4,-20]])S.emit(t,'enemy:bark',{kind:k,enemy:{position:S.v(x,0,z)}});S.emit(15,'player:damaged',{amount:22,health:60});
        S.reload('carbine',13.6,2.1,[[0,'start'],[.1,'magout'],[.53,'magin'],[.77,'charge'],[.94,'end']]);"""),
    "crowd": (6, "street", "for(let k=0;k<40;k++)S.enemy(['rifleman','rusher','heavy'][k%3],0.5+k*0.1,4,8+(k*7)%40,700);S.burst('smg',1,30,860,30);S.explode(3,9);"),
}

DRIVER = r"""
async ({ scene, seconds, room, seed, only, without }) => {
  // Same random numbers in every run, so that two versions can be compared.
  let s = seed; Math.random = () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const { EventBus } = await import('/src/core/events.js');
  const { default: AudioSystem } = await import('/src/audio/AudioSystem.js');
  const THREE = await import('three');
  const rate = 44100, lead = 0.25;
  const context = new OfflineAudioContext(2, Math.ceil((seconds + lead) * rate), rate);
  const sizes = { yard: [28, 45], street: [11, 45], alley: [3, 45], hall: [15, 9] }[room];
  const get = async (p) => { const r = await fetch('/public/assets/' + p); if (!r.ok) throw new Error(p); return r; };
  const camera = new THREE.PerspectiveCamera(); camera.position.set(0, 1.7, 0); camera.updateMatrixWorld();
  const ctx = { audioContext: context, events: new EventBus(), camera, engine: { timeScale: 1, paused: false }, fx: {},
    player: { alive: true, health: 100, maxHealth: 100 }, weapons: { current: { id: 'carbine' } }, enemies: { list: [] },
    settings: { get: (k) => ({ masterVolume: 1, effectsVolume: 1, musicVolume: 0.5 })[k] },
    assets: { json: async (p) => (await get(p)).json(), buffer: async (p) => (await get(p)).arrayBuffer() },
    physics: { raycast: (o, d, max) => { const distance = d.y > 0.8 ? sizes[1] : sizes[0]; return distance < max && !(max < 40 && max > 1.3) ? { distance, surface: 'concrete', kind: 'static' } : max <= 1.3 ? { distance: 0.4, surface: 'concrete', kind: 'static' } : null; } } };
  const audio = new AudioSystem(ctx); await audio.init(); await audio.loading;
  // A stem keeps every other part of the mix, such as ducking, and only leaves clips out.
  if (only || without) { const pick = audio.bank.pick.bind(audio.bank), keep = new RegExp('^(' + (only ?? without) + ')'); audio.bank.pick = (group, index) => { const clip = pick(group, index); return keep.test(group) === Boolean(only) ? clip : null; }; }
  const queue = []; const at = (time, fn) => queue.push({ time: time + lead, fn });
  let most = 0, frameWorst = 0;
  const v = (x, y, z) => new THREE.Vector3(x, y, z);
  const S = { v, emit: (t, name, e) => at(t, () => ctx.events.emit(name, e)),
    burst(id, t, n, rpm, ammo) { for (let i = 0; i < n; i++) at(t + i * 60 / rpm, () => { const w = { id, ammo: Math.max(0, ammo - i - 1), definition: { magazine: { carbine: 30, smg: 30, pistol: 17, shotgun: 7, marksman: 5 }[id] } };
      ctx.weapons.current = w; ctx.events.emit('weapon:fired', { weapon: w, hits: [{ point: v(1 + i * 0.05, 1.5, -22), distance: 22, surface: ['concrete', 'metal', 'dirt'][i % 3], kind: 'static' }] });
      setTimeout(() => {}, 0); }); for (let i = 0; i < n; i++) at(t + i * 60 / rpm + 0.55, () => ctx.events.emit('fx:casing', { position: v(0.8, 0, 0.2), surface: 'concrete' })); },
    reload(id, t, length, events) { for (const [k, phase] of events) S.emit(t + k * length, 'weapon:reload', { weapon: { id }, phase, action: 'reload' }); },
    enemy(type, t, n, distance, rpm) { const a = distance * 1.7, p = v(Math.sin(a) * distance, 1.5, -Math.cos(a) * distance); for (let i = 0; i < n; i++) at(t + i * 60 / rpm, () => {
      const target = v((i % 3 - 1) * 1.6, 1.4 + i % 2, 0), direction = target.clone().sub(p).normalize(); ctx.events.emit('enemy:fired', { enemy: { type }, origin: p, direction, end: p.clone().addScaledVector(direction, distance + 8) }); }); },
    walk(t, length, surface, speed) { const gap = 1 / Math.min(3.6, 1.15 + speed * 0.32); for (let i = 0; i * gap < length; i++) S.emit(t + i * gap, 'player:step', { surface, speed, foot: i % 2 ? 'left' : 'right' }); },
    explode(t, distance) { S.emit(t, 'explosion', { position: v(distance * 0.5, 0.3, -distance * 0.87), radius: 6 }); } };
  new Function('S', 'at', 'audio', 'ctx', scene)(S, at, audio, ctx);
  queue.sort((a, b) => a.time - b.time);
  const step = 1 / 60;
  const tick = () => { const now = context.currentTime, t0 = performance.now(); while (queue.length && queue[0].time <= now + 1e-6) queue.shift().fn(); audio.update(step); most = Math.max(most, audio.voices.active); frameWorst = Math.max(frameWorst, performance.now() - t0); };
  const frames = Math.floor((seconds + lead) / step) - 1;
  let turn = 0;
  const arm = () => { turn += 1; if (turn < frames) context.suspend(turn * step).then(() => { tick(); arm(); context.resume(); }); };
  tick(); arm();
  const began = performance.now(), result = await context.startRendering(), spent = performance.now() - began;
  const from = Math.floor(lead * rate), n = result.length - from, pcm = new Float32Array(n * 2), L = result.getChannelData(0), R = result.getChannelData(1);
  for (let i = 0; i < n; i++) { pcm[2 * i] = L[from + i]; pcm[2 * i + 1] = R[from + i]; }
  const bytes = new Uint8Array(pcm.buffer); let text = ''; for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return { pcm: btoa(text), info: { ...audio.info(), most, frameWorst: +frameWorst.toFixed(2), load: +(spent / 1000 / seconds).toFixed(3) } };
}"""


def loudness(path: Path) -> dict[str, float]:
    """Integrated, short-term maximum and true peak from ffmpeg's ebur128."""
    text = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(path), "-af", "ebur128=peak=true", "-f", "null", "-"],
                          capture_output=True, text=True).stderr
    summary = text[text.rindex("Summary:"):]
    momentary = [float(v) for v in re.findall(r" M:\s*(-?[\d.]+)", text)]
    return {"I": float(re.search(r"I:\s+(-?[\d.]+)", summary)[1]), "LRA": float(re.search(r"LRA:\s+(-?[\d.]+)", summary)[1]),
            "Mmax": max(momentary, default=-99.0), "TP": float(re.search(r"Peak:\s+(-?[\d.inf]+)", summary)[1])}


def plot(path: Path) -> None:
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    x = load(path)
    fig, (a, b) = plt.subplots(2, 1, figsize=(16, 7), gridspec_kw={"height_ratios": [1, 2]}, sharex=True)
    t = np.arange(len(x)) / RATE
    a.plot(t, x[:, 0], lw=.4)
    a.set_ylim(-1, 1)
    a.set_title(path.stem)
    b.specgram(x[:, 0] + 1e-9, NFFT=1024, Fs=RATE, noverlap=768, vmin=-130, vmax=-30)
    b.set_ylim(0, 14000)
    plt.tight_layout()
    plt.savefig(path.with_suffix(".png"), dpi=55)
    plt.close()


def audible(stem: np.ndarray, rest: np.ndarray, frame: int = 2205) -> dict[str, float]:
    """How much of a stem survives the mix. A 50 ms frame counts as heard when two third-octave bands of the stem
    come within 4 dB of everything else, which is roughly where masking ends."""
    edges = 100 * 2 ** (np.arange(22) / 3)
    freq = np.fft.rfftfreq(frame, 1 / RATE)
    masks = [(freq >= a) & (freq < b) for a, b in zip(edges[:-1], edges[1:])]
    count = min(len(stem), len(rest)) // frame

    def bands(x: np.ndarray) -> np.ndarray:
        power = np.abs(np.fft.rfft(x[:count * frame].mean(axis=1).reshape(count, frame) * np.hanning(frame), axis=1)) ** 2
        return np.stack([power[:, m].sum(axis=1) for m in masks], axis=1) + 1e-9

    a, b = bands(stem), bands(rest)
    level = a.sum(axis=1)
    active = level > level.max() * 10 ** -2  # frames where the stem really sounds
    heard = (10 * np.log10(a / b) > -4).sum(axis=1) >= 2
    return {"heard": float(heard[active].mean()), "below_mix_db": float(10 * np.log10(b.sum(axis=1)[active].mean() / level[active].mean()))}


PAGE = b"""<!doctype html><script type="importmap">{"imports":{"three":"/node_modules/three/build/three.module.js","three/addons/":"/node_modules/three/examples/jsm/"}}</script>"""


class Files(http.server.SimpleHTTPRequestHandler):
    """Serves the repository as it is on disk. The Vite server caches modules for the whole session."""

    def do_GET(self):  # noqa: N802, name fixed by the base class
        if self.path != "/":
            super().do_GET()
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/html")
        self.end_headers()
        self.wfile.write(PAGE)

    def log_message(self, *_):
        """Keep the output to measurements."""


def serve() -> str:
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Files, directory=str(ROOT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{server.server_port}/"


async def render(page, name: str, seed: int, **stem: str) -> tuple[np.ndarray, dict]:
    seconds, room, scene = SCENES[name]
    result = await page.evaluate(DRIVER, {"scene": scene, "seconds": seconds, "room": room, "seed": seed, **stem})
    return np.frombuffer(base64.b64decode(result["pcm"]), np.float32).reshape(-1, 2).astype(float), result["info"]


async def run(names: list[str], plots: bool, seed: int, stems: list[str]) -> None:
    address = serve()
    OUT.mkdir(parents=True, exist_ok=True)
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROME, args=["--autoplay-policy=no-user-gesture-required"])
        for name in names:
            page = await browser.new_page()
            page.on("console", lambda m: LOG.warning("page: %s", m.text[:300]) if m.type in ("warning", "error") else None)
            await page.goto(address)
            x, info = await render(page, name, seed)
            path = OUT / f"{name}.wav"
            write_wav(path, x)
            m = loudness(path)
            flat = int((np.abs(x) > .945).any(axis=1).sum())
            LOG.info("%-13s I %6.1f LUFS  Mmax %6.1f  TP %5.1f dB  LRA %4.1f  peak %.3f  on-ceiling %d smp  bands %s\n              %s", name, m["I"], m["Mmax"], m["TP"],
                     m["LRA"], peak(x), flat, " ".join(f"{v:.0f}" for v in spectrum(x)), info)
            for stem in stems:
                part, _ = await render(page, name, seed, only=stem)
                rest, _ = await render(page, name, seed, without=stem)
                LOG.info("  stem %-10s heard in %.0f%% of its frames, rest of the mix is %.1f dB louder", stem, *(lambda r: (r["heard"] * 100, r["below_mix_db"]))(audible(part, rest)))
            if plots:
                plot(path)
            await page.close()
        await browser.close()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("scenes", nargs="+", help=f"all or any of {', '.join(SCENES)}")
    parser.add_argument("--plots", action="store_true", help="also save spectrogram pictures")
    parser.add_argument("--stems", nargs="*", default=[], help="group prefixes to test for masking, such as step shout")
    parser.add_argument("--seed", type=int, default=1)
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    asyncio.run(run(list(SCENES) if args.scenes == ["all"] else args.scenes, args.plots, args.seed, args.stems))


if __name__ == "__main__":
    main()
