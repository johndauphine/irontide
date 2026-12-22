"""Recipes for impacts, ricochets, bullet passes, footsteps, shells, explosions, voices, foley and interface sounds."""
from __future__ import annotations

import numpy as np

from audio_dsp import (RATE, bandpass, compress, contour, cut, db, decay, denoise, drive, eq, fade, highpass, limit, loudest_rms, lowpass, match, mix, mono, noise,
                       onsets, peak, pitch, sweep, to_peak, to_rms, width)
from audio_guns import _air, _late_report, _takes, GUNS
from audio_sources import files, handling, oga, step, strike

Clips = dict[str, np.ndarray]
FALL = "se10/75-cc0-breaking-falling-hit-sfx/*/bfh1_"
METAL = "se9/27-metal-audio-samples-sfx/*/*/dull_metal_collision_"


def modal(freqs, decays, gains, seconds: float) -> np.ndarray:
    """Ring of a struck object: a sum of decaying sines."""
    t = np.arange(int(seconds * RATE)) / RATE
    x = sum(g * np.sin(2 * np.pi * f * t + i) * 10 ** (-3 * t / d) for i, (f, d, g) in enumerate(zip(freqs, decays, gains)))
    return fade(x[:, None], .0002, .02)


def slap(seed: int, low: float, high: float, seconds: float) -> np.ndarray:
    """The first milliseconds of a bullet strike: a broadband burst."""
    return decay(to_peak(bandpass(noise(seconds * 1.4, 1, seed), low, high), 0), seconds)


def thud(freq: float, seconds: float) -> np.ndarray:
    return fade(decay(sweep(seconds * 1.2, freq * 2.4, freq, .01), seconds), .0006, .02)


def _first(pattern: str, index: int, seconds: float, low: float = 60) -> np.ndarray:
    return fade(to_peak(highpass(mono(cut(oga(pattern, index), 0, seconds)), low), 0), .0004, seconds * .4)


def impacts() -> Clips:
    """Bullet strikes, `impact.<surface>.<n>`: slap, the material's own voice, then debris."""
    out: Clips = {}
    for i in range(5):
        tune = [1, .94, 1.07, .9, 1.12][i]
        rock = lambda k, s=.4: pitch(_first(FALL + "rock_falling_*.ogg", k, s, 300), tune)
        dust = decay(to_peak(bandpass(noise(.3, 1, 500 + i), 1200, 7000), 0), .22)
        recipes = {
            "concrete": mix((slap(i, 700, 9000, .02), 0, 0), (_first("se11/impact/*/*/qubodupImpactStone.flac", 0, .15), -4, 0), (thud(170 * tune, .06), -4, 0),
                            (rock(i), -10, .03), (dust, -20, .008)),
            "brick": mix((slap(20 + i, 500, 7000, .024), 0, 0), (thud(210 * tune, .05), -4, 0), (_first(FALL + "rock_breaking_0*.ogg", i, .3, 200), -8, .004),
                         (rock(i + 3), -11, .05), (dust, -18, .01)),
            "plaster": mix((slap(40 + i, 400, 4500, .03), -1, 0), (thud(140 * tune, .07), -5, 0), (rock(i + 5), -15, .05), (dust, -12, .006)),
            "asphalt": mix((slap(60 + i, 500, 6000, .018), 0, 0), (thud(130 * tune, .07), -3, 0), (rock(i + 1, .3), -13, .04), (dust, -20, .008)),
            "metal": mix((slap(80 + i, 1500, 12000, .008), 0, 0), (pitch(_first(METAL + "*.wav", [3, 7, 9, 10, 13][i], .8, 150), 1.1 * tune), -2, 0),
                         (modal([820 * tune, 2210 * tune, 3730 * tune, 5920 * tune], [.5, .32, .2, .12], [.5, 1, .8, .5], .5), -13, 0)),
            "wood": mix((slap(100 + i, 600, 6500, .012), -2, 0), (pitch(_first(FALL + "wood_hit_*.ogg", i, .25), 1.25 * tune), 0, 0),
                        (_first("se12/35-wooden-crackshitsdestructions/**/crack0*", i, .25, 250), -6, .002), (thud(190 * tune, .05), -8, 0)),
            "dirt": mix((slap(120 + i, 200, 3200, .03), -1, 0), (thud(95 * tune, .1), 0, 0),
                        (highpass(cut(mono(step(["SandL1", "SandR1", "SandL2", "SandR2", "SandL3"][i])), 0, .3), 700), -10, .02)),
            "glass": mix((slap(140 + i, 2500, 14000, .008), -2, 0), (_first(FALL + "glass_breaking_*.ogg", i, .75, 500), 0, .001),
                         (_first(FALL + "glass_falling_*.ogg", i, .5, 800), -8, .16)),
            "flesh": mix((slap(160 + i, 250, 2600, .02), -3, 0), (thud(88 * tune, .09), -1, 0),
                         (lowpass(pitch(_first("se11/impact/*/*/qubodupImpactMeat0*.flac", i, .3), .85 * tune), 5200), -4, 0),
                         (_first("se12/40-wet-towel*/**/*-0*.flac", i, .25), -6, .003)),
            "fabric": mix((slap(180 + i, 200, 2200, .03), -3, 0), (thud(110 * tune, .07), -3, 0), (_first("se12/12-wet-towel*/**/*-0*.flac", i, .25), -7, 0)),
            "water": mix((slap(200 + i, 400, 5000, .03), -6, 0), (thud(120, .09), -6, 0),
                         (_first("se9/100-cc0-sfx-2/*/*footstep_wet_0*.ogg", i, .4), 0, 0)),
        }
        for surface, clip in recipes.items():
            shaped = compress(to_peak(clip, 0), -16, 2.5, .003, .06)
            out[f"impact.{surface}.{i}"] = fade(to_peak(drive(to_peak(shaped, 0), 1.4), -1), 0, .06)
    return out


def bullets() -> Clips:
    """Ricochets, supersonic cracks and subsonic passes."""
    out: Clips = {}
    rng = np.random.default_rng(7)
    for i in range(6):
        n, t = int(.75 * RATE), np.arange(int(.75 * RATE)) / RATE
        # A tumbling bullet: a falling whine whose loudness flutters with its spin.
        top, end = rng.uniform(3000, 4600), rng.uniform(900, 1500)
        jitter = lowpass(rng.standard_normal((n, 1)), 35)[:, 0] * 14
        freq = (end + (top - end) * np.exp(-t / rng.uniform(.16, .3))) * (1 + .03 * jitter)
        spin = .55 + .45 * np.sin(2 * np.pi * np.cumsum(rng.uniform(42, 70) * np.exp(-t * 1.2) * (1 + .25 * jitter)) / RATE)
        whine = (np.sin(2 * np.pi * np.cumsum(freq) / RATE) + .35 * np.sin(2 * np.pi * np.cumsum(freq * 2.02) / RATE)) * spin
        air = bandpass(noise(.75, 1, 700 + i), 1500, 6000)[:n, 0] * spin
        body = fade(decay((whine * .32 + air * .85)[:, None], .8), .004, .3)
        ping = _first(FALL + "metal_hit_0*.ogg", i, .3, 600)
        out[f"ricochet.{i}"] = to_peak(mix((ping, -3, 0), (slap(720 + i, 1500, 11000, .01), 0, 0), (to_peak(body, 0), -5, .012)), -1.5)
    for i in range(5):
        # N-wave plus its ground reflection a few milliseconds later.
        n = int(.0004 * RATE)
        wave = np.zeros((int(.18 * RATE), 1))
        ramp = np.linspace(1, -1, n)[:, None]
        for at, g in ((.001, 1), (.0038 + .0012 * i, -.55), (.011 + .002 * i, .3), (.021, -.15)):
            k = int(at * RATE)
            wave[k:k + n] += ramp * g
        snap = decay(highpass(noise(.18, 1, 740 + i), 1500), .05)
        out[f"crack.{i}"] = fade(to_peak(mix((lowpass(wave, 9500), 0, 0), (to_peak(snap, 0), -9, .001), (thud(320, .03), -9, .001)), -1), 0, .05)
        length = .32 + .03 * i
        t = np.arange(int(length * RATE)) / RATE
        centre = length * .42
        sweep_hz = 2100 - 1300 * np.tanh((t - centre) / .035)
        hiss = noise(length, 1, 760 + i)[:len(t), 0]
        # Ring modulation moves a band of noise along the Doppler curve.
        band = lowpass(hiss[:, None], 420)[:, 0] * np.cos(2 * np.pi * np.cumsum(sweep_hz * (1 + .06 * i)) / RATE)
        level = 1 / (1 + ((t - centre) / .028) ** 2)
        body = highpass((band * level)[:, None], 400) + bandpass(hiss[:, None], 3000, 11000) * (level ** 2)[:, None] * .25
        out[f"whizz.{i}"] = fade(to_peak(body, -1), .01, .08)
    return out


def shells() -> Clips:
    """Cartridge cases bouncing on hard floor, metal, and soft ground; plastic shotgun hulls."""
    out: Clips = {}
    rng = np.random.default_rng(11)
    for i in range(5):
        for kind in ("hard", "metal", "soft", "hull"):
            x, at, gap, level = np.zeros((int(.75 * RATE), 1)), .002, rng.uniform(.13, .17), 0.0
            for _ in range(6 if kind != "soft" else 2):
                if kind == "hull":
                    hit = mix((thud(420 * rng.uniform(.9, 1.1), .03), -2, 0), (slap(int(rng.integers(1e6)), 900, 4500, .012), -6, 0))
                else:
                    f = rng.uniform(.93, 1.08)
                    ring = {"hard": .11, "metal": .16, "soft": .03}[kind]
                    hit = mix((modal([3350 * f, 5480 * f, 7900 * f, 10900 * f], [ring, ring * .8, ring * .6, ring * .4], [.6, 1, .8, .5], .2), -3, 0),
                              (slap(int(rng.integers(1e6)), 2500, 12000, .005), -6, 0))
                    if kind == "metal":
                        hit = mix((hit, 0, 0), (modal([610 * f, 1420 * f], [.12, .09], [1, .6], .2), -7, 0))
                    if kind == "soft":
                        hit = mix((lowpass(hit, 3500), 0, 0), (thud(200, .03), -6, 0))
                k = int(at * RATE)
                if k + len(hit) > len(x):
                    break
                x[k:k + len(hit)] += to_peak(hit, 0) * db(level)
                at += gap
                gap *= rng.uniform(.5, .68)
                level -= rng.uniform(3.5, 6)
            out[f"shell.{kind}.{i}"] = fade(to_peak(x, -2), 0, .1)
    return out


def footsteps() -> Clips:
    """`step.<surface>.<n>`: boot heel, sole and the material. Levelled so that surfaces match."""
    out: Clips = {}
    names = [f"{s}{n}" for n in (1, 2, 3) for s in "LR"]
    boots = files("se8/metal-footsteps-on-concrete/*/metal_steps_*.wav")
    for i in range(6):
        tune = [1, .96, 1.04, .98, 1.06, .93][i]
        stone = pitch(mono(step("Stone" + names[i])), .92 * tune)
        sand = pitch(mono(step("Sand" + names[i])), .95 * tune)
        boot = lowpass(_first("se8/metal-footsteps-on-concrete/*/metal_steps_*.wav", (i * 5) % len(boots), .12), 2400)
        heel = thud(82 * tune, .07)
        toe = lambda x, at=.075: (highpass(decay(x, .12), 500), -13, at)
        grit = to_peak(highpass(sand, 1500), 0)
        recipes = {
            "concrete": mix((to_peak(stone, 0), 0, 0), (boot, -5, 0), (heel, -4, 0), (grit, -14, .01)),
            "asphalt": mix((to_peak(lowpass(stone, 5200), 0), -2, 0), (boot, -7, 0), (heel, -4, 0), (grit, -9, .01)),
            "dirt": mix((to_peak(sand, 0), 0, 0), (heel, -2, 0), (_first("se12/42-snow*/**/*gravel_and_ice*.flac", i, .3, 400), -9, .02)),
            "metal": mix((boot, -3, 0), (heel, -6, 0), (pitch(_first(METAL + "*.wav", [7, 11, 12, 6, 9, 11][i], .45, 110), .72 * tune), -4, 0),
                         (_first("se11/33-metal-clang*/**/*.wav", i * 3, .3, 300), -20, .01), toe(boot)),
            "wood": mix((to_peak(_first("se9/100-cc0-sfx-2/*/*footstep_wood_0*.ogg", i, .3, 70), 0), 0, 0), (pitch(_first(FALL + "wood_hit_*.ogg", i, .2, 80), .8 * tune), -5, 0),
                        (boot, -9, 0), (heel, -5, 0), toe(stone)),
            "water": mix((_first("se9/100-cc0-sfx-2/*/*footstep_wet_0*.ogg", i, .4, 150), 0, 0), (heel, -6, 0),
                         (_first("se9/water-splash-and-sand-footsteps/**/*plash*", i, .4, 200), -8, .01), (boot, -12, 0)),
            "glass": mix((to_peak(stone, 0), -2, 0), (boot, -7, 0), (heel, -6, 0), (_first(FALL + "glass_falling_0*.ogg", i, .3, 900), -8, .01)),
        }
        for surface, clip in recipes.items():
            shaped = compress(to_peak(clip, 0), -14, 2.2, .004, .05)
            shaped = contour(shaped, [(0, 0), (.03, -4), (.08, -11), (.13, -17), (.25, -30), (.42, -48)], 9, .016)
            out[f"step.{surface}.{i}"] = fade(to_rms(eq(cut(shaped, 0, .42), 3500, 2, .8), -15, .03, -1.5), .001, .14)
    return out


def _rustle(index: int, seconds: float) -> np.ndarray:
    """A slice of the long cloth recording, without its handling rumble."""
    x = highpass(mono(oga("se9/fabric-rustling/rustling.ogg")), 380, 4)
    starts = onsets(x, rise=6, floor=-26, gap=.4)
    # Skip the click at the start of each movement, and keep fibres from poking out of the rustle.
    y = cut(x, starts[index % len(starts)] + .05, seconds)
    return fade(limit(y * (db(-17) / loudest_rms(y, .04)), -9), .035, seconds * .5)


def foley() -> Clips:
    """Cloth and gear movement, jumps, landings, slides, aiming, grenade handling."""
    out: Clips = {}
    buckles = "se11/equipment-click/**/*.wav"
    try:
        files(buckles)
    except FileNotFoundError:
        buckles = "se9/mechanical-sounds/*.wav"
    for i in range(5):
        cloth, tune = _rustle(i * 2, .3), [1, .95, 1.06, .9, 1.1][i]
        gear = fade(cut(eq(mono(handling(f"ar15/cue_mag_slide_in_{i % 2}")), 1800, 3), .01, .14), .01, .08)
        out[f"cloth.{i}"] = to_rms(lowpass(cloth, 7000), -20, .04)
        out[f"gear.{i}"] = to_rms(mix((to_rms(cloth, -20), 0, 0), (to_rms(pitch(gear, .8 * tune), -24), 0, .03)), -20, .04)
        out[f"aim.{i}"] = to_rms(mix((to_rms(_rustle(i + 3, .22), -20), 0, 0), (to_rms(pitch(gear, 1.15 * tune), -19, .02), 0, .05)), -19, .03)
        out[f"rattle.{i}"] = to_rms(mix((to_rms(pitch(gear, 1.05 * tune), -18, .02), 0, 0), (to_rms(pitch(gear, .7 * tune), -21, .02), 0, .06)), -20, .03)
    for i in range(3):
        cloth = _rustle(i * 3 + 1, .5)
        out[f"jump.{i}"] = to_rms(mix((to_rms(cloth, -17), 0, 0), (to_rms(mono(step(f"StoneL{i + 1}")), -18, .03), 0, .01), (thud(90, .08), -14, 0)), -16, .04)
        out[f"land.{i}"] = to_rms(mix((thud(58, .16), -3, 0), (to_rms(mono(step(f"StoneR{i + 1}")), -12, .03), 0, 0),
                                      (to_rms(mono(step(f"StoneL{i + 1}")), -13, .03), 0, .035), (to_rms(cloth, -17), 0, .02), (out[f"gear.{i}"], 3, .04)), -12, .04)
        scrape = highpass(_first("se10/scrapes/scrapes/scrape-[12].wav", i, 1.1, 150), 250)
        grit = highpass(mono(oga("se9/27-metal-audio-samples-sfx/*/*/metal_grit_01*.wav")), 900)
        slide = mix((to_rms(lowpass(pitch(scrape, 1.2 + .1 * i), 4200), -16, .1), 0, 0), (to_rms(lowpass(cut(grit, .1, .9), 5200), -22, .1), 0, .02),
                    (to_rms(_rustle(i * 3 + 2, .8), -17, .05), 0, 0), (thud(70, .12), -9, .01))
        out[f"slide.{i}"] = fade(to_rms(cut(slide, 0, 1.0), -15, .1), .01, .5)
        out[f"pin.{i}"] = mix((to_rms(mono(cut(handling("pistol/cue_mag_release_1"), 0, .2)), -15, .02), 0, 0),
                              (fade(modal([2900 + 90 * i, 4650, 6900], [.2, .15, .1], [.7, 1, .5], .25), 0, .1), -19, .02),
                              (to_rms(mono(pitch(handling("ar15/cue_charge_fwd_1"), 1.35)), -17, .02), 0, .26))
        out[f"throw.{i}"] = to_rms(mix((to_rms(_rustle(i * 2 + 5, .35), -15), 0, 0), (fade(cut(mono(lowpass(oga("se12/battle-sound-effects/*/*/swish_[234].wav", i), 2600)), 0, .3), 0, .1), -14, .05)), -16, .04)
        out[f"bounce.{i}"] = to_peak(mix((_first(METAL + "*.wav", [2, 4, 8][i], .25, 150), -2, 0), (thud(260, .04), -4, 0), (slap(800 + i, 800, 6000, .008), -5, 0),
                                         (modal([1650 + 80 * i, 3900, 6100], [.12, .08, .05], [1, .6, .3], .15), -10, 0)), -2)
        for kind, pattern in (("metal", FALL + "metal_falling_0*.ogg"), ("wood", FALL + "wood_falling_0*.ogg"), ("hard", FALL + "rock_falling_0[1389].ogg")):
            weight = thud({"metal": 95, "wood": 120, "hard": 105}[kind], .12)
            out[f"prop.{kind}.{i}"] = fade(to_peak(compress(mix((fade(to_peak(highpass(cut(strike(mono(oga(pattern, i))), 0, .6), 90), 0), .0004, .25), 0, 0), (weight, -5, 0)), -14, 2.5), -1.5), 0, .15)
        out[f"melee.{i}"] = to_peak(mix((lowpass(_first("se11/impact/*/*/qubodupImpactMeat0*.flac", i, .3), 4200), -2, 0), (thud(75, .12), 0, 0)), -1.5)
    return out


def explosions() -> Clips:
    """Near blasts with a sub drop and debris, a far roll, and falling debris on its own."""
    out: Clips = {}
    main = ["se9/explosions-4/explosion1_0.ogg", "se9/explosions-4/explosion3.ogg", "se9/explosions-4/explosion1_0.ogg", "se11/chunky-explosion/*.mp3"]
    bangs = "se9/25-cc0-bang-firework-sfx/*/cannon_0*.ogg"
    report = _takes(GUNS["marksman"].mid)
    for i in range(4):
        tune = [.8, .74, .68, .9][i]
        blast = to_peak(compress(to_peak(pitch(oga(main[i]), tune), 0), -20, 3, .002, .2), 0)
        crack = to_peak(highpass(cut(_late_report(report[i % len(report)]), 0, .3), 120), 0)
        bang = to_peak(pitch(oga(bangs, i), .8), 0)
        sub = drive(decay(sweep(1.5, 105, 27, .11), 1.25, .06), 2.2)
        second = lowpass(noise(2.4, 2, 900 + i), 150)
        second = to_peak(second * np.exp(-((np.arange(len(second)) / RATE - .34) / .28) ** 2)[:, None], 0)
        roll = _air(cut(blast, 0, .5), 3.0, 910 + i, 1800)
        x = mix((crack, -2, 0), (width(blast, 1.4), -2, .001), (bang, -5, .002), (fade(sub, .002, .2), 0, .003), (second, -9, 0),
                (to_peak(debris(i, 2.4), 0), -15, .35), (to_peak(roll, 0), -9, .06))
        balance = {31: -10, 63: -5, 125: -6, 250: -7, 500: -8, 1000: -9, 2000: -11, 4000: -14, 8000: -18}
        slope = [(0, 0), (.06, -2), (.2, -7), (.5, -13), (1.1, -20), (2.0, -29), (3.6, -50)]
        x = match(highpass(cut(x, 0, 3.6), 24), balance, 9)
        x = contour(drive(to_peak(x, 0) * 1.6, 1.6), slope, 14, .03)
        out[f"blast.near.{i}"] = fade(limit(to_peak(x, 0) * 1.5, -.8), 0, 1.6)
        if i < 3:
            boom = lowpass(_air(cut(blast, 0, .7), 3.4, 930 + i, 750), 700)
            low = lowpass(mono(oga("se11/muffled-distant-explosion/*.wav")), 160)
            y = mix((to_peak(lowpass(cut(blast, 0, .8), 900), 0), -3, 0), (to_peak(boom, 0), -2, .03), (to_peak(cut(low, 0, 3), 0), -7, 0))
            y = contour(highpass(cut(y, 0, 3.6), 28), [(0, 0), (.15, -3), (.6, -11), (1.6, -22), (3.6, -45)], 10, .05)
            out[f"blast.far.{i}"] = fade(to_peak(drive(to_peak(y, 0), 1.6), -1), .002, 1.8)
            out[f"debris.{i}"] = debris(20 + i, 2.0)
    return out


def debris(seed: int, seconds: float) -> np.ndarray:
    """Stones, metal and grit raining down, denser at first."""
    rng = np.random.default_rng(seed)
    x = np.zeros((int(seconds * RATE), 2))
    for _ in range(34):
        kind = ["rock_falling_*.ogg", "rock_falling_*.ogg", "metal_falling_0*.ogg", "wood_falling_*.ogg", "rock_hit_*.ogg"][rng.integers(5)]
        hit = pitch(_first(FALL + kind, int(rng.integers(20)), .35, 250), rng.uniform(.6, 1.15))
        at = int(rng.beta(1.3, 2.6) * (len(x) - len(hit)))
        if at < 0:
            continue
        pan = rng.uniform(.1, .9)
        x[at:at + len(hit)] += hit * [np.sqrt(1 - pan), np.sqrt(pan)] * db(rng.uniform(-22, -4))
    return fade(to_peak(compress(to_peak(x, 0), -18, 3), -2), .02, .4)


def radio(x: np.ndarray) -> np.ndarray:
    """Small speaker: narrow band, clipped."""
    return bandpass(drive(to_peak(bandpass(x, 420, 3000, 2), 0) * 3, 1.8), 450, 3100, 2)


def _squelch(seconds: float, seed: int) -> np.ndarray:
    """Static burst that a receiver makes when a transmission starts or ends."""
    source = mono(oga("se8/radio-noise-1/*.wav"))
    burst = cut(source, 3 + seed * 2.3, seconds)
    return fade(to_peak(burst, 0), .002, .012)


def voices() -> Clips:
    """Non-verbal effort only: shouts, pain, death and radio chatter without words."""
    out: Clips = {}
    yell = "se11/male-gruntyelling-sounds/*/*/"

    def take(name: str, seconds: float, tune: float = 1.0, level: float = -14) -> np.ndarray:
        x = denoise(highpass(mono(oga(yell + name + ".wav")), 110), 1.3, .08)
        x = compress(to_peak(trim_quiet(pitch(x, tune)), 0), -20, 3, .003, .08)
        return fade(to_rms(eq(eq(cut(x, 0, seconds), 300, -2), 2800, 3, .8), level, .1), .004, min(.18, seconds * .3))

    # Three groups by voice, so that one enemy keeps one voice.
    casts = {0: ["1yell1", "1yell12", "1yell13", "1yell4", "1yell16"], 1: ["2yell3", "2yell10", "2yell2", "2yell11", "2yell7"],
             2: ["3yell12", "3yell8", "3yell3", "3yell10", "3yell2"]}
    for voice, names in casts.items():
        tune = [.93, .97, .9][voice]
        for i, name in enumerate(names):
            out[f"shout.{voice}.{i}"] = take(name, .75, tune)
        for i, grunt in enumerate([f"3grunt{1 + (voice * 2 + k) % 6}" for k in range(2)]):
            out[f"grunt.{voice}.{i}"] = take(grunt, .42, tune * 1.02, -16)
    for i, name in enumerate(["1yell3", "2yell4", "3yell9", "3yell1", "2yell9"]):
        out[f"death.{i}"] = take(name, 1.05, [.92, .88, .9, .86, .93][i], -14)
    for i in range(4):
        pain = pitch(highpass(mono(oga("se9/pain-sounds-by-emopreben/*/*Track [1346]*.ogg", i)), 100), .94)
        out[f"hurt.{i}"] = fade(to_rms(eq(cut(trim_quiet(pain), 0, .5), 2500, 3), -15, .1), .003, .15)
    breath = highpass(mono(oga("se10/breathing-tired/*.wav")), 220)
    out["breath.0"] = fade(to_rms(denoise(breath, 1.2, .15), -24, .1), .1, .3)
    rng = np.random.default_rng(5)
    for i in range(6):
        # Speech rhythm without speech: a shout, narrowed, chopped into syllables and buried in static.
        name = [n for names in casts.values() for n in names][(i * 4 + 1) % 15]
        murmur = pitch(mono(oga(yell + name + ".wav")), .82)
        length = .55 + .12 * (i % 3)
        murmur = cut(trim_quiet(murmur), 0, length)
        t = np.arange(len(murmur)) / RATE
        gate = lowpass((np.sin(2 * np.pi * rng.uniform(4.5, 6.5) * t + rng.uniform(0, 6)) > -.35).astype(float)[:, None], 30)
        body = radio(murmur * gate)
        static = bandpass(_squelch(length + .1, 4 + i), 500, 3000)
        x = mix((_squelch(.07, i), -8, 0), (to_rms(body, -14), 0, .08), (to_rms(static, -30), 0, .07), (_squelch(.11, 9 + i), -9, .1 + length))
        out[f"radio.{i}"] = to_rms(x, -17, .1)
    for i in range(3):
        out[f"squelch.{i}"] = to_rms(mix((_squelch(.05, i), -3, 0), (_squelch(.12 + .04 * i, 12 + i), -6, .09)), -19, .05)
    heart = mono(oga("se11/heartbeat-sounds/heartbeat_slow_0.wav"))
    out["heart.0"] = fade(to_peak(drive(to_peak(eq(cut(heart, 0, .75), 110, 5), 0), 1.8), -2), .005, .2)
    return out


def trim_quiet(x: np.ndarray) -> np.ndarray:
    """Start where the level first comes within 20 dB of the maximum."""
    first = int(np.argmax(np.abs(x).max(axis=1) > .1 * peak(x)))
    return x[max(0, first - int(.008 * RATE)):]


def interface() -> Clips:
    """Hit feedback and menu sounds: short, dry and in a band that gunfire leaves free."""
    out: Clips = {}
    for i in range(3):
        f = [1, 1.03, .97][i]
        tick = mix((slap(820 + i, 2200, 7000, .012), -2, 0), (modal([2350 * f, 3900 * f], [.035, .02], [1, .5], .06), -5, 0), (thud(480, .02), -7, 0))
        out[f"hit.{i}"] = fade(to_peak(tick, -2), 0, .02)
        head = mix((slap(830 + i, 3000, 10000, .01), -2, 0), (modal([3150 * f, 4730 * f, 6310 * f], [.16, .1, .07], [1, .6, .4], .2), -3, 0), (thud(420, .03), -6, 0))
        out[f"headshot.{i}"] = fade(to_peak(head, -2), 0, .06)
        kill = mix((thud(150 * f, .11), -1, 0), (slap(840 + i, 1200, 6000, .02), -4, 0), (modal([1180 * f, 1770 * f], [.09, .07], [1, .7], .14), -9, .004),
                   (_first(FALL + "wood_hit_01.ogg", 0, .1, 200), -8, 0), (slap(845 + i, 2000, 8000, .012), -7, .07))
        out[f"kill.{i}"] = fade(to_peak(kill, -2), 0, .04)
        out[f"hurtflesh.{i}"] = to_peak(mix((lowpass(_first("se11/impact/*/*/qubodupImpactMeat0*.flac", i, .25), 2600), 0, 0), (thud(62, .16), 0, 0), (slap(850 + i, 300, 2000, .03), -7, 0)), -1.5)
    click = lambda k: fade(to_peak(highpass(mono(cut(handling(f"pistol/cue_dry_{k}"), 0, .08)), 500), 0), 0, .03)
    out["ui.hover.0"] = to_peak(mix((slap(860, 2500, 8000, .008), -4, 0), (modal([1900], [.02], [1], .04), -8, 0)), -10)
    out["ui.click.0"] = to_peak(mix((click(1), -3, 0), (thud(210, .05), -5, 0), (modal([880, 1320], [.08, .06], [1, .5], .12), -12, 0)), -5)
    out["ui.back.0"] = to_peak(mix((click(2), -5, 0), (thud(150, .06), -5, 0), (modal([660, 495], [.07, .09], [1, .6], .12), -12, .015)), -6)
    out["ui.start.0"] = fade(to_peak(mix((thud(48, .7), 0, 0), (modal([146.8, 220, 293.7, 440], [1.1, .9, .7, .5], [1, .8, .5, .3], 1.2), -8, 0), (click(1), -6, 0)), -3), 0, .4)
    out["ui.notify.0"] = to_peak(mix((modal([1174.7, 1760], [.16, .12], [1, .5], .25), -4, 0), (modal([1568, 2349], [.2, .15], [1, .4], .3), -4, .085), (slap(870, 2000, 7000, .006), -9, 0)), -9)
    out["ui.pickup.0"] = to_peak(mix((mono(handling("ar15/cue_mag_seat_0")), 0, 0), (_rustle(3, .25), 2, .02)), -5)
    return out
