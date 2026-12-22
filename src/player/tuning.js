/** Movement and camera numbers in one place. Metres, seconds, radians. */
export const MOVE = {
  radius: 0.32,
  height: { stand: 1.8, crouch: 1.25, slide: 0.95 },
  eye: { stand: 1.68, crouch: 1.1, slide: 0.74 },
  speed: { walk: 4.8, sprint: 6.6, tactical: 7.6, crouch: 2.6 },
  strafe: 0.92, // Factor for pure sideways movement.
  backward: 0.84,
  ads: 0.6, // Speed factor when fully aimed.
  accelerate: 62, // Reaches walking speed in about 0.08 s.
  brake: 48, // Stops from walking in 0.1 s, within half a metre.
  sprintAccelerate: 17, // Above walking speed the ramp is gentler, which gives the start of a sprint its weight.
  airAccelerate: 13,
  jumpHeight: 1.0,
  coyote: 0.1,
  jumpBuffer: 0.14,
  tacticalTime: 4,
  tacticalRecharge: 0.8, // Seconds of tactical sprint regained per second.
  slide: { minSpeed: 5.4, boost: 8.7, friction: 5.6, end: 3.1, maxTime: 1.15, cooldown: 0.35, boostCooldown: 1.5, steer: 2.2 },
  mantle: { min: 0.44, max: 1.42, reach: 0.5 },
  ladderSpeed: 2.9,
  softLanding: 7, // Falls slower than this cost nothing (a normal jump lands at 6.2 m/s).
  fallDamageFrom: 14, // 5.2 m drop.
  fallDamageFatal: 23, // 14 m drop.
};

export const HEALTH = { max: 100, regenDelay: 4.5, regenRate: 42 };

export const CAMERA = {
  maxPitch: 1.52,
  bob: { walk: 0.012, sprint: 0.024, crouch: 0.008 }, // Half of the peak-to-peak height.
  strafeRoll: 0.009,
  slideRoll: 0.06,
  sprintFov: 1.045, tacticalFov: 1.075, slideFov: 1.085,
  lean: { side: 0.36, up: 0.3, roll: 0.045 },
  shake: { pitch: 0.036, yaw: 0.03, roll: 0.045, move: 0.035 },
};
