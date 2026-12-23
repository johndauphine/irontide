/** The sound of a smoke grenade, made in code: the pop of the fuse, then gas that hisses and slowly dies away. */

/** @returns {AudioBuffer} mono, `seconds` long */
export function createHiss(context, seconds) {
  const rate = context.sampleRate, length = Math.floor(seconds * rate);
  const buffer = context.createBuffer(1, length, rate), out = buffer.getChannelData(0);
  let low = 0, lower = 0, flutter = 0;
  for (let i = 0; i < length; i += 1) {
    const t = i / rate, white = Math.random() * 2 - 1;
    low += (white - low) * 0.55; lower += (white - lower) * 0.10; // The band between them is the gas.
    flutter += (Math.random() * 2 - 1 - flutter) * 0.0006; // Slow, irregular pressure.
    const gas = Math.min(1, t / 0.12) * (0.35 + 0.65 * Math.exp(-t / 2.5)) * Math.min(1, (seconds - t) / 2.5);
    const pop = Math.exp(-t / 0.018);
    out[i] = (low - lower) * gas * (0.5 + 9 * flutter) + lower * pop * 1.6;
  }
  return buffer;
}
