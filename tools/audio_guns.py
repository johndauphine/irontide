"""Recipes for gun shots, tails, distant reports, suppressed shots and weapon handling.

A shot is built from a real recording (tight crack and its second-perspective body) plus a generated low
thump and presence layer: field recordings of guns clip at the microphone and carry little above 4 kHz or
below 80 Hz, which is where the punch and the edge of a produced gun sound live.
"""
from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

from audio_dsp import (RATE, bandpass, compress, contour, convolve, cut, db, decay, denoise, drive, eq, fade, highpass, limit, lowpass, match,
                       mix, mono, noise, pitch, sweep, to_peak, to_rms, width)
from audio_sources import handling, shots, trim


@dataclass
class Gun:
    """One gun class: which recordings to use and how to shape them."""
    near: list[tuple[str, str]]
    mid: list[tuple[str, str]]
    thump: tuple[float, float, float]  # start Hz, end Hz, length in seconds
    thump_gain: float = -3.0
    snap: float = -9.0       # gain of the generated 3 to 9 kHz edge
    body: float = -3.0       # gain of the second-perspective body
    length: float = 0.42     # audible length of the shot layer
    pitch: float = 1.0
    action: list[str] = field(default_factory=list)  # handling clips for the moving parts
    action_at: float = 0.045
    tail_pitch: float = 1.0
    automatic: bool = True
    #: Octave balance in dB from 63 Hz to 8 kHz, reached with a gentle filter at the end.
    balance: tuple[float, ...] = (-9, -5, -8, -8, -7, -8, -10, -13)


AR, AK = "AR-15", "AK-47"
GUNS = {
    "carbine": Gun([(AR, "D_32P"), ("Savage 10 .300 Blackout", "T_27P")], [(AR, "D_24P")], (150, 52, .13), -4, -7, -3, .40, 1.0,
                   ["ar15/cue_charge_fwd_1", "ar15/cue_charge_back_0"]),
    "rifle": Gun([(AK, "C_28P")], [(AK, "C_34P"), (AK, "C_31P")], (130, 46, .16), -2, -10, -2, .44, 0.98,
                 ["ar15/cue_charge_fwd_0", "bolt/cue_bolt_fwd_0"], balance=(-6, -4, -7, -8, -7, -9, -12, -15)),
    "smg": Gun([("Carl Gustav M45", "G_31P")], [("Carl Gustav M45", "G_20P")], (170, 62, .09), -7, -6, -5, .30, 1.06,
               ["pistol/cue_rack_fwd_0", "pistol/cue_rack_fwd_1"], .035, 1.08, balance=(-15, -8, -9, -8, -6, -6, -8, -11)),
    "pistol": Gun([("Walther PPQ", "X_39P")], [("Walther PPQ", "X_31P")], (160, 58, .10), -5, -7, -4, .34, 1.0,
                  ["pistol/cue_rack_fwd_0", "pistol/cue_rack_back_1"], .04, 1.0, balance=(-13, -7, -8, -8, -6, -7, -9, -12), automatic=False),
    "shotgun": Gun([("Nova", "O_21P"), ("CD", "H_21P"), ("Model 12", "K_22P")], [("Nova", "O_17P"), ("Mossberg", "N_26P")],
                   (110, 38, .26), 0, -9, 0, .60, 0.93, [], .05, 0.92, balance=(-3, -3, -7, -8, -8, -10, -12, -15), automatic=False),
    "marksman": Gun([("Tikka", "W_29P"), ("Arisaka", "E_25P")], [("Tikka", "W_24P"), ("Arisaka", "E_18P")], (125, 40, .22), -1, -7, -1, .55,
                    0.98, ["bolt/cue_bolt_back_1"], .06, 0.94, balance=(-5, -4, -7, -8, -7, -8, -10, -13), automatic=False),
    "lmg": Gun([("SKS", "U_14P"), ("Mosin Nagant", "M_21P")], [("SKS", "U_19P"), ("Mosin Nagant", "M_26P")], (125, 44, .17), -1, -9, -1, .44,
               0.96, ["ar15/cue_charge_fwd_0", "bolt/cue_bolt_down_0"], balance=(-5, -3, -6, -8, -8, -10, -12, -15)),
}


def _takes(sources: list[tuple[str, str]]) -> list[np.ndarray]:
    return [take for source in sources for take in shots(*source)]


def _late_report(take: np.ndarray) -> np.ndarray:
    """Mid-distance files start with the bullet's crack and the report follows up to 35 ms later. Return the report."""
    level = np.abs(take[:int(.06 * RATE)]).max(axis=1)
    late = np.nonzero(level[int(.012 * RATE):] > 0.7 * level.max())[0]
    start = int(.012 * RATE) + late[0] if len(late) else 0
    return take[max(0, start - 60):]


def _body(take: np.ndarray, seconds: float) -> np.ndarray:
    """Lift the first moments after the crack so the shot has weight: heavy compression, then a clean decay."""
    x = compress(highpass(cut(take, 0, seconds), 55), -26, 5, .0004, .06)
    x = eq(eq(eq(x, 420, -4, 1.1), 130, 3, .8), 2600, 3, .8)
    return fade(decay(to_peak(x, 0), seconds * 1.15, .035), .0005, seconds * .4)


def _even(x: np.ndarray, slope: list[tuple[float, float]]) -> np.ndarray:
    """Give everything above the thump one smooth decay. The thump keeps its own."""
    low = lowpass(x, 170, 2)
    return low + contour(x - low, slope, 16)


def shot(gun: Gun, index: int) -> np.ndarray:
    """The layer heard at the shooter's ear. Stereo, about 0.4 s, first peak within 3 ms."""
    near, mid = _takes(gun.near), _takes(gun.mid)
    take, second = near[index % len(near)], _late_report(mid[(index * 2 + 1) % len(mid)])
    # Small pitch offsets make more variations than there are recordings.
    ratio = gun.pitch * (1 + 0.018 * ((index * 7) % 5 - 2) / 2)
    take, second = pitch(take, ratio), pitch(second, ratio * .985)
    crack = eq(highpass(cut(take, 0, .12), 140), 5200, 9, .7, "high")
    crack = fade(to_peak(drive(to_peak(crack, 0), 1.6), 0), 0, .08)
    edge = bandpass(noise(.05, 2, 40 + index), 2600, 9500)
    edge = decay(to_peak(edge, 0), .028)
    thump = drive(sweep(gun.thump[2] * 2, gun.thump[0] * ratio, gun.thump[1] * ratio, .028), 1.6)
    thump = fade(decay(thump, gun.thump[2] * 1.7, .012), .0015, .03)
    layers = [(crack, 0, 0), (width(_body(take, gun.length * .7), 1.2), -6, .001), (width(_body(second, gun.length), 1.5), gun.body - 4, .004),
              (width(edge, .5), gun.snap, .0006), (thump, gun.thump_gain - 5, .002)]
    if gun.action:
        clip = handling(gun.action[index % len(gun.action)])
        layers.append((width(fade(cut(to_peak(clip, 0), 0, .11), .001, .05), .6), -21, gun.action_at + .004 * (index % 3)))
    x = cut(mix(*layers), 0, gun.length)
    n = gun.length
    # Automatic guns must fall well below their peak before the next round, or a burst turns into one long roar.
    slope = ([(0, 0), (.012, -2), (.03, -8), (.055, -15), (.08, -20), (.16, -26), (n, -52)] if gun.automatic else
             [(0, 0), (.02, -4), (.05, -8), (.1, -13), (n * .4, -20), (n * .65, -31), (n, -52)])
    target = dict(zip((63, 125, 250, 500, 1000, 2000, 4000, 8000), gun.balance))
    # Match, saturate and match again: saturation refills the low mids that the first pass removed.
    x = drive(to_peak(_even(match(highpass(x, 32), target, 10), slope), 0) * 1.8, 1.8)
    x = _even(match(x, target, 6), slope)
    return fade(limit(to_peak(x, 0) * 1.35, -.6), 0, gun.length * .3)


def _air(x: np.ndarray, seconds: float, seed: int, bright: float = 4200) -> np.ndarray:
    """Smear with sparse, darkening echoes like facades and container stacks around a yard."""
    rng = np.random.default_rng(seed)
    n = int(seconds * RATE)
    ir = np.zeros((n, 2))
    for _ in range(46):
        t = rng.uniform(.02, 1) ** 1.5 * seconds * .9
        ir[int(t * RATE), rng.integers(2)] += rng.choice([-1, 1]) * 10 ** (-2.0 * t / seconds)
    diffuse = decay(lowpass(rng.standard_normal((n, 2)), bright), seconds) * np.minimum(1, np.arange(n) / (.12 * n))[:, None]
    return convolve(x, ir + diffuse * .05)


def tail(gun: Gun, index: int, seconds: float = 2.3) -> np.ndarray:
    """Outdoor decay after the shot, without its transient. Starts 40 ms after the trigger."""
    takes = _takes(gun.mid)
    take = pitch(_late_report(takes[index % len(takes)]), gun.tail_pitch * (1 + .02 * (index - 1)))
    quiet = take[-int(.35 * RATE):]
    dry = denoise(cut(take, .03, seconds), 1.4, .03, quiet)
    dry = compress(to_peak(dry, 0), -30, 2.2, .003, .15)
    wet = _air(cut(take, 0, .12), seconds * .8, 90 + index)
    x = mix((to_peak(dry, 0), 0, 0), (to_peak(wet, 0), -7, .02))
    x = eq(eq(highpass(cut(x, 0, seconds), 75), 260, -3, .8), 5000, 4, .7, "high")
    x = decay(width(x, 1.5), seconds * 1.35, .25)
    return fade(to_rms(x, -14, .1), .02, seconds * .35)


def far(gun: Gun, index: int, seconds: float = 1.9) -> np.ndarray:
    """A report from 60 m and more: no edge, a soft pop, then a rolling boom. Mono."""
    takes = _takes(gun.mid)
    take = pitch(_late_report(takes[index % len(takes)]), gun.pitch * .94)
    pop = lowpass(cut(take, 0, .16), 1900)
    roll = lowpass(_air(cut(take, 0, .2), seconds, 200 + index, 1500), 1500)
    real = lowpass(denoise(cut(take, 0, seconds), 1.4, .03, take[-int(.35 * RATE):]), 2300)
    x = mix((to_peak(pop, 0), 0, 0), (to_peak(roll, 0), -5, .01), (to_peak(compress(to_peak(real, 0), -28, 3), 0), -4, 0))
    x = mono(eq(highpass(cut(x, 0, seconds), 60), 120, 3, .8))
    return fade(to_peak(drive(to_peak(decay(x, seconds * 1.1, .15), 0), 1.6), -1), .001, seconds * .3)


def world_shot(gun: Gun, index: int) -> np.ndarray:
    """What bystanders hear up close: the shot without the shooter's private low thump. Mono."""
    x = mono(shot(gun, index))
    x = mix((eq(highpass(x, 95), 3000, 3, .7), 0, 0), (mono(cut(tail(gun, index), 0, .55)), -7, .03))
    return fade(to_peak(limit(x * 1.3, -1), -1), 0, .25)


def suppressed(index: int) -> np.ndarray:
    """Suppressed shot: gas hiss and the action, no crack."""
    take = _takes(GUNS["carbine"].near)[index % 4]
    puff = decay(to_peak(bandpass(noise(.2, 2, 300 + index), 500, 5200), 0), .13)
    low = lowpass(cut(take, 0, .16), 900)
    action = cut(handling(["ar15/cue_charge_fwd_1", "ar15/cue_charge_back_0", "ar15/cue_charge_fwd_0"][index % 3]), 0, .14)
    x = mix((to_peak(low, 0), -2, 0), (fade(width(puff, .7), 0, .08), -4, .001), (to_peak(action, 0), -14, .028),
            (fade(decay(sweep(.12, 140, 60, .03), .1), .001, .03), -5, .001))
    return fade(to_peak(drive(to_peak(cut(x, 0, .3), 0), 1.8), -2), 0, .1)


def _cue(name: str, level: float = -14, tune: float = 1.0, gain_low: float = 2.0) -> np.ndarray:
    """Clean one handling recording and set its level. A little low end stops metal parts from sounding thin."""
    x = highpass(handling(name), 90)
    x = trim(eq(denoise(pitch(x, tune), 1.2, .12), 240, gain_low, .8), .1, .002)
    return fade(to_rms(mono(x), level, .02, -2), .0008, .05)


def handling_clips() -> dict[str, np.ndarray]:
    """Reload phases, dry fire, switches and rattles, named `<action>.<set>.<n>`."""
    out: dict[str, np.ndarray] = {}
    knock = lambda f, s: fade(decay(sweep(.12, f * 2, f, .012), s), .001, .02)  # hand or magazine weight
    for i in range(3):
        tune = [1, .965, 1.035][i]
        ar, pick = f"ar15/cue_%s_{i % 2}", lambda n: n % (i % 3)
        out[f"magout.long.{i}"] = mix((_cue(ar % "mag_out", -13, tune), 0, .03), (_cue("pistol/cue_mag_release_2", -18, tune), 0, 0),
                                      (knock(110, .08), -17, .035))
        out[f"magin.long.{i}"] = mix((_cue(ar % "mag_slide_in", -17, tune), 0, 0), (_cue(ar % "mag_seat", -10, tune), 0, .13),
                                     (knock(130, .1), -9, .135))
        out[f"pull.long.{i}"] = _cue(ar % "charge_back", -13, tune)
        out[f"charge.long.{i}"] = mix((_cue(ar % "charge_fwd", -10, tune), 0, 0), (knock(150, .07), -11, .012))
        out[f"magout.pistol.{i}"] = mix((_cue(pick("pistol/cue_mag_release_%d"), -14, tune), 0, 0), (_cue(f"pistol/cue_mag_out_{i % 2}", -14, tune), 0, .04))
        out[f"magin.pistol.{i}"] = mix((_cue("pistol/cue_mag_slide_in_0", -17, tune), 0, 0), (_cue(f"pistol/cue_mag_seat_{i % 2}", -11, tune), 0, .1),
                                       (knock(170, .06), -13, .105))
        out[f"pull.pistol.{i}"] = _cue(f"pistol/cue_rack_back_{i % 2}", -13, tune * .92)
        out[f"charge.pistol.{i}"] = mix((_cue(f"pistol/cue_rack_fwd_{i % 2}", -11, tune * .9), 0, 0), (knock(190, .05), -14, .01))
        out[f"pumpback.{i}"] = mix((_cue(pick("pump/cue_pump_back_%d"), -10, .93), 0, 0), (knock(120, .08), -11, .02))
        out[f"pumpforward.{i}"] = mix((_cue(pick("pump/cue_pump_fwd_%d"), -9, .93), 0, 0), (knock(140, .08), -10, .03))
        out[f"insert.{i}"] = mix((_cue(ar % "mag_slide_in", -15, .9 * tune), 0, 0), (_cue(f"pistol/cue_mag_seat_{i % 2}", -13, .85 * tune), 0, .07))
        out[f"boltback.{i}"] = mix((_cue(pick("bolt/cue_bolt_lift_%d"), -14), 0, 0), (_cue(pick("bolt/cue_bolt_back_%d"), -11), 0, .07))
        out[f"boltforward.{i}"] = mix((_cue(pick("bolt/cue_bolt_fwd_%d"), -11), 0, 0), (_cue(pick("bolt/cue_bolt_down_%d"), -11), 0, .15), (knock(140, .06), -13, .155))
        out[f"dry.{i}"] = _cue(["ar15/cue_dry_0", "ar15/cue_dry_1", "pistol/cue_dry_1"][i], -13)
        out[f"mode.{i}"] = fade(cut(_cue(pick("pistol/cue_dry_%d"), -17, 1.25), 0, .1), 0, .03)
        # The bolt locking open on an empty magazine: a short, hollow metal ring over the last shots.
        out[f"hollow.{i}"] = cut(mix((_cue(ar % "charge_fwd", -12, 1.3), 0, 0), (eq(_cue("bolt/cue_bolt_down_0", -14, 1.5 * tune), 3100, 8, 4), 0, .004)), 0, .16)
    return out
