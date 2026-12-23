/**
 * The operator as others see him, for the third-person view. A soldier from the enemy system, dressed differently, whose
 * decisions come from the player: the same motion capture, foot placement, grips and ragdoll, but no brain and no hit boxes.
 *
 * Nothing here changes the simulation. Movement, aim and bullets are the same in both views.
 */
import * as THREE from 'three';
import { createLogger } from '../core/logger.js';
import { Soldier } from '../enemies/Soldier.js';
import { damp } from '../enemies/SoldierRig.js';
import { bodyGun } from './bodyGuns.js';
import { SHOULDER } from './tuning.js';

const log = createLogger('player');
/** Fields of enemies/types.js that a body needs. This look has the cleanest back, which is what the player sees. */
const LOOK = 'rifleman';
const STATS = { look: LOOK, health: 100, armour: 1, tint: [0xffffff] };
const SHOULDERED = 2.4; // Seconds that the gun stays up after a shot.
const TRIGGER_MEMORY = 0.18;
const TUCK = { L: 0.15, R: 0.27 }; // How far the feet are pulled up in the air.
const RUNG = 0.32; // Height between two steps on a ladder.
const JUMP_CUT = 3; // A move of this many metres in one frame is a teleport.
const { clamp } = THREE.MathUtils;

const shot = new THREE.Vector3();
const fallback = new THREE.Vector3(0, 0, 1);

export class PlayerBody {
  constructor(ctx, player) {
    this.ctx = ctx; this.player = player;
    this.group = new THREE.Group();
    this.group.name = 'player-body';
    this.group.visible = false;
    this.soldier = null;
    this.guns = new Map();
    this.held = null;
    this.air = 0;
    this.sinceShot = 99;
    this.aimPoint = new THREE.Vector3();
    this.feet = new THREE.Vector3();
  }

  init() {
    const { events } = this.ctx;
    // Built behind the loading screen or the settings screen, never in the middle of a fight.
    events.on('engine:system', ({ key }) => { if (key === 'enemies' && this.#wanted) this.#build(); });
    events.on('settings:changed', ({ key }) => { if (key === 'cameraView' && this.#wanted) this.#build(); });
    // D-pad down changes the view at any moment, so for controllers the operator is ready before the fight.
    events.on('mode:state', ({ state }) => { if (state === 'playing' && this.ctx.input?.usingPad) this.#build(); });
    events.on('player:damaged', ({ amount, from }) => {
      if (!this.active || !this.soldier.alive) return;
      this.#away(from);
      this.soldier.rig.hit(shot, 'torso', clamp(amount / 30, 0.2, 0.9));
    });
    events.on('player:died', ({ amount, from }) => { if (this.active && this.soldier.alive) this.soldier.fell(this.#away(from), Math.max(amount, 45)); });
    events.on('player:land', ({ speed = 4 }) => { if (this.active) this.soldier.rig.shove.kick(0, -Math.min(speed, 12) * 0.16, 0); });
  }

  get #wanted() { return this.ctx.settings.get('cameraView') === 'third'; }
  /** True while the body is on screen. */
  get active() { return this.group.visible; }

  /** Where the dead operator lies, or null. */
  get resting() { return this.soldier && !this.soldier.alive ? this.soldier.position : null; }

  #build() {
    const { enemies, weapons, scene, render } = this.ctx;
    if (this.soldier || !enemies?.assets?.motion || !weapons?.view?.guns.size) return;
    this.soldier = new Soldier(this.ctx, enemies.assets, LOOK);
    this.soldier.stage = this.group;
    this.soldier.isEnemy = false;
    this.soldier.mesh.name = 'player-operator';
    for (const [id, model] of weapons.view.guns) this.guns.set(id, bodyGun(model, enemies.assets.guns));
    const { fragGeometry, fragMaterial } = weapons.view;
    this.frag = new THREE.Mesh(fragGeometry, fragMaterial);
    this.frag.visible = false; this.frag.castShadow = true; this.frag.userData.shadow = 'dynamic';
    this.group.add(this.frag);
    this.#stand();
    scene.add(this.group);
    if (render?.prepared) render.warmUp?.(this.group); // While loading, the render system prepares the whole scene anyway.
    log.info('third-person operator ready');
  }

  /** Start a new life, or start over after a teleport. */
  #stand() {
    const { soldier, player } = this, gun = this.#gun();
    soldier.remove();
    this.feet.copy(player.position);
    soldier.spawn('operator', this.feet, player.yaw, { ...STATS, gun: gun.id, hold: gun.hold });
    soldier.scale = 1;
    this.#equip(gun);
    this.air = 0; this.sinceShot = 99;
  }

  #gun() {
    const id = this.ctx.weapons.current?.id;
    const known = this.guns.has(id) ? id : this.guns.keys().next().value;
    return { id: known, hold: this.guns.get(known) };
  }

  /** Put the current gun in the hands. */
  #equip({ id, hold }) {
    const { soldier } = this;
    if (this.held) { this.held.body.removeFromParent(); this.held.clip.removeFromParent(); }
    this.held = hold;
    soldier.wield(id, hold);
    soldier.gunMesh.add(hold.body); soldier.magazineMesh.add(hold.clip);
  }

  /** Direction away from `from`, or backward when there is no source. Written to `shot`. */
  #away(from) {
    if (from) shot.subVectors(this.player.position, from).setY(0); else shot.set(0, 0, 0);
    if (shot.lengthSq() < 1e-4) shot.copy(fallback).applyAxisAngle(THREE.Object3D.DEFAULT_UP, this.player.yaw);
    return shot.normalize();
  }

  // ---------------------------------------------------------------- called by the weapons

  /** Bring the gun to the shoulder at once, so that the first shot leaves a barrel that points at the target. */
  shoulder() {
    if (!this.active || !this.soldier.alive) return;
    const { rig } = this.soldier;
    this.sinceShot = 0;
    if (rig.aim > 0.97) return;
    this.#target();
    rig.aim = rig.wantAim = 1; rig.sprint = rig.wantSprint = 0;
    rig.update(0, this.held);
    this.soldier.present();
  }

  /** The recoil of one shot. `strength` is the flash size of the weapon. */
  fire(strength) { if (this.active) this.soldier.rig.fire(0.7 + strength * 0.5); }

  /** World position of the muzzle. */
  muzzle(target) { return target.copy(this.soldier.muzzle); }
  /** World direction of the barrel. */
  barrel(target) { return target.copy(this.soldier.muzzleDirection); }
  /** A point in gun space, in the world. */
  point(local, target) { return target.fromArray(local).applyMatrix4(this.soldier.gunMesh.matrix); }
  /** A direction in gun space, in the world. */
  direction(local, target) { return target.fromArray(local).transformDirection(this.soldier.gunMesh.matrix); }

  // ---------------------------------------------------------------- frame

  /** Pose the body for this frame. Runs after the camera and the weapons have moved. */
  update(dt) {
    const { player, ctx } = this, { shoulder } = player.rig;
    if (shoulder.shown && !this.soldier) this.#build();
    if (!this.soldier) return;
    const show = shoulder.shown && !ctx.freeCamera && (player.alive || !this.soldier.alive);
    const appeared = show && !this.present;
    this.present = show;
    // The body leaves the picture when a wall presses the camera into it, but keeps moving.
    this.group.visible = show && (shoulder.gap > SHOULDER.hideBody || !player.alive);
    if (!show) return;
    this.sinceShot += dt;
    if (player.alive) {
      const moved = this.feet.distanceToSquared(player.position) > JUMP_CUT * JUMP_CUT;
      if (!this.soldier.alive || moved || appeared) this.#stand();
      const gun = this.#gun();
      if (gun.hold !== this.held) this.#equip(gun);
      this.#follow(dt);
    }
    this.soldier.update(dt, 0, 0, 0);
    this.#details();
  }

  /** Aim at what lies under the crosshair. */
  #target() {
    const { rig } = this.soldier, { player } = this;
    const distance = player.aimLine(this.aimPoint, shot);
    this.aimPoint.addScaledVector(shot, Math.max(distance, 4));
    rig.aimYaw = player.yaw; rig.aimPitch = player.pitch; rig.aimPoint = this.aimPoint;
  }

  /** Turn the state of the player into wishes for the rig. */
  #follow(dt) {
    const { player, soldier } = this, { weapons, input } = this.ctx, { rig } = soldier, { action } = weapons;
    this.feet.copy(player.position);
    this.feet.y += player.view.stepOffset; // Stairs are smoothed for the eye, so do the same for the feet.
    soldier.position.copy(this.feet);
    soldier.velocity.copy(player.velocity).setY(0);
    const climbing = player.climbing || player.mantling;
    if (climbing) soldier.velocity.set(0, 0, 0);

    this.#target();
    const trigger = weapons.triggerAge < TRIGGER_MEMORY || input.down('fire');
    const busy = action === 'draw' || action === 'holster' || action === 'grenade';
    const aiming = !climbing && !busy && (weapons.ads > 0 || weapons.adsWanted || trigger || this.sinceShot < SHOULDERED || player.sliding || action === 'melee' || action === 'reload');
    const running = player.sprinting && !player.sliding && !(aiming && (trigger || weapons.ads > 0));
    rig.wantSprint = running ? 1 : 0;
    rig.wantAim = aiming && !running ? 1 : 0;
    rig.wantCrouch = player.stance === 'crouch' ? 1 : 0;
    rig.wantSlide = player.sliding ? 1 : 0;
    rig.wantLean = clamp(player.motion.lean, -1, 1);

    // Feet: tucked up in the air, stepping from rung to rung on a ladder.
    this.air = damp(this.air, player.grounded || climbing ? 0 : 1, player.grounded ? 16 : 9, dt);
    rig.ground.L = TUCK.L * this.air; rig.ground.R = TUCK.R * this.air;
    if (player.climbing) {
      const swing = Math.sin(player.position.y / RUNG * Math.PI);
      rig.ground.L += 0.16 * Math.max(0, swing); rig.ground.R += 0.16 * Math.max(0, -swing);
    }
    this.#hands(rig, weapons);
  }

  /** The clips of the first-person hands also time those of the body. */
  #hands(rig, { action, view, current }) {
    const t = clamp(view.clipTime ?? 0, 0, 1);
    rig.toss = action === 'grenade' ? t : -1;
    rig.thrust = action === 'melee' ? Math.sin(Math.PI * Math.min(1, t / 0.7)) : 0;
    rig.reload = -1;
    if (action !== 'reload') return;
    if (current.kind !== 'shotgun') { rig.reload = t; return; }
    // Shells: reach for the port, then go back and forth between port and pouch.
    const clip = view.clip;
    if (clip?.events.some(([, name]) => name === 'magin')) rig.reload = 0.18 + 0.48 * t;
    else rig.reload = clip?.events.some(([, name]) => name === 'end') ? 0.82 + 0.18 * t : 0.17 * t;
  }

  /** Moving gun parts and the grenade in the hand. */
  #details() {
    const { held, soldier } = this, { view } = this.ctx.weapons;
    for (const [copy, source] of held.moving) { copy.position.copy(source.position); copy.quaternion.copy(source.quaternion); }
    held.grips.left.wrist.z = held.guard + (held.pump ? view.values.pump[0] * held.pump : 0);
    this.frag.visible = soldier.alive && soldier.rig.toss >= 0 && !!view.carried.frag?.visible;
    if (!this.frag.visible) return;
    // The hand may hold a frag or a smoke grenade.
    this.frag.geometry = view.carried.frag.geometry; this.frag.material = view.carried.frag.material;
    soldier.palm('L', this.frag);
  }
}
