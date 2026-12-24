shader_type spatial;
render_mode cull_back;
#include "res://world/daylight.gdshaderinc"

// Standard glTF surface with the light of its place. World.dress() replaces imported materials with it,
// because StandardMaterial3D can only read one sky for the whole level.
uniform sampler2D paint : source_color, hint_default_white, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D normals : hint_normal, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D rough_map : hint_default_white, filter_linear_mipmap, repeat_enable;
uniform sampler2D metal_map : hint_default_white, filter_linear_mipmap, repeat_enable;
uniform sampler2D ao_map : hint_default_white, filter_linear_mipmap, repeat_enable;
uniform vec4 tint : source_color = vec4(1.0);
uniform vec2 coating = vec2(1.0, 0.0);
uniform float opacity = 1.0;
uniform int vertex_paint = 0;
varying vec3 world;

void vertex() {
	world = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
}

void fragment() {
	vec3 colour = texture(paint, UV).rgb * tint.rgb;
	if (vertex_paint == 1) colour *= COLOR.rgb;
	if (vertex_paint == 2) colour *= pow(COLOR.rgb, vec3(2.2));
	ALBEDO = colour;
	vec3 face = NORMAL;
	vec2 bend = texture(normals, UV).rg * 2.0 - 1.0;
	NORMAL = normalize(TANGENT * bend.x + BINORMAL * bend.y + NORMAL * sqrt(max(1.0 - dot(bend, bend), 0.0)));
	ROUGHNESS = clamp(coating.x * texture(rough_map, UV).g, 0.05, 1.0);
	METALLIC = coating.y * texture(metal_map, UV).b;
	AO = texture(ao_map, UV).r;
#ifdef GLASS
	ALPHA = opacity;
#endif
#if CURRENT_RENDERER == RENDERER_FORWARD_PLUS
	mat3 turn = mat3(INV_VIEW_MATRIX);
	daylight(world, turn * face, turn * NORMAL, turn * VIEW, ROUGHNESS, AO, 1.0, vec4(0.0), IRRADIANCE, RADIANCE);
#endif
}
