// Saltworks material conventions are shared with src/world/shaders.js.
// CUSTOM0 contains the top layer, underlying layer, lightmap bit and paint flag.
uniform sampler2DArray pigment : source_color, repeat_enable, filter_linear_mipmap_anisotropic;
uniform sampler2DArray slopes : repeat_enable, filter_linear_mipmap;
uniform sampler2DArray packed_maps : repeat_enable, filter_linear_mipmap;
uniform sampler2D grain : repeat_enable, filter_linear_mipmap;
uniform sampler2D light_bake : repeat_disable, filter_linear;
uniform float bake_range;
uniform vec3 sun_axis;
uniform bool dusk;
uniform int quality;
#ifdef ARCH_SURFACE
uniform float metals[32];
uniform float fabric_page;
#endif
#ifdef GROUND_SURFACE
uniform sampler2D ground_map : repeat_disable, filter_linear;
uniform vec4 area;
uniform vec4 roads;
#endif

varying vec3 world;
varying vec3 facing;
varying flat vec4 pages;
varying vec3 tint;
varying float wear;

void vertex() {
	pages = floor(CUSTOM0 * 255.0 + 0.5);
	world = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	facing = normalize(MODEL_NORMAL_MATRIX * NORMAL);
	tint = COLOR.rgb * COLOR.rgb * 2.0;
	wear = COLOR.a * COLOR.a;
#ifdef ARCH_SURFACE
	if (pages.x == fabric_page && world.z < -14.0 && world.z > -25.0 && world.y > 3.3 && distance(UV, vec2(0.1, 0.2)) < 0.001) {
		float gust = 0.35 + 0.3 * sin(dot(world.xz, vec2(1.74, 2.3)) - TIME * 3.7);
		VERTEX += vec3(0.3 * sin(gust), 0.3 * (1.0 - cos(gust)), -0.064 * sin(gust));
	}
#endif
#ifdef DECAL_SURFACE
	VERTEX += NORMAL * 0.004;
#endif
}

// The source stores GL normal maps without tangent attributes. Derive the
// tangent frame from screen-space derivatives, including mirrored UV islands.
vec3 bump(vec3 n, vec3 pos, vec2 coords, vec2 bend) {
	vec3 a = cross(dFdy(pos), n), b = cross(n, dFdx(pos));
	vec3 t = a * dFdx(coords).x + b * dFdy(coords).x;
	vec3 v = a * dFdx(coords).y + b * dFdy(coords).y;
	float len = inversesqrt(max(max(dot(t,t), dot(v,v)), 1e-12));
	return normalize((t * bend.x - v * bend.y) * len + n * sqrt(max(1.0 - dot(bend,bend), 0.05)));
}

void fragment() {
	vec2 coords = UV;
	vec3 address = vec3(coords, pages.x);
	vec3 colour;
	vec2 bend = vec2(0.0);
	vec3 arm = vec3(1.0, 0.75, 0.0);
	vec3 multiplier = tint;
	vec3 room_light = vec3(0.0);
#ifdef GROUND_SURFACE
	coords = world.xz;
	vec3 mask = texture(ground_map, (coords - area.xy) * area.zw).rgb;
	vec4 broad = texture(grain, coords * 0.021);
	vec4 mid = texture(grain, coords * 0.093 + 0.37);
	vec4 fine = texture(grain, coords * 0.45);
	float slab = smoothstep(0.39, 0.61, mask.r);
	float dirt = smoothstep(0.59, 0.84, 0.55 * broad.g + 0.5 * mid.r) * (1.0 - mask.r);
	float gravel = smoothstep(0.38, 0.62, mask.g);
	float share = max(slab, max(gravel, dirt));
	float detail = slab >= max(gravel, dirt) ? roads.y : (gravel > dirt ? roads.z : roads.w);
	vec3 asphalt = vec3(coords / 3.2, roads.x);
	vec3 other = vec3(coords / (detail == roads.y ? 3.4 : 2.3), detail);
	colour = mix(texture(pigment, asphalt).rgb, texture(pigment, other).rgb, share);
	arm = mix(texture(packed_maps, asphalt).rgb, texture(packed_maps, other).rgb, share);
	if (quality > 0) {
		bend = mix(texture(slopes, asphalt).ga, texture(slopes, other).ga, share) * 2.0 - 1.0;
	}
	vec2 seams = abs(fract(coords / 4.0) - 0.5);
	float seam = smoothstep(0.494, 0.5, max(seams.x, seams.y));
	multiplier = (0.72 + 0.5 * broad.r) * (0.84 + 0.32 * fine.g) * (1.0 - slab * seam * 0.56)
		* mix(vec3(0.88), vec3(0.71,0.68,0.63), share);
	float outdoors = max(step(10.04, coords.y), max(step(coords.y, -14.1), step(21.0, abs(coords.x))));
	float pools = max(mask.b * 1.14, outdoors * (dusk ? 1.0 : 0.47) * (1.45 * (0.54 * broad.g + 0.33 * mid.r + 0.13 * fine.b) - 0.36));
	pools += (mid.a - 0.5) * 0.17 + (fine.g - 0.5) * 0.09 - arm.b * 0.29;
	float wet = smoothstep(0.03, 0.53, pools), puddle = smoothstep(0.47, 0.59, pools);
	multiplier *= 1.0 - 0.59 * wet;
	arm.g = mix(arm.g * (1.0 - 0.45 * wet), 0.06, puddle);
	arm.b = 0.13 * puddle;
	bend = mix(bend, (fine.rg - 0.5) * 0.015, puddle);
#else
	vec4 texel = texture(pigment, address);
	colour = texel.rgb;
#if defined(CUT_SURFACE) || defined(DECAL_SURFACE)
	vec3 nr = texture(slopes, address).rgb;
	arm.g = nr.b;
	bend = nr.rg * 2.0 - 1.0;
#ifdef CUT_SURFACE
	if (texel.a < 0.40) discard;
	if (!FRONT_FACING) NORMAL = -NORMAL;
#else
	ALPHA = texel.a * wear;
	if (facing.y > 0.9 && world.z > 9.8 && world.z < 14.2 && tint.b < 0.17 && tint.r > 0.65) {
		vec2 erosion = texture(grain,world.xz*0.21).ga;
		float grit = texture(grain,world.xz*1.34).r;
		float tyre = abs(abs(world.z-11.42+0.13*sin(world.x))-0.73);
		float rub = 1.0-smoothstep(0.08,0.25,tyre+(grit-0.5)*0.14);
		multiplier *= 0.56+0.34*erosion.y;
		ALPHA *= mix(0.20,0.94,smoothstep(0.13,0.51,erosion.x*0.58+grit*0.42-0.17*rub));
	}
#endif
#else
	arm = texture(packed_maps, address).rgb;
	if (quality > 0) bend = texture(slopes, address).ga * 2.0 - 1.0;
	vec2 plane = abs(facing.y) > 0.65 ? world.xz : abs(facing.x) > abs(facing.z) ? world.zy : world.xy;
	vec4 broad = texture(grain, plane * 0.043);
	vec4 fine = texture(grain, plane * 0.31);
#ifdef ARCH_SURFACE
	#include "res://data/world/paint.gdshaderinc"
	// Keep mortar relief visible where the sun is occluded. Fade the
	// additional micro-relief before the stonework reaches subpixel size.
	if (quality > 0 && pages.x == 0.0) {
		float close_up = 1.0-smoothstep(3.0,16.0,length(VERTEX));
		bend *= 1.0 + 0.22*close_up;
		arm.r *= mix(1.0, smoothstep(0.0,0.74,arm.r),0.28*close_up);
		arm.g = clamp(arm.g + (fine.b-0.5)*0.12,0.54,1.0);
	}
#else
	multiplier *= 0.84 + 0.32 * fine.g;
	float dust = smoothstep(0.55,0.95,facing.y) * smoothstep(0.35,0.80,fine.r) * 0.45;
	colour = mix(colour,vec3(0.46,0.42,0.37),dust*step(0.1,arm.g));
	arm.g = mix(arm.g,0.95,dust);
	arm.b *= 1.0-dust;
#endif
#endif
#endif
	vec3 raised = bump(NORMAL, VERTEX, coords, bend);
	vec3 lit = vec3(1.0);
	if (pages.z > 0.5) {
		vec3 code = texture(light_bake, UV2).rgb;
		vec3 slope_change = mat3(INV_VIEW_MATRIX) * (raised - NORMAL);
		float shape = dot(slope_change,vec3(sun_axis.x*0.35,0.45,sun_axis.z*0.35));
		lit = clamp(code * code * bake_range * clamp(1.0+shape,0.35,1.8) / 1.6, vec3(0.13), vec3(1.4));
	}
	ALBEDO = colour * (OUTPUT_IS_SRGB ? sqrt(multiplier) : multiplier);
	AO = clamp(arm.r * dot(lit, vec3(0.3,0.59,0.11)), 0.12, 1.0);
	// Reinforce the baked occlusion at panel seams. Preserve the original
	// directional tint instead of flattening all bounce light to gray.
	if (pages.z > 0.5) {
		vec3 bounce = lit / max(dot(lit,vec3(0.30,0.59,0.11)),0.16);
		ALBEDO *= mix(vec3(1.0), clamp(bounce,vec3(0.70),vec3(1.28)),0.34);
	}
	AO_LIGHT_AFFECT = 0.31;
	ROUGHNESS = clamp(arm.g, 0.06, 1.0);
	METALLIC = arm.b;
	NORMAL = raised;
	EMISSION = OUTPUT_IS_SRGB ? sqrt(room_light) : room_light;
}
