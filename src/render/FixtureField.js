/**
 * Irradiance from fixed work lights. Bake their falloff once into a small 3D texture
 * so the cost of illuminating a moving object is independent of the lamp count.
 */
import * as THREE from 'three';
import { shareTexture } from './chunks.js';
import { FIXTURE_GRID } from './lighting.js';

// Centred on the playable depot. Keep the outside texels black so clamping is safe.
const { width: WIDTH, height: HEIGHT, depth: DEPTH, cell: CELL } = FIXTURE_GRID;
const ORIGIN = new THREE.Vector3(...FIXTURE_GRID.origin);

/** Shared by the world, character and first-person shaders. */
export class FixtureField {
  constructor() {
    this.texture = shareTexture(new THREE.Data3DTexture(new Uint8Array(4), 1, 1, 1));
    this.texture.magFilter = this.texture.minFilter = THREE.LinearFilter;
    this.texture.needsUpdate = true;
  }

  /** Each light has a position, linear colour, range, power and optional wall normal. */
  bake(lamps) {
    const data = new Uint8Array(WIDTH * HEIGHT * DEPTH * 4);
    for (const { position, color, range, power, normal } of lamps) {
      const { x: cx, y: cy, z: cz } = position.clone().sub(ORIGIN).divideScalar(CELL).addScalar(-0.5);
      const radius = range / CELL;
      for (let z = Math.max(1, Math.ceil(cz - radius)); z <= Math.min(DEPTH - 2, cz + radius); z++) {
        for (let y = Math.max(1, Math.ceil(cy - radius)); y <= Math.min(HEIGHT - 2, cy + 1); y++) {
          for (let x = Math.max(1, Math.ceil(cx - radius)); x <= Math.min(WIDTH - 2, cx + radius); x++) {
            const dx = (x - cx) * CELL, dy = (y - cy) * CELL, dz = (z - cz) * CELL;
            const d2 = dx * dx + dy * dy + dz * dz;
            if (d2 > range * range) continue;
            // Downward reflectors. Back plates block spill into rooms behind wall fixtures.
            const front = normal ? THREE.MathUtils.smoothstep(normal.x * dx + normal.z * dz, -0.72, 0.02) : 1;
            const cone = THREE.MathUtils.smoothstep((0.65 - dy) / Math.sqrt(1 + d2), 0.1, 0.88);
            const fade = 1 - d2 / (range * range);
            const gain = 51 * front * power * cone * fade * fade / (1 + d2);
            const i = 4 * (x + WIDTH * (y + HEIGHT * z));
            data[i] = Math.min(255, data[i] + Math.round(gain * color.r));
            data[i + 1] = Math.min(255, data[i + 1] + Math.round(gain * color.g));
            data[i + 2] = Math.min(255, data[i + 2] + Math.round(gain * color.b));
          }
        }
      }
    }
    this.texture.dispose();
    this.texture.image = { data, width: WIDTH, height: HEIGHT, depth: DEPTH };
    this.texture.needsUpdate = true;
  }
}
