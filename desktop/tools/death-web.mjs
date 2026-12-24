// Both renderers run their standard hit code. Fix appearance scale, idle
// variation and the random roll of the wound and grip time for comparison.
export const death = { width:1280,height:720, type:'rifleman', at:[-9,0,13.25], yaw:Math.PI/2,
  eye:[-11.4,1.37,15.05], target:[-8.6,0.84,13.25], fov:43,
  zone:'torso', heightAtHit:1.18, damage:120, direction:[1,0,0],
  steps:[...Array.from({length:31},(_,i)=>i*3),96,108,120,150,180,240,300,420,600,750] };
export async function recordDeath(p){
  const {ctx,step,render}=window.__game;
  const {enemies,camera,canvas,viewScene}=ctx;
  step(120);
  const s=enemies.debugSpawn(p.type,p.at,p.yaw,'aim');
  const rig=s.rig, V=(...v)=>camera.position.clone().set(...v);
  s.scale=1;
  rig.time=rig.phase=0;
  for (const k in rig.style) rig.style[k]=k==='rate'?1:0;
  for (const [side,d] of [['L',-1],['R',1]]){
    rig.feet[side].world.set(0.115*d,rig.ankle,0).applyAxisAngle(V(0,1,0),p.yaw).add(s.position);
    rig.feet[side].yaw=p.yaw+(d<0?.16:-.34);
  }
  rig.wantAim=rig.aim=1;
  for(let n=0;n<90;n++) s.update(1/60,0,0,0);
  const samples=[];
  async function shot(t){
    viewScene.visible=false;
    ctx.render.options.motionBlur=false; // Lock observer shutter across camera cuts.
    camera.position.fromArray(p.eye);camera.lookAt(V(...p.target));camera.fov=p.fov;
    camera.updateProjectionMatrix();camera.updateMatrixWorld();
    render();
    await window.frame(t,canvas.toDataURL('image/png'));
    const at=i=>rig.skeleton.position[i].clone().applyMatrix4(s.mesh.matrix).toArray();
    samples.push({t,head:at(5),pelvis:at(0),hand:at(15),gun:V(0,0,0).setFromMatrixPosition(s.gunMesh.matrix).toArray(),held:s.alive||!!s.grip&&s.grip>0||s.deadFor<.09,settled:s.settled});
  }
  const original=Math.random;
  await shot(0);
  Math.random=()=>.5;
  try{
    s.hit({damage:p.damage,point:s.position.clone().add(V(0,p.heightAtHit,0)),direction:V(...p.direction),bone:p.zone,source:'player',weapon:'carbine'});
    if(s.alive)throw Error('Expected fatal hit');
    let frame=0;
    for(const t of p.steps.slice(1)){
      step(t-frame);frame=t;
      await shot(t);
    }
    if(!s.settled)throw Error('Rifleman did not settle');
  } finally {Math.random=original;}
  return {userAgent:navigator.userAgent,samples};
}
