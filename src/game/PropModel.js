/** Construction helpers for the mission's kits. Merge the fittings of each rigid object into a single draw. */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Fine speckle and linear abrasions on the painted surfaces. Stable between runs, including captures. */
export function paintedMetal() {
  const side = 256, data = new Uint8Array(side * side * 4);
  let seed = 156;
  const random = () => ((seed = Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  const mark = (i, value) => {
    const offset = (i % (side * side)) * 4;
    data[offset] = data[offset + 1] = data[offset + 2] = value;
    data[offset + 3] = 255;
  };
  for (let i = 0; i < side * side; i += 1) mark(i, 182 + random() * 73);
  for (let n = 0; n < 290; n += 1) {
    const first = Math.floor(random() * side * side), slope = 0.9 * random() - 0.45;
    const length = random() ** 4 * 40, shade = random() > 0.4 ? 104 : 255;
    for (let j = 0; j < length; j += 1) mark(first + side * side + j + side * Math.round(slope * j), shade);
  }
  const map = new THREE.DataTexture(data, side, side);
  map.generateMipmaps = true; map.minFilter = THREE.LinearMipmapLinearFilter; map.needsUpdate = true;
  return new THREE.MeshStandardMaterial({ name: 'Field paint', map, vertexColors: true, roughness: 0.61, metalness: 0.21 });
}

/** Primitive dimensions and offsets are in metres. +Z faces the operator. */
export class PropModel {
  parts = [];

  add(geometry, tint, x, y, z) {
    const geo = geometry.index ? geometry.toNonIndexed() : geometry;
    const color = new THREE.Color(tint);
    const rgb = new Float32Array(geo.attributes.position.count * 3);
    for (let i = 0; i < rgb.length; i += 3) color.toArray(rgb, i);
    geo.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
    this.parts.push(geo.translate(x, y, z));
  }

  box(x, y, z, width, height, depth, tint, bevel = 0, tilt = 0) {
    const geometry = bevel ? new RoundedBoxGeometry(width, height, depth, 1, bevel) : new THREE.BoxGeometry(width, height, depth);
    if (tilt) geometry.rotateZ(tilt);
    this.add(geometry, tint, x, y, z);
  }

  cylinder(x, y, z, radius, length, tint, tilt = 0) {
    this.add(new THREE.CylinderGeometry(radius, radius, length, 8).rotateX(tilt), tint, x, y, z);
  }

  cable(tint, radius, points) {
    const path = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
    this.add(new THREE.TubeGeometry(path, 20, radius, 5), tint, 0, 0, 0);
  }

  mesh(name, material) {
    const mesh = new THREE.Mesh(mergeGeometries(this.parts), material);
    mesh.name = name;
    mesh.receiveShadow = true;
    return mesh;
  }
}
