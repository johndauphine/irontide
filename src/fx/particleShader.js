/**
 * Shaders of the particle engine. See ParticlePool.js for the layout of the data texture.
 *
 * The vertex shader computes the whole flight from the values set at birth (drag, gravity, one bounce,
 * swirl), so the processor only uploads new particles. The fragment shader lights smoke with the light
 * that the simulation measured for each side, times the shadow of the level at that point.
 */
import { VIEW_DEPTH_RANGE } from '../render/lighting.js';

export const VERTEX = /* glsl */`
#include <common>
#include <fog_pars_vertex>
uniform highp sampler2D uData;
uniform highp sampler2D uBounds; // Filled part of each layer, -1 to 1
uniform float uTime;
uniform vec3 uSun;
attribute float slot;
varying vec3 vUv;
varying vec3 vView;
varying float vRise;
flat varying vec4 vFrames;
flat varying vec4 vColor;
flat varying vec4 vOptions;
flat varying vec3 vSun;
flat varying vec3 vPoint;
flat varying vec4 vAmbient;
flat varying vec2 vFlip;

#if NUM_POINT_LIGHTS > 0
struct PointLight { vec3 position; vec3 color; float distance; float decay; };
uniform PointLight pointLights[ NUM_POINT_LIGHTS ];
#endif
#ifdef IRON
uniform mat4 ironViewToWorld;
uniform vec4 ironProbeMin;
uniform vec4 ironProbeSize;
uniform highp sampler3D ironProbes;
#endif

vec4 row( int x ) { return texelFetch( uData, ivec2( x, int( slot ) ), 0 ); }

/** Closed-form flight with drag k. */
vec3 travel( vec3 p, vec3 v, float g, float k, float t ) {
  float e = ( 1.0 - exp( - k * t ) ) / k;
  return p + v * e + vec3( 0.0, g * ( t - e ) / k, 0.0 );
}
vec3 speedAt( vec3 v, float g, float k, float t ) {
  float d = exp( - k * t );
  return v * d + vec3( 0.0, g * ( 1.0 - d ) / k, 0.0 );
}

void main() {
  vec4 a = row( 0 ), b = row( 1 ), c = row( 2 ), d = row( 3 ), tint = row( 4 ), e = row( 5 ), f = row( 6 ), g = row( 7 ), h = row( 8 );
  float t = max( uTime - a.w, 0.0 ), u = t / b.w;
  if ( u >= 1.0 ) { gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 ); return; }
  int mode = int( e.z ) % 8;
  float seed = h.z;

  vec3 p = a.xyz, v = b.xyz;
  if ( mode != 2 ) {
    float k = max( c.x, 0.02 );
    if ( c.w > 0.0 && t > c.w ) {
      // After the ground hit: most of the speed is lost and the rest slides on.
      vec3 hit = speedAt( b.xyz, c.y, k, c.w ) * vec3( 0.45, - 0.32, 0.45 );
      p = travel( travel( a.xyz, b.xyz, c.y, k, c.w ), hit, c.y, k * 1.6, t - c.w );
      v = speedAt( hit, c.y, k * 1.6, t - c.w );
      if ( p.y < c.z ) { p.y = c.z; v = vec3( v.x, 0.0, v.z ) * 0.3 + 1e-4; }
    } else { p = travel( a.xyz, b.xyz, c.y, k, t ); v = speedAt( b.xyz, c.y, k, t ); }
    if ( f.z > 0.0 ) {
      vec3 q = p * 0.9 + seed * 37.0;
      vec3 swirl = vec3( sin( q.y * 1.7 + uTime * 0.6 ) + sin( q.z * 2.9 + 1.3 ), 0.6 * sin( q.z * 1.9 + uTime * 0.5 ) + 0.4 * sin( q.x * 3.1 ), sin( q.x * 1.6 - uTime * 0.7 ) + sin( q.y * 2.7 + 4.1 ) );
      p += swirl * f.z * min( t, 1.0 + 0.4 * t );
    }
  }

  float size = mix( d.x, d.y, pow( u, d.z ) );
  float fade = smoothstep( 0.0, max( g.x, 1e-4 ), u ) * ( 1.0 - smoothstep( g.y, 1.0, u ) );
  vec4 center = viewMatrix * vec4( p, 1.0 );
  vec2 corner = position.xy;
  vec3 right, up;
  float across = size, along = size;
  if ( mode == 1 || mode == 2 ) {
    vec3 w = mat3( viewMatrix ) * v;
    float speed = length( w );
    vec3 axis = speed > 1e-5 ? w / speed : vec3( 0.0, 1.0, 0.0 );
    vec3 eye = normalize( - center.xyz + 1e-5 );
    vec3 side = cross( axis, eye );
    float seen = length( side );
    right = seen > 1e-3 ? side / seen : vec3( 1.0, 0.0, 0.0 );
    up = axis;
    along = size * h.x + ( mode == 1 ? speed * d.w * 0.5 : 0.0 );
    if ( mode == 2 ) {
      // Seen end-on the picture would collapse to a line, so it leans toward the viewer.
      up = normalize( mix( cross( eye, right ), axis, smoothstep( 0.0, 0.6, seen ) ) );
      along *= mix( 0.45, 1.0, smoothstep( 0.0, 0.7, seen ) );
    }
  } else if ( mode == 3 ) {
    float r = f.x + f.y * t;
    right = mat3( viewMatrix ) * vec3( cos( r ), 0.0, sin( r ) );
    up = mat3( viewMatrix ) * vec3( sin( r ), 0.0, - cos( r ) );
  } else {
    float r = f.x + f.y * t;
    right = vec3( cos( r ), sin( r ), 0.0 ); up = vec3( - right.y, right.x, 0.0 );
  }
  float frame = e.w >= 0.0 ? min( pow( u, e.w ) * ( e.y - 1.0 ), e.y - 1.001 ) : mod( t * - e.w + seed * e.y, e.y );
  float whole = floor( frame );
  vFrames = vec4( e.x + whole, e.x + ( e.w >= 0.0 ? min( whole + 1.0, e.y - 1.0 ) : mod( whole + 1.0, e.y ) ), frame - whole, h.y );
  // Half of the particles are mirrored, which doubles the variety of every flipbook.
  vFlip = vec2( fract( seed * 7.31 ) > 0.5 && mode != 3 ? - 1.0 : 1.0, 1.0 );
  // Draw only the part of the picture that holds something. Early frames are mostly empty, and empty pixels cost as much as full ones.
  vec4 box0 = texelFetch( uBounds, ivec2( int( vFrames.x + 0.5 ), 0 ), 0 ), box1 = texelFetch( uBounds, ivec2( int( vFrames.y + 0.5 ), 0 ), 0 );
  corner = mix( min( box0.xy, box1.xy ), max( box0.zw, box1.zw ), corner * vFlip * 0.5 + 0.5 ) * vFlip;
  vec3 at = center.xyz + right * corner.x * across + up * ( corner.y + g.w ) * along;
  vView = at;
  // Height above the ground in parts of the size. Clouds thin out toward it, because at a flat viewing angle
  // the depth test alone leaves a hard line where they enter the floor.
  vRise = c.z > - 1e5 ? ( p.y - c.z + dot( viewMatrix[ 1 ].xyz, at - center.xyz ) ) / ( along * 0.55 ) + 0.06 : 1.0;
  vec3 facing = cross( right, up );
  vSun = vec3( dot( uSun, right ) * vFlip.x, dot( uSun, up ), dot( uSun, facing ) );
  vUv.xy = vec2( corner.x * vFlip.x, corner.y ) * 0.5 + 0.5;
  vUv.z = u;

  vColor = vec4( tint.rgb, tint.a * fade );
  // Sparks cool from white through orange to a dull red.
  if ( mode == 1 && e.z > 7.5 ) vColor.rgb *= pow( vec3( 1.0, 0.36, 0.10 ), vec3( u * u * 0.4 + u ) );
  vOptions = vec4( max( g.z, 0.001 ), step( 7.5, e.z ), h.w * f.w * fade, size );

  // Lights of muzzles and explosions reach the smoke around them.
  vPoint = vec3( 0.0 );
  #if NUM_POINT_LIGHTS > 0
  if ( vOptions.y < 0.5 ) for ( int i = 0; i < NUM_POINT_LIGHTS; i ++ ) {
    vec3 to = pointLights[ i ].position - center.xyz;
    float range = max( dot( to, to ), 0.09 + size * size * 0.25 );
    float edge = pointLights[ i ].distance > 0.0 ? saturate( 1.0 - pow4( sqrt( range ) / pointLights[ i ].distance ) ) : 1.0;
    vPoint += pointLights[ i ].color * edge * edge / range;
  }
  #endif
  vAmbient = vec4( 0.0, 0.0, 0.0, 1.0 );
  #ifdef IRON
  if ( ironProbeMin.w > 0.5 ) {
    vec3 cell = ( ( ironViewToWorld * vec4( center.xyz, 1.0 ) ).xyz - ironProbeMin.xyz ) / ironProbeSize.xyz;
    if ( all( greaterThan( cell.xz, vec2( 0.0 ) ) ) && all( lessThan( cell, vec3( 1.0 ) ) ) ) {
      float margin = 0.5 / ironProbeSize.w;
      cell.y = clamp( cell.y, margin, 1.0 - margin ) * 0.5;
      vAmbient = vec4( textureLod( ironProbes, cell + vec3( 0.0, 0.5, 0.0 ), 0.0 ).rgb, saturate( textureLod( ironProbes, cell, 0.0 ).x ) );
    }
  }
  #endif
  vec4 mvPosition = vec4( at, 1.0 );
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

export const FRAGMENT = /* glsl */`
#include <common>
#include <fog_pars_fragment>
uniform highp sampler2DArray uMain;
uniform highp sampler2DArray uLow;
uniform highp sampler2D uDepth;
uniform vec3 uDepthRange; // near, far, 1 when the depth texture can be used
uniform vec3 uSun;
uniform vec3 uSunColor;
uniform vec3 uSky;
uniform vec3 uGround;
varying vec3 vUv;
varying vec3 vView;
varying float vRise;
flat varying vec4 vFrames;
flat varying vec4 vColor;
flat varying vec4 vOptions;
flat varying vec3 vSun;
flat varying vec3 vPoint;
flat varying vec4 vAmbient;
flat varying vec2 vFlip;
#ifdef IRON
#ifndef USE_FOG
uniform mat4 ironViewToWorld;
#endif
uniform mat4 ironStaticMatrix;
uniform highp sampler2DShadow ironStaticMap;
uniform float uTime;

/**
 * Soft sun shadow of the level on a flat picture of a round cloud. The taps spread through the volume, sideways as well
 * as in depth, so the edge of a building's shadow does not cut the smoke like a sheet of paper.
 */
float cloudShadow( vec3 at, float size ) {
  // Every puff has a slightly different colour. It shifts the noise, so that the dots of a thick cloud average out
  // instead of falling on the same pixels in every layer. It also changes with every frame, which the eye averages.
  float turn = 6.2831853 * fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) + vColor.r * 97.0 + uTime * 37.1 );
  vec3 world = ( ironViewToWorld * vec4( at, 1.0 ) ).xyz;
  vec3 eye = normalize( ironViewToWorld[ 3 ].xyz - world );
  vec3 side = normalize( cross( eye, vec3( 0.0, 1.0, 0.001 ) ) ), top = cross( side, eye );
  float lit = 0.0;
  for ( int i = 0; i < 5; i ++ ) {
    float k = ( float( i ) + 0.5 ) / 5.0, angle = turn + 2.4 * float( i );
    vec3 offset = ( side * cos( angle ) + top * sin( angle ) ) * sqrt( k ) * 0.42 + eye * ( k * 0.8 - 0.4 );
    vec3 c = ( ironStaticMatrix * vec4( world + offset * size, 1.0 ) ).xyz;
    bool inside = all( greaterThan( c, vec3( 0.0 ) ) ) && all( lessThan( c, vec3( 1.0 ) ) );
    lit += inside ? textureLod( ironStaticMap, vec3( c.xy, c.z - 0.0006 ), 0.0 ) : 1.0;
  }
  return lit / 5.0;
}
#endif

void main() {
  float soft = 1.0;
  if ( uDepthRange.z > 0.5 ) {
    float stored = texture2D( uDepth, gl_FragCoord.xy / vec2( textureSize( uDepth, 0 ) ) ).r;
    stored = ( stored - ${VIEW_DEPTH_RANGE} ) / ${1 - VIEW_DEPTH_RANGE};
    float behind = uDepthRange.x * uDepthRange.y / ( uDepthRange.y - stored * ( uDepthRange.y - uDepthRange.x ) );
    soft = saturate( ( behind + vView.z ) / vOptions.x );
    if ( vOptions.y < 0.5 ) soft *= smoothstep( 0.12, 0.12 + min( vOptions.w * 0.7, 1.2 ), - vView.z );
  }
  if ( vOptions.y < 0.5 ) soft *= smoothstep( 0.0, 1.0, vRise );
  if ( soft * vColor.a < 0.002 && vOptions.z < 0.002 ) discard;
  float mixing = vFrames.z;

  vec3 color; float cover = 0.0;
  if ( vOptions.y > 0.5 ) {
    vec3 s = texture( uMain, vec3( vUv.xy, vFrames.x ) ).rgb;
    if ( mixing > 0.0 ) s = mix( s, texture( uMain, vec3( vUv.xy, vFrames.y ) ).rgb, mixing );
    color = s * s * vColor.rgb * vColor.a * soft;
  } else {
    // Slide both frames along the simulated motion, then blend. That hides the low frame rate.
    vec4 low0 = texture( uLow, vec3( vUv.xy, vFrames.x ) ), low1 = texture( uLow, vec3( vUv.xy, vFrames.y ) );
    vec2 move0 = ( low0.ba * 2.0 - 1.0039 ) * vFrames.w, move1 = ( low1.ba * 2.0 - 1.0039 ) * vFrames.w;
    vec4 m0 = texture( uMain, vec3( vUv.xy - move0 * mixing, vFrames.x ) );
    vec4 m1 = texture( uMain, vec3( vUv.xy + move1 * ( 1.0 - mixing ), vFrames.y ) );
    vec4 m = mix( m0, m1, mixing );
    vec2 low = mix( low0.rg, low1.rg, mixing );
    vec2 border = smoothstep( vec2( 0.0 ), vec2( 0.03 ), vUv.xy ) * smoothstep( vec2( 1.0 ), vec2( 0.97 ), vUv.xy );
    float edge = border.x * border.y;
    cover = m.a * vColor.a * soft * edge;

    float sides = 0.5 * ( m.r + m.b );
    float front = mix( max( sides, low.r ), 1.0, 0.4 );
    vec3 way = vSun * vSun;
    float sun = way.x * ( vSun.x > 0.0 ? m.r : m.b ) + way.y * ( vSun.y > 0.0 ? low.r : sides * 0.7 ) + way.z * ( vSun.z > 0.0 ? front : low.g );
    // Smoke scatters forward, so it glows when the sun is behind it.
    float forward = max( dot( normalize( vView ), uSun ), 0.0 );
    float phase = 0.85 + 1.5 * pow( forward, 5.0 );
    #ifdef IRON
    sun *= cloudShadow( vView, vOptions.w );
    #endif
    vec3 light = uSunColor * sun * phase + ( uSky * ( 0.65 * low.r + 0.35 * sides ) + uGround * sides ) * vAmbient.a + vAmbient.rgb * RECIPROCAL_PI * sides;
    light += vPoint * front * 0.20;
    color = vColor.rgb * light * cover;
    if ( vOptions.z > 0.0 ) {
      float heat = m.g * soft * edge;
      color += vOptions.z * vec3( heat * heat * 1.3 + heat * 0.10, pow( heat, 2.5 ) * 0.62 + heat * 0.012, pow( heat, 4.6 ) * 0.22 );
    }
  }
  gl_FragColor = vec4( color, cover );
  #ifdef USE_FOG
  {
    vec4 haze = ironHaze( ironViewToWorld[ 3 ].xyz, mat3( ironViewToWorld ) * vView );
    gl_FragColor.rgb = gl_FragColor.rgb * ( 1.0 - haze.a ) + haze.rgb * haze.a * cover;
  }
  #endif
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
