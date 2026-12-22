/**
 * Keyboard, mouse and gamepad input, mapped to named actions.
 *
 * Systems read `input.down('fire')`, `input.pressed('reload')` (true for one frame) and
 * `input.look` (radians to turn this frame). The capture tool injects actions with
 * `input.inject(action, isDown)` and `input.injectLook(yaw, pitch)`.
 */
const BINDINGS = {
  KeyW: 'forward', KeyS: 'back', KeyA: 'left', KeyD: 'right', Space: 'jump',
  ShiftLeft: 'sprint', KeyC: 'crouch', ControlLeft: 'crouch', KeyR: 'reload', KeyE: 'use', KeyF: 'use',
  KeyG: 'grenade', KeyV: 'melee', Digit1: 'weapon1', Digit2: 'weapon2', Digit3: 'weapon3', KeyQ: 'swap',
  KeyT: 'inspect', KeyB: 'firemode', Tab: 'scoreboard', KeyP: 'pause', Mouse0: 'fire', Mouse2: 'ads', Mouse1: 'melee',
};
/** Standard gamepad button index to action. */
const PAD = ['jump', 'crouch', 'reload', 'swap', 'grenade', 'grenade', 'ads', 'fire', 'scoreboard', 'pause', 'sprint', 'melee'];
const RADIANS_PER_PIXEL = 0.0022;
const DEAD_ZONE = 0.14;

export class Input {
  #held = new Set();
  #padHeld = new Set();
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

    addEventListener('keydown', (e) => { if (BINDINGS[e.code]) { if (this.locked) e.preventDefault(); if (!e.repeat) this.#press(BINDINGS[e.code]); } });
    addEventListener('keyup', (e) => BINDINGS[e.code] && this.#release(BINDINGS[e.code]));
    addEventListener('mousedown', (e) => this.locked && this.#press(BINDINGS[`Mouse${e.button}`]));
    addEventListener('mouseup', (e) => this.#release(BINDINGS[`Mouse${e.button}`]));
    addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('wheel', (e) => { if (this.locked) this.wheel += Math.sign(e.deltaY); }, { passive: true });
    addEventListener('blur', () => [...this.#held].forEach((action) => this.#release(action)));
    addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      // Browsers sometimes report one huge jump after the pointer locks. Drop it.
      if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
      this.#mouse.x += e.movementX; this.#mouse.y += e.movementY;
    });
    document.addEventListener('pointerlockchange', () => events.emit('input:lock', { locked: this.locked }));
  }

  get locked() { return document.pointerLockElement === this.canvas; }

  /** Ask for pointer lock. Call from a click handler. */
  async lock() {
    try { await this.canvas.requestPointerLock({ unadjustedMovement: true }); }
    catch { try { await this.canvas.requestPointerLock(); } catch { this.events.emit('input:lockfailed'); } }
  }
  unlock() { document.exitPointerLock?.(); }

  down(action) { return this.enabled && (this.#held.has(action) || this.#padHeld.has(action)); }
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
    this.#pollGamepad(dt, flip);
    const length = Math.hypot(this.move.x, this.move.y);
    if (length > 1) { this.move.x /= length; this.move.y /= length; }
    if (!this.enabled) this.look.yaw = this.look.pitch = this.move.x = this.move.y = 0;
  }

  /** Called by the engine after every system has updated. */
  endFrame() { this.#pressed.clear(); this.#released.clear(); this.wheel = 0; }

  #press(action) { if (action && !this.#held.has(action)) { this.#held.add(action); this.#pressed.add(action); } }
  #release(action) { if (action && this.#held.delete(action)) this.#released.add(action); }

  #pollGamepad(dt, flip) {
    const pad = navigator.getGamepads?.().find((p) => p?.connected);
    if (!pad) return;
    PAD.forEach((action, i) => {
      const isDown = pad.buttons[i]?.value > 0.35;
      if (isDown && !this.#padHeld.has(action)) { this.#padHeld.add(action); this.#pressed.add(action); }
      else if (!isDown && PAD.indexOf(action) === i && this.#padHeld.delete(action)) this.#released.add(action);
    });
    const axis = (i) => { const v = pad.axes[i] ?? 0; return Math.abs(v) < DEAD_ZONE ? 0 : (v - Math.sign(v) * DEAD_ZONE) / (1 - DEAD_ZONE); };
    this.move.x += axis(0); this.move.y -= axis(1);
    // A squared response gives fine aim near the centre of the stick.
    this.look.yaw -= axis(2) * Math.abs(axis(2)) * 3.6 * dt;
    this.look.pitch -= axis(3) * Math.abs(axis(3)) * 2.4 * dt * flip;
  }
}
