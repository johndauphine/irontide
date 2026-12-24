/**
 * In-game HUD. Reads a `source` with the shape of ctx (player, weapons, camera, mode), so the demo can
 * replace it, and reacts to the events of the contract. Per-frame work is limited to transforms.
 */
import * as THREE from 'three';
import { GROUP } from '../shared/constants.js';
import { ARC, BARREL, GRENADE, HITS, MODES, NOW, SKULL, SMOKE, gunImage } from './icons.js';
import { Compass, Markers } from './Wayfinding.js';
import { Minimap } from './Minimap.js';
import { animate, clock, el, metrics, setClass, setOpacity, setText, setTransform, svg, thousands } from './dom.js';
import { paintBlood } from './blood.js';

const EASE = 'cubic-bezier(.2,.75,.2,1)';
const MODE_NAMES = { auto: 'Auto', semi: 'Semi', single: 'Semi', burst: 'Burst', pump: 'Pump', bolt: 'Bolt' };
const MAX_TICKS = 60;
const ARCS = 6;
const AIM_RANGE = 90;
/** Readable enemy names by type id. */
export const FOES = { rifleman: 'Rifleman', assault: 'Rifleman', rusher: 'Raider', flanker: 'Raider', smg: 'Raider', marksman: 'Marksman', sniper: 'Marksman', heavy: 'Heavy', gunner: 'Heavy', grenadier: 'Grenadier', breacher: 'Breacher' };
export const foeName = (type) => FOES[type] ?? (type ? type[0].toUpperCase() + type.slice(1) : 'Hostile');

export class Hud {
  #direction = new THREE.Vector3();
  #eye = new THREE.Vector3();

  constructor(ctx, parent) {
    this.ctx = ctx;
    this.source = ctx;
    this.root = el('div', 'hud', parent);
    for (const corner of ['tl', 'top', 'bl', 'br']) el('div', `scrim ${corner}`, this.root);
    this.blood = el('canvas', 'blood', this.root);
    paintBlood(this.blood);
    this.markers = new Markers(this.root);
    this.safe = el('div', 'safe', this.root);
    this.compass = new Compass(this.safe);
    this.minimap = new Minimap(this.safe);
    this.#buildObjective(); this.#buildWeapon(); this.#buildVitals(); this.#buildCentre(); this.#buildMessages();
    this.fps = el('div', 'fps', this.safe); this.frames = 0; this.frameTime = 0;
    this.pop = { sum: 0, until: 0, lines: [] };
    this.gap = 0; this.aimCheck = 0; this.beat = 0; this.hurt = 0;
    this.#listen();
  }

  // ---------- construction ----------

  #buildObjective() {
    const root = el('div', 'objective', this.safe);
    svg('0 0 20 20', NOW, '', root);
    this.objective = { root, what: el('div', 'what', root) };
    const spacer = el('div', '', root); spacer.style.gridColumn = '1';
    this.objective.detail = el('div', 'detail', root);
    this.objective.bar = el('div', 'bar', root);
    this.objective.fill = el('i', '', this.objective.bar);
    this.objective.root.classList.add('off'); this.objective.root.$c_off = true;
  }

  #buildWeapon() {
    const root = el('div', 'weapon', this.safe);
    const w = { root, name: el('div', 'name', root) };
    w.ticks = el('div', 'ticks', root); w.nodes = [];
    const row = el('div', 'row', root);
    w.gun = el('div', 'gun', row); w.count = el('div', 'count', row); w.reserve = el('div', 'reserve', row);
    const foot = el('div', 'foot', root); foot.style.marginTop = '.85rem';
    w.alt = el('div', 'alt', foot); el('span', 'key', w.alt, '1'); w.altName = el('span', '', w.alt);
    w.mode = el('div', 'mode', foot); w.modeIcon = svg('0 0 32 16', MODES.auto, '', w.mode); w.modeName = el('span', '', w.mode);
    w.nades = el('div', 'nades', foot);
    w.smokeNodes = [0, 1].map(() => svg('0 0 22 25', SMOKE, '', w.nades));
    w.nadeNodes = [0, 1, 2, 3].map(() => svg('0 0 22 25', GRENADE, '', w.nades));
    this.weapon = w;
  }

  #buildVitals() {
    const root = el('div', 'vitals', this.safe);
    const score = el('div', 'score', root);
    const field = (label) => { const span = el('span', '', score, label); return el('b', '', span); };
    this.vitals = { root, score: field('Score'), kills: field('Kills'), time: field('Time') };
    const who = el('div', 'who', root);
    el('span', '', who, 'Tidewater 1'); this.vitals.number = el('span', '', who);
    const hp = el('div', 'hp', root);
    this.vitals.ghost = el('i', 'ghost', hp); this.vitals.fill = el('i', 'fill', hp);
    const scale = el('div', 'scale', root);
    for (let i = 0; i <= 20; i += 1) el('i', '', scale);
  }

  #buildCentre() {
    const c = el('div', 'center', this.root); this.centre = c;
    this.arcs = Array.from({ length: ARCS }, () => { const node = el('div', 'arc', c); svg('0 0 400 400', ARC, '', node); return { node, from: new THREE.Vector3(), until: 0, power: 1 }; });
    this.nextArc = 0;
    const cross = el('div', 'crosshair', c);
    this.cross = { root: cross, up: el('i', 'v', cross), down: el('i', 'v', cross), left: el('i', 'h', cross), right: el('i', 'h', cross), dot: el('i', 'dot', cross) };
    this.hits = Object.fromEntries(Object.entries(HITS).map(([name, markup]) => [name, svg('0 0 64 64', markup, 'hit', c)]));
    this.hint = el('div', 'hint', c);
    const prompt = el('div', 'prompt', c); const line = el('div', 'line', prompt);
    this.prompt = { root: prompt, key: el('span', 'key', line, 'E'), text: el('span', '', line) };
    this.prompt.bar = el('div', 'bar', prompt); this.prompt.fill = el('i', '', this.prompt.bar);
    const pops = el('div', 'pops', c);
    this.pops = { sum: el('div', 'sum', pops) }; this.pops.why = el('div', 'why', pops);
  }

  #buildMessages() {
    this.feed = el('div', 'feed', this.safe); this.feedItems = [];
    const banner = el('div', 'banner', this.root); const big = el('div', 'big', banner);
    this.banner = { root: banner, big: el('span', '', big), rule: el('i', 'rule', banner), small: el('div', 'small', banner) };
    const sub = el('div', 'subtitle', this.root);
    this.subtitle = { root: sub, who: el('b', '', sub), text: el('span', '', sub), until: 0, queue: [] };
    this.notes = el('div', 'notes', this.safe); this.noteItems = [];
  }

  #listen() {
    const on = (name, handler) => this.ctx.events.on(name, handler);
    on('enemy:hit', ({ headshot, enemy, source }) => { if (this.#byPlayer(source) && enemy?.alive !== false) this.hitMarker(headshot ? 'head' : 'normal'); });
    on('enemy:killed', (event) => {
      const { enemy, headshot, source } = event;
      if (!this.#byPlayer(source)) return;
      this.hitMarker('kill');
      this.kill(foeName(enemy?.type), this.source.weapons?.current?.id, headshot, this.ctx.mode?.stats?.cause?.(event) ?? source);
    });
    on('enemy:fired', ({ enemy, origin }) => {
      const p = enemy?.position ?? origin; if (!p) return;
      this.minimap.shot(p, this.now); this.compass.shot(p, this.now);
    });
    on('player:damaged', ({ amount = 10, from }) => this.damaged(amount, from));
    on('mode:score', ({ points, reason }) => this.score(points, reason));
  }

  #byPlayer(source) { return source !== 'enemy' && source !== 'world' && source !== 'cleanup' && !source?.isEnemy && !this.ctx.enemies?.list?.includes?.(source); }

  // ---------- actions ----------

  hitMarker(kind) {
    for (const [name, node] of Object.entries(this.hits)) if (name !== kind) node.$animation?.cancel();
    const kill = kind === 'kill';
    animate(this.hits[kind], [
      { opacity: 1, transform: `scale(${kill ? 1.35 : 1.18})` }, { opacity: 1, transform: 'scale(1)', offset: 0.3 }, { opacity: 1, transform: 'scale(1)', offset: 0.55 }, { opacity: 0, transform: `scale(${kill ? 1.12 : 0.94})` },
    ], { duration: kill ? 300 : 180, easing: 'ease-out' });
  }

  damaged(amount, from) {
    this.hurt = Math.min(1, this.hurt + amount / 45);
    const point = from?.isVector3 ? from : from?.position;
    if (!point) return;
    let arc = this.arcs.find((a) => a.until > this.now && a.from.distanceToSquared(point) < 4);
    if (!arc) { arc = this.arcs[this.nextArc]; this.nextArc = (this.nextArc + 1) % ARCS; }
    arc.from.copy(point); arc.until = this.now + 1.5; arc.power = Math.min(1, 0.55 + amount / 60);
  }

  /** Score text right of the aim point. Quick gains add up to one total. */
  score(points, reason) {
    if (!points) return;
    const { pop, pops, now } = this;
    if (now > pop.until) { pop.sum = 0; }
    pop.sum += points; pop.until = now + 2.1;
    setText(pops.sum, `+${thousands(pop.sum)}`);
    animate(pops.sum, [{ opacity: 1, transform: 'scale(1.22)' }, { opacity: 1, transform: 'none', offset: 0.09 }, { opacity: 1, transform: 'none', offset: 0.86 }, { opacity: 0, transform: 'none' }], { duration: 2100, easing: 'ease-out' });
    if (!reason) return;
    const node = el('span', '', pops.why, reason);
    pop.lines.forEach((line, i) => this.#shift(line, i + 1));
    pop.lines.unshift(node); pop.lines.splice(3).forEach((n) => n.remove());
    this.#shift(node, 0, true);
    const fade = node.animate([{ opacity: 0 }, { opacity: 1, offset: 0.05 }, { opacity: 1, offset: 0.85 }, { opacity: 0 }], { duration: 2000, fill: 'both' });
    fade.onfinish = () => { node.remove(); pop.lines = pop.lines.filter((n) => n !== node); };
  }

  /** Lists slide by whole lines. `y` is in line heights of the item itself, so no layout is read. */
  #shift(node, row, instant = false) {
    if (!instant && !node.style.transition) node.style.transition = `transform .18s ${EASE}`;
    node.style.transform = `translateY(${row * 100}%)`;
  }

  kill(name, weaponId, headshot, source) {
    const node = el('div', 'entry', this.feed);
    el('b', '', node, 'Tidewater 1');
    if (source === 'grenade' || source === 'explosion') svg('0 0 22 25', GRENADE, '', node);
    else if (source === 'barrel') svg('0 0 22 25', BARREL, '', node);
    else el('i', 'gun', node).style.setProperty('--gun', gunImage(weaponId));
    if (headshot) svg('0 0 20 20', SKULL, '', node);
    el('b', 'foe', node, name);
    this.feedItems.forEach((item, i) => { item.style.transition = `transform .18s ${EASE}`; item.style.transform = `translateY(${-(i + 1) * 118}%)`; });
    this.feedItems.unshift(node); this.feedItems.splice(5).forEach((n) => n.remove());
    const fade = node.animate([{ opacity: 0 }, { opacity: 1, offset: 0.03 }, { opacity: 1, offset: 0.9 }, { opacity: 0 }], { duration: 5200, fill: 'both' });
    fade.onfinish = () => { node.remove(); this.feedItems = this.feedItems.filter((n) => n !== node); };
  }

  notify(text) {
    const node = el('div', '', this.notes, text);
    this.noteItems.forEach((item, i) => { item.style.transition = `transform .18s ${EASE}`; item.style.transform = `translateY(${(i + 1) * 110}%)`; });
    this.noteItems.unshift(node); this.noteItems.splice(4).forEach((n) => n.remove());
    const fade = node.animate([{ opacity: 0 }, { opacity: 1, offset: 0.05 }, { opacity: 1, offset: 0.88 }, { opacity: 0 }], { duration: 3600, fill: 'both' });
    fade.onfinish = () => { node.remove(); this.noteItems = this.noteItems.filter((n) => n !== node); };
  }

  /** Large message under the compass. */
  showBanner(big, small = '', { danger = false, seconds = 3.4 } = {}) {
    const b = this.banner;
    setText(b.big, big); setText(b.small, small); setClass(b.root, 'danger', danger);
    const duration = seconds * 1000; const early = 240 / duration;
    animate(b.root, [{ opacity: 0 }, { opacity: 1, offset: 0.02 }, { opacity: 1, offset: 0.9 }, { opacity: 0 }], { duration });
    animate(b.big, [{ transform: 'translateY(105%)' }, { transform: 'none', offset: early }, { transform: 'none' }], { duration, easing: EASE });
    animate(b.rule, [{ transform: 'scaleX(0)' }, { transform: 'none', offset: early * 1.6 }, { transform: 'none' }], { duration, easing: EASE });
    animate(b.small, [{ opacity: 0 }, { opacity: 0, offset: early }, { opacity: 1, offset: early * 2 }, { opacity: 1 }], { duration });
  }

  /** Radio lines wait for each other, so that speech never overlaps. */
  say(who, text, seconds = 2 + text.length * 0.045) { this.subtitle.queue.push({ who, text, seconds }); if (this.subtitle.queue.length > 4) this.subtitle.queue.shift(); }

  setObjective(text, progress, detail, alert = false) {
    const o = this.objective;
    setClass(o.root, 'off', !text);
    if (!text) return;
    if (setText(o.what, text)) animate(o.what, [{ opacity: 0, transform: 'translateX(-.8rem)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: EASE, fill: 'none' });
    setText(o.detail, detail ?? ''); setClass(o.detail, 'alert', alert);
    const has = Number.isFinite(progress);
    setOpacity(o.bar, has ? 1 : 0);
    if (has) setTransform(o.fill, `scaleX(${Math.min(1, Math.max(0, progress)).toFixed(3)})`);
  }

  setPrompt(prompt) {
    const p = this.prompt;
    setClass(p.root, 'on', !!prompt);
    if (!prompt) return;
    setText(p.key, prompt.key ?? 'E'); setText(p.text, prompt.text);
    setClass(p.bar, 'on', prompt.progress > 0);
    setTransform(p.fill, `scaleX(${(prompt.progress ?? 0).toFixed(3)})`);
  }

  marker(id, position, label, kind = 'objective', letter = '') {
    this.markers.set(id, position, label, kind, letter);
    this.compass.mark(id, position, kind, letter);
    this.minimap.mark(id, position, kind, letter);
  }

  clearMarkers() { for (const id of [...this.markers.items.keys()]) this.marker(id, null); }

  /** Forget everything transient when a mission starts or restarts. */
  reset() {
    this.clearMarkers(); this.setPrompt(null); this.setObjective(null);
    for (const node of [...this.feedItems, ...this.noteItems, ...this.pop.lines]) node.remove();
    this.feedItems = []; this.noteItems = []; this.pop = { sum: 0, until: 0, lines: [] };
    for (const node of [this.pops.sum, this.banner.root, ...Object.values(this.hits)]) node.$animation?.cancel();
    this.subtitle.queue.length = 0; this.subtitle.until = 0; this.hurt = 0;
    for (const arc of this.arcs) arc.until = 0;
    for (const blip of this.minimap.blips) blip.until = 0;
    for (const shot of this.compass.shots) shot.until = 0;
  }

  // ---------- per frame ----------

  update(dt, now, visible) {
    this.now = now;
    setClass(this.root, 'on', visible);
    if (!visible) return;
    const { camera, player, settings } = this.source;
    camera.getWorldDirection(this.#direction);
    const heading = Math.atan2(this.#direction.x, -this.#direction.z);
    const outside = !!player?.thirdPerson;
    const { x, z } = outside ? player.position : camera.position; // The camera stands behind the operator.
    const ads = player?.ads ?? 0;
    setClass(this.root, 'aiming', ads > 0.2);
    this.compass.update(x, z, heading, now);
    this.minimap.update(x, z, heading, now, settings.get('minimapRotate') ?? true);
    this.markers.update(camera, ads, this.source.weapons?.action === 'draw');
    this.#updateWeapon(this.source.weapons, player);
    this.#updateCrosshair(dt, this.source.weapons?.current, player, ads, camera);
    this.#updateVitals(dt, player, now);
    this.#updateArcs(now, heading, x, z);
    this.#updateSubtitle(now);
    this.#updateFps(dt);
  }

  #updateWeapon(weapons, player) {
    const w = this.weapon; const gun = weapons?.current;
    setOpacity(w.root, gun ? 1 : 0);
    if (!gun) { setClass(this.hint, 'on', false); return; }
    setText(w.name, gun.name ?? '');
    if (w.id !== gun.id) { w.id = gun.id; w.gun.style.setProperty('--gun', gunImage(gun.id)); }
    const { ammo = 0, reserve = 0 } = gun; const size = gun.magazine || 30;
    const low = ammo <= Math.ceil(size * 0.25);
    setText(w.count, ammo); setText(w.reserve, Number.isFinite(reserve) ? reserve : '');
    setClass(w.count, 'low', low);
    this.#updateTicks(ammo, size, low);
    const mode = String(gun.mode ?? 'auto').toLowerCase();
    if (w.modeId !== mode) { w.modeId = mode; w.modeIcon.innerHTML = MODES[mode] ?? MODES.semi; setText(w.modeName, MODE_NAMES[mode] ?? mode); }
    const nades = weapons.grenades ?? 0;
    w.nadeMax = Math.max(w.nadeMax ?? 2, nades);
    w.nadeNodes.forEach((node, i) => { setClass(node, 'off', i >= w.nadeMax); setOpacity(node, i < nades ? 1 : 0.22); });
    w.smokeNodes.forEach((node, i) => setOpacity(node, i < (weapons.smokes ?? 0) ? 1 : 0.22));
    const slots = weapons.slots ?? [];
    const previous = weapons.lastSlot;
    const index = slots[previous] && previous !== weapons.index
      ? previous : slots.findIndex((s) => s && (s.id ?? s) !== gun.id);
    const other = slots[index];
    setOpacity(w.alt, other ? 1 : 0);
    if (other) { setText(w.alt.firstChild, this.ctx.ui?.padActive ? 'Y' : index + 1); setText(w.altName, other.name ?? other.id ?? other); }
    this.#updateHint(gun, ammo, reserve, low, player);
  }

  #updateTicks(ammo, size, low) {
    const w = this.weapon; const count = Math.min(size, MAX_TICKS);
    if (w.size !== count) {
      w.size = count; w.ticks.replaceChildren(); w.nodes = Array.from({ length: count }, () => el('i', '', w.ticks)); w.shown = undefined;
    }
    const shown = Math.ceil((Math.min(ammo, size) / size) * count);
    if (w.shown === shown && w.low === low) return;
    w.shown = shown; w.low = low;
    w.nodes.forEach((node, i) => { const spent = i < count - shown; setClass(node, 'spent', spent); setClass(node, 'last', low && !spent); });
  }

  #updateHint(gun, ammo, reserve, low, player) {
    const pad = this.ctx.ui?.padActive;
    let text = '';
    if (gun.reloading || player?.alive === false) text = '';
    else if (ammo === 0 && reserve === 0) text = 'No ammunition';
    else if (ammo === 0) text = `Reload  [${pad ? 'X' : 'R'}]`;
    else if (low && reserve > 0) text = `Low ammo  [${pad ? 'X' : 'R'}]`;
    if (text) setText(this.hint, text);
    setClass(this.hint, 'on', !!text); setClass(this.hint, 'bad', ammo === 0);
  }

  #updateCrosshair(dt, gun, player, ads, camera) {
    const c = this.cross;
    const wanted = this.ctx.settings.get('crosshair') ?? true;
    const hide = !gun || !wanted || (ads > 0.35 && !player?.thirdPerson) || player?.alive === false || (player?.sprinting && !player?.sliding);
    setOpacity(c.root, hide ? 0 : 1);
    if (hide) return;
    // `spread` is the half angle of the shot cone in radians. Project it onto the screen.
    const spread = Math.min(0.25, gun.spread ?? 0.02);
    const pixels = (Math.tan(spread) / Math.tan((camera.fov * Math.PI) / 360)) * metrics.height * 0.5;
    const target = Math.max(0.55 * metrics.rem, pixels + 0.31 * metrics.rem);
    this.gap += (target - this.gap) * (dt ? Math.min(1, dt * 24) : 1);
    const g = this.gap.toFixed(1);
    setTransform(c.up, `translateY(-${g}px)`); setTransform(c.down, `translateY(${g}px)`);
    setTransform(c.left, `translateX(-${g}px)`); setTransform(c.right, `translateX(${g}px)`);
    this.aimCheck -= dt;
    if (this.aimCheck > 0) return;
    this.aimCheck = 0.1;
    // Red over a target, ten times a second.
    let origin = camera.position, reach = 0;
    if (player?.thirdPerson) { origin = this.#eye; reach = player.aimLine(this.#eye, this.#direction); }
    const hit = this.source.physics?.raycast?.(origin, this.#direction, AIM_RANGE, { mask: GROUP.STATIC | GROUP.PROP | GROUP.ENEMY });
    const hot = hit?.kind === 'enemy' && hit.ref?.alive !== false && !this.source.weapons?.smokeBetween?.(origin, hit.point);
    setClass(c.root, 'hot', hot);
    // From behind the shoulder the camera can see past a corner that the gun cannot shoot past. The mark turns into an X.
    setClass(c.root, 'blocked', !hot && !!hit && hit.distance < reach - 0.5);
  }

  #updateVitals(dt, player, now) {
    const v = this.vitals; const mode = this.source.mode;
    const max = player?.maxHealth || 100; const health = Math.max(0, player?.health ?? max); const ratio = Math.min(1, health / max);
    setText(v.number, Math.ceil(health));
    const scale = `scaleX(${ratio.toFixed(3)})`;
    setTransform(v.fill, scale); setTransform(v.ghost, scale);
    setClass(v.root, 'hurt', ratio < 0.4);
    setText(v.score, thousands(mode?.score ?? 0)); setText(v.kills, mode?.kills ?? 0); setText(v.time, clock(mode?.elapsed ?? 0));
    this.hurt = Math.max(0, this.hurt - dt * 0.9);
    const low = ratio < 0.45 && player?.alive !== false ? (0.45 - ratio) / 0.45 : 0;
    const pulse = low ? 0.86 + 0.14 * Math.sin(now * 6.2) : 1;
    setOpacity(this.blood, Math.min(1, (low * 0.95 + 0.12 * (low > 0)) * pulse + this.hurt * 0.4));
    // One post-processing beat per heartbeat while badly hurt.
    if (low > 0.1 && now > this.beat && dt > 0) { this.beat = now + 1.02 - low * 0.35; this.ctx.render?.pulse?.({ damage: 0.18 + low * 0.3, desaturate: low * 0.7 }); }
  }

  #updateArcs(now, heading, x, z) {
    for (const arc of this.arcs) {
      const left = arc.until - now;
      setOpacity(arc.node, Math.min(1, Math.max(0, left * 1.6)) * arc.power);
      if (left <= 0) continue;
      const bearing = Math.atan2(arc.from.x - x, -(arc.from.z - z)) - heading;
      setTransform(arc.node, `rotate(${(bearing * 57.29578).toFixed(0)}deg)`);
    }
  }

  #updateSubtitle(now) {
    const s = this.subtitle;
    if (now < s.until) return;
    if (now < s.until + 0.3 || !s.queue.length) { setClass(s.root, 'on', false); return; }
    const { who, text, seconds } = s.queue.shift();
    setText(s.who, `${who}:`); setText(s.text, text); setClass(s.root, 'on', true); s.until = now + seconds;
    this.ctx.audio?.play?.('squelch', { volume: 0.35 });
  }

  #updateFps(dt) {
    const show = this.ctx.settings.get('showFps') ?? false;
    setOpacity(this.fps, show ? 1 : 0);
    this.frames += 1; this.frameTime += dt;
    if (this.frameTime < 0.5) return;
    if (show) setText(this.fps, `${Math.round(this.frames / this.frameTime)} fps`);
    this.frames = 0; this.frameTime = 0;
  }
}
