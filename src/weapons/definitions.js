/**
 * Every weapon as data: ballistics, handling, recoil and the numbers that place it in the hands.
 *
 * Gun space: origin at the grip, +Y up, -Z toward the muzzle, metres. Angles are degrees unless noted.
 * `spread` values are half angles in radians. Recoil entries are [up, right] in degrees per shot and
 * repeat from `recoil.loop`, so a pattern can be learnt. Damage is per bullet, the player has 100 health.
 */

/** How much of each material a bullet can cross: metres of depth per unit of penetration power, and the damage kept. */
export const PENETRATION = {
  glass: { depth: 0.60, keep: 0.95 }, fabric: { depth: 0.60, keep: 0.95 }, plaster: { depth: 0.32, keep: 0.75 },
  wood: { depth: 0.26, keep: 0.70 }, flesh: { depth: 0.60, keep: 0.65 }, water: { depth: 0.40, keep: 0.60 },
  metal: { depth: 0.045, keep: 0.50 }, brick: { depth: 0.10, keep: 0.45 }, dirt: { depth: 0.12, keep: 0.35 },
  concrete: { depth: 0.08, keep: 0.40 }, asphalt: { depth: 0.05, keep: 0.30 },
};

/** Fire modes and rounds per pull. */
export const MODES = { auto: Infinity, burst: 3, semi: 1, pump: 1, bolt: 1 };

/**
 * The handguard lies on the palm and the hand crosses under it. Seen along the barrel, a hand that points forward hides
 * its own fingers and thumb and looks like a stump, so it is turned across until the player sees thumb and web, but no
 * further than the forearm can follow (see ARMS in Viewmodel.js).
 */
const RIFLE_GUARD_HAND = { fingers: [0.80, 0.25, -0.55], back: [0.10, -0.95, -0.30] };

export const WEAPONS = {
  carbine: {
    id: 'carbine', name: 'KV-4 Harrow', kind: 'rifle',
    files: { gun: 'carbine.glb', optic: 'red_dot', magazine: 'polymag' },
    modes: ['auto', 'semi'], rpm: 770, magazine: 30, reserve: 210, chambered: true,
    damage: 34, falloff: [[0, 1], [26, 1], [42, 0.79], [60, 0.65]], headshot: 1.6, limb: 0.9, power: 1, range: 220,
    spread: { hip: 0.026, ads: 0.0006, move: 0.018, jump: 0.05, crouch: 0.75, bloom: 0.0034, bloomAds: 0.0003, bloomMax: 0.020, recover: 7 },
    recoil: {
      pattern: [[0.62, 0.04], [0.55, 0.10], [0.52, 0.16], [0.50, 0.10], [0.47, -0.08], [0.45, -0.20], [0.44, -0.26], [0.42, -0.18], [0.40, 0.06], [0.40, 0.22], [0.40, 0.26], [0.38, 0.14], [0.38, -0.10], [0.38, -0.22]],
      loop: 4, jitter: 0.14, hip: 0.8, kick: { back: 0.021, up: 0.0036, pitch: 2.1, yaw: 0.8, roll: 2.0 }, adsKick: 0.42,
    },
    timing: { ads: 0.235, sprintOut: 0.20, draw: 0.62, firstDraw: 1.35, holster: 0.34, reload: 2.05, reloadEmpty: 2.65 },
    zoom: 1.32, mobility: 0.97, viewFov: 0.74,
    clip: 'rifle', muzzle: [0, 0.0525, -0.518], ejection: [0.022, 0.050, -0.105], ejectVelocity: [1.9, 1.35, 0.55],
    boltTravel: [0, 0, 0.055], flash: 1, casing: 'rifle',
    sight: { y: 0.1275, z: -0.062, distance: 0.138, optic: [0, 0.0835, -0.062] },
    hip: { position: [0.100, -0.152, -0.300], rotation: [1.0, 3.4, -2.5] },
    right: { at: [0.0155, -0.004, 0.028], fingers: [-0.14, -0.32, -0.94], back: [0.97, 0.04, -0.16] },
    left: { at: [-0.0200, 0.0340, -0.240], ...RIFLE_GUARD_HAND },
    leftMag: { at: [-0.0125, -0.088, -0.118], fingers: [0.22, 0.30, -0.93], back: [-0.94, -0.16, -0.26] },
    release: [-0.018, 0.034, -0.083], handle: [0, 0.071, 0.040], trigger: [0, 0.012, -0.052],
    magDrop: [0, -1, 0.10],
  },
  smg: {
    id: 'smg', name: 'Vesper 9K', kind: 'smg',
    files: { gun: 'smg.glb', optic: 'red_dot' },
    modes: ['auto', 'burst', 'semi'], rpm: 860, magazine: 30, reserve: 240, chambered: true,
    damage: 27, falloff: [[0, 1], [13, 1], [24, 0.78], [38, 0.56]], headshot: 1.45, limb: 0.92, power: 0.6, range: 150,
    spread: { hip: 0.020, ads: 0.0012, move: 0.010, jump: 0.036, crouch: 0.78, bloom: 0.0022, bloomAds: 0.0005, bloomMax: 0.014, recover: 8 },
    recoil: {
      pattern: [[0.40, -0.04], [0.38, 0.10], [0.36, 0.16], [0.35, 0.06], [0.33, -0.12], [0.32, -0.18], [0.32, -0.08], [0.31, 0.12]],
      loop: 2, jitter: 0.16, hip: 0.8, kick: { back: 0.014, up: 0.0026, pitch: 1.35, yaw: 0.7, roll: 1.5 }, adsKick: 0.42,
    },
    timing: { ads: 0.195, sprintOut: 0.15, draw: 0.52, firstDraw: 1.2, holster: 0.28, reload: 1.95, reloadEmpty: 2.60 },
    zoom: 1.28, mobility: 1.03, viewFov: 0.74,
    clip: 'smg', muzzle: [0, 0.0715, -0.390], ejection: [0.020, 0.090, -0.100], ejectVelocity: [2.1, 1.1, -0.4],
    boltTravel: [0, 0, 0.050], flash: 0.75, casing: 'pistol',
    sight: { y: 0.1555, z: -0.100, distance: 0.138, optic: [0, 0.1115, -0.100] },
    hip: { position: [0.104, -0.172, -0.305], rotation: [1.0, 3.6, -2.5] },
    right: { at: [0.0150, -0.007, 0.028], fingers: [-0.14, -0.32, -0.94], back: [0.97, 0.04, -0.16] },
    left: { at: [-0.0215, 0.0330, -0.235], ...RIFLE_GUARD_HAND },
    leftMag: { at: [-0.0135, -0.068, -0.160], fingers: [0.22, 0.24, -0.95], back: [-0.94, -0.16, -0.26] },
    release: [-0.022, 0.095, -0.270], handle: [-0.022, 0.095, -0.270], trigger: [0, -0.010, -0.052],
    magDrop: [0, -1, -0.30],
  },
  shotgun: {
    id: 'shotgun', name: 'Bastion 12', kind: 'shotgun',
    files: { gun: 'shotgun.glb', optic: 'red_dot', rail: [0, 0.0690, -0.060] },
    modes: ['pump'], rpm: 74, magazine: 7, reserve: 42, chambered: true, pellets: 9,
    damage: 17, falloff: [[0, 1], [7, 1], [13, 0.62], [22, 0.28], [32, 0.12]], headshot: 1.2, limb: 1, power: 0.35, range: 50,
    spread: { hip: 0.046, ads: 0.032, move: 0.006, jump: 0.02, crouch: 0.9, bloom: 0, bloomAds: 0, bloomMax: 0, recover: 8 },
    recoil: { pattern: [[2.9, 0.35], [2.8, -0.30]], loop: 0, jitter: 0.18, hip: 0.9, kick: { back: 0.056, up: 0.012, pitch: 6.4, yaw: 1.6, roll: 3.4 }, adsKick: 0.5 },
    timing: { ads: 0.25, sprintOut: 0.21, draw: 0.66, firstDraw: 1.25, holster: 0.36, cycle: 0.62, shellStart: 0.62, shell: 0.52, shellEnd: 0.62 },
    zoom: 1.2, mobility: 0.96, viewFov: 0.76,
    clip: 'shotgun', muzzle: [0, 0.057, -0.651], ejection: [0.022, 0.042, -0.075], ejectVelocity: [2.0, 1.0, 0.5],
    boltTravel: [0, 0, 0], pumpTravel: 0.082, flash: 1.5, casing: 'shell',
    sight: { y: 0.1205, z: -0.060, distance: 0.138, optic: [0, 0.0765, -0.060] },
    hip: { position: [0.100, -0.143, -0.350], rotation: [1.0, 3.2, -2.5] },
    right: { at: [0.0150, -0.015, 0.092], fingers: [-0.14, -0.24, -0.96], back: [0.97, 0.04, -0.16] },
    left: { at: [-0.0190, 0.0050, -0.325], ...RIFLE_GUARD_HAND, on: 'pump' },
    port: [0, 0.004, -0.030], trigger: [0, -0.003, 0.0375],
  },
  marksman: {
    id: 'marksman', name: 'Meridian .308', kind: 'marksman',
    files: { gun: 'marksman.glb', optic: 'scope' },
    modes: ['bolt'], rpm: 52, magazine: 5, reserve: 40, chambered: true,
    damage: 98, falloff: [[0, 1], [60, 1], [110, 0.86]], headshot: 2.2, limb: 0.85, power: 2.2, range: 400,
    spread: { hip: 0.055, ads: 0, move: 0.030, jump: 0.08, crouch: 0.8, bloom: 0, bloomAds: 0, bloomMax: 0, recover: 6 },
    recoil: { pattern: [[2.5, 0.35], [2.5, -0.35]], loop: 0, jitter: 0.12, hip: 1, kick: { back: 0.050, up: 0.008, pitch: 4.6, yaw: 1.0, roll: 2.6 }, adsKick: 0.36 },
    timing: { ads: 0.36, sprintOut: 0.27, draw: 0.80, firstDraw: 1.45, holster: 0.40, cycle: 0.98, reload: 2.55, reloadEmpty: 3.45 },
    zoom: 4.2, mobility: 0.92, viewFov: 0.62, scoped: true,
    clip: 'bolt', muzzle: [0, 0.0395, -0.842], ejection: [0.020, 0.050, -0.130], ejectVelocity: [1.5, 1.0, 0.8],
    boltTravel: [0, 0, 0.078], flash: 1.35, casing: 'rifle',
    sight: { y: 0.1000, z: -0.080, distance: 0.086, optic: [0, 0.0640, -0.180] },
    hip: { position: [0.100, -0.150, -0.320], rotation: [1.0, 3.0, -1.5] },
    right: { at: [0.0210, -0.018, 0.028], fingers: [-0.16, -0.36, -0.92], back: [0.96, 0.10, -0.20] },
    left: { at: [-0.0215, 0.0030, -0.315], ...RIFLE_GUARD_HAND },
    leftMag: { at: [-0.0120, -0.040, -0.185], fingers: [0.30, 0.34, -0.89], back: [-0.90, -0.32, -0.28] },
    release: [-0.022, 0.03, -0.1], handle: [0.052, -0.002, -0.094], trigger: [0, -0.024, -0.090],
    magDrop: [0, -1, 0],
  },
  pistol: {
    id: 'pistol', name: 'Talon P9', kind: 'pistol',
    files: { kit: 'pistol' },
    modes: ['semi'], rpm: 430, magazine: 17, reserve: 102, chambered: true,
    damage: 32, falloff: [[0, 1], [14, 1], [26, 0.75], [40, 0.55]], headshot: 1.7, limb: 0.92, power: 0.45, range: 110,
    spread: { hip: 0.022, ads: 0.0020, move: 0.010, jump: 0.036, crouch: 0.8, bloom: 0.0065, bloomAds: 0.0011, bloomMax: 0.024, recover: 6 },
    recoil: { pattern: [[0.85, 0.12], [0.85, -0.12], [0.80, 0.18], [0.80, -0.16]], loop: 0, jitter: 0.2, hip: 0.8, kick: { back: 0.016, up: 0.006, pitch: 5.2, yaw: 1.0, roll: 1.8 }, adsKick: 0.6 },
    timing: { ads: 0.165, sprintOut: 0.12, draw: 0.40, firstDraw: 0.95, holster: 0.22, reload: 1.55, reloadEmpty: 1.95 },
    zoom: 1.18, mobility: 1.06, viewFov: 0.72,
    clip: 'pistol', muzzle: [0, 0.0440, -0.160], ejection: [0.012, 0.055, -0.058], ejectVelocity: [1.5, 1.7, 0.5],
    boltTravel: [0, 0, 0.040], locksOpen: true, flash: 0.7, casing: 'pistol',
    sight: { y: 0.0612, z: 0.020, distance: 0.370 },
    hip: { position: [0.074, -0.108, -0.300], rotation: [1.5, 3.6, -2.0] },
    arms: { right: [0.110, -0.400, 0.050], left: [0.420, -0.350, 0.210], pole: [0.2, 0, 0.29], leftPole: [0.24, 0.09, 0.29] },
    right: { at: [0.0150, -0.025, 0.022], fingers: [-0.12, -0.16, -0.98], back: [0.97, 0.04, -0.16] },
    left: { at: [-0.0290, -0.040, -0.004], fingers: [0.62, 0.10, -0.78], back: [-0.76, -0.10, -0.64], pose: 'clasp' },
    leftMag: { at: [-0.004, -0.093, 0.035], fingers: [0.30, 0.50, -0.80], back: [-0.30, -0.80, -0.50] },
    release: [-0.017, 0.022, -0.015], handle: [0, 0.050, 0.015], trigger: [0, 0.014, -0.048],
    magDrop: [0, -1, 0.31],
  },
};

/** The guns the player carries at the start, in slot order. */
export const LOADOUT = ['carbine', 'pistol'];
export const MAX_SLOTS = 3;

export const GRENADE = { count: 2, max: 4, fuse: 3.6, speed: 15.5, lift: 2.6, radius: 8.5, damage: 190, playerDamage: 135, bounce: 0.36, friction: 0.62, size: 0.036, impulse: 14 };
/**
 * Smoke grenade. `seconds` is how long it burns and `linger` how long the cloud takes to thin out after that. `fill` is
 * the time to full size. The dome that blocks sight has `radius` and sits `lift` radii above the ground. A look ends
 * after `opaque` metres of smoke.
 */
export const SMOKE = { count: 2, fuse: 1.4, seconds: 12, linger: 3.5, fill: 2.2, radius: 3.4, lift: 0.35, opaque: 1.6 };
export const MELEE = { range: 2.1, damage: 120, windup: 0.13, total: 0.62, impulse: 6 };

/** Damage multiplier at a distance, linear between the listed points. */
export function falloffAt(points, distance) {
  for (let i = 1; i < points.length; i += 1) {
    if (distance <= points[i][0]) {
      const [d0, m0] = points[i - 1], [d1, m1] = points[i];
      return m0 + (m1 - m0) * ((distance - d0) / (d1 - d0));
    }
  }
  return points[points.length - 1][1];
}
