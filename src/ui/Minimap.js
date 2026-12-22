/**
 * Tactical map. A floor plan is drawn once from the level geometry, then only moved with transforms.
 *
 * The plan comes from two orthographic passes looking straight down:
 *  1. A camera placed 1.4 m above the yard. Where it sees the back of a face, it is inside a wall or a
 *     container, so those pixels are solid. Everything else reports the height of the floor below.
 *  2. A camera high above, which reveals where a roof covers the floor.
 * This gives a clean plan with rooms and doorways instead of a muddy aerial photo.
 */
import * as THREE from 'three';
import { createLogger } from '../core/logger.js';
import { CONE, MARKS, PLAYER, diamond } from './icons.js';
import { el, metrics, setOpacity, setTransform, svg } from './dom.js';

const log = createLogger('minimap');
const PIXELS_PER_METRE = 6;
const SLICE = 1.4;
const METRES_ACROSS = 46;
const BLIPS = 12;
const SHOT_SECONDS = 2.2;

const MATERIAL = () => new THREE.ShaderMaterial({
  side: THREE.DoubleSide,
  vertexShader: `
    #include <common>
    #include <batching_pars_vertex>
    varying float vHeight;
    void main() {
      #include <batching_vertex>
      vec4 p = vec4(position, 1.0);
      #ifdef USE_BATCHING
        p = batchingMatrix * p;
      #endif
      #ifdef USE_INSTANCING
        p = instanceMatrix * p;
      #endif
      p = modelMatrix * p;
      vHeight = p.y;
      gl_Position = projectionMatrix * viewMatrix * p;
    }`,
  // Height is packed as 0..1 for -4..12 m. Green marks front faces, blue marks drawn pixels.
  fragmentShader: `varying float vHeight;
    void main() { gl_FragColor = vec4(clamp((vHeight + 4.0) / 16.0, 0.0, 1.0), gl_FrontFacing ? 1.0 : 0.0, 1.0, 1.0); }`,
});

export class Minimap {
  constructor(parent) {
    this.root = el('div', 'minimap', parent);
    this.spin = el('div', 'spin', this.root);
    this.pan = el('div', 'pan', this.spin);
    this.canvas = el('canvas', '', this.pan);
    svg('0 0 120 90', CONE, 'cone', this.root);
    this.blips = Array.from({ length: BLIPS }, () => {
      const node = el('div', 'blip', this.root); el('i', '', node); setOpacity(node, 0);
      return { node, position: new THREE.Vector3(), until: -1 };
    });
    this.marks = new Map();
    svg('0 0 24 24', PLAYER, 'me', this.root);
    this.north = el('div', 'north', this.root); el('span', '', this.north, 'N');
    this.bounds = { minX: -30, minZ: -30, sizeX: 60, sizeZ: 60 };
    this.canvas.width = this.canvas.height = 8;
  }

  /** Draw the floor plan. Called once, after every system has started. */
  build(ctx) {
    try {
      const data = this.#photograph(ctx);
      if (data) this.#paint(data, ctx.world);
    } catch (error) { log.warn('the map picture could not be made', error); }
  }

  #photograph(ctx) {
    const renderer = ctx.render?.renderer;
    if (!renderer?.isWebGLRenderer) return null;
    const box = this.#measure(ctx);
    const width = Math.round(box.sizeX * PIXELS_PER_METRE); const height = Math.round(box.sizeZ * PIXELS_PER_METRE);
    const target = new THREE.WebGLRenderTarget(width, height, { depthBuffer: true, generateMipmaps: false, colorSpace: THREE.NoColorSpace });
    const { scene } = ctx;
    const camera = new THREE.OrthographicCamera(-box.sizeX / 2, box.sizeX / 2, box.sizeZ / 2, -box.sizeZ / 2, 0.01, 80);
    camera.up.set(0, 0, -1);
    const material = MATERIAL();
    const saved = { background: scene.background, environment: scene.environment, fog: scene.fog, override: scene.overrideMaterial,
      target: renderer.getRenderTarget(), shadows: renderer.shadowMap.autoUpdate, tone: renderer.toneMapping, clear: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), auto: renderer.autoClear };
    const hidden = [];
    scene.traverse((o) => {
      const see = o.visible && (o.isSkinnedMesh || o.isPoints || o.isSprite || o.isLine || (o.isMesh && [o.material].flat().some((m) => m?.transparent || m?.depthWrite === false || m?.isShaderMaterial)));
      if (see) { o.visible = false; hidden.push(o); }
    });
    const passes = [];
    try {
      scene.background = null; scene.fog = null; scene.overrideMaterial = material;
      renderer.shadowMap.autoUpdate = false; renderer.toneMapping = THREE.NoToneMapping; renderer.autoClear = true;
      renderer.setClearColor(0x000000, 0);
      for (const y of [SLICE, 60]) {
        camera.position.set(box.minX + box.sizeX / 2, y, box.minZ + box.sizeZ / 2);
        camera.lookAt(camera.position.x, y - 1, camera.position.z);
        camera.updateMatrixWorld();
        renderer.setRenderTarget(target);
        renderer.clear();
        renderer.render(scene, camera);
        const pixels = new Uint8Array(width * height * 4);
        renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
        passes.push(pixels);
      }
    } finally {
      hidden.forEach((o) => { o.visible = true; });
      scene.background = saved.background; scene.fog = saved.fog; scene.overrideMaterial = saved.override;
      renderer.shadowMap.autoUpdate = saved.shadows; renderer.toneMapping = saved.tone; renderer.autoClear = saved.auto;
      renderer.setClearColor(saved.clear, saved.alpha); renderer.setRenderTarget(saved.target);
      target.dispose(); material.dispose();
    }
    this.bounds = box;
    return { width, height, slice: passes[0], top: passes[1] };
  }

  /** The map covers every place that gameplay uses, plus a margin. The backdrop beyond it is left out. */
  #measure({ world }) {
    if (Array.isArray(world?.bounds)) { const [x0, x1, z0, z1] = world.bounds; return { minX: x0 - 3, minZ: z0 - 3, sizeX: x1 - x0 + 6, sizeZ: z1 - z0 + 6 }; }
    const box = new THREE.Box2();
    const add = (p) => { const v = p?.position ?? p; if (v?.isVector3) box.expandByPoint(new THREE.Vector2(v.x, v.z)); };
    [world?.spawns?.player, ...(world?.spawns?.enemy ?? []), ...(world?.objectives ?? []), ...(world?.cover ?? [])].forEach(add);
    if (box.isEmpty()) box.set(new THREE.Vector2(-30, -30), new THREE.Vector2(30, 30));
    box.expandByScalar(8);
    return { minX: box.min.x, minZ: box.min.y, sizeX: Math.min(160, box.max.x - box.min.x), sizeZ: Math.min(160, box.max.y - box.min.y) };
  }

  #paint({ width, height, slice, top }, world) {
    const { canvas } = this;
    canvas.width = width; canvas.height = height;
    const kind = new Uint8Array(width * height); // 0 outside, 1 floor, 2 roofed floor, 3 low cover, 4 solid, 5 closed building
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const from = ((height - 1 - y) * width + x) * 4; // GL rows start at the bottom
        const floor = (slice[from] / 255) * 16 - 4;
        const roof = (top[from] / 255) * 16 - 4;
        let value = 1;
        if (!slice[from + 2]) value = 0;
        else if (!slice[from + 1]) value = 4;
        else if (floor > 0.45) value = 3;
        else if (roof > 2.2) value = 2;
        kind[y * width + x] = value;
      }
    }
    this.#fillClosed(kind, width, height, world);
    const g = canvas.getContext('2d');
    const image = g.createImageData(width, height);
    const colours = [[0, 0, 0, 0], [62, 70, 73, 205], [88, 98, 101, 215], [132, 141, 140, 235], [178, 185, 181, 242], [118, 128, 128, 232]];
    for (let i = 0; i < kind.length; i += 1) {
      const x = i % width;
      const tall = kind[i] >= 3;
      const edge = tall && ((x > 0 && kind[i - 1] < 3) || (x < width - 1 && kind[i + 1] < 3) || kind[i - width] < 3 || kind[i + width] < 3);
      const c = colours[kind[i]];
      image.data.set(edge ? [238, 240, 236, 255] : c, i * 4);
    }
    g.putImageData(image, 0, 0);
  }

  /**
   * Roofed areas that nobody can walk into are solid: closed containers and houses without rooms.
   * Each connected area is judged as a whole by how much of it the navigation grid covers.
   */
  #fillClosed(kind, width, height, world) {
    if (!world?.playable) return;
    const seen = new Uint8Array(kind.length); const stack = []; const point = new THREE.Vector3();
    for (let start = 0; start < kind.length; start += 1) {
      if (kind[start] !== 2 || seen[start]) continue;
      const area = []; stack.push(start); seen[start] = 1;
      while (stack.length) {
        const i = stack.pop(); area.push(i); const x = i % width;
        for (const next of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
          if (next >= 0 && next < kind.length && kind[next] === 2 && !seen[next]) { seen[next] = 1; stack.push(next); }
        }
      }
      let open = 0; let count = 0;
      // Sample well inside the area, because the grid also answers for places just beside it.
      const deep = area.filter((i) => [6, -6, 6 * width, -6 * width].every((step) => kind[i + step] === 2));
      for (let k = 0; k < deep.length; k += 1 + Math.floor(deep.length / 200)) {
        point.set(this.bounds.minX + (deep[k] % width) / PIXELS_PER_METRE, 0, this.bounds.minZ + Math.floor(deep[k] / width) / PIXELS_PER_METRE);
        count += 1; if (world.playable(point)) open += 1;
      }
      if (count && open < count * 0.5) for (const i of area) kind[i] = area.length > 2500 ? 5 : 4;
    }
  }

  /** Show or move an objective or supply mark. Pass null to remove it. */
  mark(id, position, kind, letter) {
    let entry = this.marks.get(id);
    if (!position) { entry?.node.remove(); this.marks.delete(id); return; }
    if (!entry) {
      const node = el('div', 'blip', this.root);
      const [box, markup] = kind === 'objective' ? ['0 0 32 32', diamond(letter)] : (MARKS[kind] ?? MARKS.objective)();
      svg(box, markup, '', node);
      entry = { node, position: new THREE.Vector3(), clamp: kind !== 'supply' };
      this.marks.set(id, entry);
    }
    entry.position.copy(position);
  }

  /** A shot reveals its shooter for a moment. */
  shot(position, now) {
    let slot = this.blips[0];
    for (const blip of this.blips) {
      if (blip.until > now && blip.position.distanceToSquared(position) < 4) { slot = blip; break; }
      if (blip.until < slot.until) slot = blip;
    }
    slot.position.copy(position); slot.until = now + SHOT_SECONDS;
  }

  update(x, z, heading, now, rotate = true) {
    const { rem } = metrics;
    const scale = (14.5 * rem) / METRES_ACROSS; // CSS pixels per metre
    const turn = rotate ? -heading : 0;
    this.sin = Math.sin(turn); this.cos = Math.cos(turn);
    setTransform(this.spin, `rotate(${(turn * 57.29578).toFixed(1)}deg)`);
    const s = scale / PIXELS_PER_METRE;
    setTransform(this.pan, `translate(${((this.bounds.minX - x) * scale).toFixed(1)}px,${((this.bounds.minZ - z) * scale).toFixed(1)}px) scale(${s.toFixed(3)})`);
    const w = 14.5 * rem;
    for (const blip of this.blips) {
      const left = blip.until - now;
      setOpacity(blip.node, Math.min(1, Math.max(0, left)));
      if (left > 0) this.#place(blip.node, blip.position.x - x, blip.position.z - z, scale, w, false);
    }
    for (const { node, position, clamp } of this.marks.values()) this.#place(node, position.x - x, position.z - z, scale, w, clamp);
    this.#place(this.north, 0, -1000, scale, w, true, 0.75);
  }

  /** Rotate an offset in metres into the map and keep it inside the frame when asked. */
  #place(node, dx, dz, scale, w, clamp, inset = 0.95) {
    let px = (dx * this.cos - dz * this.sin) * scale;
    let py = (dx * this.sin + dz * this.cos) * scale;
    if (clamp) {
      const m = inset * metrics.rem;
      const right = w / 2 - m; const up = w * 0.62 - m; const down = w * 0.38 - m;
      const k = Math.min(1, right / Math.max(1e-3, Math.abs(px)), (py < 0 ? up : down) / Math.max(1e-3, Math.abs(py)));
      px *= k; py *= k;
    }
    setTransform(node, `translate(${px.toFixed(1)}px,${py.toFixed(1)}px)`);
  }
}
