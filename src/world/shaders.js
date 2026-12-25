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
#ifdef STREET_FABRIC
  uniform float windTime;
#endif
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
  #ifdef STREET_FABRIC
    // Flags are sewn to a fixed line. Only the free tip (u=.1, v=.2) moves.
    if ( aLayer.x == STREET_FABRIC && vWorld.z < -14.0 && vWorld.z > -25.0
        && vWorld.y > 3.3 && distance( uv, vec2( 0.1, 0.2 ) ) < 0.001 ) {
      float wave = dot( vWorld.xz, vec2( 1.74, 2.3 ) ) - windTime * 3.7;
      float gust = 0.34 + 0.29 * sin( wave ) + 0.16 * sin( wave * 2.9 + windTime );
      vWorld += vec3( 0.30 * sin( gust ), 0.30 * ( 1.0 - cos( gust ) ), -0.064 * sin( gust ) );
      mvPosition = viewMatrix * vec4( vWorld, 1.0 );
      gl_Position = projectionMatrix * mvPosition;
    }
  #endif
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
/** Fine slopes in world metres. Derivatives come before the distance branch so mips stay stable at the fade. */
vec2 levelGrain( vec2 at, float gain ) {
  vec2 dx = dFdx( at ), dy = dFdy( at );
  float nearWeight = gain * ( 1.0 - smoothstep( 1.5, 9.0, length( vViewPosition ) ) );
  if ( nearWeight <= 0.0 ) return vec2( 0.0 );
  vec2 grain = textureGrad( noiseMap, at * 2.9, dx * 2.9, dy * 2.9 ).rg
             + textureGrad( noiseMap, at * 7.3 + 0.37, dx * 7.3, dy * 7.3 ).ga - 1.0;
  return grain * nearWeight;
}
vec3 levelBake( vec2 at ) { vec3 v = texture2D( lightMapLevel, at ).rgb; return v * v * lightRange.x; }
`;

/** Maximum relief in metres, keyed by the level's layer names. Atlas trims and glass must keep their original UVs. */
const RELIEF = { brick: 0.016, plaster: 0.009, rubble: 0.012, concrete: 0.006, concrete_wall: 0.008 };

/** Intersect the view ray with the height packed in the roughness array. */
const MASONRY = /* glsl */`
float wallDepth( vec2 at, vec2 dx, vec2 dy ) {
  vec3 orh = textureGrad( mapRough, vec3( at, vLayer.x ), dx, dy ).rgb;
  // The facade kit has no displacement. Its blue channel is luminance, so pale mortar is deep.
  // Combine it with the baked crevices to keep the dark brick faces near the surface.
  if ( vLayer.x == LEVEL_BRICK ) return clamp( ( orh.b - 0.2 ) * 0.75 + ( 1.0 - orh.r ) * 1.35, 0.0, 1.0 );
  return 1.0 - orh.b;
}
vec2 wallUv( vec2 dx, vec2 dy, float depth, float steps ) {
  vec3 px = dFdx( vWorld ), py = dFdy( vWorld );
  vec3 eye = cameraPosition - vWorld;
  float range = length( eye );
  if ( steps == 0.0 || depth <= 0.0 || range >= 11.0 ) return vMapUv;
  vec3 n = normalize( vWorldNormal );
  float facing = dot( eye, n ) / max( range, 1e-4 );
  // Fade on edge-on surfaces to avoid stretching the joints along a silhouette.
  depth *= smoothstep( 0.12, 0.35, facing ) * ( 1.0 - smoothstep( 4.0, 11.0, range ) );
  vec3 a = cross( py, n ), b = cross( n, px );
  float area = dot( px, a );
  if ( depth <= 0.0 || abs( area ) < 1e-12 ) return vMapUv;
  // Convert metres to UVs using this triangle's frame. Explicit gradients keep the same mip on both sides of a joint.
  vec2 run = -( dx * dot( eye, a ) + dy * dot( eye, b ) ) * ( depth / ( area * dot( eye, n ) ) );
  vec2 stepUv = run / steps, at = vMapUv;
  float before = wallDepth( at, dx, dy );
  for ( int i = 1; i <= int( steps ); ++ i ) {
    vec2 next = at + stepUv;
    float after = wallDepth( next, dx, dy ) - float( i ) / steps;
    if ( after <= 0.0 ) return mix( at, next, before / max( before - after, 1e-5 ) );
    at = next; before = after;
  }
  return at;
}
`;

/** Colour part of the building shader. */
const ARCH = /* glsl */`
{
  vec2 plane = levelPlane();
  vec4 broad = texture2D( noiseMap, plane * 0.043 );
  vec4 fine = texture2D( noiseMap, plane * 0.31 );
  float wall = 1.0 - smoothstep( 0.5, 0.8, abs( vWorldNormal.y ) );
  int layer = int( vLayer.x + 0.5 );
  vec2 dx = dFdx( vMapUv ), dy = dFdy( vMapUv );
  float depth = vLayer.w == 1.0 ? 0.0 : reliefOf[ layer ] * wall * ironDetail.x;
  vec2 at = wallUv( dx, dy, depth, ironDetail.y );
  vec3 colour = textureGrad( mapColor, vec3( at, vLayer.x ), dx, dy ).rgb;
  vec3 orh = textureGrad( mapRough, vec3( at, vLayer.x ), dx, dy ).rgb;
  vec2 bend = textureGrad( mapNormal, vec3( at, vLayer.x ), dx, dy ).ga * 2.0 - 1.0;
  float metal = metalOf[ layer ];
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
    float rim = 1.0 - smoothstep( 0.0, 0.055, abs( gap - 0.02 ) );
    vec3 lower = vec3( at * 1.17, vLayer.y );
    vec3 under = textureGrad( mapColor, lower, dx * 1.17, dy * 1.17 ).rgb;
    vec3 orhUnder = textureGrad( mapRough, lower, dx * 1.17, dy * 1.17 ).rgb;
    vec2 bendUnder = textureGrad( mapNormal, lower, dx * 1.17, dy * 1.17 ).ga * 2.0 - 1.0;
    colour = mix( colour * ( 1.0 - rim * 0.22 ), under * ( 0.75 + 0.25 * smoothstep( 0.0, 0.03, -gap ) ), bare );
    orh = mix( orh, orhUnder, bare ); metal = mix( metal, metalOf[ int( vLayer.y + 0.5 ) ], bare );
    bend = mix( bend, bendUnder, bare );
  }
  if ( vLayer.w > 0.5 && vLayer.w < 1.5 ) { // Window glass: dark, dusty at the rim.
    colour = mix( vec3( 0.012, 0.016, 0.018 ), vec3( 0.16, 0.145, 0.12 ), smoothstep( 0.42, 0.95, fine.g * 0.6 + broad.b * 0.45 ) * 0.5 );
    orh = vec3( 1.0, 0.05 + 0.4 * smoothstep( 0.5, 1.0, fine.g ), 0.5 ); metal = 0.0;
    bend = ( broad.rg - 0.5 ) * 0.035;
  } else {
    // Dirt: broad tone changes, runs down the walls, splash and dust near the ground.
    bend += levelGrain( plane, ironDetail.x * 0.16 );
    colour *= 0.80 + 0.42 * broad.r;
    float runs = texture2D( noiseMap, vec2( ( plane.x + plane.y * 0.02 ) * 0.17, plane.y * 0.036 ) ).b;
    colour *= mix( 1.0, 0.62 + 0.5 * runs, wall * 0.75 );
    float splash = wall * ( 1.0 - smoothstep( 0.0, 1.1, vWorld.y - broad.g * 0.9 ) ) * step( -0.3, vWorld.y );
    colour = mix( colour, vec3( 0.115, 0.098, 0.076 ) * ( 0.6 + fine.g ), splash * 0.55 );
    orh.g = mix( orh.g, 0.95, splash * 0.6 );
    // The painted corrugations collect rain below each container's upper seam.
    if ( vLayer.x == 10.0 && vLayer.y == 11.0 && vWorld.z > 13.0 && vWorld.z < 45.0 ) {
      float below = 2.59 - mod( vWorld.y, 2.59 );
      float streak = ( 1.0 - smoothstep( 0.08, 0.57 + 1.8 * broad.g, below ) )
                   * smoothstep( 0.39, 0.7, runs * 0.65 + fine.a * 0.35 ) * wall;
      colour *= mix( vec3( 1.0 ), vec3( 0.71, 0.49, 0.36 ), streak );
      orh.g = mix( orh.g, 0.48, streak * 0.65 );
    }
    // The freighter is built from staggered strakes of welded steel. A pale
    // salt line marks high water, with iron staining under the scuppers.
    if ( vWorld.z >= 64.45 && vWorld.z <= 79.55 && vWorld.x >= -38.05 && vWorld.x <= 54.05
        && vWorld.y < 7.51 && wall > 0.5 && vLayer.x == 10.0 ) {
      vec2 plate = vec2( vWorld.x * 0.126, ( vWorld.y - 0.4 ) / 1.78 );
      plate.x += 0.44 * mod( floor( plate.y ), 2.0 );
      vec2 seam = ( abs( fract( plate + 0.5 ) - 0.5 ) * vec2( 7.94, 1.78 ) );
      float width = clamp( length( vViewPosition ) * 0.00086, 0.018, 0.125 );
      float weld = ( 1.0 - smoothstep( 0.006, 0.024 + width, min( seam.x, seam.y ) ) ) * min( 0.84, 0.026 / width );
      float steel = textureLod( noiseMap, ( floor( plate ) + 0.5 ) * 0.037, 1.0 ).g;
      float down = 7.5 - vWorld.y;
      float scupper = abs( mod( vWorld.x + 31.0 + 2.85, 5.7 ) - 2.85 );
      float rust = exp( -down * 0.29 ) * ( 1.0 - smoothstep( 0.09, 0.38 + runs * 0.52, scupper ) )
        * smoothstep( 0.23, 0.74, runs * 0.7 + fine.g * 0.3 );
      float salt = 1.0 - smoothstep( 0.04, 0.65, abs( vWorld.y + 0.88 - 0.52 * fine.a ) );
      colour *= ( 0.73 + 0.54 * steel ) * ( 1.0 - weld * 0.72 );
      colour = mix( colour, vec3( 0.29, 0.10, 0.029 ), rust * 0.78 );
      colour += vec3( 0.095, 0.086, 0.064 ) * salt * smoothstep( 0.25, 0.72, fine.r );
      bend += vec2( sin( plate.x * 6.28 ), sin( plate.y * 6.28 ) ) * 0.025;
      orh.g = mix( orh.g, 0.31, smoothstep( 0.4, 1.9, -vWorld.y ) );
    }
    // Forklift tyres polish two tracks up the concrete loading ramp and across the apron.
    if ( vLayer.x == 12.0 && vWorld.z > 9.98 && vWorld.z < 12.61 && vWorld.x > -3.61 && vWorld.x < 16.01 ) {
      float centre = 11.29 + 0.12 * sin( vWorld.x * 0.79 );
      float wheel = abs( abs( vWorld.z - centre ) - 0.68 ) + ( fine.b - 0.5 ) * 0.13;
      float track = ( 1.0 - smoothstep( 0.07, 0.21, wheel ) ) * ( 1.0 - wall ) * ( 0.8 + 0.2 * fine.g );
      colour *= 1.0 - 0.45 * track - 0.18 * wall * runs;
      orh.g = mix( orh.g, 0.52, track );
    }
  }
  diffuseColor.rgb = colour;
  levelRough = clamp( orh.g, 0.05, 1.0 ); levelMetal = metal; levelAo = orh.r; levelNormalXy = bend;
}`;

// Upper flats along the market. Project the eye ray through each window to a
// three-metre room. Trim, blinds and curtains sit at different depths.
const ROOMS = /* glsl */`
if ( vLayer.w == 1.0 && vLayer.x == 5.0 && vWorld.y > 3.0 && abs( vWorldNormal.z ) > 0.9 ) {
  float origin = vWorld.x > 13.0 ? 0.0 : ( vWorld.x < -9.0 ? -1.0 : -0.5 );
  vec2 grid = vec2( vWorld.x - origin, vWorld.y ) / 3.0;
  vec2 id = floor( grid ) + vec2( 17.0 * sign( vWorldNormal.z ), 31.0 );
  vec2 pane = fract( grid ) * 3.0 - vec2( 1.5, 1.30 );
  vec3 eye = normalize( cameraPosition - vWorld );
  vec2 ray = -eye.xy / max( 0.16, abs( eye.z ) );
  float seed = fract( sin( dot( id, vec2( 5.697, 13.751 ) ) ) * 2124.8 );
  vec2 roomSize = vec2( 1.46, 1.32 );
  vec2 depth = ( roomSize - sign( ray ) * pane ) / max( abs( ray ), vec2( 0.001 ) );
  float back = 3.6;
  float hit = min( min( depth.x, depth.y ), back );
  vec2 p = pane + ray * hit;
  float wall = 1.0 - smoothstep( 1.26, 1.46, abs( p.x ) ) * 0.66;
  float ceiling = smoothstep( 1.28, 1.31, p.y );
  float trim = 1.0 - 0.75 * smoothstep( 1.14, 1.18, p.y ) * ( 1.0 - ceiling );
  float shade = 0.48 + 0.52 * smoothstep( -0.9, 0.7, pane.y );
  float pool = exp( -0.65 * dot( p - vec2( 0.65 - seed, 0.7 ), p - vec2( 0.65 - seed, 0.7 ) ) );
  float room = wall * trim * mix( 0.32 + 0.83 * pool, 0.64, ceiling ) * shade;
  vec2 nearPane = pane + ray * 0.12;
  if ( fract( seed * 24.9 ) > 0.54 ) {
    float folds = 0.44 + 0.13 * cos( nearPane.x * 37.0 + 1.4 * sin( nearPane.y * 1.4 ) );
    room *= mix( 1.0, folds, smoothstep( 0.28, 0.33, abs( nearPane.x + seed - 0.65 ) ) );
  } else {
    float slat = 0.56 + 0.22 * cos( nearPane.y * 60.0 );
    room *= mix( 1.0, slat, smoothstep( -0.07, -0.05, nearPane.y - 0.45 + seed * 0.58 ) );
  }
  vec3 lamp = seed > 0.935 ? vec3( 0.35, 0.54, 0.61 ) : vec3( 1.0, 0.47, 0.17 );
  float lit = smoothstep( 0.69, 0.81, seed ) * ironFog.z;
  float grime = texture2D( noiseMap, vWorld.xy * 0.65 ).b;
  outgoingLight += ( lamp * lit * 0.96 + vec3( 0.032, 0.036, 0.041 ) * ( 1.0 - ironFog.z ) )
    * room * ( 0.48 + 0.88 * grime ) * smoothstep( 0.0, 0.48, abs( eye.z ) );
}`;

/** Props: pages with colour, normal and AO/roughness/metal. */
const PROP = /* glsl */`
{
  vec4 fine = texture2D( noiseMap, levelPlane() * 0.23 + vec2( vWorld.y, vWorld.x ) * 0.05 );
  vec3 colour = texture( mapColor, vec3( vMapUv, vLayer.x ) ).rgb * vTint.rgb;
  vec3 arm = texture( mapRough, vec3( vMapUv, vLayer.x ) ).rgb;
  levelNormalXy = texture( mapNormal, vec3( vMapUv, vLayer.x ) ).ga * 2.0 - 1.0;
  levelNormalXy += levelGrain( levelPlane(), ironDetail.x * 0.13 );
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
    // Pallet traffic scuffs the yellow bars in the loading bays. The exposed
    // aggregate and the remaining pigment should still show up in direct sun.
    if ( vWorldNormal.y > 0.9 && vWorld.z > 9.8 && vWorld.z < 14.2 && vTint.b < 0.17 && vTint.r > 0.65 ) {
      vec2 wear = texture2D( noiseMap, vWorld.xz * 0.21 ).ga;
      float grit = texture2D( noiseMap, vWorld.xz * 1.34 ).r;
      float tyre = abs( abs( vWorld.z - 11.42 + 0.13 * sin( vWorld.x ) ) - 0.73 );
      float rub = 1.0 - smoothstep( 0.08, 0.25, tyre + ( grit - 0.5 ) * 0.14 );
      float paint = smoothstep( 0.13, 0.51, wear.x * 0.58 + grit * 0.42 - 0.17 * rub );
      diffuseColor.rgb *= 0.56 + 0.34 * wear.y;
      diffuseColor.a *= mix( 0.20, 0.94, paint );
    }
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
    vec3 bakedLight = levelBake( vLight );
    // The bake knows the flat surface only. Let the normal map catch light from the side the probes say is brighter.
    vec3 flatNormal = normalize( vWorldNormal ) * ( gl_FrontFacing ? 1.0 : - 1.0 );
    float shape = dot( n, vec3( 0.0, 0.45, 0.0 ) + ironSun.xyz * vec3( 0.35, 0.0, 0.35 ) ) - dot( flatNormal, vec3( 0.0, 0.45, 0.0 ) + ironSun.xyz * vec3( 0.35, 0.0, 0.35 ) );
    probeLight = bakedLight * clamp( 1.0 + shape, 0.35, 1.8 );
    levelShade = clamp( dot( bakedLight, vec3( 0.3, 0.59, 0.11 ) ) / 1.6, 0.0, 1.0 );
    // Pull back broad sky fill in daylight, protecting the darkest rooms and all of the dusk light balance.
    probeLight *= 1.0 - 0.12 * ironDetail.x * ( 1.0 - ironFog.z ) * smoothstep( 0.28, 0.8, levelShade );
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
 * @param {string} [finish] optional final radiance change before fog
 */
export function levelMaterial(material, surface, uniforms, head = '', bend = NORMAL, finish = '') {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', VERTEX_HEAD).replace('#include <project_vertex>', VERTEX_TAIL);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', FRAGMENT_HEAD + head)
      .replace('#include <map_fragment>', surface)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = levelRough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = levelMetal;')
      .replace('#include <normal_fragment_maps>', bend)
      .replace('#include <opaque_fragment>', finish + '\n#include <opaque_fragment>')
      .replace('#include <lights_fragment_maps>', ambientChunk())
      .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= levelAo;\nreflectedLight.indirectSpecular *= levelAo * levelAo;');
  };
  material.customProgramCacheKey = () => `${material.name}:${surface.length}:${head.length}:${finish.length}`;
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
 * @param {{noise: THREE.Texture, light: THREE.Texture, lightRange: THREE.Vector4, metal: number[], layers: string[], windTime: {value: number}}} shared
 */
export function createMaterials(maps, { noise, light, lightRange, metal, layers, windTime }) {
  const base = { noiseMap: { value: noise }, lightMapLevel: { value: light }, lightRange: { value: lightRange } };
  const of = (set) => ({ ...base, mapColor: { value: maps[`${set}_c`] }, mapNormal: { value: maps[`${set}_n`] }, mapRough: { value: maps[`${set}_r`] ?? null } });
  const reliefOf = { value: Float32Array.from(layers, name => RELIEF[name] ?? 0) };
  const archHead = `uniform float metalOf[ ${metal.length} ], reliefOf[ ${layers.length} ];\n${MASONRY}`;
  const standard = (name, options = {}) => new THREE.MeshStandardMaterial({ name, ...options });
  const arch = levelMaterial(standard('level-arch'), ARCH, { ...of('arch'), metalOf: { value: Float32Array.from(metal) }, reliefOf, windTime }, archHead, NORMAL, ROOMS);
  arch.defines.LEVEL_BRICK = layers.indexOf('brick').toFixed(1);
  arch.defines.STREET_FABRIC = layers.indexOf('tarp').toFixed(1);
  const prop = levelMaterial(standard('level-prop'), PROP, of('prop'));
  const cut = levelMaterial(standard('level-cut', { side: THREE.DoubleSide }), CUT, of('cut'));
  const decal = levelMaterial(standard('level-decal', { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }), `#define LEVEL_DECAL\n${CUT}`, of('cut'));
  const glass = new THREE.MeshStandardMaterial({ name: 'level-glass', color: 0x39433f, roughness: 0.18, metalness: 0, transparent: true, opacity: 0.38, side: THREE.DoubleSide, depthWrite: false });
  return { arch, own: arch, prop, cut, decal, glass, cutDepth: cutDepthMaterial(of('cut')) };
}
