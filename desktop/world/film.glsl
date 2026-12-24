#[compute]
#version 450
// Haze, light meter and exposure of src/render/post.js, on the resolved HDR picture.
// Mode 0 measures the light into one number. Mode 1 applies haze and exposure to every pixel.
layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
layout(rgba16f, set = 0, binding = 0) uniform image2D picture;
layout(set = 0, binding = 1) uniform sampler2D depths;
layout(set = 0, binding = 2, std430) restrict buffer Meter { float exposure; } meter;
layout(set = 0, binding = 3, std140) uniform Frame {
	mat4 view_to_world;
	vec4 lens; // tan(half fov) x and y, then the two depth terms of the projection
	vec4 fog; // density, 1 / height, clear metres before the eye, unused
	vec4 fog_colour;
	vec4 fog_sun;
	vec4 sun;
	vec4 rate; // blend, key, jump, unused
} frame;
layout(push_constant, std430) uniform Pass { ivec2 size; int mode; int pad; } pass;

vec3 hazed(vec3 colour, vec2 uv) {
	float d = textureLod(depths, uv, 0.0).r;
	if (d <= 0.0) return colour; // The sky draws its own horizon.
	float z = frame.lens.w / max(d + frame.lens.z, 1e-6);
	vec3 ray = mat3(frame.view_to_world) * (vec3((uv * 2.0 - 1.0) * vec2(1.0, -1.0) * frame.lens.xy, -1.0) * z);
	float range = length(ray);
	vec3 dir = ray / max(range, 1e-3);
	float k = frame.fog.y, rise = ray.y * k;
	float start = exp(-max(frame.view_to_world[3].y, 0.0) * k);
	float mean = abs(rise) > 1e-3 ? (1.0 - exp(-clamp(rise, -8.0, 30.0))) / rise : 1.0;
	float tau = frame.fog.x * start * mean * max(range - frame.fog.z, 0.0);
	float toward = max(dot(dir, frame.sun.xyz), 0.0);
	vec3 haze = frame.fog_colour.rgb + frame.fog_sun.rgb * (0.25 * toward * toward + 0.75 * pow(toward, 10.0));
	return mix(colour, haze, 1.0 - exp(-tau));
}

void main() {
	if (pass.mode == 1) {
		ivec2 at = ivec2(gl_GlobalInvocationID.xy);
		if (any(greaterThanEqual(at, pass.size))) return;
		vec4 c = imageLoad(picture, at);
		c.rgb = hazed(c.rgb, (vec2(at) + 0.5) / vec2(pass.size));
		// White balance slightly toward the sun, as in the browser's composite pass.
		c.rgb *= vec3(1.0, 1.0, 1.03) * meter.exposure;
		imageStore(picture, at, c);
		return;
	}
	if (gl_GlobalInvocationID.xy != uvec2(0)) return;
	float sum = 0.0, weight = 0.0;
	for (int y = 0; y < 8; y++) for (int x = 0; x < 12; x++) {
		vec2 uv = (vec2(x, y) + 0.5) / vec2(12.0, 8.0);
		vec2 c = uv - vec2(0.5, 0.55);
		float w = exp(-dot(c, c) * 5.0);
		vec3 around = vec3(0.0);
		for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
			vec2 at = uv + vec2(i, j) * vec2(0.011, 0.018);
			around += min(hazed(imageLoad(picture, ivec2(at * vec2(pass.size))).rgb, at), vec3(400.0));
		}
		sum += log2(clamp(dot(around / 25.0, vec3(0.2126, 0.7152, 0.0722)), 0.004, 6.0)) * w;
		weight += w;
	}
	// Half of the difference is corrected, so interiors stay darker than the yard.
	float goal = clamp(frame.rate.y * exp2(-0.5 * (sum / weight + 1.0)), 0.55, 2.6);
	float last = meter.exposure;
	meter.exposure = last > 0.0 && frame.rate.z < 0.5 ? mix(last, goal, min(1.0, goal < last ? frame.rate.x * 1.8 : frame.rate.x)) : goal;
}
