/** Slow camera moves over the level behind the title. Each shot drifts a little, then dips to black. */
import * as THREE from 'three';
import { reducedMotion, setOpacity } from './dom.js';

const SHOT_SECONDS = 13;
const DIP_SECONDS = 0.7;
const DRIFT = 1.5; // Metres travelled in one shot.
// Open where the freighter, the two loading lanes and the old boiler house
// are visible together. Leave the left third clear for the menu.
const PORT = { position: [20.4, 14.2, 11.4], target: [-7.5, 7.4, 34.3], fov: 71 };
/** Views made for technical captures do not belong behind the title. */
const SKIP = /debug|top|map|overview_?tech|test/i;

export class TitleCamera {
  constructor(ctx, fade) {
    this.ctx = ctx; this.fade = fade; this.running = false;
    this.view = { position: [0, 2, 10], target: [0, 1, 0], fov: 50, hideViewmodel: true };
    this.a = new THREE.Vector3(); this.b = new THREE.Vector3(); this.side = new THREE.Vector3();
  }

  start() {
    if (this.running) return;
    const views = this.ctx.world?.views ?? {};
    this.views = [PORT, ...Object.entries(views).filter(([name]) => !SKIP.test(name)).map(([, view]) => view)];
    this.running = true; this.index = -1; this.until = 0;
  }

  stop() {
    if (!this.running) return;
    this.running = false; this.ctx.freeCamera = null; setOpacity(this.fade, 0);
    this.ctx.camera.fov = this.ctx.settings.get('fov'); this.ctx.camera.updateProjectionMatrix();
  }

  update(now) {
    if (!this.running) return;
    if (now >= this.until) { this.index = (this.index + 1) % this.views.length; this.until = now + SHOT_SECONDS; }
    const shot = this.views[this.index];
    const left = this.until - now; const k = 1 - left / SHOT_SECONDS;
    this.a.fromArray(shot.position); this.b.fromArray(shot.target);
    this.side.subVectors(this.b, this.a).setY(0).normalize();
    const travel = reducedMotion() ? 0 : (k - 0.5) * DRIFT * (this.index % 2 ? -1 : 1);
    // Sideways drift with a slight push in gives parallax without leaving open space.
    this.a.x += -this.side.z * travel; this.a.z += this.side.x * travel;
    this.a.addScaledVector(this.side, k * 0.5 * (reducedMotion() ? 0 : 1));
    this.a.toArray(this.view.position); this.b.toArray(this.view.target);
    this.view.fov = (shot.fov ?? 60) * 0.88;
    this.ctx.freeCamera = this.view;
    this.ctx.engine.applyFreeCamera();
    if (this.views.length > 1) setOpacity(this.fade, Math.max(0, 1 - left / DIP_SECONDS, 1 - (SHOT_SECONDS - left) / DIP_SECONDS));
  }
}
