/**
 * Which clips exist for which purpose, and how each one is mixed.
 *
 * A group is a set of variations in public/assets/audio/bank.json, for example `impact.metal`.
 * Levels are linear gain at the reference distance. `near` is that distance in metres and `far` is where the
 * sound is no longer played. `slope` is the roll-off: 1 is physical, less carries further.
 */

/** Mix settings by group prefix. The longest matching prefix wins. */
const MIX = {
  shot: { bus: 'weapons', gain: 0.92, priority: 10, wet: 0.16, vary: 0.014 },
  tail: { bus: 'weapons', gain: 0.34, priority: 7, wet: 0.05, vary: 0.02 },
  near: { bus: 'weapons', gain: 0.8, priority: 7, wet: 0.34, vary: 0.03, near: 7, far: 90, slope: 0.95, limit: 10 },
  far: { bus: 'weapons', gain: 0.5, priority: 5, wet: 0.4, vary: 0.04, near: 24, far: 400, slope: 0.8, limit: 7 },
  hollow: { bus: 'weapons', gain: 0.3, priority: 6, wet: 0.05, vary: 0.03 },
  impact: { bus: 'weapons', gain: 0.5, priority: 4, wet: 0.3, vary: 0.07, near: 3.5, far: 60, slope: 0.9, limit: 9 },
  'impact.flesh': { bus: 'weapons', gain: 0.55, priority: 6, wet: 0.15, vary: 0.07, near: 5, far: 70, slope: 0.7, limit: 5 },
  ricochet: { bus: 'weapons', gain: 0.3, priority: 4, wet: 0.5, vary: 0.12, near: 5, far: 60, slope: 0.8, limit: 3 },
  crack: { bus: 'weapons', gain: 0.62, priority: 8, wet: 0.35, vary: 0.08, near: 2, far: 14, slope: 0.7, limit: 5, dry: true },
  whizz: { bus: 'weapons', gain: 0.36, priority: 7, wet: 0.12, vary: 0.1, near: 1.2, far: 10, slope: 0.9, limit: 4, dry: true },
  'shell': { bus: 'foley', gain: 0.12, priority: 2, wet: 0.35, vary: 0.08, near: 1.6, far: 14, slope: 1, limit: 5 },
  'blast.near': { bus: 'weapons', gain: 1, priority: 10, wet: 0.35, vary: 0.05, near: 9, far: 160, slope: 0.8, limit: 3 },
  'blast.far': { bus: 'weapons', gain: 0.8, priority: 9, wet: 0.3, vary: 0.05, near: 25, far: 500, slope: 0.6, limit: 4 },
  debris: { bus: 'foley', gain: 0.4, priority: 5, wet: 0.35, vary: 0.08, near: 7, far: 60, slope: 1, limit: 3 },
  step: { bus: 'foley', gain: 0.3, priority: 5, wet: 0.2, vary: 0.05, near: 2.2, far: 34, slope: 1, limit: 10 },
  cloth: { bus: 'foley', gain: 0.2, priority: 2, wet: 0.05, vary: 0.08, near: 1.5, far: 10, limit: 5 },
  gear: { bus: 'foley', gain: 0.2, priority: 2, wet: 0.08, vary: 0.08, near: 1.5, far: 14, limit: 5 },
  prop: { bus: 'foley', gain: 0.6, priority: 5, wet: 0.35, vary: 0.1, near: 3, far: 55, slope: 0.9, limit: 6 },
  bounce: { bus: 'foley', gain: 0.6, priority: 7, wet: 0.35, vary: 0.06, near: 4, far: 50, slope: 0.8, limit: 3 },
  hiss: { bus: 'foley', gain: 0.5, priority: 6, wet: 0.2, vary: 0.04, near: 3, far: 45, slope: 1, limit: 3 },
  shout: { bus: 'voices', gain: 0.92, priority: 7, wet: 0.36, vary: 0.02, near: 6, far: 70, slope: 0.85, limit: 3 },
  grunt: { bus: 'voices', gain: 0.5, priority: 6, wet: 0.28, vary: 0.03, near: 4, far: 45, limit: 3 },
  death: { bus: 'voices', gain: 0.55, priority: 7, wet: 0.36, vary: 0.04, near: 5, far: 60, slope: 0.9, limit: 3 },
  radio: { bus: 'voices', gain: 0.42, priority: 5, wet: 0.18, vary: 0.04, near: 3, far: 32, limit: 2 },
  squelch: { bus: 'voices', gain: 0.32, priority: 5, wet: 0.1, vary: 0.03, near: 3, far: 30, limit: 2 },
  hurt: { bus: 'voices', gain: 0.42, priority: 9, wet: 0.08, vary: 0.02, limit: 1 },
  heart: { bus: 'voices', gain: 0.55, priority: 9, wet: 0, vary: 0.01, limit: 2 },
  breath: { bus: 'voices', gain: 0.22, priority: 5, wet: 0, vary: 0.03, limit: 1 },
  hurtflesh: { bus: 'weapons', gain: 0.6, priority: 9, wet: 0.05, vary: 0.05, limit: 3 },
  gull: { bus: 'ambience', gain: 0.3, priority: 1, wet: 0.35, vary: 0.05, near: 26, far: 220, slope: 0.8, limit: 2, dry: true },
  creak: { bus: 'ambience', gain: 0.42, priority: 1, wet: 0.45, vary: 0.08, near: 9, far: 90, limit: 2 },
  clank: { bus: 'ambience', gain: 0.4, priority: 1, wet: 0.5, vary: 0.1, near: 10, far: 90, limit: 2 },
  flap: { bus: 'ambience', gain: 0.3, priority: 1, wet: 0.2, vary: 0.12, near: 5, far: 45, limit: 2 },
  chain: { bus: 'ambience', gain: 0.3, priority: 1, wet: 0.4, vary: 0.08, near: 6, far: 60, limit: 1 },
  horn: { bus: 'ambience', gain: 0.5, priority: 1, wet: 0.5, vary: 0.02, near: 60, far: 600, slope: 0.7, limit: 1, dry: true },
  bed: { bus: 'ambience', gain: 0.17, priority: 11, wet: 0, vary: 0 },
  music: { bus: 'music', gain: 1, priority: 11, wet: 0, vary: 0 },
  sting: { bus: 'music', gain: 0.8, priority: 10, wet: 0, vary: 0, limit: 2 },
  hit: { bus: 'interface', gain: 0.3, priority: 9, wet: 0, vary: 0.02, limit: 3 },
  headshot: { bus: 'interface', gain: 0.4, priority: 9, wet: 0, vary: 0.02, limit: 2 },
  kill: { bus: 'interface', gain: 0.5, priority: 9, wet: 0, vary: 0.02, limit: 2 },
  ui: { bus: 'interface', gain: 0.6, priority: 9, wet: 0, vary: 0, limit: 4 },
};
/** Weapon handling, body foley and anything not listed above. */
const DEFAULT = { bus: 'foley', gain: 0.42, priority: 7, wet: 0.07, vary: 0.03, near: 3, far: 40, slope: 1, limit: 4 };

/** Names that other systems may use with `ctx.audio.play`. */
export const ALIAS = {
  grenade_pin: 'pin', grenade_throw: 'throw', pickup: 'ui.pickup', notify: 'ui.notify', explosion: 'blast.near', radio: 'radio',
};

const resolved = new Map();
/** Mix settings of a group. The result is cached and must not be changed. */
export function mixOf(group) {
  let mix = resolved.get(group);
  if (!mix) {
    let key = group;
    while (key && !MIX[key]) key = key.slice(0, Math.max(0, key.lastIndexOf('.')));
    mix = { ...DEFAULT, ...(MIX[key] ?? {}) };
    resolved.set(group, mix);
  }
  return mix;
}

/** Player weapon id to shot and tail group, and to its handling set. */
export const PLAYER_GUNS = {
  carbine: { shot: 'carbine', set: 'long', reload: 1 }, smg: { shot: 'smg', set: 'long', pitch: 1.05 },
  shotgun: { shot: 'shotgun', set: 'long', shell: 'hull' }, marksman: { shot: 'marksman', set: 'long', pitch: 0.95 },
  pistol: { shot: 'pistol', set: 'pistol' },
};
/** Enemy type to the group of its gun, as `near.*` and `far.*`. */
export const ENEMY_GUNS = { rifleman: 'rifle', rusher: 'smg', breacher: 'shotgun', marksman: 'marksman', heavy: 'lmg' };

/** Surface names of the game mapped to the recorded sets. */
const IMPACT = { concrete: 'concrete', metal: 'metal', wood: 'wood', dirt: 'dirt', brick: 'brick', glass: 'glass', flesh: 'flesh', water: 'water', fabric: 'fabric', plaster: 'plaster', asphalt: 'asphalt' };
const STEP = { metal: 'metal', wood: 'wood', dirt: 'dirt', glass: 'glass', water: 'water', asphalt: 'asphalt', fabric: 'dirt', plaster: 'concrete', brick: 'concrete', concrete: 'concrete' };
const HARD = { metal: 'metal', wood: 'wood', dirt: 'hard', fabric: 'wood', plaster: 'wood' };
const CASE = { metal: 'metal', dirt: 'soft', fabric: 'soft', water: 'soft', wood: 'soft' };
export const impactGroup = (surface) => `impact.${IMPACT[surface] ?? 'concrete'}`;
export const stepGroup = (surface) => `step.${STEP[surface] ?? 'concrete'}`;
export const propGroup = (surface) => `prop.${HARD[surface] ?? 'hard'}`;
export const shellGroup = (surface) => `shell.${CASE[surface] ?? 'hard'}`;
