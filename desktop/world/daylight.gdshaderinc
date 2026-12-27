// Ambient light of the browser game, from src/render/chunks.js. Forward+ only.
// tools/lighting.mjs copies the probe grid and the lamp field that the browser builds. Values are
// irradiance in its units, so they are divided by pi before Godot multiplies them by the albedo.
global uniform sampler3D day_probes : filter_linear, repeat_disable;
global uniform sampler3D day_lamps : filter_linear, repeat_disable;
global uniform vec3 day_corner;
global uniform vec3 day_extent;
global uniform float day_dusk;
global uniform float day_lamp_fill; // Below 1 while live_light.gd lights the fixtures.
const vec3 DAY_TINT = vec3(0.26, 0.34, 0.47);
const float DAY_ROWS = 10.0;

void day_grid(vec3 day_at, vec3 day_face, out vec4 day_sky, out vec3 day_bounce) {
	day_sky = vec4(1.0, 0.0, 0.0, 0.0);
	day_bounce = vec3(0.0);
	vec3 p = (day_at + day_face * 0.7 - day_corner) / day_extent;
	if (p.x < 0.0 || p.z < 0.0 || p.x > 1.0 || p.y > 1.0 || p.z > 1.0) return;
	p.y = clamp(p.y, 0.5 / DAY_ROWS, 1.0 - 0.5 / DAY_ROWS) * 0.5;
	day_sky = textureLod(day_probes, p, 0.0);
	day_bounce = textureLod(day_probes, p + vec3(0.0, 0.5, 0.0), 0.0).rgb;
}

// `baked` holds the lightmap's irradiance, with 1 in alpha where a surface has one. The results go to
// IRRADIANCE and RADIANCE: Godot blends its sky with their colour by alpha, which leaves the open share.
void daylight(vec3 day_at, vec3 day_face, vec3 day_normal, vec3 to_eye, float day_rough, float ao, float day_gain, vec4 day_baked,
		out vec4 irradiance, out vec4 radiance) {
	vec4 day_sky;
	vec3 day_bounce;
	day_grid(day_at, day_face, day_sky, day_bounce);
	vec3 day_tint = mix(vec3(1.0), DAY_TINT, day_dusk);
	vec3 day_lamp = vec3(0.0);
	if (day_dusk > 0.5) {
		day_lamp = textureLod(day_lamps, (day_at - vec3(-48.0, -1.5, -39.0)) / vec3(96.0, 18.0, 90.0), 0.0).rgb * 5.0 * day_lamp_fill;
	}
	float day_open = clamp(day_sky.x + dot(day_sky.yzw, day_normal), 0.0, 1.0) * day_gain;
	day_open = min(day_open, 0.985) * (1.0 - day_baked.a);
	vec3 day_local = mix(day_bounce, day_baked.rgb, day_baked.a) * day_tint + day_lamp * (0.52 + 0.48 * day_normal.y);
	irradiance = vec4(day_local * 0.31831 / (1.0 - day_open), 1.0 - day_open);
	float day_seen = clamp(day_sky.x + dot(day_sky.yzw, reflect(-to_eye, day_normal)), 0.0, 1.0);
	day_seen = min(mix(day_seen * day_seen, day_seen, day_rough) * day_gain * ao, 0.985);
	day_local = day_bounce * 0.32 * day_tint + day_lamp * (0.25 + 0.45 * max(day_normal.y, 0.0));
	radiance = vec4(day_local * ao / (1.0 - day_seen), 1.0 - day_seen);
}
