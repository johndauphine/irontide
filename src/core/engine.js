/**
 * Engine: creates the shared context, starts the systems in order and runs the frame loop.
 *
 * Every system is a class with `constructor(ctx)` and optional `init()`, `fixedUpdate(step)`,
 * `update(dt, time)` and `lateUpdate(dt, time)`. See docs/CONTRACT.md.
 *
 * Harness mode (`?harness=1`) stops the loop. The capture tool then drives the game with
 * `window.__game.step(frames, dt)` and `window.__game.render()`.
 */
import * as THREE from 'three';
import { Assets } from './assets.js';
import { EventBus } from './events.js';
import { Haptics } from './haptics.js';
import { Input } from './input.js';
import { createLogger, logHistory } from './logger.js';
import { Settings } from './settings.js';
import { FIXED_STEP } from '../shared/constants.js';

const log = createLogger('engine');
const MAX_FRAME = 0.1; // Longest simulated frame, so a stall never launches the player through a wall.

/** Systems in update order: [context key, loader]. */
const SYSTEMS = [
  ['ui', () => import('../ui/UiSystem.js')],
  ['render', () => import('../render/RenderSystem.js')],
  ['physics', () => import('../physics/PhysicsSystem.js')],
  ['world', () => import('../world/WorldSystem.js')],
  ['player', () => import('../player/PlayerSystem.js')],
  ['weapons', () => import('../weapons/WeaponSystem.js')],
  ['enemies', () => import('../enemies/EnemySystem.js')],
  ['fx', () => import('../fx/FxSystem.js')],
  ['audio', () => import('../audio/AudioSystem.js')],
  ['mode', () => import('../game/GameMode.js')],
];

export class Engine {
  constructor(canvas, uiRoot) {
    this.params = new URLSearchParams(location.search);
    this.harness = this.params.has('harness');
    this.events = new EventBus();
    this.settings = new Settings(this.events);
    this.time = 0;
    this.timeScale = 1;
    this.paused = false;
    this.accumulator = 0;
    this.systems = [];

    /** Shared by every system. Other systems appear here under their key once constructed. */
    this.ctx = {
      engine: this, canvas, uiRoot, events: this.events, settings: this.settings,
      input: new Input(canvas, this.settings, this.events),
      assets: new Assets(this.events),
      scene: new THREE.Scene(),
      camera: new THREE.PerspectiveCamera(80, innerWidth / innerHeight, 0.05, 600),
      /** First-person arms and gun: drawn over the world with their own field of view. */
      viewScene: new THREE.Scene(),
      viewCamera: new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.01, 10),
      params: this.params,
    };
    this.ctx.haptics = new Haptics(this.ctx);
    this.ctx.camera.rotation.order = 'YXZ';
  }

  async start() {
    const only = this.params.get('only')?.split(','); // `?only=render,world` starts just those systems.
    for (const [key, load] of SYSTEMS) {
      if (only && !only.includes(key)) continue;
      try {
        const module = await load();
        const system = new module.default(this.ctx);
        this.ctx[key] = system;
        await system.init?.();
        this.systems.push([key, system]);
        this.events.emit('engine:system', { key, total: only?.length ?? SYSTEMS.length, started: this.systems.length });
      } catch (error) {
        // One broken system must not blank the game while others are being built.
        log.error(`system ${key} failed to start`, error);
        // The interface explains it. When the interface itself is missing, plain text has to do.
        if (this.ctx.ui) this.events.emit('engine:systemfailed', { key, error });
        else if (key === 'ui') { const note = document.createElement('p'); note.style.cssText = 'margin:5%;font:20px sans-serif;color:#eceeea'; note.textContent = 'IRONTIDE could not be downloaded completely. Check the connection and reload the page.'; this.ctx.uiRoot.replaceChildren(note); }
      }
    }
    // Heavy one-time drawing happens here, spread over frames, while the loading screen is still up.
    try { await this.ctx.render?.prepare?.(); } catch (error) { log.error('render preparation failed', error); }
    this.#exposeHarness();
    this.events.emit('engine:ready');
    if (!this.harness) { this.last = performance.now(); requestAnimationFrame(this.#frame); }
  }

  /** Advance the simulation by one frame of `dt` seconds. Does not draw. */
  simulate(dt) {
    const { input } = this.ctx;
    input.beginFrame(dt);
    const scaled = this.paused ? 0 : Math.min(dt, MAX_FRAME) * this.timeScale;
    this.accumulator += scaled;
    while (this.accumulator >= FIXED_STEP) {
      this.#each('fixedUpdate', FIXED_STEP);
      this.accumulator -= FIXED_STEP;
    }
    this.time += scaled;
    this.#each('update', scaled, this.time);
    this.#each('lateUpdate', scaled, this.time);
    input.endFrame();
  }

  render(dt = 0) { this.ctx.render?.draw(dt); }

  #frame = (now) => {
    requestAnimationFrame(this.#frame);
    const dt = Math.min((now - this.last) / 1000, MAX_FRAME);
    this.last = now;
    this.simulate(dt);
    this.render(dt);
  };

  #each(method, ...args) {
    for (const [key, system] of this.systems) {
      if (!system[method]) continue;
      try { system[method](...args); } catch (error) { this.#reportOnce(`${key}.${method}`, error); }
    }
  }

  #reported = new Set();
  /** A bug in a per-frame method would flood the log, so report each one once. */
  #reportOnce(where, error) {
    if (this.#reported.has(where)) return;
    this.#reported.add(where);
    log.error(`${where} threw`, error);
  }

  #exposeHarness() {
    globalThis.__game = {
      ctx: this.ctx, THREE, ready: true, logs: logHistory,
      step: (frames = 1, dt = 1 / 60) => { for (let i = 0; i < frames; i += 1) this.simulate(dt); },
      render: () => this.render(1 / 60),
      /** Put the camera anywhere. Freezes the player until `freeCamera(null)`. */
      freeCamera: (view) => { this.ctx.freeCamera = view; if (view) this.applyFreeCamera(); },
    };
  }

  /** Free camera for captures: {position:[x,y,z], target:[x,y,z], fov?, hideViewmodel?}. */
  applyFreeCamera() {
    const { camera, freeCamera } = this.ctx;
    camera.position.fromArray(freeCamera.position);
    camera.lookAt(new THREE.Vector3().fromArray(freeCamera.target));
    if (freeCamera.fov) { camera.fov = freeCamera.fov; camera.updateProjectionMatrix(); }
    camera.updateMatrixWorld();
  }
}
