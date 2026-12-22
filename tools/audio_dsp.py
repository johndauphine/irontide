"""Small signal-processing toolbox shared by the audio build and check scripts.

Audio is float64 with shape (samples, channels) at 44.1 kHz. Every function returns a new array.
"""
from __future__ import annotations

import subprocess
from functools import lru_cache
from pathlib import Path

import numpy as np
from scipy import signal

RATE = 44100


@lru_cache(maxsize=96)
def _decode(path: str) -> np.ndarray:
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-ac", "2", "-ar", str(RATE), "-f", "f32le", "-"],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).reshape(-1, 2).astype(np.float64)


def load(path: str | Path) -> np.ndarray:
    """Decode any audio file to stereo."""
    return _decode(str(path)).copy()


def mono(x: np.ndarray) -> np.ndarray:
    """Average the channels, keeping two dimensions."""
    return x.mean(axis=1, keepdims=True)


def stereo(x: np.ndarray) -> np.ndarray:
    return np.repeat(x, 2, axis=1) if x.shape[1] == 1 else x


def db(value: float) -> float:
    """Decibels to linear gain."""
    return 10.0 ** (value / 20.0)


def peak(x: np.ndarray) -> float:
    return float(np.abs(x).max()) + 1e-12


def to_peak(x: np.ndarray, level: float = -1.0) -> np.ndarray:
    return x * (db(level) / peak(x))


def loudest_rms(x: np.ndarray, window: float = 0.05) -> float:
    """RMS of the loudest window. A better match for perceived level of short sounds than the peak."""
    n = max(1, min(len(x), int(window * RATE)))
    total = np.concatenate([[0.0], np.cumsum((x ** 2).mean(axis=1))])
    power = np.maximum(total[n:] - total[:-n], 0) / n
    return float(np.sqrt(power.max())) + 1e-12


def to_rms(x: np.ndarray, level: float, window: float = 0.05, ceiling: float = -1.0) -> np.ndarray:
    """Set the loudest window to `level` dB. Peaks above the ceiling are limited, not scaled."""
    return limit(x * (db(level) / loudest_rms(x, window)), ceiling)


def limit(x: np.ndarray, ceiling: float = -1.0, release: float = 0.03) -> np.ndarray:
    """Look-ahead peak limiter (2 ms)."""
    top = db(ceiling)
    need = np.minimum(1.0, top / np.maximum(np.abs(x).max(axis=1), 1e-9))
    if need.min() >= 1.0:
        return x.copy()
    ahead = int(0.002 * RATE)
    held = np.array([need[max(0, i - ahead // 4):i + ahead].min() for i in range(0, len(need), 16)])
    k = np.exp(-16 / (release * RATE))
    for i in range(1, len(held)):
        held[i] = min(held[i], 1 - (1 - held[i - 1]) * k)
    gain = np.interp(np.arange(len(x)), np.arange(len(held)) * 16, held)
    return np.clip(x * gain[:, None], -top, top)


def _sos(kind: str, freq, order: int = 2):
    return signal.butter(order, np.clip(np.asarray(freq, float) / (RATE / 2), 1e-4, 0.99), kind, output="sos")


def highpass(x, freq, order=2):
    return signal.sosfilt(_sos("high", freq, order), x, axis=0)


def lowpass(x, freq, order=2):
    return signal.sosfilt(_sos("low", freq, order), x, axis=0)


def bandpass(x, low, high, order=2):
    return signal.sosfilt(_sos("band", [low, high], order), x, axis=0)


def eq(x, freq: float, gain: float, q: float = 0.9, kind: str = "peak"):
    """RBJ biquad. `kind` is peak, low (shelf) or high (shelf)."""
    a, w = db(gain / 2), 2 * np.pi * freq / RATE
    c, alpha = np.cos(w), np.sin(w) / (2 * q)
    if kind == "peak":
        b0, b1, b2, a0, a1, a2 = 1 + alpha * a, -2 * c, 1 - alpha * a, 1 + alpha / a, -2 * c, 1 - alpha / a
    else:
        s, r = (1 if kind == "low" else -1), 2 * np.sqrt(a) * alpha
        b0 = a * ((a + 1) - s * (a - 1) * c + r)
        b1 = s * 2 * a * ((a - 1) - s * (a + 1) * c)
        b2 = a * ((a + 1) - s * (a - 1) * c - r)
        a0 = (a + 1) + s * (a - 1) * c + r
        a1 = -s * 2 * ((a - 1) + s * (a + 1) * c)
        a2 = (a + 1) + s * (a - 1) * c - r
    return signal.lfilter([b0 / a0, b1 / a0, b2 / a0], [1, a1 / a0, a2 / a0], x, axis=0)


def drive(x, amount: float):
    """Soft saturation normalised so that full scale stays full scale."""
    return np.tanh(x * amount) / np.tanh(amount)


def fade(x, fade_in: float = 0.001, fade_out: float = 0.02):
    y = x.copy()
    a, b = min(len(y), int(fade_in * RATE)), min(len(y), int(fade_out * RATE))
    if a:
        y[:a] *= np.linspace(0, 1, a)[:, None]
    if b:
        y[-b:] *= (0.5 + 0.5 * np.cos(np.linspace(0, np.pi, b)))[:, None]
    return y


def cut(x, start: float, length: float):
    a = max(0, int(start * RATE))
    y = x[a:a + int(length * RATE)]
    return np.pad(y, ((0, max(0, int(length * RATE) - len(y))), (0, 0)))


def decay(x, seconds: float, hold: float = 0.0):
    """Exponential decay envelope, -60 dB after `seconds`, starting after `hold`."""
    t = np.maximum(0, np.arange(len(x)) / RATE - hold)
    return x * (10 ** (-3 * t / seconds))[:, None]


def pitch(x, ratio: float):
    """Resample: ratio above 1 is higher and shorter, like tape."""
    if abs(ratio - 1) < 1e-3:
        return x.copy()
    n = int(len(x) / ratio)
    source = lowpass(x, RATE / 2 / ratio * 0.95, 4) if ratio > 1 else x
    at = np.arange(n) * ratio
    return np.stack([np.interp(at, np.arange(len(x)), source[:, c]) for c in range(x.shape[1])], axis=1)


def mix(*layers) -> np.ndarray:
    """Sum layers given as (audio, gain dB, start seconds)."""
    channels = max(l[0].shape[1] for l in layers)
    n = max(len(a) + int(t * RATE) for a, _, t in layers)
    out = np.zeros((n, channels))
    for a, g, t in layers:
        i = int(t * RATE)
        out[i:i + len(a)] += (stereo(a) if channels == 2 else a) * db(g)
    return out


def envelope(x, attack: float = 0.001, release: float = 0.05):
    """Peak follower across all channels, computed on blocks of 8 samples."""
    level = np.abs(x).max(axis=1)
    blocks = np.maximum.reduceat(level, np.arange(0, len(level), 8))
    up, down = np.exp(-8 / (attack * RATE)), np.exp(-8 / (release * RATE))
    out, e = np.empty(len(blocks)), 0.0
    for i, v in enumerate(blocks):
        k = up if v > e else down
        e = k * e + (1 - k) * v
        out[i] = e
    return np.interp(np.arange(len(level)), np.arange(len(blocks)) * 8, out)


def compress(x, threshold: float, ratio: float, attack: float = 0.002, release: float = 0.08):
    """Feed-forward compressor, without make-up gain."""
    level = 20 * np.log10(envelope(x, attack, release) + 1e-9)
    over = np.maximum(0, level - threshold)
    return x * db(-over * (1 - 1 / ratio))[:, None]


def denoise(x, amount: float = 1.6, floor: float = 0.06, noise: np.ndarray | None = None):
    """Spectral subtraction. The noise profile is the quietest tenth of frames unless given."""
    out = np.zeros_like(x)
    for c in range(x.shape[1]):
        _, _, z = signal.stft(x[:, c], RATE, nperseg=1024, noverlap=768)
        mag = np.abs(z)
        if noise is None:
            order = np.argsort(mag.sum(axis=0))
            profile = mag[:, order[:max(4, len(order) // 10)]].mean(axis=1, keepdims=True)
        else:
            _, _, n = signal.stft(noise[:, min(c, noise.shape[1] - 1)], RATE, nperseg=1024, noverlap=768)
            profile = np.abs(n).mean(axis=1, keepdims=True)
        gain = np.maximum(floor, 1 - amount * profile / (mag + 1e-12))
        gain = signal.medfilt2d(gain, (3, 5))
        _, y = signal.istft(z * gain, RATE, nperseg=1024, noverlap=768)
        out[:, c] = y[:len(x)] if len(y) >= len(x) else np.pad(y, (0, len(x) - len(y)))
    return out


def width(x, side: float):
    """Scale the side signal. 0 is mono, 1 unchanged, above 1 wider."""
    x = stereo(x)
    m, s = x.mean(axis=1), (x[:, 0] - x[:, 1]) / 2 * side
    return np.stack([m + s, m - s], axis=1)


def onsets(x, rise: float = 9.0, floor: float = -20.0, gap: float = 0.25) -> list[float]:
    """Times where the level jumps by `rise` dB within 40 ms and is within `floor` dB of the maximum."""
    n = RATE // 400
    m = len(x) // n
    level = np.abs(x[:m * n]).max(axis=1).reshape(m, n).max(axis=1) + 1e-9
    level = 20 * np.log10(level / level.max())
    found: list[float] = []
    for i in range(1, m):
        before = level[max(0, i - 16):i].max()
        if level[i] > floor and level[i] > before + rise and (not found or i / 400 - found[-1] > gap):
            segment = np.abs(x[i * n:(i + 1) * n]).max(axis=1)
            first = int(np.argmax(segment > segment.max() * 0.2))
            found.append((i * n + first) / RATE)
    return found


def make_loop(x, seconds: float, start: float = 0.0, fade_time: float = 1.0):
    """Cut a loop: the material before the start is cross-faded (equal power) into the end."""
    n, f = int(seconds * RATE), int(fade_time * RATE)
    y = x[int(start * RATE):int(start * RATE) + n + f].copy()
    if len(y) < n + f:
        raise ValueError(f"source too short for a loop of {seconds} s")
    t = np.linspace(0, np.pi / 2, f)[:, None]
    y[:f] = y[:f] * np.sin(t) + y[n:n + f] * np.cos(t)
    return y[:n]


def noise(seconds: float, channels: int = 1, seed: int = 0):
    return np.random.default_rng(seed).standard_normal((int(seconds * RATE), channels)) * 0.3


def sweep(seconds: float, start: float, end: float, fall: float):
    """Sine whose pitch falls exponentially from start to end with time constant `fall`."""
    t = np.arange(int(seconds * RATE)) / RATE
    freq = end + (start - end) * np.exp(-t / fall)
    return np.sin(2 * np.pi * np.cumsum(freq) / RATE)[:, None]


def convolve(x, impulse):
    x, impulse = stereo(x), stereo(impulse)
    return np.stack([signal.fftconvolve(x[:, c], impulse[:, c]) for c in range(2)], axis=1)


def spectrum(x, points=(31, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000)) -> list[float]:
    """Octave-band energy in dB relative to the total."""
    y = mono(x)[:, 0]
    power = np.abs(np.fft.rfft(y)) ** 2
    freq = np.fft.rfftfreq(len(y), 1 / RATE)
    total = power.sum() + 1e-20
    return [10 * np.log10(power[(freq >= p / 1.414) & (freq < p * 1.414)].sum() / total + 1e-9) for p in points]


def match(x, target: dict[int, float], most: float = 8.0):
    """Pull the octave balance toward `target` (dB per octave centre, any offset), by at most `most` dB.

    The correction is a minimum-phase filter, so it adds no ringing before a transient.
    """
    centres = np.array(sorted(target), float)
    now = np.array(spectrum(x, tuple(centres)))
    want = np.array([target[int(c)] for c in centres], float)
    delta = want - now
    delta = np.clip(delta - np.average(delta, weights=10 ** (want / 20)), -most, most)
    size = 4096
    freq = np.fft.rfftfreq(size, 1 / RATE)
    curve = np.interp(np.log2(np.maximum(freq, 10)), np.log2(centres), delta)
    log = np.fft.irfft(curve * np.log(10) / 20)
    fold = np.zeros(size)
    fold[0], fold[size // 2] = log[0], log[size // 2]
    fold[1:size // 2] = 2 * log[1:size // 2]
    ir = np.fft.irfft(np.exp(np.fft.rfft(fold)))[:2048] * np.linspace(1, 0, 2048) ** .5
    return np.stack([signal.fftconvolve(x[:, c], ir)[:len(x)] for c in range(x.shape[1])], axis=1)


def contour(x, points: list[tuple[float, float]], most: float = 14.0, window: float = 0.012):
    """Make the level follow a contour of (seconds, dB below the peak), changing gain by at most `most` dB.

    Recorded shots have gaps and echoes in the first 200 ms that read as a double hit once compressed.
    """
    n = int(window * RATE)
    power = np.convolve((x ** 2).mean(axis=1), np.hanning(n) / np.hanning(n).sum(), mode="same")
    level = 10 * np.log10(power + 1e-12)
    t = np.arange(len(x)) / RATE
    want = level[:int(0.01 * RATE)].max() + np.interp(t, *zip(*points))
    gain = np.clip(want - level, -most, most) * np.clip((t - 0.004) / 0.012, 0, 1)
    gain = np.convolve(np.pad(gain, n, mode="edge"), np.hanning(n) / np.hanning(n).sum(), mode="same")[n:-n]
    return x * db(gain)[:, None]
