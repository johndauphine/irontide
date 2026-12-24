shader_type spatial;
render_mode cull_disabled, diffuse_burley, specular_schlick_ggx;

// SoldierAssets.js: fabric occupies the rough part of each atlas. Creases
// come from the painted normals. A finer tile adds ripstop to the cloth only.
uniform sampler2D paint : source_color, filter_linear_mipmap_anisotropic;
uniform sampler2D normals : hint_normal, filter_linear_mipmap_anisotropic;
uniform sampler2D orm : filter_linear_mipmap;
uniform sampler2D weave : repeat_enable, filter_linear_mipmap;
uniform vec2 repeats;

void fragment() {
	vec3 packed = texture(orm, UV).rgb;
	vec3 thread = texture(weave, UV * repeats).rgb - 0.5;
	float cloth = smoothstep(0.76, 0.84, packed.g);
	vec3 albedo = texture(paint, UV).rgb;
	// Baked vertex occlusion is linear in Three. Compatibility multiplies
	// colours in display space, so convert it prior to modulation.
	albedo *= OUTPUT_IS_SRGB ? sqrt(COLOR.rgb) : COLOR.rgb;
	albedo *= 1.0 + thread.b * 0.85 * cloth;
	vec2 slope = texture(normals, UV).rg * 2.0 - 1.0 + 1.5 * thread.rg * cloth;
	float z = sqrt(max(1.0 - dot(slope, slope), 0.0));
	NORMAL = normalize(NORMAL * z + TANGENT * slope.x + BINORMAL * slope.y);
	ROUGHNESS = packed.g;
	METALLIC = packed.b;
	AO = packed.r;
	ALBEDO = albedo;

	// Warm bounce and a soft grazing highlight for the cotton pile. Keep
	// unlit recesses on webbing and metal hardware visibly darker.
	float edge = 1.0 - clamp(dot(NORMAL, VIEW), 0.0, 1.0);
	float sky = (INV_VIEW_MATRIX * vec4(NORMAL, 0.0)).y;
	float lift = 0.91 + 0.23 * sky + 0.53 * edge * edge * edge;
	// Forward+ applies this bounce in linear HDR before tonemapping.
	vec3 bounce = OUTPUT_IS_SRGB ? vec3(0.97, 0.77, 0.38) : vec3(0.90, 0.64, 0.33);
	EMISSION = albedo * bounce * lift * sqrt(packed.r) * (1.0 - 0.65 * packed.b);
}
