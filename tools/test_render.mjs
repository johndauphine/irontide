/** Renderer regressions that can run without a browser or graphics device. */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { FixtureField } from '../src/render/FixtureField.js';
import { WetReflections, reflectCamera } from '../src/render/WetReflections.js';
import { shared } from '../src/render/chunks.js';
import { shrinkTextures } from '../src/render/shrink.js';
import { WorkLights } from '../src/world/WorkLights.js';
import { ContactShadows } from '../src/world/ContactShadows.js';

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
