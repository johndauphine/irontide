shader_type spatial;
render_mode unshaded, blend_premul_alpha, cull_disabled, depth_draw_never, skip_vertex_transform, fog_disabled;
// Particles of src/fx/particleShader.js. One row per particle, written at birth by blasts.gd.
// Premultiplied alpha lets smoke cover and sparks add in one sorted draw.
#include "res://world/daylight.gdshaderinc"
#include "res://world/haze.gdshaderinc"
uniform sampler2D births : filter_nearest, repeat_disable;
uniform sampler2D order : filter_nearest, repeat_disable;
uniform sampler2D frame_boxes : filter_nearest, repeat_disable;
uniform sampler2DArray main_page : filter_linear_mipmap, repeat_disable;
uniform sampler2DArray alpha_page : filter_linear_mipmap, repeat_disable;
uniform sampler2DArray low_page : filter_linear_mipmap, repeat_disable;
uniform sampler2DArray motion_page : filter_linear_mipmap, repeat_disable;
uniform sampler2D opaque_depth : hint_depth_texture, repeat_disable, filter_nearest;
uniform float now;
uniform vec3 sun_dir;
uniform vec3 sun_light;
uniform float sky;
uniform vec4 lamp_at[6]; // Position and range.
uniform vec4 lamp_light[6]; // Intensity.

varying vec2 coords;
varying float rise;
varying flat vec4 frames;
varying flat vec4 tint;
varying flat vec3 sun_side;
varying flat vec4 options; // Softness, colour book, heat, size.
varying flat vec3 glow;
varying flat vec4 around;
varying flat float lit;

vec3 travel(vec3 p, vec3 v, float g, float k, float t) {
	float e = (1.0 - exp(-k * t)) / k;
	return p + v * e + vec3(0.0, g * (t - e) / k, 0.0);
}
vec3 speed_at(vec3 v, float g, float k, float t) {
	float d = exp(-k * t);
	return v * d + vec3(0.0, g * (1.0 - d) / k, 0.0);
}

void vertex() {
	int slot = int(texelFetch(order, ivec2(INSTANCE_ID % 64, INSTANCE_ID / 64), 0).r + 0.5);
	vec4 a = texelFetch(births, ivec2(0, slot), 0), b = texelFetch(births, ivec2(1, slot), 0), c = texelFetch(births, ivec2(2, slot), 0);
	vec4 d = texelFetch(births, ivec2(3, slot), 0), paint = texelFetch(births, ivec2(4, slot), 0), e = texelFetch(births, ivec2(5, slot), 0);
	vec4 f = texelFetch(births, ivec2(6, slot), 0), g = texelFetch(births, ivec2(7, slot), 0), h = texelFetch(births, ivec2(8, slot), 0);
	float t = now - a.w, u = max(t, 0.0) / b.w;
	if (u >= 1.0 || t < 0.0) {
		POSITION = vec4(2.0, 2.0, 2.0, 1.0);
	} else {
		int mode = int(e.z) % 8;
		vec3 p = a.xyz, v = b.xyz;
		if (mode != 2) {
			float k = max(c.x, 0.02);
			if (c.w > 0.0 && t > c.w) {
				// After the ground hit most of the speed is lost and the rest slides on.
				vec3 bounce = speed_at(b.xyz, c.y, k, c.w) * vec3(0.45, -0.32, 0.45);
				p = travel(travel(a.xyz, b.xyz, c.y, k, c.w), bounce, c.y, k * 1.6, t - c.w);
				v = speed_at(bounce, c.y, k * 1.6, t - c.w);
				if (p.y < c.z) {
					p.y = c.z;
					v = vec3(v.x, 0.0, v.z) * 0.3 + 1e-4;
				}
			} else {
				p = travel(a.xyz, b.xyz, c.y, k, t);
				v = speed_at(b.xyz, c.y, k, t);
			}
			if (f.z > 0.0) {
				vec3 q = p * 0.9 + h.z * 37.0;
				p += vec3(sin(q.y * 1.7 + now * 0.6) + sin(q.z * 2.9 + 1.3), 0.6 * sin(q.z * 1.9 + now * 0.5) + 0.4 * sin(q.x * 3.1),
					sin(q.x * 1.6 - now * 0.7) + sin(q.y * 2.7 + 4.1)) * f.z * min(t, 1.0 + 0.4 * t);
			}
		}
		float size = mix(d.x, d.y, pow(u, d.z)), along = size;
		float fade = smoothstep(0.0, max(g.x, 1e-4), u) * (1.0 - smoothstep(g.y, 1.0, u));
		vec3 center = (VIEW_MATRIX * vec4(p, 1.0)).xyz, right, up;
		if (mode == 1 || mode == 2) {
			vec3 w = mat3(VIEW_MATRIX) * v;
			float speed = length(w);
			vec3 axis = speed > 1e-5 ? w / speed : vec3(0.0, 1.0, 0.0), eye = normalize(-center + 1e-5), side = cross(axis, eye);
			float seen = length(side);
			right = seen > 1e-3 ? side / seen : vec3(1.0, 0.0, 0.0);
			up = axis;
			along = size * h.x + (mode == 1 ? speed * d.w * 0.5 : 0.0);
			if (mode == 2) {
				// Seen end-on the picture would collapse to a line, so it leans toward the viewer.
				up = normalize(mix(cross(eye, right), axis, smoothstep(0.0, 0.6, seen)));
				along *= mix(0.45, 1.0, smoothstep(0.0, 0.7, seen));
			}
		} else {
			float turn = f.x + f.y * t;
			right = vec3(cos(turn), sin(turn), 0.0);
			up = vec3(-right.y, right.x, 0.0);
		}
		float frame = e.w >= 0.0 ? min(pow(u, e.w) * (e.y - 1.0), max(e.y - 1.001, 0.0)) : mod(t * -e.w + h.z * e.y, e.y);
		float whole = floor(frame);
		frames = vec4(e.x + whole, e.x + (e.w >= 0.0 ? min(whole + 1.0, e.y - 1.0) : mod(whole + 1.0, e.y)), frame - whole, h.y);
		// Half of the particles are mirrored, which doubles the variety of every flipbook.
		vec2 flip = vec2(fract(h.z * 7.31) > 0.5 ? -1.0 : 1.0, 1.0);
		vec4 box0 = texelFetch(frame_boxes, ivec2(int(frames.x + 0.5), 0), 0), box1 = texelFetch(frame_boxes, ivec2(int(frames.y + 0.5), 0), 0);
		vec2 corner = mix(min(box0.xy, box1.xy), max(box0.zw, box1.zw), VERTEX.xy * flip * 0.5 + 0.5) * flip;
		VERTEX = center + right * corner.x * size + up * (corner.y + g.w) * along;
		rise = c.z > -1e5 ? (p.y - c.z + dot(VIEW_MATRIX[1].xyz, VERTEX - center)) / (along * 0.55) + 0.06 : 1.0;
		vec3 sun = mat3(VIEW_MATRIX) * sun_dir;
		sun_side = vec3(dot(sun, right) * flip.x, dot(sun, up), dot(sun, cross(right, up)));
		coords = vec2(corner.x * flip.x, corner.y) * 0.5 + 0.5;
		tint = vec4(paint.rgb, paint.a * fade);
		// Sparks cool from white through orange to a dull red.
		if (mode == 1 && e.z > 7.5) tint.rgb *= pow(vec3(1.0, 0.36, 0.10), vec3(u * u * 0.4 + u));
		options = vec4(max(g.z, 0.001), step(7.5, e.z), f.w * fade, size);
		lit = h.w;
		glow = vec3(0.0);
		around = vec4(0.0, 0.0, 0.0, 1.0);
		if (options.y < 0.5) {
			for (int i = 0; i < 6; i++) {
				vec3 to = lamp_at[i].xyz - p;
				float range = max(dot(to, to), 0.09 + size * size * 0.25);
				float edge = clamp(1.0 - pow(sqrt(range) / max(lamp_at[i].w, 0.01), 4.0), 0.0, 1.0);
				glow += lamp_light[i].rgb * edge * edge / range;
			}
			vec4 open;
			day_grid(p, vec3(0.0), open, around.rgb);
			around.a = clamp(open.x, 0.0, 1.0);
		}
		POSITION = PROJECTION_MATRIX * vec4(VERTEX, 1.0);
	}
}

vec4 page(sampler2DArray book, vec2 uv, float layer) {
	return texture(book, vec3(uv.x, 1.0 - uv.y, layer));
}

void fragment() {
	float z = textureLod(opaque_depth, SCREEN_UV, 0.0).r;
	vec4 scene = INV_PROJECTION_MATRIX * vec4(SCREEN_UV * 2.0 - 1.0, z, 1.0);
	float soft = clamp((VERTEX.z - scene.z / max(scene.w, 1e-6)) / options.x, 0.0, 1.0);
	if (soft * tint.a < 0.002) discard;
	vec3 colour;
	float cover = 0.0;
	if (options.y > 0.5) {
		vec3 s = mix(page(main_page, coords, frames.x).rgb, page(main_page, coords, frames.y).rgb, frames.z);
		colour = s * s * tint.rgb * tint.a * soft;
	} else {
		soft *= smoothstep(0.12, 0.12 + min(options.w * 0.7, 1.2), -VERTEX.z) * smoothstep(0.0, 1.0, rise);
		// Slide both frames along the simulated motion, then blend. That hides the low frame rate.
		vec2 low = mix(page(low_page, coords, frames.x).rg, page(low_page, coords, frames.y).rg, frames.z);
		vec2 at0 = coords - (page(motion_page, coords, frames.x).rg * 2.0 - 1.0039) * frames.w * frames.z;
		vec2 at1 = coords + (page(motion_page, coords, frames.y).rg * 2.0 - 1.0039) * frames.w * (1.0 - frames.z);
		vec3 m = mix(page(main_page, at0, frames.x).rgb, page(main_page, at1, frames.y).rgb, frames.z);
		float opacity = mix(page(alpha_page, at0, frames.x).r, page(alpha_page, at1, frames.y).r, frames.z);
		vec2 border = smoothstep(vec2(0.0), vec2(0.03), coords) * smoothstep(vec2(1.0), vec2(0.97), coords);
		float edge = border.x * border.y;
		cover = clamp(opacity * tint.a * soft * edge, 0.0, 1.0);
		float sides = 0.5 * (m.r + m.b), front = mix(max(sides, low.r), 1.0, 0.4);
		vec3 way = sun_side * sun_side;
		float sun = way.x * (sun_side.x > 0.0 ? m.r : m.b) + way.y * (sun_side.y > 0.0 ? low.r : sides * 0.7) + way.z * (sun_side.z > 0.0 ? front : low.g);
		// Smoke scatters forward, so it glows when the sun is behind it.
		float phase = 0.85 + 1.5 * pow(max(dot(normalize(VERTEX), mat3(VIEW_MATRIX) * sun_dir), 0.0), 5.0);
		vec3 light = sun_light * sun * phase * lit + around.rgb * 0.31831 * sides + glow * front * 0.20
			+ (vec3(0.80, 0.98, 1.22) * sky * (0.65 * low.r + 0.35 * sides) + sun_light * 0.10 * sides) * around.a;
		colour = tint.rgb * light * cover;
		if (options.z > 0.0) {
			float heat = m.g * soft * edge;
			colour += options.z * vec3(heat * heat * 1.3 + heat * 0.10, pow(heat, 2.5) * 0.62 + heat * 0.012, pow(heat, 4.6) * 0.22);
		}
	}
	mat3 turn = mat3(INV_VIEW_MATRIX);
	ALBEDO = own_haze(colour, cover, CAMERA_POSITION_WORLD, turn * VERTEX, z > 0.0, turn * scene.xyz / max(scene.w, 1e-6), sun_dir);
	ALPHA = cover;
}
