/**
 * Ground shader: asphalt, concrete slabs, gravel and dirt blended by a control map and by the height
 * of each texture, with puddles, and the harbour water.
 */
import * as THREE from 'three';
import { levelMaterial } from './shaders.js';

const HEAD = /* glsl */`
uniform sampler2D controlMap;
uniform vec4 controlArea; // x0, z0, 1 / width, 1 / depth
uniform sampler2D reflectedScene;
uniform mat4 groundProjection;
uniform float reflectionGain;
vec2 puddleSlope;
float puddle, damp;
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
  if ( at.y > 32.5 ) {
    // The crane service lane has polished wheel paths and re-painted edge
    // lines with a diagonal exclusion strip next to the bollards.
    float pixel = clamp( abs( dx.y ) + abs( dy.y ), 0.012, 0.32 );
    float rail = min( abs( at.y - 39.65 ), abs( at.y - 43.50 ) );
    float boundary = 1.0 - smoothstep( 0.08 - pixel, 0.08 + pixel, rail );
    float slash = abs( fract( ( at.x + at.y ) * 0.61 ) - 0.5 );
    float hatch = ( 1.0 - smoothstep( 0.11 - pixel, 0.11 + pixel, slash ) )
      * smoothstep( 43.54, 43.63, at.y ) * ( 1.0 - smoothstep( 44.65, 44.78, at.y ) );
    float line = max( boundary, hatch ) * smoothstep( 0.29, 0.60, fine.a * 0.7 + mid.b * 0.3 );
    float tyre = abs( abs( at.y - 41.48 + 0.29 * sin( at.x * 0.22 ) ) - 1.03 );
    float tread = 1.0 - smoothstep( 0.11, 0.41 + pixel, tyre + ( fine.r - 0.5 ) * 0.19 );
    colour *= 1.0 - tread * 0.38;
    rough *= 1.0 - 0.31 * tread;
    colour = mix( colour, vec3( 0.41, 0.245, 0.039 ), 0.87 * line );
    // Contact darkening under the two vehicles parked on the apron.
    vec2 truck = abs( mat2( 0.997, -0.078, 0.078, 0.997 ) * ( at - vec2( 11.85, 37.65 ) ) ) / vec2( 6.2, 1.45 );
    vec2 loader = abs( mat2( 0.996, -0.087, 0.087, 0.996 ) * ( at - vec2( -11.92, 37.56 ) ) ) / vec2( 3.6, 1.58 );
    colour *= 0.49 + 0.51 * smoothstep( 0.64, 1.29, min( max( truck.x, truck.y ), max( loader.x, loader.y ) ) );
  }
  // Darker aggregates break through a thin film after the tide turns. Drainage follows
  // the edges of the apron. Keep the indoor slab dry except for the authored leaks.
  float outdoors = max( step( 10.04, at.y ), max( step( at.y, -14.1 ), max( step( at.x, -18.2 ), step( 24.2, at.x ) ) ) );
  float rain = outdoors * mix( 0.38, 1.0, ironFog.z ) * ( 1.0 - 0.8 * control.g );
  float depression = broad.g * 0.54 + mid.r * 0.33 + fine.b * 0.13;
  float runoff = 1.0 - smoothstep( 0.12, 1.35, min( abs( at.y - 13.95 ), min( abs( at.y + 16.38 ), abs( at.y + 22.0 ) ) ) );
  float pool = max( control.b * 1.14, rain * ( 1.45 * depression - 0.36 + 0.17 * runoff ) );
  pool += ( mid.a - 0.5 ) * 0.17 + ( fine.g - 0.5 ) * 0.09 - g.orh.b * 0.29;
  float wet = smoothstep( 0.03, 0.53, pool ), water = smoothstep( 0.47, 0.59, pool );
  damp = wet; puddle = water;
  puddleSlope = ( mid.rg - 0.5 ) * 0.004 + ( fine.rg - 0.5 ) * 0.005 + bend * ( 1.0 - water ) * 0.065;
  // Add grit only to the exposed aggregate, after the mirror has taken its undisturbed slope.
  bend += levelGrain( at, ironDetail.x * 0.20 * ( 1.0 - wet ) );
  colour *= mix( 1.0, 0.46, wet ); rough = mix( rough, rough * 0.55, wet );
  colour = mix( colour, colour * 0.42 + vec3( 0.006, 0.006, 0.005 ), water ); rough = mix( rough, 0.045, water ); bend = mix( bend, ( fine.rg - 0.5 ) * 0.012, water );
  diffuseColor.rgb = colour; levelRough = clamp( rough, 0.045, 1.0 ); levelMetal = 0.0; levelAo = mix( g.orh.r, 1.0, water ); levelNormalXy = bend * 1.1;
}`;

// The mirror captures the actual lit buildings above each pool, including things
// outside the main camera. Low roughness on standing water, broken highlights on tar.
const REFLECTION = /* glsl */`
if ( reflectionGain > 0.0 && damp > 0.045 ) {
  vec4 projected = groundProjection * vec4( vWorld.x, 0.0, vWorld.z, 1.0 );
  vec2 st = projected.xy / max( 0.01, projected.w ) * 0.5 + 0.5;
  vec2 edge = min( st, vec2( 1.0 ) - st );
  float fade = smoothstep( 0.0, 0.06, min( edge.x, edge.y ) );
  vec2 at = st + puddleSlope;
  vec2 spread = vec2( 0.0007, 0.0016 ) * ( 1.0 + 6.0 * ( 1.0 - puddle ) );
  vec3 reflected = textureLod( reflectedScene, at, 0.0 ).rgb * 0.50
                 + textureLod( reflectedScene, at + spread, 0.0 ).rgb * 0.25
                 + textureLod( reflectedScene, at - spread, 0.0 ).rgb * 0.25;
  float grazing = 1.0 - clamp( normalize( cameraPosition - vWorld ).y, 0.0, 1.0 );
  float fresnel = 0.032 + 0.79 * pow( grazing, 4.3 );
  float weight = damp * mix( 0.17 * damp, 1.0, puddle ) * fade * reflectionGain;
  // Remove the distant sky probe under the local reflection.
  outgoingLight = max( vec3( 0.0 ), outgoingLight - reflectedLight.indirectSpecular * weight );
  outgoingLight = mix( outgoingLight, min( reflected, vec3( 8.0 ) ), weight * fresnel );
}`;

/**
 * @param {Record<string, THREE.Texture>} maps texture arrays
 * @param {{noise: THREE.Texture, light: THREE.Texture, lightRange: THREE.Vector4, control: THREE.Texture, area: number[], layers: string[]}} shared
 */
export function groundMaterial(maps, { noise, light, lightRange, control, area, layers }, mirror) {
  const [x0, x1, z0, z1] = area;
  const defines = Object.entries({ ASPHALT: 'asphalt', ASPHALT_FINE: 'asphalt_fine', SLAB: 'slab', DIRT: 'dirt', GRAVEL: 'gravel' })
    .map(([key, name]) => `#define LAYER_${key} ${layers.indexOf(name).toFixed(1)}\n`).join('');
  return levelMaterial(new THREE.MeshStandardMaterial({ name: 'level-ground' }), GROUND, {
    mapColor: { value: maps.arch_c }, mapNormal: { value: maps.arch_n }, mapRough: { value: maps.arch_r }, noiseMap: { value: noise },
    lightMapLevel: { value: light }, lightRange: { value: lightRange }, controlMap: { value: control },
    controlArea: { value: new THREE.Vector4(x0, z0, 1 / (x1 - x0), 1 / (z1 - z0)) },
    ...mirror,
  }, defines + HEAD, undefined, REFLECTION);
}

// The freighter runs parallel to the quay. Intersect the reflected ray from
// the channel (two metres below the apron) with its hull, then reproject that
// point into the puddle capture. This avoids a second full scene render.
const CHANNEL = /* glsl */`
{
  vec3 eye = cameraPosition - vec3( vFlat.x, -2.0, vFlat.y );
  // A small sun reflected in moving ripples should break up into glints.
  // Compress the peak of the white streak before it reaches the bloom pass.
  vec3 highlight = reflectedLight.directSpecular;
  float peak = max( highlight.r, max( highlight.g, highlight.b ) );
  float gloss = mix( 0.42, 1.95, ironFog.z ) * ( 1.0 + 0.66 * sin( 74.0 * swell.x ) );
  outgoingLight -= highlight * ( 1.0 - 1.0 / ( 1.0 + peak * gloss ) );
  vec3 ray = normalize( vec3( -eye.x, eye.y, -eye.z ) );
  ray.xy += swell * vec2( 0.34, 0.75 );
  float travel = ( 64.45 - vFlat.y ) / max( ray.z, 0.03 );
  vec3 hit = vec3( vFlat.x, -2.0, vFlat.y ) + ray * travel;
  float occlusion = smoothstep( 0.0, 0.15, ray.z ) * smoothstep( -39.0, -31.0, hit.x )
    * ( 1.0 - smoothstep( 40.0, 49.0, hit.x ) ) * ( 1.0 - smoothstep( 8.5, 16.0, hit.y ) )
    * ( 1.0 - smoothstep( 64.4, 67.0, vFlat.y ) );
  if ( occlusion > 0.0 ) {
    float ripple = 1.0 + 1.68 * swell.y + 0.14 * sin( hit.x * 1.1 + hit.y * 0.8 );
    vec3 surface = vec3( 0.039, 0.060, 0.076 ) * mix( 1.0, 0.23, ironFog.z ) * ripple;
    if ( reflectionGain > 0.0 ) {
      // The capture clips at apron height. Use the hull's painted waterline
      // for the metre or two of reflection below that plane.
      vec4 tex = groundProjection * vec4( hit.x, max( hit.y, 0.42 ), hit.z, 1.0 );
      vec2 uv = tex.xy / max( tex.w, 0.01 ) * 0.5 + 0.5;
      vec2 edges = min( uv, vec2( 1.0 ) - uv );
      float fade = smoothstep( 0.0, 0.045, min( edges.x, edges.y ) );
      vec3 local = textureLod( reflectedScene, uv, 0.0 ).rgb;
      surface = mix( surface, min( local, vec3( 1.65 ) ), 0.80 * fade * smoothstep( -0.7, 0.8, hit.y ) );
    }
    // Break the small running lights into discontinuous streaks at the wave crests.
    float offset = mod( hit.x + 16.0 + 4.5, 9.0 ) - 4.5;
    float lamp = exp( -offset * offset * 3.1 - abs( hit.y - 7.0 ) * 0.59 );
    surface += vec3( 1.7, 0.83, 0.25 ) * lamp * ironFog.z * smoothstep( -0.02, 0.045, swell.x )
      * step( -17.0, hit.x ) * step( hit.x, 39.0 );
    surface *= 0.58 + 0.42 * smoothstep( 0.0, 3.0, travel );
    outgoingLight = mix( outgoingLight, surface, occlusion * 0.98 );
  }
  // Disappear into the horizon haze before the last vertex of the water mesh.
  vec4 horizon = ironHaze( cameraPosition, -eye );
  outgoingLight = mix( outgoingLight, horizon.rgb, smoothstep( 100.0, 244.0, length( eye ) ) );
}`;

/** Harbour water beyond the quay: one plane with two moving wave layers. */
export class Water {
  constructor(noise, mirror) {
    this.time = { value: 0 };
    const material = new THREE.MeshStandardMaterial({ name: 'level-water', color: 0x16211f, roughness: 0.185, metalness: 0 });
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, mirror, { noiseMap: { value: noise }, waterTime: this.time });
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vFlat;').replace('#include <project_vertex>', '#include <project_vertex>\nvFlat = ( modelMatrix * vec4( transformed, 1.0 ) ).xz;');
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', /* glsl */`#include <common>
        varying vec2 vFlat;
        uniform sampler2D noiseMap, reflectedScene;
        uniform mat4 groundProjection;
        uniform float waterTime, reflectionGain;
        vec2 swell;`)
        .replace('#include <normal_fragment_maps>', /* glsl */`{
          vec2 a = texture2D( noiseMap, vFlat * 0.11 + waterTime * vec2( 0.011, 0.006 ) ).gr - 0.5, b = texture2D( noiseMap, vFlat.yx * 0.043 - waterTime * vec2( 0.007, 0.004 ) ).rg - 0.5;
          vec2 chop = texture2D( noiseMap, vFlat * vec2( 0.61, 1.41 ) + waterTime * vec2( 0.053, -0.12 ) ).ga - 0.5;
          swell = ( a * 0.20 + b * 0.18 + chop * 0.23 ) / ( 1.0 + length( vViewPosition ) * 0.004 );
          roughnessFactor = clamp( 0.21 + 0.20 * chop.r + 0.13 * b.y, 0.12, 0.33 );
          normal = normalize( ( viewMatrix * vec4( swell.x, 1.0, swell.y, 0.0 ) ).xyz );
        }`)
        .replace('#include <opaque_fragment>', CHANNEL + '\n#include <opaque_fragment>');
    };
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(600, 300).rotateX(-Math.PI / 2), material);
    this.mesh.position.set(0, -2, 194.9); this.mesh.name = 'water'; this.mesh.receiveShadow = true;
    this.mesh.matrixAutoUpdate = false; this.mesh.updateMatrix();
  }

  update(dt) { this.time.value += dt; }
}
