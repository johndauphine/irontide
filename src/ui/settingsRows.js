/** Settings shown on the settings screen: which key, how it is edited and what it does. */
import { createLogger } from '../core/logger.js';

const log = createLogger('ui');
const percent = (v) => `${Math.round(v * 100)}%`;
const times = (v) => v.toFixed(2);
const ON_OFF = [[true, 'On'], [false, 'Off']];

export const PRESETS = { low: 'Low', medium: 'Medium', high: 'High', ultra: 'Ultra' };
export const PRESET_NOTES = {
  low: 'Low: soft picture, simple shadows, few particles. For older graphics chips.',
  medium: 'Medium: slightly soft picture, sharper shadows and contact shading. Suits most laptops.',
  high: 'High: full resolution, long shadows, hazy sunlight and motion blur. For a current laptop or desktop.',
  ultra: 'Ultra: drawn above screen resolution with the sharpest shadows. For a dedicated graphics card.',
};
/** The render system stores here who chose the preset: 'user', or the preset that its measurement picked. */
const CHOSEN_BY = 'irontide.preset.v3';
const chosenBy = () => { try { return localStorage.getItem(CHOSEN_BY); } catch { return 'user'; } };
let measuring = false;

/** Quality preset. "Automatic" measures this computer with the benchmark of the render system. */
const quality = {
  key: 'quality', label: 'Quality preset', fallback: 'high',
  options: [['auto', 'Automatic'], ...Object.entries(PRESETS)],
  read: () => (measuring || (chosenBy() !== 'user' && chosenBy() !== null) ? 'auto' : undefined),
  show: ({ settings }) => (measuring ? 'Measuring' : quality.read() ? `Automatic (${PRESETS[settings.get('quality')]})` : null),
  about: ({ settings }) => (quality.read() ? `The game measured this computer and chose ${PRESETS[settings.get('quality')] ?? ''}. ` : '') + (PRESET_NOTES[settings.get('quality')] ?? '')
    + ' Resolution adapts to frame time. Reload after a preset change to update texture detail.',
  write: async ({ settings, render }, value, done) => {
    if (measuring) return;
    if (value !== 'auto') { settings.set('quality', value); return; }
    if (!render?.chooser) { try { localStorage.removeItem(CHOSEN_BY); } catch { /* Nothing was stored. */ } return; }
    measuring = true;
    try { await render.chooser.choose(() => render.draw(1 / 60), render.renderer.getContext()); } catch (error) { log.warn('the measurement failed', error); }
    measuring = false; done();
  },
};

export const DIFFICULTIES = [['recruit', 'Recruit'], ['regular', 'Regular'], ['veteran', 'Veteran']];

export const SETTINGS = [
  { tab: 'Graphics', rows: [
    quality,
    { key: 'cameraView', label: 'Camera view', fallback: 'first', options: [['first', 'First person'], ['third', 'Third person']], about: 'Third person follows your operator over the right shoulder. Aiming through a magnifying scope still goes to the eye.' },
    { key: 'fov', label: 'Field of view', fallback: 80, range: [65, 110, 1], format: (v) => `${v}°`, about: 'How much you see at once. A wide view helps at close range but makes distant targets smaller.' },
    { key: 'headBob', label: 'Camera movement', fallback: 1, range: [0, 1, 0.05], format: percent, about: 'Strength of the view motion while you walk, sprint and land. Lower it if movement makes you feel unwell.' },
    { key: 'showFps', label: 'Frame rate counter', fallback: false, options: ON_OFF, about: 'Shows frames per second in the top right corner.' },
  ] },
  { tab: 'Controls', rows: [
    { key: 'sensitivity', label: 'Mouse sensitivity', fallback: 1, range: [0.1, 4, 0.05], format: times, about: 'How far the view turns when you move the mouse.' },
    { key: 'adsSensitivity', label: 'Aiming sensitivity', fallback: 0.75, range: [0.1, 2, 0.05], format: times, about: 'Multiplies mouse and stick sensitivity while you aim down sights.' },
    { key: 'invertY', label: 'Invert vertical look', fallback: false, options: ON_OFF, about: 'Push forward to look down.' },
    { key: 'toggleAds', label: 'Aim down sights', fallback: false, options: [[false, 'Hold'], [true, 'Toggle']], about: 'Hold the button to aim, or press once to aim and once more to stop.' },
    { key: 'toggleCrouch', label: 'Crouch', fallback: true, options: [[false, 'Hold'], [true, 'Toggle']], about: 'Hold the key to stay crouched, or press once to change stance.' },
  ] },
  { tab: 'Controller', rows: [
    { key: 'padSensitivity', label: 'Stick sensitivity', fallback: 1, range: [0.3, 3, 0.05], format: times, about: 'How fast the view turns when you push the right stick.' },
    { key: 'padDeadZone', label: 'Stick dead zone', fallback: 0.12, range: [0.04, 0.35, 0.01], format: percent, about: 'How far a stick must move before it counts. Raise it if the view drifts with your thumbs off the sticks.' },
    { key: 'aimAssist', label: 'Aim assist', fallback: true, options: ON_OFF, about: 'Slows the right stick over a hostile and helps the view keep up as you both move. It never affects the mouse.' },
    { key: 'vibration', label: 'Vibration', fallback: true, options: ON_OFF, about: 'Shots, hits and explosions shake the controller. Needs a browser that supports vibration, such as Edge or Chrome.' },
  ] },
  { tab: 'Audio', rows: [
    { key: 'masterVolume', label: 'Master volume', fallback: 0.8, range: [0, 1, 0.05], format: percent, about: 'Volume of everything.' },
    { key: 'effectsVolume', label: 'Effects volume', fallback: 1, range: [0, 1, 0.05], format: percent, about: 'Weapons, footsteps, voices and the harbour around you.' },
    { key: 'musicVolume', label: 'Music volume', fallback: 0.5, range: [0, 1, 0.05], format: percent, about: 'The score rises and falls with the fight. Turn it down to hear footsteps better.' },
  ] },
  { tab: 'Interface', rows: [
    { key: 'hudScale', label: 'HUD size', fallback: 1, range: [0.8, 1.3, 0.05], format: percent, about: 'Size of all text and marks on screen.' },
    { key: 'crosshair', label: 'Crosshair', fallback: true, options: ON_OFF, about: 'The mark in the centre opens as your aim spreads.' },
    { key: 'minimapRotate', label: 'Map orientation', fallback: true, options: [[true, 'Turns with you'], [false, 'North up']], about: 'Whether the map turns to match the way you face.' },
    { key: 'subtitles', label: 'Subtitles', fallback: true, options: ON_OFF, about: 'Shows radio messages as text.' },
  ] },
];
