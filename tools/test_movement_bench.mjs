/**
 * Shared by the movement tests: a small level with the real physics and player systems, fake input
 * and the same fixed-step loop as the engine, all in Node.
 */
import * as THREE from 'three';
import { EventBus } from '../src/core/events.js';
import PhysicsSystem from '../src/physics/PhysicsSystem.js';
import PlayerSystem from '../src/player/PlayerSystem.js';
import { FIXED_STEP } from '../src/shared/constants.js';

export const V = (x, y, z) => new THREE.Vector3(x, y, z);

/** Input with the same interface as src/core/input.js. */
export class FakeInput {
  held = new Set(); hit = new Set(); look = { yaw: 0, pitch: 0 }; move = { x: 0, y: 0 };
  down(a) { return this.held.has(a); }
  pressed(a) { return this.hit.has(a); }
  press(a) { this.held.add(a); this.hit.add(a); }
  release(a) { this.held.delete(a); }
  tap(a) { this.press(a); this.release(a); }
}

/** A level with a floor and a player, plus helpers to add boxes and run frames. */
export class Bench {
  static async create({ floor = true, spawn = V(0, 0, 0), yaw = 0, settings = {} } = {}) {
    const bench = new Bench();
    const values = { fov: 80, headBob: 1, adsSensitivity: 0.75, toggleCrouch: true, ...settings };
    bench.events = new EventBus();
    bench.engine = { accumulator: 0, paused: false };
    bench.ctx = {
      events: bench.events, engine: bench.engine, input: new FakeInput(), settings: { get: (key) => values[key] },
      camera: new THREE.PerspectiveCamera(80, 16 / 9, 0.05, 600), world: { spawns: { player: { position: spawn, yaw } } },
    };
    bench.physics = bench.ctx.physics = new PhysicsSystem(bench.ctx);
    await bench.physics.init();
    if (floor) bench.box(200, 1, 200, 0, -0.5, 0, 'concrete');
    return bench;
  }

  start() {
    this.player = this.ctx.player = new PlayerSystem(this.ctx);
    this.player.init();
    this.run(0.2);
    return this;
  }

  box(w, h, d, x, y, z, surface = 'concrete', turn = null) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d));
    mesh.position.set(x, y, z);
    if (turn) mesh.rotation.set(...turn);
    mesh.updateMatrixWorld(true);
    this.physics.addStatic(mesh, surface);
    return mesh;
  }

  /** The same box as a triangle mesh, by adding one vertex the box detection does not know. */
  tris(w, h, d, x, y, z, turn = null) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d, 2, 2, 2));
    mesh.position.set(x, y, z);
    if (turn) mesh.rotation.set(...turn);
    this.physics.addStatic(mesh, 'concrete');
  }

  prop(w, h, d, x, y, z, options) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d));
    mesh.position.set(x, y, z);
    this.physics.addProp(mesh, options);
    return mesh;
  }

  /** Simulate `seconds` at `fps`, the way Engine.simulate does. */
  run(seconds, fps = 60, each = null) {
    const dt = 1 / fps;
    for (let i = 0; i < Math.round(seconds * fps); i += 1) {
      this.engine.accumulator += dt;
      while (this.engine.accumulator >= FIXED_STEP - 1e-9) {
        this.physics.fixedUpdate(FIXED_STEP);
        this.player?.fixedUpdate(FIXED_STEP);
        this.engine.accumulator -= FIXED_STEP;
      }
      this.physics.update(dt);
      this.player?.update(dt);
      this.ctx.input.hit.clear();
      this.ctx.input.look.yaw = this.ctx.input.look.pitch = 0;
      each?.(i * dt);
    }
    return this;
  }

  walk(x, y) { this.ctx.input.move.x = x; this.ctx.input.move.y = y; return this; }
  get feet() { return this.player.motor.position; }
  get speed() { return this.player.motor.speed; }
}
