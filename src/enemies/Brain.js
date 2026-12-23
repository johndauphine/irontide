/**
 * Decides what one soldier does. `think` runs about seven times per second and picks a state and a
 * goal. `act` runs every frame and moves, aims and shoots.
 *
 * States: patrol, investigate, engage (from cover, or in the open when there is none), suppress,
 * flank, push, retreat, evade (grenade). Reloading happens inside any state.
 */
import * as THREE from 'three';
import { GROUP } from '../shared/constants.js';
import { damp, wrapAngle } from './SoldierRig.js';

const { clamp, lerp } = THREE.MathUtils;
const random = (a, b) => a + Math.random() * (b - a);
const Y = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0);
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3(), _eye = new THREE.Vector3(), _target = new THREE.Vector3();
const GROUND = { mask: GROUP.STATIC }, SOLID = { mask: GROUP.STATIC | GROUP.PROP };
/** Sideways aiming error in metres at the target, on top of the angular spread. */
const AIM_WANDER = 0.30;
const VIEW_COSINE = Math.cos(THREE.MathUtils.degToRad(65));
const RELOAD_SECONDS = 2.5;
const PLAYER_RADIUS = 0.30;

export class Brain {
  /** @param {import('./Soldier.js').Soldier} soldier @param {import('./Squad.js').Squad} squad */
  constructor(soldier, squad) { this.soldier = soldier; this.squad = squad; this.wish = new THREE.Vector3(); this.velocity = soldier.velocity; }

  reset() {
    const { stats } = this.soldier;
    this.state = 'patrol'; this.since = 0;
    this.path = null; this.goal = null; this.pace = 'walk';
    this.cover = null; this.post = null; this.peeking = false; this.peekTimer = random(0.2, 0.8);
    this.awareness = 0; this.visible = false; this.visibleFor = 0; this.lostFor = 99; this.reaction = random(0.28, 0.6);
    this.ammo = stats.magazine; this.reloading = -1; this.burst = 0; this.shotTimer = 0; this.idle = 0; this.pause = random(0.2, 0.7);
    this.stunned = 0; this.thinkTimer = Math.random() * 0.15; this.wait = 0; this.exposedFor = 0; this.stuck = 0;
    this.sinceLook = 0; this.sightTime = 0;
    this.aimYaw = this.soldier.rig.hipYaw; this.aimPitch = 0;
    this.strafe = Math.random() < 0.5 ? -1 : 1; this.strafeTimer = 0; this.groundTimer = 0; this.groundY = this.soldier.position.y;
    this.home = this.soldier.position.clone(); this.danger = null;
  }

  get player() { return this.soldier.ctx.player; }
  get distance() { return this.squad.known ? this.soldier.position.distanceTo(this.squad.known) : Infinity; }

  // ---------------------------------------------------------------- events

  onHit({ source, direction }) {
    this.stunned = Math.max(this.stunned, random(0.18, 0.38));
    this.burst = 0; this.awareness = 1; this.sightTime = 0;
    this.squad.stopShooting(this);
    const player = this.player;
    if (player?.alive !== false && (source === player || source === 'player' || !this.squad.known)) this.squad.report(player?.eye ?? _a.copy(this.soldier.position).addScaledVector(direction, -12), 1.5);
    const { health, maxHealth, stats } = this.soldier;
    if (health < maxHealth * 0.4 && this.state !== 'retreat' && Math.random() > stats.boldness) this.#enter('retreat');
    else if (this.state === 'patrol' || this.state === 'investigate') this.#enter('engage');
    else if (this.post && !this.peeking && Math.random() < 0.5) this.#leaveCover(); // This place is not safe.
    else if (this.peeking) { this.peeking = false; this.peekTimer = random(0.7, 1.6); }
  }

  onDeath() { this.squad.forget(this); }

  /** Heard something at a place. */
  hear(position, error) {
    this.squad.report(position, error);
    if (this.state === 'patrol') { this.awareness = Math.max(this.awareness, 0.4); this.#enter('investigate'); }
  }

  /** A grenade landed close by. */
  evade(position) {
    if (this.state === 'evade') return;
    this.squad.bark(this, 'grenade');
    this.danger = position.clone(); this.#enter('evade');
  }

  // ---------------------------------------------------------------- frame

  update(dt) {
    this.since += dt; this.wait -= dt;
    this.stunned = Math.max(0, this.stunned - dt);
    this.thinkTimer -= dt; this.sinceLook += dt;
    if (this.thinkTimer <= 0 && this.squad.mayThink()) {
      this.thinkTimer = random(0.12, 0.17);
      this.#look(this.sinceLook); this.sinceLook = 0;
      this.#think();
    }
    this.#move(dt);
    this.#aim(dt);
    this.#shoot(dt);
  }

  #enter(state) {
    if (this.state === state) return;
    this.squad.flankers.delete(this);
    if (state !== 'engage' || this.state !== 'flank') this.#leaveCover();
    this.state = state; this.since = 0; this.peeking = false; this.path = null; this.goal = null;
    if (state === 'flank') { this.squad.flankers.add(this); this.squad.bark(this, 'flank'); }
  }

  #leaveCover() { this.squad.release(this); this.post = null; this.peeking = false; }

  /** Eyes: distance, view cone, line of sight, and a reaction time that is longer far away and off centre. */
  #look(interval) {
    const { soldier, squad, player } = this;
    if (!player || player.alive === false || !player.eye) { this.visible = false; this.lostFor += interval; return; }
    _eye.copy(soldier.head);
    _a.subVectors(player.eye, _eye); const distance = _a.length(); _a.divideScalar(distance || 1);
    _b.set(-Math.sin(this.aimYaw), 0, -Math.cos(this.aimYaw));
    const cone = this.awareness >= 1 ? -0.2 : VIEW_COSINE;
    let sees = distance < 75 && (_a.dot(_b) > cone || distance < 2.5) && squad.spots(_eye, player.eye);
    // The chest alone may be visible over low cover.
    if (!sees && this.visible) sees = distance < 75 && squad.spots(_eye, _c.copy(player.eye).setY(player.eye.y - 0.45));
    if (sees) {
      const speed = (player.stance === 'crouch' ? 0.6 : 1) * (player.sprinting ? 1.5 : 1) * clamp(1.4 - distance / 60, 0.35, 1.3);
      const before = this.awareness;
      this.awareness = Math.min(1, this.awareness + interval * speed / (this.reaction * (soldier.ctx.mode?.difficulty?.reaction ?? 1)));
      if (this.awareness >= 1) {
        squad.report(player.eye);
        if (before < 1) squad.bark(this, 'contact');
        this.visibleFor = this.visible ? this.visibleFor + interval : 0;
        this.visible = true; this.lostFor = 0;
        if (this.state === 'patrol' || this.state === 'investigate' || this.state === 'suppress') this.#enter('engage');
      }
    } else {
      this.visible = false; this.lostFor += interval; this.visibleFor = 0;
      if (this.lostFor > 6) this.awareness = Math.max(0.5, this.awareness - interval * 0.2);
    }
  }

  #think() {
    const { squad, soldier } = this, { stats } = soldier;
    const alerted = squad.known && squad.age < 14;
    if (this.player?.alive === false && this.state !== 'patrol') { squad.known = null; this.#enter('patrol'); }
    switch (this.state) {
      case 'patrol':
        this.pace = 'walk';
        if (alerted) { this.#enter('investigate'); break; }
        if (!this.goal && this.wait <= 0) {
          _a.copy(this.home).add(_b.set(random(-7, 7), 0, random(-7, 7)));
          if (soldier.ctx.world?.playable?.(_a) ?? true) this.goal = _a.clone(); else this.wait = 0.3;
        }
        break;
      case 'investigate':
        this.pace = this.distance > 20 ? 'run' : 'combat';
        if (this.visible) { this.#enter('engage'); break; }
        if (!this.goal && this.wait <= 0) {
          const centre = squad.known ?? this.player?.position;
          if (!centre) { this.#enter('patrol'); break; }
          const spread = clamp(2 + squad.age * 0.6, 3, 12);
          _a.copy(centre).setY(this.player?.position.y ?? soldier.position.y).add(_b.set(random(-spread, spread), 0, random(-spread, spread)));
          if (soldier.ctx.world?.playable?.(_a) ?? true) this.goal = _a.clone(); else this.wait = 0.15;
        }
        break;
      case 'engage': this.#engage(); break;
      case 'suppress':
        if (this.visible || squad.age > 5 || this.since > 4) this.#enter(this.visible ? 'engage' : 'investigate');
        break;
      case 'flank':
        this.pace = this.visible && this.distance < 16 ? 'combat' : 'sprint';
        if (!this.post && !this.goal) {
          this.post = squad.findCover(this, squad.known ?? this.player.eye, 'flank');
          if (!this.post) { this.#enter('push'); break; }
          this.goal = this.post.position;
        }
        if (this.since > 12 || (this.post && this.#at(this.post.position))) { squad.flankers.delete(this); this.state = 'engage'; this.since = 0; }
        break;
      case 'push': {
        this.pace = this.visible ? 'combat' : 'run';
        const [low] = stats.range;
        if (this.distance < low + 1 && this.visible) { this.goal = this.path = null; if (this.since > 3) this.#enter('engage'); break; }
        if (!this.goal && squad.known) this.goal = _a.copy(squad.known).setY(this.player?.position.y ?? squad.known.y).clone();
        if (this.since > 9) this.#enter('engage');
        break;
      }
      case 'retreat':
        this.pace = 'sprint';
        if (!this.post) { this.post = squad.findCover(this, squad.known ?? this.player.eye, 'far'); if (this.post) this.goal = this.post.position; else this.#enter('engage'); }
        if (this.post && this.#at(this.post.position) && this.since > 6) { this.state = 'engage'; this.since = 0; }
        break;
      case 'evade':
        this.pace = 'sprint';
        if (!this.goal) {
          for (let i = 0; i < 6 && !this.goal; i += 1) {
            _a.subVectors(soldier.position, this.danger).setY(0).normalize().applyAxisAngle(Y, random(-1, 1)).multiplyScalar(7).add(soldier.position);
            if (soldier.ctx.world?.playable?.(_a) ?? true) this.goal = _a.clone();
          }
        }
        if (this.since > 2.6) this.#enter(squad.known ? 'engage' : 'patrol');
        break;
      default:
    }
  }

  /** Fight from cover. Now and then someone flanks or pushes, so that the player cannot stay in one place. */
  #engage() {
    const { squad, soldier } = this, { stats } = soldier;
    const threat = squad.known ?? this.player?.eye;
    if (!threat) { this.#enter('patrol'); return; }
    this.pace = 'combat';
    if (!this.visible && this.lostFor > 2.5) {
      if (squad.age > 9) { this.#enter('investigate'); return; }
      if (this.lostFor < 5 && Math.random() < 0.08) { this.#enter('suppress'); return; }
      if (this.lostFor > 5 && Math.random() < 0.05 + stats.boldness * 0.1) { this.#enter('push'); return; }
    }
    if (this.since > 4 && Math.random() < 0.02 + 0.03 * stats.boldness && squad.flankers.size < 2 && this.reloading < 0) { this.#enter(Math.random() < 0.65 ? 'flank' : 'push'); return; }
    if (!this.post) {
      if (this.wait <= 0) {
        this.post = squad.findCover(this, threat, 'near') ?? (Math.random() < 0.5 ? squad.findCover(this, threat, 'flank') : null);
        if (this.post) { this.goal = this.post.position; this.path = null; this.pace = this.distance > 14 ? 'sprint' : 'combat'; } else this.wait = random(0.7, 1.4);
      }
      if (!this.post) this.#dance(threat);
      return;
    }
    if (!this.#at(this.post.position) && !this.peeking) { if (!this.goal) this.goal = this.post.position; this.pace = this.distance > 14 && this.since < 5 ? 'sprint' : 'combat'; return; }
    // In cover: is it still cover?
    if (!this.peeking && squad.sees(threat, _a.copy(soldier.position).setY(soldier.position.y + 0.7))) { this.exposedFor += 0.15; if (this.exposedFor > 0.9) { this.exposedFor = 0; this.#leaveCover(); } } else this.exposedFor = 0;
  }

  /** No cover: keep a distance and step sideways. */
  #dance(threat) {
    const { soldier } = this, [low, high] = soldier.stats.range;
    this.strafeTimer -= 0.15;
    if (this.strafeTimer > 0) return;
    this.strafeTimer = random(0.9, 2.0); if (Math.random() < 0.6) this.strafe *= -1;
    _a.subVectors(threat, soldier.position).setY(0); const range = _a.length(); _a.normalize();
    _b.crossVectors(_a, Y).multiplyScalar(this.strafe * random(1.2, 2.8));
    _b.addScaledVector(_a, range > high ? 3 : range < low ? -2.5 : random(-0.6, 0.9)).add(soldier.position);
    if (soldier.ctx.world?.playable?.(_b) ?? true) { this.goal = _b.clone(); this.path = [this.goal]; } else this.strafe *= -1;
  }

  #at(place) { return place.distanceToSquared(this.soldier.position) < 0.35 ** 2; }

  // ---------------------------------------------------------------- moving

  #move(dt) {
    const { soldier, squad, wish } = this, { position, rig, stats, ctx } = soldier;
    wish.set(0, 0, 0);
    let speed = 0, crouch = 0, sprint = 0;
    const settled = this.post && !this.goal && (this.state === 'engage' || this.state === 'retreat' || this.state === 'flank');
    if (settled) {
      // Behind cover: hide, then lean out to shoot.
      this.peekTimer -= dt;
      if (this.reloading >= 0 || this.state === 'retreat') { this.peeking = false; this.peekTimer = Math.max(this.peekTimer, 0.4); }
      if (this.peekTimer <= 0) {
        if (this.peeking) { this.peeking = false; this.peekTimer = random(0.9, 2.4) * (1.3 - soldier.stats.boldness * 0.6); squad.stopShooting(this); }
        else if (squad.canShoot(this, this.distance) || Math.random() < 0.3) { this.peeking = true; this.peekTimer = random(1.6, 3.2); this.pause = Math.min(this.pause, 0.25); } else this.peekTimer = 0.3;
      }
      const place = this.peeking ? this.post.peek : this.post.position;
      _a.subVectors(place, position).setY(0);
      const away = _a.length();
      if (away > 0.06) { wish.copy(_a).divideScalar(away); speed = Math.min(2.3, away * 7); }
      crouch = this.peeking ? 0 : 1;
      rig.wantLean = this.peeking && this.post.side ? this.#leanSide() : 0;
    } else {
      rig.wantLean = 0;
      if (this.goal && !this.path) {
        const route = squad.path(position, this.goal);
        if (route?.length) this.path = route;
        else if (route) {
          // A failed route is [], a deferred search is null. Do not cache a failed
          // search as a path or this soldier can never request another one.
          this.goal = null; this.wait = 0.5;
          if (this.post) this.#leaveCover();
        }
      }
      if (this.path?.length) {
        _a.subVectors(this.path[0], position); const height = Math.abs(_a.y); _a.setY(0);
        let left = _a.length();
        if (left < (this.path.length > 1 ? 0.45 : 0.14) && height < 1.6) { this.path.shift(); left = 1; if (!this.path.length) this.#arrive(); }
        if (this.path?.length) {
          wish.subVectors(this.path[0], position).setY(0).normalize();
          speed = stats.speed[this.pace === 'run' ? 'combat' : this.pace] * (this.pace === 'run' ? 1.15 : 1);
          if (this.path.length === 1) speed = Math.min(speed, 0.8 + left * 4);
          sprint = this.pace === 'sprint' ? 1 : 0;
        }
      }
    }
    if (this.stunned > 0) speed *= 0.25;
    if (this.reloading >= 0) { speed *= 0.75; sprint = 0; }
    wish.multiplyScalar(speed);
    this.#separate(wish);
    // People need a moment to start, stop and turn.
    const rate = speed > 0.1 ? 7 : 11;
    this.velocity.x = damp(this.velocity.x, wish.x, rate, dt); this.velocity.z = damp(this.velocity.z, wish.z, rate, dt);
    if (this.velocity.lengthSq() > 0.02 ** 2) this.#advance(dt);
    const moved = Math.hypot(this.velocity.x, this.velocity.z);
    this.stuck = speed > 0.8 && moved < 0.25 ? this.stuck + dt : 0;
    if (this.stuck > 1) { this.stuck = 0; this.path = null; if (!this.post) this.goal = null; }
    // Follow the floor, including stairs.
    this.groundTimer -= dt;
    if (this.groundTimer <= 0 && ctx.physics?.raycast) {
      this.groundTimer = moved > 0.1 ? 0.05 : 0.6;
      const floor = ctx.physics.raycast(_a.copy(position).setY(position.y + 0.7), DOWN, 2.2, GROUND);
      if (floor) this.groundY = floor.point.y;
    } else if (!ctx.physics?.raycast && this.path?.length) this.groundY = this.path[0].y;
    position.y = damp(position.y, this.groundY, 16, dt);
    rig.wantCrouch = Math.max(crouch, this.state === 'suppress' ? 1 : 0, this.reloading >= 0 && speed < 0.5 ? 1 : 0);
    rig.wantSprint = sprint;
    this.sprinting = sprint > 0 && moved > 2.5;
  }

  /** Slide along walls when the wish leaves the walkable area. */
  #advance(dt) {
    const { position, ctx } = this.soldier;
    const { velocity } = this, playable = ctx.world?.playable;
    _a.copy(position).addScaledVector(velocity, dt);
    if (!playable || ctx.world.playable(_b.copy(_a).addScaledVector(velocity, 0.02)) || !ctx.world.playable(position)) { position.x = _a.x; position.z = _a.z; return; }
    if (ctx.world.playable(_b.copy(position).setX(_a.x))) { position.x = _a.x; velocity.z = 0; return; }
    if (ctx.world.playable(_b.copy(position).setZ(_a.z))) { position.z = _a.z; velocity.x = 0; return; }
    velocity.x = velocity.z = 0;
  }

  #arrive() {
    this.path = null; this.goal = null;
    if (this.state === 'patrol') this.wait = random(2, 6);
    else if (this.state === 'investigate') this.wait = random(0.8, 2.2);
  }

  /** Lean toward the open side of the corner as seen by the soldier. */
  #leanSide() {
    const { post, soldier } = this;
    _c.subVectors(post.peek, post.position);
    _d.set(Math.cos(this.aimYaw), 0, -Math.sin(this.aimYaw)); // His right.
    return _c.dot(_d) > 0 ? 0.8 : soldier.rig ? -0.8 : 0;
  }

  #separate(wish) {
    const { position } = this.soldier;
    for (const other of this.soldier.system.list) {
      if (other === this.soldier || !other.alive) continue;
      const x = position.x - other.position.x, z = position.z - other.position.z, d2 = x * x + z * z;
      if (d2 > 3.2 || Math.abs(other.position.y - position.y) > 1.5) continue;
      const d = Math.sqrt(d2) + 1e-3, push = (1.8 - d) * (d < 0.9 ? 4 : 1.6);
      wish.x += x / d * push + z / d * push * 0.3; wish.z += z / d * push - x / d * push * 0.3; // A little sideways, so two men in a door do not lock.
    }
    const player = this.player;
    if (player?.position) {
      const x = position.x - player.position.x, z = position.z - player.position.z, d = Math.hypot(x, z) + 1e-3;
      if (d < 2.4 && Math.abs(player.position.y - position.y) < 1.5) { wish.x += x / d * (2.4 - d) * 4; wish.z += z / d * (2.4 - d) * 4; }
    }
  }

  // ---------------------------------------------------------------- aiming and shooting

  #aim(dt) {
    const { soldier, squad, velocity } = this, { rig, position } = soldier;
    const moving = Math.hypot(velocity.x, velocity.z) > 0.4;
    const fighting = squad.known && this.awareness >= 1 && !['patrol', 'evade'].includes(this.state);
    let raise = fighting && !this.sprinting && (this.visible || squad.age < 6) ? 1 : 0;
    if (this.post && !this.goal && !this.peeking && this.state !== 'push') raise = 0;
    if (raise || (fighting && !moving)) {
      // While the player is hidden, keep aiming where he disappeared.
      _target.copy(this.visible && this.player ? this.player.eye : squad.known); _target.y -= this.visible ? 0.28 : 0.15;
      _a.copy(_target).sub(_b.copy(position).setY(position.y + lerp(1.45, 1.0, rig.crouch)));
      const yaw = Math.atan2(-_a.x, -_a.z), pitch = clamp(Math.atan2(_a.y, Math.hypot(_a.x, _a.z)), -0.9, 0.9);
      const rate = this.visible ? 9 : 5;
      this.aimYaw += wrapAngle(yaw - this.aimYaw) * (1 - Math.exp(-rate * dt)); this.aimPitch = damp(this.aimPitch, pitch, rate, dt);
      this.aimError = Math.abs(wrapAngle(yaw - this.aimYaw)) + Math.abs(pitch - this.aimPitch);
      rig.aimPoint = raise && this.aimError < 0.2 ? _target : null;
    } else {
      rig.aimPoint = null; this.aimError = 1;
      const yaw = moving ? Math.atan2(-velocity.x, -velocity.z) : this.aimYaw + Math.sin(this.since * 0.7) * 0.25 * dt;
      this.aimYaw += wrapAngle(yaw - this.aimYaw) * (1 - Math.exp(-6 * dt)); this.aimPitch = damp(this.aimPitch, 0, 5, dt);
    }
    rig.lookYaw = raise ? null : this.aimYaw + Math.sin(this.since * 0.9 + soldier.id) * 0.5;
    rig.aimYaw = this.aimYaw; rig.aimPitch = this.aimPitch;
    rig.wantAim = this.reloading >= 0 ? 0.6 * raise : raise;
  }

  #shoot(dt) {
    const { soldier, squad } = this, { stats, rig } = soldier;
    if (this.reloading >= 0) {
      this.reloading += dt / RELOAD_SECONDS;
      rig.reload = Math.min(this.reloading, 0.999);
      if (this.reloading >= 1) { this.reloading = -1; rig.reload = -1; this.ammo = stats.magazine; }
      return;
    }
    if (this.ammo <= 0) { this.reloading = 0; this.burst = 0; this.sightTime = 0; squad.stopShooting(this); squad.bark(this, 'reload'); return; }
    this.shotTimer -= dt;
    const suppress = !this.visible && (this.state === 'suppress' || (this.lostFor < 1.6 && this.burst > 0)) && squad.known;
    const ready = rig.wantAim === 1 && rig.aim > 0.92 && this.aimError < 0.10 && this.stunned <= 0 && (this.visible || (suppress && !stats.acquire)) && this.player?.alive !== false;
    if (!ready) {
      this.sightTime = 0;
      if (this.burst > 0 && this.stunned > 0) this.burst = 0;
      this.idle += dt;
      if (this.idle > 0.7) { this.burst = 0; squad.stopShooting(this); } // Give the token back, or it blocks the whole squad.
      return;
    }
    this.idle = 0;
    this.sightTime += dt;
    if (this.burst <= 0) {
      this.pause -= dt;
      // The glint of a scoped rifle gives a fair warning even when a marksman peeks again.
      if (this.pause > 0 || (stats.acquire && this.sightTime < stats.acquire)) return;
      if (!squad.mayShoot(this, this.distance)) { this.pause = random(0.3, 0.8); return; }
      this.burst = Math.min(this.ammo, Math.round(random(stats.burst[0], stats.burst[1] + 0.49)));
      if (this.distance < 7 && !stats.acquire) this.burst += 2;
    }
    if (this.shotTimer > 0) return;
    if (!squad.sees(soldier.head, soldier.muzzle)) {
      // The head can see around a corner while the barrel still clips the wall.
      this.burst = 0; this.pause = 0.25; this.sightTime = 0;
      squad.stopShooting(this); return;
    }
    this.shotTimer = 60 / stats.rpm;
    this.#fireOne(suppress);
    this.burst -= 1; this.ammo -= 1;
    if (this.burst <= 0) { this.pause = random(...stats.pause) * (suppress ? 0.7 : 1); squad.stopShooting(this); }
  }

  /** One round (or one shell). Accuracy starts poor and ramps up while the player stays in view. */
  #fireOne(suppress) {
    const { soldier, player, squad } = this, { stats, ctx, rig, muzzle } = soldier;
    const distance = Math.max(2, this.distance);
    const settle = clamp(this.visibleFor / 4, 0, 1);
    let spread = lerp(stats.spread[0], stats.spread[1], settle * settle * (3 - 2 * settle));
    const running = Math.hypot(player?.velocity?.x ?? 0, player?.velocity?.z ?? 0);
    spread *= 1 + running * 0.17 + Math.hypot(this.velocity.x, this.velocity.z) * 0.18 + (suppress ? 1.6 : 0);
    if (player?.stance === 'crouch') spread *= 1.12;
    spread /= ctx.mode?.difficulty?.enemyAccuracy ?? 1;
    spread += AIM_WANDER / distance; // Up close nobody holds the barrel perfectly on a man either.
    const aimAt = _target.copy(suppress || !player ? squad.known : player.eye); aimAt.y -= 0.30;
    const from = _eye.copy(muzzle);
    const pellets = stats.pellets ?? 1;
    for (let i = 0; i < pellets; i += 1) {
      const wide = pellets > 1 ? 0.045 : 0;
      const direction = _a.subVectors(aimAt, from).normalize();
      const angle = Math.random() * Math.PI * 2, radius = (spread + wide) * Math.sqrt(-2 * Math.log(1 - Math.random() * 0.95)) * 0.72;
      _b.crossVectors(direction, Y).normalize(); _c.crossVectors(_b, direction);
      direction.addScaledVector(_b, Math.cos(angle) * radius).addScaledVector(_c, Math.sin(angle) * radius).normalize();
      this.#trace(from, direction, distance, i === 0);
    }
    rig.fire(pellets > 1 ? 1.8 : stats.damage > 25 ? 1.7 : 1);
    ctx.fx?.muzzle?.({ position: muzzle, direction: soldier.muzzleDirection, view: false, scale: pellets > 1 ? 1.2 : 1 });
    if (pellets === 1) ctx.fx?.casing?.({ position: _b.set(0.03, 0.04, -0.03).applyMatrix4(soldier.gunMesh.matrix), velocity: _c.set(2.1, 1.4, 0.4).transformDirection(soldier.gunMesh.matrix).multiplyScalar(2.4), view: false });
  }

  #trace(from, direction, distance, report) {
    const { soldier, player } = this, { ctx, stats, muzzle } = soldier;
    const wall = ctx.physics?.raycast?.(from, direction, 120, SOLID);
    const reach = wall ? wall.distance : 120;
    const end = _d.copy(from).addScaledVector(direction, reach);
    let struck = false;
    if (player?.alive !== false && player?.position) { // Closest approach of the bullet to the upright body.
      const t = _b.copy(player.position).sub(from).dot(_c.copy(direction).setY(0)) / Math.max(1e-6, 1 - direction.y * direction.y);
      if (t > 0 && t < reach) {
        const y = from.y + direction.y * t;
        const gap = Math.hypot(from.x + direction.x * t - player.position.x, from.z + direction.z * t - player.position.z);
        if (gap < PLAYER_RADIUS && y > player.position.y && y < player.eye.y + 0.14) {
          struck = true; end.copy(from).addScaledVector(direction, t);
          const near = stats.pellets ? clamp(1.2 - distance / 16, 0.15, 1) : clamp(1.1 - distance / 120, 0.6, 1);
          player.damage?.(stats.damage * near * (ctx.mode?.difficulty?.enemyDamage ?? 1), soldier.position.clone(), soldier);
        }
      }
    }
    if (wall && !struck && !report) ctx.fx?.impact?.(wall); // The first bullet gets its impact from `enemy:fired`.
    ctx.fx?.tracer?.(muzzle, end);
    if (report) ctx.events.emit('enemy:fired', { enemy: soldier, origin: muzzle.clone(), direction: direction.clone(), end: end.clone() });
  }
}
