/** Placeholder renderer: plain forward rendering. The owner replaces this file. */
import * as THREE from 'three';
import { SUN_COLOR, SUN_DIRECTION } from '../shared/constants.js';

export default class RenderSystem {
  constructor(ctx) { this.ctx = ctx; }

  init() {
    const { canvas, scene } = this.ctx;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setSize(innerWidth, innerHeight, false);
    this.renderer.toneMapping = THREE.AgXToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.sun = new THREE.DirectionalLight(new THREE.Color(...SUN_COLOR), 4);
    this.sun.position.fromArray(SUN_DIRECTION).multiplyScalar(80);
    this.sun.castShadow = true;
    scene.add(this.sun, new THREE.HemisphereLight(0x9db8d9, 0x4a4038, 1.2));
    scene.background = new THREE.Color(0x9fb4c8);
  }

  draw() {
    const { scene, camera, viewScene, viewCamera } = this.ctx;
    this.renderer.autoClear = true;
    this.renderer.render(scene, camera);
    this.renderer.autoClear = false;
    this.renderer.clearDepth();
    this.renderer.render(viewScene, viewCamera);
  }
}
