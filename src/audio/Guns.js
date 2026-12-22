/**
 * Everything around a shot: the player's layered shots and tails, weapon handling, enemy fire with a near and
 * a far layer, bullets passing the head, impacts and ricochets.
 */
import * as THREE from 'three';
import { ENEMY_GUNS, PLAYER_GUNS, impactGroup, shellGroup } from './catalog.js';

const BULLET_SPEED = 780;
const PASS_RADIUS = 4.2;
/** Level of the player's outdoor tail by space. Indoors the reverb takes over. */
const TAIL_LEVEL = { yard: 1, street: 1.05, alley: 0.9, hall: 0.4 };
const _path = new THREE.Vector3(), _near = new THREE.Vector3(), _back = new THREE.Vector3();

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const smooth = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };

export class Guns {
  constructor(system) {
    this.system = system;
    this.shotIndex = 0; this.lastShot = -9; this.lastPull = -9; this.tail = null; this.lastCasing = -9; this.handling = null;
  }

  get voices() { return this.system.voices; }
  get now() { return this.system.context.currentTime; }

  /** `weapon:fired`. */
  fired({ weapon, hits = [], suppressed = false }) {
    const { system, voices, now } = this, gun = PLAYER_GUNS[weapon?.id] ?? PLAYER_GUNS.carbine;
    const magazine = weapon?.definition?.magazine ?? weapon?.magazine ?? 30, ammo = weapon?.ammo ?? magazine;
    const gap = now - this.lastShot, burst = gap < 0.17;
    this.lastShot = now;
    this.shotIndex = burst ? this.shotIndex + 1 : 0;

    // The last quarter of a magazine loses weight and gains metal, so the ear knows before the eye does.
    const automatic = magazine >= 12, low = automatic ? clamp01(1 - (ammo - 1) / Math.min(7, magazine * 0.25)) : 0;
    const accent = this.shotIndex === 0 ? 1.04 : 0.95;
    voices.play(suppressed ? 'shot.suppressed' : `shot.${gun.shot}`, { volume: accent * (1 - 0.14 * low), rate: 1 + 0.03 * low });
    if (low > 0) voices.play('hollow', { volume: 0.35 + 0.75 * low, delay: 0.012, rate: 1 + 0.05 * low });
    if (ammo === 0 && automatic) voices.play('charge.long', { volume: 0.5, delay: 0.035, rate: 1.15 });

    // Every round restarts the tail and chokes the previous one, so only the last tail of a burst rings out.
    if (!suppressed) {
      voices.stop(this.tail, 0.09);
      this.tail = voices.play(`tail.${gun.shot}`, { volume: TAIL_LEVEL[system.acoustics.space] * (burst ? 0.5 : 1), delay: 0.03, fadeIn: 0.02 });
    }
    system.mixer.duck('ambience', 0.42, 0.25, 0.5);
    system.mixer.duck('music', 0.78, 0.2, 0.4);
    system.mixer.duck('foley', 0.7, 0.05, 0.08);

    // Shotgun pellets land together: three voices say everything nine would.
    let played = 0;
    for (const hit of hits) {
      if (!hit?.point || played >= 3) break;
      this.impact(hit.point, hit.kind === 'enemy' ? 'flesh' : hit.surface, hit.distance ?? 10, played ? 0.6 : 1);
      played += 1;
    }
    if (!system.ctx.fx) this.casing({ position: null, surface: 'concrete' }, 0.5);
  }

  /** A bullet strike, with a chance of a ricochet on hard surfaces. */
  impact(point, surface, travelled, volume = 1) {
    const delay = travelled / BULLET_SPEED;
    this.voices.play(impactGroup(surface), { position: point, volume, delay, travel: true });
    const chance = { metal: 0.3, concrete: 0.12, brick: 0.1, asphalt: 0.14 }[surface] ?? 0;
    if (Math.random() < chance) this.voices.play('ricochet', { position: point, volume, delay: delay + 0.01, travel: true });
  }

  /** `fx:casing`: a case touches the ground for the first time. */
  casing({ position, surface }, delay = 0) {
    if (this.now - this.lastCasing < 0.035) return;
    this.lastCasing = this.now;
    const id = this.system.ctx.weapons?.current?.id;
    const group = PLAYER_GUNS[id]?.shell === 'hull' ? 'shell.hull' : shellGroup(surface);
    this.voices.play(group, { position, delay, clear: true, volume: position ? 1 : 0.7 });
  }

  /** `weapon:reload` carries every hand movement that has an event in its animation clip. */
  reload({ weapon, phase, action }) {
    const gun = PLAYER_GUNS[weapon?.id] ?? PLAYER_GUNS.carbine, rate = gun.pitch ?? 1, { voices } = this;
    const play = (group, volume = 1) => voices.play(group, { rate, volume });
    switch (phase) {
      case 'start': play(action === 'draw' ? 'aim' : 'gear', 1.2); break;
      case 'magout': play(`magout.${gun.set}`); break;
      case 'magin': case 'insert': case 'shell':
        if (gun.shell) play('insert', 1.15); else play(`magin.${gun.set}`, 1.1);
        break;
      case 'pull': case 'boltback': play(weapon?.id === 'marksman' ? 'boltback' : `pull.${gun.set}`); break;
      case 'boltforward': play('boltforward', 1.1); break;
      case 'pumpback': play('pumpback', 1.15); break;
      case 'pumpforward': play('pumpforward', 1.2); break;
      case 'charge': play(gun.shell ? 'pumpforward' : weapon?.id === 'marksman' ? 'boltforward' : `charge.${gun.set}`, 1.15); break;
      case 'end': play('rattle', 1); break;
      default: break;
    }
  }

  empty({ weapon }) { this.voices.play('dry', { rate: weapon?.id === 'pistol' ? 1.1 : 1, volume: 0.9 }); }
  switched() { this.voices.play('cloth', { volume: 1.4 }); this.voices.play('gear', { volume: 1.6, delay: 0.09 }); this.voices.play('rattle', { volume: 1.1, delay: 0.24 }); }
  aim({ active }) { this.voices.play('aim', { volume: active ? 0.85 : 0.5, rate: active ? 1 : 0.92 }); }

  /** `enemy:fired`. Two layers cross-fade with distance, the bullet arrives before its report. */
  enemyFired({ enemy, origin, direction, end }) {
    const { system, voices } = this, from = origin ?? enemy?.position;
    if (!from) return;
    const kind = ENEMY_GUNS[enemy?.type?.id ?? enemy?.type] ?? 'rifle', ear = voices.listener;
    const distance = Math.hypot(from.x - ear.x, from.y - ear.y, from.z - ear.z);
    const close = 1 - smooth(20, 62, distance), far = smooth(9, 38, distance);
    if (close > 0.03) voices.play(`near.${kind}`, { position: from, volume: close, travel: true });
    if (far > 0.03) voices.play(`far.${kind}`, { position: from, volume: far, travel: true, clear: distance > 50 });
    if (distance < 14) system.mixer.duck('ambience', 0.6, 0.2, 0.5);
    if (direction && end) this.#pass(from, direction, end, ear, distance);
  }

  /** Crack and hiss of a bullet at its closest point to the head, then its strike if that is near. */
  #pass(from, direction, end, ear, distance) {
    const { voices } = this;
    _path.subVectors(end, from);
    const length = _path.length();
    if (length < 0.5) return;
    _path.divideScalar(length);
    const along = (ear.x - from.x) * _path.x + (ear.y - from.y) * _path.y + (ear.z - from.z) * _path.z;
    if (along > 4 && along < length + 1) {
      _near.copy(from).addScaledVector(_path, Math.min(along, length));
      const miss = Math.hypot(_near.x - ear.x, _near.y - ear.y, _near.z - ear.z);
      if (miss < PASS_RADIUS) {
        const delay = along / BULLET_SPEED, force = (1 - miss / PASS_RADIUS) ** 0.7;
        // Close passes crack, wider ones hiss. A little of both keeps bursts from sounding looped.
        voices.play('crack', { position: _near, volume: 0.35 + 0.65 * force, delay });
        if (Math.random() < 0.65) voices.play('whizz', { position: _near, volume: 0.4 + 0.6 * force, delay: Math.max(0, delay - 0.09) });
      }
    }
    const landing = Math.hypot(end.x - ear.x, end.y - ear.y, end.z - ear.z);
    if (landing > 1.1 && landing < 22 && length < 150) {
      _back.copy(end).addScaledVector(_path, -0.35);
      const hit = this.system.ctx.physics?.raycast?.(_back, _path, 0.9);
      if (hit && hit.kind !== 'enemy') this.impact(end, hit.surface, distance, 0.8);
    }
  }
}
