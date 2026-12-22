/**
 * Render system: owns the renderer, the sun, the sky, ambient light, shadows and the picture chain.
 *
 * Frame: sun shadows of moving things -> world and first-person model into one HDR target -> PostChain.
 * The first-person model does not need its own target. It is drawn into the front 2 % of the depth
 * range, so it always covers the world, and later passes recognise it by its depth.
 *
 * For other systems (see docs/CONTRACT.md): `sun`, `setAds`, `pulse`, `addLight`, `particleDepth`, `info`,
 * and `warmUp(object)`, which compiles the shaders of objects that are not in a scene yet.
 *
 * Things that other areas should know:
 * - `particleDepth` holds the depth of the opaque world, same size as the picture. It is filled just
 *   before the first transparent object is drawn. Sample it at gl_FragCoord.xy / textureSize(). Linear
 *   depth = near * far / (far - d * (far - near)) with the values of `ctx.camera`.
 * - Additive materials must set `fog: false`, or the haze is added on top of the picture.
 */
import * as THREE from 'three';
import { createLogger } from '../core/logger.js';
import { SUN_COLOR, SUN_DIRECTION } from '../shared/constants.js';
import { installChunks, shared } from './chunks.js';
import { FOG, SKY_RADIANCE, SUN_INTENSITY, VIEW_DEPTH_RANGE } from './lighting.js';
import { LightPool } from './lights.js';
import { PostChain } from './post.js';
import { ProbeGrid } from './probes.js';
import { Resolution } from './resolution.js';
import { SunShadows } from './shadows.js';
import { Sky } from './sky.js';
import { Timings } from './timings.js';

const log = createLogger('render');
const _quaternion = new THREE.Quaternion();
const _matrix = new THREE.Matrix4();
const noop = () => {};

export default class RenderSystem {
  constructor(ctx) {
    this.ctx = ctx;
    this.toSun = new THREE.Vector3(...SUN_DIRECTION).normalize();
    this.sunInView = new THREE.Vector3();
    /** Units used by the sky, the sun and the lightmaps. See lighting.js. */
    this.lighting = { skyRadiance: SKY_RADIANCE, sunIntensity: SUN_INTENSITY };
    this.impulse = { flash: 0, damage: 0, blur: 0, desaturate: 0 };
    this.time = 0;
    this.lastViewProjection = new THREE.Matrix4();
    this.lastPosition = new THREE.Vector3(1e9, 0, 0);
    this.lastForward = new THREE.Vector3();
    this.forward = new THREE.Vector3();
    this.reproject = new THREE.Matrix4();
    this.frame = { options: null, camera: null, viewCamera: null, sunInView: this.sunInView, sunMap: null, reproject: this.reproject, dt: 0, time: 0, blurAmount: 0, openness: 1, mark: noop };
    this.needsLevel = false;
  }

  async init() {
    const { canvas, scene, viewScene, viewCamera, assets, settings, events } = this.ctx;
    const renderer = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // The composite pass encodes the picture itself.
    renderer.autoClear = false;
    renderer.info.autoReset = false;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.debug.checkShaderErrors = this.ctx.engine.harness || this.ctx.params.has('log');
    assets.maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

    this.shadows = new SunShadows(this.toSun);
    this.probes = new ProbeGrid();
    // Must happen before any material compiles.
    installChunks({ ...this.shadows.textures, probes: this.probes.texture });

    this.sky = new Sky();
    await this.sky.load(assets, this.toSun);
    scene.environment = viewScene.environment = this.sky.environment(renderer);
    scene.fog = new THREE.FogExp2(0xffffff, FOG.density); // Only switches fog on. The chunks hold the maths.
    scene.add(this.sky.mesh);

    /** The sun. Its shadows are ours, so `castShadow` stays off. */
    this.sun = this.#sunLight(); this.viewSun = this.#sunLight();
    this.sun.position.copy(this.toSun).multiplyScalar(80);
    scene.add(this.sun, this.sun.target);
    viewScene.add(this.viewSun, this.viewSun.target);
    viewCamera.updateMatrixWorld();
    this.lights = new LightPool(scene, viewScene);

    this.depthHook = this.#makeDepthHook();
    scene.add(this.depthHook);
    this.post = new PostChain(renderer);
    await this.post.ready();
    this.resolution = new Resolution(settings);
    this.timings = new Timings(renderer, this.ctx.params.has('profile'));
    this.applySettings();
    this.resize();

    events.on('settings:changed', ({ key }) => {
      this.applySettings();
      if (key === 'quality') { this.resolution.reset(); this.needsLevel = 'shadows'; }
    });
    events.on('engine:ready', () => { this.needsLevel = 'all'; this.warmUp(scene); });
    addEventListener('resize', () => { this.sizeDirty = true; });
    canvas.addEventListener('webglcontextrestored', () => this.#restore());
  }

  #sunLight() {
    const light = new THREE.DirectionalLight(new THREE.Color(...SUN_COLOR), SUN_INTENSITY);
    light.castShadow = false;
    return light;
  }

  /** An empty object that sorts first among the transparent ones. It copies the depth when its turn comes. */
  #makeDepthHook() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
    const hook = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, depthTest: false, fog: false, colorWrite: false }));
    hook.name = 'depth copy'; hook.frustumCulled = false; hook.renderOrder = -1e6; hook.raycast = noop;
    hook.onBeforeRender = (renderer) => {
      if (renderer.getRenderTarget() !== this.post.scene) return;
      const gl = renderer.getContext(), { state, properties } = renderer;
      const target = this.post.depthCopy;
      if (!properties.get(target).__webglFramebuffer) { renderer.initRenderTarget(target); }
      const from = properties.get(this.post.scene).__webglFramebuffer, to = properties.get(target).__webglFramebuffer;
      state.bindFramebuffer(gl.READ_FRAMEBUFFER, from); state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to);
      gl.blitFramebuffer(0, 0, target.width, target.height, 0, 0, target.width, target.height, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
      state.bindFramebuffer(gl.FRAMEBUFFER, from);
    };
    return hook;
  }

  /** Depth of the opaque world, for soft particles. The texture changes when the window is resized. */
  get particleDepth() { return this.post?.depthCopy.depthTexture ?? null; }

  /** Read the preset, with single switches from the settings on top. */
  applySettings() {
    const { settings } = this.ctx, { gfx } = settings;
    const pick = (name) => settings.get(name) ?? gfx[name];
    this.options = { ao: pick('ao'), bloom: pick('bloom'), motionBlur: pick('motionBlur'), volumetrics: pick('volumetrics'), smaa: gfx.shadowSize >= 2048 };
    if (this.shadowSize !== gfx.shadowSize) { this.shadowSize = gfx.shadowSize; this.shadows.configure(gfx, this.renderer.capabilities.maxTextureSize); }
    this.sizeDirty = true;
  }

  /** Fit the canvas and the targets to the window and to the current scale. */
  resize() {
    const { camera, viewCamera, settings } = this.ctx;
    this.sizeDirty = false;
    // The canvas keeps the sharpness of the screen even when the scene is drawn smaller.
    const screen = Math.min(globalThis.devicePixelRatio || 1, 1.5);
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(Math.round(innerWidth * screen), Math.round(innerHeight * screen), false);
    const scale = settings.gfx.scale * this.resolution.scale;
    this.post.setSize(Math.max(2, Math.round(innerWidth * scale)), Math.max(2, Math.round(innerHeight * scale)));
    camera.aspect = viewCamera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix(); viewCamera.updateProjectionMatrix();
  }

  /** Aiming: blurs the near parts of the gun and, a little, what lies far behind the target. */
  setAds(amount, focusDistance = 20) { this.post?.composite.u.focus.value.set(THREE.MathUtils.clamp(amount, 0, 1), focusDistance); }

  /** Add screen effects, each 0 to 1. They fade by themselves. */
  pulse({ flash = 0, damage = 0, blur = 0, desaturate = 0 } = {}) {
    const { impulse } = this;
    impulse.flash = Math.max(impulse.flash, flash); impulse.damage = Math.min(1, Math.max(impulse.damage, damage));
    impulse.blur = Math.max(impulse.blur, blur); impulse.desaturate = Math.max(impulse.desaturate, desaturate);
  }

  /** Short light in the world that also lights the gun. Intensity in candela: a muzzle flash is about 30. */
  addLight(position, color, intensity, seconds) { this.lights?.add(position, color, intensity, seconds); }

  /** Compile the shaders of an object now, with the lights of the game, so that it appears without a stall. */
  async warmUp(object, { view = false } = {}) {
    const { scene, camera, viewScene, viewCamera } = this.ctx;
    try {
      if (object === scene) { await Promise.all([this.renderer.compileAsync(scene, camera), this.renderer.compileAsync(viewScene, viewCamera)]); return; }
      await this.renderer.compileAsync(object, view ? viewCamera : camera, view ? viewScene : scene);
    } catch (error) { log.warn('shader warm-up failed', error); }
  }

  /** Draw calls, triangles and target size of the last frame. With `?profile` also GPU milliseconds per pass. */
  info() {
    return { calls: this.calls ?? 0, triangles: this.triangles ?? 0, width: this.post.width, height: this.post.height, scale: this.resolution.scale, frameMs: this.resolution.average, gpu: this.timings.results };
  }

  #restore() {
    log.info('graphics context restored');
    this.post.makeDirt(); this.post.snap = 3;
    this.ctx.scene.environment = this.ctx.viewScene.environment = this.sky.environment(this.renderer);
    this.needsLevel = 'all';
  }

  /** Work that depends on the finished level: static shadows and the ambient probes. */
  #prepareLevel() {
    const { scene, camera } = this.ctx;
    if (this.needsLevel === 'all') { this.shadows.reset(); this.shadows.scan(scene); }
    this.shadows.dirty = true;
    this.shadows.updateStatic(this.renderer, scene, camera);
    if (this.needsLevel === 'all') {
      const started = performance.now();
      this.probes.build(this.renderer, scene, camera, this.shadows.bounds, this.toSun);
      log.info(`probe grid ${this.probes.count.join(' x ')} in ${Math.round(performance.now() - started)} ms`);
    }
    this.needsLevel = false;
  }

  /**
   * Remember the camera of the last simulated frame for motion blur. This runs before the player moves,
   * so it is one frame old when `draw` runs, even if several frames were simulated without drawing.
   */
  update() {
    const { camera } = this.ctx;
    camera.updateMatrixWorld();
    this.lastViewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.stepped = true;
  }

  draw(dt = 0) {
    const { renderer, post, options, frame } = this;
    if (!renderer || renderer.getContext().isContextLost()) return;
    const { scene, camera, viewScene, viewCamera } = this.ctx;
    this.time += dt;
    if (this.resolution.measure()) this.sizeDirty = true;
    if (this.sizeDirty) this.resize();
    renderer.info.reset();
    this.timings.begin();

    scene.updateMatrixWorld();
    camera.updateMatrixWorld();
    viewScene.updateMatrixWorld();
    // The matrices are up to date. Switching this off saves one more walk over both graphs.
    scene.matrixWorldAutoUpdate = viewScene.matrixWorldAutoUpdate = false;

    this.lights.update(dt, camera);
    this.#followCamera(dt);

    if (this.needsLevel) this.#prepareLevel();
    else if ((this.shadows.scanIn -= 1) <= 0) { this.shadows.scanIn = 10; this.shadows.scan(scene); this.shadows.updateStatic(renderer, scene, camera); }
    this.shadows.updateMoving(renderer, scene, camera, viewScene);
    this.timings.mark('shadows');
    this.shadowCalls = renderer.info.render.calls;

    const gl = renderer.getContext();
    renderer.setRenderTarget(post.scene);
    renderer.clear(false, true, false); // The sky covers every pixel, so only depth needs clearing.
    gl.depthRange(VIEW_DEPTH_RANGE, 1);
    this.shadows.select('world');
    renderer.render(scene, camera);
    this.timings.mark('world');
    if (!this.ctx.freeCamera?.hideViewmodel) {
      gl.depthRange(0, VIEW_DEPTH_RANGE);
      this.shadows.select('view');
      renderer.render(viewScene, viewCamera);
      this.timings.mark('gun');
    }
    gl.depthRange(0, 1);
    this.calls = renderer.info.render.calls; this.triangles = renderer.info.render.triangles;

    Object.assign(frame, { options, camera, viewCamera, dt, time: this.time, sunMap: this.shadows.staticTarget.depthTexture, mark: this.timings.mark });
    frame.openness = this.probes.openness(camera.position);
    this.#fadeEffects(dt);
    post.draw(frame);
    this.timings.end();
    renderer.setRenderTarget(null);
    scene.matrixWorldAutoUpdate = viewScene.matrixWorldAutoUpdate = true;
  }

  /** Everything that turns with the camera: first-person sun and sky, the shared matrix, motion vectors. */
  #followCamera(dt) {
    const { camera, viewScene } = this.ctx;
    shared.ironViewToWorld.value.set(camera.matrixWorld.elements);
    _quaternion.setFromRotationMatrix(camera.matrixWorld).invert();
    this.sunInView.copy(this.toSun).applyQuaternion(_quaternion);
    this.viewSun.position.copy(this.sunInView);
    viewScene.environmentRotation.setFromQuaternion(_quaternion);

    _matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    // Maps a point on the screen now to where it was in the last frame.
    this.reproject.copy(_matrix).invert().premultiply(this.lastViewProjection);
    this.forward.set(0, 0, -1).applyQuaternion(camera.quaternion);
    const jumped = camera.position.distanceToSquared(this.lastPosition) > 4 || this.forward.dot(this.lastForward) < 0.85;
    if (jumped) this.post.snap = Math.max(this.post.snap, 1); // A teleport must not show the old exposure.
    // The shutter is open for a fixed time, so slow frames do not blur more than fast ones.
    this.frame.blurAmount = this.options.motionBlur && !jumped && dt > 0 ? Math.min(1, 0.007 / dt) : 0;
    if (!this.stepped) this.lastViewProjection.copy(_matrix);
    this.stepped = false;
    this.lastPosition.copy(camera.position); this.lastForward.copy(this.forward);
  }

  #fadeEffects(dt) {
    const { impulse } = this;
    this.post.composite.u.pulse.value.set(impulse.flash, impulse.damage, impulse.blur, impulse.desaturate);
    impulse.flash = Math.max(0, impulse.flash - dt * 2.2); impulse.damage = Math.max(0, impulse.damage - dt * 1.3);
    impulse.blur = Math.max(0, impulse.blur - dt * 1.4); impulse.desaturate = Math.max(0, impulse.desaturate - dt * 0.6);
  }
}
