/**
 * Interface system: owns everything inside #ui. Shows the boot screen, then the title over the live level,
 * then the HUD, and moves between pages as the mission state changes.
 *
 * API for other systems: `notify(text)`, `setObjective(text, progress, detail, alert)`, `showScreen(name)`,
 * `marker(id, position, label, kind, letter)`, `prompt({text, key, progress} | null)`, `banner(big, small, options)`,
 * `say(who, text)`, `brief(lines | null)`.
 *
 * URL parameters: `demo=1` fills the HUD with fake values, `autostart=1` skips the menu, `menu=1` shows the
 * menu in harness mode (where it is off, because the captures of other systems need the camera and input).
 */
import './ui.css';
import { createLogger } from '../core/logger.js';
import { Hud } from './Hud.js';
import { Screens } from './Screens.js';
import { TitleCamera } from './TitleCamera.js';
import { Demo } from './Demo.js';
import { el, metrics, setClass, setOpacity, setText } from './dom.js';

const log = createLogger('ui');
/** What happens after each system has started, in loading order. */
const LOADING = { ui: 'Starting the renderer', render: 'Preparing physics', physics: 'Saltworks depot', world: 'Placing the operator', player: 'Weapons', weapons: 'The garrison', enemies: 'Effects', fx: 'Sound', audio: 'Preparing the mission', mode: 'Preparing light and shaders' };
/** Share of the loading bar that belongs to the download. The rest is light and shaders, which need no network. */
const DOWNLOAD_SHARE = 0.86;
const MB = 1e6;
const PAD = { 0: 'select', 1: 'back', 4: 'previous', 5: 'next', 9: 'back', 12: 'up', 13: 'down', 14: 'left', 15: 'right' };
/** A held direction repeats in menus: seconds before the first repeat, then between repeats. */
const REPEAT = { after: 0.4, every: 0.09 };
const STICK_PUSH = 0.6; // Of the left stick, to move through a menu.
const DIRECTIONS = new Set(['up', 'down', 'left', 'right']);
const LOCK_RETRY = 0.7; // Browsers refuse pointer lock for about a second after Escape.

export default class UiSystem {
  constructor(ctx) {
    this.ctx = ctx;
    this.now = 0;
    this.timers = [];
    /** Menu commands held on the controller, and when each repeats next. */
    this.padHeld = new Map();
    this.hudVisible = false;
  }

  async init() {
    const { ctx } = this; const { uiRoot, params, events } = ctx;
    this.harness = params.has('harness');
    this.autostart = params.has('autostart');
    this.demoMode = params.has('demo');
    this.showMenu = !this.harness || params.has('menu');
    uiRoot.replaceChildren(); // The plain loading text of index.html.
    this.#resize();
    addEventListener('resize', () => this.#resize());
    this.hud = new Hud(ctx, uiRoot);
    this.#buildBrief(uiRoot);
    this.fade = el('div', 'fade', uiRoot);
    this.screens = new Screens(ctx, uiRoot, {
      deploy: () => this.#deploy(), resume: () => this.#resume(), checkpoint: () => this.#leave(() => ctx.mode?.checkpoint?.()),
      restart: () => this.#leave(() => ctx.mode?.restart?.()), quit: () => ctx.mode?.quit?.(), reload: () => location.reload(),
    });
    this.#buildLockHint(uiRoot);
    this.titleCamera = new TitleCamera(ctx, this.fade);
    this.#listen(events);
    this.#addGrain(uiRoot);
    await this.#loadFonts();
    if (!this.#webgl2()) {
      this.failed = true;
      this.screens.fail('WebGL 2 is not available', 'IRONTIDE draws with WebGL 2, and this browser does not offer it. Turn on hardware acceleration in the browser settings, update the graphics driver, or open the game in a current version of Chrome, Edge, Firefox or Safari.');
      return;
    }
    if (this.showMenu && !this.autostart && !this.demoMode) this.screens.show('boot');
  }

  // ---------- API ----------

  /** True while the controller was used last. */
  get padActive() { return this.ctx.input.usingPad; }

  notify(text) { this.hud?.notify(text); }
  setObjective(text, progress, detail, alert) { this.hud?.setObjective(text, progress, detail, alert); }
  marker(id, position, label, kind, letter) { this.hud?.marker(id, position, label, kind, letter); }
  prompt(prompt) {
    // A prompt with a key of its own only informs, so X keeps reloading at once.
    this.ctx.input.offered = Boolean(prompt) && prompt.key === undefined;
    this.hud?.setPrompt(prompt && { ...prompt, key: prompt.key ?? (this.padActive ? 'X' : 'E') });
  }
  banner(big, small, options) { this.hud?.showBanner(big, small, options); }
  say(who, text, seconds) { if (this.ctx.settings.get('subtitles') ?? true) this.hud?.say(who, text, seconds); }

  /** Show a page by name: boot, title, settings, controls, credits, pause, death, report. Null shows the HUD. */
  showScreen(name) {
    this.titleShown = name === 'title';
    this.hudVisible = !name;
    this.screens.show(name);
  }

  /** Letterbox with typed lines at the start of the mission. Null closes it. */
  brief(lines) {
    setClass(this.briefing.root, 'on', !!lines);
    if (lines) this.briefing.play = { lines, start: this.now };
    else this.briefing.play = null;
  }

  // ---------- construction ----------

  #buildBrief(parent) {
    const root = el('div', 'brief', parent);
    el('div', 'cut a', root); el('div', 'cut b', root);
    const card = el('div', 'card', root);
    this.briefing = { root, title: el('b', '', card), lines: [0, 1, 2].map(() => el('div', '', card)) };
  }

  #buildLockHint(parent) {
    const root = el('div', 'lockhint', parent); this.lockHint = root;
    el('h2', '', root, 'The mouse is not captured');
    el('p', '', root, 'The browser refused to hand over the mouse pointer. This happens right after Escape is pressed, or when the page runs inside another page. Choose Capture mouse to try again. If it keeps failing, open the game in its own browser tab.');
    const menu = el('div', 'menu', root);
    const add = (label, act) => { const b = el('button', 'item', menu); b.type = 'button'; el('span', 'lab', b, label); b.addEventListener('click', act); b.addEventListener('mouseenter', () => b.focus()); return b; };
    this.lockButton = add('Capture mouse', () => this.#requestLock());
    add('Play with a gamepad', () => { this.withoutMouse = true; this.#lockSettled(); });
  }

  /** Fine noise over the dark gradients of the pages, because 8-bit colour shows bands without it. */
  #addGrain(root) {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 128;
    const g = canvas.getContext('2d'); const image = g.createImageData(128, 128);
    for (let i = 0; i < image.data.length; i += 4) { const v = Math.random() * 255; image.data[i] = image.data[i + 1] = image.data[i + 2] = v; image.data[i + 3] = 11; }
    g.putImageData(image, 0, 0);
    root.style.setProperty('--grain', `url(${canvas.toDataURL()})`);
  }

  async #loadFonts() {
    try { await Promise.race([Promise.all(['400', '500', '600', '700'].map((w) => document.fonts.load(`${w} 16px "Barlow C"`)).concat(['400', '500'].map((w) => document.fonts.load(`${w} 16px "Barlow S"`)))), new Promise((r) => { setTimeout(r, 2500); })]); } catch (error) { log.warn('fonts did not load', error); }
  }

  #webgl2() {
    try { const gl = document.createElement('canvas').getContext('webgl2'); gl?.getExtension('WEBGL_lose_context')?.loseContext(); return !!gl; } catch { return false; }
  }

  #resize() {
    metrics.width = innerWidth; metrics.height = innerHeight;
    const fit = Math.min(innerHeight / 1080, innerWidth / 1600);
    metrics.rem = Math.max(11.8, 16 * fit) * (this.ctx.settings.get('hudScale') ?? 1);
    document.documentElement.style.fontSize = `${metrics.rem.toFixed(2)}px`;
  }

  // ---------- events ----------

  #listen(events) {
    this.stage = 'Starting'; this.assets = { bytes: 0, total: 0 }; this.prepared = 0; this.trouble = '';
    events.on('assets:progress', (p) => { if (p.bytes > this.assets.bytes) this.trouble = ''; this.assets = p; this.#progress(); });
    events.on('assets:retry', ({ reason, attempt, attempts }) => { this.trouble = `One file did not arrive because ${reason}. Attempt ${attempt} of ${attempts}.`; this.#progress(); });
    events.on('assets:failed', (event) => this.#downloadFailed(event));
    events.on('engine:systemfailed', ({ key, error }) => { if (!['fx', 'audio'].includes(key) && !this.harness) this.#failed(error); });
    events.on('render:progress', ({ progress = 0 }) => { this.prepared = progress; this.stage = LOADING.mode; this.#progress(); });
    events.on('engine:system', ({ key }) => {
      this.stage = LOADING[key] ?? this.stage; if (key === 'mode') this.allStarted = true;
      this.#progress();
    });
    events.on('engine:ready', () => this.#ready());
    events.on('engine:failed', ({ error }) => this.#failed(error));
    events.on('mode:state', ({ state }) => this.#state(state));
    events.on('input:lock', ({ locked }) => this.#lockChanged(locked));
    events.on('input:lockfailed', () => this.#lockFailed());
    events.on('settings:changed', ({ key }) => { if (key === 'hudScale') this.#resize(); });
    events.on('input:padlost', ({ wasInUse }) => {
      if (!wasInUse || this.ctx.mode?.state !== 'playing') return;
      this.ctx.mode.pause?.();
      this.notify('Controller disconnected');
    });
    addEventListener('keydown', (e) => {
      if (this.ctx.mode?.state === 'playing' && this.withoutMouse && e.code === 'Escape') this.ctx.mode.pause?.();
    });
    const { canvas } = this.ctx;
    // Someone who started with the controller may reach for the mouse in the middle of a mission.
    canvas.addEventListener('mousedown', () => { if (this.ctx.mode?.state === 'playing' && !this.harness && !this.ctx.input.locked) this.#requestLock(); });
    // The render system can restore a lost context. Only complain when that does not happen soon.
    canvas.addEventListener('webglcontextlost', () => { this.ctx.mode?.pause?.(); this.lost = setTimeout(() => this.screens.fail('The graphics device was lost', 'The browser took the graphics device away, usually because memory ran out or the computer slept. Try again. If it returns, choose a lower quality preset in Settings.'), 4000); });
    canvas.addEventListener('webglcontextrestored', () => clearTimeout(this.lost));
  }

  /** The bar follows the bytes that have arrived. Once every system runs, light and shaders fill the last part. */
  #progress() {
    const { bytes = 0, total = 0, finished = 0, requested = 0 } = this.assets;
    const arrived = total ? Math.min(1, bytes / total) : requested ? finished / requested * 0.9 : 0;
    const amount = total ? `${Math.floor(Math.min(bytes, total) / MB)} of ${Math.round(total / MB)} MB` : `${Math.floor(bytes / MB)} MB`;
    this.screens.setProgress(this.allStarted ? DOWNLOAD_SHARE + (1 - DOWNLOAD_SHARE) * this.prepared : arrived * DOWNLOAD_SHARE, amount, this.stage, this.trouble);
  }

  /** The game can do without its sounds, but not without any other file. */
  #downloadFailed({ path, reason, attempts }) {
    if (path.startsWith('audio/')) { if (!this.silent) { this.silent = true; this.#after(1, () => this.notify('Some sounds could not be downloaded')); } return; }
    if (this.failed) return;
    this.failed = true;
    const { bytes, total } = this.assets; const tried = attempts > 1 ? `after ${attempts} attempts ` : '';
    const advice = navigator.onLine === false ? 'This computer is offline. Connect it to the internet, then try again.' : 'Check the connection, then try again. The browser keeps the files that did arrive, so the second start is shorter.';
    this.screens.fail('The download stopped', `${total ? `${Math.floor(bytes / MB)} of ${Math.round(total / MB)} MB arrived, but` : 'Unfortunately'} ${path} could not be loaded ${tried}because ${reason}. ${advice}`);
  }

  #failed(error) {
    if (this.failed) return; // The first cause explains the most.
    this.failed = true;
    this.screens.fail('IRONTIDE could not start', `Something stopped the game while it was loading. Check the connection and try again. ${error?.message ? `Details: ${error.message}` : ''}`);
  }

  #ready() {
    if (this.failed) return;
    if (!this.ctx.render && !this.ctx.params.has('only')) { this.#failed(new Error('the renderer did not start')); return; }
    this.hud.minimap.build(this.ctx);
    this.screens.setProgress(1, null, 'Ready');
    if (this.demoMode) { this.demo = new Demo(this.ctx, this.hud); this.showScreen(null); return; }
    if (this.autostart) { this.withoutMouse = true; this.showScreen(null); this.ctx.mode?.start?.(); return; }
    if (!this.showMenu) { this.showScreen(null); return; }
    // The first frames compile shaders and may stall, so the boot screen covers them.
    this.ctx.input.enabled = false;
    this.titleCamera.start();
    this.waitFrames = 4;
  }

  #state(state) {
    if (this.demoMode) return;
    this.timers.length = 0;
    const { input } = this.ctx;
    input.enabled = state === 'playing';
    if (state !== 'playing' && !this.harness) input.unlock();
    this.waitFrames = 0;
    if (state === 'playing') { this.titleCamera.stop(); this.showScreen(null); this.#fadeIn(); }
    else if (state === 'paused') this.showScreen('pause');
    else if (state === 'menu') { this.brief(null); this.hud.reset(); if (this.showMenu) { this.showScreen('title'); this.titleCamera.start(); this.#fadeIn(); } }
    else if (state === 'dead') { this.hud.setPrompt(null); this.#after(1.7, () => this.showScreen('death')); }
    else if (state === 'won') { this.hudVisible = false; this.hud.setPrompt(null); this.#after(1.2, () => setOpacity(this.fade, 1)); this.#after(1.9, () => { this.showScreen('report'); this.#fadeIn(); }); }
  }

  #fadeIn() { setOpacity(this.fade, 0); }

  /** Run something after a delay in interface time, which continues while the game is paused. */
  #after(seconds, action) { this.timers.push({ at: this.now + seconds, action }); }

  // ---------- pointer lock ----------

  #deploy() {
    this.ctx.audio?.unlock?.();
    this.#leave(() => this.ctx.mode?.start?.());
    // Some browsers keep sound off until a click or a key, and do not count controller buttons.
    if (this.padActive) this.#after(2.5, () => { if (this.ctx.audio?.info?.().state === 'suspended') this.notify('Press any key once to turn on the sound'); });
  }

  #resume() { this.#leave(() => this.ctx.mode?.resume?.()); }

  /** Leave a page for the game: capture the mouse first, then run `action`. */
  #leave(action) {
    this.pending = action; this.lockTries = 0;
    if (this.harness || this.padActive || this.autostart) { this.withoutMouse = true; this.#lockSettled(); return; }
    this.withoutMouse = false;
    if (this.ctx.input.locked) this.#lockSettled(); else this.#requestLock();
  }

  #requestLock() { this.ctx.input.lock(); }

  #lockSettled() {
    setClass(this.lockHint, 'on', false);
    const action = this.pending; this.pending = null;
    action?.();
  }

  #lockChanged(locked) {
    if (locked) { this.withoutMouse = false; this.#lockSettled(); return; }
    if (this.ctx.mode?.state === 'playing' && !this.withoutMouse && !this.harness) this.ctx.mode.pause?.();
  }

  #lockFailed() {
    if (!this.pending) return;
    this.lockTries += 1;
    if (this.lockTries <= 2) { this.#after(LOCK_RETRY, () => { if (this.pending) this.#requestLock(); }); return; }
    setClass(this.lockHint, 'on', true); this.lockButton.focus();
  }

  // ---------- per frame ----------

  update(dt) {
    const real = performance.now() / 1000;
    const step = this.harness ? Math.max(dt, 1 / 60) : Math.min(0.1, real - (this.last ?? real));
    this.last = real; this.now += step;
    if (this.waitFrames > 0 && --this.waitFrames === 0) this.showScreen('title');
    for (let i = this.timers.length - 1; i >= 0; i -= 1) {
      if (this.now < this.timers[i].at) continue;
      const [timer] = this.timers.splice(i, 1); timer.action();
    }
    this.#pollPad();
    setClass(this.ctx.uiRoot, 'with-pad', this.padActive);
    const { mode, input } = this.ctx;
    if (mode?.state === 'playing' && input.pressed('pause') && !this.demoMode) mode.pause?.();
    if (mode?.state === 'playing' && input.pressed('view')) this.#switchView();
    this.demo?.update(step, this.now);
    if (this.briefing.play) this.#typeBrief();
  }

  /** After the camera has moved, so that markers sit exactly on their places. */
  lateUpdate() {
    if (this.failed) return;
    this.titleCamera.update(this.now);
    this.ctx.camera.updateMatrixWorld();
    const step = this.now - (this.drawn ?? this.now); this.drawn = this.now;
    this.hud.update(step, this.now, this.hudVisible && !this.briefing.play);
  }

  /** Change between first and third person, the same as the setting. */
  #switchView() {
    const { settings } = this.ctx;
    settings.set('cameraView', settings.get('cameraView') === 'third' ? 'first' : 'third');
  }

  #typeBrief() {
    const { play, title, lines } = this.briefing;
    const letters = Math.floor((this.now - play.start - 0.7) * 34);
    let left = Math.max(0, letters);
    [title, ...lines].forEach((node, i) => { const text = play.lines[i] ?? ''; setText(node, text.slice(0, left)); left = Math.max(0, left - text.length - 8); });
  }

  /** Turn the controller into menu commands. Gameplay buttons are read by `Input`. */
  #pollPad() {
    const { pad } = this.ctx.input;
    if (!pad) { this.padHeld.clear(); return; }
    const [x = 0, y = 0] = pad.axes;
    for (const [index, command] of Object.entries(PAD)) this.#padPress(command + index, command, pad.buttons[index]?.pressed);
    this.#padPress('up-stick', 'up', y < -STICK_PUSH); this.#padPress('down-stick', 'down', y > STICK_PUSH);
    this.#padPress('left-stick', 'left', x < -STICK_PUSH); this.#padPress('right-stick', 'right', x > STICK_PUSH);
  }

  /**
   * One command per press, and a repeat for held directions. Presses are also remembered while no page is
   * open: otherwise the Menu button that pauses the game would count again on the pause page and resume it.
   */
  #padPress(id, command, pressed) {
    if (!pressed) { this.padHeld.delete(id); return; }
    const open = this.screens.name && this.screens.name !== 'boot';
    const next = this.padHeld.get(id);
    if (next === undefined) this.padHeld.set(id, open && DIRECTIONS.has(command) ? this.now + REPEAT.after : Infinity);
    else if (this.now < next) return;
    else this.padHeld.set(id, this.now + REPEAT.every);
    if (open) this.screens.command(command);
  }
}
