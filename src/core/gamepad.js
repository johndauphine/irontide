/**
 * Reads an Xbox controller, or any other pad that the browser reports in the "standard" layout.
 *
 * `Input` owns one instance and polls it once per frame. The class knows buttons and sticks but not
 * what the game does with them, except for the button table below. It has no DOM dependency apart
 * from `navigator.getGamepads`, which a test can replace.
 */
import { createLogger } from './logger.js';

const log = createLogger('gamepad');

/** Button numbers of the standard layout, by their Xbox names. */
export const BUTTON = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, VIEW: 8, MENU: 9, L3: 10, R3: 11, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };

/**
 * Which buttons cause each action, after the default layout of Call of Duty. X reloads and interacts, see
 * `RELOAD_TAP`. LB stays free: there it throws tactical equipment, which this game does not have, and a player
 * who expects a flashbang must not get a live fragmentation grenade. D-pad up and right are pings and
 * scorestreaks there, so here they hold two actions that have no button of their own in that layout.
 */
const ACTIONS = Object.entries({
  jump: [BUTTON.A], crouch: [BUTTON.B], use: [BUTTON.X], swap: [BUTTON.Y], grenade: [BUTTON.RB],
  ads: [BUTTON.LT], fire: [BUTTON.RT], scoreboard: [BUTTON.VIEW], pause: [BUTTON.MENU], sprint: [BUTTON.L3], melee: [BUTTON.R3],
  inspect: [BUTTON.UP], firemode: [BUTTON.LEFT], next: [BUTTON.RIGHT], view: [BUTTON.DOWN],
});
/** Triggers and buttons press at the first value and let go below the second, so a resting finger never flickers. */
const PRESS = 0.3, LET_GO = 0.2;
/** While something can be used, X reloads only when it is let go within this many seconds. */
const RELOAD_TAP = 0.25;
/** Worn sticks do not reach 1. From here on they count as fully pushed. */
const STICK_EDGE = 0.96;
/** Stick travel that counts as a hand on the controller. Above the drift of a worn stick. */
const TOUCHED = 0.4;

/**
 * Remove the dead zone of a stick and rescale the rest to 0..1. The zone is a circle: a square one
 * would pull diagonal aim onto the axes.
 * @param {{x: number, y: number}} out receives the result
 */
export function shapeStick(x, y, deadZone, out) {
  const length = Math.hypot(x, y);
  const amount = Math.min(1, Math.max(0, (length - deadZone) / (STICK_EDGE - deadZone)));
  out.x = length ? (x / length) * amount : 0;
  out.y = length ? (y / length) * amount : 0;
  return out;
}

export class GamepadReader {
  /** Actions held right now. */
  held = new Set();
  /** Actions that began or ended in the newest poll. */
  pressed = new Set();
  released = new Set();
  /** Sticks after the dead zone, each within the unit circle. Y points down, as the browser reports it. */
  left = { x: 0, y: 0 };
  right = { x: 0, y: 0 };
  /** The controller in use, or null. The browser hands out a new snapshot every frame, so never keep it. */
  pad = null;
  /** True when the newest poll found a button or a stick in use. */
  touched = false;
  #index = -1;
  #down = [];
  #blocked = new Set();
  #useHeld = 0;

  /**
   * @param {number} dt seconds since the last poll
   * @param {object} options
   * @param {boolean} options.enabled false while a menu is open. Buttons held then stay silent until they are
   *   let go, so the A that chooses "Resume" does not also make the player jump.
   * @param {boolean} options.offered true while the game shows a "hold to ..." prompt
   * @param {number} options.deadZone share of the stick travel to ignore
   * @returns {boolean} false when the controller in use has disappeared since the last poll
   */
  poll(dt, { enabled = true, offered = false, deadZone = 0.12 } = {}) {
    this.pressed.clear(); this.released.clear(); this.touched = false;
    const before = this.#index;
    this.pad = this.#choose();
    if (!this.pad) {
      this.#index = -1;
      if (before < 0) return true;
      log.info('controller disconnected');
      this.#reset();
      return false;
    }
    if (this.pad.index !== before) { this.#index = this.pad.index; this.#reset(); log.info(`controller in use: ${this.pad.id}`); }
    this.#readButtons(enabled);
    this.#readActions(dt, offered);
    const [lx = 0, ly = 0, rx = 0, ry = 0] = this.pad.axes;
    shapeStick(lx, ly, deadZone, this.left); shapeStick(rx, ry, deadZone, this.right);
    this.touched ||= Math.hypot(lx, ly) > TOUCHED || Math.hypot(rx, ry) > TOUCHED;
    return true;
  }

  /**
   * Stay with the current controller until another one is used. Pads with a layout of their own come last,
   * because headsets and wheels also report themselves as gamepads.
   */
  #choose() {
    let current = null, fallback = null;
    for (const pad of globalThis.navigator?.getGamepads?.() ?? []) {
      if (!pad?.connected) continue;
      if (pad.index === this.#index) current = pad;
      else if (pad.mapping === 'standard' && pad.buttons.some((button) => button.pressed)) return pad;
      if (!fallback || (fallback.mapping !== 'standard' && pad.mapping === 'standard')) fallback = pad;
    }
    return current ?? fallback;
  }

  #readButtons(enabled) {
    const { buttons } = this.pad;
    for (let i = 0; i < buttons.length; i += 1) {
      const isDown = buttons[i].value > (this.#down[i] ? LET_GO : PRESS);
      this.#down[i] = isDown;
      if (isDown) this.touched = true;
      if (!isDown) this.#blocked.delete(i); else if (!enabled) this.#blocked.add(i);
    }
  }

  #readActions(dt, offered) {
    for (const [action, buttons] of ACTIONS) {
      let isDown = false;
      for (const i of buttons) if (this.#down[i] && !this.#blocked.has(i)) isDown = true;
      if (isDown === this.held.has(action)) continue;
      if (isDown) { this.held.add(action); this.pressed.add(action); } else { this.held.delete(action); this.released.add(action); }
    }
    // X does two jobs. With nothing to use it reloads at once. Otherwise a tap reloads and a hold interacts.
    if (this.pressed.has('use')) { this.#useHeld = 0; if (!offered) { this.pressed.add('reload'); this.#useHeld = Infinity; } }
    else if (this.held.has('use')) this.#useHeld += dt;
    else if (this.released.has('use') && !this.#blocked.has(BUTTON.X) && this.#useHeld < RELOAD_TAP) this.pressed.add('reload');
  }

  /** Let go of everything, so that a controller that dies in a fight does not keep firing. */
  #reset() {
    for (const action of this.held) this.released.add(action);
    this.held.clear(); this.#down.length = 0; this.#blocked.clear();
    this.left.x = this.left.y = this.right.x = this.right.y = 0;
  }
}
