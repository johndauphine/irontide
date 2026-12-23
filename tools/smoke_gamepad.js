/**
 * Plays with a simulated Xbox controller only: menus, deploy, look, fire, grenade, pause, charge, disconnect.
 * Run with: python tools/capture.py --script tools/smoke_gamepad.js --params "menu=1" --quality low --out /tmp/pad
 * It moves the player to the relay to test the hold on X, and is otherwise driven by the controller.
 */
const { ctx } = game; const { mode, player, weapons, input, ui, enemies } = ctx;
const check = (ok, text) => { if (!ok) throw new Error(`gamepad smoke test: ${text}`); };
const rumble = [];
const values = new Array(17).fill(0);
const pad = {
  index: 0, id: 'Simulated Xbox controller', mapping: 'standard', connected: true, axes: [0, 0, 0, 0],
  get buttons() { return values.map((value) => ({ value, pressed: value > 0.1 })); },
  vibrationActuator: { effects: ['dual-rumble', 'trigger-rumble'], playEffect: async (type) => { rumble.push(type); }, reset: async () => {} },
};
let plugged = true;
Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [plugged ? pad : null, null, null, null] });
const push = (button, frames = 3) => { values[button] = 1; game.step(frames); values[button] = 0; game.step(3); };
// CSS transitions follow wall time even when the simulation runs faster.
const picture = async (name) => { await new Promise((resolve) => setTimeout(resolve, 600)); await hud(name); };
const focused = () => document.activeElement?.textContent ?? '';
const [A, B, X, RB, LT, RT, MENU, L3, DOWN, RIGHT] = [0, 1, 2, 5, 6, 7, 9, 10, 13, 15];

// Menus.
game.step(10); check(ui.screens.name === 'title', `title expected, got ${ui.screens.name}`);
for (let i = 0; i < 3; i += 1) push(DOWN);
check(focused().includes('Settings'), `D-pad reached ${focused()}`);
await picture('pad-title');
push(A); check(ui.screens.name === 'settings', 'A opens the settings');
push(5); push(5); check(focused().includes('Stick sensitivity'), `RB reached ${focused()}`);
const before = ctx.settings.get('padSensitivity'); push(RIGHT, 60);
check(ctx.settings.get('padSensitivity') > before + 0.15, 'a held direction repeats');
await picture('pad-settings');
ctx.settings.set('padSensitivity', 1);
push(B); check(ui.screens.name === 'title', 'B goes back');
push(DOWN); push(A); check(ui.screens.name === 'controls', 'the controls page opens'); await picture('pad-controls'); push(B);
for (let i = 0; i < 4; i += 1) push(12);
push(A); check(mode.state === 'playing', `deployed, state ${mode.state}`);
player.invulnerable = true;
for (let i = 0; i < 900 && mode.briefing > 0; i += 1) game.step(1);
check(input.enabled, 'the briefing ends');
game.step(30);

// Movement, a clicked sprint that lasts, look and fire.
pad.axes[1] = -1; push(L3, 24); game.step(20); check(player.sprinting, 'sprint lasts after a slow click'); pad.axes[1] = 0; game.step(30);
const yaw = player.yaw; pad.axes[2] = 1; game.step(12); pad.axes[2] = 0; check(player.yaw < yaw - 0.3, 'the right stick turns right');
game.step(60); const { ammo } = weapons.current; values[LT] = 1; game.step(30); check(player.ads > 0.9, 'LT aims');
values[RT] = 1; game.step(20); values[RT] = values[LT] = 0; game.step(20);
check(weapons.current.ammo < ammo, 'RT fires'); check(Number.isFinite(weapons.view.current.parts.bolt.position.z), 'the bolt survives a shot'); check(rumble.includes('trigger-rumble'), 'a shot shakes the trigger');
const { grenades } = weapons; push(RB, 40); game.step(120); check(weapons.grenades === grenades - 1, `one grenade per press, ${grenades} to ${weapons.grenades}`);

let cloud = null; ctx.events.on('grenade:smoke', (event) => { cloud = event; });
const { smokes } = weapons; push(4, 40); game.step(420);
check(weapons.smokes === smokes - 1 && weapons.grenades === grenades - 1, 'LB throws smoke and no frag'); check(cloud, 'the canister makes a cloud');

const saved = ctx.settings.get('cameraView');
check(player.body.guns.size > 0, 'the operator is ready before the view changes');
push(DOWN, 40); check(player.thirdPerson === (saved !== 'third'), 'D-pad down changes the view'); await picture('pad-view');
push(DOWN, 40); check(ctx.settings.get('cameraView') === saved, 'D-pad down changes it back');

// The Menu button pauses, stays paused while it is held, and resumes.
push(MENU, 20); check(mode.state === 'paused', `Menu pauses, state ${mode.state}`);
await picture('pad-pause');
push(MENU, 20); check(mode.state === 'playing', `Menu resumes, state ${mode.state}`);
push(MENU); const feet = player.position.y; push(A, 2); check(mode.state === 'playing', 'A resumes');
game.step(8); check(player.grounded && Math.abs(player.position.y - feet) < 0.05, 'the A of the menu does not jump');

// Hold X to plant the charge.
for (let guard = 0; guard < 20000 && mode.phase?.id !== 'relay'; guard += 1) {
  for (const enemy of [...enemies.list]) enemy.hit?.({ damage: 1e4, point: enemy.position.clone(), bone: 'torso', source: 'player' });
  if (mode.place?.position && guard % 30 === 0) player.teleport(mode.place.position.clone(), 0);
  game.step(1);
}
check(mode.phase?.id === 'relay', `reached the relay, at ${mode.phase?.id}`);
const { target, position } = mode.place;
player.teleport(position.clone(), 0); game.step(90);
player.yaw = Math.atan2(player.eye.x - target.x, player.eye.z - target.z); game.step(5);
values[X] = 1; game.step(30); await picture('pad-plant');
for (let i = 0; i < 600 && !mode.step.planted; i += 1) game.step(1);
values[X] = 0; check(mode.step.planted, 'X plants the charge');

plugged = false; game.step(2); check(mode.state === 'paused', 'a lost controller pauses the game');
return 'all passed';
