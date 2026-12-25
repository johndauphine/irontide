/**
 * First-person arms and gun: poses, layered motion, hand targets and clip playback.
 *
 * Layers, from the outside in:
 *   rig    turns around the eye: look lag, breathing, steps, landing, slide lean
 *   gun    blends hip, aim and sprint poses, then adds the clip and the recoil springs
 *   hands  follow anchors on the gun, the magazine, the bolt or the player's own space
 * While aiming, every layer that would move the sight off the screen centre fades out.
 */
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { createLogger } from '../core/logger.js';
import { ArmRig, PALM, POSE_SIZE, lookRotation, mirrorPosition, mirrorQuaternion } from './ArmRig.js';
import { GunModel, loadMaterial, TUNNEL } from './GunModel.js';
import { clamp01, approach, lerp, smooth, smoother, Spring, Spring3 } from './motion.js';
import { POSES } from './poses.js';
import { createCanister } from './smokeCanister.js';

const log = createLogger('viewmodel');
const DEG = Math.PI / 180;
const VIEW_FOV = 54;
/** Offsets of the gun in the sprint pose, metres and degrees. Long guns point across the body, pistols go up. */
const SPRINT = { long: [-0.045, 0.022, 0.010, -7, 36, 16], pistol: [-0.030, 0.010, 0.020, 30, 18, 6] };
/** A double tap raises the muzzle to the outside, opening the lane in front of the player. */
const TACTICAL = { long: [0.080, 0.078, -0.075, 49, -29, 41], pistol: [0.082, 0.056, -0.048, 54, -20, 27] };
/** Rest the index finger along the receiver when the weapon is out of action. */
const INDEXED = { long: [-15, 6, 5, 23], pistol: [-9, 6, 4, 11] };
/**
 * Shoulder places in view space, both given as if for the right side, and where the elbows point. The left elbow stands
 * out, so that the forearm runs into the hand of RIFLE_GUARD_HAND in a nearly straight line and
 * the wrist does not look broken. The values are a fit over the hip, aim and sprint poses: `ArmRig.wristBend` of the left
 * arm is 20 degrees or less in those checked on the long guns.
 */
const ARMS = { right: [0.270, -0.350, 0.130], left: [0.300, -0.360, 0.110], pole: [0.8, -0.9, 0.05], leftPole: [1.07, 0.07, 0.22] };
const HAND_FORWARD = new THREE.Vector3(), HAND_BACK = new THREE.Vector3();

const _p = new THREE.Vector3(), _q = new THREE.Quaternion() , _e = new THREE.Euler(), _m = new THREE.Matrix4();
const _a = new THREE.Vector3(), _b = new THREE.Vector3();

/** A hand target: position and rotation relative to a space, with a finger pose. */
class Anchor {
  constructor(space, position, quaternion, pose) { this.space = space; this.position = position; this.quaternion = quaternion; this.pose = pose; }
}

/** Convert `{at, fingers, back}` in gun space into a wrist transform. `side` is -1 for the left (mirrored) hand. */
function wristFrom({ at, fingers, back }, side) {
  HAND_FORWARD.fromArray(fingers); HAND_BACK.fromArray(back);
  HAND_FORWARD.x *= side; HAND_BACK.x *= side;
  const quaternion = lookRotation(HAND_FORWARD, HAND_BACK, new THREE.Quaternion());
  const position = new THREE.Vector3(at[0] * side, at[1], at[2]).sub(_a.copy(PALM).applyQuaternion(quaternion));
  return { position, quaternion };
}

export class Viewmodel {
  constructor(ctx) {
    this.ctx = ctx;
    this.rig = new THREE.Group(); this.rig.name = 'viewmodel';
    this.gunSpace = new THREE.Group(); this.gunSpace.name = 'gun-space';
    this.rig.add(this.gunSpace);
    this.guns = new Map();
    this.retained = new Set();
    this.anchors = new Map();
    this.current = null;
    this.ads = 0; this.sprint = 0; this.tactical = 0; this.climbing = 0; this.time = 0;
    this.clip = null;
    this.values = { gun: new Float32Array(6), mag: new Float32Array(4), bolt: new Float32Array(2), pump: new Float32Array(1) };

    this.lag = new Spring3(3.4, 0.62);        // Turning drags the gun behind the view.
    this.sway = new Spring3(2.6, 0.75);       // Lateral movement leans it.
    this.drop = new Spring(3.0, 0.52);        // Jumping and landing.
    this.offset = new Spring3(7.5, 0.72);     // Clip positions pass through here and overshoot slightly.
    this.turn = new Spring3(7.0, 0.70);       // Clip rotations in degrees.
    this.kickMove = new Spring3(7.2, 0.52);   // Recoil: x, y, z in metres.
    this.kickTurn = new Spring3(6.4, 0.50);   // Recoil: pitch, yaw, roll in degrees.
    this.rattle = new Spring3(17, 0.32);      // The fast buzz that follows each shot.
    this.boltKick = new Spring(20, 1);
    this.slideLean = new Spring(3.2, 0.7); this.crouchLean = new Spring(3, 0.8);
    this.triggerPull = 0; this.indexed = 0;
    this.bob = 0; this.bobAmount = 0; this.breath = 0;
    this.leftPose = new Float32Array(POSE_SIZE); this.rightPose = new Float32Array(POSE_SIZE);
    this.muzzleLocal = new THREE.Vector3();
    this.boltHeld = 0; // 1 keeps the bolt or slide open on an empty magazine.
    this.carried = { shell: null, frag: null, dropped: null };
    this.dropVelocity = new THREE.Vector3(); this.dropSpin = 0; this.dropTime = 9;
    this.lastYaw = null; this.lastPitch = 0;
  }

  async load(definitions) {
    const { assets, viewScene, viewCamera } = this.ctx;
    viewCamera.fov = VIEW_FOV; viewCamera.near = 0.012; viewCamera.far = 6; viewCamera.updateProjectionMatrix();
    const [arm, glove] = await Promise.all([assets.gltf('weapons/arm.glb'), loadMaterial(this.ctx, 'glove', { metalness: 0, side: THREE.DoubleSide })]); // Glove and sleeve share one map.
    const make = (mirrored) => {
      const model = cloneSkinned(arm.scene);
      model.traverse((o) => { if (o.isMesh) { o.material = glove; o.frustumCulled = false; o.castShadow = o.receiveShadow = true; } });
      const rig = new ArmRig(model, mirrored);
      this.rig.add(rig.space);
      return rig;
    };
    this.right = make(false); this.left = make(true);
    // One missing file must not disarm the player, so a gun that fails to load is only left out.
    await Promise.all(Object.values(definitions).map(async (d) => {
      try { this.guns.set(d.id, await new GunModel(d).load(this.ctx)); } catch (error) { log.error(`${d.id} is not available`, error); }
    }));
    await this.#loadProps(assets);
    for (const [id, gun] of this.guns) { gun.group.visible = false; this.gunSpace.add(gun.group); this.anchors.set(id, this.#buildAnchors(gun)); gun.surface.dispose(); }
    viewScene.add(this.rig);
  }

  async #loadProps(assets) {
    const [shell, frag] = await Promise.all([assets.gltf('weapons/shell.glb'), assets.gltf('weapons/frag.glb')]);
    const dress = (geometry, stuff) => { const mesh = new THREE.Mesh(geometry, stuff); mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = true; mesh.visible = false; return mesh; };
    this.carried.shell = dress(shell.scene.children[0].geometry, await loadMaterial(this.ctx, 'shell'));
    this.fragMaterial = await loadMaterial(this.ctx, 'frag'); this.fragGeometry = frag.scene.children[0].geometry;
    this.carried.frag = dress(this.fragGeometry, this.fragMaterial);
    /** Looks of the grenade in the left hand, by kind. */
    this.grenades = { frag: { geometry: this.fragGeometry, material: this.fragMaterial }, smoke: createCanister(this.fragMaterial) };
    this.carried.dropped = new THREE.Group(); this.carried.dropped.visible = false;
    this.rig.add(this.carried.shell, this.carried.frag, this.carried.dropped);
  }

  /** Work out where each hand goes on this gun, and close the fingers on the real surface. */
  #buildAnchors(gun) {
    const d = gun.definition, { surface } = gun, anchors = {};
    const add = (name, space, spec, side, arm, { open = POSES.gripOpen, closed, solve = null, which = 'frame' }) => {
      const { position, quaternion } = wristFrom(spec, side);
      let pose = closed;
      if (solve) { surface.mirror = side; surface.which = which; pose = arm.solveGrip(position, quaternion, surface, open, closed, solve); }
      anchors[name] = new Anchor(space, position, quaternion, pose);
    };
    const all = [true, true, true, true, true];
    add('grip', 'gun', d.right, 1, this.right, { closed: POSES.grip, solve: [false, false, true, true, true] });
    const { left } = d;
    if (d.kind === 'pistol') add('guard', 'gun', left, -1, this.left, { closed: POSES[left.pose ?? 'guard'], solve: [!left.pose, true, true, true, true] });
    else { add('guard', left.on === 'pump' ? 'pump' : 'gun', left, -1, this.left, { open: POSES.cradle, closed: POSES.guard, solve: [false, true, true, true, true] }); anchors.pump = anchors.guard; }
    anchors.support = anchors.guard;
    if (d.leftMag) add('mag', 'mag', d.leftMag, -1, this.left, { closed: POSES.mag, solve: all, which: 'magazine' });
    if (d.handle && d.kind !== 'marksman') {
      const [x, y, z] = d.handle;
      const over = d.kind === 'pistol' || d.kind === 'rifle';
      // Pull from above with bent fingers for a charging handle or slide, or from the side for a cocking lever.
      const spec = over ? { at: [x - 0.004, y + (d.kind === 'pistol' ? 0.016 : 0.014), z + 0.012], fingers: d.kind === 'pistol' ? [0.72, 0.26, -0.64] : [0.84, 0.10, -0.52], back: [-0.30, 0.94, 0.12] } : { at: [x - 0.012, y, z + 0.01], fingers: [0.5, 0.2, -0.84], back: [-0.84, 0.35, -0.42] };
      add('handle', d.kind === 'pistol' ? 'bolt' : 'boltline', spec, -1, this.left, { closed: d.kind === 'pistol' ? POSES.mag : POSES.hook, solve: d.kind === 'pistol' ? all : null });
      add('handleOff', 'gun', { ...spec, at: [spec.at[0] - 0.05, spec.at[1] + 0.035, spec.at[2] + 0.075] }, -1, this.left, { closed: POSES.open });
    }
    if (d.release) {
      const [x, y, z] = d.release;
      const spec = { at: [x - 0.030, y - 0.006, z + 0.012], fingers: [0.25, 0.42, -0.87], back: [-0.92, 0.12, -0.32] };
      add('release', 'gun', spec, -1, this.left, { closed: POSES.release });
      add('slap', 'gun', { ...spec, at: [spec.at[0] + (d.kind === 'smg' ? 0.016 : 0.022), spec.at[1] - (d.kind === 'smg' ? 0.03 : 0), spec.at[2]] }, -1, this.left, { closed: POSES.palm });
      add('slapOff', 'gun', { ...spec, at: [spec.at[0] - 0.02, spec.at[1] - 0.06, spec.at[2] + 0.01] }, -1, this.left, { closed: POSES.palm });
    }
    if (d.port) {
      const [x, y, z] = d.port;
      const spec = { at: [x - 0.012, y - 0.040, z + 0.040], fingers: [0.18, 0.42, -0.89], back: [-0.52, -0.76, -0.38] };
      add('port', 'gun', spec, -1, this.left, { closed: POSES.pinch });
      add('portIn', 'gun', { ...spec, at: [spec.at[0], spec.at[1] + 0.014, spec.at[2] - 0.040] }, -1, this.left, { closed: POSES.pinch });
    }
    if (d.kind === 'marksman') {
      const [x, y, z] = d.handle;
      add('bolt', 'boltlift', { at: [x + 0.016, y - 0.004, z + 0.018], fingers: [-0.40, 0.50, -0.77], back: [0.80, 0.60, -0.03] }, 1, this.right, { closed: POSES.bolt });
    }
    // Free anchors in the player's own space.
    add('low', 'view', { at: [-0.17, -0.42, -0.08], fingers: [0.35, 0.25, -0.90], back: [-0.85, 0.35, -0.35] }, -1, this.left, { closed: POSES.relaxed });
    add('pouch', 'view', { at: [-0.10, -0.36, -0.14], fingers: [0.35, 0.10, -0.93], back: [-0.70, 0.55, -0.35] }, -1, this.left, { closed: POSES.pinch });
    add('cocked', 'view', { at: [-0.155, 0.012, -0.300], fingers: [0.18, 0.86, -0.47], back: [-0.72, -0.20, 0.66] }, -1, this.left, { closed: POSES.ball });
    add('thrown', 'view', { at: [-0.070, 0.030, -0.520], fingers: [0.12, 0.30, -0.94], back: [-0.25, 0.93, 0.26] }, -1, this.left, { closed: POSES.open });
    add('follow', 'view', { at: [-0.020, -0.170, -0.520], fingers: [0.22, -0.52, -0.82], back: [-0.30, 0.80, -0.52] }, -1, this.left, { closed: POSES.relaxed });
    return anchors;
  }

  /** Show a gun. Its draw clip is started by the weapon system. */
  equip(id, slots) {
    if (this.current) this.current.group.visible = false;
    this.carried.dropped.visible = false;
    // Keep quick swaps upload-free, including the optic shared by several rifles.
    // A supply swap can discard a gun entirely. Release only its GPU storage so
    // picking it up again reuses the already decoded images without a download.
    const keep = new Set();
    for (const slot of slots) {
      const model = this.guns.get(slot.id);
      if (model) for (const texture of model.textures) keep.add(texture);
    }
    for (const texture of this.retained) if (!keep.has(texture)) texture.dispose();
    this.retained = keep;
    this.current = this.guns.get(id);
    this.current.group.visible = true;
    this.set = this.anchors.get(id);
    const { right, left, pole, leftPole } = this.current.definition.arms ?? ARMS;
    this.right.shoulder.fromArray(right); this.left.shoulder.fromArray(left);
    this.right.pole.fromArray(pole); this.left.pole.fromArray(leftPole);
    this.stop(); this.#showDefaults();
  }

  #showDefaults() {
    const { parts } = this.current;
    if (parts.magazine) parts.magazine.visible = true;
    this.carried.shell.visible = this.carried.frag.visible = false;
  }

  // ---------------------------------------------------------------- clips

  play(clip, seconds, onEvent) {
    this.clip = clip; this.clipTime = 0; this.clipSeconds = seconds; this.onEvent = onEvent; this.eventIndex = 0; this.showIndex = 0; this.holding = false; this.clipDone = false;
  }

  stop() { this.clip = null; this.clipDone = true; if (this.current) this.#showDefaults(); }

  /** Jump to a moment of the clip for captures. */
  scrub(clip, t) { this.play(clip, 1, null); this.clipTime = t; this.frozen = true; }

  #advanceClip(dt) {
    const { clip, values } = this;
    const g = values.gun;
    if (!clip) {
      g.fill(0); values.mag.fill(0); values.bolt.fill(0); values.pump.fill(0);
      return;
    }
    if (!this.frozen) this.clipTime += dt / this.clipSeconds;
    if (clip.hold && this.holding) this.clipTime = Math.min(this.clipTime, clip.hold);
    const t = Math.min(this.clipTime, 1);
    if (clip.gun) clip.gun.sample(t, g); else g.fill(0);
    if (clip.mag) clip.mag.sample(t, values.mag); else values.mag.fill(0);
    if (clip.bolt) clip.bolt.sample(t, values.bolt); else values.bolt.fill(0);
    if (clip.pump) clip.pump.sample(t, values.pump); else values.pump.fill(0);
    while (this.showIndex < clip.show.length && clip.show[this.showIndex][0] <= t) { this.#show(clip.show[this.showIndex][1], clip.show[this.showIndex][2]); this.showIndex += 1; }
    while (this.eventIndex < clip.events.length && clip.events[this.eventIndex][0] <= t) { const name = clip.events[this.eventIndex][1]; this.eventIndex += 1; this.onEvent?.(name); }
    // An event may have started another clip.
    if (this.clip === clip && this.clipTime >= 1 && !this.frozen) { this.clip = null; this.clipDone = true; this.#showDefaults(); }
  }

  #show(part, visible) {
    const { parts } = this.current;
    if (part === 'mag' && parts.magazine) parts.magazine.visible = visible;
    else if (part === 'shell' || part === 'frag') this.carried[part].visible = visible;
    else if (part === 'dropped' && !this.frozen) this.#dropMagazine();
  }

  /** The spent magazine falls out of the gun under its own weight. */
  #dropMagazine() {
    const { dropped } = this.carried, { magazine } = this.current.parts;
    if (!magazine) return;
    dropped.clear();
    for (const mesh of magazine.children) dropped.add(new THREE.Mesh(mesh.geometry, mesh.material));
    dropped.traverse((o) => { o.frustumCulled = false; o.receiveShadow = true; });
    this.gunSpace.updateMatrix();
    dropped.position.copy(this.gunSpace.position); dropped.quaternion.copy(this.gunSpace.quaternion);
    const d = this.current.definition.magDrop ?? [0, -1, 0];
    this.dropVelocity.fromArray(d).normalize().applyQuaternion(this.gunSpace.quaternion).multiplyScalar(0.9);
    this.dropSpin = -1.4; this.dropTime = 0; dropped.visible = true;
  }

  #updateDropped(dt) {
    const { dropped } = this.carried;
    if (!dropped.visible) return;
    this.dropTime += dt;
    this.dropVelocity.y -= 9.8 * dt;
    dropped.position.addScaledVector(this.dropVelocity, dt);
    if (this.dropTime > 0.09) dropped.quaternion.multiply(_q.setFromAxisAngle(_a.set(1, 0, 0), this.dropSpin * dt));
    if (this.dropTime > 0.7) dropped.visible = false;
  }

  // ---------------------------------------------------------------- impulses

  /** Recoil of one shot. `scale` follows stance and aim. */
  kick({ back, up, pitch, yaw, roll }, scale, side) {
    const w = 2 * Math.PI;
    // Impulses are given as peak travel, so convert them to the speed that reaches it.
    this.kickMove.impulse(side * back * 0.10 * w * 7 * scale, up * w * 7 * scale, back * w * 17 * scale);
    this.kickTurn.impulse(pitch * w * 13 * scale, -side * yaw * w * 12 * scale, side * roll * w * 12 * scale);
    this.rattle.impulse((Math.random() - 0.5) * 34 * scale, (Math.random() - 0.5) * 30 * scale, (Math.random() - 0.5) * 60 * scale);
    this.boltKick.value = 1; this.boltKick.velocity = 0; this.triggerPull = 1;
  }

  land(speed) { this.drop.impulse(-Math.min(speed, 12) * 0.030 - 0.10); this.turn.impulse(-20 - speed * 5, 0, (Math.random() - 0.5) * 40); }
  jump() { this.drop.impulse(-0.16); this.turn.impulse(38, 0, 0); }

  // ---------------------------------------------------------------- frame

  /**
   * @param {number} dt
   * @param {{ads: number, sprint: boolean, tactical: boolean, climbing: boolean, velocity: THREE.Vector3|null, yaw: number, pitch: number, grounded: boolean, stance: string, phase: number|null, headBob: number}} state
   */
  update(dt, state) {
    if (!this.current) return;
    const d = this.current.definition;
    this.time += dt;
    this.ads = state.ads;
    this.sprint = approach(this.sprint, state.sprint ? 1 : 0, state.sprint ? 9 : 14, dt);
    this.tactical = approach(this.tactical, state.tactical ? 1 : 0, state.tactical ? 8 : 14, dt);
    this.climbing = approach(this.climbing, state.climbing ? 1 : 0, 15, dt);
    this.#advanceClip(dt);
    this.#updateMotion(dt, state);
    this.#placeGun(d, state);
    this.#moveParts(d, dt);
    this.#placeHands(d, dt);
    this.#updateDropped(dt);
    this.current.glass?.update(smooth((this.ads - 0.55) / 0.4));

    const { viewCamera } = this.ctx;
    const fov = VIEW_FOV * lerp(1, d.viewFov, smooth(this.ads));
    if (Math.abs(viewCamera.fov - fov) > 0.01) { viewCamera.fov = fov; viewCamera.updateProjectionMatrix(); }
    this.rig.updateMatrixWorld(true);
    this.#openScope(d);
  }

  /** Line the see-through part of a scope up with its eyepiece. */
  #openScope(d) {
    TUNNEL.open.value = d.scoped && this.ads > 0.9 && this.current.glass ? 1 : 0;
    if (!TUNNEL.open.value) return;
    const lens = this.current.glass.reticle;
    _a.setFromMatrixPosition(lens.matrixWorld);
    TUNNEL.window.value.set(_a.x / _a.z, _a.y / _a.z, (lens.geometry.parameters.radius * 0.985) / -_a.z, -_a.z + 0.0012);
  }

  #updateMotion(dt, state) {
    const aim = this.ads, steady = 1 - aim * 0.93;
    // Look lag, from the change of the view angles.
    if (this.lastYaw === null) { this.lastYaw = state.yaw; this.lastPitch = state.pitch; }
    const rate = dt > 0 ? 1 / dt : 0;
    let dYaw = state.yaw - this.lastYaw; dYaw -= Math.round(dYaw / (2 * Math.PI)) * 2 * Math.PI;
    const turnYaw = THREE.MathUtils.clamp(dYaw * rate, -7, 7), turnPitch = THREE.MathUtils.clamp((state.pitch - this.lastPitch) * rate, -6, 6);
    this.lastYaw = state.yaw; this.lastPitch = state.pitch;
    this.lag.target(-turnPitch * 0.9 * steady, -turnYaw * 0.95 * steady, -turnYaw * 1.1 * steady);
    this.lag.update(dt);
    // Movement relative to the view.
    const v = state.velocity, sin = Math.sin(state.yaw), cos = Math.cos(state.yaw);
    const strafe = v ? v.x * cos - v.z * sin : 0, ahead = v ? -v.x * sin - v.z * cos : 0, speed = v ? Math.hypot(v.x, v.z) : 0;
    this.sway.target(-strafe * 0.0016 * steady, 0, -strafe * 0.42 * steady);
    this.sway.update(dt);
    this.forward = approach(this.forward ?? 0, ahead, 6, dt);
    this.drop.target = state.grounded ? 0 : THREE.MathUtils.clamp(-(v?.y ?? 0) * 0.0022, -0.012, 0.02);
    this.drop.update(dt);
    this.slideLean.target = state.stance === 'slide' ? 1 : 0; this.slideLean.update(dt);
    this.crouchLean.target = state.stance === 'crouch' ? 1 : 0; this.crouchLean.update(dt);
    const moving = state.grounded && state.stance !== 'slide' ? clamp01(speed / 4.2) : 0;
    this.bobAmount = approach(this.bobAmount, moving, 8, dt);
    this.bob = state.phase ?? this.bob + speed * dt * (Math.PI / 1.55); // One full turn is two steps.
    this.kickMove.update(dt); this.kickTurn.update(dt); this.rattle.update(dt);
    const g = this.values.gun;
    // The spring's own delay would make fast clips late, so it only adds a little weight.
    this.offset.target(g[0], g[1], g[2]); this.turn.target(g[3], g[4], g[5]);
    if (this.frozen) { this.offset.snap(g[0], g[1], g[2]); this.turn.snap(g[3], g[4], g[5]); }
    this.offset.update(dt); this.turn.update(dt);

    const t = this.time, bobScale = this.bobAmount * (state.headBob ?? 1) * lerp(1, 0.10, aim);
    const run = this.sprint, a = this.bob;
    const breathe = lerp(1, 0.16, aim) * (1 - this.bobAmount * 0.6);
    const x = Math.sin(a) * lerp(0.0062, 0.021, run) * bobScale + this.sway.x.value;
    const y = -Math.abs(Math.cos(a)) * lerp(0.0062, 0.015, run) * bobScale + Math.sin(t * 1.55) * 0.0016 * breathe + this.drop.value * lerp(1, 0.15, aim);
    const z = Math.sin(a * 2 + 0.6) * lerp(0.0016, 0.010, run) * bobScale + this.forward * 0.0010 * steady;
    this.rig.position.set(x, y, z);
    const pitch = Math.sin(t * 1.55 - 0.7) * 0.22 * breathe + Math.sin(a * 2 + 0.9) * lerp(0.35, 1.5, run) * bobScale + this.lag.x.value;
    const yaw = Math.sin(t * 0.83) * 0.26 * breathe + Math.sin(a + 0.4) * lerp(0.35, 2.6, run) * bobScale + this.lag.y.value;
    const roll = Math.sin(t * 0.71 + 1.3) * 0.30 * breathe + Math.sin(a + 0.2) * lerp(0.55, 3.0, run) * bobScale + this.lag.z.value + this.sway.z.value;
    this.rig.quaternion.setFromEuler(_e.set(pitch * DEG, yaw * DEG, roll * DEG, 'YXZ'));
  }

  #placeGun(d) {
    const { hip, sight, kind } = d;
    const aim = smoother(this.ads), arc = Math.sin(clamp01(this.ads) * Math.PI);
    const style = kind === 'pistol' ? 'pistol' : 'long', k = SPRINT[style], t = TACTICAL[style];
    const lower = smooth(this.climbing), sprint = smooth(this.sprint) * (1 - aim) * (1 - lower);
    const high = Math.min(sprint, smooth(this.tactical)), run = sprint - high;
    // Lead the lift with the wrist so the barrel swings around the sight line.
    const swing = 4 * high * (1 - high);
    const slide = this.slideLean.value * (1 - aim), crouch = this.crouchLean.value * (1 - aim);
    // Aimed: the sight axis lies exactly on the view axis. The path dips and rolls a little on the way.
    const px = lerp(hip.position[0], 0, aim) + k[0] * run + t[0] * high + swing * 0.034 + slide * -0.022 + arc * 0.006;
    const py = lerp(hip.position[1], -sight.y, aim) + k[1] * run + t[1] * high - swing * 0.032 + slide * 0.012 + crouch * 0.004 - arc * 0.010 - lower * 0.21;
    const pz = lerp(hip.position[2], -sight.distance - sight.z, aim) + k[2] * run + t[2] * high + crouch * 0.010;
    const settle = lerp(1, d.recoil.adsKick, aim);
    const rx = lerp(hip.rotation[0], 0, aim) + k[3] * run + t[3] * high - swing * 4 + slide * 2 + arc * 1.2 - lower * 25;
    const ry = lerp(hip.rotation[1], 0, aim) + k[4] * run + t[4] * high - swing * 4 + slide * 4;
    const rz = lerp(hip.rotation[2], 0, aim) + k[5] * run + t[5] * high + slide * 13 + crouch * 2.5 - arc * 3.5;
    const g = this.gunSpace;
    g.position.set(px + this.offset.x.value + this.kickMove.x.value * settle, py + this.offset.y.value + this.kickMove.y.value * settle, pz + this.offset.z.value + this.kickMove.z.value);
    g.quaternion.setFromEuler(_e.set(
      (rx + this.turn.x.value + this.kickTurn.x.value * settle * lerp(1, 0.30, aim) + this.rattle.x.value * 0.10 * settle) * DEG,
      (ry + this.turn.y.value + this.kickTurn.y.value * settle * lerp(1, 0.35, aim) + this.rattle.y.value * 0.10 * settle) * DEG,
      (rz + this.turn.z.value + this.kickTurn.z.value * settle + this.rattle.z.value * 0.14 * settle) * DEG, 'YXZ'));
  }

  #moveParts(d, dt) {
    const { parts } = this.current, { mag, bolt, pump } = this.values;
    this.boltKick.update(dt);
    if (this.boltKick.value < 0.002) this.boltKick.value = 0;
    if (parts.bolt) {
      const cycled = d.modes[0] === 'bolt' ? 0 : this.boltKick.value;
      const open = this.clip?.bolt ? bolt[0] : Math.max(cycled, this.boltHeld);
      const travel = d.boltTravel;
      parts.bolt.position.set(travel[0] * open, travel[1] * open, travel[2] * open);
      if (d.kind === 'marksman') this.#liftBolt(parts.bolt, d, open, bolt[1]);
    }
    // The charging handle only travels while the hand pulls it. Firing leaves it at rest.
    if (parts.handle) parts.handle.position.z = this.clip?.pulls ? Math.max(bolt[0], 0) * d.boltTravel[2] : 0;
    if (parts.pump) parts.pump.position.z = pump[0] * (d.pumpTravel ?? 0);
    if (parts.magazine) { parts.magazine.position.set(mag[0], mag[1], mag[2]); parts.magazine.rotation.x = mag[3] * DEG; }
    this.triggerPull = approach(this.triggerPull, this.triggerDown ? 1 : 0, 26, dt);
    if (parts.trigger) {
      const [, y, z] = d.trigger, angle = -this.triggerPull * 0.22, c = Math.cos(angle), n = Math.sin(angle);
      parts.trigger.rotation.x = angle; parts.trigger.position.set(0, y - (y * c - z * n), z - (y * n + z * c));
    }
  }

  /** Turn the bolt handle around the bore axis, then slide it. */
  #liftBolt(part, d, travel, lift) {
    const angle = lift * 62 * DEG, y = d.muzzle[1] + 0.001;
    part.rotation.z = angle;
    part.position.set(y * Math.sin(angle), y - y * Math.cos(angle), d.boltTravel[2] * travel);
  }

  /** Matrix of an anchor space inside the rig. */
  #space(name, out) {
    const { parts } = this.current;
    if (name === 'view') return out.copy(this.rig.matrix).invert();
    this.gunSpace.updateMatrix(); out.copy(this.gunSpace.matrix);
    const part = name === 'mag' ? parts.magazine : name === 'pump' ? parts.pump : name === 'bolt' || name === 'boltlift' ? parts.bolt : null;
    if (part) { part.updateMatrix(); out.multiply(part.matrix); }
    if (name === 'boltline') out.multiply(_m.makeTranslation(0, 0, this.values.bolt[0] * this.current.definition.boltTravel[2]));
    return out;
  }

  /** Wrist transform of an anchor in the arm's own space. */
  #resolve(anchor, mirrored, position, quaternion) {
    this.#space(anchor.space, _space);
    _space.decompose(position, quaternion, _scale);
    if (mirrored) { mirrorPosition(position); mirrorQuaternion(quaternion); }
    _p.copy(anchor.position).applyQuaternion(quaternion);
    position.add(_p); quaternion.multiply(anchor.quaternion);
  }

  /** Blend between the two keys around the clip time. */
  #hand(keys, fallback, arm, mirrored, pose) {
    const { set } = this;
    const position = mirrored ? _leftAt : _rightAt, quaternion = mirrored ? _leftTurn : _rightTurn;
    let from = set[fallback], to = from, t = 0, arc = null;
    if (keys?.length) {
      const time = Math.min(this.clipTime, 1);
      let i = 0;
      while (i < keys.length - 1 && keys[i + 1][0] <= time) i += 1;
      from = set[keys[i][1]] ?? from; to = from;
      if (i < keys.length - 1) { to = set[keys[i + 1][1]] ?? from; t = clamp01((time - keys[i][0]) / (keys[i + 1][0] - keys[i][0])); arc = keys[i + 1][2]; }
    }
    this.#resolve(from, mirrored, position, quaternion);
    pose.set(from.pose);
    if (to !== from && t > 0) {
      this.#resolve(to, mirrored, _toAt, _toTurn);
      const s = smoother(t), bump = Math.sin(Math.PI * s);
      position.lerp(_toAt, s); quaternion.slerp(_toTurn, s);
      if (arc) { position.x += arc[0] * bump * (mirrored ? -1 : 1); position.y += arc[1] * bump; position.z += arc[2] * bump; }
      // Fingers open first, travel relaxed, and close on arrival.
      const close = smooth((t - 0.55) / 0.45), release = smooth(t / 0.30);
      for (let k = 0; k < POSE_SIZE; k += 1) { const travel = lerp(from.pose[k], POSES.open[k], release * 0.75); pose[k] = lerp(travel, to.pose[k], close); }
    }
    return { position, quaternion, arm };
  }

  #placeHands(d, dt) {
    const clip = this.clip;
    const right = this.#hand(clip?.right, 'grip', this.right, false, this.rightPose);
    // Keep authored bolt and magazine grips intact, even during a sprint exit.
    const safe = clip && !clip.right?.length ? 1 : Math.max(this.sprint, this.climbing);
    this.indexed = this.frozen ? safe : approach(this.indexed, safe, 28, dt);
    if (!clip?.right?.length) {
      this.rightPose[5] += this.triggerPull * 5; this.rightPose[6] += this.triggerPull * 9;
      const weight = smooth(this.indexed), finger = d.kind === 'pistol' ? INDEXED.pistol : INDEXED.long;
      for (let j = 0; j < finger.length; j += 1) this.rightPose[5 + j] = lerp(this.rightPose[5 + j], finger[j], weight);
    }
    this.right.reach(right.position, right.quaternion); this.right.setPose(this.rightPose);
    const left = this.#hand(clip?.left, 'guard', this.left, true, this.leftPose);
    if (this.tactical > 0.005 && !clip?.left?.length) {
      // Let go before the muzzle comes up, and catch the fore-end as it comes down.
      const release = smooth(this.tactical * 1.16);
      this.#resolve(this.set.low, true, _toAt, _toTurn);
      left.position.lerp(_toAt, release);
      left.quaternion.slerp(_toTurn, release);
      for (let i = 0; i < POSE_SIZE; i += 1) this.leftPose[i] = lerp(this.leftPose[i], POSES.relaxed[i], release);
    }
    this.left.reach(left.position, left.quaternion); this.left.setPose(this.leftPose);
    this.#carry(d);
  }

  /** Choose which grenade the next throw shows: `frag` or `smoke`. */
  holdGrenade(kind) {
    const look = this.grenades?.[kind];
    if (look) Object.assign(this.carried.frag, look);
  }

  /** Shells and grenades ride in the left hand. */
  #carry() {
    const { shell, frag } = this.carried;
    if (!shell.visible && !frag.visible) return;
    const hand = this.left.bones.hand;
    this.left.space.updateMatrixWorld(true);
    this.rig.updateMatrixWorld();
    _m.copy(this.rig.matrixWorld).invert().multiply(hand.matrixWorld);
    const item = shell.visible ? shell : frag;
    if (shell.visible) _a.set(0.004, -0.040, -0.118); else _a.set(0.004, -0.048, -0.088);
    item.position.copy(_a.applyMatrix4(_m));
    // The hand matrix is mirrored, so build a proper rotation from its axes.
    _a.setFromMatrixColumn(_m, 2).normalize(); _b.setFromMatrixColumn(_m, 1).normalize();
    if (shell.visible) lookRotation(_a.negate(), _b, item.quaternion);
    else lookRotation(_b.negate(), _a.negate(), item.quaternion);
  }

  /** Muzzle position in view space. */
  muzzleView(target) { return target.fromArray(this.current.definition.muzzle).applyMatrix4(this.gunSpace.matrixWorld); }
  /** A point of the gun in view space. */
  pointView(point, target) { return target.fromArray(point).applyMatrix4(this.gunSpace.matrixWorld); }
  /** A direction of the gun in view space. */
  directionView(direction, target) { return target.fromArray(direction).transformDirection(this.gunSpace.matrixWorld); }
}

const _space = new THREE.Matrix4(), _scale = new THREE.Vector3(), _toAt = new THREE.Vector3(), _toTurn = new THREE.Quaternion();
const _leftAt = new THREE.Vector3(), _leftTurn = new THREE.Quaternion(), _rightAt = new THREE.Vector3(), _rightTurn = new THREE.Quaternion();

