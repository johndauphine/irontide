/**
 * Everything between the lit HDR image and the canvas.
 *
 *   scene (full, 32-bit HDR + depth, 4 samples)
 *     -> occlusion + light shafts (half) -> depth-aware blur (half)
 *     -> bloom chain (half to 1/64 and back to a quarter) -> exposure meter (1 pixel)
 *     -> depth of field of the gun (half, only while aiming)
 *     -> composite (full): motion blur, focus layer, occlusion, shafts, bloom, exposure, tone curve, grade
 *     -> SMAA (3 passes, touches edges only) or FXAA inside the last pass
 *     -> finish (canvas size): sharpening, colour fringes, vignette, grain, damage effects
 */
import * as THREE from 'three';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { Pass, colorTarget } from './fullscreen.js';
import { shared } from './chunks.js';
import { FOG, SUN_INTENSITY, SUN_TINT, VIEW_DEPTH_RANGE } from './lighting.js';

const HDR = { format: THREE.RGBFormat, type: THREE.UnsignedInt101111Type };
const BLOOM_LEVELS = 6;

/** Depth helpers. The first-person model lives in the front slice of the depth range. */
const DEPTH = /* glsl */`
#define GUN ${VIEW_DEPTH_RANGE.toFixed(3)}
uniform sampler2D depthMap;
uniform vec4 lens; // near, far, tan(half fov) * aspect, tan(half fov)
uniform vec2 gunLens; // near, far of the first-person camera
// Undo gl.depthRange before applying the world camera's inverse projection.
float worldDepth( float depth ) { return ( depth - GUN ) / ( 1.0 - GUN ); }
float metres( float depth ) {
  if ( depth < GUN ) { depth /= GUN; return gunLens.x * gunLens.y / ( gunLens.y - depth * ( gunLens.y - gunLens.x ) ); }
  return lens.x * lens.y / ( lens.y - worldDepth( depth ) * ( lens.y - lens.x ) );
}
uniform vec2 focus; // aim 0..1, focus distance
/** Blur radius of a part of the gun in pixels at 1080 lines. The world stays sharp while aiming. */
float blurDisc( float z ) { return focus.x * 8.0 * smoothstep( 0.30, 0.07, z ); }
float noise( vec2 p ) { return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) ); }
`;

const OCCLUSION = /* glsl */`
${DEPTH}
uniform vec2 texel; // of the full-size depth
uniform mat4 viewToWorld, sunMatrix;
uniform vec4 sun; // direction in view space, w: shafts on
uniform vec2 gunTan; // tan(half fov) of the first-person camera, x times aspect
uniform float strength, contact, side, ahead;
uniform sampler2DShadow sunMap;
vec2 halfTan;
vec3 place( vec2 at, float z ) { return vec3( ( at * 2.0 - 1.0 ) * halfTan * z, - z ); }
vec3 fetch( vec2 at ) { return place( at, metres( textureLod( depthMap, at, 0.0 ).x ) ); }
/** Centre of the full-size texel at a place. Positions taken between texels tilt the normals and draw bands. */
vec2 centre( vec2 at ) { return ( floor( at / texel ) + 0.5 ) * texel; }
void main() {
  vec2 here = centre( uv + 0.25 * texel );
  float depth = textureLod( depthMap, here, 0.0 ).x;
  float z = metres( depth );
  bool gun = depth < GUN;
  halfTan = gun ? gunTan : lens.zw;
  // Ordered 4 x 4 pattern. The blur pass averages exactly one tile, which removes it completely.
  ivec2 q = ivec2( gl_FragCoord.xy ) & 3;
  int b = ( ( q.x ^ q.y ) & 1 ) << 3 | ( q.y & 1 ) << 2 | ( ( ( q.x ^ q.y ) >> 1 ) & 1 ) << 1 | ( q.y >> 1 );
  float grain = ( float( b ) + 0.5 ) / 16.0;
  float open = 1.0;
  vec3 p = place( here, z );
  if ( strength > 0.0 && depth < 1.0 && z < 70.0 ) {
    // Normal from the nearer neighbour on each axis, which keeps silhouettes clean.
    vec3 r = fetch( here + vec2( texel.x, 0.0 ) ) - p, l = p - fetch( here - vec2( texel.x, 0.0 ) );
    vec3 u = fetch( here + vec2( 0.0, texel.y ) ) - p, d = p - fetch( here - vec2( 0.0, texel.y ) );
    vec3 n = normalize( cross( abs( r.z ) < abs( l.z ) ? r : l, abs( u.z ) < abs( d.z ) ? u : d ) );
    p += n * z * 0.002;
    // The gun and the hands get their own small radius, for the contact between fingers, grip and rails.
    // Reuse the eight depth samples for a wider ambient falloff while keeping the inner taps near the contact.
    float reach = gun ? 0.055 : mix( 0.75, 1.25, contact );
    float bias = gun ? 0.0015 + 0.004 * z : ( 0.015 + 0.0015 * z ) * ( 1.0 - 0.38 * contact );
    float inner = gun ? 0.04 : mix( 0.04, 0.018, contact );
    vec2 size = clamp( reach / ( z * halfTan * 2.0 ), vec2( 0.004 ), vec2( 0.16 ) );
    float sum = 0.0;
    for ( int i = 0; i < 8; i ++ ) {
      float k = ( float( i ) + grain ) / 8.0;
      float a = float( i ) * 2.399963 + grain * 6.2831853;
      vec2 at = centre( here + vec2( cos( a ), sin( a ) ) * size * ( inner + ( 1.0 - inner ) * k * k ) );
      if ( at.x < 0.0 || at.y < 0.0 || at.x > 1.0 || at.y > 1.0 ) continue; // Nothing is known outside the picture.
      float other = textureLod( depthMap, at, 0.0 ).x;
      if ( ( other < GUN ) != gun ) continue;
      vec3 v = place( at, metres( other ) ) - p;
      float dd = dot( v, v );
      sum += max( dot( v, n ) - bias, 0.0 ) / sqrt( dd + ( gun ? 1e-6 : 1e-4 ) ) * clamp( 1.4 - 1.4 * dd / ( reach * reach ), 0.0, 1.0 ) * ( 0.7 + 0.6 * k );
    }
    open = clamp( 1.0 - sum * 0.125 * 2.7, 0.0, 1.0 );
    open = mix( 1.0, open * open * ( 1.5 - 0.5 * open ), strength * smoothstep( 70.0, 40.0, z ) );
  }
  float shaft = 0.0;
  if ( sun.w > 0.0 ) {
    float range = min( z, 34.0 );
    vec3 ray = vec3( ( uv * 2.0 - 1.0 ) * lens.zw, -1.0 );
    float len = length( ray );
    float toward = max( dot( ray / len, sun.xyz ), 0.0 );
    vec4 from = sunMatrix * vec4( viewToWorld[ 3 ].xyz, 1.0 );
    vec4 to = sunMatrix * ( viewToWorld * vec4( ray * range, 1.0 ) );
    for ( int i = 0; i < 7; i ++ ) {
      vec3 c = mix( from.xyz, to.xyz, ( float( i ) + grain ) / 7.0 );
      shaft += texture( sunMap, c );
    }
    // Forward scattering lobe plus a constant part, times optical depth.
    shaft *= 0.142857 * ( 1.0 - exp( - range * len * 0.018 ) ) * ( side + ahead * pow( toward, 6.0 ) );
  }
  color = vec4( open, shaft, z, 1.0 );
}`;

/**
 * Depth of field of the gun at half size. Finds the blurred parts around a pixel, spreads them over their own
 * discs and stores colour times coverage, so that the layer fades out softly over the hands and the world.
 */
const NEAR = /* glsl */`
${DEPTH}
uniform sampler2D scene;
uniform vec2 size;
float disc( vec2 at ) { float d = textureLod( depthMap, at, 0.0 ).x; return d < GUN ? blurDisc( metres( d ) ) : 0.0; }
vec2 turn( int i ) { float a = float( i ) * 2.399963; return vec2( cos( a ), sin( a ) ); }
void main() {
  vec2 unit = size.y / 1080.0 / size;
  float own = disc( uv ), most = own, widest = focus.x * 15.0;
  for ( int i = 0; i < 12; i ++ ) most = max( most, disc( uv + turn( i ) * sqrt( ( float( i ) + 0.7 ) / 12.0 ) * widest * unit ) );
  color = vec4( 0.0 );
  if ( most < 0.6 ) return;
  vec3 front = textureLod( scene, uv, 0.0 ).rgb * step( 0.6, own ), back = vec3( 0.0 ); float hits = step( 0.6, own ), discs = own * hits, behind = 0.0;
  for ( int i = 0; i < 28; i ++ ) {
    float r = sqrt( ( float( i ) + 0.5 ) / 28.0 ) * most;
    vec2 at = uv + turn( i ) * r * unit; float d = disc( at ); vec3 c = min( textureLod( scene, at, 0.0 ).rgb, vec3( 40.0 ) );
    float w = clamp( d - r + 1.0, 0.0, 1.0 ) * step( 0.6, d ), b = 1.0 - smoothstep( 0.6, 2.0, d );
    front += c * w; hits += w; discs += d * w; back += c * b; behind += b;
  }
  if ( hits < 0.01 ) return;
  float mean = min( discs / hits / most, 1.0 ), cover = clamp( hits / ( 28.0 * mean * mean + 1.0 ) * 1.05, 0.0, 1.0 );
  vec3 c = front / hits;
  // Inside the silhouette the background would show through the soft edge. Fill it from outside.
  if ( own > 0.6 ) { c = mix( behind > 0.5 ? back / behind : c, c, cover ); cover = 1.0; }
  color = vec4( c * cover, cover );
}`;

/** Tent filter that joins the samples of the pass before into a smooth layer. */
const TENT = /* glsl */`
uniform sampler2D map;
void main() {
  vec2 t = 0.75 / vec2( textureSize( map, 0 ) );
  color = 0.25 * ( textureLod( map, uv + t, 0.0 ) + textureLod( map, uv - t, 0.0 ) + textureLod( map, uv + vec2( t.x, - t.y ), 0.0 ) + textureLod( map, uv + vec2( - t.x, t.y ), 0.0 ) );
}`;

const SMOOTH = /* glsl */`
uniform sampler2D map;
void main() {
  ivec2 at = ivec2( gl_FragCoord.xy );
  ivec2 last = textureSize( map, 0 ) - 1;
  float z = texelFetch( map, at, 0 ).z;
  vec3 sum = vec3( 0.0 );
  // The noise repeats every 4 x 4 pixels, so a box of that size removes it.
  for ( int y = -2; y < 2; y ++ ) for ( int x = -2; x < 2; x ++ ) {
    vec3 s = texelFetch( map, clamp( at + ivec2( x, y ), ivec2( 0 ), last ), 0 ).xyz;
    float w = exp( - abs( s.z - z ) / ( 0.04 * z + 0.02 ) ) + 1e-4;
    sum += vec3( s.xy, 1.0 ) * w;
  }
  color = vec4( sum.xy / sum.z, z, 1.0 );
}`;

const DOWN = /* glsl */`
uniform sampler2D map;
uniform vec2 texel;
uniform bool first;
vec3 tap( float x, float y ) { return min( textureLod( map, uv + vec2( x, y ) * texel, 0.0 ).rgb, vec3( 400.0 ) ); }
float calm( vec3 c ) { return first ? 1.0 / ( 1.0 + max( c.r, max( c.g, c.b ) ) * 0.35 ) : 1.0; }
void main() {
  // 13 taps in five overlapping boxes. The first level weights by brightness, so sparks do not flicker.
  vec3 a = tap( -2.0, 2.0 ), b = tap( 0.0, 2.0 ), c = tap( 2.0, 2.0 ), d = tap( -2.0, 0.0 ), e = tap( 0.0, 0.0 ), f = tap( 2.0, 0.0 );
  vec3 g = tap( -2.0, -2.0 ), h = tap( 0.0, -2.0 ), i = tap( 2.0, -2.0 ), j = tap( -1.0, 1.0 ), k = tap( 1.0, 1.0 ), l = tap( -1.0, -1.0 ), m = tap( 1.0, -1.0 );
  vec3 b0 = ( j + k + l + m ) * 0.25, b1 = ( a + b + d + e ) * 0.25, b2 = ( b + c + e + f ) * 0.25, b3 = ( d + e + g + h ) * 0.25, b4 = ( e + f + h + i ) * 0.25;
  float w0 = 0.5 * calm( b0 ), w1 = 0.125 * calm( b1 ), w2 = 0.125 * calm( b2 ), w3 = 0.125 * calm( b3 ), w4 = 0.125 * calm( b4 );
  color = vec4( ( b0 * w0 + b1 * w1 + b2 * w2 + b3 * w3 + b4 * w4 ) / ( w0 + w1 + w2 + w3 + w4 ), 1.0 );
}`;

const UP = /* glsl */`
uniform sampler2D map, below;
uniform vec2 texel;
uniform float spread;
void main() {
  vec3 sum = textureLod( below, uv, 0.0 ).rgb * 4.0;
  sum += ( textureLod( below, uv + vec2( texel.x, 0.0 ), 0.0 ).rgb + textureLod( below, uv - vec2( texel.x, 0.0 ), 0.0 ).rgb + textureLod( below, uv + vec2( 0.0, texel.y ), 0.0 ).rgb + textureLod( below, uv - vec2( 0.0, texel.y ), 0.0 ).rgb ) * 2.0;
  sum += textureLod( below, uv + texel, 0.0 ).rgb + textureLod( below, uv - texel, 0.0 ).rgb + textureLod( below, uv + vec2( texel.x, - texel.y ), 0.0 ).rgb + textureLod( below, uv + vec2( - texel.x, texel.y ), 0.0 ).rgb;
  color = vec4( mix( textureLod( map, uv, 0.0 ).rgb, sum / 16.0, spread ), 1.0 );
}`;

const METER = /* glsl */`
uniform sampler2D map, before;
uniform float rate, key, bias;
void main() {
  float sum = 0.0, weight = 0.0;
  for ( int y = 0; y < 8; y ++ ) for ( int x = 0; x < 12; x ++ ) {
    vec2 at = ( vec2( x, y ) + 0.5 ) / vec2( 12.0, 8.0 );
    vec2 c = at - vec2( 0.5, 0.45 );
    float w = exp( - dot( c, c ) * 5.0 );
    float l = dot( textureLod( map, at, 0.0 ).rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
    sum += log2( clamp( l, 0.004, 6.0 ) ) * w; weight += w;
  }
  // Half of the difference is corrected, so interiors stay darker than the yard.
  float target = clamp( key * exp2( -0.5 * ( sum / weight - log2( 0.5 ) ) ), 0.55, 2.6 );
  float last = texelFetch( before, ivec2( 0 ), 0 ).r;
  color = vec4( last > 0.0 && rate < 1.0 ? mix( last, target, target < last ? rate * 1.8 : rate ) : target );
}`;

const COMPOSITE_VERTEX = /* glsl */`
in vec3 position;
out vec2 uv;
flat out float exposure;
uniform sampler2D meter;
void main() { uv = position.xy * 0.5 + 0.5; exposure = texelFetch( meter, ivec2( 0 ), 0 ).r; gl_Position = vec4( position.xy, 0.0, 1.0 ); }`;

const COMPOSITE = /* glsl */`
flat in float exposure;
${DEPTH}
uniform sampler2D scene, halfScene, bloom, extra, dirt, near;
uniform vec2 size;
uniform vec4 use; // occlusion or shafts, bloom, motion blur, depth of field
uniform vec3 sunColor;
uniform mat4 reproject;
uniform float still; // metres from the camera within which nothing is blurred by motion
uniform vec4 pulse; // flash, damage, blur, desaturate

/** Fitted ACES curve (Stephen Hill), after the usual change of primaries. */
vec3 curve( vec3 c ) {
  c = mat3( 0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777 ) * c;
  c = ( c * ( c + 0.0245786 ) - 0.000090537 ) / ( c * ( 0.983729 * c + 0.4329510 ) + 0.238081 );
  return clamp( mat3( 1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602 ) * c, 0.0, 1.0 );
}

vec3 grade( vec3 c ) {
  float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
  c = mix( vec3( l ), c, 1.10 );
  // Teal-grey shadows against warm highlights, then a small lift: haze never leaves true black.
  float dark = 1.0 - smoothstep( 0.0, 0.42, l );
  float light = smoothstep( 0.35, 0.95, l );
  c *= mix( vec3( 1.0 ), vec3( 0.93, 1.0, 1.08 ), dark );
  c *= mix( vec3( 1.0 ), vec3( 1.03, 1.0, 0.95 ), light );
  // Contrast around middle grey, in display space.
  vec3 s = c * c * ( 3.0 - 2.0 * c );
  c = mix( c, s, 0.34 );
  return c * 0.985 + vec3( 0.009, 0.011, 0.013 );
}

void main() {
  float depth = textureLod( depthMap, uv, 0.0 ).x;
  vec3 c = textureLod( scene, uv, 0.0 ).rgb;
    bool gun = depth < GUN;

  if ( use.z > 0.0 && ! gun && metres( depth ) > still ) {
    vec4 was = reproject * vec4( uv * 2.0 - 1.0, worldDepth( depth ) * 2.0 - 1.0, 1.0 );
    vec2 path = ( uv - ( was.xy / was.w * 0.5 + 0.5 ) ) * use.z;
    float pixels = length( path * size );
    if ( pixels > 1.0 ) {
      path *= min( 1.0, 0.028 * size.x / pixels );
      float weight = 1.0;
      for ( int i = 0; i < 7; i ++ ) {
        vec2 at = uv + path * ( ( float( i ) + noise( gl_FragCoord.xy ) ) / 7.0 - 0.5 );
        float there = textureLod( depthMap, at, 0.0 ).x;
        if ( there < GUN || metres( there ) < still ) continue;
        c += textureLod( scene, at, 0.0 ).rgb; weight += 1.0;
      }
      c /= weight;
    }
  }

  if ( use.w > 0.0 ) { // The blurred near parts of the gun lie over everything as a soft layer of their own.
    vec4 soft = textureLod( near, uv, 0.0 );
    float own = gun ? smoothstep( 0.8, 3.0, blurDisc( metres( depth ) ) ) : 0.0;
    c = mix( c, soft.rgb / max( soft.a, 1e-3 ), max( min( soft.a, 1.0 ), own * step( 0.02, soft.a ) ) );
  }
  if ( pulse.z > 0.01 ) { // A blast blurs the whole picture for a moment.
    vec2 r = pulse.z * 9.0 * size.y / 1080.0 / size; vec3 sum = textureLod( halfScene, uv, 0.0 ).rgb;
    for ( int i = 0; i < 12; i ++ ) sum += textureLod( halfScene, uv + vec2( cos( float( i ) * 2.399963 ), sin( float( i ) * 2.399963 ) ) * sqrt( ( float( i ) + 1.0 ) / 12.0 ) * r, 0.0 ).rgb;
    c = mix( c, sum / 13.0, smoothstep( 0.0, 0.12, pulse.z ) );
  }

  if ( use.x > 0.0 ) {
    // Upsample from half size with weights from depth, so silhouettes keep no halo.
    float z = metres( depth );
    vec2 at = gl_FragCoord.xy * 0.5 - 0.5;
    ivec2 base = ivec2( floor( at ) ), last = textureSize( extra, 0 ) - 1;
    vec2 f = at - vec2( base );
    vec3 sum = vec3( 0.0 );
    for ( int i = 0; i < 4; i ++ ) {
      ivec2 o = ivec2( i & 1, i >> 1 );
      vec3 s = texelFetch( extra, clamp( base + o, ivec2( 0 ), last ), 0 ).xyz;
      vec2 b = mix( 1.0 - f, f, vec2( o ) );
      sum += vec3( s.xy, 1.0 ) * ( b.x * b.y + 0.01 ) / ( 0.02 + abs( s.z - z ) / z );
    }
    sum.xy /= sum.z;
    // Occlusion belongs to ambient light, so it fades on brightly lit surfaces.
    float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
    c *= mix( sum.x, 1.0, 0.6 * smoothstep( 0.5, 2.4, l ) );
    c += sunColor * sum.y;
  }

  if ( use.y > 0.0 ) {
    vec3 glow = textureLod( bloom, uv, 0.0 ).rgb;
    float strong = max( glow.r, max( glow.g, glow.b ) );
    // A thin veil everywhere, and much more around things brighter than sunlit walls.
    vec3 excess = glow * smoothstep( 1.8, 9.0, strong );
    c = mix( c, glow, 0.035 ) + excess * ( 0.09 + 0.35 * textureLod( dirt, uv, 0.0 ).r );
  }

  // White balance slightly toward the sun: sunlight reads as amber and shade as cool, not blue.
  c *= vec3( 1.0, 1.0, 1.03 ) * exposure * ( 1.0 + pulse.x * 3.0 );
  c = pow( curve( c ), vec3( 1.0 / 2.2 ) );
  c = grade( c );
  c = mix( c, vec3( 1.0, 0.97, 0.92 ), clamp( pulse.x * 0.75, 0.0, 1.0 ) );
  float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
  c = mix( c, vec3( l ) * vec3( 1.02, 0.99, 0.98 ), clamp( pulse.w, 0.0, 1.0 ) * 0.85 );
  color = vec4( c, 1.0 );
}`;

const FINISH = /* glsl */`
uniform sampler2D map;
uniform vec2 texel;
uniform vec2 screen;
uniform float time, sharpness, fringe, damage;
uniform bool fxaa;
float luma( vec3 c ) { return dot( c, vec3( 0.299, 0.587, 0.114 ) ); }
vec3 tap( vec2 at ) { return textureLod( map, at, 0.0 ).rgb; }

/** Short form of FXAA: blend along the edge direction. For presets without SMAA. */
vec3 smoothEdges( vec2 at ) {
  float nw = luma( tap( at + vec2( -0.5, 0.5 ) * texel ) ), ne = luma( tap( at + vec2( 0.5, 0.5 ) * texel ) );
  float sw = luma( tap( at + vec2( -0.5, -0.5 ) * texel ) ), se = luma( tap( at + vec2( 0.5, -0.5 ) * texel ) );
  vec3 centre = tap( at );
  float m = luma( centre ), low = min( m, min( min( nw, ne ), min( sw, se ) ) ), high = max( m, max( max( nw, ne ), max( sw, se ) ) );
  if ( high - low < max( 0.04, high * 0.10 ) ) return centre;
  vec2 dir = vec2( ( sw + se ) - ( nw + ne ), ( nw + sw ) - ( ne + se ) );
  float shrink = 1.0 / ( min( abs( dir.x ), abs( dir.y ) ) + max( ( nw + ne + sw + se ) * 0.03, 0.008 ) );
  dir = clamp( dir * shrink, -8.0, 8.0 ) * texel;
  vec3 a = 0.5 * ( tap( at + dir * -0.1667 ) + tap( at + dir * 0.1667 ) );
  vec3 b = a * 0.5 + 0.25 * ( tap( at - dir * 0.5 ) + tap( at + dir * 0.5 ) );
  float l = luma( b );
  return l < low || l > high ? a : b;
}

void main() {
  vec2 c = uv - 0.5;
  float edge = dot( c, c ) * 2.0; // 0 in the centre, 1 in the corners
  vec3 col = fxaa ? smoothEdges( uv ) : tap( uv );
  // Contrast-adaptive sharpening: weak where the neighbourhood already has contrast.
  vec3 n = tap( uv + vec2( 0.0, texel.y ) ), s = tap( uv - vec2( 0.0, texel.y ) ), e = tap( uv + vec2( texel.x, 0.0 ) ), w = tap( uv - vec2( texel.x, 0.0 ) );
  vec3 low = min( col, min( min( n, s ), min( e, w ) ) ), high = max( col, max( max( n, s ), max( e, w ) ) );
  // A subpixel cable can still break into isolated dots after SMAA. Look
  // along the edge only at bright or dark outliers, preserving texture detail.
  if ( !fxaa ) {
    vec3 mean = 0.25 * ( n + s + e + w );
    float impulse = smoothstep( 0.065, 0.29, abs( luma( col - mean ) ) ) * smoothstep( 0.12, 0.36, luma( high - low ) );
    if ( impulse > 0.01 ) col = mix( col, mix( smoothEdges( uv ), mean, 0.27 ), impulse * 0.65 );
  }
  vec3 amount = sqrt( clamp( min( low, 1.0 - high ) / max( high, 1e-3 ), 0.0, 1.0 ) ) * - sharpness;
  // Never past the brightest and darkest neighbour: that would outline silhouettes with bright dots.
  col = clamp( ( col + ( n + s + e + w ) * amount ) / ( 1.0 + 4.0 * amount ), low, high );
  if ( fringe > 0.0 && edge > 0.12 ) {
    vec2 shift = c * ( edge - 0.12 ) * fringe;
    float g = col.g;
    vec3 centre = tap( uv );
    col.r += tap( uv + shift ).r - centre.r; col.b += tap( uv - shift ).b - centre.b;
  }
  col *= 1.0 - 0.24 * smoothstep( 0.18, 1.05, edge );
  if ( damage > 0.0 ) {
    float ring = smoothstep( 0.16, 0.95, edge * ( 1.0 + 0.4 * damage ) );
    col = mix( col, vec3( luma( col ) * 0.55 + 0.05, 0.012, 0.010 ), ring * clamp( damage, 0.0, 1.0 ) * 0.8 );
  }
  // Film grain, strongest in the middle tones. It also hides banding in the sky.
  vec2 seed = gl_FragCoord.xy + fract( time * vec2( 7.13, 3.71 ) ) * 331.0;
  float grain = fract( sin( dot( seed, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ) + fract( sin( dot( seed, vec2( 39.346, 11.135 ) ) ) * 24634.6345 ) - 1.0;
  float l = luma( col );
  col += grain * ( 0.003 + 0.011 * sqrt( l ) * ( 1.0 - l ) );
  color = vec4( col, 1.0 );
}`;

const DIRT = /* glsl */`
float hash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
void main() {
  // Soft round specks of many sizes with a few smears, stronger toward the edges of the glass.
  float sum = 0.0;
  vec2 p = uv * vec2( 16.0, 9.0 );
  for ( int o = 0; o < 4; o ++ ) {
    float scale = exp2( float( o ) ) * 0.55;
    vec2 q = p * scale + float( o ) * 17.3;
    vec2 cell = floor( q );
    for ( int y = -1; y <= 1; y ++ ) for ( int x = -1; x <= 1; x ++ ) {
      vec2 id = cell + vec2( x, y );
      float r = 0.10 + 0.38 * hash( id + 3.1 );
      float d = length( q - id - vec2( hash( id ), hash( id + 7.7 ) ) );
      sum += smoothstep( r, r * 0.72, d ) * step( 0.62, hash( id + 1.9 ) ) * ( 0.10 + 0.25 * hash( id + 5.3 ) );
    }
  }
  float smear = 0.5 + 0.5 * sin( dot( uv, vec2( 23.0, 61.0 ) ) + 4.0 * sin( uv.x * 9.0 ) + 3.0 * sin( uv.y * 13.0 ) );
  color = vec4( ( sum + 0.16 * smear * smear ) * ( 0.35 + 1.3 * dot( uv - 0.5, uv - 0.5 ) * 2.0 ) );
}`;

export class PostChain {
  constructor(renderer) {
    this.renderer = renderer;
    const white = new THREE.DataTexture(new Uint8Array([255, 0, 0, 255]), 1, 1); white.needsUpdate = true;
    this.lens = new THREE.Vector4(); this.gunLens = new THREE.Vector2();
    this.focus = new THREE.Vector2(0, 20);
    const depth = { depthMap: null, lens: this.lens, gunLens: this.gunLens, focus: this.focus };
    this.occlusion = new Pass(OCCLUSION, { ...depth, texel: new THREE.Vector2(), viewToWorld: new THREE.Matrix4(), sunMatrix: null, sun: new THREE.Vector4(), strength: 1, contact: 0, side: 0.02, ahead: 0.9, sunMap: null, gunTan: new THREE.Vector2() });
    this.occlusion.u.sunMatrix.value = shared.ironStaticMatrix.value;
    this.smooth = new Pass(SMOOTH, { map: null });
    this.near = new Pass(NEAR, { ...depth, scene: null, size: new THREE.Vector2() });
    this.tent = new Pass(TENT, { map: null });
    this.down = new Pass(DOWN, { map: null, texel: new THREE.Vector2(), first: false });
    this.up = new Pass(UP, { map: null, below: null, texel: new THREE.Vector2(), spread: 0.6 });
    this.meter = new Pass(METER, { map: null, before: null, rate: 1, key: 1, bias: 0 });
    this.composite = new Pass(COMPOSITE, {
      ...depth, scene: null, halfScene: null, bloom: null, extra: white, dirt: null, meter: null, size: new THREE.Vector2(), use: new THREE.Vector4(),
      sunColor: new THREE.Vector3(...SUN_TINT).multiplyScalar(SUN_INTENSITY * 0.15), reproject: new THREE.Matrix4(), still: 0, pulse: new THREE.Vector4(), near: null,
    }, { vertex: COMPOSITE_VERTEX });
    this.finish = new Pass(FINISH, { map: null, texel: new THREE.Vector2(), screen: new THREE.Vector2(), time: 0, sharpness: 0.10, fringe: 0.0011, damage: 0, fxaa: false });
    this.smaa = new SMAAPass();
    // Edges and blend weights need 8 bits only.
    this.smaa._edgesRT.texture.type = this.smaa._weightsRT.texture.type = THREE.UnsignedByteType;
    this.smaa.renderToScreen = false; this.smaa.clear = true;
    this.meters = [0, 1].map(() => colorTarget(1, 1, { filter: THREE.NearestFilter }));
    this.exposureKey = 1;
    this.snap = 3; // Frames that jump straight to the target exposure.
    this.makeDirt();
  }

  /** The SMAA look-up textures decode asynchronously. Wait, so that the first frame is right. */
  async ready() {
    await Promise.all([this.smaa._areaTexture.image, this.smaa._searchTexture.image].map((image) => image.decode()));
    this.smaa._areaTexture.needsUpdate = this.smaa._searchTexture.needsUpdate = true;
  }

  makeDirt() {
    this.dirt ??= colorTarget(640, 360, { format: THREE.RedFormat, type: THREE.UnsignedByteType });
    const pass = new Pass(DIRT);
    pass.render(this.renderer, this.dirt);
    pass.material.dispose();
    this.composite.u.dirt.value = this.dirt.texture;
  }

  /** Allocate the targets for a render size. `samples` per pixel keep rails, trusses and wires whole. */
  setSize(width, height, samples = 0) {
    if (this.width === width && this.height === height && this.scene.samples === samples) return;
    this.width = width; this.height = height;
    for (const target of this.targets ?? []) target.dispose();
    const half = [Math.max(1, width >> 1), Math.max(1, height >> 1)];
    const depthTexture = new THREE.DepthTexture(width, height, THREE.FloatType);
    this.scene = new THREE.WebGLRenderTarget(width, height, { ...HDR, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthTexture, samples });
    // With separate MSAA renderbuffers the resolved depth is idle until the gun has drawn.
    // Single-sample and render-to-texture paths must not sample an active attachment.
    const separate = samples > 0 && !this.renderer.extensions.has('WEBGL_multisampled_render_to_texture');
    this.depthCopy = separate ? this.scene : new THREE.WebGLRenderTarget(width, height, {
      format: THREE.RedFormat, depthTexture: new THREE.DepthTexture(width, height, THREE.FloatType),
    });
    this.extra = [colorTarget(...half), colorTarget(...half, { filter: THREE.NearestFilter })];
    this.mips = []; this.ups = [];
    for (let i = 0; i < BLOOM_LEVELS; i += 1) {
      const w = Math.max(2, width >> (i + 1)), h = Math.max(2, height >> (i + 1));
      this.mips.push(colorTarget(w, h, HDR));
      if (i > 0 && i < BLOOM_LEVELS - 1) this.ups[i] = (colorTarget(w, h, HDR));
    }
    // SMOOTH has consumed the first half-size image (via texelFetch) before aim blur starts.
    this.soft = [this.extra[0], colorTarget(...half)];
    // SMAA's last pass reads just weights and the input. Reuse its byte RGBA edge target.
    this.smaa.setSize(width, height);
    this.display = [colorTarget(width, height, { type: THREE.UnsignedByteType }), this.smaa._edgesRT];
    this.targets = [...new Set([this.scene, this.depthCopy, ...this.extra, ...this.soft, ...this.mips,
      ...this.ups.filter(Boolean), ...this.display, this.smaa._weightsRT])];
    this.occlusion.u.texel.value.set(1 / width, 1 / height);
    this.composite.u.size.value.set(width, height);
    this.finish.u.texel.value.set(1 / width, 1 / height);
    this.near.u.size.value.set(width, height); this.near.u.scene.value = this.scene.texture;
    this.composite.u.near.value = this.soft[1].texture;
    for (const pass of [this.occlusion, this.composite, this.near]) pass.u.depthMap.value = depthTexture;
    this.composite.u.scene.value = this.scene.texture;
    this.composite.u.halfScene.value = this.mips[0].texture;
    this.composite.u.bloom.value = this.ups[1].texture;
    this.composite.u.extra.value = this.extra[1].texture;
    this.snap = Math.max(this.snap, 1);
  }

  /**
   * Turn the HDR scene into the picture on the canvas.
   * @param {object} frame {options, camera, viewCamera, sunInView, sunMap, reproject, dt, time, mark}
   */
  draw(frame) {
    const { renderer } = this;
    const { options, camera, viewCamera, mark } = frame;
    const halfTan = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / camera.zoom;
    this.lens.set(camera.near, camera.far, halfTan * camera.aspect, halfTan);
    this.gunLens.set(viewCamera.near, viewCamera.far);

    const extra = options.ao || options.volumetrics;
    if (extra) {
      const { u } = this.occlusion;
      u.strength.value = options.ao ? 1 : 0;
      // Match the smoothed doorway transition. Protect visibility in the hall and under the dusk work lights.
      const indoors = THREE.MathUtils.smoothstep(shared.ironFog.value[3], FOG.near, FOG.indoors);
      u.contact.value = shared.ironDetail.value[0] * (1 - 0.85 * indoors) * (1 - 0.8 * shared.ironFog.value[2]);
      u.sun.value.set(frame.sunInView.x, frame.sunInView.y, frame.sunInView.z, options.volumetrics ? 1 : 0);
      // Indoors the beams stand out against dark walls from every side. Outdoors that would only be a veil.
      u.side.value += (0.008 + 0.15 * (1 - Math.min(1, frame.openness * 2)) - u.side.value) * (this.snap > 0 ? 1 : Math.min(1, frame.dt * 2));
      // Toward the sun a hall would drown in its own beams, so they are weaker there.
      u.ahead.value = THREE.MathUtils.lerp(0.28, 0.30, THREE.MathUtils.clamp((u.side.value - 0.008) / 0.15, 0, 1));
      const gunTan = Math.tan(THREE.MathUtils.degToRad(viewCamera.fov) / 2) / viewCamera.zoom;
      u.gunTan.value.set(gunTan * viewCamera.aspect, gunTan);
      u.sunMap.value = frame.sunMap; u.viewToWorld.value.copy(camera.matrixWorld);
      this.occlusion.render(renderer, this.extra[0]); mark('occlusion');
      this.smooth.u.map.value = this.extra[0].texture;
      this.smooth.render(renderer, this.extra[1]); mark('smooth');
    }

    let source = this.scene;
    for (let i = 0; i < BLOOM_LEVELS; i += 1) {
      const { u } = this.down;
      u.map.value = source.texture; u.texel.value.set(1 / source.width, 1 / source.height); u.first.value = i === 0;
      this.down.render(renderer, this.mips[i]);
      source = this.mips[i];
      if (i === 0 && !options.bloom) { u.first.value = false; } // The meter and the blur still need the chain.
    }
    if (options.bloom) for (let i = BLOOM_LEVELS - 2; i >= 1; i -= 1) {
      const { u } = this.up;
      u.map.value = this.mips[i].texture; u.below.value = source.texture; u.texel.value.set(1 / source.width, 1 / source.height);
      this.up.render(renderer, this.ups[i]);
      source = this.ups[i];
    }
    mark('bloom');

    const [before, now] = this.meters;
    this.meter.u.map.value = this.mips[4].texture; this.meter.u.before.value = before.texture;
    this.meter.u.key.value = this.exposureKey;
    this.meter.u.rate.value = this.snap > 0 ? 1 : 1 - Math.exp(-frame.dt * 1.1);
    this.snap = Math.max(0, this.snap - 1);
    this.meter.render(renderer, now);
    this.meters.reverse();

    const aiming = this.focus.x > 0.01;
    if (aiming) {
      this.near.render(renderer, this.soft[0]);
      this.tent.u.map.value = this.soft[0].texture; this.tent.render(renderer, this.soft[1]); mark('focus');
    }

    const { u } = this.composite;
    u.meter.value = now.texture;
    u.use.value.set(extra ? 1 : 0, options.bloom ? 1 : 0, frame.blurAmount, aiming ? 1 : 0);
    u.reproject.value.copy(frame.reproject);
    u.still.value = frame.still ?? 0;
    this.composite.render(renderer, this.display[0]); mark('composite');

    let result = this.display[0];
    if (options.smaa) { this.smaa.render(renderer, this.display[1], this.display[0]); result = this.display[1]; mark('smaa'); }
    const f = this.finish.u;
    f.map.value = result.texture; f.fxaa.value = !options.smaa; f.time.value = frame.time % 10; f.damage.value = u.pulse.value.y;
    this.finish.render(renderer, null); mark('finish');
  }
}
