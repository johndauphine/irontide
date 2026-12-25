/**
 * Full-screen pages: boot, title, settings, controls, credits, pause, death, report and failure.
 * Pages are built once. The same focus logic serves mouse, keyboard and gamepad.
 */
import { CHEVRON_LEFT, CHEVRON_RIGHT, NOW, TICK, TODO } from './icons.js';
import { SETTINGS, DIFFICULTIES } from './settingsRows.js';
import { creditSections } from './creditsText.js';
import { clock, el, reducedMotion, setClass, setText, setTransform, svg, thousands } from './dom.js';

export const BINDS = [
  ['Move', [['Walk', 'W A S D', 'Left stick'], ['Sprint', 'Shift', 'L3'], ['Jump, mantle', 'Space', 'A'], ['Crouch, slide', 'C', 'B'], ['Look', 'Mouse', 'Right stick'], ['Pause', 'Esc or P', 'Menu']]],
  ['Fight', [['Fire', 'Left mouse', 'RT'], ['Aim down sights', 'Right mouse', 'LT'], ['Reload', 'R', 'X'], ['Frag grenade', 'G', 'RB'], ['Smoke grenade', 'H', 'LB'], ['Melee', 'V', 'R3'], ['Fire mode', 'B', 'D-pad ←']]],
  ['Equipment', [['Select weapon', '1, 2 or 3', ''], ['Cycle weapons', 'Wheel', 'D-pad →'], ['Swap weapon', 'Q', 'Y'], ['Interact (hold)', 'E or F', 'X (hold)'], ['Inspect weapon', 'T', 'D-pad ↑'], ['First or third person', '', 'D-pad ↓']]],
];
export const DIFFICULTY_NOTES = {
  recruit: 'Hostiles aim slower and you take less damage.',
  regular: 'The intended balance.',
  veteran: 'Hostiles are quick and accurate. More of them come at once.',
};

/** The controller's name for each key in the hints at the bottom of a page. */
const PAD_KEYS = { '↑ ↓': 'D-pad ↑ ↓', '← →': 'D-pad ← →', Enter: 'A', Esc: 'B', 'Q E': 'LB RB' };

export class Screens {
  /** @param {object} actions callbacks: deploy, resume, checkpoint, restart, quit, reload */
  constructor(ctx, parent, actions) {
    this.ctx = ctx; this.actions = actions; this.parent = parent;
    this.pages = {}; this.name = null; this.back = []; this.progress = 0;
    this.#boot(); this.#title(); this.#settings(); this.#controls(); this.#credits(); this.#pause(); this.#death(); this.#report(); this.#fail();
    addEventListener('keydown', (e) => this.#key(e));
  }

  /** Show one page, or null for none. `remember` lets Back return to the page before. */
  show(name, { remember = false } = {}) {
    if (name && !this.pages[name]) return;
    if (remember && this.name) this.back.push([this.name, document.activeElement]); else if (!remember) this.back.length = 0;
    this.#swap(name);
    const page = this.pages[name];
    if (page) (page.root.querySelector('.item, .setting') ?? page.root).focus({ preventScroll: true });
  }

  goBack() {
    const last = this.back.pop();
    if (!last) return false;
    this.#swap(last[0]); last[1]?.focus?.({ preventScroll: true });
    this.#sound('ui.back');
    return true;
  }

  #swap(name) {
    this.name = name;
    for (const [key, page] of Object.entries(this.pages)) setClass(page.root, 'on', key === name);
    this.pages[name]?.refresh?.();
  }

  // ---------- building blocks ----------

  #page(name, className = name) {
    const root = el('section', `screen ${className}`, this.parent); root.tabIndex = -1;
    el('div', 'shade', root);
    const frame = el('div', 'frame', root);
    const page = { root, frame }; this.pages[name] = page;
    return page;
  }

  #item(menu, label, act, className = '') {
    const node = el('button', `item ${className}`, menu); node.type = 'button';
    el('span', 'lab', node, label);
    node.addEventListener('mouseenter', () => node.focus({ preventScroll: true }));
    node.addEventListener('focus', () => this.#sound('ui.hover'));
    node.addEventListener('click', () => { this.#sound(className === 'deploy' ? 'ui.start' : 'ui.click'); act?.(); });
    return node;
  }

  #sound(name) { if (this.name && this.name !== 'boot') this.ctx.audio?.play?.(name, { volume: 0.5 }); }

  /** Hints for both devices. The class `with-pad` on the interface root chooses which one shows. */
  #keys(frame, entries) {
    const bar = el('div', 'keys', frame);
    for (const [key, text] of entries) { const span = el('span', '', bar); el('span', 'key board', span, key); el('span', 'key pad', span, PAD_KEYS[key] ?? key); span.append(text); }
  }

  #wordmark(parent) {
    const mark = el('h1', 'wordmark', parent); mark.setAttribute('aria-label', 'IRONTIDE');
    for (const part of ['above', 'below']) el('span', part, mark, 'IRONTIDE').setAttribute('aria-hidden', 'true');
  }

  #open(name) { this.show(name, { remember: true }); }

  // ---------- pages ----------

  #boot() {
    const page = this.#page('boot');
    this.#wordmark(page.frame);
    const gauge = el('div', 'gauge', page.frame);
    const mask = el('div', 'mask', gauge);
    page.water = el('div', 'water', mask);
    for (let i = 0; i <= 50; i += 1) {
      const mark = el('i', i % 5 === 0 ? 'big' : '', gauge); mark.style.top = `${100 - i * 2}%`;
      if (i % 10 === 5) { const figure = el('b', '', gauge, String(i / 5)); figure.style.top = `${100 - i * 2}%`; }
    }
    const status = el('div', 'status', page.frame); status.setAttribute('role', 'status');
    page.percent = el('b', '', status, '0%'); const lines = el('div', '', status); page.amount = el('span', 'amount', lines); page.text = el('span', '', lines, 'Starting'); page.trouble = el('div', 'trouble', lines);
  }

  /** @param {number} value 0..1, never moves backwards @param {string|null} amount megabytes so far @param {string} text what is loading */
  setProgress(value, amount, text, trouble = '') {
    const { boot } = this.pages;
    this.progress = Math.max(this.progress, Math.min(1, value));
    setTransform(boot.water, `translateY(${(100 - this.progress * 100).toFixed(1)}%)`);
    setText(boot.percent, `${Math.round(this.progress * 100)}%`);
    if (amount !== null) setText(boot.amount, amount);
    if (text) setText(boot.text, text);
    setText(boot.trouble, trouble);
  }

  #title() {
    const page = this.#page('title');
    const left = el('div', 'left', page.frame);
    this.#wordmark(left);
    el('p', 'place', left, 'Take the Saltworks depot, hold it against the Sable Group, and get out by sea.');
    const menu = el('div', 'menu', left);
    this.#item(menu, 'Deploy', () => this.actions.deploy(), 'deploy');
    const choice = (label, change) => {
      const item = this.#item(menu, label, () => change(1));
      item.$adjust = change;
      const val = el('span', 'val', item);
      const prev = svg('0 0 12 16', CHEVRON_LEFT, 'chev', val);
      prev.addEventListener('click', (e) => { e.stopPropagation(); change(-1); this.#sound('ui.click'); });
      const value = el('span', '', val);
      svg('0 0 12 16', CHEVRON_RIGHT, 'chev', val);
      return value;
    };
    const name = choice('Difficulty', (step) => this.#difficulty(step));
    const lighting = choice('Time of day', () => {
      const { settings } = this.ctx;
      settings.set('lighting', settings.get('lighting') === 'dusk' ? 'afternoon' : 'dusk');
      page.refresh();
    });
    this.#item(menu, 'Settings', () => this.#open('settings'));
    this.#item(menu, 'Controls', () => this.#open('controls'));
    this.#item(menu, 'Credits', () => this.#open('credits'));
    const note = el('div', 'note', page.frame); const noteName = el('b', '', note); const noteText = el('span', '', note);
    page.refresh = () => {
      const id = this.ctx.settings.get('difficulty') ?? 'regular';
      const label = DIFFICULTIES.find(([key]) => key === id)?.[1] ?? 'Regular';
      setText(name, label);
      setText(lighting, this.ctx.settings.get('lighting') === 'dusk' ? 'Dusk' : 'Afternoon');
      let best = null;
      try { best = JSON.parse(localStorage.getItem('irontide.best') ?? 'null')?.[id]; } catch { /* Storage can be blocked. */ }
      setText(noteName, `${label} difficulty`);
      setText(noteText, `${DIFFICULTY_NOTES[id] ?? ''}${best ? ` Best score ${thousands(best)}.` : ''}`);
    };
    this.#keys(page.frame, [['↑ ↓', 'Choose'], ['Enter', 'Select']]);
  }

  #difficulty(step) {
    const now = DIFFICULTIES.findIndex(([key]) => key === (this.ctx.settings.get('difficulty') ?? 'regular'));
    this.ctx.settings.set('difficulty', DIFFICULTIES[(now + step + DIFFICULTIES.length) % DIFFICULTIES.length][0]);
    this.pages.title.refresh();
  }

  #settings() {
    const page = this.#page('settings', 'panel solid settings');
    el('h1', 'head', page.frame, 'Settings');
    const tabs = el('div', 'tabs', page.frame);
    const body = el('div', 'rows', page.frame);
    const about = el('div', 'about', page.frame); const heading = el('h3', '', about); const text = el('p', '', about);
    page.tab = 0;
    const buttons = SETTINGS.map(({ tab }, i) => { const b = el('button', 'tab', tabs, tab); b.type = 'button'; b.tabIndex = -1; b.addEventListener('click', () => page.open(i)); return b; });
    const { settings } = this.ctx;
    const build = (row) => {
      const node = el('div', 'setting', body); node.tabIndex = 0; node.setAttribute('role', 'group'); node.setAttribute('aria-label', row.label);
      el('span', '', node, row.label);
      const read = () => row.read?.(this.ctx) ?? settings.get(row.key) ?? row.fallback;
      const write = (value) => {
        if (value === read()) return;
        if (row.write) row.write(this.ctx, value, () => { if (node.isConnected) { show(); if (document.activeElement === node) tell(); } }); else settings.set(row.key, value);
        show(); tell();
      };
      let show;
      if (row.options) {
        const ctl = el('div', 'ctl', node); const left = svg('0 0 12 16', CHEVRON_LEFT, 'chev', ctl); const value = el('span', '', ctl); const right = svg('0 0 12 16', CHEVRON_RIGHT, 'chev', ctl);
        show = () => setText(value, row.show?.(this.ctx) ?? row.options.find(([v]) => v === read())?.[1] ?? read());
        const step = (by) => { const i = row.options.findIndex(([v]) => v === read()); write(row.options[(i + by + row.options.length) % row.options.length][0]); };
        node.$adjust = step; left.addEventListener('click', () => step(-1)); right.addEventListener('click', () => step(1)); value.addEventListener('click', () => step(1));
      } else {
        const [min, max, by] = row.range;
        const slide = el('div', 'slide', node); const track = el('div', 'track', slide); const fill = el('i', 'fill', track); const run = el('i', 'run', track); el('i', 'knob', run); const value = el('span', '', slide);
        const snap = (v) => Number(Math.min(max, Math.max(min, Math.round(v / by) * by)).toFixed(3));
        show = () => { const k = (read() - min) / (max - min); setTransform(fill, `scaleX(${k.toFixed(3)})`); setTransform(run, `translateX(${(k * 100).toFixed(1)}%)`); setText(value, row.format(read())); };
        node.$adjust = (step) => write(snap(read() + step * by));
        const drag = (e) => { const r = track.getBoundingClientRect(); write(snap(min + ((e.clientX - r.left) / r.width) * (max - min))); };
        track.addEventListener('pointerdown', (e) => { track.setPointerCapture(e.pointerId); drag(e); });
        track.addEventListener('pointermove', (e) => { if (track.hasPointerCapture(e.pointerId)) drag(e); });
      }
      const tell = () => { setText(heading, row.label); setText(text, typeof row.about === 'function' ? row.about(this.ctx) : row.about); };
      node.addEventListener('focus', tell);
      node.addEventListener('mouseenter', () => node.focus({ preventScroll: true }));
      show();
    };
    page.open = (i) => {
      page.tab = (i + SETTINGS.length) % SETTINGS.length;
      buttons.forEach((b, k) => setClass(b, 'on', k === page.tab));
      body.replaceChildren(); SETTINGS[page.tab].rows.forEach(build);
      body.firstChild.focus({ preventScroll: true });
    };
    page.refresh = () => page.open(page.tab);
    this.#keys(page.frame, [['Q E', 'Change tab'], ['← →', 'Adjust'], ['Esc', 'Back']]);
  }

  #controls() {
    const page = this.#page('controls', 'panel solid controls');
    el('h1', 'head', page.frame, 'Controls');
    const cols = el('div', 'cols', page.frame);
    for (const [title, rows] of BINDS) {
      const col = el('div', '', cols); el('h3', '', col, title);
      for (const [action, key, pad] of rows) {
        const row = el('div', 'bind', col); el('span', '', row, action);
        const keys = el('div', '', row); if (key) el('span', 'key', keys, key);
        if (pad) { const p = el('span', 'key', keys, pad); p.style.cssText = 'background:none;color:inherit;box-shadow:inset 0 0 0 1px rgb(236 238 234 / .5)'; }
      }
    }
    this.#keys(page.frame, [['Esc', 'Back']]);
    el('span', '', page.frame.lastChild, 'Solid keys are keyboard and mouse. Outlined keys are the gamepad.');
  }

  #credits() {
    const page = this.#page('credits', 'panel solid credits');
    el('h1', 'head', page.frame, 'Credits');
    const scroll = el('div', 'scroll', page.frame); page.scroll = scroll;
    const text = el('div', 'flow', scroll); // Columns need a height that follows the content, or they grow sideways.
    for (const { title, entries } of creditSections()) {
      const section = el('section', '', text); el('h2', '', section, title);
      for (const { title: name, by, links = [], used, text: note } of entries) {
        const node = el('div', 'entry', section);
        if (note !== undefined) { node.textContent = note; continue; }
        el('b', '', node, name); if (by) el('span', '', node, by);
        for (const link of links) { const a = el('a', '', node, link.replace(/^https?:\/\/(www\.)?/, '')); a.href = link; a.target = '_blank'; a.rel = 'noopener'; a.tabIndex = -1; }
        if (used) el('span', 'used', node, `Used for: ${used}`);
      }
    }
    page.refresh = () => { scroll.scrollTop = 0; };
    this.#keys(page.frame, [['↑ ↓', 'Scroll'], ['Esc', 'Back']]);
  }

  #pause() {
    const page = this.#page('pause');
    el('h1', 'head', page.frame, 'Paused');
    const menu = el('div', 'menu', page.frame);
    this.#item(menu, 'Resume', () => this.actions.resume());
    this.#item(menu, 'Restart from checkpoint', () => this.actions.checkpoint());
    this.#item(menu, 'Settings', () => this.#open('settings'));
    this.#item(menu, 'Controls', () => this.#open('controls'));
    this.#item(menu, 'Credits', () => this.#open('credits'));
    this.#item(menu, 'Abandon mission', () => this.actions.quit());
    const side = el('div', 'side', page.frame); el('h2', '', side, 'Mission'); const list = el('div', '', side);
    page.refresh = () => {
      list.replaceChildren();
      for (const { title, state, time } of this.ctx.mode?.steps ?? []) {
        const row = el('div', `step ${state === 'now' ? 'now' : ''}`, list);
        svg('0 0 20 20', state === 'done' ? TICK : state === 'now' ? NOW : TODO, '', row);
        el('span', '', row, title); el('span', '', row, time ? clock(time) : '');
      }
    };
    this.#keys(page.frame, [['Esc', 'Resume']]);
  }

  #death() {
    const page = this.#page('death');
    const low = el('div', 'low', page.frame);
    el('h1', 'head', low, 'Killed in action');
    const cause = el('p', 'cause', low);
    const menu = el('div', 'menu', low);
    this.#item(menu, 'Redeploy from checkpoint', () => this.actions.checkpoint());
    this.#item(menu, 'Restart mission', () => this.actions.restart());
    this.#item(menu, 'Main menu', () => this.actions.quit());
    page.refresh = () => setText(cause, this.ctx.mode?.deathText ?? 'You were killed.');
    this.#keys(page.frame, [['↑ ↓', 'Choose'], ['Enter', 'Select']]);
  }

  #report() {
    const page = this.#page('report');
    page.head = el('h1', 'head', page.frame, 'Extraction complete');
    const sub = el('p', 'sub', page.frame);
    const total = el('div', 'total', page.frame); const n = el('div', 'n', total); const t = el('div', 't', total); const best = el('b', '', t); const note = el('span', '', t);
    const grid = el('div', 'grid', page.frame);
    const a = el('div', '', grid); const b = el('div', '', grid);
    el('h3', '', a, 'Performance'); const stats = el('div', '', a);
    el('h3', '', b, 'Timeline'); const times = el('div', '', b);
    const row = (parent, label, value) => { const r = el('div', 'stat', parent); el('span', '', r, label); el('b', '', r, value); };
    page.refresh = () => {
      const r = this.ctx.mode?.report; if (!r) return;
      setText(sub, `Saltworks depot, ${r.difficulty} difficulty`);
      setText(best, r.record ? 'New best score' : 'Mission score');
      setText(note, r.record ? 'This run beats every earlier one at this difficulty.' : `Best at this difficulty: ${thousands(r.best)}`);
      stats.replaceChildren(); times.replaceChildren();
      row(stats, 'Kills', r.kills); row(stats, 'Headshots', `${r.headshots} (${r.kills ? Math.round((r.headshots / r.kills) * 100) : 0}%)`);
      row(stats, 'Accuracy', `${Math.round(r.accuracy * 100)}%`); row(stats, 'Longest streak', r.streak); row(stats, 'Damage taken', thousands(r.damage)); row(stats, 'Deaths', r.deaths);
      for (const step of r.steps) row(times, step.title, clock(step.time));
      row(times, 'Total time', clock(r.time));
      this.#countUp(n, r.score);
    };
    const menu = el('div', 'menu', page.frame);
    this.#item(menu, 'Play again', () => this.actions.restart());
    this.#item(menu, 'Main menu', () => this.actions.quit());
    this.#item(menu, 'Credits', () => this.#open('credits'));
  }

  #countUp(node, score) {
    if (reducedMotion()) { setText(node, thousands(score)); return; }
    const start = performance.now();
    const tick = (now) => {
      const k = Math.min(1, Math.max(0, (now - start) / 1100));
      setText(node, thousands(score * (1 - (1 - k) ** 3)));
      if (k < 1 && this.name === 'report') requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  #fail() {
    const page = this.#page('fail');
    page.heading = el('h1', 'head', page.frame); page.text = el('p', '', page.frame);
    const menu = el('div', 'menu', page.frame);
    this.#item(menu, 'Try again', () => this.actions.reload());
  }

  fail(heading, text) { setText(this.pages.fail.heading, heading); setText(this.pages.fail.text, text); this.show('fail'); }

  // ---------- navigation ----------

  #key(event) {
    if (!this.name || this.name === 'boot' || event.repeat && event.code === 'Enter') return;
    const command = { ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', Escape: 'back', Backspace: 'back', KeyQ: 'previous', KeyE: 'next', Tab: event.shiftKey ? 'up' : 'down' }[event.code];
    if (!command) return;
    event.preventDefault();
    if (command === 'back' && event.repeat) return;
    this.command(command);
  }

  /** One navigation step from any device: up, down, left, right, select, back, previous, next. */
  command(name) {
    const page = this.pages[this.name]; if (!page) return;
    const overlay = this.parent.querySelector('.lockhint.on');
    const list = [...(overlay ?? page.root).querySelectorAll('.item, .setting')];
    const index = list.indexOf(document.activeElement);
    const go = (step) => { const next = list[(index + step + list.length) % list.length]; next?.focus({ preventScroll: true }); };
    if (page.scroll && (name === 'up' || name === 'down')) page.scroll.scrollTop += name === 'up' ? -90 : 90;
    else if (name === 'up') go(-1);
    else if (name === 'down') go(1);
    else if (name === 'left' || name === 'right') {
      const step = name === 'left' ? -1 : 1;
      if (document.activeElement?.$adjust) { document.activeElement.$adjust(step); this.#sound('ui.hover'); } else if (this.name === 'report') go(step);
    } else if (name === 'previous' || name === 'next') { if (page.open) page.open(page.tab + (name === 'next' ? 1 : -1)); }
    else if (name === 'select') { if (index < 0) list[0]?.focus({ preventScroll: true }); else list[index].click(); }
    else if (name === 'back') { if (!this.goBack() && this.name === 'pause') this.actions.resume(); }
  }
}
