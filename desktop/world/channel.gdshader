shader_type spatial;
#include "res://world/daylight.gdshaderinc"
#include "res://world/mirror.gdshaderinc"
// Harbour water, from src/world/ground.js.
uniform sampler2D grain : repeat_enable, filter_linear_mipmap;
uniform vec3 haze_colour;
uniform bool dusk;
varying vec2 at;
void vertex() {
	at = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xz;
}
void fragment() {
	vec2 a = texture(grain, at * 0.11 + TIME * vec2(0.011,0.006)).gr - 0.5;
	vec2 b = texture(grain, at.yx * 0.043 - TIME * vec2(0.007,0.004)).rg - 0.5;
	vec2 chop = texture(grain, at * vec2(0.61,1.41) + TIME * vec2(0.053,-0.12)).ga - 0.5;
	vec2 swell = (a * 0.20 + b * 0.18 + chop * 0.23) / (1.0 + length(VERTEX) * 0.004);
	NORMAL = normalize(mat3(VIEW_MATRIX) * vec3(swell.x, 1.0, swell.y));
	ROUGHNESS = clamp(0.21 + 0.20 * chop.r + 0.13 * b.y, 0.12, 0.33);
#if CURRENT_RENDERER == RENDERER_FORWARD_PLUS
	ALBEDO = vec3(0.0080, 0.0152, 0.0137);
	// The moored freighter, found along the reflected ray.
	vec3 eye = CAMERA_POSITION_WORLD - vec3(at.x, -2.0, at.y);
	vec3 ray = normalize(vec3(-eye.x, eye.y, -eye.z));
	ray.xy += swell * vec2(0.34, 0.75);
	float travel = (64.45 - at.y) / max(ray.z, 0.03);
	vec3 hit = vec3(at.x, -2.0, at.y) + ray * travel;
	float hull = smoothstep(0.0, 0.15, ray.z) * smoothstep(-39.0, -31.0, hit.x) * (1.0 - smoothstep(40.0, 49.0, hit.x))
		* (1.0 - smoothstep(8.5, 16.0, hit.y)) * (1.0 - smoothstep(64.4, 67.0, at.y));
	vec3 surface = vec3(0.039, 0.060, 0.076) * (dusk ? 0.23 : 1.0) * (1.0 + 1.68 * swell.y + 0.14 * sin(hit.x * 1.1 + hit.y * 0.8));
	if (mirror_gain > 0.0 && hull > 0.0) {
		vec2 uv = mirror_place(vec3(hit.x, max(hit.y, 0.42), hit.z));
		surface = mix(surface, min(textureLod(mirror, uv, 0.0).rgb, vec3(1.65)), 0.80 * mirror_fade(uv, 0.045) * smoothstep(-0.7, 0.8, hit.y));
	}
	float offset = mod(hit.x + 20.5, 9.0) - 4.5;
	float lamp = exp(-offset * offset * 3.1 - abs(hit.y - 7.0) * 0.59);
	surface += vec3(1.7, 0.83, 0.25) * lamp * float(dusk) * smoothstep(-0.02, 0.045, swell.x) * step(-17.0, hit.x) * step(hit.x, 39.0);
	surface *= 0.58 + 0.42 * smoothstep(0.0, 3.0, travel);
	float cover = hull * 0.98;
	float far = smoothstep(100.0, 244.0, length(eye));
	vec3 glow = mix(surface * cover, haze_colour, far);
	float left = (1.0 - cover) * (1.0 - far);
	ALBEDO *= left;
	// Keep the sun's glints short of the bloom, as the browser does.
	SPECULAR = 0.5 * left;
	IRRADIANCE = vec4(0.0);
	RADIANCE = vec4(0.0, 0.0, 0.0, 1.0 - left);
	EMISSION = glow;
#else
	ALBEDO = vec3(0.07, 0.14, 0.155);
#endif
}
