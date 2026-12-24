shader_type canvas_item;
render_mode unshaded, blend_disabled;

// Display-space grade from src/render/post.js. Both renderers resolve
// before this pass. Leave the menu, reticle and HUD ungraded.
uniform sampler2D scene : hint_screen_texture, filter_linear, repeat_disable;
uniform bool sharpen;
uniform bool dusk;
// Beats of a badly hurt player, from 0 to 1. Both fade by themselves in main.gd.
uniform float damage = 0.0;
uniform float grey = 0.0;

vec3 tap(vec2 uv) {
    return textureLod(scene, uv, 0.0).rgb;
}

void fragment() {
    vec2 at = SCREEN_UV;
    vec3 c = tap(at);
    if (sharpen) {
        vec2 step_x = vec2(SCREEN_PIXEL_SIZE.x, 0.);
        vec2 step_y = vec2(0., SCREEN_PIXEL_SIZE.y);
        vec3 n = tap(at + step_y), s = tap(at - step_y), e = tap(at + step_x), w = tap(at - step_x);
        vec3 low = min(c, min(min(n,s),min(e,w)));
        vec3 high = max(c, max(max(n,s),max(e,w)));
        vec3 a = sqrt(clamp(min(low,1.0-high) / max(high,vec3(0.001)),0.0,1.0)) * -0.105;
        c = clamp((c + (n+s+e+w)*a) / (1.0+4.0*a), low, high);
    }
    float l = dot(c, vec3(0.2126,0.7152,0.0722));
    c = mix(vec3(l), c, 1.055*(1.0-0.85*grey));
    float dark = 1.0 - smoothstep(0.0,0.42,l);
    float light = smoothstep(0.35,0.95,l);
    c *= mix(vec3(1.0), vec3(0.975,0.99,1.015),dark);
    c *= mix(vec3(1.0), vec3(1.025,0.995,0.95),light);
    c = mix(c,c*c*(3.0-2.0*c), dusk ? 0.17 : 0.34);
    c = c * 0.979 + vec3(0.009,0.011,0.013);
    vec2 d = at-0.5;
    float ring = smoothstep(0.16,0.95,dot(d,d)*2.0);
    c *= 1.0-0.16*ring;
    if (damage > 0.0) {
        float edge = smoothstep(0.16,0.95,dot(d,d)*2.0*(1.0+0.4*damage));
        float luma = dot(c, vec3(0.2126,0.7152,0.0722));
        c = mix(c, vec3(luma*0.55+0.05,0.012,0.010), edge*clamp(damage,0.0,1.0)*0.8);
    }
    COLOR = vec4(c,1.0);
}
