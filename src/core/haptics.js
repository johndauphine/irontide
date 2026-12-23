/**
 * Controller vibration. Listens to game events and plays one effect at a time: a shot shakes the right
 * trigger where the browser can do that, and everything else uses the two motors in the grips.
 * Silent while the mouse and keyboard are in use, or when the setting `vibration` is off.
 */
import { createLogger } from './logger.js';

const log = createLogger('haptics');
/** Durations in milliseconds, strengths 0..1. Strong is the low, heavy motor. */
const EFFECTS = {
  hurt: { duration: 180, strong: 0.55, weak: 0.4 },
  died: { duration: 600, strong: 1, weak: 0.6 },
  melee: { duration: 110, strong: 0.7, weak: 0.3 },
  empty: { duration: 40, strong: 0, weak: 0.35 },
};
const HARD_LANDING = 7.5; // m/s. An ordinary jump lands slower and stays silent.
const BLAST_REACH = 4.5; // An explosion is felt up to this many times its radius.
const clamp01 = (v) => Math.min(1, Math.max(0, v));

export class Haptics {
  #until = 0;
  #power = 0;

  constructor(ctx) {
    this.ctx = ctx;
    const { events } = ctx;
    events.on('weapon:fired', ({ weapon }) => {
      const flash = weapon?.definition?.flash ?? 1;
      this.play({ duration: 45 + 45 * flash, strong: clamp01(0.32 * flash ** 1.6), weak: clamp01(0.45 * flash), trigger: clamp01(0.55 * flash) });
    });
    events.on('weapon:empty', () => this.play(EFFECTS.empty));
    events.on('weapon:melee', ({ hit }) => { if (hit) this.play(EFFECTS.melee); });
    events.on('player:damaged', ({ amount = 0 }) => this.play({ ...EFFECTS.hurt, strong: clamp01(0.35 + amount / 60) }));
    events.on('player:died', () => this.play(EFFECTS.died));
    events.on('player:land', ({ speed = 0 }) => { if (speed > HARD_LANDING) this.play({ duration: 130, strong: clamp01(speed / 16), weak: 0.2 }); });
    events.on('explosion', ({ position, radius = 6 }) => {
      const eye = ctx.player?.eye;
      const near = position && eye ? 1 - eye.distanceTo(position) / (radius * BLAST_REACH) : 0;
      if (near > 0) this.play({ duration: 200 + 350 * near, strong: clamp01(0.25 + near), weak: near * 0.7 });
    });
    events.on('mode:state', ({ state }) => { if (state !== 'dead' && state !== 'playing') this.stop(); });
  }

  /**
   * @param {{duration: number, strong: number, weak: number, trigger?: number}} effect milliseconds and strengths
   *   0..1. `trigger` is the right trigger. A weaker effect never cuts off a stronger one that still runs.
   */
  play({ duration, strong, weak, trigger = 0 }) {
    const { input, settings } = this.ctx;
    const motor = input.usingPad ? input.pad?.vibrationActuator : null;
    if (!motor?.playEffect || !settings.get('vibration')) return;
    const now = performance.now(), power = Math.max(strong, weak * 0.6);
    if (now < this.#until && power < this.#power) return;
    this.#until = now + duration; this.#power = power;
    const effect = trigger && motor.effects?.includes?.('trigger-rumble') ? 'trigger-rumble' : 'dual-rumble';
    const params = { startDelay: 0, duration, strongMagnitude: strong, weakMagnitude: weak };
    if (effect === 'trigger-rumble') params.rightTrigger = trigger;
    this.#quietly(() => motor.playEffect(effect, params));
  }

  stop() {
    this.#until = 0;
    const motor = this.ctx.input.pad?.vibrationActuator;
    if (motor?.reset) this.#quietly(() => motor.reset());
  }

  /** Vibration is a nicety. A controller that refuses it must not disturb the game. */
  #quietly(action) {
    try { action()?.catch?.((error) => log.debug('no vibration', error)); } catch (error) { log.debug('no vibration', error); }
  }
}
