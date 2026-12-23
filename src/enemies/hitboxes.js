/**
 * Bullet tests against living soldiers: fifteen capsules per soldier around the posed bones.
 * Cheaper than keeping physics colliders in step, and exact for the frame that is on the screen.
 */
import { Vector3 } from 'three';
import { B } from './skeleton.js';

/** [hit bone, from joint, to joint, radius, extension past the end] */
const CAPSULES = [
  ['head', B.HEAD, B.HEAD, 0.118, 0], ['torso', B.SPINE2, B.NECK, 0.165, 0], ['torso', B.SPINE, B.SPINE2, 0.160, 0], ['torso', B.PELVIS, B.SPINE, 0.155, 0],
  ['torso', B.L_UPPER, B.R_UPPER, 0.085, 0],
  ['armL', B.L_UPPER, B.L_FORE, 0.062, 0], ['armL', B.L_FORE, B.L_HAND, 0.050, 0.35], ['armR', B.R_UPPER, B.R_FORE, 0.062, 0], ['armR', B.R_FORE, B.R_HAND, 0.050, 0.35],
  ['legL', B.L_THIGH, B.L_CALF, 0.092, 0], ['legL', B.L_CALF, B.L_FOOT, 0.066, 0.1], ['legL', B.L_FOOT, B.L_TOE, 0.050, 0.6],
  ['legR', B.R_THIGH, B.R_CALF, 0.092, 0], ['legR', B.R_CALF, B.R_FOOT, 0.066, 0.1], ['legR', B.R_FOOT, B.R_TOE, 0.050, 0.6],
];
const Y = new Vector3(0, 1, 0);
const hitA = new Vector3(), hitB = new Vector3();
const _o = new Vector3(), _d = new Vector3(), _a = new Vector3(), _b = new Vector3(), _ab = new Vector3(), _ao = new Vector3(), _p = new Vector3(), _n = new Vector3();

/** Distance along a unit ray to a capsule, or Infinity. */
function rayCapsule(origin, direction, a, b, radius) {
  _ab.subVectors(b, a); _ao.subVectors(origin, a);
  const abab = _ab.lengthSq();
  if (abab > 1e-8) {
    const abd = _ab.dot(direction), abo = _ab.dot(_ao);
    const qa = abab - abd * abd, qb = abab * _ao.dot(direction) - abo * abd, qc = abab * _ao.lengthSq() - abo * abo - radius * radius * abab;
    const h = qb * qb - qa * qc;
    if (h < 0) return Infinity;
    const t = (-qb - Math.sqrt(h)) / Math.max(qa, 1e-9), y = abo + t * abd;
    if (y > 0 && y < abab) return t > 0 ? t : Infinity;
    if (y >= abab) _ao.subVectors(origin, b);
  }
  const b2 = direction.dot(_ao), c2 = _ao.lengthSq() - radius * radius, h2 = b2 * b2 - c2;
  if (h2 < 0) return Infinity;
  const t2 = -b2 - Math.sqrt(h2);
  return t2 > 0 ? t2 : Infinity;
}

/** Hits are pooled because a shotgun asks many times per frame and callers keep them until the next frame. */
const ring = Array.from({ length: 48 }, () => ({ point: new Vector3(), normal: new Vector3(), direction: new Vector3(), distance: 0, surface: 'flesh', kind: 'enemy', ref: null, bone: 'torso' }));
let next = 0;

/** @returns the nearest hit in the contract shape, or null. */
export function raycastSoldiers(soldiers, origin, direction, maxDistance, exclude = null) {
  let best = maxDistance, target = null, bone = null;
  for (const soldier of soldiers) {
    // A round can pass through a shoulder and the torso, or kill someone before the next pellet.
    // Skip the whole soldier up front so a rejected near hit never hides a second soldier behind him.
    if (!soldier.alive || (Array.isArray(exclude) ? exclude.includes(soldier) : soldier === exclude)) continue;
    // Bounding sphere first.
    _p.copy(soldier.position); _p.y += 0.95; _p.sub(origin);
    const along = _p.dot(direction);
    if (along < -1.4 || along - 1.4 > best || _p.lengthSq() - along * along > 1.96) continue;
    const { position } = soldier.rig.skeleton, { hipYaw } = soldier.rig;
    // Work in skeleton space, including the heavy's uniform size change. Keep t in world metres.
    _o.copy(origin).sub(soldier.position).applyAxisAngle(Y, -hipYaw).divideScalar(soldier.scale);
    _d.copy(direction).applyAxisAngle(Y, -hipYaw);
    for (const part of CAPSULES) {
      const [name, from, to, radius, extra] = part;
      _a.copy(position[from]); _b.copy(position[to]);
      if (name === 'head') { _b.set(0, 0.115, -0.03).applyQuaternion(soldier.rig.skeleton.rotation[B.HEAD]).add(_a); _a.lerp(_b, 0.75); }
      if (extra) _b.addScaledVector(_p.subVectors(_b, _a), extra);
      const t = rayCapsule(_o, _d, _a, _b, radius) * soldier.scale;
      if (t < best) { best = t; target = soldier; bone = name; hitA.copy(_a); hitB.copy(_b); }
    }
  }
  if (!target) return null;
  const hit = ring[next]; next = (next + 1) % ring.length;
  hit.distance = best; hit.ref = target; hit.bone = bone; hit.direction.copy(direction);
  hit.point.copy(origin).addScaledVector(direction, best);
  _p.copy(hit.point).sub(target.position).applyAxisAngle(Y, -target.rig.hipYaw).divideScalar(target.scale);
  _ab.subVectors(hitB, hitA);
  const s = Math.max(0, Math.min(1, _n.subVectors(_p, hitA).dot(_ab) / Math.max(_ab.lengthSq(), 1e-9)));
  hit.normal.copy(_p).sub(hitA).addScaledVector(_ab, -s).normalize().applyAxisAngle(Y, target.rig.hipYaw);
  return hit;
}
