shader_type canvas_item;
render_mode unshaded, blend_disabled;

// Display-space grade from src/render/post.js. Both renderers resolve
// before this pass. Leave the menu, reticle and HUD ungraded.
uniform sampler2D scene : hint_screen_texture, filter_linear, repeat_disable;
uniform bool sharpen;
uniform bool dusk;
uniform bool film; // Forward+: the browser's own grade. OpenGL resolves without HDR and keeps a softer one.
// Beats of a badly hurt player, from 0 to 1. Both fade by themselves in main.gd.
uniform float damage = 0.0;
uniform float grey = 0.0;

vec3 tap(vec2 uv) {
    vec3 c = textureLod(scene, uv, 0.0).rgb;
    if (!film) return c;
    // Godot encodes with the sRGB curve, the browser with a plain power.
    vec3 light = mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
    return pow(light, vec3(1.0 / 2.2));
}

vec3 grade(vec3 c) {
    float l = dot(c, vec3(0.2126,0.7152,0.0722));
    c = mix(vec3(l), c, (film ? 1.10 : 1.055) * (1.0 - 0.85*grey));
    float dark = 1.0 - smoothstep(0.0,0.42,l);
    float light = smoothstep(0.35,0.95,l);
    c *= mix(vec3(1.0), film ? vec3(0.93,1.0,1.08) : vec3(0.975,0.99,1.015),dark);
    c *= mix(vec3(1.0), film ? vec3(1.03,1.0,0.95) : vec3(1.025,0.995,0.95),light);
    c = mix(c,c*c*(3.0-2.0*c), film ? 0.34 : (dusk ? 0.17 : 0.34));
    return c * (film ? 0.985 : 0.979) + vec3(0.009,0.011,0.013);
}

void fragment() {
    vec2 at = SCREEN_UV;
    vec3 c = tap(at);
    if (sharpen || film) {
        vec2 step_x = vec2(SCREEN_PIXEL_SIZE.x, 0.);
        vec2 step_y = vec2(0., SCREEN_PIXEL_SIZE.y);
        vec3 n = tap(at + step_y), s = tap(at - step_y), e = tap(at + step_x), w = tap(at - step_x);
        vec3 low = min(c, min(min(n,s),min(e,w)));
        vec3 high = max(c, max(max(n,s),max(e,w)));
        vec3 a = sqrt(clamp(min(low,1.0-high) / max(high,vec3(0.001)),0.0,1.0)) * -0.10;
        c = clamp((c + (n+s+e+w)*a) / (1.0+4.0*a), low, high);
    }
    c = grade(c);
    vec2 d = at-0.5;
    float edge = dot(d,d)*2.0;
    if (film) {
        c *= 1.0 - 0.24*smoothstep(0.18,1.05,edge);
        vec2 seed = FRAGCOORD.xy + fract(TIME * vec2(7.13,3.71)) * 331.0;
        float grain = fract(sin(dot(seed, vec2(12.9898,78.233))) * 43758.5453) + fract(sin(dot(seed, vec2(39.346,11.135))) * 24634.6345) - 1.0;
        float l = dot(c, vec3(0.299,0.587,0.114));
        c += grain * (0.003 + 0.011 * sqrt(max(l,0.0)) * (1.0 - l));
    } else {
        c *= 1.0-0.16*smoothstep(0.16,0.95,edge);
    }
    if (damage > 0.0) {
        float rim = smoothstep(0.16,0.95,dot(d,d)*2.0*(1.0+0.4*damage));
        float luma = dot(c, vec3(0.2126,0.7152,0.0722));
        c = mix(c, vec3(luma*0.55+0.05,0.012,0.010), rim*clamp(damage,0.0,1.0)*0.8);
    }
    COLOR = vec4(c,1.0);
}
