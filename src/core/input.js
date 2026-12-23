/**
 * Keyboard, mouse and gamepad input, mapped to named actions.
 *
 * Systems read `input.down('fire')`, `input.pressed('reload')` (true for one frame) and
 * `input.look` (radians to turn this frame). The capture tool injects actions with
 * `input.inject(action, isDown)` and `input.injectLook(yaw, pitch)`.
 */
import { GamepadReader } from './gamepad.js';

const BINDINGS = {
  KeyW: 'forward', KeyS: 'back', KeyA: 'left', KeyD: 'right', Space: 'jump',
  ShiftLeft: 'sprint', KeyC: 'crouch', ControlLeft: 'crouch', KeyR: 'reload', KeyE: 'use', KeyF: 'use',
  KeyG: 'grenade', KeyH: 'smoke', KeyV: 'melee', Digit1: 'weapon1', Digit2: 'weapon2', Digit3: 'weapon3', KeyQ: 'swap',
  KeyT: 'inspect', KeyB: 'firemode', Tab: 'scoreboard', KeyP: 'pause', Mouse0: 'fire', Mouse2: 'ads', Mouse1: 'melee',
};
const RADIANS_PER_PIXEL = 0.0022;
/** Turn rate of a fully pushed stick at sensitivity 1, in radians per second. */
const STICK_RATE = { yaw: 3.6, pitch: 2.4 };

export class Input {
  #held = new Set();
  #reader = new GamepadReader();
  #pressed = new Set();
  #released = new Set();
  #mouse = { x: 0, y: 0 };

  constructor(canvas, settings, events) {
    this.canvas = canvas;
    this.settings = settings;
    this.events = events;
    /** Radians to turn this frame, before aim-down-sights scaling. */
    this.look = { yaw: 0, pitch: 0 };
    /** Analog movement, x is right and y is forward, length at most 1. */
    this.move = { x: 0, y: 0 };
    this.wheel = 0;
    /** Set false by menus so that gameplay ignores input. */
    this.enabled = true;
    /** True while the controller was used last. Decides button hints, vibration and aim assist. */
    this.usingPad = false;
    /** Set true by the interface while a "hold to ..." prompt is on screen, because X also reloads. */
    this.offered = false;

    addEventListener('keydown', () => { this.usingPad = false; });
    addEventListener('mousedown', () => { this.usingPad = false; });
    addEventListener('keydown', (e) => { if (BINDINGS[e.code]) { if (this.locked) e.preventDefault(); if (!e.repeat) this.#press(BINDINGS[e.code]); } });
    addEventListener('keyup', (e) => BINDINGS[e.code] && this.#release(BINDINGS[e.code]));
    addEventListener('mousedown', (e) => this.locked && this.#press(BINDINGS[`Mouse${e.button}`]));
    addEventListener('mouseup', (e) => this.#release(BINDINGS[`Mouse${e.button}`]));
    addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('wheel', (e) => { if (this.locked) this.wheel += Math.sign(e.deltaY); }, { passive: true });
    addEventListener('blur', () => [...this.#held].forEach((action) => this.#release(action)));
    addEventListener('mousemove', (e) => {
      // Chrome also reports moves of zero, for example when the page changes under a resting mouse.
      if (e.movementX || e.movementY) this.usingPad = false;
      if (!this.locked) return;
      // Browsers sometimes report one huge jump after the pointer locks. Drop it.
      if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
      this.#mouse.x += e.movementX; this.#mouse.y += e.movementY;
    });
    document.addEventListener('pointerlockchange', () => events.emit('input:lock', { locked: this.locked }));
  }

  /** The browser's snapshot of the controller in use, or null. */
  get pad() { return this.#reader.pad; }

  get locked() { return document.pointerLockElement === this.canvas; }

  /** Ask for pointer lock. Call from a click handler. */
  async lock() {
    try { await this.canvas.requestPointerLock({ unadjustedMovement: true }); }
    catch { try { await this.canvas.requestPointerLock(); } catch { this.events.emit('input:lockfailed'); } }
  }
  unlock() { document.exitPointerLock?.(); }

  down(action) { return this.enabled && (this.#held.has(action) || this.#reader.held.has(action)); }
  pressed(action) { return this.enabled && this.#pressed.has(action); }
  released(action) { return this.enabled && this.#released.has(action); }

  inject(action, isDown) { isDown ? this.#press(action) : this.#release(action); }
  injectLook(yaw, pitch) { this.#mouse.x -= yaw / RADIANS_PER_PIXEL; this.#mouse.y -= pitch / RADIANS_PER_PIXEL; }

  /** Called by the engine before any system updates. */
  beginFrame(dt) {
    const sensitivity = RADIANS_PER_PIXEL * this.settings.get('sensitivity');
    const flip = this.settings.get('invertY') ? -1 : 1;
    this.look.yaw = -this.#mouse.x * sensitivity;
    this.look.pitch = -this.#mouse.y * sensitivity * flip;
    this.#mouse.x = this.#mouse.y = 0;
    this.move.x = (this.down('right') ? 1 : 0) - (this.down('left') ? 1 : 0);
    this.move.y = (this.down('forward') ? 1 : 0) - (this.down('back') ? 1 : 0);
    this.#pollPad(dt, flip);
    const length = Math.hypot(this.move.x, this.move.y);
    if (length > 1) { this.move.x /= length; this.move.y /= length; }
    if (!this.enabled) this.look.yaw = this.look.pitch = this.move.x = this.move.y = 0;
  }

  /** Called by the engine after every system has updated. */
  endFrame() { this.#pressed.clear(); this.#released.clear(); this.wheel = 0; }

  #press(action) { if (action && !this.#held.has(action)) { this.#held.add(action); this.#pressed.add(action); } }
  #release(action) { if (action && this.#held.delete(action)) this.#released.add(action); }

  #pollPad(dt, flip) {
    const { enabled, offered, settings } = this; const reader = this.#reader;
    if (!reader.poll(dt, { enabled, offered, deadZone: settings.get('padDeadZone') })) this.events.emit('input:padlost', { wasInUse: this.usingPad });
    if (reader.touched) this.usingPad = true;
    for (const action of reader.pressed) this.#pressed.add(action);
    for (const action of reader.released) this.#released.add(action);
    if (enabled && reader.pressed.has('next')) this.wheel += 1;
    const { left, right } = reader;
    this.move.x += left.x; this.move.y -= left.y;
    // A squared response gives fine aim near the centre of the stick.
    const rate = Math.hypot(right.x, right.y) * settings.get('padSensitivity') * dt;
    this.look.yaw -= right.x * rate * STICK_RATE.yaw;
    this.look.pitch -= right.y * rate * STICK_RATE.pitch * flip;
  }
}
