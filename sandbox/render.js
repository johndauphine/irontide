/** Builds the render sandbox scene and exposes the same `window.__game` interface as the game. */
import * as THREE from 'three';
import { Assets } from '../src/core/assets.js';
import { EventBus } from '../src/core/events.js';
import { Settings } from '../src/core/settings.js';
import { logHistory } from '../src/core/logger.js';
import RenderSystem from '../src/render/RenderSystem.js';

const params = new URLSearchParams(location.search);
const events = new EventBus();
const ctx = {
  canvas: document.getElementById('game'), events, settings: new Settings(events), assets: new Assets(events), params, engine: { harness: params.has('harness') },
  scene: new THREE.Scene(), viewScene: new THREE.Scene(),
  camera: new THREE.PerspectiveCamera(80, innerWidth / innerHeight, 0.05, 600), viewCamera: new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.01, 10),
};
ctx.camera.rotation.order = 'YXZ';
const render = ctx.render = new RenderSystem(ctx);
await render.init();

/** Tileable noise painted on a canvas: enough texture to judge sharpening, grain and gloss. */
function noiseTexture(base, spread, size = 512, blocks = 0) {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = size;
  const g = canvas.getContext('2d'), image = g.createImageData(size, size);
  const cell = (n) => Array.from({ length: n * n }, () => Math.random());
  const grids = [8, 32, 128, 512].map((n) => [n, cell(n)]);
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
    let v = 0;
    for (const [n, c] of grids) {
      const fx = x / size * n, fy = y / size * n, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
      const at = (a, b) => c[(a % n) + (b % n) * n];
      v += ((at(ix, iy) * (1 - tx) + at(ix + 1, iy) * tx) * (1 - ty) + (at(ix, iy + 1) * (1 - tx) + at(ix + 1, iy + 1) * tx) * ty - 0.5) * 0.5;
    }
    const joint = blocks && (x % (size / blocks) < 3 || y % (size / blocks) < 3) ? 0.6 : 1;
    const i = (y * size + x) * 4;
    for (let k = 0; k < 3; k += 1) image.data[i + k] = Math.max(0, base[k] * (1 + v * spread) * joint);
    image.data[i + 3] = 255;
  }
  g.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping; texture.anisotropy = 8;
  return texture;
}
const srgb = (t) => { t.colorSpace = THREE.SRGBColorSpace; return t; };
const surface = (rgb, rough, metal = 0, repeat = 1, blocks = 0) => {
  const map = srgb(noiseTexture(rgb, 0.7, 512, blocks)), roughnessMap = noiseTexture([255, rough * 255, 255], 0.35);
  map.repeat.set(repeat, repeat); roughnessMap.repeat.set(repeat, repeat);
  return new THREE.MeshStandardMaterial({ map, roughnessMap, metalness: metal });
};
const M = {
  ground: surface([128, 120, 110], 0.85, 0, 16, 4), wall: surface([176, 160, 138], 0.9, 0, 3, 6), brick: surface([132, 78, 58], 0.9, 0, 3, 8),
  red: surface([150, 46, 34], 0.5, 0.1), blue: surface([46, 84, 112], 0.5, 0.1), steel: surface([150, 150, 152], 0.35, 1), dark: surface([46, 46, 48], 0.5, 0.6), wood: surface([120, 88, 58], 0.75),
};
const { scene, viewScene } = ctx;
const box = (w, h, d, x, y, z, m, parent = scene) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); o.castShadow = o.receiveShadow = true; parent.add(o); return o; };
box(90, 1, 70, 0, -0.5, 0, M.ground);
box(12, 2.6, 2.4, -8, 1.3, -10, M.red); box(12, 2.6, 2.4, -7, 3.9, -10.2, M.blue); box(6, 2.6, 2.4, 7, 1.3, -14, M.blue);
// A hall with a door and roof slots.
box(0.4, 6, 20, 14, 3, 0, M.brick); box(0.4, 6, 20, 30, 3, 0, M.brick); box(16, 6, 0.4, 22, 3, -10, M.brick);
box(6, 6, 0.4, 17, 3, 10, M.brick); box(6, 6, 0.4, 27, 3, 10, M.brick); box(4, 2.6, 0.4, 22, 4.7, 10, M.brick);
for (let i = 0; i < 6; i += 1) box(16.4, 0.3, 2.6, 22, 6.15, -8.6 + i * 3.4, M.dark);
// Market street facades, balconies and a cable run.
for (let i = 0; i < 5; i += 1) {
  box(0.6, 9 + (i % 3) * 2, 8, -24, 4.5 + (i % 3), -20 + i * 8.6, i % 2 ? M.wall : M.brick);
  for (let k = 0; k < 2; k += 1) { box(1.4, 0.15, 3, -23, 3.2 + k * 3, -20 + i * 8.6, M.dark); for (let j = 0; j < 9; j += 1) box(0.03, 0.9, 0.03, -22.4, 3.7 + k * 3, -21.4 + i * 8.6 + j * 0.35, M.dark); }
}
for (let i = 0; i < 7; i += 1) box(8, 7 + (i * 37) % 9, 8, -42 + i * 14, 4, -34, i % 2 ? M.wall : M.brick);
for (let i = 0; i < 5; i += 1) box(0.9, 0.9, 0.9, 1.5 + (i % 3) * 1.02, 0.45 + Math.floor(i / 3) * 0.9, 1 + (i % 2) * 0.2, M.wood).rotation.y = i * 0.2;
for (let i = 0; i < 8; i += 1) { const o = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 34, 6), M.dark); o.position.set(-6, 7 + i * 0.12, -16 + i * 3); o.rotation.z = Math.PI / 2 + 0.02 * i; o.castShadow = true; scene.add(o); }
const spheres = [
  new THREE.MeshStandardMaterial({ color: 0xc9c9cc, metalness: 1, roughness: 0.12 }), new THREE.MeshStandardMaterial({ color: 0xb8a27c, metalness: 1, roughness: 0.42 }),
  new THREE.MeshPhysicalMaterial({ color: 0x7c1c14, roughness: 0.5, clearcoat: 1, clearcoatRoughness: 0.08 }), new THREE.MeshStandardMaterial({ color: 0x8f8a82, roughness: 0.95 }),
  new THREE.MeshPhysicalMaterial({ color: 0xb98468, roughness: 0.48, sheen: 0.4, sheenColor: 0xff8866 }), new THREE.MeshStandardMaterial({ color: 0x4a5138, roughness: 0.85 }),
];
spheres.forEach((m, i) => { const o = new THREE.Mesh(new THREE.SphereGeometry(0.42, 48, 32), m); o.position.set(-3.4 + i * 0.98, 0.42, 5.4); o.castShadow = o.receiveShadow = true; o.userData.shadow = i % 2 ? 'dynamic' : undefined; scene.add(o); });
const lamp = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.08, 0.16), new THREE.MeshStandardMaterial({ color: 0, emissive: 0xffd9a0, emissiveIntensity: 40 })); lamp.position.set(22, 4.6, -9.6); scene.add(lamp);

// Stand-in gun: enough shapes to judge first-person light, self-shadow and blur.
const gun = new THREE.Group(); viewScene.add(gun);
box(0.045, 0.07, 0.30, 0, 0, -0.36, M.dark, gun); box(0.036, 0.045, 0.26, 0, 0.012, -0.62, M.dark, gun); box(0.03, 0.12, 0.05, 0, -0.09, -0.40, M.dark, gun); box(0.032, 0.1, 0.045, 0, -0.08, -0.25, M.dark, gun);
box(0.03, 0.05, 0.08, 0, 0.065, -0.36, M.dark, gun);
const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.2, 16), M.steel); barrel.rotation.x = Math.PI / 2; barrel.position.set(0, 0.012, -0.82); barrel.castShadow = barrel.receiveShadow = true; gun.add(barrel);
const hand = new THREE.Mesh(new THREE.CapsuleGeometry(0.035, 0.09, 6, 16), spheres[4]); hand.position.set(-0.01, -0.03, -0.62); hand.rotation.z = 1.1; hand.castShadow = hand.receiveShadow = true; gun.add(hand);
gun.position.set(0.13, -0.13, 0);
ctx.gun = gun;

events.emit('engine:ready');
const look = (view) => {
  ctx.freeCamera = view; if (!view) return;
  ctx.camera.position.fromArray(view.position); ctx.camera.lookAt(new THREE.Vector3().fromArray(view.target));
  if (view.fov) { ctx.camera.fov = view.fov; ctx.camera.updateProjectionMatrix(); }
};
globalThis.__game = { ctx, THREE, ready: true, logs: logHistory, step() {}, render: (dt = 1 / 60) => render.draw(dt), freeCamera: look };
