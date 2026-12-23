/**
 * Thrown grenades, fragmentation and smoke: ballistic flight, bounces with friction, and the explosion or cloud.
 * Flight uses short raycasts instead of a rigid body, so throws are predictable.
 */
import * as THREE from 'three';
import { GRAVITY } from '../shared/constants.js';
import { GRENADE, SMOKE } from './definitions.js';
import { SmokeScreens } from './SmokeScreens.js';

const POOL = { frag: 6, smoke: 3 };
const _d = new THREE.Vector3(), _n = new THREE.Vector3(), _q = new THREE.Quaternion(), _axis = new THREE.Vector3(), _aim = new THREE.Vector3();

export class Grenades {
  constructor(ctx) {
    this.ctx = ctx; this.list = [];
    /** Clouds that block sight. */
    this.screens = new SmokeScreens();
  }

  /** @param {'frag'|'smoke'} kind @param {{geometry: THREE.BufferGeometry, material: THREE.Material}} model */
  build(kind, { geometry, material }) {
    for (let i = 0; i < POOL[kind]; i += 1) {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = mesh.receiveShadow = true; mesh.visible = false; mesh.name = kind;
      mesh.layers.enable(29); // Moving shadow caster, see render/lighting.js.
      this.ctx.scene.add(mesh);
      this.list.push({ kind, mesh, active: false, velocity: new THREE.Vector3(), spin: new THREE.Vector3(), fuse: 0, burning: false, resting: false, quiet: 0 });
    }
  }

  /** @param {THREE.Vector3} position @param {THREE.Vector3} velocity @param {number} fuse seconds left @param {'frag'|'smoke'} kind */
  throw(position, velocity, fuse, kind = 'frag') {
    const own = (g) => g.kind === kind;
    // With all of them in use, take back the one that is closest to its end.
    const item = this.list.find((g) => own(g) && !g.active) ?? this.list.filter(own).reduce((a, b) => (b.fuse < a.fuse ? b : a));
    item.burning = false;
    item.active = item.mesh.visible = true; item.resting = false; item.fuse = fuse; item.quiet = 0;
    item.mesh.position.copy(position); item.velocity.copy(velocity);
    item.spin.set(9 + Math.random() * 6, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 6);
    const frag = kind === 'frag';
    this.ctx.events.emit('grenade:thrown', { kind, position: item.mesh.position, radius: frag ? GRENADE.radius : SMOKE.radius, damage: frag ? GRENADE.damage : 0, source: 'player', velocity });
  }

  fixedUpdate(step) {
    this.screens.update(step);
    for (const item of this.list) {
      if (!item.active) continue;
      item.fuse -= step; item.quiet -= step;
      if (item.kind === 'smoke') this.#smoke(item);
      else if (item.fuse <= 0) { this.#explode(item); continue; }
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
        if (item.quiet <= 0 && Math.abs(into) > 0.9) { item.quiet = 0.06; this.ctx.events.emit('grenade:bounce', { kind: item.kind, position: mesh.position, surface: hit.surface, speed: Math.abs(into), source: 'player' }); }
        if (hit.kind === 'prop') physics.applyImpulse?.(hit, _axis.copy(_aim).multiplyScalar(0.4 * Math.abs(into)));
        if (velocity.lengthSq() < 0.10 && _n.y > 0.6) { item.resting = true; velocity.set(0, 0, 0); }
      } else mesh.position.add(_d);
    }
    if (!physics && mesh.position.y < GRENADE.size) { mesh.position.y = GRENADE.size; velocity.y *= -GRENADE.bounce; velocity.x *= GRENADE.friction; velocity.z *= GRENADE.friction; }
    _axis.copy(item.spin); const speed = _axis.length();
    if (speed > 0.05) mesh.quaternion.premultiply(_q.setFromAxisAngle(_axis.divideScalar(speed), speed * step));
  }

  /** The cloud starts where the canister has come to rest, or after a while on a slope. The empty can stays until it clears. */
  #smoke(item) {
    if (item.burning) { if (item.fuse <= -SMOKE.seconds) { item.active = item.mesh.visible = false; } return; }
    if (item.fuse > 0 || (!item.resting && item.fuse > -SMOKE.fuse)) return;
    item.burning = true; item.fuse = 0;
    const { position } = item.mesh;
    this.screens.add(position);
    this.ctx.events.emit('grenade:smoke', { position: position.clone(), seconds: SMOKE.seconds, radius: SMOKE.radius, source: 'player' });
  }

  #explode(item) {
    item.active = item.mesh.visible = false;
    this.explodeAt(item.mesh.position, 'player');
  }

  /** Damage, impulse and events of one blast. */
  explodeAt(position, source = 'player') {
    const { player, physics, events } = this.ctx; // Effects, sound and the soldiers' own damage follow from the event.
    const centre = _aim.copy(position); centre.y += 0.12;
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

  clear() { this.screens.clear(); for (const item of this.list) item.active = item.mesh.visible = false; }
}
