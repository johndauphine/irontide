/** Renderer regressions that can run without a browser or graphics device. */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { QUALITY } from '../src/core/settings.js';
import RenderSystem from '../src/render/RenderSystem.js';
import { Resolution } from '../src/render/resolution.js';
import { SunShadows } from '../src/render/shadows.js';
import { FixtureField } from '../src/render/FixtureField.js';
import { WetReflections, reflectCamera } from '../src/render/WetReflections.js';
import { shared } from '../src/render/chunks.js';
import { shrinkTextures } from '../src/render/shrink.js';
import { sameMips, uniquePages } from '../src/render/mips.js';
import { packChannels } from '../src/weapons/GunModel.js';
import { PostChain } from '../src/render/post.js';
import { WorkLights } from '../src/world/WorkLights.js';
import { ContactShadows } from '../src/world/ContactShadows.js';
import { createMaterials } from '../src/world/shaders.js';

test('High uses the actual 4K drawing buffer once and restores its normal targets across resizes and presets', t => {
  const settings = { quality: 'high', get(key) { return this[key]; }, get gfx() { return QUALITY[this.quality]; } };
  const camera = new THREE.PerspectiveCamera(), viewCamera = new THREE.PerspectiveCamera();
  const render = new RenderSystem({ settings, camera, viewCamera });
  const gl = {}, detail = shared.ironDetail.value.slice();
  const saved = ['innerWidth', 'innerHeight', 'devicePixelRatio'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  t.after(() => {
    shared.ironDetail.value.set(detail);
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
    }
  });
  let output, scene, maxWidth = Infinity;
  render.renderer = {
    capabilities: { maxTextureSize: 8192 }, getContext: () => gl,
    setPixelRatio(ratio) { assert.equal(ratio, 1); },
    setSize(w, h, css) {
      assert.equal(css, false);
      output = [w, h]; gl.drawingBufferWidth = Math.min(maxWidth, w); gl.drawingBufferHeight = h;
    },
  };
  render.shadows = new SunShadows(render.toSun);
  render.post = { setSize(w, h, samples) { scene = [w, h, samples]; } };
  render.resolution = new Resolution(settings, false);
  render.applySettings();
  function check(w, h, ratio, buffer, target, scale = 1) {
    Object.assign(globalThis, { innerWidth: w, innerHeight: h, devicePixelRatio: ratio });
    render.resize();
    assert.deepEqual(output, buffer);
    assert.deepEqual(scene, target);
    assert.equal(render.options.samples, target[2]);
    assert.equal(render.resolution.scale, scale);
    assert.equal(render.sizeDirty, false);
    assert.equal(camera.aspect, w / h);
    assert.equal(viewCamera.aspect, w / h);
  }
  const uhd = [3840, 2160], high = [3072, 1728, 0];
  for (const [w, h, ratio] of [[3840, 2160, 1], [3072, 1728, 1.25], [2560, 1440, 1.5], [2560, 1440, 2]]) {
    check(w, h, ratio, uhd, high, 0.8);
    assert.deepEqual(render.options, { ao: true, bloom: true, motionBlur: true, volumetrics: true, smaa: true, samples: 0 });
  }
  check(2160, 3840, 1, [2160, 3840], [1728, 3072, 0], 0.8);
  check(4096, 2160, 1, [4096, 2160], [3277, 1728, 0], 0.8);
  for (const [w, h] of [[3840, 2159], [3839, 2160], [5120, 1440], [1920, 1080]]) check(w, h, 1, [w, h], [w, h, 2]);
  check(1920, 1080, 2, [2880, 1620], [1920, 1080, 2]);
  maxWidth = 3800; // The driver may allocate less than the requested canvas.
  check(2560, 1440, 1.5, uhd, [2560, 1440, 2]);
  maxWidth = Infinity;
  check(2560, 1440, 1.5, uhd, high, 0.8);
  for (const [quality, target] of [['ultra', [3200, 1800, 4]], ['low', [1792, 1008, 0]], ['medium', [2176, 1224, 0]], ['high', high]]) {
    settings.quality = quality;
    render.useQuality();
    check(2560, 1440, 1.5, uhd, target, quality === 'high' ? 0.8 : 1);
  }
  settings.motionBlur = false;
  render.applySettings();
  check(2560, 1440, 1.5, uhd, high, 0.8);
  assert.equal(render.options.motionBlur, false);
  check(2560, 1440, 1, [2560, 1440], [2560, 1440, 2]);
});

test('adaptive High steps down from 80%, recovers to that ceiling, and resets when leaving 4K', t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const settings = { quality: 'high', autoScale: false, get(key) { return this[key]; } };
  const resolution = new Resolution(settings);
  const frames = (n, ms) => { for (let i = 0; i < n; i++) { now += ms; resolution.measure(); } };
  resolution.setOutput(3840, 2160);
  frames(200, 20);
  assert.equal(resolution.scale, 0.8);
  settings.autoScale = true;
  frames(65, 20);
  assert.equal(resolution.scale, 0.7);
  assert.equal(resolution.setOutput(3840, 2160), false);
  assert.equal(resolution.scale, 0.7);
  frames(500, 32);
  assert.equal(resolution.relief, true);
  assert.equal(resolution.scale, 0.54);
  frames(30000, 16);
  assert.equal(resolution.relief, false);
  assert.equal(resolution.scale, 0.8);
  frames(500, 32);
  assert.equal(resolution.relief, true);
  resolution.setOutput(1920, 1080);
  assert.equal(resolution.relief, false);
  assert.equal(resolution.scale, 1);
});

test('only identical pages share a layer, including every channel and distant mip', () => {
  const map = last => new THREE.CompressedTexture([
    { width: 8, height: 8, data: new Uint8Array(32) },
    { width: 4, height: 4, data: new Uint8Array(8).fill(last) },
  ], 8, 8, THREE.RGBA_S3TC_DXT1_Format);
  const a = map(1), b = map(1);
  assert.ok(sameMips(a, b));
  b.colorSpace = THREE.SRGBColorSpace;
  assert.ok(!sameMips(a, b));
  const { unique, indices } = uniquePages([[a, map(2)], [map(1), map(3)], [map(1), map(2)], [b, map(2)]]);
  assert.equal(unique.length, 3);
  assert.deepEqual(indices, [0, 1, 0, 2]);
});

test('packed weapon channels preserve authored Z and the entire surface map', () => {
  const normal = Uint8Array.of(14, 0, 223, 255, 123, 87, 196, 255);
  const surface = Uint8Array.of(12, 40, 55, 255, 2, 39, 212, 255);
  assert.deepEqual([...packChannels(normal, surface)], [14, 0, 123, 87]);
  assert.deepEqual([...surface], [12, 40, 55, 223, 2, 39, 212, 196]);
});

test('storage counts hardware handles, preloads, cube mip faces and separate MSAA buffers once', () => {
  const source = new THREE.Texture({ width: 512, height: 512 });
  source.generateMipmaps = false;
  const shared = source.clone(), otherSampler = source.clone();
  const ctx = { scene: new THREE.Scene(), viewScene: new THREE.Scene(),
    enemies: { assets: { resources: () => ({ textures: [source, shared, otherSampler] }) } } };
  const render = new RenderSystem(ctx);
  const target = new THREE.WebGLRenderTarget(512, 512, {
    samples: 2, depthTexture: new THREE.DepthTexture(512, 512, THREE.FloatType),
  });
  const cube = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType, generateMipmaps: false });
  cube.texture.mipmaps = [256, 128, 64, 32, 16, 8].map(size => ({ width: size, height: size }));
  render.shadows = {}; render.sky = { target: cube };
  render.post = { targets: [target, target], meters: [], smaa: {} };
  const handles = new Map();
  render.renderer = { properties: { get: object => handles.get(object) ?? {} } };
  for (const t of [source, otherSampler, target.texture, target.depthTexture, cube.texture]) handles.set(t, { __webglTexture: {} });
  handles.set(shared, handles.get(source));
  handles.set(target, { __webglFramebuffer: {}, __webglMultisampledFramebuffer: {} });
  handles.set(cube, { __webglFramebuffer: [] });
  assert.deepEqual(render.textureMemory(), { level: 0, other: 2, targets: 10, total: 12 });
  handles.delete(otherSampler);
  assert.equal(render.textureMemory().other, 1);
});

test('post targets reuse dead passes, with isolated depth whenever the scene draws into a texture', () => {
  const vector = () => ({ value: new THREE.Vector2() });
  const depthMap = {};
  const post = Object.assign(Object.create(PostChain.prototype), {
    renderer: { extensions: { has: () => false } },
    smaa: { _edgesRT: new THREE.WebGLRenderTarget(), _weightsRT: new THREE.WebGLRenderTarget(), setSize() {} },
    occlusion: { u: { depthMap, texel: vector() } }, finish: { u: { texel: vector() } },
    near: { u: { depthMap, size: vector(), scene: {} } },
    composite: { u: { depthMap, size: vector(), scene: {}, near: {}, halfScene: {}, bloom: {}, extra: {} } },
  });
  post.setSize(1920, 1080, 2);
  assert.equal(post.depthCopy, post.scene);
  assert.equal(post.soft[0], post.extra[0]);
  assert.equal(post.display[1], post.smaa._edgesRT);
  assert.equal(post.targets.length, new Set(post.targets).size);
  let disposed = 0;
  post.scene.addEventListener('dispose', () => disposed++);
  post.setSize(960, 540, 0);
  assert.equal(disposed, 1);
  assert.notEqual(post.depthCopy.depthTexture, post.scene.depthTexture);
  post.renderer.extensions.has = () => true;
  post.setSize(1920, 1080, 4);
  assert.notEqual(post.depthCopy.depthTexture, post.scene.depthTexture);
});

test('near detail follows preset switches and load shedding without reducing the sun atlas', () => {
  const settings = { get(key) { return this[key]; }, get gfx() { return QUALITY[this.quality]; } };
  const render = new RenderSystem({ settings });
  render.renderer = { capabilities: { maxTextureSize: 8192 } };
  render.shadows = new SunShadows(render.toSun);
  render.resolution = { relief: false };
  const detail = shared.ironDetail.value, saved = detail.slice();
  try {
    for (const [quality, steps, map] of [['ultra', 8, 8192], ['low', 0, 2816], ['medium', 0, 4224], ['high', 4, 5632]]) {
      settings.quality = quality;
      render.applySettings();
      assert.equal(shared.ironDetail.value, detail);
      assert.equal(detail[0] > 0, steps > 0);
      assert.equal(detail[1], steps);
      assert.equal(render.shadows.staticSize, map);
      assert.equal(render.shadows.taps, steps ? 9 : 4);
    }
    render.resolution.relief = true;
    render.applySettings();
    assert.deepEqual([...detail], [0, 0]);
    render.resolution.relief = false;
    settings.ao = false;
    render.applySettings();
    assert.equal(detail[1], 4);
    assert.equal(render.options.ao, false);
  } finally { detail.set(saved); }
});

test('relief follows named masonry layers and reuses the packed maps, leaving glass, trims and paint flat', () => {
  const layers = ['paint', 'plaster', 'trim', 'brick', 'windows', 'concrete', 'tarp', 'rubble', 'concrete_wall'];
  const maps = { arch_r: new THREE.Texture(), arch_n: new THREE.Texture() }, noise = new THREE.Texture();
  const { arch, prop } = createMaterials(maps, { noise, layers, metal: layers.map(() => 0) });
  const compile = material => {
    const shader = { ...THREE.ShaderLib.standard, uniforms: {} };
    material.onBeforeCompile(shader);
    return shader.uniforms;
  };
  const uniforms = compile(arch);
  assert.equal(uniforms.mapRough.value, maps.arch_r);
  assert.equal(uniforms.mapNormal.value, maps.arch_n);
  assert.equal(uniforms.noiseMap.value, noise);
  assert.equal(Number(arch.defines.LEVEL_BRICK), layers.indexOf('brick'));
  const depths = Object.fromEntries(layers.map((name, i) => [name, uniforms.reliefOf.value[i]]));
  for (const name of ['paint', 'trim', 'windows', 'tarp']) assert.equal(depths[name], 0);
  for (const name of ['plaster', 'brick', 'concrete', 'rubble', 'concrete_wall']) assert.ok(depths[name] > 0 && depths[name] < 0.025);
  assert.equal(compile(prop).reliefOf, undefined);
});

test('contact shadows follow a tipped drum and vanish when lifted or removed', () => {
  const scene = new THREE.Scene(), matrix = new THREE.Matrix4(), quaternion = new THREE.Quaternion();
  const prop = { name: 'barrel_red', position: new THREE.Vector3(), matrix, quaternion,
    min: [-0.28, 0, -0.28], max: [0.28, 0.88, 0.28], shown: true, scale: 1 };
  const shadows = new ContactShadows(scene, [prop]);
  const { centre, footprint } = shadows.data;
  assert.equal(centre.getW(0), 1);
  quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
  matrix.makeRotationFromQuaternion(quaternion).setPosition(3, 0.28, 6);
  shadows.place(prop);
  assert.equal(centre.getX(0), 3);
  assert.ok(Math.abs(centre.getZ(0) - 6.44) < 1e-5);
  assert.ok(Math.abs(footprint.getY(0) - 0.44) < 1e-5);
  assert.equal(centre.getW(0), 1);
  matrix.setPosition(3, 1, 6);
  shadows.place(prop);
  assert.equal(centre.getW(0), 0);
  prop.shown = false;
  matrix.setPosition(3, 0.28, 6);
  shadows.place(prop);
  assert.equal(centre.getW(0), 0);
});

test('puddle view projects the same bounce point and clips submerged geometry', () => {
  const source = new THREE.PerspectiveCamera(75, 16 / 9, 0.05, 450);
  const mirror = new THREE.PerspectiveCamera(75, 1, 0.05, 450);
  for (const pitch of [-0.7, -0.2, 0, 0.3]) {
    source.position.set(-2.1, 1.63, 12.4);
    source.rotation.set(pitch, 0.37, 0, 'YXZ');
    source.updateMatrixWorld();
    reflectCamera(source, mirror);
    assert.equal(mirror.position.y, -source.position.y);
    const bounce = new THREE.Vector3(-0.34, -0.82, 0).unproject(source).sub(source.position);
    bounce.multiplyScalar(-source.position.y / bounce.y).add(source.position);
    const point = bounce.clone().sub(mirror.position).multiplyScalar(1.9).add(mirror.position);
    const surface = bounce.clone().project(mirror), image = point.project(mirror);
    assert.ok(Math.abs(surface.x - image.x) < 1e-6 && Math.abs(surface.y - image.y) < 1e-6);
    assert.ok(surface.z < -1 && image.z > -1 && image.z < 1);
    assert.ok(mirror.projectionMatrix.elements.every(Number.isFinite));
  }
});

test('puddles reuse a stationary view, respect quality changes and restore the main camera', () => {
  const wet = new WetReflections(), camera = new THREE.PerspectiveCamera(70, 1.6, 0.1, 300);
  camera.position.set(0, 1.7, 4);
  const scene = new THREE.Scene(), floor = new THREE.Mesh(), wall = new THREE.Mesh();
  scene.add(floor, wall);
  wet.register(scene, floor);
  assert.equal(wet.camera.layers.test(wall.layers), true);
  assert.equal(wet.camera.layers.test(floor.layers), false);
  const settings = { quality: 'medium', lighting: 'afternoon', get(key) { return this[key]; } };
  let draws = 0, bound = null;
  const renderer = {
    getRenderTarget: () => bound,
    setRenderTarget: target => { bound = target; },
    clear() {},
    render(world, eye) { assert.equal(world, scene); assert.equal(eye, wet.camera); draws++; },
  };
  const render = { renderer, time: 0, ctx: { scene, camera, settings }, resolution: { relief: false } };
  wet.update(render);
  assert.equal(draws, 0);
  settings.quality = 'high';
  wet.update(render); wet.update(render);
  assert.equal(draws, 1);
  assert.equal(bound, null);
  assert.deepEqual(shared.ironViewToWorld.value, new Float32Array(camera.matrixWorld.elements));
  camera.position.x += 0.4;
  wet.update(render);
  settings.lighting = 'dusk';
  wet.update(render);
  assert.equal(draws, 3);
  render.resolution.relief = true;
  wet.update(render);
  assert.equal(wet.uniforms.reflectionGain.value, 0);
  settings.quality = 'low';
  wet.update(render);
  assert.equal(wet.target, null);
  assert.equal(wet.uniforms.reflectedScene.value, null);
});

test('packed level has valid geometry ranges and usable normals, including the loading ramp', async () => {
  const root = new URL('../public/assets/level/', import.meta.url);
  const { batches } = JSON.parse(readFileSync(new URL('scene.json', root)));
  const bytes = readFileSync(new URL('scene.bin', root));
  await MeshoptDecoder.ready;
  for (const { name, vertices, streams, indices, index, items } of batches) {
    const triangles = new Uint32Array(indices);
    const [offset, size] = index;
    assert.ok(offset + size <= bytes.length);
    MeshoptDecoder.decodeGltfBuffer(new Uint8Array(triangles.buffer), indices, 4, bytes.subarray(offset, offset + size), 'TRIANGLES');
    let next = 0;
    for (const { v: [base, length], i: [first, count] } of items) {
      assert.equal(first, next, name);
      assert.ok(base + length <= vertices && count % 3 === 0 && first + count <= indices, name);
      for (let n = first; n < first + count; n++) {
        if (triangles[n] >= length) assert.fail(`Index outside ${name} geometry at ${n}`);
      }
      next += count;
    }
    assert.equal(next, indices, name);
    const [start, count] = streams.nor;
    assert.ok(start + count <= bytes.length);
    const decoded = new Uint8Array(vertices * 4);
    MeshoptDecoder.decodeGltfBuffer(decoded, vertices, 4, bytes.subarray(start, start + count), 'ATTRIBUTES');
    const n = new Int8Array(decoded.buffer);
    for (let i = 0; i < n.length; i += 4) {
      const squared = n[i] ** 2 + n[i + 1] ** 2 + n[i + 2] ** 2;
      if (!squared) assert.fail(`Zero normal in ${name} at vertex ${i / 4}`);
    }
  }
});

test('work light falls off, respects the back plate and never bleeds over volume bounds', () => {
  const field = new FixtureField();
  const lamp = { position: new THREE.Vector3(0.375, 3.375, 0.375), normal: new THREE.Vector3(0, 0, 1),
    color: new THREE.Color(1, 0.5, 0.2), power: 18, range: 5 };
  field.bake([lamp, { ...lamp, position: new THREE.Vector3(-48, 3.375, 0.375) }]);
  const { data, width, height } = field.texture.image;
  const sample = (x, y, z) => data[4 * (x + width * (y + height * z))];
  assert.ok(sample(64, 3, 53) > sample(64, 3, 55));
  assert.ok(sample(64, 3, 55) > 0);
  assert.equal(sample(64, 3, 51), 0);
  assert.equal(sample(64, 3, 60), 0);
  assert.equal(sample(0, 3, 53), 0);
  assert.ok(sample(1, 3, 53) > 0);
  field.bake([]);
  assert.equal(field.texture.image.data.some(Boolean), false);
});

test('time of day switches both the port lamps and their halos without duplicating steelwork', () => {
  const scene = new THREE.Scene();
  let changed;
  const events = { on: (name, callback) => { if (name === 'settings:changed') changed = callback; } };
  const lights = new WorkLights({ scene, events, settings: { get: () => 'afternoon' } }, []);
  const panels = scene.getObjectByName('Floodlight panels');
  const halo = scene.getObjectByName('Quayside lighting');
  const steel = scene.getObjectByName('Port steelwork');
  assert.ok(!panels.visible && !halo.visible && steel.visible);
  assert.ok(steel.instanceMatrix.array.every(Number.isFinite));
  assert.ok(panels.count > 0 && panels.instanceMatrix.array.every(Number.isFinite));
  changed({ key: 'lighting', value: 'dusk' });
  lights.update(0.25);
  assert.ok(panels.visible && halo.visible && steel.visible);
  assert.equal(halo.material.uniforms.clock.value, 0.25);
  changed({ key: 'lighting', value: 'afternoon' });
  assert.ok(!panels.visible && !halo.visible && steel.visible);
  assert.equal(scene.children.length, 3);
});

test('high keeps full-size hero maps and caps small optics, ultra keeps both', async (t) => {
  const scene = new THREE.Scene(), viewScene = new THREE.Scene();
  const add = (limit) => {
    const map = new THREE.Texture({ width: 2048, height: 1024 });
    map.userData.maxSize = limit;
    map.flipY = false;
    viewScene.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ map })));
    return map;
  };
  const hero = add(), lens = add(1024), renderer = { properties: { get: () => ({}) } };
  const original = globalThis.createImageBitmap;
  t.after(() => { if (original) globalThis.createImageBitmap = original; else delete globalThis.createImageBitmap; });
  globalThis.createImageBitmap = async (_, opt) => ({ width: opt.resizeWidth, height: opt.resizeHeight });
  assert.equal(await shrinkTextures(renderer, { scene, viewScene }, 'ultra'), 0);
  assert.equal(lens.image.width, 2048);
  assert.equal(await shrinkTextures(renderer, { scene, viewScene }, 'high'), 1);
  assert.equal(lens.image.width, 1024);
  assert.equal(lens.image.height, 512);
  assert.equal(hero.image.width, 2048);
});
