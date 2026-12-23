/** The kinds of soldiers: looks, guns, toughness and behaviour. */

/**
 * `spread` is the aiming error in radians at first contact and after a long aim. `burst` is the number
 * of rounds, `pause` the seconds between bursts. `range` is the distance the soldier likes to fight at.
 */
export const TYPES = {
  rifleman: {
    look: 'rifleman', gun: 'rifle', health: 100, armour: 1, damage: 9, rpm: 600, burst: [3, 6], pause: [0.9, 1.9], magazine: 30,
    spread: [0.070, 0.026], range: [10, 26], speed: { walk: 1.35, combat: 2.9, sprint: 5.0 }, boldness: 0.45, tint: [0xffffff, 0xe6e2d6, 0xd6dccb],
  },
  rusher: {
    look: 'assaulter', gun: 'smg', health: 90, armour: 1, damage: 7, rpm: 800, burst: [4, 9], pause: [0.7, 1.4], magazine: 30,
    spread: [0.085, 0.034], range: [4, 12], speed: { walk: 1.45, combat: 3.3, sprint: 5.7 }, boldness: 0.9, tint: [0xe8e9ec, 0xe4dfd4],
  },
  breacher: {
    look: 'assaulter', gun: 'pump_shotgun', health: 110, armour: 0.95, damage: 5, pellets: 7, rpm: 70, burst: [1, 2], pause: [0.9, 1.4], magazine: 7,
    spread: [0.070, 0.035], range: [3, 9], speed: { walk: 1.4, combat: 3.1, sprint: 5.4 }, boldness: 1, tint: [0xd6d6d2],
  },
  marksman: {
    look: 'marksman', gun: 'marksman', health: 80, armour: 1, damage: 34, rpm: 50, acquire: 0.62, burst: [1, 1], pause: [1.8, 3.0], magazine: 5,
    spread: [0.040, 0.007], range: [24, 55], speed: { walk: 1.3, combat: 2.7, sprint: 4.8 }, boldness: 0.1, tint: [0xffffff, 0xe4e2d2],
  },
  heavy: {
    look: 'heavy', gun: 'lmg', health: 220, armour: 0.75, damage: 12, rpm: 540, burst: [6, 14], pause: [0.8, 1.6], magazine: 80,
    spread: [0.080, 0.032], range: [8, 24], speed: { walk: 1.25, combat: 2.3, sprint: 4.2 }, boldness: 0.7, tint: [0xffffff], scale: 1.05,
  },
};

export const ALIASES = { assaulter: 'rusher', smg: 'rusher', shotgun: 'breacher', sniper: 'marksman' };

/**
 * Measures of each gun in metres from the grip: height of the middle of the butt plate, height of the line of sight and
 * place of the eye behind it, and height of the bore. The hands are in grips.json.
 */
export const GUN_HOLD = {
  lmg: { butt: 0.080, sight: 0.172, eye: 0.120, muzzleY: 0.105 },
  rifle: { butt: -0.032, sight: 0.082, eye: 0.110 },
  smg: { butt: 0.022, sight: 0.138, eye: 0.105 },
  battle_rifle: { butt: 0.004, sight: 0.112, eye: 0.120 },
  marksman: { butt: -0.028, sight: 0.098, eye: 0.110 },
  pump_shotgun: { butt: -0.045, sight: 0.085, eye: 0.150 },
};

/** Damage multipliers. The bones are the names in raycast hits. */
export const BONE_DAMAGE = { head: 3.2, torso: 1, armL: 0.7, armR: 0.7, legL: 0.75, legR: 0.75 };
