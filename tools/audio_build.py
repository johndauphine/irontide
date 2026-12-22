"""Build every game sound into a few sprite banks under public/assets/audio.

    python tools/audio_build.py            all banks
    python tools/audio_build.py ui steps   only these banks

A bank is one MP3 or WAV with many clips plus an entry in bank.json: `clips[name] = [start, length]`, or
`[start, length, 1]` for loops. Each MP3 starts with a marker click. Decoders disagree about encoder delay, so the game
finds the marker and shifts every clip by the difference. Loops carry extra material on both sides, so the loop points
never touch encoder edges.
"""
from __future__ import annotations

import argparse
import json
import logging
import subprocess
import tempfile
import wave
from pathlib import Path

import numpy as np

import audio_guns
import audio_music
import audio_world
from audio_dsp import RATE, cut, mono, stereo
from audio_sources import write_credits

LOG = logging.getLogger("audio_build")
ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public/assets/audio"
MARKER_AT, CONTENT_AT, GAP, LOOP_PAD = 0.1, 0.3, 0.06, 0.12


def gun_clips(kind: str) -> dict[str, np.ndarray]:
    out = {}
    for name, gun in audio_guns.GUNS.items():
        if name in (("carbine", "pistol") if kind == "world" else ("rifle", "lmg") if kind == "shots" else ()):
            continue  # Soldiers never carry the first pair, the player never carries the second.
        if kind == "shots":
            out |= {f"shot.{name}.{i}": audio_guns.shot(gun, i) for i in range(5)}
        elif kind == "tails":
            out |= {f"tail.{name}.{i}": audio_guns.tail(gun, i, 1.7 if name in ("smg", "pistol") else 2.3) for i in range(3)}
        else:
            out |= {f"near.{name}.{i}": audio_guns.world_shot(gun, i) for i in range(4)}
            out |= {f"far.{name}.{i}": audio_guns.far(gun, i) for i in range(3)}
    if kind == "shots":
        out |= {f"shot.suppressed.{i}": audio_guns.suppressed(i) for i in range(4)}
    return out


#: Bank name -> (recipe, channels, kbit/s or 0 for WAV).
BANKS = {
    "shots": (lambda: gun_clips("shots"), 2, 0),
    "ui": (audio_world.interface, 1, 0),
    "tails": (lambda: gun_clips("tails"), 2, 160),
    "world": (lambda: gun_clips("world"), 1, 128),
    "handling": (audio_guns.handling_clips, 1, 128),
    "impacts": (lambda: audio_world.impacts() | audio_world.bullets() | audio_world.shells(), 1, 128),
    "steps": (lambda: audio_world.footsteps() | audio_world.foley(), 1, 128),
    "blasts": (audio_world.explosions, 2, 160),
    "voices": (audio_world.voices, 1, 112),
    "beds": (audio_music.ambience_loops, 2, 112),
    "spots": (audio_music.ambience_spots, 1, 96),
    "music": (lambda: audio_music.layers() | audio_music.stings(), 2, 128),
}


def is_loop(name: str) -> bool:
    return name.startswith(("bed.", "music."))


def assemble(clips: dict[str, np.ndarray], channels: int, marker: bool) -> tuple[np.ndarray, dict[str, list[float]]]:
    """Lay the clips out on one timeline, with silence between them."""
    parts, table, at = [], {}, 0
    if marker:
        head = np.zeros((int(CONTENT_AT * RATE), channels))
        t = np.arange(int(.002 * RATE)) / RATE
        head[int(MARKER_AT * RATE):int(MARKER_AT * RATE) + len(t)] = (np.sin(2 * np.pi * 2000 * t) * np.hanning(len(t)))[:, None] * .9
        parts.append(head)
        at = len(head)
    silence = np.zeros((int(GAP * RATE), channels))
    for name, clip in clips.items():
        clip = stereo(clip) if channels == 2 else mono(clip)
        if not np.isfinite(clip).all() or np.abs(clip).max() < 1e-3:
            raise ValueError(f"{name} is broken or silent")
        pad = int(LOOP_PAD * RATE) if is_loop(name) else 0
        body = np.concatenate([clip[-pad:], clip, clip[:pad]]) if pad else clip
        table[name] = [round((at + pad) / RATE, 6), round(len(clip) / RATE, 6)] + ([1] if pad else [])
        parts += [body, silence]
        at += len(body) + len(silence)
    return np.concatenate(parts), table


def write_wav(path: Path, x: np.ndarray) -> None:
    dither = (np.random.default_rng(0).random(x.shape) - np.random.default_rng(1).random(x.shape))
    data = np.clip(np.round(x * 32767 + dither * .5), -32768, 32767).astype("<i2")
    with wave.open(str(path), "wb") as f:
        f.setnchannels(x.shape[1])
        f.setsampwidth(2)
        f.setframerate(RATE)
        f.writeframes(data.tobytes())


def build(name: str) -> dict:
    recipe, channels, rate = BANKS[name]
    audio, table = assemble(recipe(), channels, marker=rate > 0)
    target = OUT / f"{name}.{'mp3' if rate else 'wav'}"
    if rate:
        # MP3 can overshoot on hot transients. One decibel of headroom prevents clipping in 16-bit decoders.
        with tempfile.TemporaryDirectory() as folder:
            source = Path(folder) / "bank.wav"
            write_wav(source, audio * .89)
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(source), "-c:a", "libmp3lame", "-b:a", f"{rate}k",
                            "-compression_level", "0", "-map_metadata", "-1", str(target)], check=True)
    else:
        write_wav(target, audio * .89)
    LOG.info("%s: %d clips, %.1f s, %.2f MB", target.name, len(table), len(audio) / RATE, target.stat().st_size / 1e6)
    return {"file": target.name, "marker": MARKER_AT if rate else 0, "clips": table}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("banks", nargs="*", help="banks to rebuild, all when empty")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    OUT.mkdir(parents=True, exist_ok=True)
    index = OUT / "bank.json"
    table = json.loads(index.read_text()) if index.exists() and args.banks else {}
    for name in args.banks or BANKS:
        table[name] = build(name)
    index.write_text(json.dumps(table, separators=(",", ":")))
    if not args.banks:
        write_credits(ROOT / "docs/credits/audio.md")


if __name__ == "__main__":
    main()
