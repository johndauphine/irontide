/**
 * Sky: a photographic CC0 sky whose sun matches the game's sun, plus the environment map made from it.
 * The file is an 8-bit WebP with a square-root-like curve, decoded in the shader (see sky_build.py).
 */
import * as THREE from 'three';
import { HAZE_GLSL, shared } from './chunks.js';
import { FOG, GROUND_ALBEDO, SKY_RADIANCE, SUN_GAIN, SUN_INTENSITY, SUN_TINT } from './lighting.js';

const VERTEX = /* glsl */`
varying vec3 ray;
uniform mat4 unproject;
void main() {
  vec4 far = unproject * vec4( position.xy, 1.0, 1.0 );
  ray = far.xyz / far.w - cameraPosition;
  gl_Position = vec4( position.xy, 1.0, 1.0 );
}`;

const FRAGMENT = /* glsl */`
varying vec3 ray;
uniform sampler2D map;
uniform float radiance, below;
uniform vec3 sunColor, ground;
uniform bool forEnvironment;
${HAZE_GLSL}
void main() {
  vec3 dir = normalize( ray );
  float elevation = degrees( asin( clamp( dir.y, -1.0, 1.0 ) ) );
  vec2 at = vec2( atan( dir.z, dir.x ) * 0.15915494 + 0.5, 1.0 - ( 90.0 - max( elevation, 0.4 ) ) / ( 90.0 + below ) );
  vec3 code = textureLod( map, at, 0.0 ).rgb;
  code *= code;
  vec3 sky = code / max( 1.0 - code, 0.012 ) * radiance;
  float toward = dot( dir, ironSun.xyz );
  // The photograph was taken earlier in the day. Late light is amber near the horizon below the sun only. The rest
  // of the sky stays blue, because the shadows get their colour from it.
  float low = exp( - max( elevation, 0.0 ) * 0.055 );
  vec3 late = mix( vec3( 0.66, 0.80, 0.94 ), mix( vec3( 0.86, 0.90, 0.96 ), vec3( 1.42, 1.06, 0.74 ), smoothstep( 0.1, 0.98, toward ) ), low );
  // Dust in the air takes a little of the strongest blue out of the upper sky.
  sky = mix( sky, vec3( dot( sky, vec3( 0.2126, 0.7152, 0.0722 ) ) ), 0.06 );
  sky *= forEnvironment ? mix( vec3( 0.92 ), late, 0.55 ) : late;
  if ( forEnvironment ) {
    // The lower half is lit ground. Reflections of the disc itself come from the directional light.
    sky = min( sky, vec3( 9.0 ) );
    sky = mix( sky, ground, smoothstep( 0.0, -3.0, elevation ) );
  } else {
    // Sun disc and its glare. The disc is far smaller in reality, but glare hides its edge.
    sky += sunColor * ( 900.0 * smoothstep( 0.99990, 0.99996, toward ) + 1.6 * pow( max( toward, 0.0 ), 900.0 ) + 0.35 * pow( max( toward, 0.0 ), 90.0 ) );
    vec4 haze = ironHaze( vec3( 0.0, 2.0, 0.0 ), dir * 700.0 );
    sky = mix( sky, haze.rgb, 0.8 * smoothstep( 9.0, -1.0, elevation ) + 0.2 * smoothstep( 1.0, -0.5, elevation ) );
  }
  gl_FragColor = vec4( sky, 1.0 );
}`;

export class Sky {
  async load(assets, toSun) {
    const [map, info] = await Promise.all([assets.texture('sky/sky.webp'), assets.json('sky/sky.json')]);
    Object.assign(map, { wrapS: THREE.RepeatWrapping, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, needsUpdate: true });
    const sunRadiance = SUN_TINT.map((c) => c * SUN_INTENSITY * SUN_GAIN / Math.PI);
    const up = info.irradianceUp.map((c) => c * SKY_RADIANCE);
    // Light that leaves open ground: sky plus sun at its real angle, times the albedo.
    const ground = GROUND_ALBEDO.map((a, i) => a * (up[i] + sunRadiance[i] * toSun.y) * 0.8);
    const uniforms = {
      map: { value: map }, unproject: { value: new THREE.Matrix4() }, below: { value: info.degreesBelow }, radiance: { value: SKY_RADIANCE },
      sunColor: { value: new THREE.Color(...SUN_TINT) }, ground: { value: new THREE.Color(...ground) }, forEnvironment: { value: false }, ...shared,
    };
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.material = new THREE.ShaderMaterial({ uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT, depthWrite: false, fog: false, toneMapped: false });
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.name = 'sky';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1000; // After all opaque objects, so only visible sky is shaded.
    this.mesh.raycast = () => {};
    this.mesh.onBeforeRender = (renderer, scene, camera) => {
      uniforms.unproject.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
      this.material.uniformsNeedUpdate = true;
    };
    shared.ironSun.value.set([toSun.x, toSun.y, toSun.z, 0]);
    const haze = info.horizonAway.map((c, i) => c * SKY_RADIANCE * [0.70, 0.86, 1.06][i]);
    shared.ironFogColor.value.set(haze);
    shared.ironFogSun.value.set([0.95, 0.74, 0.50]);
    shared.ironFog.value.set([FOG.density, 1 / FOG.height, 0, 0]);
  }

  /** Prefiltered environment map for reflections and ambient light. */
  environment(renderer) {
    const generator = new THREE.PMREMGenerator(renderer);
    const scene = new THREE.Scene();
    const parent = this.mesh.parent;
    this.material.uniforms.forEnvironment.value = true;
    scene.add(this.mesh);
    this.target?.dispose();
    this.target = generator.fromScene(scene, 0, 0.1, 10, { size: 256 });
    this.material.uniforms.forEnvironment.value = false;
    generator.dispose();
    parent?.add(this.mesh);
    if (!parent) this.mesh.removeFromParent();
    return this.target.texture;
  }
}
