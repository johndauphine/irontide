/**
 * Pool of short-lived point lights (muzzle flashes, explosions, sparks).
 *
 * three compiles the number of lights into every shader, so adding a light would stall the game. The
 * pool therefore keeps a fixed number of lights in both scenes, dark while unused. The shader skips
 * dark lights. Lights of the first-person scene follow in view space.
 */
import * as THREE from 'three';

const COUNT = 4;
const NEAR = 1.6; // Metres from the eye within which a light counts as belonging to the gun.

export class LightPool {
  constructor(scene, viewScene) {
    this.slots = Array.from({ length: COUNT }, () => {
      const world = new THREE.PointLight(0xffffff, 0, 14, 2), view = new THREE.PointLight(0xffffff, 0, 14, 2);
      scene.add(world); viewScene.add(view);
      return { world, view, power: 0, life: 0, age: 0 };
    });
  }

  /** Light up for `seconds`, fading out. The weakest running light is replaced when all are busy. */
  add(position, color, intensity, seconds = 0.06) {
    let best = this.slots[0];
    for (const slot of this.slots) if (slot.world.intensity < best.world.intensity) best = slot;
    best.world.position.copy(position);
    best.world.color.set(color); best.view.color.copy(best.world.color);
    // Range grows with power, so weak lights stay local and explosions reach far.
    best.world.distance = best.view.distance = THREE.MathUtils.clamp(3 + Math.sqrt(intensity) * 1.6, 4, 40);
    best.power = best.world.intensity = intensity; best.life = Math.max(seconds, 0.001); best.age = 0;
    best.fresh = true; // Drawn at full power at least once, however short it is.
  }

  update(dt, camera) {
    for (const slot of this.slots) {
      if (slot.power <= 0) continue;
      if (!slot.fresh) slot.age += dt;
      slot.fresh = false;
      const left = 1 - slot.age / slot.life;
      if (left <= 0) slot.power = 0;
      slot.world.intensity = slot.view.intensity = slot.power * Math.max(left, 0) ** 1.5;
      const { view } = slot;
      view.position.copy(slot.world.position).applyMatrix4(camera.matrixWorldInverse);
      const distance = view.position.length();
      if (distance < NEAR) {
        // The flash of the player's own gun sits centimetres from the barrel, where 1 / d^2 burns everything out.
        // On the model it becomes a weaker light half a metre further out, which keeps shape and colour.
        view.position.multiplyScalar(1 + 0.55 / Math.max(distance, 0.2)); view.position.y += 0.12;
        view.intensity *= 0.12;
      }
    }
  }
}
