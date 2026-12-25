/**
 * Render system: owns the renderer, the sun, the sky, ambient light, shadows and the picture chain.
 *
 * Frame: sun shadows of moving things -> world and first-person model into one HDR target -> PostChain.
 * The first-person model does not need its own target. It is drawn into the front 2 % of the depth
 * range, so it always covers the world, and later passes recognise it by its depth.
 *
 * For other systems (see docs/CONTRACT.md): `sun`, `setAds`, `pulse`, `addLight`, `particleDepth`, `info`,
 * and `warmUp(object)`, which compiles the shaders of objects that are not in a scene yet, `upload(resources)`
 * and `rehearse()`, which spare the first fight its stalls.
 *
 * Things that other areas should know:
 * - `particleDepth` holds the depth of the opaque world, same size as the picture. It is filled just
 *   before the first transparent object is drawn. Sample it at gl_FragCoord.xy / textureSize(). Linear
 *   depth = near * far / (far - d * (far - near)) after remapping [VIEW_DEPTH_RANGE, 1] to [0, 1].
 * - Additive materials must set `fog: false`, or the haze is added on top of the picture.
 */
import * as THREE from 'three';
import { createLogger } from '../core/logger.js';
import { SUN_DIRECTION } from '../shared/constants.js';
import { installChunks, shared } from './chunks.js';
import { FOG, SKY_RADIANCE, SUN_GAIN, SUN_INTENSITY, SUN_TINT, VIEW_DEPTH_RANGE } from './lighting.js';
import { LightPool } from './lights.js';
import { FixtureField } from './FixtureField.js';
import { PostChain } from './post.js';
import { PresetChooser } from './preset.js';
import { ProbeGrid } from './probes.js';
import { Resolution } from './resolution.js';
import { SunShadows } from './shadows.js';
import { shrinkTextures } from './shrink.js';
import { Sky } from './sky.js';
import { Bench, gpuName, StatsPanel } from './stats.js';
import { Timings } from './timings.js';

const log = createLogger('render');
const _quaternion = new THREE.Quaternion();
const _matrix = new THREE.Matrix4();
const noop = () => {};
const outputRatio = () => Math.min(globalThis.devicePixelRatio || 1, 1.5);
/** Lets the browser draw one frame. The timer is for hidden tabs, which get no frames. */
const nextFrame = () => new Promise((resolve) => { requestAnimationFrame(resolve); setTimeout(resolve, 100); });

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
    assets.maxAnisotropy = Math.min(settings.get('quality') === 'ultra' ? 8 : 4, renderer.capabilities.getMaxAnisotropy());

    this.shadows = new SunShadows(this.toSun);
    this.probes = new ProbeGrid();
    this.fixtures = new FixtureField();
    // Must happen before any material compiles.
    installChunks({ ...this.shadows.textures, probes: this.probes.texture, fixtures: this.fixtures.texture });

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
    this.resolution = new Resolution(settings, !this.ctx.engine.harness);
    this.gpu = gpuName(renderer.getContext());
    this.chooser = new PresetChooser(this.ctx);
    if (this.ctx.params.has('stats')) this.panel = new StatsPanel(this);
    this.timings = new Timings(renderer, this.ctx.params.has('profile'));
    this.#lighting();
    this.applySettings();
    this.resize();

    events.on('settings:changed', ({ key }) => {
      if (key === 'lighting') this.#lighting();
      else if (key === 'quality') this.useQuality();
      else this.applySettings();
    });
    events.on('engine:ready', () => { if (this.ctx.params.has('bench')) { this.bench = new Bench(this); this.bench.start(); } });
    addEventListener('resize', () => { this.sizeDirty = true; });
    canvas.addEventListener('webglcontextrestored', () => this.#restore());
  }

  #sunLight() {
    const light = new THREE.DirectionalLight(new THREE.Color(...SUN_TINT), SUN_INTENSITY * SUN_GAIN);
    light.castShadow = false;
    return light;
  }

  /** Change the sun, sky and exposure together. Both lighting setups share the daytime bounce bake. */
  #lighting() {
    const dusk = this.ctx.settings.get('lighting') === 'dusk';
    this.sky.setDusk(dusk);
    this.toSun.fromArray(SUN_DIRECTION);
    if (dusk) this.toSun.y = 0.15;
    this.toSun.normalize();
    this.sun.position.copy(this.toSun).multiplyScalar(80);
    this.sun.color.setRGB(...(dusk ? [1, 0.48, 0.24] : SUN_TINT));
    this.sun.intensity = dusk ? 1.85 : SUN_INTENSITY * SUN_GAIN;
    this.lighting.skyRadiance = dusk ? SKY_RADIANCE * 0.29 : SKY_RADIANCE;
    this.lighting.sunIntensity = dusk ? this.sun.intensity : SUN_INTENSITY;
    this.viewSun.color.copy(this.sun.color);
    this.viewSun.intensity = this.sun.intensity;
    const { r, g, b } = this.sun.color;
    this.post.composite.u.sunColor.value.set(r, g, b).multiplyScalar(this.sun.intensity * 0.10);
    this.post.exposureKey = dusk ? 0.64 : 1;
    this.post.snap = 3;
    if (this.prepared) this.needsLevel = 'shadows';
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
      const source = properties.get(this.post.scene), from = source.__webglMultisampledFramebuffer ?? source.__webglFramebuffer, to = properties.get(target).__webglFramebuffer;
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
    const samples = gfx.shadowSize >= 4096 ? 4 : gfx.shadowSize >= 2048 ? 2 : 0;
    this.options = { ao: pick('ao'), bloom: pick('bloom'), motionBlur: pick('motionBlur'), volumetrics: pick('volumetrics'),
      smaa: gfx.shadowSize >= 2048, samples: this.resolution.high4K ? 0 : samples };
    if (this.resolution.relief) Object.assign(this.options, { ao: false, volumetrics: false, motionBlur: false, smaa: false, samples: 0 });
    // One uniform keeps quality changes and automatic load shedding free of shader recompiles.
    const quality = this.resolution.relief ? null : settings.get('quality');
    shared.ironDetail.value[0] = quality === 'ultra' ? 1 : quality === 'high' ? 0.75 : 0;
    shared.ironDetail.value[1] = quality === 'ultra' ? 8 : quality === 'high' ? 4 : 0;
    if (this.shadowSize !== gfx.shadowSize) { this.shadowSize = gfx.shadowSize; this.shadows.configure(gfx, this.renderer.capabilities.maxTextureSize); }
    this.sizeDirty = true;
  }

  /** Take over a changed quality preset. */
  useQuality() {
    const { shadowSize } = this;
    this.resolution.reset();
    this.applySettings();
    if (shadowSize !== this.shadowSize && this.prepared) this.needsLevel ||= 'shadows';
  }

  /** Fit the canvas and the targets to the window and to the current scale. */
  resize() {
    const { camera, viewCamera, settings } = this.ctx;
    // The canvas keeps the sharpness of the screen even when the scene is drawn smaller.
    this.outputRatio = outputRatio();
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(Math.round(innerWidth * this.outputRatio), Math.round(innerHeight * this.outputRatio), false);
    const { drawingBufferWidth: width, drawingBufferHeight: height } = this.renderer.getContext();
    if (this.resolution.setOutput(width, height)) this.applySettings();
    this.sizeDirty = false;
    // At 4K High, the 0.8 step is relative to the output. Other presets scale from CSS pixels.
    const { high4K, scale } = this.resolution;
    const sceneScale = high4K ? scale : settings.gfx.scale * scale;
    const sceneWidth = (high4K ? width : innerWidth) * sceneScale;
    const sceneHeight = (high4K ? height : innerHeight) * sceneScale;
    this.post.setSize(Math.max(2, Math.round(sceneWidth)), Math.max(2, Math.round(sceneHeight)), this.options.samples);
    camera.aspect = viewCamera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix(); viewCamera.updateProjectionMatrix();
  }

  /** Aiming: blurs the near parts of the gun and, a little, what lies far behind the target. */
  setAds(amount, focusDistance = 20) { this.post?.focus.set(THREE.MathUtils.clamp(amount, 0, 1), focusDistance); }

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

  /**
   * Send textures and vertex buffers to the graphics card now, not on the frame that first shows them. One soldier
   * type alone holds about 20 MB, which stalled the first frame of a fight. Each step is small, so the page stays alive.
   * @param {{textures: Iterable<THREE.Texture>, geometries: Iterable<THREE.BufferGeometry>}} resources
   */
  async upload({ textures, geometries }) {
    const { renderer } = this, bare = new THREE.Scene(), camera = new THREE.Camera(), target = new THREE.WebGLRenderTarget(1, 1);
    const material = new THREE.MeshBasicMaterial(), before = renderer.getRenderTarget(), { autoUpdate } = renderer.shadowMap;
    for (const texture of new Set(textures)) { renderer.initTexture(texture); await nextFrame(); }
    // Drawing a mesh uploads every attribute of its geometry, whichever material it wears.
    for (const geometry of new Set(geometries)) { const mesh = new THREE.Mesh(geometry, material); mesh.frustumCulled = false; bare.add(mesh); }
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(target); renderer.render(bare, camera); renderer.setRenderTarget(before);
    renderer.shadowMap.autoUpdate = autoUpdate;
    material.dispose(); target.dispose();
  }

  /**
   * Draw one frame with everything that a fight shows for the first time: a soldier, the guns the player starts with and
   * all effects. Compiling is not enough, because Windows drivers finish a shader when it is first drawn. Without this,
   * the first soldier cost 280 ms and the first shot 230 ms on a laptop.
   */
  rehearse() {
    const { scene, viewScene, camera, enemies, weapons } = this.ctx, undo = [];
    const set = (object, key, value) => { const before = object[key]; if (before !== value) { object[key] = value; undo.push(() => { object[key] = before; }); } };
    const place = camera.localToWorld(new THREE.Vector3(0, -1, -3));
    for (const mesh of enemies?.understudy?.() ?? []) {
      set(mesh, 'matrixAutoUpdate', true); set(mesh, 'frustumCulled', false); set(mesh, 'visible', true);
      mesh.position.copy(place); scene.add(mesh); undo.push(() => scene.remove(mesh));
    }
    const operator = this.ctx.player?.body?.group; // Only there when the third-person view is on.
    if (operator) { set(operator, 'visible', true); operator.traverse((o) => set(o, 'frustumCulled', false)); }
    const { rig = null, guns = null, carried = {} } = weapons?.view ?? {};
    if (rig) set(rig, 'visible', true);
    for (const slot of weapons?.slots ?? []) { const group = guns?.get(slot.id)?.group; if (group) set(group, 'visible', true); }
    for (const prop of [carried.shell, carried.frag]) if (prop) set(prop, 'visible', true);
    for (const root of [scene, viewScene]) root.traverse((o) => {
      if (!o.isMesh || !o.name.startsWith('fx')) return;
      set(o, 'visible', true); // Instances that are not in use have no size, so nothing shows.
      if (o.count === 0) set(o, 'count', 1);
      if (o.geometry.instanceCount === 0) set(o.geometry, 'instanceCount', 1);
    });
    this.shadows.scanIn = 0; // The shadow maps look for new casters now.
    this.draw(0);
    while (undo.length) undo.pop()();
    this.shadows.scanIn = 0;
  }

  /**
   * Numbers of the last frame alone, with shadow and screen passes. `calls` counts a multi-draw as one, as three does.
   * `draws` counts its parts, which some drivers submit one by one. With `?profile` also GPU milliseconds per pass.
   */
  info() {
    let draws = this.calls ?? 0;
    this.ctx.scene.traverseVisible((o) => { if (o.isBatchedMesh) draws += Math.max(0, o._multiDrawCount - 1); });
    return { draws, preset: this.ctx.settings.get('quality'), relief: this.resolution.relief, calls: this.calls ?? 0, triangles: this.triangles ?? 0, width: this.post.width, height: this.post.height, scale: this.resolution.scale, frameMs: this.resolution.average, gpu: this.timings.results };
  }

  #restore() {
    log.info('graphics context restored');
    this.sizeDirty = true;
    this.ctx.world?.art?.reflections?.invalidate();
    this.post.makeDirt(); this.post.snap = 3;
    this.ctx.scene.environment = this.ctx.viewScene.environment = this.sky.environment(this.renderer);
    this.needsLevel = 'all';
  }

  /**
   * One-time work that depends on the finished level: static shadows, ambient probes, shaders, texture upload and,
   * on the first start, the choice of a preset. The engine awaits it behind the loading screen. The static map and
   * every probe direction draw the whole level, about 40 M triangles in total, so they are spread over many frames.
   */
  async prepare() {
    const { scene } = this.ctx, started = performance.now();
    scene.updateMatrixWorld();
    this.shadows.reset(); this.shadows.scan(scene);
    for (const progress of this.#levelSteps(true)) { this.ctx.events.emit('render:progress', { progress }); await nextFrame(); }
    this.needsLevel = false; this.prepared = true;
    await this.warmUp(scene);
    const small = await shrinkTextures(this.renderer, this.ctx, this.ctx.settings.get('quality'));
    log.info(`${small} textures reduced`);
    if (this.ctx.enemies?.assets?.resources) await this.upload(this.ctx.enemies.assets.resources());
    this.rehearse(); await nextFrame();
    if (this.chooser.wanted) await this.chooser.choose(() => this.draw(1 / 60), this.renderer.getContext());
    else if (!this.ctx.engine.harness) { this.draw(0); await nextFrame(); } // Uploads the textures now.
    log.info(`level prepared in ${Math.round(performance.now() - started)} ms, textures ${this.textureMemory().total} MiB, preset ${this.ctx.settings.get('quality')}, ${this.gpu}`);
  }

  *#levelSteps(probes) {
    const { renderer, shadows } = this, { scene, camera } = this.ctx;
    shadows.dirty = true;
    shadows.updateStatic(renderer, scene, camera);
    yield 0;
    if (probes) yield* this.probes.build(renderer, scene, camera, shadows.bounds, new THREE.Vector3(...SUN_DIRECTION).normalize());
  }

  /** The same work in a single frame, after a lost graphics context or a change of preset. */
  #prepareLevel() {
    const all = this.needsLevel === 'all';
    if (all) { this.shadows.reset(); this.shadows.scan(this.ctx.scene); }
    for (const step of this.#levelSteps(all)) void step;
    this.needsLevel = false;
  }

  /** Real time between frames, for the readout and the benchmark tour. */
  #watch() {
    if (!this.panel && !this.bench) return;
    const now = performance.now(), ms = now - (this.watched ?? now);
    this.watched = now;
    this.panel?.frame(ms, now); this.bench?.frame(ms, now);
  }

  /** Estimated live application storage in MiB. Count actual uploads, including preloaded actors,
   * shared attachments, and separate MSAA buffers. WebGL cannot report driver padding or copies. */
  textureMemory() {
    const { properties } = this.renderer, seen = new Set(), sizes = { level: 0, other: 0, targets: 0 };
    const bytes = t => {
      if (t.mipmaps?.[0]?.data) return t.mipmaps.reduce((sum, m) => sum + m.data.byteLength, 0);
      const { width, height, depth = 1 } = t.isCubeTexture ? t.image[0] : t.image;
      if (t.isDepthTexture) return width * height * (t.type === THREE.UnsignedShortType ? 2 : 4);
      const channels = t.format === THREE.RedFormat ? 1 : t.format === THREE.RGFormat ? 2 : 4;
      const component = t.type === THREE.HalfFloatType ? 2 : t.type === THREE.FloatType ? 4 : 1;
      const levels = t.generateMipmaps ? 1 + Math.floor(Math.log2(Math.max(width, height))) : t.mipmaps.length || 1;
      let pixels = 0;
      for (let i = 0; i < levels; i++) pixels += Math.max(1, width >> i) * Math.max(1, height >> i) * (t.isData3DTexture ? Math.max(1, depth >> i) : depth);
      return pixels * channels * component * (t.isCubeTexture ? 6 : 1);
    };
    const add = (t, group) => {
      if (!t?.isTexture) return;
      const handle = properties.get(t).__webglTexture;
      if (!handle || seen.has(handle)) return;
      seen.add(handle);
      sizes[group ?? (t.isCompressedArrayTexture ? 'level' : 'other')] += bytes(t);
    };
    const { post, shadows, ctx } = this;
    for (const target of new Set([...post.targets, ...post.meters, post.dirt, shadows.staticTarget, shadows.movingTarget,
      shadows.blockers, this.sky.target, ctx.world?.art?.reflections?.target])) {
      if (!target) continue;
      const p = properties.get(target);
      if (!p.__webglFramebuffer) continue;
      add(target.texture, 'targets'); add(target.depthTexture, 'targets');
      if (p.__webglMultisampledFramebuffer) sizes.targets += target.samples * (bytes(target.texture) + bytes(target.depthTexture));
      if (p.__webglDepthbuffer && !target.depthTexture) sizes.targets += target.width * target.height * 3;
    }
    add(post.smaa._areaTexture); add(post.smaa._searchTexture);
    for (const t of ctx.enemies?.assets?.resources?.().textures ?? []) add(t);
    for (const t of ctx.weapons?.view?.retained ?? []) add(t);
    for (const root of [this.ctx.scene, this.ctx.viewScene]) root.traverse((o) => {
      add(o.skeleton?.boneTexture);
      for (const m of [o.material].flat()) if (m) {
        for (const value of Object.values(m)) add(value);
        for (const uniform of Object.values(this.renderer.properties.get(m).uniforms ?? {})) add(uniform?.value);
      }
    });
    const mb = Object.fromEntries(Object.entries(sizes).map(([k, v]) => [k, Math.round(v / 1048576)]));
    return { ...mb, total: mb.level + mb.other + mb.targets };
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
    if (this.resolution.measure()) { this.applySettings(); }
    this.#watch();
    if (this.sizeDirty || this.outputRatio !== outputRatio()) this.resize();
    renderer.info.reset();
    this.timings.begin();

    scene.updateMatrixWorld();
    camera.updateMatrixWorld();
    // These two move lights of the first-person scene, so they come before its matrices. Otherwise the gun is lit
    // from last frame's places for one frame, and a light that has just been switched on sits inside the lens.
    this.lights.update(dt, camera);
    this.#followCamera(dt);
    viewScene.updateMatrixWorld();
    // The matrices are up to date. Switching this off saves one more walk over both graphs.
    scene.matrixWorldAutoUpdate = viewScene.matrixWorldAutoUpdate = false;

    if (this.needsLevel) this.#prepareLevel();
    else if ((this.shadows.scanIn -= 1) <= 0) { this.shadows.scanIn = 10; this.shadows.scan(scene); this.shadows.updateStatic(renderer, scene, camera); }
    this.shadows.updateMoving(renderer, scene, camera, viewScene);
    this.timings.mark('shadows');
    this.shadowCalls = renderer.info.render.calls;

    const gl = renderer.getContext();
    this.shadows.select('world');
    this.ctx.world?.art?.reflections?.update(this);
    this.timings.mark('reflections');
    renderer.setRenderTarget(post.scene);
    renderer.clear(false, true, false); // The sky covers every pixel, so only depth needs clearing.
    gl.depthRange(VIEW_DEPTH_RANGE, 1);
    // three resolves the samples after every render call. Hide them from the first one, so that it happens once.
    const { samples } = post.scene, gun = !this.ctx.freeCamera?.hideViewmodel;
    if (gun) post.scene.samples = 0;
    renderer.render(scene, camera);
    post.scene.samples = samples;
    this.timings.mark('world');
    if (gun) {
      gl.depthRange(0, VIEW_DEPTH_RANGE);
      this.shadows.select('view');
      renderer.render(viewScene, viewCamera);
      this.timings.mark('gun');
    }
    gl.depthRange(0, 1);

    Object.assign(frame, { options, camera, viewCamera, dt, time: this.time, sunMap: this.shadows.staticTarget.depthTexture, mark: this.timings.mark });
    // The operator travels with the camera, so in the third-person view he must stay sharp like the first-person gun.
    frame.still = this.ctx.player?.thirdPerson && !this.ctx.freeCamera ? this.ctx.player.rig.shoulder.gap + 0.6 : 0;
    frame.openness = this.probes.openness(camera.position);
    // Indoors the air near the eye is clear. The change is slow enough to pass unnoticed in a doorway.
    const clear = THREE.MathUtils.lerp(FOG.indoors, FOG.near, THREE.MathUtils.smoothstep(frame.openness, 0.12, 0.45));
    shared.ironFog.value[3] += (clear - shared.ironFog.value[3]) * (post.snap > 0 ? 1 : Math.min(1, dt * 2.5));
    this.#fadeEffects(dt);
    post.draw(frame);
    this.timings.end();
    this.calls = renderer.info.render.calls; this.triangles = renderer.info.render.triangles;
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
