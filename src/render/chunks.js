/**
 * Global shader changes. They are written into three's shader chunks before any material compiles,
 * so every built-in material of every system gets them without extra work:
 *
 * - The first directional light (the sun) reads two shadow maps: a sharp one of the static level that
 *   is drawn once, and a small one of the moving objects that is drawn each frame. A small map of the
 *   nearest blockers, made from the static map, sets the width of the filter (contact hardening).
 * - Ambient light comes from the sky environment times a sky-visibility probe grid plus bounced light.
 *   Meshes with a baked lightmap use the lightmap for diffuse light instead, and the grid only darkens
 *   their reflections.
 * - Fog falls off with height and takes the colour of the sun when you look toward it.
 * - Point lights without power skip their whole evaluation.
 *
 * All of this works in the space of the camera, so the first-person scene uses the same code.
 */
import * as THREE from 'three';

const mat = () => new Float32Array(16);

/**
 * Uniform values. `UniformsUtils.clone` copies typed arrays by reference, so one write here reaches
 * every material. Textures need a `clone` that returns the same object, see `shareTexture`.
 */
export const shared = {
  ironViewToWorld: { value: mat() },
  ironStaticMatrix: { value: mat() },
  ironDynamicMatrix: { value: mat() },
  /** xy: metres to coordinates of the static map, z: metres to depth, w: number of taps. */
  ironShadow: { value: new Float32Array(4) },
  /** Smallest and largest radius of the filter of the static map in metres. */
  ironSoft: { value: new Float32Array(2) },
  /** x: switch, zw: valid range in x of the shared atlas. */
  ironDynamic: { value: new Float32Array(4) },
  ironSun: { value: new Float32Array(4) }, // World direction to the sun, w: 1 when the maps are valid.
  ironProbeMin: { value: new Float32Array(4) }, // xyz: corner, w: 1 when the grid is valid.
  ironProbeSize: { value: new Float32Array(4) }, // xyz: extent, w: rows of the grid along y.
  ironFog: { value: new Float32Array(4) }, // density, 1 / height, unused, metres without haze in front of the eye
  ironFogColor: { value: new Float32Array(3) },
  ironFogSun: { value: new Float32Array(3) },
};

/** Make a texture survive `UniformsUtils.clone`, so that all materials share one GPU object. */
export function shareTexture(texture) {
  texture.clone = () => texture;
  return texture;
}

const COMMON = /* glsl */`
#ifndef IRON_COMMON
#define IRON_COMMON
uniform mat4 ironViewToWorld;
uniform vec4 ironSun;
uniform vec4 ironFog;
uniform vec3 ironFogColor;
uniform vec3 ironFogSun;
/** Haze between the camera and a point: rgb is its colour, a is its opacity. */
vec4 ironHaze( vec3 camera, vec3 ray ) {
  float range = length( ray );
  vec3 dir = ray / max( range, 1e-3 );
  float k = ironFog.y;
  float rise = ray.y * k;
  float start = exp( - max( camera.y, 0.0 ) * k );
  // Integral of exp(-k y) along the ray, with a safe value for level rays.
  float mean = abs( rise ) > 1e-3 ? ( 1.0 - exp( - clamp( rise, -8.0, 30.0 ) ) ) / rise : 1.0;
  float tau = ironFog.x * start * mean * max( range - ironFog.w, 0.0 );
  float toward = max( dot( dir, ironSun.xyz ), 0.0 );
  float glow = 0.25 * toward * toward + 0.75 * pow( toward, 10.0 );
  return vec4( ironFogColor + ironFogSun * glow, 1.0 - exp( - tau ) );
}
#endif
`;

const LIGHTS = /* glsl */`
#ifndef IRON_LIGHTS
#define IRON_LIGHTS
uniform mat4 ironStaticMatrix;
uniform mat4 ironDynamicMatrix;
uniform vec4 ironShadow;
uniform vec4 ironDynamic;
uniform vec4 ironProbeMin;
uniform vec4 ironProbeSize;
uniform vec2 ironSoft;
uniform highp sampler2D ironBlockers;
uniform highp sampler2DShadow ironStaticMap;
uniform highp sampler2DShadow ironDynamicMap;
uniform highp sampler3D ironProbes;

/** Fixed directions of a Vogel disc. Without per-pixel noise the edges stay smooth and still, and the taps share cache lines. */
const vec2 IRON_DISK[ 12 ] = vec2[ 12 ]( vec2( 1.0, 0.0 ), vec2( -0.7374, 0.6755 ), vec2( 0.0874, -0.9962 ), vec2( 0.6085, 0.7936 ), vec2( -0.9847, -0.1742 ), vec2( 0.8438, -0.5367 ),
  vec2( -0.2597, 0.9657 ), vec2( -0.4609, -0.8875 ), vec2( 0.9394, 0.3428 ), vec2( -0.9245, 0.3812 ), vec2( 0.4240, -0.9057 ), vec2( 0.2992, 0.9542 ) );

/** Share of sunlight that reaches a point. */
float ironSunShadow( vec3 position, vec3 normal ) {
  if ( ironSun.w < 0.5 ) return 1.0;
  float facing = clamp( dot( normal, ironSun.xyz ), 0.0, 1.0 ), slope = sqrt( 1.0 - facing * facing );
  vec3 p = position + normal * ( 0.008 + 0.03 * slope );
  float lit = 1.0;
  vec3 c = ( ironStaticMatrix * vec4( p, 1.0 ) ).xyz;
  if ( all( greaterThan( c, vec3( 0.0 ) ) ) && all( lessThan( c, vec3( 1.0 ) ) ) ) {
    // Metres from the nearest thing to the sun above this place down to the surface. The penumbra grows with it, so
    // a shadow is sharp where it touches its object and soft far from it. One smooth look-up instead of a search.
    float gap = max( c.z / ironShadow.z - textureLod( ironBlockers, c.xy, 0.0 ).r, 0.0 );
    float wide = clamp( gap * 0.0062, ironSoft.x, ironSoft.y ); // metres
    vec2 radius = ironShadow.xy * wide;
    // The filter reaches beyond the point, so lift the receiver by what a tilted plane rises over that distance.
    float depth = c.z - ironShadow.z * wide * min( slope / max( facing, 0.2 ), 3.0 );
    int taps = int( ironShadow.w );
    lit = 0.0;
    for ( int i = 0; i < 12; i ++ ) {
      if ( i >= taps ) break;
      lit += texture( ironStaticMap, vec3( c.xy + IRON_DISK[ i ] * sqrt( ( float( i ) + 0.5 ) / ironShadow.w ) * radius, depth ) );
    }
    lit /= ironShadow.w;
  }
  if ( ironDynamic.x > 0.0 && lit > 0.0 ) {
    c = ( ironDynamicMatrix * vec4( p, 1.0 ) ).xyz;
    if ( c.x > ironDynamic.z && c.x < ironDynamic.w && c.y > 0.0 && c.y < 1.0 && c.z < 1.0 ) {
      // Tent filter of 3 x 3 texels from four bilinear taps, placed so that the steps of the map vanish.
      vec2 size = vec2( textureSize( ironDynamicMap, 0 ) ), at = c.xy * size, base = floor( at + 0.5 ), f = at + 0.5 - base;
      vec2 w0 = 3.0 - 2.0 * f, w1 = 1.0 + 2.0 * f;
      vec2 low = ( base - 0.5 + ( 2.0 - f ) / w0 - 1.0 ) / size, high = ( base - 0.5 + f / w1 + 1.0 ) / size;
      low.x = clamp( low.x, ironDynamic.z, ironDynamic.w ); high.x = clamp( high.x, ironDynamic.z, ironDynamic.w );
      float moving = w0.x * w0.y * texture( ironDynamicMap, vec3( low, c.z ) ) + w1.x * w0.y * texture( ironDynamicMap, vec3( high.x, low.y, c.z ) )
        + w0.x * w1.y * texture( ironDynamicMap, vec3( low.x, high.y, c.z ) ) + w1.x * w1.y * texture( ironDynamicMap, vec3( high, c.z ) );
      lit *= moving / 16.0;
    }
  }
  return lit;
}

/** Ambient probe data. a: sky visibility (constant, then slope per axis). b: bounced irradiance. */
struct IronAmbient { vec4 sky; vec3 bounce; };
IronAmbient ironAmbient( vec3 position, vec3 normal ) {
  IronAmbient result = IronAmbient( vec4( 1.0, 0.0, 0.0, 0.0 ), vec3( 0.0 ) );
  if ( ironProbeMin.w < 0.5 ) return result;
  vec3 at = ( position + normal * 0.7 - ironProbeMin.xyz ) / ironProbeSize.xyz;
  if ( any( lessThan( at.xz, vec2( 0.0 ) ) ) || any( greaterThan( at, vec3( 1.0 ) ) ) ) return result;
  // Two grids share the texture along y. The clamp keeps the filter inside each half.
  float margin = 0.5 / ironProbeSize.w;
  at.y = clamp( at.y, margin, 1.0 - margin ) * 0.5;
  result.sky = textureLod( ironProbes, at, 0.0 );
  result.bounce = textureLod( ironProbes, at + vec3( 0.0, 0.5, 0.0 ), 0.0 ).rgb;
  return result;
}
#endif
`;

/** Replace exactly one piece of a chunk, and fail loudly when three has changed under us. */
function patch(name, find, replace) {
  const source = THREE.ShaderChunk[name];
  if (!source.includes(find)) throw new Error(`shader chunk ${name} no longer contains: ${find.slice(0, 60)}`);
  THREE.ShaderChunk[name] = source.replace(find, replace);
}

/**
 * Install the shader changes. Call once, before the first material compiles.
 * @param {{staticMap: THREE.Texture, blockers: THREE.Texture, dynamicMap: THREE.Texture, probes: THREE.Texture}} textures
 */
export function installChunks({ staticMap, blockers, dynamicMap, probes }) {
  const lightUniforms = { ...shared, ironStaticMap: { value: staticMap }, ironBlockers: { value: blockers }, ironDynamicMap: { value: dynamicMap }, ironProbes: { value: probes } };
  Object.assign(THREE.UniformsLib.lights, lightUniforms);
  Object.assign(THREE.UniformsLib.fog, shared);
  for (const [name, shader] of Object.entries(THREE.ShaderLib)) {
    if (['standard', 'physical', 'lambert', 'phong', 'toon'].includes(name)) Object.assign(shader.uniforms, lightUniforms);
    else if ('fogColor' in shader.uniforms) Object.assign(shader.uniforms, shared);
  }

  THREE.ShaderChunk.lights_pars_begin += COMMON + LIGHTS;

  // Sun: our shadow maps replace the built-in ones. Surfaces that face away skip the look-ups.
  patch('lights_fragment_begin', 'getDirectionalLightInfo( directionalLight, directLight );', /* glsl */`
		getDirectionalLightInfo( directionalLight, directLight );
		#if UNROLLED_LOOP_INDEX == 0
		if ( receiveShadow && dot( geometryNormal, directLight.direction ) > 0.0 ) {
			directLight.color *= ironSunShadow( ( ironViewToWorld * vec4( geometryPosition, 1.0 ) ).xyz, mat3( ironViewToWorld ) * ironGeometricNormal );
		}
		#endif`);
  patch('lights_fragment_begin', 'vec3 geometryNormal = normal;', /* glsl */`vec3 geometryNormal = normal;
#ifdef IRON_HAS_FACE_NORMAL
vec3 ironGeometricNormal = nonPerturbedNormal;
#else
vec3 ironGeometricNormal = normal;
#endif`);
  THREE.ShaderChunk.normal_fragment_begin += '\n#define IRON_HAS_FACE_NORMAL\n';
  const point = /* glsl */`getPointLightInfo( pointLight, geometryPosition, directLight );`;
  patch('lights_fragment_begin', point, `${point}\n\t\tif ( directLight.visible ) {`);
  const chunk = THREE.ShaderChunk.lights_fragment_begin;
  const end = chunk.indexOf('RE_Direct( directLight', chunk.indexOf(point));
  const stop = chunk.indexOf(';', end) + 1;
  THREE.ShaderChunk.lights_fragment_begin = `${chunk.slice(0, stop)}\n\t\t}${chunk.slice(stop)}`;

  // Ambient light.
  patch('lights_fragment_maps', 'irradiance += getIBLIrradiance( geometryNormal );', /* glsl */`
			#ifndef USE_LIGHTMAP
				{
					vec3 n = mat3( ironViewToWorld ) * geometryNormal;
					float open = clamp( ironProbe.sky.x + dot( ironProbe.sky.yzw, n ), 0.0, 1.0 );
					irradiance += getIBLIrradiance( geometryNormal ) * open + ironProbe.bounce;
				}
			#endif`);
  patch('lights_fragment_maps', '#if defined( RE_IndirectDiffuse )', /* glsl */`
#if defined( RE_IndirectDiffuse )
	IronAmbient ironProbe = ironAmbient( ( ironViewToWorld * vec4( geometryPosition, 1.0 ) ).xyz, mat3( ironViewToWorld ) * ironGeometricNormal );
`);
  patch('lights_fragment_maps', 'radiance += iblRadiance;', /* glsl */`{
		vec3 r = mat3( ironViewToWorld ) * reflect( - geometryViewDir, geometryNormal );
		float open = clamp( ironProbe.sky.x + dot( ironProbe.sky.yzw, r ), 0.0, 1.0 );
		// Squared, because a reflection sees one direction and not the soft average.
		radiance += iblRadiance * mix( open * open, open, material.roughness ) + ironProbe.bounce * 0.32;
	}`);

  // Fog. The varying holds the position, so the haze follows the ray and not the depth plane.
  THREE.ShaderChunk.fog_pars_vertex = '#ifdef USE_FOG\n\tvarying float vFogDepth;\n\tvarying vec3 vFogPosition;\n#endif\n';
  THREE.ShaderChunk.fog_vertex = '#ifdef USE_FOG\n\tvFogDepth = - mvPosition.z;\n\tvFogPosition = mvPosition.xyz;\n#endif\n';
  THREE.ShaderChunk.fog_pars_fragment = `#ifdef USE_FOG\n\tuniform vec3 fogColor;\n\tuniform float fogDensity;\n\tvarying float vFogDepth;\n\tvarying vec3 vFogPosition;\n${COMMON}\n#endif\n`;
  THREE.ShaderChunk.fog_fragment = /* glsl */`#ifdef USE_FOG
	{
		vec4 haze = ironHaze( ironViewToWorld[ 3 ].xyz, mat3( ironViewToWorld ) * vFogPosition );
		gl_FragColor.rgb = mix( gl_FragColor.rgb, haze.rgb, haze.a );
	}
#endif
`;
}

/** Haze function for shaders of this area (sky and post). */
export const HAZE_GLSL = COMMON;
