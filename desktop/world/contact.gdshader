shader_type spatial;
render_mode unshaded, blend_mix, depth_draw_never;
varying vec2 local;
varying vec4 footprint;
varying float opacity;
void vertex() {
	vec2 extent = INSTANCE_CUSTOM.xy;
	float radius = min(extent.x, extent.y) * INSTANCE_CUSTOM.z;
	float spread = 0.09 + 0.32 * radius + 0.18 * max(extent.x, extent.y);
	footprint = vec4(extent - radius, radius, spread);
	local = VERTEX.xz * (extent + spread);
	opacity = INSTANCE_CUSTOM.a * (1.0 - smoothstep(14.0, 42.0, -MODELVIEW_MATRIX[3].z));
}
void fragment() {
	vec2 d = abs(local) - footprint.xy;
	float dist = length(max(d, vec2(0.0))) + min(max(d.x,d.y),0.0) - footprint.z;
	float shadow = 1.0 - smoothstep(-0.035, footprint.w, dist);
	ALBEDO = vec3(0.0);
	ALPHA = opacity * shadow * shadow;
}
