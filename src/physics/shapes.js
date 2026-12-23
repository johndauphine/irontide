/**
 * Builds Rapier collider descriptions from Three.js meshes.
 *
 * Static level geometry becomes a cuboid when its vertices are exactly the eight corners of a box
 * (cheaper and with cleaner contacts than triangles), otherwise a triangle mesh in world space.
 */
import * as THREE from 'three';

const corner = new THREE.Vector3();
const position = new THREE.Vector3();
const quaternion = new THREE.Quaternion();
const scale = new THREE.Vector3();
const center = new THREE.Vector3();
const inverse = new THREE.Matrix4();
const relative = new THREE.Matrix4();
const recomposed = new THREE.Matrix4();

/** True when the geometry is a plain closed box aligned with its own axes. */
export function isBox(geometry) {
  const points = geometry.attributes.position;
  const triangles = (geometry.index?.count ?? points.count) / 3;
  if (triangles !== 12 || points.count > 36) return false;
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox;
  const tolerance = Math.max(max.x - min.x, max.y - min.y, max.z - min.z) * 1e-4 + 1e-6;
  let seen = 0;
  for (let i = 0; i < points.count; i += 1) {
    let bits = 0;
    corner.fromBufferAttribute(points, i);
    for (const [axis, bit] of [['x', 1], ['y', 2], ['z', 4]]) {
      if (Math.abs(corner[axis] - max[axis]) < tolerance) bits |= bit;
      else if (Math.abs(corner[axis] - min[axis]) > tolerance) return false;
    }
    seen |= 1 << bits;
  }
  return seen === 255;
}

/** True when the matrix has shear, which a rotated cuboid cannot represent. */
function isSheared(matrix) {
  recomposed.compose(position, quaternion, scale);
  return matrix.elements.some((value, i) => Math.abs(value - recomposed.elements[i]) > 1e-3);
}

/** Collider description for static geometry placed by `matrix`. */
export function staticDesc(RAPIER, geometry, matrix) {
  matrix.decompose(position, quaternion, scale);
  if (isBox(geometry) && !isSheared(matrix)) {
    const { min, max } = geometry.boundingBox;
    center.addVectors(min, max).multiplyScalar(0.5).applyMatrix4(matrix);
    return RAPIER.ColliderDesc
      .cuboid(half(max.x - min.x, scale.x), half(max.y - min.y, scale.y), half(max.z - min.z, scale.z))
      .setTranslation(center.x, center.y, center.z).setRotation(quaternion);
  }
  const points = geometry.attributes.position;
  const vertices = new Float32Array(points.count * 3);
  for (let i = 0; i < points.count; i += 1) corner.fromBufferAttribute(points, i).applyMatrix4(matrix).toArray(vertices, i * 3);
  const indices = geometry.index ? Uint32Array.from(geometry.index.array) : Uint32Array.from({ length: points.count }, (_, i) => i);
  // Two-sided edge fixing keeps rolling props and ragdolls from catching on triangle seams.
  return RAPIER.ColliderDesc.trimesh(vertices, indices, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES_TWO_SIDED);
}

const half = (length, factor) => Math.max(Math.abs(length * factor) / 2, 0.002);

/**
 * Collider description for a dynamic object, relative to the object's origin and including the
 * scale of its world matrix.
 * @param {'box'|'sphere'|'cylinder'|'capsule'|'hull'} shape
 * @returns {{desc: object, volume: number}}
 */
export function propDesc(RAPIER, object, shape, worldScale) {
  const { ColliderDesc } = RAPIER;
  const points = [];
  object.updateWorldMatrix(true, true);
  inverse.copy(object.matrixWorld).invert();
  object.traverse((child) => {
    if (child.userData.visualOnly) return;
    const attribute = child.geometry?.attributes.position;
    if (!attribute) return;
    relative.multiplyMatrices(inverse, child.matrixWorld);
    // Hulls and bounds do not need every vertex of a dense mesh.
    const stride = Math.max(1, Math.floor(attribute.count / 2000));
    for (let i = 0; i < attribute.count; i += stride) {
      corner.fromBufferAttribute(attribute, i).applyMatrix4(relative).multiply(worldScale);
      points.push(corner.x, corner.y, corner.z);
    }
  });
  const box = new THREE.Box3().setFromArray(points);
  const size = box.getSize(new THREE.Vector3()).max(new THREE.Vector3(0.01, 0.01, 0.01));
  box.getCenter(center);
  const radius = Math.max(size.x, size.z) / 2;
  let desc;
  let volume = size.x * size.y * size.z;
  if (shape === 'sphere') {
    const r = (size.x + size.y + size.z) / 6;
    desc = ColliderDesc.ball(r);
    volume = 4.19 * r ** 3;
  } else if (shape === 'cylinder') {
    desc = ColliderDesc.cylinder(size.y / 2, radius);
    volume = Math.PI * radius ** 2 * size.y;
  } else if (shape === 'capsule') {
    desc = ColliderDesc.capsule(Math.max(size.y / 2 - radius, 0.001), radius);
    volume = Math.PI * radius ** 2 * size.y;
  } else if (shape === 'hull') {
    desc = ColliderDesc.convexHull(new Float32Array(points));
    volume *= 0.6;
    if (desc) return { desc, volume };
    volume /= 0.6;
  }
  desc ??= ColliderDesc.cuboid(size.x / 2, size.y / 2, size.z / 2);
  desc.setTranslation(center.x, center.y, center.z);
  return { desc, volume };
}
