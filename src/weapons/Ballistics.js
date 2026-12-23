/**
 * Bullets: instant hits with spread, distance falloff and penetration.
 * Follows the hit chain of docs/CONTRACT.md: enemies receive `hit`, props an impulse, and the caller emits `weapon:fired`.
 */
import * as THREE from 'three';
import { GROUP } from '../shared/constants.js';
import { falloffAt, PENETRATION } from './definitions.js';

const MAX_CROSSINGS = 4;
const SOLIDS = { mask: GROUP.STATIC | GROUP.PROP };
const _origin = new THREE.Vector3(), _far = new THREE.Vector3(), _back = new THREE.Vector3(), _right = new THREE.Vector3(), _up = new THREE.Vector3(), _head = new THREE.Vector3();

/** Tilt a direction by a random angle inside a cone. Uses a centre-weighted distribution, so most shots land near the middle. */
export function scatter(direction, spread, out) {
  _right.set(direction.z, 0, -direction.x);
  if (_right.lengthSq() < 1e-6) _right.set(1, 0, 0);
  _right.normalize(); _up.crossVectors(_right, direction);
  const angle = Math.random() * Math.PI * 2, r = Math.tan(spread) * Math.sqrt(Math.random()) * (0.55 + 0.45 * Math.random());
  return out.copy(direction).addScaledVector(_right, Math.cos(angle) * r).addScaledVector(_up, Math.sin(angle) * r).normalize();
}

const isHead = (hit) => {
  if (hit.bone) return /head|neck|helmet/i.test(hit.bone);
  const head = hit.ref?.head;
  return !!head?.isVector3 && _head.copy(head).distanceTo(hit.point) < 0.2;
};
const isLimb = (bone) => !!bone && /arm|hand|leg|thigh|calf|foot|shin/i.test(bone);

export class Ballistics {
  constructor(ctx) { this.ctx = ctx; this.struck = new Set(); }

  /**
   * Fire one bullet and apply its damage.
   * @returns {THREE.Vector3} where the bullet stopped, for the tracer. Hits are appended to `hits`.
   */
  trace(origin, direction, definition, hits, end) {
    const { physics } = this.ctx;
    let power = definition.power, scale = 1, travelled = 0;
    end.copy(origin).addScaledVector(direction, definition.range);
    if (!physics?.raycast) return end;
    _origin.copy(origin);
    this.struck.clear();
    const exclude = [];
    for (let crossing = 0; crossing <= MAX_CROSSINGS; crossing += 1) {
      const hit = physics.raycast(_origin, direction, definition.range - travelled, { exclude: exclude.length ? exclude : null });
      if (!hit) { end.copy(origin).addScaledVector(direction, definition.range); return end; }
      travelled += hit.distance;
      end.copy(hit.point);
      hit.exit = false; // Ray results are reused from a ring, including previous exit points.
      this.#apply(hit, direction, definition, scale, travelled);
      hits.push(hit);
      const material = PENETRATION[hit.surface] ?? PENETRATION.concrete;
      if (hit.kind === 'enemy') {
        exclude.push(hit.ref); // The same body is never hit twice by one bullet.
        power -= 0.45; scale *= material.keep;
        _origin.copy(hit.point);
      } else {
        const reach = Math.min(material.depth * power, definition.range - travelled);
        if (reach < 0.004) return end;
        // Only the far face of this same object counts. An enemy pressed against the back
        // of a sheet of metal must still be hit by the next forward ray.
        _far.copy(hit.point).addScaledVector(direction, reach);
        const exit = physics.raycast(_far, _back.copy(direction).negate(), reach, SOLIDS);
        if (!exit || exit.ref !== hit.ref || exit.body !== hit.body || exit.distance < 0.0005 || exit.distance > reach - 0.0005) return end;
        const depth = reach - exit.distance;
        power -= depth / material.depth; scale *= 1 - (1 - material.keep) * Math.min(1, 0.35 + depth / reach);
        exit.exit = true;
        hits.push(exit);
        end.copy(exit.point);
        _origin.copy(exit.point).addScaledVector(direction, 0.002);
        travelled += depth + 0.002;
      }
      if (power <= 0.02 || scale < 0.12 || travelled >= definition.range) return end;
    }
    return end;
  }

  #apply(hit, direction, definition, scale, distance) {
    const damage = definition.damage * falloffAt(definition.falloff, distance) * scale;
    if (hit.kind === 'enemy') {
      if (this.struck.has(hit.ref)) return;
      this.struck.add(hit.ref);
      const headshot = isHead(hit), factor = headshot ? definition.headshot : isLimb(hit.bone) ? definition.limb : 1;
      hit.headshot = headshot; hit.damage = damage * factor;
      hit.ref?.hit?.({ damage: hit.damage, point: hit.point, direction, bone: hit.bone, source: 'player', headshot, weapon: definition.id });
    } else if (hit.kind === 'prop') this.ctx.physics.applyImpulse?.(hit, _head.copy(direction).multiplyScalar(damage * 0.045));
  }
}
