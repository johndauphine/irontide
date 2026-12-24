shader_type spatial;
render_mode unshaded, blend_mix, depth_draw_never;

// Local contact under both boots, also visible in shade and without sun shadows.
void fragment() {
	vec2 q = (UV - vec2(0.5)) * 2.0;
	float fade = 1.0 - smoothstep(12.0, 24.0, -VERTEX.z);
	ALBEDO = vec3(0.0);
	ALPHA = 0.42 * fade * pow(max(0.0, 1.0 - dot(q, q)), 2.0);
}
