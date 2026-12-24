shader_type canvas_item;
render_mode unshaded;
uniform sampler2D smoke_alpha : filter_linear, repeat_disable;
void fragment() {
	vec3 light = texture(TEXTURE, UV).rgb;
	float opacity = texture(smoke_alpha, UV).r;
	float scatter = 0.65 + 0.28 * (light.r + light.b);
	COLOR = vec4(vec3(1.0, 0.925, 0.84) * scatter, opacity * COLOR.a);
}
