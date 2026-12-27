shader_type spatial;
render_mode cull_disabled, diffuse_burley, specular_schlick_ggx;

#include "res://world/daylight.gdshaderinc"

// SoldierAssets.js: fabric occupies the rough part of each atlas. Creases
// come from the painted normals. A finer tile adds ripstop to the cloth only.
// The browser lays that tile over the atlas, which stretches it where the atlas is stretched. Here it is laid
// over the bind pose from three sides (tools/enemies.mjs), so a square is five millimetres on every garment.
uniform sampler2D paint : source_color, filter_linear_mipmap_anisotropic;
uniform sampler2D normals : hint_normal, filter_linear_mipmap_anisotropic;
uniform sampler2D orm : filter_linear_mipmap;
uniform sampler2D weave : repeat_enable, filter_linear_mipmap;
uniform sampler2D grime : repeat_enable, filter_linear_mipmap;
// The gloves' atlas repeats its roughness in the metal channel, which turns leather to brass.
uniform bool leather;
varying vec3 world;
varying vec3 bind;
varying vec3 bind_face;
const float SQUARES = 50.0; // Tiles per metre. A tile has four squares.
void vertex() {
	world = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	bind = CUSTOM0.xyz;
	bind_face = CUSTOM1.xyz;
}

// One side of the weave: adds its shade to `tone` and returns the lean of its threads, as bump() in surface.gdshaderinc.
vec3 threads(vec3 n, vec3 pos, vec2 coords, float share, inout float tone) {
	vec3 texel = texture(weave, coords).rgb - 0.5;
	tone += texel.b * share;
	vec3 a = cross(dFdy(pos), n), b = cross(n, dFdx(pos));
	vec3 t = a * dFdx(coords).x + b * dFdy(coords).x;
	vec3 v = a * dFdx(coords).y + b * dFdy(coords).y;
	return (t * texel.r + v * texel.g) * inversesqrt(max(max(dot(t, t), dot(v, v)), 1e-12)) * share;
}

void fragment() {
	vec3 packed = texture(orm, UV).rgb;
	vec3 side = pow(abs(normalize(bind_face)), vec3(6.0));
	side /= side.x + side.y + side.z;
	float tone = 0.0;
	vec3 lean = threads(NORMAL, VERTEX, bind.zy * SQUARES, side.x, tone)
		+ threads(NORMAL, VERTEX, bind.xz * SQUARES, side.y, tone)
		+ threads(NORMAL, VERTEX, bind.xy * SQUARES, side.z, tone);
	float cloth = smoothstep(0.76, 0.84, packed.g);
	vec3 albedo = texture(paint, UV).rgb;
	// Baked vertex occlusion is linear in Three. Compatibility multiplies
	// colours in display space, so convert it prior to modulation.
	albedo *= OUTPUT_IS_SRGB ? sqrt(COLOR.rgb) : COLOR.rgb;
	albedo *= 1.0 + tone * 0.6 * cloth;
	// Worn unevenly, and dusty from the boots up. The broad pattern keeps two men of a kind from looking printed.
	vec2 around = vec2(bind.x + bind.z, bind.y);
	float broad = texture(grime, around * 1.3).r, fine = texture(grime, around * 7.0 + 0.3).r;
	albedo *= mix(1.0, 0.72 + 0.56 * broad, cloth);
	float dust = clamp((1.0 - smoothstep(0.05, 0.75, bind.y)) * (0.1 + 1.3 * broad * fine), 0.0, 0.45);
	vec3 earth = OUTPUT_IS_SRGB ? vec3(0.52, 0.47, 0.40) : vec3(0.23, 0.19, 0.13);
	albedo = mix(albedo, earth, dust);
	float metal = leather ? 0.0 : packed.b * (1.0 - dust);
	if (leather) {
		albedo = mix(vec3(dot(albedo, vec3(0.3, 0.59, 0.11))), albedo, 0.55) * 0.85;
	}
	vec2 slope = texture(normals, UV).rg * 2.0 - 1.0;
	float z = sqrt(max(1.0 - dot(slope, slope), 0.0));
	NORMAL = normalize(NORMAL * z + TANGENT * slope.x + BINORMAL * slope.y + lean * 1.2 * cloth);
	ROUGHNESS = mix(packed.g, 0.95, dust);
	METALLIC = metal;
	AO = packed.r;
	ALBEDO = albedo;

#if CURRENT_RENDERER == RENDERER_FORWARD_PLUS
	// Light of the place, and the browser's lift for worn cotton, which scales with that light.
	mat3 turn = mat3(INV_VIEW_MATRIX);
	vec3 up = turn * NORMAL;
	vec4 near_light, near_shine;
	daylight(world, up, up, turn * VIEW, ROUGHNESS, AO, 1.0, vec4(0.0), near_light, near_shine);
	IRRADIANCE = near_light;
	RADIANCE = near_shine;
	float rim = 1.0 - clamp(dot(NORMAL, VIEW), 0.0, 1.0);
	vec3 open_sky = mix(vec3(0.62, 0.46, 0.31), vec3(0.50, 0.57, 0.66), 0.5 + 0.5 * up.y) * mix(vec3(1.0), DAY_TINT, day_dusk);
	EMISSION = albedo * (1.0 - metal) * packed.r * mix(open_sky, near_light.rgb, near_light.a) * (0.75 + 3.4 * rim * rim * rim);
#else
	// Warm bounce and a soft grazing highlight for the cotton pile. Keep
	// unlit recesses on webbing and metal hardware visibly darker.
	float edge = 1.0 - clamp(dot(NORMAL, VIEW), 0.0, 1.0);
	float sky = (INV_VIEW_MATRIX * vec4(NORMAL, 0.0)).y;
	float lift = 0.91 + 0.23 * sky + 0.53 * edge * edge * edge;
	vec3 bounce = vec3(0.97, 0.77, 0.38);
	EMISSION = albedo * bounce * lift * sqrt(packed.r) * (1.0 - 0.65 * metal);
#endif
}
