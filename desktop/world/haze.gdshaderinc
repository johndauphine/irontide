// Haze for transparent effects. film.glsl hazes each pixel by the distance of the solid thing behind it.
uniform vec4 fog; // As in film.gd.
uniform vec3 fog_colour;
uniform vec3 fog_sun;

// rgb: colour of the haze, a: its share.
vec4 haze_of(vec3 eye, vec3 ray, vec3 to_sun) {
	float reach = max(length(ray), 0.001), rise = ray.y * fog.y, toward = max(dot(ray / reach, to_sun), 0.0);
	float mean = abs(rise) > 0.001 ? (1.0 - exp(-clamp(rise, -8.0, 30.0))) / rise : 1.0;
	float tau = fog.x * exp(-max(eye.y, 0.0) * fog.y) * mean * max(reach - fog.z, 0.0);
	return vec4(fog_colour + fog_sun * (0.25 * toward * toward + 0.75 * pow(toward, 10.0)), 1.0 - exp(-tau));
}

// Gives an effect the haze of its own distance. What film.glsl will add for the solid `behind` it is taken off first.
// `colour` is premultiplied with `cover`. Both rays are in world space.
vec3 own_haze(vec3 colour, float cover, vec3 eye, vec3 ray, bool solid, vec3 behind, vec3 to_sun) {
	vec4 near = haze_of(eye, ray, to_sun);
	colour = colour * (1.0 - near.a) + near.rgb * near.a * cover;
	if (!solid) return colour;
	vec4 back = haze_of(eye, behind, to_sun);
	return (colour - back.rgb * back.a * cover) / max(1.0 - back.a, 0.05);
}
