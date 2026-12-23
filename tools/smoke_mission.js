/**
 * End-to-end progression check for tools/capture.py --script tools/smoke_mission.js.
 * Drive the mission clock and all six transitions normally. Bypass traversal and combat
 * difficulty by placing the player near each console and dealing damage directly.
 */
const { mode, player, enemies, input } = game.ctx;
// CSS transitions follow wall time even when the simulation runs faster.
const capture = async (name) => {
  await new Promise((resolve) => setTimeout(resolve, 520));
  await hud(name);
};
mode.restart();
player.invulnerable = true;
const route = ['yard', 'office', 'crane', 'relay', 'assault', 'extract'];
const stops = {
  office: [-34, 0, 13, -2.97, -0.28],
  crane: [4.4, 0, 4.8, 0.17, -0.22],
  relay: [29.5, 0, 3.17, 0, -0.47],
};
let visited = 0, entered = 0;
for (let i = 0; i < 7200 && mode.state === 'playing'; i++) {
  const id = mode.phase.id;
  if (id !== route[visited - 1]) {
    if (id !== route[visited]) throw new Error(`Expected ${route[visited]} after ${route[visited - 1]}, got ${id}`);
    visited++;
    entered = i;
    if (mode.place) {
      const [x, y, z, yaw = Math.PI, pitch = 0.07] = stops[id] ?? mode.place.position.toArray();
      player.teleport(new game.THREE.Vector3(x, y, z), yaw, pitch);
    }
  }
  input.inject('use', id === 'relay' && !mode.step.planted);
  if (i % 10 === 0) {
    for (const enemy of [...enemies.list]) if (enemy.alive) {
      enemy.hit({ damage: 1000, point: enemy.head, source: 'player', bone: 'head' });
    }
  }
  game.step(1, 0.1);
  if (i - entered === 68) await capture(id);
}
// Three yard waves, four objective defenses and three waves at the market.
if (visited !== route.length || mode.state !== 'won' || mode.wave !== 10) {
  throw new Error(`Mission stalled at ${mode.phase.id}, wave ${mode.wave}: ${JSON.stringify(mode.step)}`);
}
await shot('extracted');
game.step(35, 0.1);
await capture('report');
mode.restart();
game.step(2);
if (game.ctx.freeCamera || mode.phaseIndex !== 0 || mode.state !== 'playing') throw new Error('Replay did not return to the yard');
