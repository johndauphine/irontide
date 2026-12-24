shader_type spatial;
render_mode unshaded, blend_add, depth_draw_never, cull_disabled;
varying vec3 tint;
void vertex() {
	vec3 p = MODELVIEW_MATRIX[3].xyz;
	float r = length(MODEL_MATRIX[0].xyz);
	float phase = INSTANCE_CUSTOM.a;
	float power = phase > 0.0 ? 0.06 + 1.8 * smoothstep(0.69,0.99,sin(TIME*3.03+TAU*phase)) : 1.0;
	tint = INSTANCE_CUSTOM.rgb * power * exp(-0.012 * length(p));
	p -= normalize(p) * r;
	p.xy += VERTEX.xy * max(r, 0.002 * length(p)) * 15.0;
	POSITION = PROJECTION_MATRIX * vec4(p,1.0);
}
void fragment() {
	float r = length(UV-0.5);
	ALBEDO = tint;
	ALPHA = (1.2 * exp(-500.0 * r*r) + 0.38 * exp(-10.0*r)) * (1.0 - smoothstep(0.4,0.5,r));
}
