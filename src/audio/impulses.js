/**
 * Synthesised impulse responses for the four kinds of space in Saltworks.
 *
 * Each one is a set of early reflections (walls at known distances) followed by noise that decays faster in the
 * highs than in the lows. `echo` adds late slaps, the sound of facades and container stacks across open ground.
 */
const SPACES = {
  street: { seconds: 1.7, low: 1.5, high: 0.75, start: 0.018, early: [0.009, 0.014, 0.021, 0.029, 0.036, 0.047], echo: [0.085, 0.14, 0.21], echoGain: 0.5, diffuse: 0.32, tone: 0.55 },
  yard: { seconds: 2.3, low: 2.0, high: 0.8, start: 0.06, early: [0.022, 0.041, 0.063], echo: [0.12, 0.19, 0.27, 0.38], echoGain: 0.65, diffuse: 0.2, tone: 0.5 },
  alley: { seconds: 1.0, low: 0.9, high: 0.55, start: 0.006, early: [0.004, 0.007, 0.011, 0.015, 0.019, 0.024, 0.03, 0.037], echo: [0.06], echoGain: 0.35, diffuse: 0.55, tone: 0.65 },
  hall: { seconds: 3.0, low: 2.9, high: 1.1, start: 0.02, early: [0.012, 0.019, 0.027, 0.034, 0.045, 0.058, 0.071], echo: [0.11, 0.165], echoGain: 0.4, diffuse: 0.75, tone: 0.42 },
};
export const SPACE_NAMES = Object.keys(SPACES);

/** Small seeded generator, so that every run sounds the same. */
function random(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** @returns {AudioBuffer} a stereo impulse response for `street`, `yard`, `alley` or `hall`. */
export function createImpulse(context, name) {
  const space = SPACES[name], rate = context.sampleRate, length = Math.floor(space.seconds * rate);
  const buffer = context.createBuffer(2, length, rate);
  for (let channel = 0; channel < 2; channel += 1) {
    const out = buffer.getChannelData(channel), next = random(name.length * 977 + channel * 131 + 7);
    const lowStep = 10 ** (-3 / (space.low * rate)), highStep = 10 ** (-3 / (space.high * rate));
    const first = Math.floor(space.start * rate), rise = Math.floor(0.03 * rate);
    let body = 0, low = space.diffuse, high = space.diffuse;
    for (let i = first; i < length; i += 1) {
      const white = next() * 2 - 1;
      body += (white - body) * 0.12; // One-pole split at about 1 kHz.
      const swell = Math.min(1, (i - first) / rise);
      out[i] = swell * (body * 2.1 * low + (white - body) * space.tone * high) * 0.5;
      low *= lowStep; high *= highStep;
    }
    const tap = (time, gain, width) => {
      const at = Math.floor(time * (1 + (next() - 0.5) * 0.16) * rate), n = Math.max(2, Math.floor(width * rate));
      const sign = next() > 0.5 ? 1 : -1;
      for (let k = 0; k < n && at + k < length; k += 1) out[at + k] += sign * gain * (1 - k / n) * (k === 0 ? 1 : (next() * 2 - 1) * 0.5);
    };
    space.early.forEach((time, i) => tap(time, 0.75 * 0.86 ** i, 0.0012));
    space.echo.forEach((time, i) => { for (let k = 0; k < 5; k += 1) tap(time + next() * 0.018, space.echoGain * 0.42 * 0.72 ** i, 0.004); });
    const end = Math.floor(rate * 0.1);
    for (let i = 0; i < end; i += 1) out[length - 1 - i] *= i / end;
  }
  return buffer;
}
