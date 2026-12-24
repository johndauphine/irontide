// Windows equivalent of tools/capture.py. Use the unchanged production bundle
// and the game's harness; a fresh headless Edge profile cannot steal focus.
import { preview } from 'vite';
import { chromium } from '../.tools/node_modules/playwright-core/index.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
const root = resolve(import.meta.dirname,'../..');
import { death,recordDeath } from './death-web.mjs';
const falling=process.argv.includes('--death');
const folder = join(root,'desktop/captures',falling?'death':'paired');
mkdirSync(folder,{ recursive:true });
const rows = [
  ['ready','carbine','hip','Harrow  /  Ready'],
  ['ads','carbine','ads','Harrow  /  Aim down sights'],
  ['sprint','carbine','sprint','Harrow  /  Sprint'],
  ['tactical','carbine','tactical','Harrow  /  Tactical sprint'],
  ['draw','carbine','firstDraw:0.56','Harrow  /  First draw'],
  ['empty','carbine','reloadEmpty:0.46','Harrow  /  Empty reload'],
  ['inspect','carbine','inspect:0.37','Harrow  /  Inspect'],
  ['melee','carbine','melee:0.48','Harrow  /  Melee'],
  ['frag','carbine','grenade:0.41','Harrow  /  Frag'],
  ['pistol','pistol','reloadEmpty:0.57','Sidearm  /  Empty reload'],
  ['shotgun','shotgun','cycle:0.51','Bastion  /  Pump'],
  ['smg','smg','reload:0.62','Vesper  /  Reload'],
  ['marksman','marksman','cycle:0.42','Meridian  /  Bolt'],
  ['third','carbine','hip','Operator  /  Over the shoulder'],
];
const steps = Array.from({length:32},(_,i)=>i*4);
const plan = falling ? death : {rows,steps,fire:[1,3,6,9,12,18,24,30,45,60],swap:[3,6,9,12,15,18,21,24,27,30,33,36,42,54], width:1280,height:720};
writeFileSync(join(folder,'plan.json'),JSON.stringify(plan));
const server = await preview({root,preview:{host:'127.0.0.1',port:5197,strictPort:true,open:false}});
let browser;
try {
  browser = await chromium.launch({channel:'msedge',headless:true,args:['--enable-webgl','--ignore-gpu-blocklist','--mute-audio']});
  const page = await browser.newPage({viewport:{width:plan.width,height:plan.height},deviceScaleFactor:1});
  page.on('pageerror',e=>console.error('ERROR:',e.message));
  page.on('console',m=>{if(['warning','error'].includes(m.type())) console.log(m.type(),m.text().slice(0,340))});
  await page.exposeFunction('frame', (id,url) => {
    writeFileSync(join(folder,'web-'+id+'.png'),Buffer.from(url.split(',')[1],'base64'));
    console.log('Web',id);
  });
  await page.goto('http://127.0.0.1:5197/?harness=1&quality=high&lighting=afternoon&only=render,physics,world,player,weapons,enemies,fx');
  await page.waitForFunction(()=>window.__game?.ready,null,{timeout:120000});
  const log = falling ? await page.evaluate(recordDeath,plan) : await page.evaluate(async ({rows,steps,fire,swap})=>{
    const {ctx,step,render}=window.__game;
    const {player,weapons,settings,camera,canvas,viewCamera}=ctx;
    if (!weapons.ready || !ctx.world.art || !player) throw Error('Incomplete web session');
    const samples = [];
    const shot=async id=>{
      render();
      await window.frame(id,canvas.toDataURL('image/png'));
      samples.push({id,position:camera.position.toArray(),angles:camera.rotation.toArray(),fov:camera.fov,gunFov:viewCamera.fov,ads:weapons.ads,clip:weapons.view.clipTime,ammo:weapons.current.ammo});
    };
    step(120);
    for (const [id,weapon,pose] of rows) {
      settings.set('cameraView',id==='third'?'third':'first');
      weapons.debugPose(pose,weapon);
      step(60);
      await shot(id);
    }
    settings.set('cameraView','first');
    player.respawn();
    weapons.reset();
    step(120);
    weapons.current.ammo = 12;
    weapons.reload();
    let frame=0;
    for(const at of steps){
      step(at-frame); frame=at;
      await shot('reload-'+at);
    }
    step(60);
    for (const [event,times] of [['fire',fire],['swap',swap]]) {
      if(event==='fire') weapons.debugFire(); else weapons.select(1);
      let tick=0;
      for(const value of times) {
        step(value-tick);tick=value;
        await shot(event+'-'+value);
      }
      step(60);
    }
    return {userAgent:navigator.userAgent,stats:ctx.render.stats?.(),samples};
  },plan);
  writeFileSync(join(folder,'web.json'),JSON.stringify(log,null,2));
  console.log('Web harness complete',log.userAgent,log.samples.length);
} finally {
  await browser?.close();
  await server.close();
}
