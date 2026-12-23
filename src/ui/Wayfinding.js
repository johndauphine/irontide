/** Compass strip and world markers: everything that points at places. */
import * as THREE from 'three';
import { EDGE, MARKS, NEEDLE } from './icons.js';
import { animate, el, metrics, setClass, setOpacity, setText, setTransform, svg } from './dom.js';

const REM_PER_DEGREE = 0.19;
const CARDINALS = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
const wrap = (degrees) => ((degrees + 540) % 360) - 180;

/** Heading strip. North is -Z, east is +X. */
export class Compass {
  constructor(parent) {
    this.root = el('div', 'compass', parent);
    svg('0 0 14 9', NEEDLE, 'needle', this.root);
    const win = el('div', 'win', this.root);
    this.strip = el('div', 'strip', win);
    // Two extra half turns on both sides, so the strip never shows an end.
    for (let d = -180; d <= 540; d += 5) {
      const major = d % 15 === 0;
      const tick = el('i', major ? 'big' : '', this.strip);
      tick.style.left = `${d * REM_PER_DEGREE}rem`;
      if (!major) continue;
      const value = (d + 360) % 360;
      el('b', CARDINALS[value] ? 'card' : '', this.strip, CARDINALS[value] ?? String(value)).style.left = `${d * REM_PER_DEGREE}rem`;
    }
    this.layer = el('div', 'win', this.root);
    this.marks = new Map();
    this.shots = Array.from({ length: 6 }, () => { const node = el('div', 'mark shot', this.layer); node.style.opacity = 0; return { node, position: new THREE.Vector3(), until: 0 }; });
    this.next = 0;
  }

  mark(id, position, kind, letter) {
    let entry = this.marks.get(id);
    if (!position || kind === 'supply') { entry?.node.remove(); this.marks.delete(id); return; }
    if (!entry) {
      const node = el('div', 'mark', this.layer);
      const [box, markup] = MARKS[kind](letter);
      svg(box, markup, '', node);
      entry = { node, position: new THREE.Vector3() };
      this.marks.set(id, entry);
    }
    entry.position.copy(position);
  }

  shot(position, now) {
    let slot = this.shots.find((s) => s.until > now && s.position.distanceToSquared(position) < 9);
    if (!slot) { slot = this.shots[this.next]; this.next = (this.next + 1) % this.shots.length; }
    slot.position.copy(position); slot.until = now + 1.6;
  }

  update(x, z, heading, now) {
    const degrees = (heading * 57.29578 + 720) % 360;
    setTransform(this.strip, `translateX(${(-degrees * REM_PER_DEGREE * metrics.rem).toFixed(1)}px)`);
    for (const entry of this.marks.values()) this.#place(entry, x, z, degrees);
    for (const shot of this.shots) {
      const left = shot.until - now;
      setOpacity(shot.node, Math.min(1, Math.max(0, left * 1.5)));
      if (left > 0) this.#place(shot, x, z, degrees);
    }
  }

  #place(entry, x, z, degrees) {
    const bearing = Math.atan2(entry.position.x - x, -(entry.position.z - z)) * 57.29578;
    const offset = THREE.MathUtils.clamp(wrap(bearing - degrees), -76, 76);
    setTransform(entry.node, `translateX(${(offset * REM_PER_DEGREE * metrics.rem).toFixed(1)}px)`);
  }
}

/** Marks that float over places in the world, clamped to an ellipse when off screen. */
export class Markers {
  #v = new THREE.Vector3();

  constructor(parent) { this.root = el('div', 'markers', parent); this.items = new Map(); }

  set(id, position, label, kind, letter) {
    let item = this.items.get(id);
    if (!position) { item?.node.remove(); this.items.delete(id); return; }
    if (item && (item.kind !== kind || item.letter !== letter)) { item.node.remove(); item = null; }
    if (!item) {
      const node = el('div', 'marker', this.root); const inner = el('div', 'in', node);
      const edge = svg('0 0 64 64', EDGE, 'edge', inner);
      const [box, markup] = (MARKS[kind] ?? MARKS.objective)(letter);
      svg(box, markup, '', inner);
      item = { node, inner, edge, kind, letter, name: el('div', 'name', inner), dist: el('div', 'dist', inner), position: new THREE.Vector3() };
      this.items.set(id, item);
      animate(inner, [{ opacity: 0, transform: 'scale(1.8)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.75,.2,1)', fill: 'none' });
    }
    item.position.copy(position);
    setText(item.name, label ?? '');
  }

  update(camera, ads, drawing = false) {
    const { width, height } = metrics;
    const v = this.#v;
    for (const item of this.items.values()) {
      const distance = camera.position.distanceTo(item.position);
      const supply = item.kind === 'supply' || item.kind === 'weapon';
      // Supplies are only worth showing nearby and in view.
      const near = !supply || distance < 28;
      v.copy(item.position).applyMatrix4(camera.matrixWorldInverse);
      const behind = v.z > -0.05;
      v.applyMatrix4(camera.projectionMatrix);
      let x = v.x * 0.5; let y = -v.y * 0.5;
      if (behind) { x = -x; y = Math.abs(y) + 0.5; }
      const rx = 0.5 * Math.min(1, (height * 1.7) / width) - 0.06; const ry = 0.36;
      const reach = Math.hypot(x / rx, y / ry);
      const clamped = behind || reach > 1;
      if (clamped && reach > 1e-4) { x /= reach; y /= reach; }
      const radius = Math.hypot(x * width, y * height) / height;
      // At the terminal the device readout and the objective panel take over.
      const reached = item.kind === 'objective' && distance < 2.6;
      const inSight = ads > 0.3 && radius < 0.24;
      const hidden = !near || reached || inSight || (supply && (drawing || clamped || ads > 0.3));
      const alpha = ads > 0.5 ? 0.3 : radius < 0.09 ? 0.5 : supply ? Math.min(0.9, (28 - distance) / 8) : 1;
      setOpacity(item.inner, hidden ? 0 : alpha);
      setClass(item.edge, 'on', clamped);
      setOpacity(item.name, clamped || (supply && distance > 12) ? 0 : 1); // From afar the picture says enough.
      if (clamped) setTransform(item.edge, `rotate(${(Math.atan2(x * width, -y * height) * 57.29578).toFixed(0)}deg)`);
      setTransform(item.node, `translate(${((x + 0.5) * width).toFixed(1)}px,${((y + 0.5) * height).toFixed(1)}px)`);
      setText(item.dist, supply || distance < 1.5 ? '' : `${Math.round(distance)} m`);
    }
  }
}
