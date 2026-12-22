/** Helpers for full-screen passes: one shared triangle, a small material wrapper and render targets. */
import * as THREE from 'three';

const triangle = new THREE.BufferGeometry();
triangle.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

const VERTEX = /* glsl */`
in vec3 position;
out vec2 uv;
void main() { uv = position.xy * 0.5 + 0.5; gl_Position = vec4( position.xy, 0.0, 1.0 ); }`;

/** One full-screen pass. Uniforms are given as plain values and read back through `pass.u`. */
export class Pass {
  constructor(fragment, uniforms = {}, { vertex = VERTEX, blending = THREE.NoBlending, defines = {}, outputs = 'layout(location = 0) out vec4 color;' } = {}) {
    this.u = Object.fromEntries(Object.entries(uniforms).map(([name, value]) => [name, { value }]));
    this.material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, uniforms: this.u, vertexShader: vertex, defines, blending,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendEquation: THREE.AddEquation,
      fragmentShader: `precision highp float;\nprecision highp sampler2D;\nprecision highp sampler2DShadow;\nin vec2 uv;\n${outputs}\n${fragment}`,
      depthTest: false, depthWrite: false, toneMapped: false,
    });
    this.scene = new THREE.Mesh(triangle, this.material);
    this.scene.frustumCulled = false;
  }

  /** Draw into a target. `null` is the canvas. */
  render(renderer, target) {
    renderer.setRenderTarget(target);
    renderer.render(this.scene, camera);
  }
}

/** Colour target without depth. */
export function colorTarget(width, height, { format = THREE.RGBAFormat, type = THREE.HalfFloatType, filter = THREE.LinearFilter, ...rest } = {}) {
  return new THREE.WebGLRenderTarget(width, height, { format, type, minFilter: filter, magFilter: filter, depthBuffer: false, ...rest });
}
