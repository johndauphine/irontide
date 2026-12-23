/**
 * Materials of the level. All are `MeshStandardMaterial`s whose texture look-ups are replaced by
 * look-ups into texture arrays, so one material draws many surfaces and the lighting of the render
 * system (sun shadows, probes, fog) works without changes.
 *
 * Vertex data (see tools/level_export.py): `aLight` lightmap position, `aTint` tint and damage as
 * square roots (the tint may reach 2), `aLayer` = layer, layer under it, has lightmap (1/0), flag.
 */
import * as THREE from 'three';

const VERTEX_HEAD = /* glsl */`
attribute vec2 aLight;
attribute vec4 aTint;
attribute vec4 aLayer;
varying vec2 vMapUv;
varying vec2 vLight;
varying vec4 vTint;
flat varying vec4 vLayer;
varying vec3 vWorld;
varying vec3 vWorldNormal;
#include <common>`;

const VERTEX_TAIL = /* glsl */`
#include <project_vertex>
{
  vec4 levelPosition = vec4( transformed, 1.0 );
  vec3 levelNormal = normal;
  #ifdef USE_BATCHING
    levelPosition = batchingMatrix * levelPosition;
    levelNormal = mat3( batchingMatrix ) * levelNormal;
  #endif
  vWorld = ( modelMatrix * levelPosition ).xyz;
  vWorldNormal = normalize( mat3( modelMatrix ) * levelNormal );
  vMapUv = uv; vLight = aLight; vLayer = aLayer;
  vTint = vec4( aTint.rgb * aTint.rgb * 2.0, aTint.a * aTint.a );
}`;

const FRAGMENT_HEAD = /* glsl */`
#include <common>
varying vec2 vMapUv;
varying vec2 vLight;
varying vec4 vTint;
flat varying vec4 vLayer;
varying vec3 vWorld;
varying vec3 vWorldNormal;
uniform highp sampler2DArray mapColor;
uniform highp sampler2DArray mapNormal;
uniform highp sampler2DArray mapRough;
uniform sampler2D noiseMap;
uniform sampler2D lightMapLevel;
uniform vec4 lightRange; // x: value of white, y: 1 when the bake is loaded
float levelRough, levelMetal, levelAo;
vec2 levelNormalXy;

/** Tangent frame from screen derivatives. glTF UVs run downward, normal maps are +Y up. */
vec3 levelBend( vec3 n, vec3 eye, vec2 uv, vec2 bend ) {
  vec3 q0 = dFdx( eye ), q1 = dFdy( eye );
  vec2 st0 = dFdx( uv ), st1 = dFdy( uv );
  vec3 q1perp = cross( q1, n ), q0perp = cross( n, q0 );
  vec3 t = q1perp * st0.x + q0perp * st1.x, b = q1perp * st0.y + q0perp * st1.y;
  float size = max( dot( t, t ), dot( b, b ) );
  float scale = size == 0.0 ? 0.0 : inversesqrt( size );
  return normalize( t * ( bend.x * scale ) - b * ( bend.y * scale ) + n * sqrt( max( 1.0 - dot( bend, bend ), 0.05 ) ) );
}
/** Coordinates on the world plane that a surface faces, in metres. */
vec2 levelPlane() {
  vec3 a = abs( vWorldNormal );
  return a.y > 0.65 ? vWorld.xz : a.x > a.z ? vWorld.zy : vWorld.xy;
}
vec3 levelBake( vec2 at ) { vec3 v = texture2D( lightMapLevel, at ).rgb; return v * v * lightRange.x; }
`;

/** Colour part of the building shader. */
const ARCH = /* glsl */`
{
  vec2 plane = levelPlane();
  vec4 broad = texture2D( noiseMap, plane * 0.043 );
  vec4 fine = texture2D( noiseMap, plane * 0.31 );
  float wall = 1.0 - smoothstep( 0.5, 0.8, abs( vWorldNormal.y ) );
  vec3 colour = texture( mapColor, vec3( vMapUv, vLayer.x ) ).rgb;
  vec3 orh = texture( mapRough, vec3( vMapUv, vLayer.x ) ).rgb;
  vec2 bend = texture( mapNormal, vec3( vMapUv, vLayer.x ) ).ga * 2.0 - 1.0;
  float metal = metalOf[ int( vLayer.x + 0.5 ) ];
  vec3 tint = vTint.rgb;
  if ( vLayer.w > 1.5 && vLayer.w < 2.5 ) { // Two-tone paint: dark green up to the chest.
    float line = smoothstep( 1.46, 1.48, vWorld.y + ( fine.a - 0.5 ) * 0.02 );
    tint = mix( vec3( 0.20, 0.30, 0.25 ) * 1.25, tint, line );
  }
  colour *= tint;
  float damage = vTint.a;
  if ( damage > 0.004 && abs( vLayer.x - vLayer.y ) > 0.5 ) {
    // The layer below shows where the noise is low. The height of the top layer frays the edge.
    float field = broad.r * 0.42 + fine.g * 0.36 + texture2D( noiseMap, plane * 1.7 ).a * 0.12 + orh.b * 0.10;
    float gap = field - ( 0.27 + damage * 0.42 );
    float bare = 1.0 - smoothstep( -0.012, 0.012, gap );
    float rim = smoothstep( 0.055, 0.0, abs( gap - 0.02 ) );
    vec3 under = texture( mapColor, vec3( vMapUv * 1.17, vLayer.y ) ).rgb;
    vec3 orhUnder = texture( mapRough, vec3( vMapUv * 1.17, vLayer.y ) ).rgb;
    vec2 bendUnder = texture( mapNormal, vec3( vMapUv * 1.17, vLayer.y ) ).ga * 2.0 - 1.0;
    colour = mix( colour * ( 1.0 - rim * 0.22 ), under * ( 1.0 - 0.25 * smoothstep( 0.03, 0.0, - gap ) ), bare );
    orh = mix( orh, orhUnder, bare ); metal = mix( metal, metalOf[ int( vLayer.y + 0.5 ) ], bare );
    vec2 slope = vec2( dFdx( gap ), dFdy( gap ) ) * 0.0;
    bend = mix( bend, bendUnder, bare ) + slope;
  }
  if ( vLayer.w > 0.5 && vLayer.w < 1.5 ) { // Window glass: dark, dusty at the rim.
    colour = mix( vec3( 0.012, 0.016, 0.018 ), vec3( 0.16, 0.145, 0.12 ), smoothstep( 0.42, 0.95, fine.g * 0.6 + broad.b * 0.45 ) * 0.5 );
    orh = vec3( 1.0, 0.05 + 0.4 * smoothstep( 0.5, 1.0, fine.g ), 0.5 ); metal = 0.0;
    bend = ( broad.rg - 0.5 ) * 0.035;
  } else {
    // Dirt: broad tone changes, runs down the walls, splash and dust near the ground.
    colour *= 0.80 + 0.42 * broad.r;
    float runs = texture2D( noiseMap, vec2( ( plane.x + plane.y * 0.02 ) * 0.17, plane.y * 0.036 ) ).b;
    colour *= mix( 1.0, 0.62 + 0.5 * runs, wall * 0.75 );
    float splash = wall * smoothstep( 1.1, 0.0, vWorld.y - broad.g * 0.9 ) * step( -0.3, vWorld.y );
    colour = mix( colour, vec3( 0.115, 0.098, 0.076 ) * ( 0.6 + fine.g ), splash * 0.55 );
    orh.g = mix( orh.g, 0.95, splash * 0.6 );
  }
  diffuseColor.rgb = colour;
  levelRough = clamp( orh.g, 0.05, 1.0 ); levelMetal = metal; levelAo = orh.r; levelNormalXy = bend;
}`;

/** Props: pages with colour, normal and AO/roughness/metal. */
const PROP = /* glsl */`
{
  vec4 fine = texture2D( noiseMap, levelPlane() * 0.23 + vec2( vWorld.y, vWorld.x ) * 0.05 );
  vec3 colour = texture( mapColor, vec3( vMapUv, vLayer.x ) ).rgb * vTint.rgb;
  vec3 arm = texture( mapRough, vec3( vMapUv, vLayer.x ) ).rgb;
  levelNormalXy = texture( mapNormal, vec3( vMapUv, vLayer.x ) ).ga * 2.0 - 1.0;
  colour *= 0.84 + 0.32 * fine.g;
  float dust = smoothstep( 0.55, 0.95, vWorldNormal.y ) * smoothstep( 0.35, 0.8, fine.r ) * 0.45;
  colour = mix( colour, vec3( 0.21, 0.18, 0.14 ), dust * step( 0.5, arm.g + 0.4 ) );
  diffuseColor.rgb = colour;
  levelRough = clamp( mix( arm.g, 0.95, dust ), 0.06, 1.0 ); levelMetal = arm.b * ( 1.0 - dust ); levelAo = arm.r;
}`;

/** Plants, wire mesh and decals. */
const CUT = /* glsl */`
{
  vec4 texel = texture( mapColor, vec3( vMapUv, vLayer.x ) );
  vec3 nr = texture( mapNormal, vec3( vMapUv, vLayer.x ) ).rgb;
  diffuseColor = vec4( texel.rgb * vTint.rgb, texel.a );
  #ifdef LEVEL_DECAL
    diffuseColor.a *= vTint.a;
  #else
    // Keep the coverage of thin leaves and wires when they get smaller than a texel.
    vec2 size = vMapUv * 1024.0; float level = max( 0.0, 0.5 * log2( max( dot( dFdx( size ), dFdx( size ) ), dot( dFdy( size ), dFdy( size ) ) ) ) );
    diffuseColor.a *= 1.0 + level * 0.28;
    float edge = ( diffuseColor.a - 0.45 ) / max( fwidth( diffuseColor.a ), 1e-3 ) + 0.5;
    if ( edge < 0.5 ) discard;
    diffuseColor.a = 1.0;
  #endif
  levelNormalXy = nr.xy * 2.0 - 1.0; levelRough = clamp( nr.b, 0.1, 1.0 ); levelMetal = 0.0; levelAo = 1.0;
}`;

const NORMAL = /* glsl */`
#ifdef DOUBLE_SIDED
  normal = levelBend( normal, - vViewPosition, vMapUv, levelNormalXy * faceDirection );
#else
  normal = levelBend( normal, - vViewPosition, vMapUv, levelNormalXy );
#endif`;

/** The part of the ambient light that the bake replaces. The render system computes the probe light first. */
const AMBIENT = /* glsl */`
{
  vec3 probeLight = getIBLIrradiance( geometryNormal ) * open + ironProbe.bounce;
  float baked = vLayer.z * lightRange.y;
  if ( baked > 0.5 ) {
    // The bake holds a warmer sky than the picture shows. Shade in the open is blue, bounced light indoors is warm.
    vec3 bakedLight = levelBake( vLight ) * mix( vec3( 1.42, 1.32, 1.18 ), vec3( 0.80, 0.98, 1.28 ), smoothstep( 0.05, 0.55, open ) );
    // The bake knows the flat surface only. Let the normal map catch light from the side the probes say is brighter.
    vec3 flatNormal = normalize( vWorldNormal ) * ( gl_FrontFacing ? 1.0 : - 1.0 );
    float shape = dot( n, vec3( 0.0, 0.45, 0.0 ) + ironSun.xyz * vec3( 0.35, 0.0, 0.35 ) ) - dot( flatNormal, vec3( 0.0, 0.45, 0.0 ) + ironSun.xyz * vec3( 0.35, 0.0, 0.35 ) );
    probeLight = bakedLight * clamp( 1.0 + shape, 0.35, 1.8 );
    levelShade = clamp( dot( bakedLight, vec3( 0.3, 0.59, 0.11 ) ) / 1.6, 0.0, 1.0 );
  }
  irradiance += probeLight;
}`;

/** Insert the bake into three's ambient light chunk, which the render system has already extended. */
function ambientChunk() {
  const source = THREE.ShaderChunk.lights_fragment_maps;
  const line = 'irradiance += getIBLIrradiance( geometryNormal ) * open + ironProbe.bounce;';
  if (!source.includes(line)) return source;
  return `float levelShade = 1.0;\n${source.replace(line, AMBIENT)}`;
}

/**
 * Turn a standard material into a level material.
 * @param {THREE.MeshStandardMaterial} material
 * @param {string} surface GLSL that sets `diffuseColor`, `levelRough`, `levelMetal`, `levelAo` and `levelNormalXy`
 * @param {Record<string, {value: any}>} uniforms
 * @param {string} [head] extra GLSL declarations
 * @param {string} [bend] GLSL that applies the normal map
 */
export function levelMaterial(material, surface, uniforms, head = '', bend = NORMAL) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', VERTEX_HEAD).replace('#include <project_vertex>', VERTEX_TAIL);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', FRAGMENT_HEAD + head)
      .replace('#include <map_fragment>', surface)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = levelRough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = levelMetal;')
      .replace('#include <normal_fragment_maps>', bend)
      .replace('#include <lights_fragment_maps>', ambientChunk())
      .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= levelAo;\nreflectedLight.indirectSpecular *= levelAo * levelAo;');
  };
  material.customProgramCacheKey = () => `${material.name}:${surface.length}:${head.length}`;
  return material;
}

/** Depth material for the shadows of alpha-tested geometry. */
function cutDepthMaterial(uniforms) {
  const material = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aLayer;\nvarying vec2 vMapUv;\nflat varying float vPage;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvMapUv = uv; vPage = aLayer.x;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vMapUv;\nflat varying float vPage;\nuniform highp sampler2DArray mapColor;')
      .replace('#include <map_fragment>', 'if ( texture( mapColor, vec3( vMapUv, vPage ) ).a < 0.4 ) discard;');
  };
  material.customProgramCacheKey = () => 'level-cut-depth';
  return material;
}

/**
 * Create all level materials.
 * @param {Record<string, THREE.Texture>} maps texture arrays of textures.js
 * @param {{noise: THREE.Texture, light: THREE.Texture, lightRange: THREE.Vector4, metal: number[]}} shared
 */
export function createMaterials(maps, { noise, light, lightRange, metal }) {
  const base = { noiseMap: { value: noise }, lightMapLevel: { value: light }, lightRange: { value: lightRange } };
  const of = (set) => ({ ...base, mapColor: { value: maps[`${set}_c`] }, mapNormal: { value: maps[`${set}_n`] }, mapRough: { value: maps[`${set}_r`] ?? null } });
  const metals = { metalOf: { value: Float32Array.from(metal) } };
  const metalHead = `uniform float metalOf[ ${metal.length} ];\n`;
  const standard = (name, options = {}) => new THREE.MeshStandardMaterial({ name, ...options });
  const arch = levelMaterial(standard('level-arch'), ARCH, { ...of('arch'), ...metals }, metalHead);
  const prop = levelMaterial(standard('level-prop'), PROP, of('prop'));
  const cut = levelMaterial(standard('level-cut', { side: THREE.DoubleSide }), CUT, of('cut'));
  const decal = levelMaterial(standard('level-decal', { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }), `#define LEVEL_DECAL\n${CUT}`, of('cut'));
  const glass = new THREE.MeshStandardMaterial({ name: 'level-glass', color: 0x39433f, roughness: 0.18, metalness: 0, transparent: true, opacity: 0.38, side: THREE.DoubleSide, depthWrite: false });
  return { arch, own: arch, prop, cut, decal, glass, cutDepth: cutDepthMaterial(of('cut')) };
}
