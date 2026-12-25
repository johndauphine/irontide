/**
 * Performance readout (`?stats=1`) and benchmark tour (`?bench=1`). Neither is created without its parameter.
 * Both log through the logger, so the numbers can also be read from the console with `&log=info`.
 */
import * as THREE from 'three';
import { createLogger } from '../core/logger.js';
import { QUALITY } from '../core/settings.js';

const log = createLogger('stats');
const WINDOW = 600; // Frames in the rolling window.

/** Rolling frame times with average and 1 % low. */
export class FrameTimes {
  constructor(size = WINDOW) { this.data = new Float32Array(size); this.sorted = new Float32Array(size); this.clear(); }
  clear() { this.count = 0; this.at = 0; }
  add(ms) { this.data[this.at] = ms; this.at = (this.at + 1) % this.data.length; this.count = Math.min(this.count + 1, this.data.length); }
  /** @returns {{ms: number, fps: number, low: number}} mean time, its rate, and the rate of the slowest 1 % of frames */
  summary() {
    const n = this.count;
    if (n < 2) return { ms: 0, fps: 0, low: 0 };
    const part = this.sorted.subarray(0, n); part.set(this.data.subarray(0, n)); part.sort();
    let sum = 0, worst = 0; const tail = Math.max(1, Math.ceil(n / 100));
    for (let i = 0; i < n; i += 1) { sum += part[i]; if (i >= n - tail) worst += part[i]; }
    return { ms: sum / n, fps: 1000 * n / sum, low: 1000 * tail / worst };
  }
}

/** Name of the graphics chip as the browser reports it. */
export function gpuName(gl) {
  const extension = gl.getExtension('WEBGL_debug_renderer_info');
  return String(gl.getParameter(extension ? extension.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
}

function panel(style) {
  const element = document.createElement('pre');
  element.style.cssText = `position:fixed;z-index:9999;margin:0;font:11px/1.45 ui-monospace,Consolas,monospace;color:#e8e4da;background:rgba(10,12,13,.62);pointer-events:none;white-space:pre;${style}`;
  document.body.append(element);
  return element;
}

export class StatsPanel {
  constructor(render) {
    this.render = render; this.times = new FrameTimes(); this.shown = 0; this.logged = 0;
    this.element = panel('left:8px;top:8px;padding:6px 9px;border-radius:3px;');
  }

  /** Call once per drawn frame with the real time since the last one. */
  frame(ms, now) {
    if (ms > 0 && ms < 1000) this.times.add(ms);
    if (now - this.shown < 500) return;
    this.shown = now;
    const s = this.times.summary(), i = this.render.info();
    const text = `${s.fps.toFixed(0)} fps  ${s.ms.toFixed(1)} ms  1% low ${s.low.toFixed(0)}\n${i.calls} calls (${i.draws} parts)  ${(i.triangles / 1e6).toFixed(2)} M tris\n${i.width}x${i.height}  scale ${i.scale}${i.relief ? ' relief' : ''}  ${i.preset}\n${this.render.gpu}`;
    this.element.textContent = text;
    if (now - this.logged > 10000) { this.logged = now; log.info(text.replaceAll('\n', ' | '), `textures ${this.render.textureMemory().total} MiB`); }
  }
}

/** Tours the level views with soldiers and effects, one round per preset, and shows a table. */
export class Bench {
  constructor(render) {
    this.render = render; this.ctx = render.ctx;
    this.seconds = Number(this.ctx.params.get('seconds')) || 40;
    this.presets = Object.keys(QUALITY); this.rows = []; this.times = new FrameTimes(20000);
    this.element = panel('left:50%;top:18px;transform:translateX(-50%);padding:9px 14px;');
    this.a = new THREE.Vector3(); this.b = new THREE.Vector3(); this.c = new THREE.Vector3();
  }

  start() {
    const { ctx } = this;
    this.before = { quality: ctx.settings.values.quality, autoScale: ctx.settings.values.autoScale };
    this.views = Object.entries(ctx.world?.views ?? {}).filter(([name]) => name !== 'overview').map(([, view]) => view).slice(0, 10);
    ctx.settings.values.autoScale = false; // Written past `set`, so that nothing is stored.
    ctx.mode?.start?.();
    this.index = -1;
    this.#next();
  }

  #next() {
    this.index += 1; this.started = 0; this.view = -1; this.times.clear();
    const preset = this.presets[this.index];
    if (!preset) { this.#finish(); return; }
    const { settings, events } = this.ctx;
    settings.values.quality = preset; events.emit('bench:preset', { preset });
    this.render.useQuality();
  }

  frame(ms, now) {
    if (this.done || !this.views.length) return;
    this.started ||= now + 1200; // The change of preset redraws the static shadows. Do not count that.
    const t = (now - this.started) / 1000, each = this.seconds / this.views.length;
    if (t >= this.seconds) {
      const s = this.times.summary(), i = this.render.info();
      this.rows.push(`${this.presets[this.index].padEnd(8)}${s.fps.toFixed(1).padStart(8)}${s.low.toFixed(1).padStart(8)}${s.ms.toFixed(1).padStart(8)}  ${`${i.width}x${i.height}`.padEnd(11)}`);
      this.#next();
      return;
    }
    if (t > 0) this.times.add(ms);
    const view = Math.max(0, Math.floor(t / each)) % this.views.length;
    if (view !== this.view) { this.view = view; this.#stage(this.views[view]); }
    this.#move(this.views[view], Math.max(0, t / each) % 1, now);
    if (now - (this.drawn ?? 0) > 500) { this.drawn = now; this.element.textContent = `${this.#table()}\n${this.presets[this.index]} ${Math.max(0, t).toFixed(0)} / ${this.seconds} s`; }
  }

  /** Point on the ground in front of a view. */
  #ahead(view, distance, side) {
    const { a, b } = this;
    a.fromArray(view.position); b.fromArray(view.target).sub(a).setY(0).normalize();
    return new THREE.Vector3(a.x + b.x * distance - b.z * side, Math.max(0, a.y - 1.7), a.z + b.z * distance + b.x * side);
  }

  #stage(view) {
    const { enemies, player } = this.ctx;
    enemies?.clear?.(); this.effectAt = 0;
    if (player) player.health = player.maxHealth;
    for (const [distance, side] of [[9, -2], [12, 2], [17, -1], [21, 3], [26, 0], [30, -3]]) enemies?.spawn?.(this.#ahead(view, distance, side), 'rifleman', { passive: true });
  }

  #move(view, k, now) {
    const { ctx, c } = this;
    c.fromArray(view.target); c.x += Math.sin(k * 6.283) * 5;
    this.free ??= { position: [0, 0, 0], target: [0, 0, 0], fov: 80 };
    this.free.position = view.position; c.toArray(this.free.target);
    ctx.freeCamera = this.free; ctx.engine.applyFreeCamera();
    if (now > this.effectAt) {
      this.effectAt = now + 1500;
      ctx.fx?.explosion?.(this.#ahead(view, 16, 3), 4); ctx.fx?.smoke?.(this.#ahead(view, 12, -3), 3);
      for (const e of ctx.enemies?.list ?? []) ctx.fx?.muzzle?.({ position: c.copy(e.position).setY(e.position.y + 1.4).clone(), direction: new THREE.Vector3(0, 0, 1), scale: 1 });
    }
  }

  #table() { return [this.render.gpu, `${'preset'.padEnd(8)}${'fps'.padStart(8)}${'1% low'.padStart(8)}${'ms'.padStart(8)}  size`, ...this.rows].join('\n'); }

  #finish() {
    this.done = true;
    Object.assign(this.ctx.settings.values, this.before);
    this.render.useQuality();
    this.ctx.enemies?.clear?.();
    this.element.textContent = `${this.#table()}\nfinished`;
    log.warn(`bench\n${this.#table()}`); // A warning, so that it shows in the console without `log=info`.
    globalThis.__bench = this.#table();
  }
}
