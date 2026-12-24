// Record the web game's own springs, angles and projections under varied rates.
// Only the test reads the trace. No sampled transforms are used by the player.
import { PerspectiveCamera, Vector3 } from 'three';
import { CameraRig } from '../../src/player/CameraRig.js';
import { writeFileSync } from 'node:fs';
const out = [];
for (const rate of [30,60,120]) {
  const camera = new PerspectiveCamera(80,16/9);
  const m = {velocity:new Vector3(),mantle:{},body:{fits:()=>true}};
  const settings = {get:k=>({fov:80,headBob:1,cameraView:'first'})[k]};
  const physics = {raycast:()=>false,sphereCast:()=>null};
  const rig = new CameraRig({camera,settings,physics,weapons:{current:{zoom:1.32}}},m);
  const v = {eye:new Vector3(),feet:new Vector3(-13.35,0,13.25),phase:0,stepOffset:0};
  const frames = [];
  for(let i=0;i<rate*6;i++) {
    const t=i/rate, dt=1/rate;
    m.stance = t < 1.4 ? 'stand' : t < 1.8 ? 'slide' : t < 2.35 ? 'crouch' : 'stand';
    m.sprinting = t>=0.5 && t<1.4;
    m.tactical = t>=1.1 && t<1.4;
    m.mantle = {active:t>=2.4 && t<2.8,time:t-2.4,duration:0.4};
    m.grounded = !(t>=3 && t<3.5);
    m.speed = t<1.5 ? (m.sprinting?6.6:4.8) : (t<2.3?2.6:0);
    m.velocity.set(m.speed*0.6,0,-m.speed*0.8);
    v.phase += dt*(1.15+0.32*m.speed);
    v.stepOffset = t>=1 && t<1.4 ? -0.2*Math.exp(-(t-1)*11) : 0;
    v.ads = Math.max(0,Math.min(1,(t-3.6)/0.235,(4.8-t)/0.235));
    v.alive = t<5;
    const events=[];
    const pulse = time => i===Math.round(time*rate);
    if(pulse(3.5)){events.push('land');rig.land(6.25)}
    if([3.95,4.05,4.15].some(pulse)){events.push('shot');rig.addRecoil(.032,-.008);rig.addShake(.05,.10)}
    if(pulse(4.2)){events.push('absorb');rig.absorb('pitch',-.019)}
    if(pulse(4.6)){events.push('damage');rig.damageKick(23,new Vector3(-6,1,4),v.feet,-1.536)}
    if(pulse(5)){events.push('die');rig.die(-1)}
    v.yaw = -1.536 + rig.recoil.yaw.value;
    v.pitch = rig.recoil.pitch.value;
    rig.update(dt,v);
    frames.push({events,inputs:{speed:m.speed,stance:m.stance,mantling:m.mantle.active,climb:m.mantle.time/.4,
      sprinting:m.sprinting,tactical:m.tactical,grounded:m.grounded,phase:v.phase,ads:v.ads,step_offset:v.stepOffset,
      comfort:1,zoom:1.32,fov:80,alive:v.alive,third:false},
      expected:[...camera.position.toArray(),...camera.rotation.toArray().slice(0,3),camera.fov]});
  }
  out.push({rate,frames});
}
writeFileSync(new URL('../.tools/camera-trace.json',import.meta.url),JSON.stringify(out));
