/** Statistics, scoring and streaks. Listens to combat events and reports points through `mode:score`. */
import { SCORE } from './mission.js';

const CHAIN_SECONDS = 4;
const CHAINS = { 2: ['Double kill', 50], 3: ['Triple kill', 100], 4: ['Four at once', 150] };
const STREAKS = { 5: 150, 10: 300, 15: 500, 20: 750, 30: 1000 };

export class ScoreKeeper {
  constructor(ctx, mode) {
    this.ctx = ctx; this.mode = mode; this.reset();
    const on = (name, handler) => ctx.events.on(name, (payload) => { if (mode.state === 'playing') handler(payload); });
    on('weapon:fired', ({ hits = [] }) => { this.shots += 1; if (hits.some((hit) => hit?.kind === 'enemy')) this.hits += 1; });
    on('player:damaged', ({ amount = 0 }) => { this.damage += amount; });
    on('weapon:melee', () => { this.swing = ctx.engine.time; });
    on('enemy:killed', (event) => this.#kill(event));
  }

  reset() { Object.assign(this, { score: 0, kills: 0, headshots: 0, shots: 0, hits: 0, damage: 0, streak: 0, best: 0, deaths: 0, chain: 0, lastKill: -99, swing: -9 }); }

  /** Values to return to when the player restarts from a checkpoint. Deaths are kept. */
  snapshot() { const { score, kills, headshots, shots, hits, damage, best } = this; return { score, kills, headshots, shots, hits, damage, best }; }
  restore(values) { Object.assign(this, values, { streak: 0, chain: 0, lastKill: -99 }); }

  /**
   * How an enemy died: 'grenade', 'melee', 'barrel' or the source as given. Events carry `weapon` when the shooter
   * knows it. Without it, a blow is known by a swing within the last moment.
   */
  cause({ source, weapon, enemy }) {
    if (source !== 'player') return source;
    if (weapon === 'grenade') return 'grenade';
    const near = enemy?.position && this.ctx.player?.position?.distanceTo(enemy.position) < 3;
    return weapon === 'melee' || (near && this.ctx.engine.time - this.swing < 0.5) ? 'melee' : source;
  }

  get accuracy() { return this.shots ? Math.min(1, this.hits / this.shots) : 0; }

  award(points, reason) {
    const value = Math.round((points * this.mode.difficulty.score) / 5) * 5;
    this.score += value;
    this.ctx.events.emit('mode:score', { points: value, reason, score: this.score });
  }

  #kill(event) {
    const { enemy, headshot, point } = event; const source = this.cause(event);
    // Enemies can also die from their own grenades or from the end-of-phase cleanup.
    if (source === 'enemy' || source === 'cleanup') return;
    const { elapsed } = this.mode;
    this.kills += 1; this.streak += 1; this.best = Math.max(this.best, this.streak);
    this.chain = elapsed - this.lastKill < CHAIN_SECONDS ? this.chain + 1 : 1; this.lastKill = elapsed;
    this.award(SCORE.kill + (enemy?.type === 'heavy' ? SCORE.heavy : 0) + (enemy?.type === 'marksman' ? SCORE.marksman : 0), 'Hostile down');
    if (headshot) { this.headshots += 1; this.award(SCORE.headshot, 'Headshot'); }
    if (source === 'grenade' || source === 'explosion') this.award(SCORE.grenade, 'Grenade');
    if (source === 'barrel') this.award(SCORE.barrel, 'Barrel');
    if (source === 'melee') this.award(SCORE.melee, 'Melee');
    const from = this.ctx.player?.position; const at = enemy?.position ?? point;
    if (from && at && !['grenade', 'explosion', 'barrel'].includes(source) && from.distanceTo(at) > SCORE.longShotMetres) this.award(SCORE.longShot, 'Long shot');
    const chain = CHAINS[Math.min(4, this.chain)];
    if (chain) this.award(chain[1], chain[0]);
    if (STREAKS[this.streak]) this.award(STREAKS[this.streak], `${this.streak} without dying`);
  }
}
