/**
 * Supply points: hold the use key to refill ammunition and grenades. Once a crate is empty for a while it
 * offers its weapon instead, so that the player can change the loadout during the mission.
 */
import { REQUISITION } from './mission.js';

const REACH = 2.4;
const REFILL_SECONDS = 50;
const HOLD_SECONDS = 0.7;

/** Tracks one cooldown per crate and a single interaction under the operator's hand. */
export class Supplies {
  constructor(ctx, mode) { this.ctx = ctx; this.mode = mode; this.points = []; this.held = 0; this.active = null; }

  /** Read the crates from the level. Called when a mission starts. */
  place() {
    const objectives = this.ctx.world?.objectives ?? [];
    this.points = objectives.filter((o) => o.kind === 'ammo').map((o) => ({
      id: o.id, position: o.position, ready: 0, stock: this.mode.equipment?.ammo.get(o.id),
    }));
    for (const p of this.points) {
      const anchor = p.stock?.position ?? p.position;
      this.ctx.ui?.marker?.(`supply_${p.id}`, anchor.clone().setY(anchor.y + 0.65), 'Ammunition', 'supply');
    }
    this.active = null; this.held = 0; this.action = null;
  }

  /** The weapon offered by a crate: one the player does not carry. */
  #offer(point) {
    const { weapons } = this.ctx;
    if (this.mode.phaseIndex < REQUISITION.fromPhase || !weapons?.give) return null;
    const local = REQUISITION[point.id], spare = REQUISITION.spare;
    let hasLocal = !local, hasSpare = false;
    for (const slot of weapons.slots ?? []) {
      const id = slot?.id ?? slot;
      if (id === local?.id) hasLocal = true;
      if (id === spare.id) hasSpare = true;
    }
    return !hasLocal ? local : hasSpare ? null : spare;
  }

  /** True when nothing can be refilled. */
  #stocked() {
    const { slots = [], grenades = 0, smokes = 2 } = this.ctx.weapons ?? {};
    return slots.length > 0 && grenades >= 2 && smokes >= 2 && slots.every((s) => s && s.ammo >= s.magazine && s.reserve >= (s.definition?.reserve ?? Infinity));
  }

  /** @returns {boolean} true when a supply prompt is showing, so that others leave the prompt alone. */
  update(dt) {
    const { player, input, ui, weapons } = this.ctx; const from = player?.position;
    if (!from) return false;
    let point = null;
    for (const p of this.points) {
      if (p.stock) p.stock.visible = this.mode.elapsed >= p.ready;
      if (Math.abs(p.position.y - from.y) < 1.5 && Math.hypot(p.position.x - from.x, p.position.z - from.z) < REACH) point = p;
    }
    if (point !== this.active) { this.active = point; this.held = 0; this.locked = true; this.action = null; }
    if (!point) return false;
    const now = this.mode.elapsed; const stocked = this.#stocked(); const full = now >= point.ready && !stocked; const offer = full ? null : this.#offer(point);
    const holding = input.down('use');
    // A reload or cooldown can change the offer during a hold. Never spend progress on a different action.
    const action = full ? 'refill' : offer?.id;
    if (this.action !== action) { this.action = action; this.held = 0; this.locked = holding; }
    if (stocked && !offer) return false;
    if (!full && !offer) { ui?.prompt?.({ key: '–', text: `Crate refills in ${Math.ceil(point.ready - now)} s` }); return true; }
    if (!holding) { this.locked = false; this.held = 0; } else if (!this.locked) this.held += dt;
    ui?.prompt?.({ text: full ? 'Hold to resupply' : `Hold to take ${offer.name ?? offer.id}`, progress: Math.min(this.held / HOLD_SECONDS, 1) });
    if (this.held < HOLD_SECONDS) return true;
    this.held = 0; this.locked = true;
    if (full) {
      weapons?.refill?.(); point.ready = now + REFILL_SECONDS;
      if (point.stock) point.stock.visible = false;
      ui?.notify?.('Ammunition and grenades resupplied');
    } else {
      if (weapons.give(offer.id) === false) { ui?.notify?.('Weapon unavailable'); return true; }
      ui?.notify?.(`Picked up ${offer.name ?? offer.id}`);
    }
    this.ctx.audio?.play?.('ui.pickup', { volume: 0.8 });
    return true;
  }
}
