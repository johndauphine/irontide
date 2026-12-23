/**
 * Mission data for "Cold Harbour". GameMode.js runs it. Change pacing here, not in the code.
 *
 * Phase kinds:
 *   clear    defeat every wave in `waves`
 *   hold     stand in the zone of `place` for `seconds` while hostiles keep coming
 *   plant    set a charge at `place`, then defend for `seconds` until it goes off
 *   extract  reach `place` and stay for `seconds`
 * `mix` maps enemy types to weights. `flow` is the wait in seconds between two arrivals.
 */

/** Tuning by difficulty. Enemies may read `ctx.mode.difficulty` for damage, accuracy and reaction. */
export const DIFFICULTY = {
  recruit: { id: 'recruit', label: 'recruit', numbers: 0.8, cap: -1, enemyDamage: 0.6, enemyAccuracy: 0.72, reaction: 1.35, score: 0.75 },
  regular: { id: 'regular', label: 'regular', numbers: 1, cap: 0, enemyDamage: 1, enemyAccuracy: 1, reaction: 1, score: 1 },
  veteran: { id: 'veteran', label: 'veteran', numbers: 1.25, cap: 2, enemyDamage: 1.5, enemyAccuracy: 1.2, reaction: 0.75, score: 1.5 },
};

/** Living enemies allowed at once, by quality preset. The director lowers it further when frames get slow. */
export const LIVING_CAP = { low: 5, medium: 6, high: 8, ultra: 9 };

export const BRIEFING = ['Saltworks depot', 'Kestrel Sound, 17:42', 'Tidewater 1, alone', 'Sable Group garrison, company strength'];
const CONTROL = 'Lighthouse';

export const PHASES = [
  {
    id: 'yard', kind: 'clear', title: 'Clear the container yard', objective: 'Clear the container yard',
    radio: [[CONTROL, 'Tidewater 1, you are inside the wire. Clear the yard before they know how few you are.']],
    waves: [
      { count: 5, mix: { rifleman: 1 }, title: 'Contact', text: 'Garrison patrol in the yard' },
      { count: 8, mix: { rifleman: 3, rusher: 1 }, title: 'Second patrol', text: 'Raiders are closing in between the containers' },
      { count: 9, mix: { rifleman: 2, rusher: 2 }, title: 'Third patrol', text: 'The street guard heard the shooting' },
    ],
    music: 0.5,
  },
  {
    id: 'office', kind: 'hold', title: 'Secure the cargo manifest', objective: 'Hold the cargo terminal', place: 'manifest', name: 'Cargo terminal', letter: 'A',
    action: 'Copying records',
    calm: 12, seconds: 90, flow: 3.4, opening: 4, mix: { rifleman: 3, rusher: 2 },
    radio: [[CONTROL, 'Their manifest is on the terminal by the concrete barrier. Stay close while I copy it.']],
    done: [[CONTROL, 'Got the manifest. Their next shipment is due at sundown.']],
    music: 0.6,
  },
  {
    id: 'crane', kind: 'hold', title: 'Hold the crane controls', objective: 'Hold the crane controls', place: 'crane', name: 'Crane controls', letter: 'B',
    action: 'Locking controls',
    calm: 16, seconds: 100, flow: 3, opening: 5, mix: { rifleman: 3, rusher: 2, marksman: 1 },
    radio: [[CONTROL, 'Find the crane controls in the factory hall. Watch the mezzanine for marksmen.']],
    done: [[CONTROL, 'Crane is locked. They cannot unload a thing. One more job.']],
    music: 0.65,
  },
  {
    id: 'relay', kind: 'plant', title: 'Destroy the relay cabinet', objective: 'Plant the charge on the relay cabinet', defend: 'Defend the charge', place: 'comms', name: 'Relay cabinet', letter: 'C',
    calm: 16, seconds: 90, plantSeconds: 4, flow: 2.7, opening: 5, mix: { rifleman: 3, rusher: 2, breacher: 1, marksman: 1, heavy: 0.6 },
    radio: [[CONTROL, 'The relay cabinet links them to the mainland. Put a charge on it and keep them away until it blows.']],
    armed: [[CONTROL, 'Charge is live. Ninety seconds. Nobody touches it.']],
    done: [[CONTROL, 'Relay is down. They are blind, and they are angry.']],
    music: 0.72,
  },
  {
    id: 'assault', kind: 'clear', title: 'Break the final assault', objective: 'Break the assault at the market', place: 'market', name: 'Market checkpoint', letter: 'D',
    calm: 18, radio: [[CONTROL, 'Everything they have left is heading for the market street. Fill your magazines and dig in.']],
    waves: [
      { count: 11, mix: { rifleman: 3, rusher: 2 }, title: 'Final assault', text: 'First group from both ends of the street' },
      { count: 13, mix: { rifleman: 2, rusher: 2, breacher: 1.5, marksman: 1 }, title: 'Second group', text: 'Breachers and marksmen' },
      { count: 14, mix: { rifleman: 2, rusher: 1.5, breacher: 1, marksman: 1, heavy: 2 }, title: 'Last group', text: 'Heavies up front' },
    ],
    done: [[CONTROL, 'That broke them. The boat is heading in. Get to the quay.']],
    music: 0.88,
  },
  {
    id: 'extract', kind: 'extract', title: 'Reach the quay', objective: 'Get to the quay', hold: 'Secure the landing point', place: 'quay', name: 'Extraction', letter: 'E',
    calm: 0, seconds: 20, flow: 3.2, opening: 4, mix: { rifleman: 3, rusher: 3 }, music: 0.95,
    radio: [[CONTROL, 'Smoke is on the quay. Keep moving, do not stop to fight.']],
  },
];

/** Where the boat lands, unless the level names its own objective `quay`. */
export const QUAY = [-13.4, 0, 29.8];

export const SCORE = { kill: 100, headshot: 50, heavy: 100, marksman: 50, longShot: 50, longShotMetres: 32, grenade: 50, barrel: 50, melee: 75, wave: 250, objective: 750, noDeaths: 2000, parSeconds: 900, perSecond: 5 };

/** Weapon offered at each supply point, once the first phase is done. `spare` is offered when it is already carried. */
export const REQUISITION = {
  fromPhase: 1,
  ammo_yard: { id: 'shotgun', name: 'Bastion 12' }, ammo_hall: { id: 'smg', name: 'Vesper 9K' }, ammo_street: { id: 'marksman', name: 'Meridian .308' },
  spare: { id: 'carbine', name: 'KV-4 Harrow' },
};
