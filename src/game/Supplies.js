/**
 * Supply points: hold the use key to refill ammunition and grenades. Once a crate is empty for a while it
 * offers its weapon instead, so that the player can change the loadout during the mission.
 */
import { REQUISITION_FROM_PHASE } from './mission.js';

const REACH = 2.4;
const REFILL_SECONDS = 50;
const HOLD_SECONDS = 0.7;

export class Supplies {
  constructor(ctx, mode) { this.ctx = ctx; this.mode = mode; this.points = []; this.held = 0; this.active = null; }

  /** Read the crates from the level. Called when a mission starts. */
  place() {
    const objectives = this.ctx.world?.objectives ?? [];
    this.points = objectives.filter((o) => o.kind === 'ammo').map((o, i) => ({ id: o.id, position: o.position, ready: 0, offer: i }));
    for (const p of this.points) this.ctx.ui?.marker?.(`supply_${p.id}`, p.position.clone().setY(p.position.y + 1.1), 'Ammunition', 'supply');
    this.held = 0;
  }

  /** The weapon offered by a crate: one the player does not carry. */
  #offer(point) {
    const { weapons } = this.ctx;
    if (this.mode.phaseIndex < REQUISITION_FROM_PHASE || !weapons?.give) return null;
    const all = weapons.catalogue ?? []; const list = Array.isArray(all) ? all : Object.values(all);
    const carried = new Set((weapons.slots ?? []).filter(Boolean).map((s) => s.id ?? s));
    const free = list.filter((w) => w?.id && !carried.has(w.id));
    return free.length ? free[point.offer % free.length] : null;
  }

  /** @returns {boolean} true when a supply prompt is showing, so that others leave the prompt alone. */
  update(dt) {
    const { player, input, ui, weapons } = this.ctx; const from = player?.position;
    if (!from) return false;
    const point = this.points.find((p) => Math.abs(p.position.y - from.y) < 1.5 && Math.hypot(p.position.x - from.x, p.position.z - from.z) < REACH);
    if (point !== this.active) { this.active = point; this.held = 0; this.locked = true; }
    if (!point) return false;
    const now = this.mode.elapsed; const full = now >= point.ready; const offer = full ? null : this.#offer(point);
    if (!full && !offer) { ui?.prompt?.({ key: '–', text: `Crate refills in ${Math.ceil(point.ready - now)} s` }); return true; }
    const holding = input.down('use');
    // A new hold is needed for each action, so nobody swaps a weapon by accident.
    if (!holding) { this.locked = false; this.held = 0; } else if (!this.locked) this.held += dt;
    ui?.prompt?.({ text: full ? 'Hold to resupply' : `Hold to take ${offer.name ?? offer.id}`, progress: this.held / HOLD_SECONDS });
    if (this.held < HOLD_SECONDS) return true;
    this.held = 0; this.locked = true;
    if (full) { weapons?.refill?.(); point.ready = now + REFILL_SECONDS; ui?.notify?.('Ammunition and grenades resupplied'); this.ctx.audio?.play?.('ui_supply', { volume: 0.8 }); }
    else { weapons.give(offer.id); ui?.notify?.(`Picked up ${offer.name ?? offer.id}`); }
    return true;
  }
}
