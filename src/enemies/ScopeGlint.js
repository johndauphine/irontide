/** A depth-tested reflection on the objective lens as a marksman lines up a shot. */
import * as THREE from 'three';

const lens = new THREE.PlaneGeometry(2, 2);
const toEye = new THREE.Vector3();
const { smoothstep } = THREE.MathUtils;

/** A small view-aligned diffraction pattern. Its core stays visible at long range
 * and in low resolution presets without putting a marker over the target. */
export class ScopeGlint extends THREE.Mesh {
  constructor() {
    super(lens, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      uniforms: { intensity: { value: 0 } },
      vertexShader: /* glsl */`
        varying vec2 disc;
        void main() {
          disc = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(0., 0., 0., 1.);
          float radius = max(0.036 * gl_Position.w, 0.064 * projectionMatrix[1][1]);
          gl_Position.xy += disc * radius * vec2(projectionMatrix[0][0] / projectionMatrix[1][1], 1.);
        }`,
      fragmentShader: /* glsl */`
        varying vec2 disc;
        uniform float intensity;
        void main() {
          float d2 = dot(disc, disc);
          float core = exp(-230. * d2);
          float haze = exp(-6. * d2);
          float streak = exp(-3.5 * disc.x * disc.x - 440. * disc.y * disc.y);
          vec3 colour = vec3(1., .92, .77) * (17. * core + streak * .86)
                      + vec3(.68, .81, 1.) * (.34 * haze);
          gl_FragColor = vec4(colour * intensity, 1.);
        }`,
    }));
    this.name = 'marksman-lens';
    // The shader scales this quad in screen space. It has no physical size.
    this.userData.visualOnly = true;
    this.position.set(0, 0.086, -0.398);
    this.visible = false;
  }

  /** Looking off-axis, flinching, bolt cycling and losing sight all break the reflection. */
  update(soldier) {
    const { brain, rig, muzzleDirection, gunMesh, ctx } = soldier;
    this.visible = false;
    if (rig.aim < 0.9 || rig.reload >= 0 || !soldier.alive || (brain && !brain.sightTime)) return;
    toEye.copy(this.position).applyMatrix4(gunMesh.matrix).sub(ctx.camera.position);
    const facing = smoothstep(-toEye.normalize().dot(muzzleDirection), 0.980, 0.999);
    if (!facing) return;
    const settle = brain ? smoothstep(brain.sightTime, 0, 0.16) * (1 - smoothstep(brain.shotTimer, 0.72, 1.02)) : 1;
    const pulse = brain ? 1 - smoothstep(brain.pause, 0, 0.6) : 1;
    this.material.uniforms.intensity.value = facing * settle * (0.36 + 0.64 * pulse);
    this.visible = this.material.uniforms.intensity.value > 0.01;
  }
}
