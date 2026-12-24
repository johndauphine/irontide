shader_type spatial;
render_mode unshaded, blend_add, depth_draw_never, cull_disabled, fog_disabled;

// A 15 x 7 x 15 metre volume of sunlight catching airborne dust. Wrap in
// world space around the camera as in src/fx/Atmosphere.js.
uniform float elapsed;
uniform vec3 wind;
uniform vec3 sun_dir;
uniform vec3 sun_light;
varying vec2 corner;
varying float light;

void vertex() {
	vec4 seed = fract(sin((float(INSTANCE_ID) + 1.0) * vec4(2.397, 7.592, 8.327, 0.732)) * 43758.545);
	vec3 box = vec3(15.0, 7.0, 15.0);
	vec3 drift = wind * (0.05 + 0.05 * seed.w) * elapsed
		+ 0.22 * sin(vec3(0.31, 0.43, 0.27) * elapsed * (0.6 + seed.w) + seed.xyz * 40.0);
	vec3 offset = (fract(seed.xyz + (drift - CAMERA_POSITION_WORLD) / box) - 0.5) * box;
	vec3 center = mat3(VIEW_MATRIX) * offset;
	float dist = max(length(center), 0.001);
	float forward = max(dot(offset / dist, sun_dir), 0.0);
	float turn = 0.55 + 0.45 * sin(elapsed * (1.0 + 3.0 * seed.w) + seed.x * 60.0);
	light = turn * (0.22 + 2.2 * pow(forward, 6.0)) * smoothstep(0.5, 1.3, dist)
		* (1.0 - smoothstep(0.32, 0.5, dist / box.x));
	float size = mix(0.0013, 0.0034, seed.w * seed.w);
	float pixel = dist * 0.0011;
	light *= min(1.0, (size*size)/(pixel*pixel));
	corner = VERTEX.xy * 2.0;
	center.xy += corner * max(size, pixel) * 1.6;
	POSITION = light < 0.004 ? vec4(2.0,2.0,2.0,1.0) : PROJECTION_MATRIX * vec4(center,1.0);
}

void fragment() {
	float r = dot(corner, corner);
	ALBEDO = sun_light * 0.45;
	ALPHA = min(1.0, light * exp(-r * 3.0) * step(r, 1.0));
}
