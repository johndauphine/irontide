shader_type spatial;
render_mode unshaded, blend_mix, depth_draw_never, depth_test_disabled, cull_disabled, fog_disabled;

// Only the Forward+ near gun layer receives the focus treatment. Read the
// opaque screen before drawing the transparent glass, reticle and muzzle gas.
uniform sampler2D opaque : hint_screen_texture, filter_linear_mipmap, repeat_disable;
uniform sampler2D depth : hint_depth_texture, filter_nearest, repeat_disable;
uniform float aim = 0.0;

void vertex() {
	POSITION = vec4(VERTEX.xy, 1.0, 1.0);
	if ((CAMERA_VISIBLE_LAYERS & (1u << 19u)) == 0u) POSITION = vec4(2.0, 2.0, 2.0, 1.0);
}

float defocus(vec2 uv, mat4 inverse_projection) {
	// Undo the reversed-Z depth range used by view.gdshader.
	float z = (textureLod(depth,uv,0.).r - 0.95) * 20.0;
	if (z <= 0.0) return 0.0;
	vec4 eye = inverse_projection * vec4(0.,0.,z,1.);
	return 1.0 - smoothstep(0.07,0.30,-eye.z / eye.w);
}

void fragment() {
	vec2 uv = SCREEN_UV;
	float own = defocus(uv,INV_PROJECTION_MATRIX);
	vec2 d = vec2(3.5*aim) / VIEWPORT_SIZE;
	float nearby = max(max(defocus(uv + d, INV_PROJECTION_MATRIX),defocus(uv-d,INV_PROJECTION_MATRIX)),
		max(defocus(uv+vec2(d.x,-d.y),INV_PROJECTION_MATRIX),defocus(uv+vec2(-d.x,d.y),INV_PROJECTION_MATRIX)));
	float radius = 8.0 * aim * max(own,nearby);
	if (radius < 0.45) discard;
	float lod = max(0.,log2(radius * 0.72));
	ALBEDO = textureLod(opaque,uv,lod).rgb;
	ALPHA = smoothstep(0.45,1.5,radius) * mix(0.50,1.0,smoothstep(0.0,0.2,own));
}
