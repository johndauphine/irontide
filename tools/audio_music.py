"""Generated music layers, stings and prepared ambience loops.

All layers share one tempo and one length grid, so the runtime can start them together and only move their volume.
Percussion uses real metal and wood recordings, the rest is synthesis.
"""
from __future__ import annotations

import numpy as np
from scipy import signal

from audio_dsp import (RATE, bandpass, compress, cut, db, decay, denoise, drive, eq, fade, highpass, limit, lowpass, make_loop, mix, mono,
                       noise, pitch, stereo, sweep, to_peak, to_rms, width)
from audio_guns import _air
from audio_sources import oga
from audio_world import FALL, METAL, _first, slap, thud

Clips = dict[str, np.ndarray]
BPM = 100.0
BEAT = 60 / BPM
BAR = 4 * BEAT
BARS = 8
LENGTH = BARS * BAR  # 19.2 s
note = lambda n: 440 * 2 ** ((n - 69) / 12)


def _saws(freq: float, seconds: float, voices: int = 7, spread: float = .009, seed: int = 0) -> np.ndarray:
    """Detuned stack of band-limited saw wavetables, stereo."""
    rng, t = np.random.default_rng(seed), np.arange(int(seconds * RATE)) / RATE
    out = np.zeros((len(t), 2))
    for k in range(voices):
        f, pan = freq * (1 + spread * (k / (voices - 1) - .5) * 2), rng.uniform(.1, .9)
        turn = np.linspace(0, 2 * np.pi, 2048, endpoint=False)
        table = sum(np.sin(h * turn + rng.uniform(0, 6.28)) / h for h in range(1, min(24, int(9000 / f))))
        out += table[(((f * t + rng.random()) % 1) * 2048).astype(int)][:, None] * [np.sqrt(1 - pan), np.sqrt(pan)]
    return out / voices


def _wrap(x: np.ndarray, seconds: float = LENGTH) -> np.ndarray:
    """Fold everything that rings past the end back onto the start, which makes a seamless loop."""
    n = int(round(seconds * RATE))
    out = np.zeros((n, 2))
    x = stereo(x)
    for start in range(0, len(x), n):
        part = x[start:start + n]
        out[:len(part)] += part
    return out


def _place(events, seconds: float = LENGTH + 4) -> np.ndarray:
    out = np.zeros((int(seconds * RATE), 2))
    for clip, gain, at, pan in events:
        i, c = int(at * RATE), stereo(clip)
        c = c[:len(out) - i]
        out[i:i + len(c)] += c * db(gain) * [np.sqrt(2 * (1 - pan)), np.sqrt(2 * pan)]
    return out


def _hall(x: np.ndarray, seconds: float = 2.6, wet: float = -8, seed: int = 1) -> np.ndarray:
    rng = np.random.default_rng(seed)
    n = int(seconds * RATE)
    ir = decay(eq(lowpass(rng.standard_normal((n, 2)), 5200, 1), 250, -4, .7, "low"), seconds)
    ir[:int(.012 * RATE)] = 0
    tail = np.stack([signal.fftconvolve(stereo(x)[:, c], ir[:, c]) for c in range(2)], axis=1)
    return mix((stereo(x), 0, 0), (to_peak(tail, 20 * np.log10(np.abs(x).max())), wet, 0))


def layers() -> Clips:
    """Five loops: drone, pulse, low drums, drive, tension. D minor."""
    out: Clips = {}
    # Drone: open fifths that swell every two bars, with a slow filter movement.
    drone = np.zeros((int((LENGTH + 5) * RATE), 2))
    for bar, chord in enumerate([(38, 45, 50), (38, 45, 53), (34, 41, 50), (36, 43, 48)]):
        for k, n in enumerate(chord):
            v = lowpass(_saws(note(n), 2 * BAR + 2.4, 7, .006, bar * 10 + k), 420 + 160 * k, 2)
            t = np.arange(len(v)) / (2 * BAR)
            v *= (np.minimum(1, t / .3) * np.minimum(1, np.maximum(0, (1.25 - t) / .3)))[:, None]
            drone += _place([(v, -8 - 3 * k, bar * 2 * BAR, .5)], LENGTH + 5)
    air = bandpass(noise(LENGTH + 5, 2, 3), 300, 1100) * (.5 + .5 * np.sin(np.arange(int((LENGTH + 5) * RATE)) / RATE * 2 * np.pi / (2 * BAR)))[:, None]
    out["music.drone"] = to_rms(_wrap(_hall(drone + air * .04, 3.5, -6)), -22, 2)

    # Pulse: muted sixteenth-note bass with accents, filter opening over the loop.
    events = []
    line = [38, 38, 38, 41, 38, 38, 36, 38] * 2
    for step in range(BARS * 16):
        if step % 16 in (7, 15):
            continue
        n = line[(step // 2) % 16]
        open_up = 500 + 900 * (step / (BARS * 16)) + (500 if step % 4 == 0 else 0)
        v = decay(lowpass(_saws(note(n), .22, 3, .005, step), open_up, 4), .2)
        events.append((fade(v, .002, .03), 0 if step % 4 == 0 else -6 if step % 2 == 0 else -9, step * BEAT / 4, .5 + .16 * (1 if step % 2 else -1)))
    pulse = drive(to_peak(_place(events), 0), 1.6)
    out["music.pulse"] = to_rms(_wrap(_hall(pulse, 1.4, -16)), -22, 2)

    # Low drums: large drum with a real metal strike on the bar.
    def drum(freq: float, seed: int) -> np.ndarray:
        skin = decay(lowpass(noise(.4, 2, seed), 700), .13)
        return to_peak(mix((drive(decay(sweep(.9, freq * 2.1, freq, .035), .75), 1.7), 0, 0), (to_peak(skin, 0), -9, 0), (slap(seed, 800, 4000, .008), -14, 0)), 0)
    clang = lambda i, f: pitch(_first(METAL + "*.wav", i, .9, 120), f)
    events = []
    for bar in range(BARS):
        at = bar * BAR
        events += [(drum(52, bar), 0, at, .5), (drum(68, bar + 9), -5, at + 1.5 * BEAT, .38), (drum(52, bar + 20), -3, at + 2.5 * BEAT, .5),
                   (drum(78, bar + 30), -8, at + 3 * BEAT, .64)]
        if bar % 2:
            events += [(drum(84, bar + 40 + k), -11 + 2 * k, at + (3.25 + .25 * k) * BEAT, .3 + .2 * k) for k in range(3)]
        events.append((clang([10, 11][bar % 2], .5), -15, at + 2 * BEAT, .7 if bar % 2 else .3))
    out["music.drums"] = to_rms(_wrap(_hall(_place(events), 2.2, -9)), -20, 2)

    # Drive: ticks, shakers from debris recordings and a snare-like hit on two and four.
    events = []
    tick = [highpass(_first(FALL + "rock_falling_0[567].ogg", i, .08, 2500), 2500) for i in range(3)]
    snare = to_peak(mix((decay(bandpass(noise(.3, 2, 50), 900, 7500), .2), -4, 0), (thud(185, .1), -3, 0), (clang(8, 1.4), -14, 0)), 0)
    for step in range(BARS * 16):
        at = step * BEAT / 4
        events.append((tick[step % 3], [-7, -17, -11, -15][step % 4], at, .3 + .4 * (step % 2)))
        if step % 8 == 4:
            events.append((snare, -3, at, .5))
        if step % 32 in (27, 30, 31):
            events.append((snare, -12, at, .42))
    out["music.drive"] = to_rms(_wrap(_hall(_place(events), 1.1, -13)), -23, 2)

    # Tension: low brass swells and a high, slowly beating string cluster.
    brass = np.zeros((int((LENGTH + 5) * RATE), 2))
    for bar, notes in enumerate([(38, 50), (41, 53), (34, 46), (33, 45)]):
        for n in notes:
            v = _saws(note(n), 1.75 * BAR, 6, .007, 80 + bar + n)
            t = np.arange(len(v)) / len(v)
            swell = np.sin(np.pi * t ** .7) ** 1.5
            bright = lowpass(v, 1700, 2) * (swell ** 2)[:, None] + lowpass(v, 420, 2) * swell[:, None]
            brass += _place([(drive(to_peak(bright, 0), 2.2), -5, bar * 2 * BAR, .5)], LENGTH + 5)
    for n in (74, 75, 81):
        t = np.arange(len(brass)) / RATE
        v = _saws(note(n), LENGTH, 5, .004, n)
        v = highpass(v, 500) * (.35 + .3 * np.sin(2 * np.pi * t[:len(v)] / LENGTH - 1.57))[:, None]
        brass[:len(v)] += to_peak(v, -19) * (1 + .3 * np.sin(2 * np.pi * 6.1 * t[:len(v)]))[:, None]
    out["music.tension"] = to_rms(_wrap(_hall(brass, 3.0, -7)), -21, 2)
    return out


def stings() -> Clips:
    """Short cues for waves, objectives, death and victory."""
    boom = to_peak(mix((drive(decay(sweep(2.4, 95, 34, .12), 2.0), 1.8), 0, 0), (lowpass(_first(METAL + "*.wav", 11, 1.1, 60), 1800), -7, 0),
                       (slap(1, 200, 3000, .05), -10, 0)), 0)

    def chord(notes, seconds, rise=.05, cutoff=1500) -> np.ndarray:
        x = sum(_saws(note(n), seconds, 7, .007, n) for n in notes)
        t = np.arange(len(x)) / len(x)
        return lowpass(x, cutoff) * (np.minimum(1, t / rise) * (1 - t) ** 1.6)[:, None]
    riser = highpass(noise(1.2, 2, 2), 900) * (np.linspace(0, 1, int(1.2 * RATE)) ** 3)[:, None]
    done = lambda x, level: fade(to_rms(_hall(x, 2.6, -8), level, .4), .002, 1.2)
    ping = lambda n, s=.9: decay(np.sin(2 * np.pi * note(n) * np.arange(int(s * RATE)) / RATE)[:, None] * .5, s * .8)
    return {
        "sting.wave": done(mix((to_peak(riser, 0), -14, 0), (boom, 0, 1.15), (to_peak(chord((38, 45, 50, 53), 2.6), 0), -6, 1.15), (boom, -6, 1.15 + BEAT * 1.5)), -15),
        "sting.clear": done(mix((boom, -4, 0), (to_peak(chord((38, 45, 50, 57), 3.0, .12), 0), -6, 0), (to_peak(chord((43, 50, 55, 59), 2.4, .1), 0), -7, BEAT)), -16),
        "sting.objective": done(mix((ping(74), -7, 0), (ping(81), -7, BEAT * .25), (boom, -8, 0), (to_peak(chord((50, 57), 1.6), 0), -13, 0)), -19),
        "sting.complete": done(mix((ping(74), -8, 0), (ping(78), -8, .15), (ping(81), -7, .3), (to_peak(chord((50, 57, 62), 2.0), 0), -10, 0), (boom, -8, 0)), -18),
        "sting.dead": done(mix((boom, 0, 0), (to_peak(chord((38, 39, 45), 3.6, .02, 700), 0), -5, 0)), -16),
        "sting.won": done(mix((boom, -2, 0), (to_peak(chord((38, 45, 50, 54, 57), 3.8, .15, 2200), 0), -4, 0), (boom, -7, BEAT * 2), (to_peak(chord((43, 50, 55, 59, 62), 2.6, .1, 2400), 0), -7, BEAT * 2)), -15),
    }


def ambience_loops() -> Clips:
    """Stereo beds. Each is a cross-faded loop."""
    wind = highpass(oga("se12/wind1/wind3.wav"), 90)
    other = highpass(oga("se12/wind1/wind1.wav"), 90)
    whistle = lambda x: eq(eq(x, 950, -11, .55), 180, 4, .7)  # The recording whistles around 1 kHz, which tires the ear.
    wind, other = whistle(wind), whistle(other)
    # Air above 3 kHz was lost in the recording. Noise that follows the gusts puts it back.
    follow = np.sqrt(lowpass(mono(cut(wind, 5, 30)) ** 2, 1.5)[:, 0].clip(1e-9))
    air = highpass(lowpass(noise(30, 2, 61), 9000, 1), 2200, 1) * (follow / follow.max())[:, None] ** 1.3
    gust = mix((to_rms(air, -34, 1), 0, 0), (to_rms(cut(wind, 5, 30), -20, 1), 0, 0), (to_rms(width(cut(other, 12, 30), 1.4), -23, 1), 0, 0))
    sea = highpass(cut(oga("se10/sea-and-river-wave-sounds/VistulaShort_0.mp3"), 40, 25), 120)
    road = lowpass(highpass(oga("se11/high-traffic-road-sounds/*.ogg"), 45), 900)
    vent = lowpass(oga("se9/airvent-loop/*.wav"), 1400)
    hum = oga("se9/100-cc0-sfx-2/*/*loop_machine_01.ogg")
    hall = mix((to_rms(np.tile(make_loop(vent, 5.5, .3, .8), (4, 1)), -24, 1), 0, 0), (to_rms(np.tile(make_loop(hum, 6, .2, .8), (4, 1)), -25, 1), 0, 0))
    return {
        "bed.wind": to_rms(make_loop(gust, 22, 1, 3), -24, 2),
        "bed.sea": to_rms(lowpass(make_loop(sea, 20, 1, 3), 5200), -22, 2),
        "bed.city": to_rms(make_loop(road, 20, 8, 3), -22, 2),
        "bed.hall": to_rms(make_loop(cut(hall, 0, 21), 16, .5, 2), -24, 2),
    }


def ambience_spots() -> Clips:
    """Single sounds for positioned emitters. Mono."""
    out: Clips = {}
    clean = lambda x, low, level=-14: to_rms(mono(highpass(x, low, 4)), level, .1)
    for i, pattern in enumerate(["Seagull Ambient 1", "Seagull Ambient 4", "Seagull Ambient 5", "Seagull Ambient 6", "Seagull Big Ambient 2"]):
        x = denoise(oga(f"se10/solo-seagull-sound-effects/{pattern}.wav"), 1.5, .05)
        # Lowered a little and smeared: gulls are far above, not in the player's hand.
        x = lowpass(_air(cut(clean(x, 700), 0, min(3.8, len(x) / RATE)), 1.4, 400 + i, 3000), 6000)
        out[f"gull.{i}"] = fade(to_rms(mono(x), -16, .1), .05, .7)
    creaks = [("se9/tree-creaking/tree_creak.flac", 0, 2.0, .55), ("se3/creaky-door-hinge-spooky/*.wav", 0.2, 2.6, .5), ("se9/tree-creaking/tree_creak.flac", 2.9, 1.9, .5),
              ("se3/creaky-door-hinge-spooky/*.wav", 2.2, 1.2, .45)]
    for i, (pattern, start, seconds, tune) in enumerate(creaks):
        x = pitch(cut(mono(oga(pattern)), start, seconds), tune)
        ring = eq(eq(highpass(x, 120), 310, 7, 3), 790, 6, 4)
        out[f"creak.{i}"] = fade(to_rms(mono(_air(ring, 2.0, 420 + i, 2500)), -17, .1), .05, 1.0)
    for i in range(3):
        flap = cut(mono(oga("se9/large-wings-flap/*/*.flac")), i * 1.06, .5)
        cloth = eq(eq(highpass(pitch(flap, [1.3, 1.5, 1.15][i]), 90), 1800, 12, .6), 500, 3)
        double = mix((to_peak(cloth, 0), 0, 0), (to_peak(pitch(cloth, 1.2), 0), -5, .17 + .05 * i))
        out[f"flap.{i}"] = fade(to_rms(double, -18, .05), .01, .15)
        chain = mono(oga(f"se11/chain-winch-sounds/winch/winch - Marker #{[8, 9, 7][i]}.wav"))
        out[f"chain.{i}"] = fade(to_rms(lowpass(cut(chain, 0, 2.0), 5000), -20, .1), .05, .6)
        clank = _first(METAL + "*.wav", [6, 9, 11][i], 1.2, 80)
        out[f"clank.{i}"] = fade(to_rms(mono(_air(lowpass(pitch(clank, .6), 2600), 2.2, 440 + i, 1800)), -17, .1), .002, 1.0)
    horn = lowpass(highpass(mono(pitch(oga("se4/foghorn-kinda-gross/*.mp3"), .8)), 60), 700)
    out["horn.0"] = fade(to_rms(mono(_air(horn, 3.0, 460, 900)), -16, .2), .15, 1.6)
    return out
