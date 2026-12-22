/** Settings shown on the settings screen: which key, how it is edited and what it does. */
const percent = (v) => `${Math.round(v * 100)}%`;
const times = (v) => v.toFixed(2);
const ON_OFF = [[true, 'On'], [false, 'Off']];

export const DIFFICULTIES = [['recruit', 'Recruit'], ['regular', 'Regular'], ['veteran', 'Veteran']];

export const SETTINGS = [
  { tab: 'Graphics', rows: [
    { key: 'quality', label: 'Quality preset', fallback: 'high', options: [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra']], about: 'Resolution, shadows, ambient occlusion and particles. Medium suits most laptops. A few parts change only after a restart of the page.' },
    { key: 'fov', label: 'Field of view', fallback: 80, range: [65, 110, 1], format: (v) => `${v}°`, about: 'How much you see at once. A wide view helps at close range but makes distant targets smaller.' },
    { key: 'headBob', label: 'Camera movement', fallback: 1, range: [0, 1, 0.05], format: percent, about: 'Strength of the view motion while you walk, sprint and land. Lower it if movement makes you feel unwell.' },
    { key: 'showFps', label: 'Frame rate counter', fallback: false, options: ON_OFF, about: 'Shows frames per second in the top right corner.' },
  ] },
  { tab: 'Controls', rows: [
    { key: 'sensitivity', label: 'Look sensitivity', fallback: 1, range: [0.1, 4, 0.05], format: times, about: 'How far the view turns when you move the mouse or stick.' },
    { key: 'adsSensitivity', label: 'Aiming sensitivity', fallback: 0.75, range: [0.1, 2, 0.05], format: times, about: 'Multiplies look sensitivity while you aim down sights.' },
    { key: 'invertY', label: 'Invert vertical look', fallback: false, options: ON_OFF, about: 'Push forward to look down.' },
    { key: 'toggleAds', label: 'Aim down sights', fallback: false, options: [[false, 'Hold'], [true, 'Toggle']], about: 'Hold the button to aim, or press once to aim and once more to stop.' },
    { key: 'toggleCrouch', label: 'Crouch', fallback: true, options: [[false, 'Hold'], [true, 'Toggle']], about: 'Hold the key to stay crouched, or press once to change stance.' },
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
