/** `?demo=1`: believable fake values, so that the HUD can be reviewed without any other system. */
import * as THREE from 'three';

export class Demo {
  constructor(ctx, hud) {
    this.ctx = ctx; this.hud = hud; this.time = 0;
    const { camera } = ctx;
    if (!ctx.player) { camera.position.set(2, 1.7, 13); camera.lookAt(-3, 1.6, -8); camera.updateMatrixWorld(); }
    this.gun = { id: 'carbine', name: 'KV-4 Harrow', ammo: 23, reserve: 150, magazine: 30, mode: 'auto', spread: 0.022, reloading: false };
    hud.source = {
      camera, settings: ctx.settings, physics: null,
      player: { ads: 0, health: 82, maxHealth: 100, alive: true, sprinting: false },
      weapons: { current: this.gun, grenades: 2, smokes: 2, slots: [this.gun, { id: 'pistol', name: 'Talon P9' }] },
      mode: { score: 4350, kills: 27, elapsed: 312, wave: 3 },
    };
    hud.setObjective('Hold the crane control room', 0.42, 'Hostiles nearby: 4');
    hud.marker('demo', new THREE.Vector3(-9, 2.4, -14), 'Crane control', 'objective', 'B');
    hud.marker('demo_supply', new THREE.Vector3(6, 1.1, 2), 'Ammunition', 'supply');
  }

  /** Play one moment by name: fight, hurt, wave, prompt, low, radio. Used by capture scripts. */
  play(moment) {
    const { hud, ctx } = this; const { player } = hud.source;
    if (moment === 'fight') {
      hud.score(100, 'Hostile down'); hud.score(50, 'Headshot'); hud.score(75, 'Double kill');
      hud.kill('Rifleman', 'carbine', false); hud.kill('Raider', 'carbine', true); hud.kill('Marksman', 'pistol', false); hud.kill('Rifleman', 'carbine', false, 'grenade');
      hud.hitMarker('kill'); this.gun.spread = 0.045;
      ctx.events.emit('enemy:fired', { enemy: { position: new THREE.Vector3(5, 0, -9) } });
      ctx.events.emit('enemy:fired', { enemy: { position: new THREE.Vector3(-12, 0, -4) } });
      hud.damaged(22, new THREE.Vector3(20, 0, 2));
    } else if (moment === 'hurt') { player.health = 17; hud.damaged(30, new THREE.Vector3(-12, 0, 16)); hud.damaged(20, new THREE.Vector3(2, 0, -20)); }
    else if (moment === 'wave') hud.showBanner('Second wave', 'Raiders are moving through the market street', { danger: true, seconds: 6 });
    else if (moment === 'prompt') hud.setPrompt({ text: 'Hold to plant the charge', progress: 0.6 });
    else if (moment === 'low') { this.gun.ammo = 5; hud.notify('Ammunition and grenades resupplied'); }
    else if (moment === 'radio') hud.say('Harbour Control', 'Crane is yours. Garrison trucks at the north gate, two minutes out.', 8);
  }

  update() {}
}
