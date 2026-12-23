/**
 * What smoke grenades hide. The cloud on screen is made of particles (fx/FxSystem.js). Here each cloud is a
 * simple dome, so that soldiers, aim assist and the crosshair can ask whether smoke is in the way.
 *
 * A look is blocked when it passes through enough smoke in total. So two people right next to each other
 * still see each other inside a cloud, and the thin edge hides nothing.
 */
import * as THREE from 'three';
import { SMOKE } from './definitions.js';

const { smoothstep } = THREE.MathUtils;

export class SmokeScreens {
  constructor() { this.list = []; }

  /** Start a cloud on the ground at `position`. It keeps being fed for `seconds`. */
  add(position, seconds = SMOKE.seconds) { this.list.push({ x: position.x, y: position.y, z: position.z, age: 0, seconds }); }

  update(step) {
    for (let i = this.list.length - 1; i >= 0; i -= 1) {
      const cloud = this.list[i];
      cloud.age += step;
      if (cloud.age > cloud.seconds + SMOKE.linger) this.list.splice(i, 1);
    }
  }

  /** Radius of a cloud now: it swells at the start and thins out at the end. */
  radius({ age, seconds }) {
    return SMOKE.radius * smoothstep(age, 0, SMOKE.fill) * (1 - smoothstep(age, seconds, seconds + SMOKE.linger));
  }

  /** @returns {boolean} true when nobody at `a` can make out somebody at `b` through the smoke */
  blocks(a, b) {
    let through = 0;
    for (const cloud of this.list) {
      through += chord(a, b, cloud, this.radius(cloud));
      if (through > SMOKE.opaque) return true;
    }
    return false;
  }

  clear() { this.list.length = 0; }
}

/** Metres of the line from `a` to `b` inside a ball that sits partly in the ground. */
function chord(a, b, centre, radius) {
  if (radius <= 0) return 0;
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, length = Math.hypot(dx, dy, dz);
  if (length < 1e-6) return 0;
  const x = a.x - centre.x, y = a.y - centre.y - radius * SMOKE.lift, z = a.z - centre.z;
  const middle = -(x * dx + y * dy + z * dz) / length;
  const half = radius * radius - (x * x + y * y + z * z - middle * middle);
  if (half <= 0) return 0;
  const reach = Math.sqrt(half);
  return Math.max(0, Math.min(length, middle + reach) - Math.max(0, middle - reach));
}
