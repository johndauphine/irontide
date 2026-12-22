/** Placeholder level: a grey box yard. The owner replaces this file. */
import * as THREE from 'three';

export default class WorldSystem {
  constructor(ctx) {
    this.ctx = ctx;
    this.views = { overview: { position: [18, 9, 18], target: [0, 1, 0] }, yard: { position: [0, 1.7, 14], target: [0, 1.4, 0] } };
    this.spawns = { player: { position: new THREE.Vector3(0, 0, 14), yaw: 0 }, enemy: [new THREE.Vector3(8, 0, -14), new THREE.Vector3(-8, 0, -14)] };
    this.cover = [];
    this.objectives = [];
  }

  init() {
    const material = new THREE.MeshStandardMaterial({ color: 0x8b8781, roughness: 0.9 });
    const add = (w, h, d, x, y, z, surface = 'concrete') => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
      mesh.position.set(x, y, z); mesh.castShadow = mesh.receiveShadow = true;
      this.ctx.scene.add(mesh); mesh.updateMatrixWorld(true);
      this.ctx.physics?.addStatic?.(mesh, surface);
    };
    add(60, 1, 60, 0, -0.5, 0);
    for (const [x, z] of [[-30, 0], [30, 0]]) add(1, 5, 60, x, 2.5, z, 'brick');
    for (const [x, z] of [[0, -30], [0, 30]]) add(60, 5, 1, x, 2.5, z, 'brick');
    [[-6, 0], [5, 4], [9, -8], [-11, -9], [0, -6]].forEach(([x, z], i) => add(3, i % 2 ? 1.2 : 2.6, 2, x, i % 2 ? 0.6 : 1.3, z, i % 2 ? 'wood' : 'metal'));
  }

  findPath(from, to) { return [to.clone()]; }
  lineOfSight() { return true; }
  playable(p) { return Math.abs(p.x) < 29 && Math.abs(p.z) < 29; }
}
