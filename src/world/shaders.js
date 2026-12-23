/**
 * Materials of the level. All are `MeshStandardMaterial`s whose texture look-ups are replaced by
 * look-ups into texture arrays, so one material draws many surfaces and the lighting of the render
 * system (sun shadows, probes, fog) works without changes.
 *
 * Vertex data (see tools/level_export.py): `aLight` lightmap position, `aTint` tint and damage as
 * square roots (the tint may reach 2), `aLayer` = layer, layer under it, has lightmap (1/0), flag.
 * Window glass (flag 1) stores its place in a bay of 3 x 3 m and a random number of the window in `aTint` instead.
 */
import * as THREE from 'three';
import { SUN_GAIN, SUN_INTENSITY, SUN_TINT } from '../render/lighting.js';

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
  vTint = aLayer.w > 0.5 && aLayer.w < 1.5 ? aTint : vec4( aTint.rgb * aTint.rgb * 2.0, aTint.a * aTint.a );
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
uniform sampler2D mirrorMap; // upper half: heights of the level seen from above, lower half: colours of its walls
uniform vec4 mirrorArea; // x0, z0, 1 / width, 1 / depth
uniform vec3 levelSun; // irradiance of a surface that faces the sun
float levelHash( float n ) { return fract( sin( n ) * 43758.5453 ); }
vec3 levelBake( vec2 at ) { vec3 v = texture2D( lightMapLevel, at ).rgb; return v * v * lightRange.x; }
`;

/**
 * Sharp reflections for the few pixels that show window glass or a puddle. The ray walks over a small height map
 * of the level. Where it meets a building it returns a lit wall with windows, elsewhere the sky. It needs the
 * functions of the light chunks, so it goes behind them.
 */
const MIRROR = /* glsl */`
vec3 levelMirror( vec3 from, vec3 ray ) {
  float t = 0.45, last = 0.0; bool hit = false; vec2 at; vec3 p;
  for ( int i = 0; i < 15; i ++ ) {
    p = from + ray * t; at = ( p.xz - mirrorArea.xy ) * mirrorArea.zw;
    if ( p.y > 30.0 || any( lessThan( at, vec2( 0.0 ) ) ) || any( greaterThan( at, vec2( 1.0 ) ) ) ) break;
    if ( p.y < textureLod( mirrorMap, vec2( at.x, at.y * 0.498 ), 0.0 ).r * 30.0 - 0.06 ) { hit = true; break; }
    last = t; t *= 1.4;
  }
  if ( ! hit ) {
    #ifdef USE_ENVMAP
      vec3 eye = ( viewMatrix * vec4( ray, 0.0 ) ).xyz;
      return getIBLRadiance( eye, eye, 0.04 ) + levelSun * 6.0 * pow( max( dot( ray, ironSun.xyz ), 0.0 ), 900.0 );
    #else
      return vec3( 0.4 );
    #endif
  }
  for ( int i = 0; i < 5; i ++ ) {
    float mid = 0.5 * ( t + last ); p = from + ray * mid; at = ( p.xz - mirrorArea.xy ) * mirrorArea.zw;
    if ( p.y < textureLod( mirrorMap, vec2( at.x, at.y * 0.498 ), 0.0 ).r * 30.0 - 0.06 ) t = mid; else last = mid;
  }
  p = from + ray * last;
  vec3 colour = textureLod( mirrorMap, vec2( at.x, at.y * 0.498 + 0.501 ), 0.0 ).rgb; colour *= colour;
  bool floor_ = p.y < 0.3, side = abs( ray.x ) > abs( ray.z );
  vec3 n = floor_ ? vec3( 0.0, 1.0, 0.0 ) : side ? vec3( - sign( ray.x ), 0.0, 0.0 ) : vec3( 0.0, 0.0, - sign( ray.z ) );
  if ( ! floor_ ) { vec2 bay = abs( fract( vec2( side ? p.z : p.x, p.y ) / 3.0 ) - 0.5 ); colour *= mix( 1.0, 0.16, step( bay.x, 0.24 ) * step( bay.y, 0.29 ) * step( 3.4, textureLod( mirrorMap, vec2( at.x, at.y * 0.498 ), 0.0 ).r * 30.0 ) ); }
  vec3 c = ( ironStaticMatrix * vec4( p + n * 0.35, 1.0 ) ).xyz;
  float lit = max( dot( n, ironSun.xyz ), 0.0 ); if ( lit > 0.0 ) lit *= texture( ironStaticMap, c );
  return colour * 0.3183 * ( levelSun * lit + vec3( 0.62, 0.80, 1.05 ) * ( floor_ ? 1.6 : 1.1 ) );
}
`;

/** Window glass: a room behind it with parallax, blinds, curtains or whitewash, broken panes, dirt, reflections. */
const WINDOW = /* glsl */`
{
  vec3 n = normalize( vWorldNormal ), right = normalize( vec3( n.z, 0.0, - n.x ) );
  float id = floor( vTint.a * 255.0 + 0.5 );
  vec2 at = vTint.xy * 3.0; // metres in the bay
  vec3 look = normalize( vWorld - cameraPosition );
  vec3 d = vec3( dot( look, right ), look.y, max( - dot( look, n ), 0.04 ) );
  vec3 sunIn = vec3( dot( ironSun.xyz, right ), ironSun.y, - dot( ironSun.xyz, n ) ); // z below zero: the sun shines in
  float lit = sunIn.z < -0.02 ? ironSunShadow( vWorld + n * 0.06, n ) : 0.0;
  float deep = 2.4 + 2.0 * levelHash( id + 0.1 ), a = levelHash( id * 1.7 + 0.3 ), b = levelHash( id * 2.3 + 0.7 ), k = levelHash( id * 3.1 + 0.9 );

  // The room: a box of one bay with a cupboard and a door.
  vec3 wide = vec3( ( d.x > 0.0 ? 3.0 - at.x : - at.x ) / ( abs( d.x ) < 1e-4 ? 1e-4 : d.x ), ( d.y > 0.0 ? 2.75 - at.y : 0.05 - at.y ) / ( abs( d.y ) < 1e-4 ? 1e-4 : d.y ), deep / d.z );
  float t = min( min( wide.x, wide.y ), wide.z );
  vec3 p = vec3( at, 0.0 ) + d * t, wall = mix( mix( vec3( 0.50, 0.44, 0.34 ), vec3( 0.28, 0.38, 0.37 ), step( 0.4, a ) ), vec3( 0.52, 0.47, 0.44 ), step( 0.72, a ) );
  vec3 room = wall; float face = abs( sunIn.x );
  if ( t == wide.z ) { face = 0.0; room *= 1.0 - 0.8 * step( abs( p.x - 0.6 - 1.7 * b ), 0.42 ) * step( p.y, 2.05 ); }
  else if ( t == wide.y ) { face = sunIn.y; room = d.y > 0.0 ? vec3( 0.5 ) : vec3( 0.20, 0.135, 0.085 ) * ( 0.7 + 0.5 * levelHash( floor( p.x / 0.14 ) + id ) ); }
  vec3 q = vec3( at, 0.0 ) + d * ( ( deep - 0.55 ) / d.z );
  if ( abs( q.x - 0.5 - 2.0 * a ) < 0.5 && q.y < 0.7 + 1.3 * b && q.y > 0.0 ) { p = q; room = vec3( 0.16, 0.10, 0.06 ); face = 0.0; }
  vec3 inside = room * ( vec3( 0.13, 0.15, 0.18 ) * exp( - 0.55 * p.z ) + 0.006 );
  if ( lit > 0.0 && face > 0.0 ) { // Sun that falls through this window onto the floor or a wall.
    vec2 hole = abs( p.xy + sunIn.xy * ( p.z / - sunIn.z ) - vec2( 1.5, 1.55 ) );
    vec2 bar = abs( fract( hole / vec2( 0.42, 0.40 ) ) - 0.5 );
    inside += room * levelSun * 0.16 * face * lit * smoothstep( 0.78, 0.74, hole.x ) * smoothstep( 0.80, 0.76, hole.y ) * step( max( bar.x, bar.y ), 0.44 );
  }

  // What hangs behind the glass.
  vec2 c = at + d.xy * ( 0.09 / d.z ), smear = texture2D( noiseMap, vWorld.xy * vec2( 0.4, 0.4 ) + vWorld.zz * vec2( 0.4, 0.0 ) + id * 0.17 ).rg;
  vec3 cloth = vec3( 0.0 ); float cover = 0.0;
  if ( k < 0.30 ) {
    float y = c.y + ( c.x - 1.5 ) * ( b > 0.7 ? 0.16 : 0.015 ), slat = fract( y / 0.052 ), soft = clamp( fwidth( y ) / 0.052, 0.0, 1.0 );
    cover = smoothstep( 0.0, 0.015, y - mix( 0.95, 2.1, a ) ) * mix( smoothstep( 0.06, 0.16, slat ), 0.9, soft ) * step( 0.05, levelHash( floor( y / 0.052 ) + id * 7.0 ) );
    cloth = mix( vec3( 0.60, 0.56, 0.47 ), vec3( 0.46, 0.50, 0.50 ), step( 0.5, b ) ) * mix( 0.45 + 0.6 * slat, 0.75, soft );
  } else if ( k < 0.62 ) {
    float gap = mix( 0.05, 0.62, a ) * ( 1.0 - 0.25 * smoothstep( 1.0, 2.2, c.y ) ), fold = 0.5 + 0.5 * sin( c.x * 41.0 + 3.0 * sin( c.x * 7.0 + id ) );
    cover = smoothstep( 0.0, 0.03, abs( c.x - 1.5 - 0.3 * ( b - 0.5 ) ) - gap );
    cloth = mix( mix( vec3( 0.52, 0.47, 0.39 ), vec3( 0.36, 0.17, 0.13 ), step( 0.45, b ) ), vec3( 0.20, 0.27, 0.32 ), step( 0.75, b ) ) * ( 0.35 + 0.65 * fold ) * ( 0.75 + 0.4 * smear.g );
  } else if ( k < 0.72 ) { cover = 0.92 * smoothstep( 0.32, 0.5, smear.g * 0.7 + smear.r * 0.4 ); cloth = vec3( 0.50, 0.49, 0.46 ) * ( 0.6 + 0.6 * smear.g ); }
  inside = mix( inside, cloth * ( vec3( 0.17, 0.21, 0.27 ) + levelSun * 0.20 * lit * max( - sunIn.z, 0.0 ) ), cover );

  // Broken panes: a star-shaped hole with cracks that run on from its points.
  vec2 pane = floor( at / vec2( 0.46, 0.52 ) ), centre = ( pane + 0.35 + 0.3 * vec2( levelHash( pane.x + id ), levelHash( pane.y + id * 1.3 ) ) ) * vec2( 0.46, 0.52 ), to = at - centre;
  float chance = levelHash( dot( pane, vec2( 12.9, 78.2 ) ) + id ), turn = atan( to.y, to.x ) / 6.2832 * 9.0, sector = floor( turn ), broken = 0.0, crack = 0.0;
  if ( chance > ( b > 0.62 ? 0.70 : 0.95 ) ) {
    float star = mix( 0.10 + 0.10 * levelHash( sector + id ), 0.10 + 0.10 * levelHash( mod( sector + 1.0, 9.0 ) + id ), fract( turn ) ) * ( 0.55 + 0.9 * abs( fract( turn ) - 0.5 ) ) * ( 0.8 + 6.0 * ( chance - 0.7 ) );
    float r = length( to ), wideLine = 0.0022 + 0.7 * fwidth( r );
    broken = smoothstep( wideLine, - wideLine, r - star );
    crack = ( 1.0 - broken ) * ( smoothstep( wideLine, 0.0, abs( abs( fract( turn ) - 0.5 ) - 0.5 ) * r * 0.7 ) * smoothstep( 0.42, 0.10, r ) + smoothstep( wideLine * 1.6, 0.0, abs( r - star ) ) ) * 0.8;
  }

  // Old glass is a little wavy and stands slightly askew, so the mirror image breaks from pane to pane.
  float grime = smoothstep( 0.30, 0.85, smear.r * 0.5 + smear.g * 0.4 + 0.35 * smoothstep( 1.0, 0.5, at.y ) );
  vec3 tilt = normalize( n + right * ( ( levelHash( chance * 91.0 ) - 0.5 ) * 0.035 + ( smear.g - 0.5 ) * 0.012 ) + vec3( 0.0, ( levelHash( chance * 57.0 ) - 0.5 ) * 0.03, 0.0 ) );
  float mirror = 0.075 + 0.925 * pow( 1.0 - clamp( dot( - look, tilt ), 0.0, 1.0 ), 5.0 );
  vec3 image = levelMirror( vWorld + n * 0.7, reflect( look, tilt ) );
  float glass = 1.0 - broken;
  totalEmissiveRadiance += inside * mix( 1.0, 0.72, glass ) * ( 1.0 - mirror * glass ) + image * mirror * glass * ( 1.0 - 0.6 * grime );
  diffuseColor.rgb = vec3( 0.20, 0.185, 0.155 ) * ( 0.30 * grime * glass + crack );
  levelRough = 1.0; levelMetal = 0.0; levelAo = 1.0; levelNormalXy = vec2( 0.0 );
}`;

/** Colour part of the building shader. */
const ARCH = /* glsl */`
if ( vLayer.w > 0.5 && vLayer.w < 1.5 ) ${WINDOW} else {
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
    // The layer below shows where the noise is low. Plaster breaks off in large flakes with a clean, thick edge.
    // Paint wears off in small ones. The blurred look-ups keep the outline free of specks.
    bool thick = vLayer.x == LAYER_PLASTER;
    float level = 0.27 + damage * 0.42, blur = thick ? 1.6 : 0.0;
    float field = broad.r * 0.44 + texture2D( noiseMap, plane * 0.31, blur ).g * 0.48 + ( thick ? 0.04 : texture2D( noiseMap, plane * 1.7 ).a * 0.10 );
    float gap = field - level, soft = max( thick ? 0.004 : 0.010, 0.75 * fwidth( gap ) );
    float bare = 1.0 - smoothstep( - soft, soft, gap );
    if ( bare > 0.002 ) {
      vec3 under = texture( mapColor, vec3( vMapUv * 1.17, vLayer.y ) ).rgb;
      orh = mix( orh, texture( mapRough, vec3( vMapUv * 1.17, vLayer.y ) ).rgb, bare );
      bend = mix( bend, texture( mapNormal, vec3( vMapUv * 1.17, vLayer.y ) ).ga * 2.0 - 1.0, bare );
      metal = mix( metal, metalOf[ int( vLayer.y + 0.5 ) ], bare );
      colour = mix( colour, under, bare );
    }
    if ( thick && abs( gap ) < 0.10 ) {
      // Steps toward the light. Plaster there shades the brick, a hole there shows the bright cut edge.
      vec3 out3 = vWorldNormal, toward = ironSun.xyz - out3 * dot( ironSun.xyz, out3 ) + vec3( 0.0, 0.5, 0.0 );
      vec2 step2 = normalize( abs( out3.x ) > abs( out3.z ) ? toward.zy : toward.xy ) * 0.022;
      float gapUp = texture2D( noiseMap, ( plane + step2 ) * 0.043 ).r * 0.44 + texture2D( noiseMap, ( plane + step2 ) * 0.31, blur ).g * 0.48 + 0.04 - level;
      float shade = bare * smoothstep( -0.006, 0.014, gapUp ), edge = ( 1.0 - bare ) * smoothstep( 0.012, -0.004, gapUp );
      colour *= 1.0 - 0.72 * shade;
      colour = mix( colour, vec3( 0.62, 0.59, 0.53 ), edge * 0.75 );
      // A hairline of dirt settles where the coat starts to lift.
      colour *= 1.0 - 0.35 * ( 1.0 - bare ) * smoothstep( 0.03, 0.0, abs( gap - 0.05 ) ) * smoothstep( 0.45, 0.7, fine.a );
    }
  }
  {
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
 * @param {boolean} [mirrors] whether the surface uses `levelMirror`
 */
export function levelMaterial(material, surface, uniforms, head = '', bend = NORMAL, mirrors = false) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', VERTEX_HEAD).replace('#include <project_vertex>', VERTEX_TAIL);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', FRAGMENT_HEAD + head)
      .replace('#include <map_fragment>', surface)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = levelRough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = levelMetal;')
      .replace('#include <normal_fragment_maps>', bend)
      .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>\n${mirrors ? MIRROR : ''}`)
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

/** Uniforms of `levelMirror`. @param {THREE.Texture} mirror @param {number[]} area x0, x1, z0, z1 of the height map */
export function mirrorUniforms(mirror, [x0, x1, z0, z1]) {
  return {
    mirrorMap: { value: mirror }, mirrorArea: { value: new THREE.Vector4(x0, z0, 1 / (x1 - x0), 1 / (z1 - z0)) },
    levelSun: { value: new THREE.Vector3(...SUN_TINT).multiplyScalar(SUN_INTENSITY * SUN_GAIN) },
  };
}

/**
 * Create all level materials.
 * @param {Record<string, THREE.Texture>} maps texture arrays of textures.js
 * @param {{noise: THREE.Texture, light: THREE.Texture, lightRange: THREE.Vector4, metal: number[], layers: string[], mirror: THREE.Texture, mirrorArea: number[]}} shared
 */
export function createMaterials(maps, { noise, light, lightRange, metal, layers, mirror, mirrorArea }) {
  const base = { noiseMap: { value: noise }, lightMapLevel: { value: light }, lightRange: { value: lightRange }, ...mirrorUniforms(mirror, mirrorArea) };
  const of = (set) => ({ ...base, mapColor: { value: maps[`${set}_c`] }, mapNormal: { value: maps[`${set}_n`] }, mapRough: { value: maps[`${set}_r`] ?? null } });
  const metals = { metalOf: { value: Float32Array.from(metal) } };
  const metalHead = `uniform float metalOf[ ${metal.length} ];\n#define LAYER_PLASTER ${layers.indexOf('plaster').toFixed(1)}\n`;
  const standard = (name, options = {}) => new THREE.MeshStandardMaterial({ name, ...options });
  const arch = levelMaterial(standard('level-arch'), ARCH, { ...of('arch'), ...metals }, metalHead, NORMAL, true);
  const prop = levelMaterial(standard('level-prop'), PROP, of('prop'));
  const cut = levelMaterial(standard('level-cut', { side: THREE.DoubleSide }), CUT, of('cut'));
  const decal = levelMaterial(standard('level-decal', { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }), `#define LEVEL_DECAL\n${CUT}`, of('cut'));
  const glass = new THREE.MeshStandardMaterial({ name: 'level-glass', color: 0x39433f, roughness: 0.18, metalness: 0, transparent: true, opacity: 0.38, side: THREE.DoubleSide, depthWrite: false });
  return { arch, own: arch, prop, cut, decal, glass, cutDepth: cutDepthMaterial(of('cut')) };
}
