/**
 * Lighting units shared by the sky, the sun, the probes and the fog.
 *
 * Radiance is unitless. The cosine-weighted mean radiance of the unoccluded sky is SKY_RADIANCE,
 * so open ground receives a sky irradiance of PI * SKY_RADIANCE. The sun is a directional light of
 * SUN_INTENSITY, so a surface that faces it receives an irradiance of SUN_INTENSITY * SUN_COLOR.
 * A baked lightmap must store irradiance in the same units (three.js multiplies it by albedo / PI).
 */
export const SKY_RADIANCE = 0.62;
export const SUN_INTENSITY = 10;

/** Mean reflectance of the level, used for light bounced off surfaces that the probes cannot see. */
export const GROUND_ALBEDO = [0.30, 0.26, 0.21];

/** Haze. Density per metre at ground level, and the height over which it falls by a factor of e. */
export const FOG = { density: 0.0042, height: 16 };

/** Object layers that mark shadow casters. The main camera does not use them. */
export const LAYER_STATIC = 28;
export const LAYER_DYNAMIC = 29;

/** The part of the depth range [0, x] that holds the first-person model. See RenderSystem. */
export const VIEW_DEPTH_RANGE = 0.02;
