/**
 * Voice pool: a fixed set of channels that play clips, flat or placed in the world.
 *
 * Channel: source -> low-pass -> gain -> (panner) -> bus, with a send to the reverb in front of the panner.
 * Distance is computed here rather than by the panner, because gain, air absorption, occlusion and the reverb
 * send all follow from it.
 */
import { mixOf } from './catalog.js';

const FLAT = 18, PLACED = 30;
/** Head-related panning costs several times more than equal power, so only the most important sounds get it. */
const HRTF_VOICES = 10;
const SOUND_SPEED = 343;
const OPEN = 20000;

/** Cut-off frequency in Hz after `distance` metres of air (warm, humid, a little dusty). */
const airTone = (distance) => Math.max(900, OPEN * Math.exp(-distance / 46));
const jitter = (amount) => 1 + (Math.random() * 2 - 1) * amount;

class Channel {
  constructor(context, mixer, placed) {
    this.placed = placed;
    this.tone = context.createBiquadFilter();
    this.tone.type = 'lowpass'; this.tone.Q.value = 0.4;
    this.level = context.createGain();
    this.wet = context.createGain();
    this.tone.connect(this.level);
    this.tone.connect(this.wet);
    this.wet.connect(mixer.send);
    this.out = this.level;
    if (placed) {
      this.panner = context.createPanner();
      this.panner.rolloffFactor = 0; this.panner.distanceModel = 'linear';
      this.panner.panningModel = 'equalpower';
      this.level.connect(this.panner);
      this.out = this.panner;
    }
    this.bus = null; this.source = null; this.group = ''; this.priority = -1; this.loud = 0; this.serial = 0; this.until = 0;
    this.position = { x: 0, y: 0, z: 0 };
  }
}

export class Voices {
  /**
   * @param {BaseAudioContext} context
   * @param {import('./Mixer.js').Mixer} mixer
   * @param {import('./SoundBank.js').SoundBank} bank
   */
  constructor(context, mixer, bank) {
    this.context = context; this.mixer = mixer; this.bank = bank;
    this.flat = Array.from({ length: FLAT }, () => new Channel(context, mixer, false));
    this.placed = Array.from({ length: PLACED }, () => new Channel(context, mixer, true));
    this.listener = { x: 0, y: 1.7, z: 0 };
    /** Playback speed of world sounds in slow motion. */
    this.rate = 1;
    /** Set by the acoustics: (position, priority) -> 0 (clear) to 1 (blocked). */
    this.occlusion = () => 0;
    this.serial = 0; this.turn = 0; this.stolen = 0; this.dropped = 0;
  }

  get active() { let n = 0; for (const c of this.flat) if (c.source) n += 1; for (const c of this.placed) if (c.source) n += 1; return n; }

  /**
   * Play a variation of a group.
   * @param {string} group for example `impact.metal`
   * @param {{position?: {x,y,z}, volume?: number, rate?: number, delay?: number, tone?: number, index?: number,
   *   travel?: boolean, fadeIn?: number, clear?: boolean, wet?: number, at?: number}} [options]
   *   `travel` delays by the speed of sound, `clear` skips the occlusion test, `at` is an absolute start time.
   * @returns {{channel, serial} | null} a handle for `stop` and `level`
   */
  play(group, options = {}) {
    const clip = this.bank.pick(group, options.index ?? null);
    if (!clip) return null;
    const { position = null, volume = 1, rate = 1, delay = 0, tone = OPEN, travel = false, fadeIn = 0, clear = false, wet = 1 } = options;
    const mix = mixOf(group), now = this.context.currentTime;
    let gain = mix.gain * volume * (mix.vary ? jitter(0.09) : 1), cutoff = tone, distance = 0, blocked = 0, send = mix.wet * wet;
    if (position) {
      distance = Math.hypot(position.x - this.listener.x, position.y - this.listener.y, position.z - this.listener.z);
      if (distance > mix.far) return null;
      blocked = clear || mix.dry ? 0 : this.occlusion(position, mix.priority);
      gain *= this.#falloff(mix, distance) * (1 - 0.55 * blocked);
      cutoff = Math.min(cutoff, airTone(distance), blocked > 0 ? OPEN * (0.045 / Math.max(0.045, blocked)) ** 0.95 : OPEN);
      // Far sounds are mostly reflections: the send falls more slowly than the direct sound.
      send *= 1 + Math.min(1.4, distance / 30) + blocked * 0.5;
    }
    if (gain < 0.0012) return null;
    const channel = this.#claim(position ? this.placed : this.flat, group, mix, gain);
    if (!channel) { this.dropped += 1; return null; }

    let when = Math.max(now, options.at ?? now) + delay + (travel ? distance / SOUND_SPEED / this.rate : 0);
    if (channel.source) { this.#cut(channel, now); when = Math.max(when, now + 0.008); }
    const source = this.context.createBufferSource();
    source.buffer = clip.buffer;
    const speed = rate * (mix.vary ? jitter(mix.vary) : 1), scaled = mix.bus !== 'interface' && mix.bus !== 'music';
    source.playbackRate.value = speed * (scaled ? this.rate : 1);
    const { level, wet: reverb, tone: filter } = channel;
    filter.frequency.cancelScheduledValues(now); filter.frequency.setValueAtTime(cutoff, now + (when > now + 0.02 ? 0.01 : 0));
    level.gain.cancelScheduledValues(now); reverb.gain.cancelScheduledValues(now);
    if (fadeIn > 0) { level.gain.setValueAtTime(0, when); level.gain.linearRampToValueAtTime(gain, when + fadeIn); } else level.gain.setValueAtTime(gain, Math.max(now, when - 0.002));
    reverb.gain.setValueAtTime(gain * send, Math.max(now, when - 0.002));
    if (channel.bus !== mix.bus) {
      channel.out.disconnect(); channel.out.connect(this.mixer.buses[mix.bus]); channel.bus = mix.bus;
    }
    if (position) {
      const { panner } = channel, near = distance < 45 && mix.priority >= 4 && this.#hrtfCount() < HRTF_VOICES;
      const model = near ? 'HRTF' : 'equalpower';
      if (panner.panningModel !== model) panner.panningModel = model;
      this.#place(channel, position);
    }
    source.connect(filter);
    const serial = this.serial = (this.serial + 1) % 1e9;
    Object.assign(channel, { source, group, priority: mix.priority, loud: gain, serial, mix, volume: volume * mix.gain, speed, scaled, blocked, tail: when + clip.length / speed, until: when + clip.length / speed });
    if (clip.loop) {
      source.loop = true; source.loopStart = clip.start; source.loopEnd = clip.start + clip.length;
      channel.until = Infinity;
      source.start(when, clip.start);
    } else source.start(when, clip.start, clip.length);
    source.onended = () => { if (channel.serial === serial && channel.source === source) { source.disconnect(); channel.source = null; channel.priority = -1; } };
    return { channel, serial, clip, gain, when };
  }

  /** Fade a playing voice out. */
  stop(handle, seconds = 0.05) {
    if (!handle || handle.channel.serial !== handle.serial || !handle.channel.source) return;
    const now = this.context.currentTime, { level, wet, source } = handle.channel;
    for (const param of [level.gain, wet.gain]) {
      if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(now); else param.cancelScheduledValues(now);
      param.setTargetAtTime(0, now, seconds / 3);
    }
    try { source.stop(now + seconds * 1.6); } catch { /* already stopped */ }
    handle.channel.until = now + seconds;
  }

  /** Move the level of a playing voice, relative to its mix gain. */
  level(handle, volume, seconds = 0.2) {
    if (!handle || handle.channel.serial !== handle.serial || !handle.channel.source) return;
    handle.channel.level.gain.setTargetAtTime(mixOf(handle.channel.group).gain * volume, this.context.currentTime, seconds);
  }

  /** Stop everything on the world buses, for a restart. */
  silence(seconds = 0.15) {
    for (const channel of [...this.flat, ...this.placed]) {
      if (channel.source && channel.scaled && channel.until !== Infinity) this.stop({ channel, serial: channel.serial }, seconds);
    }
  }

  /** Follow the listener: refresh a few placed voices per frame, and all of them when the speed of time changes. */
  update(listener, timeRate) {
    this.listener = listener;
    const now = this.context.currentTime;
    if (Math.abs(timeRate - this.rate) > 0.004) {
      this.rate = timeRate;
      for (const list of [this.flat, this.placed]) for (const c of list) if (c.source && c.scaled) c.source.playbackRate.setTargetAtTime(c.speed * timeRate, now, 0.03);
    }
    for (let i = 0; i < 6; i += 1) {
      this.turn = (this.turn + 1) % PLACED;
      const c = this.placed[this.turn];
      if (!c.source || c.until - now < 0.12) continue;
      const distance = Math.hypot(c.position.x - listener.x, c.position.y - listener.y, c.position.z - listener.z);
      c.level.gain.setTargetAtTime(c.volume * this.#falloff(c.mix, distance) * (1 - 0.55 * c.blocked), now, 0.06);
    }
  }

  #falloff(mix, distance) {
    const past = Math.max(0, distance - mix.near);
    // The last fifth of the range fades to nothing, so that sounds do not pop in at the edge.
    return mix.near / (mix.near + (mix.slope ?? 1) * past) * Math.min(1, (mix.far - distance) / (mix.far * 0.2));
  }

  #place(channel, { x, y, z }) {
    const { panner } = channel;
    channel.position.x = x; channel.position.y = y; channel.position.z = z;
    if (panner.positionX) { panner.positionX.value = x; panner.positionY.value = y; panner.positionZ.value = z; } else panner.setPosition(x, y, z);
  }

  #hrtfCount() { let n = 0; for (const c of this.placed) if (c.source && c.panner.panningModel === 'HRTF') n += 1; return n; }

  /** A free channel, or the least important one. Also enforces the limit of voices per group. */
  #claim(pool, group, mix, gain) {
    let free = null, weakest = null, same = 0, oldest = null;
    const family = group.slice(0, (group.indexOf('.') + 1 || group.length + 1) - 1);
    for (const c of pool) {
      if (!c.source) { free ??= c; continue; }
      if (c.group.startsWith(family)) { same += 1; if (!oldest || c.serial < oldest.serial) oldest = c; }
      if (c.until === Infinity) continue;
      if (!weakest || c.priority < weakest.priority || (c.priority === weakest.priority && c.loud < weakest.loud)) weakest = c;
    }
    if (mix.limit && same >= mix.limit) { this.stolen += 1; return oldest; }
    if (free) return free;
    if (weakest && (weakest.priority < mix.priority || (weakest.priority === mix.priority && weakest.loud <= gain))) { this.stolen += 1; return weakest; }
    return null;
  }

  /** Free a channel within a few milliseconds without a click. */
  #cut(channel, now) {
    const { source } = channel, fade = this.context.createGain();
    // The old source leaves through its own small fade, because the channel gain is about to be reused.
    source.onended = null;
    source.disconnect();
    fade.gain.setValueAtTime(channel.loud, now); fade.gain.setTargetAtTime(0, now, 0.004);
    source.connect(fade); fade.connect(this.mixer.buses[channel.bus]);
    try { source.stop(now + 0.03); } catch { /* already stopped */ }
    source.onended = () => fade.disconnect();
    channel.source = null;
  }
}
