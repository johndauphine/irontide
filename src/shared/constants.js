/**
 * Numbers that several systems share. Units are metres, seconds, kilograms and radians.
 * Y is up and -Z is forward.
 */

/** Direction from the ground TOWARD the sun (normalised). The GI bake in tools/ uses the same vector. */
export const SUN_DIRECTION = [-0.6428, 0.5, 0.5803];

/** Late-afternoon sun colour, linear RGB, before intensity. */
export const SUN_COLOR = [1.0, 0.83, 0.62];

export const GRAVITY = -19.0; // Heavier than real gravity, so jumps feel tight.
export const FIXED_STEP = 1 / 60;

/** Collision groups, one bit each. */
export const GROUP = { STATIC: 1, PROP: 2, PLAYER: 4, ENEMY: 8, DEBRIS: 16, TRIGGER: 32 };

/** Surface names used by impacts, decals, footsteps and penetration. */
export const SURFACES = ['concrete', 'metal', 'wood', 'dirt', 'brick', 'glass', 'flesh', 'water', 'fabric', 'plaster', 'asphalt'];
