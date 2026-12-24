shader_type spatial;
uniform sampler2D grain : repeat_enable, filter_linear_mipmap;
varying vec2 at;
void vertex() {
	at = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xz;
}
void fragment() {
	vec2 swell = texture(grain, at * 0.11 + TIME * vec2(0.011,0.006)).gr - 0.5;
	vec2 wave = texture(grain, at.yx * 0.043 - TIME * vec2(0.007,0.004)).rg - 0.5;
	vec2 chop = texture(grain, at * vec2(0.61,1.41) + TIME * vec2(0.053,-0.12)).ga - 0.5;
	vec2 bend = (swell * 0.2 + wave * 0.18 + chop * 0.23) / (1.0 + length(VERTEX) * 0.004);
	NORMAL = normalize(mat3(VIEW_MATRIX) * vec3(bend.x, 1.0, bend.y));
	ROUGHNESS = clamp(0.21 + 0.2 * chop.r + 0.13 * wave.y, 0.12, 0.33);
	ALBEDO = vec3(0.07, 0.14, 0.155);
}
