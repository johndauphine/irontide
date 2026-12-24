shader_type spatial;
render_mode cull_disabled, fog_disabled;
#include "res://world/daylight.gdshaderinc"

// Keep the web game's 54-degree viewmodel lens in the main pass. Reversed-Z
// compression places the weapon in front of nearby walls without a second viewport.
uniform float lens = 1.96261;
uniform bool cloth = false;
uniform mat4 view_to_grip;
uniform vec3 barrel;
uniform bool canister = false;
uniform float grain_repeat = 0.0;
uniform sampler2D grain : filter_linear_mipmap, repeat_enable;
uniform sampler2D paint : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D detail : hint_normal, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D orm : filter_linear_mipmap_anisotropic, repeat_enable;

void vertex() {
	// The support arm inherits the web rig's reflected X coordinate. Restore
	// its outer normals before Compatibility applies its two-sided lighting.
	if (determinant(mat3(MODEL_MATRIX)) < 0.0) NORMAL = -NORMAL;
	vec4 clip = PROJECTION_MATRIX * MODELVIEW_MATRIX * vec4(VERTEX, 1.0);
	clip.xy *= lens / abs(PROJECTION_MATRIX[1][1]);
	clip.z = mix(clip.w, clip.z, 0.05);
	POSITION = clip;
	// The puddle mirror has no layer 20. Leave the first-person model out of it.
	if ((CAMERA_VISIBLE_LAYERS & (1u << 19u)) == 0u) POSITION = vec4(2.0, 2.0, 2.0, 1.0);
}

// Project the receiver and handguard along the Saltworks sun. The view
// model uses its own projection, so the distant terrain shadow map is too
// coarse to put a gun-sized shadow across a moving hand.
float shade_box(vec3 p, vec3 inverse_ray, vec3 low, vec3 high) {
	vec3 l = (low-p) * inverse_ray, h = (high-p) * inverse_ray;
	vec3 entry = min(l,h), leave = max(l,h);
	float thickness = min(leave.x,min(leave.y,leave.z)) - max(0.,max(entry.x,max(entry.y,entry.z)));
	return smoothstep(-0.006, 0.006, thickness);
}

void fragment() {
	vec3 color = texture(paint, UV).rgb;
	vec3 packed = texture(orm, UV).rgb;
	float light = 1.0;
	if (cloth) {
		vec3 p = (view_to_grip * vec4(VERTEX,1.)).xyz;
		vec3 ray = mat3(view_to_grip) * mat3(VIEW_MATRIX) * vec3(-0.6428,0.5,0.5803);
		vec3 inv = sign(ray) / max(abs(ray),vec3(0.0001));
		float shade = shade_box(p, inv, vec3(-0.024,barrel.y-0.036,barrel.z*0.85),
			vec3(0.024,barrel.y+0.035,0.23));
		shade = max(shade, shade_box(p,inv,vec3(-0.017,barrel.y-0.155,-0.145),
			vec3(0.017,barrel.y,-0.064)));
		light = 1.0 - shade * (OUTPUT_IS_SRGB ? 0.52 : 0.71);
		float value = dot(color,vec3(0.299,0.587,0.114));
		color = mix(color,vec3(value),OUTPUT_IS_SRGB ? 0.32 : 0.0) * (OUTPUT_IS_SRGB ? vec3(1.67,1.66,1.78) : vec3(1.0));
	} else {
		if (OUTPUT_IS_SRGB) color *= vec3(1.20,1.01,0.87);
	}
	if (canister) {
		color = COLOR.rgb;
		packed = vec3(1.0,0.58,0.32);
	}
	ALBEDO = color * light;
	NORMAL_MAP = canister ? vec3(0.5,0.5,1.0) : texture(detail, UV).rgb;
	AO = packed.r;
	ROUGHNESS = clamp(packed.g, 0.16, 0.96);
	// Weapons carry metalness in the blue channel. The glove map uses it
	// to mark fabric instead and already contains its own weave.
	if (grain_repeat > 0.0) {
		vec4 slopes = texture(grain, UV * grain_repeat) - 0.5;
		NORMAL_MAP.xy += mix(slopes.ba, slopes.rg, smoothstep(0.08, 0.20, packed.b));
		METALLIC = packed.b * 0.66;
		SPECULAR = mix(0.42, 0.55, smoothstep(0.5, 0.8, packed.b));
	} else {
		METALLIC = 0.0;
		SPECULAR = 0.26 * light;
	}
	float edge = pow(clamp(1.0-abs(dot(normalize(NORMAL),normalize(VIEW))),0.0,1.0),3.0);
	vec3 warm = vec3(1.0,0.83,0.70);
	vec3 fill = OUTPUT_IS_SRGB ? color * 0.42 + vec3(0.022,0.007,0.001) + edge * 0.021
		: color * 0.26 + vec3(0.019,0.016,0.014) + edge * 0.003;
#if CURRENT_RENDERER == RENDERER_FORWARD_PLUS
	// GunModel.js: dark finishes keep their colour under a bright sky, so they take 85% of its light.
	if (grain_repeat > 0.0) METALLIC = packed.b;
	SPECULAR = 0.5;
	mat3 turn = mat3(INV_VIEW_MATRIX);
	vec3 bent = canister ? vec3(0.0, 0.0, 1.0) : vec3(NORMAL_MAP.xy * 2.0 - 1.0, 1.0);
	vec3 up = turn * normalize(TANGENT * bent.x + BINORMAL * bent.y + NORMAL * sqrt(max(0.05, 1.0 - dot(bent.xy, bent.xy))));
	daylight(CAMERA_POSITION_WORLD, up, up, turn * VIEW, ROUGHNESS, AO, 0.85, vec4(0.0), IRRADIANCE, RADIANCE);
#else
	EMISSION = (cloth ? color * 0.23 * light : fill * warm) * packed.r;
#endif
}
