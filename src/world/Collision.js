/**
 * Collision geometry of the level: simple closed meshes, one per surface.
 *
 * The meshes go to the physics system. A private ray tree of the same triangles answers
 * line-of-sight questions, so enemies can ask often and without the physics world.
 */
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const ray = new THREE.Ray();

export class Collision {
  /** @param {Record<string, {position:number[], index:number[]}>} data A `*` in a name marks parts one can see through. */
  constructor(data) {
    /** @type {{mesh: THREE.Mesh, surface: string}[]} */
    this.meshes = [];
    const opaque = [];
    for (const [name, { position, index }] of Object.entries(data)) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
      geometry.setIndex(index); geometry.computeVertexNormals();
      const surface = name.replace('*', '');
      const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
      mesh.name = `collision:${name}`; mesh.updateMatrixWorld(true);
      this.meshes.push({ mesh, surface });
      if (!name.endsWith('*')) opaque.push(geometry);
    }
    this.sight = new MeshBVH(mergeGeometries(opaque.map((g) => { const c = g.clone(); c.deleteAttribute('normal'); return c; })));
  }

  /** Distance to the first blocker, or Infinity. */
  cast(origin, direction, maxDistance) {
    ray.origin.copy(origin); ray.direction.copy(direction);
    const hit = this.sight.raycastFirst(ray, THREE.DoubleSide, 0, maxDistance);
    return hit ? hit.distance : Infinity;
  }

  /** True when nothing solid stands between two points. */
  lineOfSight(a, b) {
    ray.origin.copy(a); ray.direction.copy(b).sub(a);
    const distance = ray.direction.length();
    if (distance < 1e-3) return true;
    ray.direction.multiplyScalar(1 / distance);
    return !this.sight.raycastFirst(ray, THREE.DoubleSide, 0, distance - 0.02);
  }
}
