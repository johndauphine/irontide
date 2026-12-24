shader_type spatial;
render_mode blend_mix, unshaded, cull_disabled, depth_draw_never;
uniform sampler2D lighting : filter_linear, repeat_disable;
uniform sampler2D opacity : filter_linear, repeat_disable;
uniform vec2 grid;
uniform float frame;
uniform float fade = 1.0;
uniform bool fiery;
void vertex() {
	MODELVIEW_MATRIX = VIEW_MATRIX * mat4(INV_VIEW_MATRIX[0], INV_VIEW_MATRIX[1],
		INV_VIEW_MATRIX[2], MODEL_MATRIX[3]);
}
void fragment() {
	vec2 cell = vec2(mod(frame, grid.x), floor(frame / grid.x));
	vec2 uv = (cell + clamp(UV, vec2(0.003), vec2(0.997))) / grid;
	vec3 sample_color = texture(lighting, uv).rgb;
	float heat = fiery ? sample_color.g : 0.0;
	float shade = 0.3 + sample_color.r * 0.6 + sample_color.b * 0.35;
	ALBEDO = mix(vec3(shade) * vec3(0.96, 0.94, 0.91),
		vec3(1.6, 0.35 + heat * 0.65, heat * 0.55), clamp(heat * 2.6, 0.0, 1.0));
	if (!OUTPUT_IS_SRGB) ALBEDO *= ALBEDO;
	ALPHA = clamp(texture(opacity, uv).r * 1.55 * fade, 0.0, 1.0);
}
