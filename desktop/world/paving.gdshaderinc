// Paving of the browser game, a direct port of GROUND in src/world/ground.js: two asphalts, slabs,
// dirt and gravel blended by a control map and by the height of each texture, then rain.
struct Paving { vec3 colour; vec3 orh; vec2 bend; };

Paving paving_layer(sampler2DArray paint, sampler2DArray rough_map, sampler2DArray slope_map, vec2 at, vec2 dx, vec2 dy, float page, float size, float turn) {
	float c = cos(turn), s = sin(turn);
	mat2 spin = mat2(vec2(c, -s), vec2(s, c));
	vec2 uv = spin * at / size, gx = spin * dx / size, gy = spin * dy / size;
	Paving g;
	g.colour = textureGrad(paint, vec3(uv, page), gx, gy).rgb;
	g.orh = textureGrad(rough_map, vec3(uv, page), gx, gy).rgb;
	vec2 bend = textureGrad(slope_map, vec3(uv, page), gx, gy).ga * 2.0 - 1.0;
	vec2 slope = vec2(bend.x, -bend.y) * spin;
	g.bend = vec2(slope.x, -slope.y);
	return g;
}

Paving paving_mix(Paving a, Paving b, float share, float softness) {
	float t = smoothstep(-softness, softness, share * 2.0 - 1.0 + (b.orh.b - a.orh.b) * 0.7);
	a.colour = mix(a.colour, b.colour, t);
	a.orh = mix(a.orh, b.orh, t);
	a.bend = mix(a.bend, b.bend, t);
	return a;
}

void paving(vec2 at, vec2 dx, vec2 dy, sampler2DArray paint, sampler2DArray rough_map, sampler2DArray slope_map, sampler2D noise,
		sampler2D control_map, vec4 place, vec4 pages_of, float fine_asphalt, float night,
		out vec3 colour, out vec3 arm, out vec2 bend, out float damp, out float puddle, out vec2 ripple) {
	vec4 broad = texture(noise, at * 0.021), mid = texture(noise, at * 0.093 + 0.37), fine = texture(noise, at * 0.45);
	vec3 control = texture(control_map, (at - place.xy) * place.zw).rgb;
	Paving g = paving_layer(paint, rough_map, slope_map, at, dx, dy, pages_of.x, 3.2, 0.0);
	// A second copy, turned and scaled, hides the repetition.
	float other = smoothstep(0.35, 0.65, mid.g * 0.6 + broad.r * 0.4);
	if (other > 0.01) {
		Paving newer = paving_layer(paint, rough_map, slope_map, at + 7.3, dx, dy, fine_asphalt, 3.7, 0.9);
		newer.colour *= vec3(0.50, 0.51, 0.51);
		g = paving_mix(g, newer, other, 0.7);
	}
	g.colour *= vec3(0.88, 0.87, 0.90);
	if (control.r > 0.01) {
		Paving slab = paving_layer(paint, rough_map, slope_map, at, dx, dy, pages_of.y, 3.4, 0.0);
		Paving turned = paving_layer(paint, rough_map, slope_map, at + 11.7, dx, dy, pages_of.y, 4.6, 1.5708);
		slab = paving_mix(slab, turned, smoothstep(0.42, 0.58, mid.r), 0.4);
		slab.colour = mix(vec3(0.30, 0.295, 0.285), slab.colour, 0.6) * vec3(0.60, 0.575, 0.53);
		vec2 joint = abs(fract(at / 4.0) - 0.5) * 4.0, wide = max(abs(dx) + abs(dy), vec2(0.004));
		float seam = max(smoothstep(1.985 - wide.x, 1.99 + wide.x, joint.x), smoothstep(1.985 - wide.y, 1.99 + wide.y, joint.y));
		slab.colour *= 1.0 - seam * 0.62;
		slab.orh.b *= 1.0 - seam;
		g = paving_mix(g, slab, control.r, 0.12);
	}
	float dirt_share = clamp(smoothstep(0.60, 0.95, broad.g * 0.55 + mid.r * 0.5) * 0.75, 0.0, 1.0) * (1.0 - control.r * 0.75);
	if (dirt_share > 0.01) {
		Paving dirt = paving_layer(paint, rough_map, slope_map, at, dx, dy, pages_of.w, 2.4, 0.4);
		dirt.colour *= vec3(0.86, 0.80, 0.72);
		g = paving_mix(g, dirt, dirt_share, 0.35);
	}
	if (control.g > 0.01) {
		Paving gravel = paving_layer(paint, rough_map, slope_map, at, dx, dy, pages_of.z, 2.2, 0.0);
		Paving soil = paving_layer(paint, rough_map, slope_map, at + 5.1, dx, dy, pages_of.w, 3.1, 2.1);
		gravel = paving_mix(gravel, soil, smoothstep(0.35, 0.65, mid.g), 0.4);
		gravel.colour *= vec3(0.88, 0.82, 0.74);
		g = paving_mix(g, gravel, control.g, 0.22);
	}
	colour = g.colour;
	bend = g.bend;
	float rough = g.orh.g;
	// Sand film, large tone changes and worn, smoother lanes.
	float film = smoothstep(0.45, 0.85, broad.a * 0.2 + mid.g * 0.5 + broad.r * 0.35);
	colour = mix(colour, vec3(0.205, 0.172, 0.132), film * 0.42 * (1.0 - g.orh.b * 0.5));
	colour *= (0.74 + 0.5 * broad.r) * (0.88 + 0.24 * fine.g);
	if (at.y > 32.5) {
		// The crane lane: polished wheel paths, painted edges and an exclusion strip.
		float pixel = clamp(abs(dx.y) + abs(dy.y), 0.012, 0.32);
		float rail = min(abs(at.y - 39.65), abs(at.y - 43.50));
		float boundary = 1.0 - smoothstep(0.08 - pixel, 0.08 + pixel, rail);
		float slash = abs(fract((at.x + at.y) * 0.61) - 0.5);
		float hatch = (1.0 - smoothstep(0.11 - pixel, 0.11 + pixel, slash)) * smoothstep(43.54, 43.63, at.y) * (1.0 - smoothstep(44.65, 44.78, at.y));
		float line = max(boundary, hatch) * smoothstep(0.29, 0.60, fine.a * 0.7 + mid.b * 0.3);
		float tyre = abs(abs(at.y - 41.48 + 0.29 * sin(at.x * 0.22)) - 1.03);
		float tread = 1.0 - smoothstep(0.11, 0.41 + pixel, tyre + (fine.r - 0.5) * 0.19);
		colour *= 1.0 - tread * 0.38;
		rough *= 1.0 - 0.31 * tread;
		colour = mix(colour, vec3(0.41, 0.245, 0.039), 0.87 * line);
		vec2 truck = abs(mat2(vec2(0.997, -0.078), vec2(0.078, 0.997)) * (at - vec2(11.85, 37.65))) / vec2(6.2, 1.45);
		vec2 loader = abs(mat2(vec2(0.996, -0.087), vec2(0.087, 0.996)) * (at - vec2(-11.92, 37.56))) / vec2(3.6, 1.58);
		colour *= 0.49 + 0.51 * smoothstep(0.64, 1.29, min(max(truck.x, truck.y), max(loader.x, loader.y)));
	}
	float outdoors = max(step(10.04, at.y), max(step(at.y, -14.1), max(step(at.x, -18.2), step(24.2, at.x))));
	float rain = outdoors * mix(0.38, 1.0, night) * (1.0 - 0.8 * control.g);
	float depression = broad.g * 0.54 + mid.r * 0.33 + fine.b * 0.13;
	float runoff = 1.0 - smoothstep(0.12, 1.35, min(abs(at.y - 13.95), min(abs(at.y + 16.38), abs(at.y + 22.0))));
	float pool = max(control.b * 1.14, rain * (1.45 * depression - 0.36 + 0.17 * runoff));
	pool += (mid.a - 0.5) * 0.17 + (fine.g - 0.5) * 0.09 - g.orh.b * 0.29;
	damp = smoothstep(0.03, 0.53, pool);
	puddle = smoothstep(0.47, 0.59, pool);
	ripple = (mid.rg - 0.5) * 0.004 + (fine.rg - 0.5) * 0.005 + bend * (1.0 - puddle) * 0.065;
	colour *= mix(1.0, 0.46, damp);
	rough = mix(rough, rough * 0.55, damp);
	colour = mix(colour, colour * 0.42 + vec3(0.006, 0.006, 0.005), puddle);
	bend = mix(bend, (fine.rg - 0.5) * 0.012, puddle) * 1.1;
	arm = vec3(mix(g.orh.r, 1.0, puddle), mix(rough, 0.045, puddle), 0.0);
}
