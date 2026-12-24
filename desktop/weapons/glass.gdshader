shader_type spatial;
render_mode cull_disabled, unshaded, fog_disabled, blend_mix, depth_draw_never;
uniform float lens = 1.96261;
uniform bool scope = false;
varying vec3 ray;

void vertex() {
	vec4 clip = PROJECTION_MATRIX * MODELVIEW_MATRIX * vec4(VERTEX,1.0);
	clip.xy *= lens / abs(PROJECTION_MATRIX[1][1]);
	clip.z = mix(clip.w,clip.z,0.05);
	POSITION = clip;
	if ((CAMERA_VISIBLE_LAYERS & (1u << 19u)) == 0u) POSITION = vec4(2.0, 2.0, 2.0, 1.0);
	ray = VERTEX - inverse(MODELVIEW_MATRIX)[3].xyz;
}

void fragment() {
	vec2 pane = (UV - 0.5) * 2.0;
	vec2 d = abs(pane);
	float facing = abs(normalize(ray).z);
	if (scope) {
		if (length(pane) > 1.0) discard;
		ALBEDO = mix(vec3(0.02,0.025,0.03),vec3(0.15,0.24,0.21),
			0.5*smoothstep(0.55,0.95,length(pane)) + 0.32*(1.0-facing));
		if (!OUTPUT_IS_SRGB) ALBEDO *= ALBEDO;
		ALPHA = 0.88;
	} else {
		if (length(max(d-vec2(0.76,0.72),vec2(0.0))/vec2(0.24,0.28)) > 1.0) discard;
		float edge = pow(max(d.x,d.y),9.0)*0.22 + pow(d.x*d.y,3.0)*0.25;
		float streak = 1.0 - smoothstep(0.0,0.30,abs(-pane.y*0.75-pane.x-0.9+normalize(ray).x*3.0));
		vec3 film = mix(vec3(0.23,0.38,0.52),vec3(0.57,0.26,0.12),pow(1.0-facing,3.0));
		// Collimation compares rays to the bore. During recoil and ADS entry the
		// aim point travels through the glass, never pasted over the receiver.
		float r = length(ray.xy) / max(-ray.z,0.01);
		float pixel = max(fwidth(r)*0.5,0.0004);
		float dot_ink = 1.0-smoothstep(0.0032-pixel,0.0032+pixel,r);
		float ring = 1.0-smoothstep(0.0,0.00055+pixel,abs(r-0.01472));
		float mark = max(dot_ink,ring*0.85);
		ALBEDO = OUTPUT_IS_SRGB ? mix(film,vec3(1.8,0.28,0.08),mark)
			: mix(film * film, vec3(3.5,0.11,0.018),mark);
		ALPHA = max(mark,edge+streak*0.06);
	}
}
