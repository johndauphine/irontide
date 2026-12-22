/**
 * Physical properties per surface name. Densities are "effective": props in a game are mostly
 * hollow (crates, barrels, cans), so solid densities would make everything far too heavy to push.
 */

/** Extra collision bit for ragdoll parts, next to the shared GROUP bits. */
export const RAGDOLL_BIT = 64;

/** surface -> {density kg/m3, friction, restitution} */
const MATERIALS = {
  concrete: { density: 1400, friction: 0.8, restitution: 0.05 },
  metal: { density: 260, friction: 0.45, restitution: 0.22 },
  wood: { density: 160, friction: 0.6, restitution: 0.18 },
  dirt: { density: 1100, friction: 0.95, restitution: 0.02 },
  brick: { density: 1200, friction: 0.8, restitution: 0.06 },
  glass: { density: 500, friction: 0.35, restitution: 0.15 },
  flesh: { density: 985, friction: 0.9, restitution: 0 },
  water: { density: 1000, friction: 0.1, restitution: 0 },
  fabric: { density: 220, friction: 0.95, restitution: 0.03 },
  plaster: { density: 500, friction: 0.7, restitution: 0.06 },
  asphalt: { density: 1500, friction: 0.9, restitution: 0.04 },
};

/** @param {string} surface @returns the properties of a surface, concrete for unknown names. */
export const materialOf = (surface) => MATERIALS[surface] ?? MATERIALS.concrete;

/** Pack Rapier interaction groups: 16 bits of membership, 16 bits of filter. */
export const groups = (membership, filter) => ((membership << 16) | filter) >>> 0;
