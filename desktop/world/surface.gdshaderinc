// Saltworks material conventions are shared with src/world/shaders.js.
// CUSTOM0 contains the top layer, underlying layer, lightmap bit and paint flag.
#include "daylight.gdshaderinc"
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
uniform float fine_page;
#if CURRENT_RENDERER == RENDERER_FORWARD_PLUS
#include "mirror.gdshaderinc"
#include "paving.gdshaderinc"
#endif
#endif

varying vec3 world;
varying vec3 facing;
varying flat vec4 pages;
varying vec3 tint;
varying float wear;

void vertex() {
	pages = floor(CUSTOM0 * 255.0 + 0.5);
	world = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
#if CURRENT_RENDERER == RENDERER_FORWARD_PLUS
	// The puddle mirror looks up through the paving. See mirror.gd.
	if ((CAMERA_VISIBLE_LAYERS & (1u << 19u)) == 0u && !IN_SHADOW_PASS && world.y < 0.0) {
		VERTEX += (inverse(MODEL_MATRIX) * vec4(0.0, -world.y, 0.0, 0.0)).xyz;
		world.y = 0.0;
	}
#endif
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

#if defined(ARCH_SURFACE) && CURRENT_RENDERER == RENDERER_FORWARD_PLUS
// Ultra: joints and chips lie `deep` metres behind the face of a wall. Walks along the view ray to the height of the texture.
vec2 sunken(vec3 n, vec3 pos, vec3 eye, vec2 coords, float page, float deep) {
	vec3 px = dFdx(pos), a = cross(dFdy(pos), n), b = cross(n, px);
	float area = dot(px, a);
	vec2 du = dFdx(coords), dv = dFdy(coords);
	if (abs(area) < 1e-12) return coords;
	vec3 slide = (n * dot(eye, n) - eye) * deep / max(dot(eye, n), 0.3);
	vec2 full = (dot(slide, a) * du + dot(slide, b) * dv) / area;
	float before = 0.0, last = 0.0;
	for (int i = 1; i <= 10; i++) {
		float at = float(i) * 0.1;
		float want = 1.0 - textureGrad(packed_maps, vec3(coords + full * at, page), du, dv).b;
		if (want <= at) {
			// The surface lies between the last two steps.
			float over = at - want, under = last - before;
			return coords + full * (at - 0.1 * over / max(over + under, 1e-4));
		}
		before = at;
		last = want;
	}
	return coords + full;
}
#endif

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
	float damp = 0.0, puddle = 0.0;
	vec2 puddle_slope = vec2(0.0);
#if CURRENT_RENDERER == RENDERER_FORWARD_PLUS
	paving(coords, dFdx(coords), dFdy(coords), pigment, packed_maps, slopes, grain, ground_map, area, roads, fine_page, day_dusk,
		colour, arm, bend, damp, puddle, puddle_slope);
	multiplier = vec3(1.0);
#else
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
	float wet = smoothstep(0.03, 0.53, pools);
	puddle = smoothstep(0.47, 0.59, pools);
	multiplier *= 1.0 - 0.59 * wet;
	arm.g = mix(arm.g * (1.0 - 0.45 * wet), 0.06, puddle);
	arm.b = 0.13 * puddle;
	bend = mix(bend, (fine.rg - 0.5) * 0.015, puddle);
#endif
#else
#if CURRENT_RENDERER == RENDERER_FORWARD_PLUS
	float close_by = quality > 2 ? 1.0 - smoothstep(2.0, 9.0, length(VERTEX)) : 0.0;
#ifdef ARCH_SURFACE
	if (close_by > 0.0 && metals[int(pages.x + 0.5)] < 0.5 && (pages.w < 0.5 || pages.w > 1.5)) {
		address.xy = sunken(NORMAL, VERTEX, VIEW, coords, pages.x, 0.016 * close_by);
	}
#endif
#endif
	// The shifted address jumps at joints, so the texel size comes from the smooth coordinates.
	vec2 along_x = dFdx(UV), along_y = dFdy(UV);
	vec4 texel = textureGrad(pigment, address, along_x, along_y);
	colour = texel.rgb;
#if defined(CUT_SURFACE) || defined(DECAL_SURFACE)
	vec3 nr = texture(slopes, address).rgb;
	arm.g = nr.b;
	bend = nr.rg * 2.0 - 1.0;
#ifdef CUT_SURFACE
#if CURRENT_RENDERER == RENDERER_FORWARD_PLUS
	// Keep the coverage of thin leaves and wires when they get smaller than a texel.
	vec2 span = UV * vec2(textureSize(pigment, 0).xy);
	float level = max(0.0, 0.5 * log2(max(dot(dFdx(span), dFdx(span)), dot(dFdy(span), dFdy(span)))));
	if (texel.a * (1.0 + level * 0.28) < 0.45) discard;
#else
	if (texel.a < 0.40) discard;
#endif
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
	arm = textureGrad(packed_maps, address, along_x, along_y).rgb;
	if (quality > 0) bend = textureGrad(slopes, address, along_x, along_y).ga * 2.0 - 1.0;
	vec2 plane = abs(facing.y) > 0.65 ? world.xz : abs(facing.x) > abs(facing.z) ? world.zy : world.xy;
	vec4 broad = texture(grain, plane * 0.043);
	vec4 fine = texture(grain, plane * 0.31);
#ifdef ARCH_SURFACE
	#include "res://data/world/paint.gdshaderinc"
	// Keep mortar relief visible where the sun is occluded. Fade the
	// additional micro-relief before the stonework reaches subpixel size.
	if (quality > 0 && pages.x == 0.0 && (OUTPUT_IS_SRGB || quality > 2)) {
		float close_up = 1.0-smoothstep(3.0,16.0,length(VERTEX));
		bend *= 1.0 + 0.22*close_up;
		arm.r *= mix(1.0, smoothstep(0.0,0.74,arm.r),0.28*close_up);
		arm.g = clamp(arm.g + (fine.b-0.5)*0.12,0.54,1.0);
	}
#else
	multiplier *= 0.84 + 0.32 * fine.g;
	float dust = smoothstep(0.55,0.95,facing.y) * smoothstep(0.35,0.80,fine.r) * 0.45;
	colour = mix(colour,OUTPUT_IS_SRGB ? vec3(0.46,0.42,0.37) : vec3(0.21,0.18,0.14) / max(multiplier, vec3(0.02)),dust*step(0.1,arm.g));
	arm.g = mix(arm.g,0.95,dust);
	arm.b *= 1.0-dust;
#endif
#if CURRENT_RENDERER == RENDERER_FORWARD_PLUS
	if (close_by > 0.0) {
		// Ultra: pores and scratches finer than a texel of the material.
		vec4 pores = texture(grain, plane * 2.3), dots = texture(grain, plane * 6.1 + 0.4);
		float rough = close_by * smoothstep(0.1, 0.7, arm.g);
		bend += ((pores.rg - 0.5) * 0.16 + (dots.gb - 0.5) * 0.24) * rough;
		colour *= 1.0 + ((pores.b - 0.5) * 0.14 + (dots.r - 0.5) * 0.18) * rough;
		arm.g = clamp(arm.g + (dots.a - 0.5) * 0.16 * rough, 0.05, 1.0);
	}
#endif
#endif
#endif
	vec3 raised = bump(NORMAL, VERTEX, coords, bend);
	vec3 lit = vec3(1.0);
#if CURRENT_RENDERER == RENDERER_FORWARD_PLUS
	// Same units as the browser: the lightmap stores irradiance, the probes light everything else.
	mat3 turn = mat3(INV_VIEW_MATRIX);
	vec3 bent = turn * raised;
	vec4 baked = vec4(0.0);
	if (pages.z > 0.5) {
		vec3 code = texture(light_bake, UV2).rgb;
		vec3 way = vec3(sun_axis.x * 0.35, 0.45, sun_axis.z * 0.35);
		baked = vec4(code * code * bake_range * clamp(1.0 + dot(bent - turn * NORMAL, way), 0.35, 1.8), 1.0);
	}
	ALBEDO = colour * multiplier;
	ROUGHNESS = clamp(arm.g, 0.045, 1.0);
	METALLIC = arm.b;
	AO = arm.r;
	AO_LIGHT_AFFECT = 0.0;
	vec4 near_light, near_shine;
	daylight(world, normalize(facing), bent, turn * VIEW, ROUGHNESS, arm.r, 1.0, baked, near_light, near_shine);
	EMISSION = room_light;
#ifdef GROUND_SURFACE
	if (mirror_gain > 0.0 && damp > 0.045) {
		vec2 st = mirror_place(vec3(world.x, 0.0, world.z));
		vec2 spread = vec2(0.0007, 0.0016) * (1.0 + 6.0 * (1.0 - puddle));
		vec2 at = st + puddle_slope * vec2(1.0, -1.0);
		vec3 reflected = textureLod(mirror, at, 0.0).rgb * 0.5 + textureLod(mirror, at + spread, 0.0).rgb * 0.25 + textureLod(mirror, at - spread, 0.0).rgb * 0.25;
		float grazing = 1.0 - clamp((turn * VIEW).y, 0.0, 1.0);
		float weight = damp * mix(0.17 * damp, 1.0, puddle) * mirror_fade(st, 0.06) * mirror_gain;
		float share = weight * (0.032 + 0.79 * pow(grazing, 4.3));
		// The local reflection takes the place of the distant sky.
		near_shine = mix(near_shine, vec4(0.0, 0.0, 0.0, 1.0), weight);
		ALBEDO *= 1.0 - share;
		EMISSION += min(reflected, vec3(8.0)) * share;
	}
#endif
	IRRADIANCE = near_light;
	RADIANCE = near_shine;
#else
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
	EMISSION = OUTPUT_IS_SRGB ? sqrt(room_light) : room_light;
#endif
	NORMAL = raised;
}
