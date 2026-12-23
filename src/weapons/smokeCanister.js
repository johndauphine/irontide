/**
 * The smoke grenade as an object: a painted steel canister with a fuse head and a lever, built in code.
 * It borrows the shader and the wear maps of the frag grenade, so it costs no download and no extra shader.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Half sections in metres, [radius, height] from the bottom up. The origin lies where the hand closes. */
const BODY = [[0, -0.055], [0.0265, -0.055], [0.0285, -0.053], [0.0285, -0.050], [0.0272, -0.049], [0.0272, 0.046], [0.0285, 0.047], [0.0285, 0.050], [0.0265, 0.052], [0.012, 0.053]];
const FUSE = [[0.012, 0.053], [0.0125, 0.055], [0.0125, 0.064], [0.0105, 0.066], [0.0105, 0.076], [0, 0.077]];
const SIZE = 256;
/** Share of the texture height that shows the body. The strip above it is bare metal, for the fuse and lever. */
const PAINTED = 0.8;

/** Lay a part into rows [from, to] of the paint by height. A lathe spreads rows by corner, which would stretch the letters. */
function place(geometry, from, to) {
  const { uv, position } = geometry.attributes;
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox;
  for (let i = 0; i < uv.count; i += 1) uv.setY(i, from + ((position.getY(i) - min.y) / (max.y - min.y)) * (to - from));
  return geometry;
}

function buildGeometry() {
  const lathe = (points, sides) => new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(r, y)), sides);
  const lever = new THREE.BoxGeometry(0.011, 0.075, 0.0022).translate(0, 0.036, 0.0312);
  const hinge = new THREE.BoxGeometry(0.011, 0.0022, 0.026).translate(0, 0.0735, 0.0195);
  return mergeGeometries([place(lathe(BODY, 28), 0, PAINTED), ...[lathe(FUSE, 16), lever, hinge].map((part) => place(part, PAINTED + 0.05, 0.98))]);
}

/** Grey-green paint, a pale band and stencilled letters. */
function paint() {
  const canvas = document.createElement('canvas'); canvas.width = SIZE * 2; canvas.height = SIZE;
  const g = canvas.getContext('2d'), row = (v) => SIZE * (1 - v * PAINTED);
  g.fillStyle = '#6d6f69'; g.fillRect(0, 0, canvas.width, SIZE); // Bare metal.
  g.fillStyle = '#59605a'; g.fillRect(0, row(1), canvas.width, SIZE);
  g.fillStyle = '#c9c8bd'; g.fillRect(0, row(0.8), canvas.width, SIZE * 0.07);
  g.font = `700 ${SIZE * 0.13}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const x of [0.25, 0.75]) { g.fillText('SMOKE', canvas.width * x, row(0.52)); g.fillText('WHITE', canvas.width * x, row(0.34)); }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace; texture.wrapS = THREE.RepeatWrapping;
  return texture;
}

/** @param {THREE.MeshStandardMaterial} like material of the frag grenade @returns {{geometry, material}} */
export function createCanister(like) {
  const material = like.clone();
  // A clone leaves these two out. With them, both grenades share one compiled shader.
  material.onBeforeCompile = like.onBeforeCompile; material.customProgramCacheKey = like.customProgramCacheKey;
  material.name = 'smoke canister'; material.map = paint();
  material.normalScale.setScalar(0.25); material.aoMapIntensity = 0.3; material.metalness = 0.35;
  return { geometry: buildGeometry(), material };
}
