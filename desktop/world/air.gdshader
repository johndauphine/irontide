shader_type spatial;
render_mode unshaded, blend_mix, cull_disabled, depth_draw_never, skip_vertex_transform;

// Packed rows 0..8 come directly from src/fx/ParticlePool.js. Row 9 adds
// view-distance and haze wrapping. The book sheets are the web game's original
// WebP assets, unmodified, so their V axis is inverted when sampling.
uniform sampler2D births : filter_nearest, repeat_disable;
uniform sampler2D frame_boxes : filter_nearest, repeat_disable;
uniform sampler2D main_sheet : filter_linear_mipmap, repeat_disable;
uniform sampler2D alpha_sheet : filter_linear_mipmap, repeat_disable;
uniform sampler2D low_sheet : filter_linear_mipmap, repeat_disable;
uniform sampler2D motion_sheet : filter_linear_mipmap, repeat_disable;
uniform vec2 grid;
uniform float start;
uniform float period;
uniform float elapsed;
uniform vec3 sun_dir;
uniform vec3 sun_light;
uniform float sky;
uniform int detail;
uniform float gain;

#if CURRENT_RENDERER == RENDERER_FORWARD_PLUS
uniform sampler2D opaque_depth : hint_depth_texture, repeat_disable, filter_nearest;
#include "res://world/haze.gdshaderinc"
varying flat float softness;
#endif

varying vec2 coords;
varying flat vec4 frames;
varying flat vec4 tint;
varying flat vec3 lighting;
varying flat vec2 emission;
varying float rise;

vec4 row(int slot, int column) {
	return texelFetch(births, ivec2((slot % 32) * 10 + column, slot / 32), 0);
}

void vertex() {
	vec4 a = row(INSTANCE_ID, 0), b = row(INSTANCE_ID, 1);
	float t = mod(elapsed - a.w, period);
	float u = t / b.w;
	if (u >= 1.0) {
		VERTEX = vec3(0.0, 0.0, 1.0);
	} else {
		vec4 c = row(INSTANCE_ID, 2), d = row(INSTANCE_ID, 3);
		vec4 colour = row(INSTANCE_ID, 4), e = row(INSTANCE_ID, 5);
		vec4 f = row(INSTANCE_ID, 6), g = row(INSTANCE_ID, 7);
		vec4 h = row(INSTANCE_ID, 8), extra = row(INSTANCE_ID, 9);
		float k = max(c.x, 0.02), decay = exp(-k * t), travel = (1.0 - decay) / k;
		vec3 p = a.xyz + b.xyz * travel;
		p.y += c.y * (t - travel) / k;
		float seed = h.z;
		if (f.z > 0.0) {
			vec3 q = p * 0.9 + seed * 37.0;
			vec3 swirl = vec3(sin(q.y * 1.7 + elapsed * 0.6) + sin(q.z * 2.9 + 1.3),
				0.6 * sin(q.z * 1.9 + elapsed * 0.5) + 0.4 * sin(q.x * 3.1),
				sin(q.x * 1.6 - elapsed * 0.7) + sin(q.y * 2.7 + 4.1));
			p += swirl * f.z * min(t, 1.0 + 0.4 * t);
		}
		if (extra.y > 0.5) p.xz += 48.0 * round((CAMERA_POSITION_WORLD.xz - p.xz) / 48.0);
		vec3 center = (VIEW_MATRIX * vec4(p, 1.0)).xyz;
		float distance_to_eye = length(center);
		float size = mix(d.x, d.y, pow(u, d.z));
		float fade = smoothstep(0.0, max(g.x, 0.0001), u) * (1.0 - smoothstep(g.y, 1.0, u));
		fade *= 1.0 - smoothstep(extra.x * 0.9, extra.x, distance_to_eye);
		fade *= smoothstep(0.12, 0.12 + min(size * 0.7, 1.2), -center.z);
		float rotation = f.x + f.y * t;
		vec3 right = vec3(cos(rotation), sin(rotation), 0.0);
		vec3 up = vec3(-right.y, right.x, 0.0);
		float length_along = size;
		bool ember = e.z > 7.5;
		if (ember) {
			vec3 velocity = b.xyz * decay + vec3(0.0, c.y * travel, 0.0);
			up = normalize(mat3(VIEW_MATRIX) * velocity);
			right = normalize(cross(up, normalize(-center)) + vec3(0.00001));
			length_along = size * h.x + length(velocity) * d.w * 0.5;
			colour.rgb *= pow(vec3(1.0, 0.36, 0.10), vec3(u * u * 0.4 + u));
		}
		float frame = e.w >= 0.0 ? pow(u, e.w) * (e.y - 1.0) : mod(t * -e.w + seed * e.y, e.y);
		float first = floor(frame);
		float second = e.w >= 0.0 ? min(first + 1.0, e.y - 1.0) : mod(first + 1.0, e.y);
		frames = vec4(e.x + first - start, e.x + second - start, fract(frame), h.y);
		vec4 box0 = texelFetch(frame_boxes, ivec2(int(e.x + first), 0), 0);
		vec4 box1 = texelFetch(frame_boxes, ivec2(int(e.x + second), 0), 0);
		vec2 corner = mix(min(box0.xy, box1.xy), max(box0.zw, box1.zw), VERTEX.xy + 0.5);
		coords = corner * 0.5 + 0.5;
		right *= fract(seed * 7.31) > 0.5 ? -1.0 : 1.0;
		// Extend the hot base down into the open barrel. The web bloom and
		// soft depth pass normally hide the gap below a rising flame.
		float anchor = g.w;
		if (h.w > 0.5) {
			anchor -= 0.27;
			length_along *= 1.35;
		}
		vec3 offset = right * corner.x * size + up * (corner.y + anchor) * length_along;
		rise = c.z > -1e5 ? (p.y - c.z + dot(VIEW_MATRIX[1].xyz, offset)) / (length_along * 0.55) + 0.06 : 1.0;
		vec3 sun = mat3(VIEW_MATRIX) * sun_dir;
		lighting = vec3(dot(sun,right), dot(sun,up), sun.z);
		tint = vec4(colour.rgb, colour.a * fade * gain);
		emission = vec2(h.w * f.w * fade, ember ? 1.0 : 0.0);
#if CURRENT_RENDERER == RENDERER_FORWARD_PLUS
		softness = max(g.z, 0.001);
#endif
		VERTEX = fade > 0.001 ? center + offset : vec3(0.0, 0.0, 1.0);
	}
}

vec2 tile(vec2 uv, float frame) {
	vec2 cell = vec2(mod(frame, grid.x), floor(frame / grid.x));
	return (cell + clamp(vec2(uv.x, 1.0-uv.y), vec2(0.006), vec2(0.994))) / grid;
}

void fragment() {
	vec2 a = tile(coords, frames.x);
	vec3 colour;
	float cover;
	if (emission.y > 0.5) {
		vec3 sprite = texture(main_sheet, a).rgb;
		colour = tint.rgb;
		cover = clamp(sprite.r * sprite.r * tint.a, 0.0, 1.0);
	} else {
		vec2 b = tile(coords, frames.y);
		float weight = frames.z;
		vec2 low = vec2(0.65);
		if (detail > 0) {
			low = mix(texture(low_sheet, a).rg, texture(low_sheet, b).rg, weight);
			vec2 flow0 = (texture(motion_sheet, a).rg * 2.0 - 1.0039) * frames.w;
			vec2 flow1 = (texture(motion_sheet, b).rg * 2.0 - 1.0039) * frames.w;
			a = tile(coords - flow0 * weight, frames.x);
			b = tile(coords + flow1 * (1.0-weight), frames.y);
		}
		vec3 m = mix(texture(main_sheet, a).rgb, texture(main_sheet, b).rgb, weight);
		float opacity = mix(texture(alpha_sheet, a).r, texture(alpha_sheet, b).r, weight);
		vec2 border = smoothstep(vec2(0.0), vec2(0.03), min(coords, 1.0-coords));
		float edge = border.x * border.y * smoothstep(0.0, 1.0, rise);
		cover = opacity * tint.a * edge;
		float sides = 0.5 * (m.r + m.b);
		float front = mix(max(sides, low.r), 1.0, 0.4);
		vec3 way = lighting * lighting;
		float sun = way.x * (lighting.x > 0.0 ? m.r : m.b) + way.y * (lighting.y > 0.0 ? low.r : sides*0.7)
			+ way.z * (lighting.z > 0.0 ? front : low.g);
		float forward = max(dot(normalize(VERTEX), mat3(VIEW_MATRIX)*sun_dir), 0.0);
		float phase = 0.85 + 1.5 * pow(forward, 5.0);
		colour = tint.rgb * (sun_light * (sun * phase + 0.10 * sides)
			+ vec3(0.80, 0.98, 1.22) * sky * (0.65 * low.r + 0.35 * sides));
		if (emission.x > 0.0) {
			float heat = m.g * edge;
			vec3 flame = emission.x * vec3(heat*heat*1.3 + heat*0.10,
				pow(heat,2.5)*0.62 + heat*0.012, pow(heat,4.6)*0.22);
			float alpha = min(1.0, cover + 1.0 - exp(-flame.r));
			// Preserve radiance above 1 for Forward+ tone mapping and glow.
			// Compress the hot core earlier for the LDR Compatibility target.
			float shoulder = OUTPUT_IS_SRGB ? 1.0 : 0.36;
			colour = (colour*cover + flame / (1.0 + flame * shoulder)) / max(alpha, 0.0001);
			cover = alpha;
		}
	}
	ALBEDO = OUTPUT_IS_SRGB ? sqrt(max(colour, vec3(0.0))) : colour;
#if CURRENT_RENDERER == RENDERER_FORWARD_PLUS
	// Match the original per-particle soft depth distances without forcing
	// a screen-depth copy on the integrated-GPU Compatibility path.
	float z = textureLod(opaque_depth, SCREEN_UV, 0.0).r;
	vec4 scene = INV_PROJECTION_MATRIX * vec4(SCREEN_UV * 2.0 - 1.0, z, 1.0);
	float behind = -scene.z / max(scene.w, 1e-6);
	mat3 turn = mat3(INV_VIEW_MATRIX);
	ALBEDO = own_haze(ALBEDO, 1.0, CAMERA_POSITION_WORLD, turn * VERTEX, z > 0.0, turn * scene.xyz / max(scene.w, 1e-6), sun_dir);
	cover *= clamp((behind + VERTEX.z) / softness, 0.0, 1.0);
#endif
	ALPHA = clamp(cover, 0.0, 1.0);
}
