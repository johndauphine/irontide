shader_type sky;
uniform sampler2D panorama : filter_linear, repeat_enable;
uniform vec3 direction;
uniform bool dusk;
uniform bool linear_light;

void sky() {
	float altitude = degrees(asin(clamp(EYEDIR.y, -1.0, 1.0)));
	vec2 at = vec2(atan(EYEDIR.z, EYEDIR.x) / TAU + 0.5, (90.0 - max(altitude, 0.1)) / 96.0);
	vec3 code = texture(panorama, at).rgb;
	code *= code;
	vec3 radiance = code / max(1.0 - code, vec3(0.012));
	float sun = max(dot(EYEDIR, direction), 0.0);
	vec3 haze = dusk ? vec3(0.09, 0.15, 0.24) : vec3(0.49, 0.58, 0.66);
	vec3 amber = dusk ? vec3(1.0, 0.31, 0.08) : vec3(1.0, 0.79, 0.5);
	radiance *= dusk ? vec3(0.11, 0.18, 0.32) : vec3(0.49, 0.65, 0.8);
	radiance += amber * exp(-abs(altitude-5.0)*0.10) * (0.1 + 0.9 * pow(sun,4.0));
	radiance += amber * (9.0 * smoothstep(0.99987, 0.99996, sun) + 1.9 * pow(sun, 510.0));
	radiance = mix(haze, radiance, smoothstep(-1.0, 7.0, altitude));
	radiance = mix(haze * 0.16, radiance, smoothstep(-6.0, -0.5, altitude));
	COLOR = linear_light ? radiance * (dusk ? 0.69 : 0.83) : sqrt(radiance / (radiance + 0.54));
}
