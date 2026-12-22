/**
 * The signal path from the buses to the speakers.
 *
 *   weapons, foley, voices, ambience, reverb -> world (low-pass, ducking) -+
 *   music (low-pass, ducking) ---------------------------------------------+-> glue compressor -> limiter -> clip -> volume
 *   interface -------------------------------------------------------------+
 *
 * Works with an AudioContext and with an OfflineAudioContext, which tools/audio_render.py uses for measurements.
 */
import { SPACE_NAMES, createImpulse } from './impulses.js';

const OPEN = 20000;
const WORLD_BUSES = ['weapons', 'foley', 'voices', 'ambience'];

/** Slider position to gain. A square law feels even over the whole range. */
const taper = (value) => Math.max(0, Math.min(1, value)) ** 2;
/** DynamicsCompressorNode adds make-up gain that cannot be switched off. This is its inverse (Web Audio specification). */
const undoMakeup = (threshold, ratio) => (10 ** ((threshold - threshold / ratio) / 20)) ** 0.6;

export class Mixer {
  constructor(context) {
    this.context = context;
    this.buses = {};
    this.ducks = {};
    const gain = (value = 1) => { const node = context.createGain(); node.gain.value = value; return node; };
    const filter = (frequency, type = 'lowpass') => { const node = context.createBiquadFilter(); node.type = type; node.frequency.value = frequency; node.Q.value = 0.6; return node; };

    this.sum = gain();
    this.world = gain();
    this.worldTone = filter(OPEN);
    this.worldLevel = gain();
    this.world.connect(this.worldTone).connect(this.worldLevel).connect(this.sum);
    for (const name of WORLD_BUSES) { this.buses[name] = gain(); this.ducks[name] = gain(); this.buses[name].connect(this.ducks[name]).connect(this.world); }
    this.ducks.world = this.worldLevel;

    this.buses.music = gain();
    this.musicTone = filter(OPEN);
    this.ducks.music = gain();
    this.musicVolume = gain();
    this.buses.music.connect(this.musicTone).connect(this.ducks.music).connect(this.musicVolume).connect(this.sum);
    this.buses.interface = gain();
    this.interfaceVolume = gain();
    this.buses.interface.connect(this.interfaceVolume).connect(this.sum);
    this.effectsVolume = this.world.gain;

    // Reverb: sends arrive here and pass through the convolver of the current space.
    this.send = gain();
    const body = filter(130, 'highpass');
    this.send.connect(body);
    this.reverbIn = body;
    this.reverbOut = gain(1.05);
    this.reverbOut.connect(this.world);
    this.impulses = {};
    this.space = null;
    this.slot = null;

    const glue = this.glue = context.createDynamicsCompressor();
    glue.threshold.value = -16; glue.knee.value = 0; glue.ratio.value = 2.5; glue.attack.value = 0.02; glue.release.value = 0.12;
    const glueTrim = gain(undoMakeup(-16, 2.5) * 1.75);
    const limiter = this.limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -2.5; limiter.knee.value = 0; limiter.ratio.value = 20; limiter.attack.value = 0.001; limiter.release.value = 0.08;
    const limiterTrim = gain(undoMakeup(-2.5, 20));
    // The limiter lets the first half millisecond through. This curve is straight up to -3 dB and never passes -0.45 dB.
    const clip = context.createWaveShaper(), curve = new Float32Array(4097);
    for (let i = 0; i < curve.length; i += 1) {
      const x = (i / 2048 - 1) * 2, a = Math.abs(x), knee = 0.7, top = 0.95;
      curve[i] = Math.sign(x) * (a < knee ? a : knee + (top - knee) * Math.tanh((a - knee) / (top - knee)));
    }
    clip.curve = curve;
    const half = gain(0.5); // The curve covers inputs from -2 to 2.
    this.master = gain();
    this.sum.connect(glue).connect(glueTrim).connect(limiter).connect(limiterTrim).connect(half).connect(clip).connect(this.master).connect(context.destination);
  }

  /** Apply the three volume sliders. */
  setVolumes({ master, effects, music }) {
    const now = this.context.currentTime;
    this.master.gain.setTargetAtTime(taper(master), now, 0.02);
    this.effectsVolume.setTargetAtTime(taper(effects), now, 0.02);
    this.interfaceVolume.gain.setTargetAtTime(taper(effects), now, 0.02);
    // The default of 0.5 is meant to be unity here, so that music sits under the fight and can still be raised.
    this.musicVolume.gain.setTargetAtTime(taper(music) * 4 * 0.5, now, 0.02);
  }

  /** Lower a bus (or `world`, `music`) to `level`, hold it, and let it come back with time constant `release`. `delay` waits for a distant bang to arrive. */
  duck(name, level, hold, release, attack = 0.012, delay = 0) {
    const node = this.ducks[name];
    if (!node) return;
    const now = this.context.currentTime + delay, param = node.gain;
    if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(now); else param.cancelScheduledValues(now);
    param.setTargetAtTime(level, now, attack);
    param.setTargetAtTime(1, now + hold, release);
  }

  /** Muffle the world and the music to `frequency` over about `seconds`. */
  muffle(world, music, seconds) {
    const now = this.context.currentTime;
    this.worldTone.frequency.setTargetAtTime(Math.min(OPEN, world), now, seconds);
    this.musicTone.frequency.setTargetAtTime(Math.min(OPEN, music), now, seconds);
  }

  /** Compute one impulse response ahead of time, since a long one costs tens of milliseconds. @returns {boolean} work done */
  prepare() {
    const name = SPACE_NAMES.find((space) => !this.impulses[space]);
    if (name) this.impulses[name] = createImpulse(this.context, name);
    return Boolean(name);
  }

  /** Move the reverb to another space with an equal-power cross-fade. */
  setSpace(name, seconds = 1.1) {
    if (name === this.space) return;
    const { context } = this, now = context.currentTime, old = this.slot;
    this.space = name;
    this.impulses[name] ??= createImpulse(context, name);
    const convolver = context.createConvolver(), fader = context.createGain();
    convolver.buffer = this.impulses[name];
    fader.gain.value = old ? 0 : 1;
    this.reverbIn.connect(convolver).connect(fader).connect(this.reverbOut);
    if (old) {
      fader.gain.setTargetAtTime(1, now, seconds / 3);
      old.fader.gain.setTargetAtTime(0, now, seconds / 3);
      // The old tail has died away by then. Without this, convolvers would pile up.
      this.retired ??= [];
      this.retired.push({ ...old, at: now + seconds * 2.5 });
    }
    this.slot = { convolver, fader };
  }

  /** Free convolvers that have faded out. Call now and then. */
  tidy() {
    if (!this.retired?.length || this.retired[0].at > this.context.currentTime) return;
    const { convolver, fader } = this.retired.shift();
    try { this.reverbIn.disconnect(convolver); } catch { /* already gone */ }
    fader.disconnect();
  }
}
