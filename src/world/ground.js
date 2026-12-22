/**
 * Ground shader: asphalt, concrete slabs, gravel and dirt blended by a control map and by the height
 * of each texture, with puddles, and the harbour water.
 */
import * as THREE from 'three';
import { levelMaterial } from './shaders.js';

const HEAD = /* glsl */`
uniform sampler2D controlMap;
uniform vec4 controlArea; // x0, z0, 1 / width, 1 / depth
struct GroundLayer { vec3 colour; vec3 orh; vec2 bend; };
/** One layer. Explicit gradients, because the call sits inside a branch. */
GroundLayer groundLayer( vec2 at, vec2 dx, vec2 dy, float layer, float size, float turn ) {
  float c = cos( turn ), s = sin( turn ); mat2 spin = mat2( c, - s, s, c );
  vec2 uv = spin * at / size, gx = spin * dx / size, gy = spin * dy / size;
  GroundLayer g;
  g.colour = textureGrad( mapColor, vec3( uv, layer ), gx, gy ).rgb;
  g.orh = textureGrad( mapRough, vec3( uv, layer ), gx, gy ).rgb;
  vec2 bend = textureGrad( mapNormal, vec3( uv, layer ), gx, gy ).ga * 2.0 - 1.0;
  // The map's frame is turned with the UVs, so turn the slope back. V runs downward.
  vec2 slope = vec2( bend.x, - bend.y ) * spin;
  g.bend = vec2( slope.x, - slope.y );
  return g;
}
GroundLayer groundMix( GroundLayer a, GroundLayer b, float share, float softness ) {
  float t = smoothstep( - softness, softness, share * 2.0 - 1.0 + ( b.orh.b - a.orh.b ) * 0.7 );
  return GroundLayer( mix( a.colour, b.colour, t ), mix( a.orh, b.orh, t ), mix( a.bend, b.bend, t ) );
}
`;

const GROUND = /* glsl */`
{
  vec2 at = vWorld.xz, dx = dFdx( at ), dy = dFdy( at );
  vec4 broad = texture2D( noiseMap, at * 0.021 ), mid = texture2D( noiseMap, at * 0.093 + 0.37 ), fine = texture2D( noiseMap, at * 0.45 );
  vec3 control = texture2D( controlMap, ( at - controlArea.xy ) * controlArea.zw ).rgb;
  GroundLayer g = groundLayer( at, dx, dy, LAYER_ASPHALT, 3.2, 0.0 );
  // A second copy, turned and scaled, hides the repetition.
  float other = smoothstep( 0.35, 0.65, mid.g * 0.6 + broad.r * 0.4 );
  if ( other > 0.01 ) {
    GroundLayer newer = groundLayer( at + 7.3, dx, dy, LAYER_ASPHALT_FINE, 3.7, 0.9 );
    newer.colour *= vec3( 0.50, 0.51, 0.51 ); // about the tone of the old layer, or the mix looks like camouflage
    g = groundMix( g, newer, other, 0.7 );
  }
  g.colour *= vec3( 0.88, 0.87, 0.90 );
  if ( control.r > 0.01 ) {
    GroundLayer slab = groundLayer( at, dx, dy, LAYER_SLAB, 3.4, 0.0 );
    GroundLayer slabOther = groundLayer( at + 11.7, dx, dy, LAYER_SLAB, 4.6, 1.5708 );
    slab = groundMix( slab, slabOther, smoothstep( 0.42, 0.58, mid.r ), 0.4 );
    slab.colour = mix( vec3( 0.30, 0.295, 0.285 ), slab.colour, 0.6 ) * vec3( 0.60, 0.575, 0.53 );
    // Expansion joints every 4 m, filled with dirt.
    vec2 joint = abs( fract( at / 4.0 ) - 0.5 ) * 4.0; vec2 wide = max( fwidth( at ), 0.004 );
    float seam = max( smoothstep( 1.985 - wide.x, 1.99 + wide.x, joint.x ), smoothstep( 1.985 - wide.y, 1.99 + wide.y, joint.y ) );
    slab.colour *= 1.0 - seam * 0.62; slab.orh.b *= 1.0 - seam;
    g = groundMix( g, slab, control.r, 0.12 );
  }
  float dirtShare = clamp( smoothstep( 0.60, 0.95, broad.g * 0.55 + mid.r * 0.5 ) * 0.75, 0.0, 1.0 ) * ( 1.0 - control.r * 0.75 );
  if ( dirtShare > 0.01 ) {
    GroundLayer dirt = groundLayer( at, dx, dy, LAYER_DIRT, 2.4, 0.4 ); dirt.colour *= vec3( 0.86, 0.80, 0.72 );
    g = groundMix( g, dirt, dirtShare, 0.35 );
  }
  if ( control.g > 0.01 ) {
    GroundLayer gravel = groundLayer( at, dx, dy, LAYER_GRAVEL, 2.2, 0.0 ), gravelOther = groundLayer( at + 5.1, dx, dy, LAYER_DIRT, 3.1, 2.1 );
    gravel = groundMix( gravel, gravelOther, smoothstep( 0.35, 0.65, mid.g ), 0.4 ); gravel.colour *= vec3( 0.88, 0.82, 0.74 );
    g = groundMix( g, gravel, control.g, 0.22 );
  }
  vec3 colour = g.colour; float rough = g.orh.g; vec2 bend = g.bend;
  // Sand film, large tone changes and worn, smoother lanes.
  float film = smoothstep( 0.45, 0.85, broad.a * 0.2 + mid.g * 0.5 + broad.r * 0.35 );
  colour = mix( colour, vec3( 0.205, 0.172, 0.132 ), film * 0.42 * ( 1.0 - g.orh.b * 0.5 ) );
  colour *= 0.74 + 0.5 * broad.r; colour *= 0.88 + 0.24 * fine.g;
  // Puddles fill the low parts of the surface first.
  float pool = control.b * 1.25 + ( mid.a - 0.5 ) * 0.1 - g.orh.b * 0.22;
  float wet = smoothstep( 0.10, 0.55, pool ), water = smoothstep( 0.50, 0.62, pool );
  colour *= mix( 1.0, 0.46, wet ); rough = mix( rough, rough * 0.55, wet );
  colour = mix( colour, colour * 0.42 + vec3( 0.006, 0.006, 0.005 ), water ); rough = mix( rough, 0.045, water ); bend = mix( bend, ( fine.rg - 0.5 ) * 0.012, water );
  diffuseColor.rgb = colour; levelRough = clamp( rough, 0.045, 1.0 ); levelMetal = 0.0; levelAo = mix( g.orh.r, 1.0, water ); levelNormalXy = bend * 1.1;
}`;

/**
 * @param {Record<string, THREE.Texture>} maps texture arrays
 * @param {{noise: THREE.Texture, light: THREE.Texture, lightRange: THREE.Vector4, control: THREE.Texture, area: number[], layers: string[]}} shared
 */
export function groundMaterial(maps, { noise, light, lightRange, control, area, layers }) {
  const [x0, x1, z0, z1] = area;
  const defines = Object.entries({ ASPHALT: 'asphalt', ASPHALT_FINE: 'asphalt_fine', SLAB: 'slab', DIRT: 'dirt', GRAVEL: 'gravel' })
    .map(([key, name]) => `#define LAYER_${key} ${layers.indexOf(name).toFixed(1)}\n`).join('');
  return levelMaterial(new THREE.MeshStandardMaterial({ name: 'level-ground' }), GROUND, {
    mapColor: { value: maps.arch_c }, mapNormal: { value: maps.arch_n }, mapRough: { value: maps.arch_r }, noiseMap: { value: noise },
    lightMapLevel: { value: light }, lightRange: { value: lightRange }, controlMap: { value: control },
    controlArea: { value: new THREE.Vector4(x0, z0, 1 / (x1 - x0), 1 / (z1 - z0)) },
  }, defines + HEAD);
}

/** Harbour water beyond the quay: one plane with two moving wave layers. */
export class Water {
  constructor(noise) {
    this.time = { value: 0 };
    const material = new THREE.MeshStandardMaterial({ name: 'level-water', color: 0x16211f, roughness: 0.12, metalness: 0 });
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, { noiseMap: { value: noise }, waterTime: this.time });
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vFlat;').replace('#include <project_vertex>', '#include <project_vertex>\nvFlat = ( modelMatrix * vec4( transformed, 1.0 ) ).xz;');
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vFlat;\nuniform sampler2D noiseMap;\nuniform float waterTime;')
        .replace('#include <normal_fragment_maps>', /* glsl */`{
          vec2 a = texture2D( noiseMap, vFlat * 0.11 + waterTime * vec2( 0.011, 0.006 ) ).gr - 0.5, b = texture2D( noiseMap, vFlat.yx * 0.043 - waterTime * vec2( 0.007, 0.004 ) ).rg - 0.5;
          vec2 slope = ( a * 0.22 + b * 0.20 ) / ( 1.0 + length( vViewPosition ) * 0.012 );
          normal = normalize( ( viewMatrix * vec4( slope.x, 1.0, slope.y, 0.0 ) ).xyz );
        }`);
    };
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(600, 300).rotateX(-Math.PI / 2), material);
    this.mesh.position.set(0, -2, 194.9); this.mesh.name = 'water'; this.mesh.receiveShadow = true;
    this.mesh.matrixAutoUpdate = false; this.mesh.updateMatrix();
  }

  update(dt) { this.time.value += dt; }
}
