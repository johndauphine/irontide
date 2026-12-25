shader_type spatial;
#include "res://world/daylight.gdshaderinc"

// Same projected wear masks as YardDetail, FactoryDetail, MarketDetail
// and VehicleDetail in src/world/. Geometry is already in world space.
uniform sampler2D paint : source_color, hint_default_white, repeat_disable, filter_linear_mipmap_anisotropic;
uniform sampler2D grain : repeat_enable, filter_linear_mipmap;
uniform int finish;
uniform vec3 tint;
uniform vec2 coating;
uniform float cutoff;
varying vec3 point;

void vertex() {
	point = VERTEX;
	if (finish == 5) VERTEX += NORMAL * 0.003;
}

void fragment() {
	vec4 ink = texture(paint, UV);
	if (ink.a < cutoff) discard;
	vec3 colour = COLOR.rgb * COLOR.rgb * tint;
	colour *= OUTPUT_IS_SRGB ? ink.rgb * ink.rgb : ink.rgb;
	ROUGHNESS = coating.x;
	METALLIC = coating.y;
	if (finish == 0) {
		vec2 wall = point.xy + point.z * vec2(0.81, 0.08);
		vec4 age = texture(grain, wall * vec2(1.84, 0.34));
		float spray = 1.0 - smoothstep(0.0, 1.2, point.y + age.g * 0.64 - 0.28);
		colour *= (0.67 + age.b * 0.56) * (1.0 - spray * 0.46);
		colour = mix(colour, vec3(0.12, 0.05, 0.019),
			smoothstep(0.59, 0.81, age.a) * mix(0.49, 0.29, COLOR.r * COLOR.r));
	} else if (finish == 1) {
		vec2 panel = point.xy + point.z * vec2(0.71, 0.78);
		vec3 runs = texture(grain, panel * vec2(0.7, 0.22)).rgb;
		vec3 pits = texture(grain, panel * 2.9).rgb;
		float flake = UV.x * smoothstep(0.63, 0.69, runs.r * 0.55 + pits.g * 0.45);
		colour *= 0.60 + 0.43 * runs.g + 0.43 * pits.r;
		colour = mix(colour, vec3(0.145, 0.056, 0.025) * (0.36 + pits.b), flake * 0.86);
	} else if (finish == 2) {
		vec2 counter = point.xy + point.z * vec2(0.65, 0.88);
		vec3 wear = texture(grain, counter * vec2(1.5, 3.2)).rgb;
		colour *= (0.66 + 0.53 * wear.r) * (0.32 + 0.68 * smoothstep(0.54, 1.25, point.y));
		colour *= 1.0 - 0.16 * smoothstep(0.54, 0.67, wear.g);
	} else if (finish == 3) {
		vec2 road = point.xy + point.z * vec2(-0.79, 0.51);
		vec4 dust = texture(grain, road * 0.82);
		vec4 runs = texture(grain, vec2(road.x * 2.7, point.y * 0.48));
		float sediment = smoothstep(0.16, 0.78, 1.05 - point.y + (runs.b - 0.5) * 0.45);
		float chips = smoothstep(0.66, 0.78, dust.a * 0.71 + runs.g * 0.29);
		float abrasion = chips * (0.17 + 0.82 * sediment) * smoothstep(0.14, 0.34, UV2.y);
		colour *= 0.76 + 0.16 * runs.r + 0.22 * dust.b;
		colour = mix(colour, vec3(0.122, 0.048, 0.021), abrasion);
		colour = mix(colour, vec3(0.081, 0.065, 0.05), sediment * (0.09 + dust.b * 0.26));
		ROUGHNESS = min(1.0, UV2.x + 0.19 * sediment + 0.17 * dust.g + 0.4 * abrasion);
		METALLIC = UV2.y * (1.0 - 0.67 * abrasion);
	}
	ALBEDO = OUTPUT_IS_SRGB ? sqrt(colour) : colour;
#if CURRENT_RENDERER == RENDERER_FORWARD_PLUS
	mat3 turn = mat3(INV_VIEW_MATRIX);
	daylight(point, turn * NORMAL, turn * NORMAL, turn * VIEW, ROUGHNESS, 1.0, 1.0, vec4(0.0), IRRADIANCE, RADIANCE);
#endif
	if (finish == 4) {
		EMISSION = ALBEDO;
		ALBEDO = vec3(0.0);
	}
}
