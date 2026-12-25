// The puddle mirror of src/render/WetReflections.js. mirror.gd draws the level from below the paving.
uniform sampler2D mirror : filter_linear, repeat_disable, hint_default_black;
uniform mat4 mirror_projection;
uniform float mirror_gain = 0.0;

vec2 mirror_place(vec3 at) {
	vec4 clip = mirror_projection * vec4(at, 1.0);
	return clip.xy / max(clip.w, 0.01) * vec2(0.5, -0.5) + 0.5;
}
float mirror_fade(vec2 uv, float width) {
	vec2 edge = min(uv, 1.0 - uv);
	return smoothstep(0.0, width, min(edge.x, edge.y));
}
