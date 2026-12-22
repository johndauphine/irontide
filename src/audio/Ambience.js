/**
 * The place itself: beds that follow where the player stands, and single sounds from positions around them.
 * World data can add emitters: `ctx.world.sounds = [{ group: 'flap', position }]`.
 */
const HARBOUR_Z = 40; // The water lies along the south edge of the depot.

const random = (a, b) => a + Math.random() * (b - a);

/** Occasional sounds: seconds between them, distance, height above the player, and whether they also play in the title. */
const SPOTS = [
  { group: 'gull', every: [5, 17], distance: [18, 70], height: [10, 26] },
  { group: 'creak', every: [11, 28], distance: [10, 38], height: [0, 9] },
  { group: 'clank', every: [14, 36], distance: [16, 55], height: [0, 7] },
  { group: 'flap', every: [2.5, 8], distance: [6, 22], height: [1, 6] },
  { group: 'chain', every: [18, 45], distance: [12, 40], height: [3, 12] },
  { group: 'horn', every: [70, 160], distance: [260, 420], height: [0, 10] },
];

export class Ambience {
  constructor(system) {
    this.system = system;
    this.beds = {};
    this.wait = SPOTS.map(({ every }) => random(every[0] * 0.3, every[1]));
    this.battle = random(4, 10);
    this.volley = [];
    this.gust = 0.5; this.goal = 0.5;
  }

  /** Start the beds once their bank is there. */
  start() {
    const { voices, bank } = this.system;
    if (this.beds.wind || !bank.has('bed.wind')) return;
    for (const name of ['wind', 'sea', 'city', 'hall']) this.beds[name] = voices.play(`bed.${name}`, { volume: 0.01 });
  }

  update(dt, listener) {
    const { voices, acoustics } = this.system;
    this.start();
    const inside = acoustics.indoors;
    // Wind strength wanders. The beds breathe with it, and so do the tarps.
    if (Math.random() < dt * 0.22) this.goal = random(0.25, 1);
    this.gust += (this.goal - this.gust) * Math.min(1, dt * 0.5);
    this.tick = (this.tick ?? 0) - dt;
    if (this.tick <= 0) {
      this.tick = 0.25;
      const sea = 1 / (1 + Math.max(0, HARBOUR_Z - listener.z) / 14);
      voices.level(this.beds.wind, (0.35 + 0.85 * this.gust) * (1 - 0.72 * inside), 0.6);
      voices.level(this.beds.city, 0.55 * (1 - 0.6 * inside), 0.8);
      voices.level(this.beds.sea, 1.1 * sea * (1 - 0.65 * inside), 0.8);
      voices.level(this.beds.hall, 0.8 * inside, 0.6);
    }
    SPOTS.forEach((spot, i) => {
      this.wait[i] -= dt * (spot.group === 'flap' ? 0.4 + this.gust * 1.4 : 1);
      if (this.wait[i] > 0) return;
      this.wait[i] = random(...spot.every);
      voices.play(spot.group, { position: this.#somewhere(spot, listener), travel: false, volume: random(0.6, 1) });
    });
    this.#distantFight(dt, listener);
  }

  /** A tagged emitter of the level when there is one near, otherwise a random direction. */
  #somewhere({ group, distance, height }, listener) {
    const tagged = this.system.ctx.world?.sounds?.filter?.((s) => s.group === group);
    if (tagged?.length) return tagged[Math.floor(Math.random() * tagged.length)].position;
    const angle = random(0, Math.PI * 2), away = random(...distance);
    return { x: listener.x + Math.cos(angle) * away, y: listener.y + random(...height), z: listener.z + Math.sin(angle) * away };
  }

  /** Another fight across the harbour: bursts from one direction, now and then a heavy blast. */
  #distantFight(dt, listener) {
    this.battle -= dt;
    if (this.battle <= 0) {
      this.battle = random(7, 24);
      const angle = random(0, Math.PI * 2), away = random(190, 330);
      const position = { x: listener.x + Math.cos(angle) * away, y: 12, z: listener.z + Math.sin(angle) * away };
      if (Math.random() < 0.18) this.volley.push({ wait: 0, group: 'blast.far', position, volume: 0.55 });
      else {
        const kind = ['rifle', 'lmg', 'smg'][Math.floor(Math.random() * 3)], gap = random(0.085, 0.13), rounds = 2 + Math.floor(Math.random() * 7);
        for (let i = 0; i < rounds; i += 1) this.volley.push({ wait: i * gap * random(0.94, 1.06), group: `far.${kind}`, position, volume: random(0.5, 0.8) });
      }
    }
    for (let i = this.volley.length - 1; i >= 0; i -= 1) {
      const shot = this.volley[i];
      shot.wait -= dt;
      if (shot.wait > 0) continue;
      this.system.voices.play(shot.group, { position: shot.position, volume: shot.volume, tone: 1100, clear: true });
      this.volley.splice(i, 1);
    }
  }
}
