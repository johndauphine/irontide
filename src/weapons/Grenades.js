/**
 * Thrown fragmentation grenades: ballistic flight, bounces with friction, and the explosion.
 * Flight uses short raycasts instead of a rigid body, so throws are predictable.
 */
import * as THREE from 'three';
import { GRAVITY } from '../shared/constants.js';
import { GRENADE } from './definitions.js';

const POOL = 6;
const _d = new THREE.Vector3(), _n = new THREE.Vector3(), _q = new THREE.Quaternion(), _axis = new THREE.Vector3(), _aim = new THREE.Vector3();

export class Grenades {
  constructor(ctx) { this.ctx = ctx; this.list = []; }

  /** @param {THREE.BufferGeometry} geometry @param {THREE.Material} material */
  build(geometry, material) {
    for (let i = 0; i < POOL; i += 1) {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = mesh.receiveShadow = true; mesh.visible = false; mesh.name = 'frag';
      mesh.layers.enable(29); // Moving shadow caster, see render/lighting.js.
      this.ctx.scene.add(mesh);
      this.list.push({ mesh, active: false, velocity: new THREE.Vector3(), spin: new THREE.Vector3(), fuse: 0, resting: false, quiet: 0 });
    }
  }

  /** @param {THREE.Vector3} position @param {THREE.Vector3} velocity @param {number} fuse seconds left */
  throw(position, velocity, fuse) {
    const item = this.list.find((g) => !g.active) ?? this.list[0];
    item.active = item.mesh.visible = true; item.resting = false; item.fuse = fuse; item.quiet = 0;
    item.mesh.position.copy(position); item.velocity.copy(velocity);
    item.spin.set(9 + Math.random() * 6, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 6);
    this.ctx.events.emit('grenade:thrown', { position: item.mesh.position, radius: GRENADE.radius, damage: GRENADE.damage, source: 'player', velocity });
  }

  fixedUpdate(step) {
    for (const item of this.list) {
      if (!item.active) continue;
      item.fuse -= step; item.quiet -= step;
      if (item.fuse <= 0) { this.#explode(item); continue; }
      if (!item.resting) this.#fly(item, step);
    }
  }

  #fly(item, step) {
    const { velocity, mesh } = item, { physics } = this.ctx;
    velocity.y += GRAVITY * 0.72 * step; // Slightly lighter than the player, so arcs stay readable.
    _d.copy(velocity).multiplyScalar(step);
    const length = _d.length();
    if (length > 1e-5) {
      _aim.copy(_d).divideScalar(length);
      const hit = physics?.raycast?.(mesh.position, _aim, length + GRENADE.size);
      if (hit && hit.kind !== 'enemy') {
        _n.copy(hit.normal);
        if (_n.dot(_aim) > 0) _n.negate();
        const into = velocity.dot(_n);
        // Split the speed into the surface and along it: the first bounces, the second is rubbed off.
        velocity.addScaledVector(_n, -into).multiplyScalar(GRENADE.friction).addScaledVector(_n, -into * GRENADE.bounce);
        mesh.position.copy(hit.point).addScaledVector(_n, GRENADE.size);
        item.spin.multiplyScalar(0.55);
        if (item.quiet <= 0 && Math.abs(into) > 0.9) { item.quiet = 0.06; this.ctx.events.emit('grenade:bounce', { position: mesh.position, surface: hit.surface, speed: Math.abs(into), source: 'player' }); }
        if (hit.kind === 'prop') physics.applyImpulse?.(hit, _axis.copy(_aim).multiplyScalar(0.4 * Math.abs(into)));
        if (velocity.lengthSq() < 0.10 && _n.y > 0.6) { item.resting = true; velocity.set(0, 0, 0); }
      } else mesh.position.add(_d);
    }
    if (!physics && mesh.position.y < GRENADE.size) { mesh.position.y = GRENADE.size; velocity.y *= -GRENADE.bounce; velocity.x *= GRENADE.friction; velocity.z *= GRENADE.friction; }
    _axis.copy(item.spin); const speed = _axis.length();
    if (speed > 0.05) mesh.quaternion.premultiply(_q.setFromAxisAngle(_axis.divideScalar(speed), speed * step));
  }

  #explode(item) {
    item.active = item.mesh.visible = false;
    this.explodeAt(item.mesh.position, 'player');
  }

  /** Damage, impulse and events of one blast. */
  explodeAt(position, source = 'player') {
    const { enemies, player, physics, events } = this.ctx; // fx listens to the event.
    const centre = _aim.copy(position); centre.y += 0.12;
    for (const enemy of [...(enemies?.list ?? [])]) {
      const target = enemy.head?.isVector3 ? _d.copy(enemy.head).setY(enemy.head.y - 0.45) : _d.copy(enemy.position).setY(enemy.position.y + 1.1);
      const share = this.#exposure(centre, target);
      if (share > 0) enemy.hit?.({ damage: GRENADE.damage * share, point: target.clone(), direction: _n.subVectors(target, centre).normalize().clone(), bone: 'spine', source, explosion: true });
    }
    if (player?.alive && player.eye) {
      const share = this.#exposure(centre, _d.copy(player.eye).setY(player.eye.y - 0.4));
      if (share > 0) player.damage?.(GRENADE.playerDamage * share, position, source);
    }
    physics?.explode?.(position, GRENADE.radius, GRENADE.impulse);
    events.emit('explosion', { position: position.clone(), radius: GRENADE.radius, damage: GRENADE.damage, source });
  }

  /** 0..1 by distance. Cover between the blast and the body blocks it. */
  #exposure(from, to) {
    const distance = from.distanceTo(to);
    if (distance > GRENADE.radius) return 0;
    _n.subVectors(to, from).divideScalar(Math.max(distance, 0.01));
    const hit = distance > 0.5 ? this.ctx.physics?.raycast?.(from, _n, distance - 0.3) : null;
    if (hit && hit.kind === 'static') return 0;
    const near = 1 - distance / GRENADE.radius;
    return Math.min(1, near * 1.55) ** 1.35;
  }

  clear() { for (const item of this.list) item.active = item.mesh.visible = false; }
}
