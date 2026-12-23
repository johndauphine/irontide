/**
 * A small planar reflection for the puddles around the depot. The camera follows the
 * eye below the paving and sees only the level, sky and its lights. Ground shading
 * projects the world point back into the last capture, so looking around does not
 * require a new draw on every frame.
 */
import * as THREE from 'three';
import { shared } from './chunks.js';

const LAYER = 27;
const normal = new THREE.Vector3(0, 1, 0);
const forward = new THREE.Vector3(), target = new THREE.Vector3();
const plane = new THREE.Plane(), clip = new THREE.Vector4(), q = new THREE.Vector4();

/** Reflect the pose in y=0. Replace the camera's near plane with the paving plane. */
export function reflectCamera(source, mirror) {
  mirror.position.copy(source.position).reflect(normal);
  mirror.up.set(0, 1, 0).applyQuaternion(source.quaternion).reflect(normal);
  target.set(0, 0, -1).applyQuaternion(source.quaternion).reflect(normal).add(mirror.position);
  mirror.lookAt(target);
  mirror.updateMatrixWorld();
  mirror.fov = Math.min(130, source.getEffectiveFOV() + 16);
  mirror.aspect = source.aspect;
  mirror.updateProjectionMatrix();
  plane.set(normal, -0.002).applyMatrix4(mirror.matrixWorldInverse);
  clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
  const m = mirror.projectionMatrix.elements;
  q.set(Math.sign(clip.x) / m[0], Math.sign(clip.y) / m[5], -1, (1 + m[10]) / m[14]);
  clip.multiplyScalar(2 / Math.max(0.001, clip.dot(q)));
  m[2] = clip.x; m[6] = clip.y; m[10] = clip.z + 1; m[14] = clip.w;
  // Leave the ordinary inverse projection for the full-screen sky's direction rays.
}

export class WetReflections {
  constructor() {
    this.camera = new THREE.PerspectiveCamera(75, 1, 0.05, 450);
    this.camera.layers.set(LAYER);
    this.heading = new THREE.Vector3();
    this.eye = new THREE.Vector3();
    this.uniforms = {
      reflectedScene: { value: null }, groundProjection: { value: new THREE.Matrix4() },
      reflectionGain: { value: 0 },
    };
  }

  /** Called before actors and transient effects are added to the level. */
  register(scene, ground) {
    scene.traverse((o) => {
      if (o !== ground && (o.isLight || o.isMesh)) o.layers.enable(LAYER);
    });
  }

  invalidate() {
    this.uniforms.reflectionGain.value = 0;
    this.uniforms.reflectedScene.value = null;
    this.target?.dispose();
    this.target = null;
  }

  /** Wide capture margins permit reusing the texture across small turns and steps. */
  update(render) {
    const { ctx, renderer } = render, { scene, camera, settings } = ctx;
    const { uniforms, camera: mirror } = this;
    const preset = settings.get('quality'), lighting = settings.get('lighting');
    camera.getWorldDirection(forward);
    if (preset !== 'high' && preset !== 'ultra') {
      if (this.target) this.invalidate();
      return;
    }
    const fov = camera.getEffectiveFOV();
    const active = !render.resolution.relief && camera.position.y > 0.09 && forward.y < Math.sin(fov * Math.PI / 360);
    if (!active) { uniforms.reflectionGain.value = 0; return; }
    if (uniforms.reflectionGain.value && lighting === this.lighting && this.preset === preset && this.aspect === camera.aspect
      && Math.abs(this.fov - fov) < 3 && forward.dot(this.heading) > 0.992
      && this.eye.distanceToSquared(camera.position) < 0.0324 && render.time - this.time < 0.35) return;

    this.time = render.time; this.lighting = lighting; this.preset = preset;
    this.aspect = camera.aspect; this.fov = fov;
    this.heading.copy(forward); this.eye.copy(camera.position);
    reflectCamera(camera, mirror);
    const width = preset === 'ultra' ? 768 : 512, height = Math.round(width / Math.max(camera.aspect, 0.85));
    this.target ??= new THREE.WebGLRenderTarget(width, height, {
      format: THREE.RGBFormat, type: THREE.UnsignedInt101111Type, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    });
    this.target.setSize(width, height);
    uniforms.groundProjection.value.multiplyMatrices(mirror.projectionMatrix, mirror.matrixWorldInverse);
    uniforms.reflectedScene.value = this.target.texture;
    uniforms.reflectionGain.value = 1;
    const old = renderer.getRenderTarget();
    shared.ironViewToWorld.value.set(mirror.matrixWorld.elements);
    try {
      renderer.setRenderTarget(this.target);
      renderer.clear(false, true, false);
      renderer.render(scene, mirror);
    } finally {
      shared.ironViewToWorld.value.set(camera.matrixWorld.elements);
      renderer.setRenderTarget(old);
    }
  }
}
