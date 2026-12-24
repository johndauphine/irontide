// Run from desktop before tools/check-gamepad.gd. Only browser adapters are
// mocked. All expected controller values come from the production JS modules.
import { mkdirSync, writeFileSync } from 'node:fs';
import { Vector3 } from 'three';
import { EventBus } from '../../src/core/events.js';
import { BUTTON, GamepadReader } from '../../src/core/gamepad.js';
import { Input } from '../../src/core/input.js';
import { Haptics } from '../../src/core/haptics.js';
import { AimAssist } from '../../src/player/AimAssist.js';

const device = {
  connected: true, mapping: 'standard', id: 'Reference Xbox', index: 0,
  buttons: Array.from({ length: 17 }, () => ({ value: 0, pressed: false })),
  axes: [0,0,0,0],
};
Object.defineProperty(globalThis, 'navigator', { value: { getGamepads: () => [device] }, configurable: true });
globalThis.addEventListener = () => {};
globalThis.document = { addEventListener() {} };
const settings = {
  sensitivity: 1, padSensitivity: 1, padDeadZone: 0.12, invertY: false,
  vibration: true, aimAssist: true, get(key) { return this[key]; },
};
const events = new EventBus();
const input = new Input({}, settings, events);
const reader = new GamepadReader();
const frames = [];
const xy = v => [v.x, v.y];
function frame({ button = '', value = 0, axes, hz = 60, enabled = true, offered = false } = {}) {
  if (axes) device.axes = axes;
  if (button) device.buttons[BUTTON[button]] = { value, pressed: value > 0.1 };
  input.enabled = enabled;
  input.offered = offered;
  reader.poll(1/hz, { enabled, offered, deadZone: settings.padDeadZone });
  input.beginFrame(1/hz);
  frames.push({
    hz, enabled, offered, button, value, axes: device.axes, dead: settings.padDeadZone,
    sensitivity: settings.padSensitivity, invert: settings.invertY,
    pressed: [...reader.pressed].sort(), down: [...reader.held].sort(),
    left: xy(reader.left), right: xy(reader.right), move: xy(input.move),
    look: [input.look.yaw, input.look.pitch], using: input.usingPad,
  });
  input.endFrame();
}

// Start below the activation threshold. Exercise the radial dead zone, edge
// saturation, diagonal travel and the squared camera response at three rates.
for (const x of [0,0.119,0.12,0.121,0.3999,0.4001]) frame({ axes: [x,0,0,x] });
for (const [hz, dead, sensitivity] of [[30,0.04,0.3],[60,0.12,1],[120,0.35,3]]) {
  settings.padDeadZone = dead;
  settings.padSensitivity = sensitivity;
  for (const invert of [false,true]) {
    settings.invertY = invert;
    for (const [x,y] of [[0,0],[dead,0],[0.08,0.05],[0.15,-0.27],[-0.65,0.34],[0,0.96],[-1,0],[1,-1]]) {
      frame({ hz, axes: [x,y,-y,x] });
    }
  }
}
frame({ axes: [0,0,0,0] });
for (const button of Object.keys(BUTTON)) {
  const travel = button === 'RT' || button === 'LT'
    ? [0.1,0.3,0.3001,0.27,0.32,0.2001,0.2,0.26,1,0] : [1,1,0];
  for (const value of travel) frame({ button, value });
}
// A menu accept and a held trigger cannot become gameplay presses on resume.
for (const button of ['A','RT']) {
  frame({ button, value: 1, enabled: false });
  frame();
  frame({ button });
  frame({ button, value: 1 });
  frame({ button });
}
// First frame starts the X timer. Check below, at and above the tap deadline.
for (const [hz, polls, offered] of [[60,4,false],[60,42,false],[60,1,true],[60,15,true],
                                  [60,16,true],[60,17,true],[4,2,true],[120,42,true]]) {
  for (let i = 0; i < polls; i++) frame({ button: 'X', value: 1, offered, hz });
  frame({ button: 'X', offered, hz });
}

// Exercise the actual dual-motor fallback. No controller is addressed.
const motors = [];
const eye = new Vector3(0,1.32,0);
device.vibrationActuator = {
  effects: ['dual-rumble'],
  playEffect(type, { strongMagnitude, weakMagnitude, duration }) {
    if (type !== 'dual-rumble') throw Error('Unexpected actuator type');
    motors.push([strongMagnitude, weakMagnitude, duration/1000]);
  },
};
const haptics = new Haptics({ events, settings, input, player: { eye } });
const rumble = [];
function pulse(event, value = 1, options = {}) {
  const { chain = false, vibration = true, using = true } = options;
  if (!chain) haptics.stop();
  settings.vibration = vibration;
  input.usingPad = using;
  const radius = 6.5;
  const [name, payload] = {
    shot: ['weapon:fired',{ weapon: { definition: { flash: value } } }],
    empty: ['weapon:empty',{}], melee: ['weapon:melee',{ hit: {} }],
    hurt: ['player:damaged',{ amount: value }], died: ['player:died',{}],
    land: ['player:land',{ speed: value }],
    blast: ['explosion',{ radius, position: eye.clone().add(new Vector3((1-value)*4.5*radius,0,0)) }],
  }[event];
  events.emit(name,payload);
  rumble.push({ event, value, chain, vibration, using, expected: motors.splice(0) });
}
for (const flash of [0.7,1,1.35,1.5,3]) pulse('shot',flash);
for (const amount of [0,12,60]) pulse('hurt',amount);
for (const speed of [7.49,7.5,7.51,16,24]) pulse('land',speed);
for (const near of [-0.1,0,0.25,1]) pulse('blast',near);
pulse('empty');
pulse('melee');
pulse('died');
pulse('empty',1,{chain:true});
pulse('died',1,{chain:true});
pulse('died',1,{using:false});
pulse('died',1,{vibration:false});

// Each target stays alive over its sequence so the visibility cache is tested
// against the same object, even when the ray result changes.
const aim = [];
function duel(name, params = {}, visibility = [true]) {
  const { at = [0,0,-12], speed = [2,0,0], playerSpeed = [0,0,0], yaw = 0, pitch = 0,
    head = 1.65, look = 0.01, move = 0, camera, alive = true, using = true, enabled = true, hz = 60 } = params;
  const enemy = { position: new Vector3(...at), velocity: new Vector3(...speed), alive };
  enemy.head = enemy.position.clone().add(new Vector3(0,head,0));
  const player = { eye, velocity: new Vector3(...playerSpeed), yaw, pitch, thirdPerson: !!camera };
  input.usingPad = using;
  input.look.yaw = look;
  input.move.x = move;
  settings.aimAssist = enabled;
  let clear = true;
  const assist = new AimAssist({ input, settings, enemies: { list: [enemy] },
    camera: { position: new Vector3(...(camera ?? [0,0,0])) }, world: { lineOfSight: () => clear } }, player);
  const steps = visibility.map(visible => {
    clear = visible;
    assist.update(1/hz);
    return [visible, assist.slow, assist.yaw];
  });
  aim.push({name,at,speed,head,playerSpeed,yaw,pitch,eye:eye.toArray(),camera:camera ?? null,
    alive,look,move,using,enabled,hz,steps});
}
duel('chest');
duel('stationary sticks',{look:0});
duel('strafe',{look:0,move:-0.6,playerSpeed:[4.1,0,-2]});
duel('offset',{at:[0.26,0,-14],speed:[-2.5,0,-3],playerSpeed:[0.85,0,0.6],pitch:0.009,hz:120});
duel('shoulder',{camera:[0.48,1.47,1],at:[0.64,0,-14],head:1.82,hz:30});
duel('wraparound',{yaw:Math.PI-0.003,at:[0.08,0,11]});
duel('too near',{at:[0,0,-0.49]});
duel('near cap',{at:[0,0,-1.8],yaw:0.123});
duel('range limit',{at:[0,0,-45]});
duel('too far',{at:[0,0,-45.1]});
duel('outside zone',{yaw:0.25});
duel('downed',{alive:false});
duel('mouse',{using:false});
duel('disabled',{enabled:false});
duel('cover changes',{},Array.from({length:20},(_,i) => i >= 3 && i < 10));

const directory = new URL('../.tools/', import.meta.url);
mkdirSync(directory, { recursive: true });
writeFileSync(new URL('gamepad-reference.json', directory), JSON.stringify({ frames, rumble, aim }));
console.log('Controller reference:',frames.length,'input frames,',rumble.length,'haptics,',aim.length,'aim scenarios');
