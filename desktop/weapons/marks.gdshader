shader_type spatial;
render_mode cull_back, blend_mix, depth_draw_never;
// Bullet holes, scorch marks and blood of src/fx/Decals.js. Godot's own decals would miss the baked light.
#include "res://world/daylight.gdshaderinc"
uniform sampler2DArray paint : source_color, repeat_disable, filter_linear_mipmap_anisotropic;
uniform sampler2DArray relief : repeat_disable, filter_linear_mipmap_anisotropic; // Slope, height, bare metal.

varying flat vec4 look; // Tile, roughness, depth, opacity.
varying vec2 place;
varying vec3 world;

void vertex() {
	look = INSTANCE_CUSTOM;
	VERTEX.xy = clamp(VERTEX.xy, -COLOR.xy, COLOR.zw);
	place = VERTEX.xy;
	world = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	TANGENT = vec3(1.0, 0.0, 0.0);
	BINORMAL = vec3(0.0, 1.0, 0.0);
	POSITION = PROJECTION_MATRIX * MODELVIEW_MATRIX * vec4(VERTEX, 1.0);
	POSITION.z *= 1.002;
}

vec3 tile(vec2 uv) {
	return vec3(uv.x, 1.0 - uv.y, look.x);
}

void fragment() {
	// Walk along the view ray into the relief. A few steps are enough for such small holes.
	vec3 side = normalize(TANGENT), up = normalize(BINORMAL), face = normalize(NORMAL);
	vec3 ray = vec3(dot(VIEW, side), dot(VIEW, up), max(dot(VIEW, face), 0.25));
	vec2 slide = -ray.xy / ray.z * look.z * 0.5, base = place * 0.5 + 0.5, uv = base;
	float sunk = 0.0;
	for (int i = 0; i < 4; i++) {
		sunk = mix(sunk, clamp((0.5 - texture(relief, tile(uv)).b) * 2.0, 0.0, 1.0), 0.7);
		uv = base + slide * sunk;
	}
	vec4 texel = texture(paint, tile(uv)), shape = texture(relief, tile(uv));
	ALBEDO = texel.rgb;
	ALPHA = texel.a * look.w;
	ROUGHNESS = mix(look.y, 0.42, shape.a);
	METALLIC = shape.a * 0.9;
	vec2 slope = shape.rg * 2.0 - 1.0039;
	NORMAL = normalize(side * slope.x + up * slope.y + face * sqrt(max(1.0 - dot(slope, slope), 0.05)));
	mat3 turn = mat3(INV_VIEW_MATRIX);
	daylight(world, turn * face, turn * NORMAL, turn * VIEW, ROUGHNESS, 1.0, 1.0, vec4(0.0), IRRADIANCE, RADIANCE);
}
