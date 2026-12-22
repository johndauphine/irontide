/**
 * Supply points: hold the use key to refill ammunition and grenades. Once a crate is empty for a while it
 * offers its weapon instead, so that the player can change the loadout during the mission.
 */
import { REQUISITION } from './mission.js';

const REACH = 2.4;
const REFILL_SECONDS = 50;
const HOLD_SECONDS = 0.7;

export class Supplies {
  constructor(ctx, mode) { this.ctx = ctx; this.mode = mode; this.points = []; this.held = 0; this.active = null; }

  /** Read the crates from the level. Called when a mission starts. */
  place() {
    const objectives = this.ctx.world?.objectives ?? [];
    this.points = objectives.filter((o) => o.kind === 'ammo').map((o) => ({ id: o.id, position: o.position, ready: 0 }));
    for (const p of this.points) this.ctx.ui?.marker?.(`supply_${p.id}`, p.position.clone().setY(p.position.y + 1.1), 'Ammunition', 'supply');
    this.held = 0;
  }

  /** The weapon offered by a crate: one the player does not carry. */
  #offer(point) {
    const { weapons } = this.ctx;
    if (this.mode.phaseIndex < REQUISITION.fromPhase || !weapons?.give) return null;
    const carried = (weapons.slots ?? []).filter(Boolean).map((s) => s.id ?? s);
    return [REQUISITION[point.id], REQUISITION.spare].find((w) => w && !carried.includes(w.id)) ?? null;
  }

  /** True when nothing can be refilled. */
  #stocked() {
    const { slots = [], grenades = 0 } = this.ctx.weapons ?? {};
    return slots.length > 0 && grenades >= 2 && slots.every((s) => s && s.ammo >= s.magazine && s.reserve >= (s.definition?.reserve ?? Infinity));
  }

  /** @returns {boolean} true when a supply prompt is showing, so that others leave the prompt alone. */
  update(dt) {
    const { player, input, ui, weapons } = this.ctx; const from = player?.position;
    if (!from) return false;
    const point = this.points.find((p) => Math.abs(p.position.y - from.y) < 1.5 && Math.hypot(p.position.x - from.x, p.position.z - from.z) < REACH);
    if (point !== this.active) { this.active = point; this.held = 0; this.locked = true; }
    if (!point) return false;
    const now = this.mode.elapsed; const stocked = this.#stocked(); const full = now >= point.ready && !stocked; const offer = full ? null : this.#offer(point);
    if (stocked && !offer) return false;
    if (!full && !offer) { ui?.prompt?.({ key: '–', text: `Crate refills in ${Math.ceil(point.ready - now)} s` }); return true; }
    const holding = input.down('use');
    // A new hold is needed for each action, so nobody swaps a weapon by accident.
    if (!holding) { this.locked = false; this.held = 0; } else if (!this.locked) this.held += dt;
    ui?.prompt?.({ text: full ? 'Hold to resupply' : `Hold to take ${offer.name ?? offer.id}`, progress: this.held / HOLD_SECONDS });
    if (this.held < HOLD_SECONDS) return true;
    this.held = 0; this.locked = true;
    if (full) { weapons?.refill?.(); point.ready = now + REFILL_SECONDS; ui?.notify?.('Ammunition and grenades resupplied'); this.ctx.audio?.play?.('ui.pickup', { volume: 0.8 }); }
    else { weapons.give(offer.id); this.ctx.audio?.play?.('ui.pickup', { volume: 0.8 }); ui?.notify?.(`Picked up ${offer.name ?? offer.id}`); }
    return true;
  }
}
