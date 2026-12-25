shader_type sky;
// The photographic sky of src/render/sky.js. The cubemap pass draws the version that lights the level.
uniform sampler2D panorama : filter_linear, repeat_enable;
uniform sampler2D coast : filter_linear, repeat_enable;
uniform vec3 direction;
uniform vec3 haze_colour;
uniform vec3 ground;
uniform bool dusk;
uniform bool linear_light;

vec3 classic(vec3 eye) {
	float altitude = degrees(asin(clamp(eye.y, -1.0, 1.0)));
	vec2 at = vec2(atan(eye.z, eye.x) / TAU + 0.5, (90.0 - max(altitude, 0.1)) / 96.0);
	vec3 code = texture(panorama, at).rgb;
	code *= code;
	vec3 radiance = code / max(1.0 - code, vec3(0.012));
	float sun = max(dot(eye, direction), 0.0);
	vec3 haze = dusk ? vec3(0.09, 0.15, 0.24) : vec3(0.49, 0.58, 0.66);
	vec3 amber = dusk ? vec3(1.0, 0.31, 0.08) : vec3(1.0, 0.79, 0.5);
	radiance *= dusk ? vec3(0.11, 0.18, 0.32) : vec3(0.49, 0.65, 0.8);
	radiance += amber * exp(-abs(altitude-5.0)*0.10) * (0.1 + 0.9 * pow(sun,4.0));
	radiance += amber * (9.0 * smoothstep(0.99987, 0.99996, sun) + 1.9 * pow(sun, 510.0));
	radiance = mix(haze, radiance, smoothstep(-1.0, 7.0, altitude));
	radiance = mix(haze * 0.16, radiance, smoothstep(-6.0, -0.5, altitude));
	return sqrt(radiance / (radiance + 0.54));
}

void sky() {
	if (!linear_light) {
		COLOR = classic(EYEDIR);
	} else {
		float elevation = degrees(asin(clamp(EYEDIR.y, -1.0, 1.0)));
		vec2 at = vec2(atan(EYEDIR.z, EYEDIR.x) / TAU + 0.5, (90.0 - max(elevation, 0.4)) / 96.0);
		vec3 code = textureLod(panorama, at, 0.0).rgb;
		code *= code;
		vec3 light = code / max(1.0 - code, vec3(0.012)) * 0.62;
		float toward = dot(EYEDIR, direction);
		float low = exp(-max(elevation, 0.0) * 0.055);
		vec3 late = mix(vec3(0.66, 0.80, 0.94), mix(vec3(0.86, 0.90, 0.96), vec3(1.42, 1.06, 0.74), smoothstep(0.1, 0.98, toward)), low);
		light = mix(light, vec3(dot(light, vec3(0.2126, 0.7152, 0.0722))), 0.06);
		if (AT_CUBEMAP_PASS) {
			light = min(light * mix(vec3(0.92), late, 0.55), vec3(9.0));
			light = mix(ground, light, smoothstep(-3.0, 0.0, elevation));
			COLOR = light * (dusk ? vec3(0.26, 0.34, 0.47) : vec3(1.0));
		} else {
			light *= late;
			if (dusk) {
				light *= vec3(0.16, 0.25, 0.44);
				light += vec3(0.84, 0.26, 0.07) * exp(-abs(elevation - 5.0) * 0.10) * (0.1 + 0.9 * pow(max(toward, 0.0), 4.0));
			}
			vec3 disc = dusk ? vec3(1.0, 0.35, 0.10) : vec3(1.0, 0.76, 0.50);
			light += disc * (900.0 * smoothstep(0.99990, 0.99996, toward) + 1.6 * pow(max(toward, 0.0), 900.0) + 0.35 * pow(max(toward, 0.0), 90.0));
			float t = max(toward, 0.0);
			vec3 haze = haze_colour + (dusk ? vec3(0.34, 0.165, 0.090) : vec3(0.95, 0.74, 0.50)) * (0.25 * t * t + 0.75 * pow(t, 10.0));
			light = mix(haze, light, 0.8 * smoothstep(-1.0, 9.0, elevation) + 0.2 * smoothstep(-0.5, 1.0, elevation));
			if (elevation < 13.0) {
				// Two banks across the harbour.
				vec2 ridge = textureLod(coast, vec2(at.x, 0.5), 0.0).rg * vec2(11.8, 8.7) - vec2(0.64, 0.95);
				vec2 land = 1.0 - smoothstep(ridge - 0.09, ridge + 0.09, vec2(elevation));
				float foothills = smoothstep(-1.4, 3.2, elevation);
				vec3 granite = mix(haze, haze_colour * vec3(0.53, 0.63, 0.78), 0.49 * foothills);
				light = mix(light, granite, land.x * 0.53);
				light = mix(light, granite * (0.92 - 0.17 * foothills), land.y * 0.71);
			}
			COLOR = light;
		}
	}
}
