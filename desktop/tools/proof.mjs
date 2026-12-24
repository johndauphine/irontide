// Lay out the untouched full camera frames side by side; never crop, register
// or scale one camera independently. Edge captures the labeled local page.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '../.tools/node_modules/playwright-core/index.mjs';
const folder = resolve(import.meta.dirname,'../captures/paired');
const load = name => JSON.parse(readFileSync(join(folder,name+'.json')));
const {rows,steps,fire=[],swap=[]} = load('plan');
const web = load('web').samples, native = load('desktop');
const max = f=>Math.max(...web.map((x,i)=>f(x,native[i])));
const fov = max((a,b)=>Math.abs(a.fov-b.fov));
const origin = max((a,b)=>Math.hypot(...a.position.map((v,k)=>v-b.position[k])));
const angleDiff = (a,b)=>Math.max(...a.angles.slice(0,3).map((v,k)=>Math.abs(v-b.angles[k])));
const angle = max((a,b)=>a.id.startsWith('fire-')?0:angleDiff(a,b));
const shotAngle=max((a,b)=>a.id.startsWith('fire-')?angleDiff(a,b):0);
const {clips,weapons}=JSON.parse(readFileSync(resolve(folder,'../../data/weapons/arsenal.json')));
const timing = max((a,b)=>{
  if(a.id.startsWith('reload-') && b.clip>0)return Math.abs(a.clip*clips.carbine.reload.seconds-b.clip);
  if(a.id.startsWith('swap-'))return Math.abs(a.clip*(a.ammo===weapons.pistol.magazine ? clips.pistol.firstDraw.seconds : clips.carbine.holster.seconds)-b.clip);
  return 0;
});
const differences = web.filter((x,i)=>x.ammo!==native[i].ammo||x.id!==native[i].id);
console.log('Compared',web.length,{fov,origin,angle,shotAngle,timing,differences});
if(differences.length || shotAngle>0.008 || angle>0.002 || fov>0.01 || origin>0.002 || timing>0.001) throw Error('Framing, sequence or timing mismatch');
const final = existsSync(join(folder,'baseline-ready.png'));
if(final){
  const saved=load('baseline');
  const drift=native.filter((v,i)=>saved[i]?.id!==v.id||saved[i]?.ammo!==v.ammo||Math.abs(saved[i]?.clip-v.clip)>0.0001||
    Math.hypot(...v.position.map((p,k)=>p-saved[i].position[k]))>0.001||Math.abs(saved[i].fov-v.fov)>0.001);
  if (drift.length) throw Error('Pose changed after visual pass '+drift.map(s=>s.id).join(', '));
}
const names = Object.fromEntries(rows.map(([id,w,s,title])=>[id,title+(s.includes(':')?'   ·   '+Math.round(+s.split(':')[1]*100)+'%':'')]));
for(const f of steps) names['reload-'+f]='Carbine reload   /   '+(f/60).toFixed(2)+' s';
for(const [list,prefix,title] of [[fire,'fire','Carbine shot'],[swap,'swap','Switch to sidearm']])
  for(const frame of list) names[prefix+'-'+frame]=title+'   /   '+(frame/60).toFixed(2)+' s';
const renderer=native[0].renderer==='forward_plus'?'GODOT ARM64  /  FORWARD+':'GODOT ARM64  /  OPENGL';
const style = `a{color:#9defe0;text-decoration:none;border-bottom:1px solid #47625d}*{box-sizing:border-box}body{margin:0;background:#0b171e;color:#f2f2e8;font:18px 'Segoe UI',sans-serif}main{max-width:2040px;margin:auto;padding:24px 32px 30px}header,footer,nav{display:flex;align-items:center;justify-content:space-between;gap:24px}h1{font:32px Impact;letter-spacing:2px;margin:0}small,.title{font:bold 15px 'Segoe UI';letter-spacing:2px;color:#a6bbbf}.pair{display:grid;grid-template-columns:1fr 1fr;gap:10px}b{background:#1a3038;padding:10px 14px;color:#8ae0cd;letter-spacing:1.8px}b+b{color:#ffbf68}img{width:100%;display:block}p{margin:15px 0 8px;font-size:18px;font-weight:600}footer{font-size:16px;color:#bbced1;margin-top:18px}nav{margin:20px 0}input{flex:1;accent-color:#ffbf68}button,select{border:1px solid #4a6971;color:#f5f4ee;background:#20363f;border-radius:5px;font:17px 'Segoe UI';padding:8px 14px}button{cursor:pointer;min-width:90px}button:hover{background:#32505a}code{color:#ffbf68}`;
const header = (title='MOTION CHECK')=>`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Irontide · ${title}</title><style>${style}</style><main><header><h1>IRONTIDE &nbsp; / &nbsp; ${title}</h1><small>SALTWORKS &nbsp; · &nbsp; AFTERNOON</small></header>`;
const columns = (a,b)=>'<div class="pair" style="margin-top:18px"><b>'+a+'</b><b>'+b+'</b></div>';
const pair=(id,a='web',b='desktop')=>`<div class="pair"><img src="${a}-${id}.png"><img src="${b}-${id}.png"></div>`;
const animate = header() + columns('WEB  /  EDGE',renderer) +
  '<p id="label"></p>'+pair('reload-0')+
  `<nav><button id="toggle">Pause</button><input aria-label="Reload frame" type="range" min="0" max="${steps.length-1}" value="0"><code></code>
  <select aria-label="Pose"><option value="">Live reload</option><option value="fire">Carbine shot</option><option value="swap">Draw sidearm</option>${Object.keys(names).filter(id=>!id.startsWith('reload-')).map(id=>'<option value="'+id+'">'+names[id]+'</option>').join('')}</select></nav>
  <footer>60 Hz simulation &nbsp; / &nbsp; 1280 × 720 per frame<a href="../death/Rifleman.html">Rifleman fall</a>${final ? '<a href="Lighting.png">Before and after</a>' : ''}</footer></main>
  <script>
  const sequences=${JSON.stringify({reload:steps,fire,swap})}, titles=${JSON.stringify(names)};
  let id='reload',steps=sequences.reload,timer;
  const [a,b]=document.images, slider=document.querySelector('input'), menu=document.querySelector('select'),button=document.querySelector('button');
  const cached=[];
  for(let n of steps) for(let prefix of ['web-','desktop-']){const image=new Image();image.src=prefix+'reload-'+n+'.png';cached.push(image)}
  let playing=true,i=0;
  function draw(){
    clearTimeout(timer);
    let frame=steps?id+'-'+steps[i]:id;
    a.src='web-'+frame+'.png';b.src='desktop-'+frame+'.png';
    document.querySelector('#label').textContent=titles[frame];
    slider.disabled=button.disabled=!steps;slider.max=steps?steps.length-1:0;
    slider.value=i;button.textContent=playing?'Pause':'Play';
    document.querySelector('code').textContent=steps?(steps[i]/60).toFixed(2)+' s':'Pose';
    if(playing)timer=setTimeout(()=>{i=(i+1)%steps.length;draw()},i===steps.length-1?480:(steps[i+1]-steps[i])*1000/60);
  }
  menu.onchange=()=>{id=menu.value||'reload';steps=sequences[id];playing=!!steps;i=0;draw()};
  button.onclick=()=>{playing=!playing;draw()};
  slider.oninput=()=>{playing=false;i=+slider.value;draw()};
  draw();
  </script>`;
writeFileSync(join(folder,'Compare.html'),animate);
const browser=await chromium.launch({channel:'msedge',headless:true});
try {
  const page=await browser.newPage({viewport:{width:1580,height:900},deviceScaleFactor:1});
  async function sheet(name,ids,before=false) {
    const file=join(folder,name+'.html');
    const a=before?'baseline':'web';
    const b=name==='Baseline'&&final?'baseline':'desktop';
    writeFileSync(file,header(before?'DESKTOP LIGHTING':name==='Reload'?'CARBINE RELOAD':'ANIMATION STUDY')+
      columns(before?'GODOT  /  BEFORE':'WEB  /  EDGE',before?'AFTER  /  '+renderer:renderer)+
      ids.map(id=>'<p>'+names[id]+'</p>'+pair(id,a,b)).join('')+
      '<footer>Original frames at the same scale &nbsp; · &nbsp; 1280 × 720 per camera<span>Cold Harbour &nbsp; / &nbsp; Container yard</span></footer></main>');
    await page.goto(pathToFileURL(file).href);
    await page.evaluate(()=>Promise.all([...document.images].map(img=>img.decode())));
    await page.screenshot({path:join(folder,name+'.png'),fullPage:true});
  }
  if(!final)await sheet('Baseline',['ready','reload-36','reload-76','third']);
  if(final)await sheet('Final',['ready','reload-36','reload-76','third']);
  await sheet('Poses',['ready','ads','tactical','third']);
  await sheet('Reload',['reload-16','reload-36','reload-68','reload-92']);
  await sheet('Actions',['empty','inspect','melee','frag']);
  await sheet('Weapons',['pistol','smg','shotgun','marksman']);
  if(fire.length) await sheet('Recoil',['fire-1','fire-3','fire-9','fire-24']);
  if(swap.length) await sheet('Swap',['swap-6','swap-15','swap-24','swap-36']);
  if(final) await sheet('Lighting',['ready','reload-68','third'],true);
  const death = resolve(folder,'../death');
  if (existsSync(join(death,'desktop.json'))) {
    const data=file=>JSON.parse(readFileSync(join(death,file+'.json')));
    const a=data('web').samples,b=data('desktop'),ticks=a.map(x=>x.t);
    const error=(key,i)=>Math.hypot(...a[i][key].map((v,j)=>v-b[i][key][j]));
    if(a.length!==b.length||a.some((x,i)=>x.t!==b[i].t)||!b.at(-1).settled) throw Error('Incomplete soldier capture');
    const stats=Object.fromEntries(['pelvis','head','hand','gun'].map(key=>{
      const d=a.map((x,i)=>error(key,i)*1000);
      return [key,{maxMm:Math.max(...d),restMm:d.at(-1),meanMm:d.reduce((a,b)=>a+b,0)/d.length}];
    }));
    console.log('Rifleman',stats,'Grip mismatches',a.filter((x,i)=>x.held!==b[i].held).map(x=>x.t));
    writeFileSync(join(death,'distance.json'),JSON.stringify(stats,null,2));
    if(Object.values(stats).some(v=>v.maxMm>1)||a.some((x,i)=>x.held!==b[i].held||x.settled!==b[i].settled))
      throw Error('Rifleman motion, release or settling diverged');
    const title=header('RIFLEMAN  /  TORSO HIT')+columns('WEB  /  EDGE',renderer);
    const labels={0:'Aim',6:'Hit reaction',21:'Rifle release',30:'Fall',42:'Ground contact',180:'On the ground',750:'Rest'};
    const details='<footer>Cold Harbour &nbsp; / &nbsp; Fixed observer, identical hit and starting pose<a href="../paired/Compare.html">Weapon replay</a><span>60 Hz &nbsp; · &nbsp; 1280 × 720 per camera</span></footer></main>';
    const film=title+'<p id="label"></p>'+pair(0)+
      '<nav><button>Pause</button><input aria-label="Frame" type="range" min="0" max="'+(ticks.length-1)+'" value="0"><code></code></nav>'+details+
      `<script>
      const ticks=${JSON.stringify(ticks)},names=${JSON.stringify(labels)};
      const [a,b]=document.images,seek=document.querySelector('input'),btn=document.querySelector('button');
      const warm=[];for(const t of ticks)for(const src of ['web-','desktop-']){const img=new Image();img.src=src+t+'.png';warm.push(img)}
      let playing=true, i=0,timer;
      function render(){clearTimeout(timer);const t=ticks[i];a.src='web-'+t+'.png';b.src='desktop-'+t+'.png';
        btn.textContent=playing?'Pause':'Play';seek.value=i;
        document.querySelector('code').textContent=(t/60).toFixed(2)+' s';
        document.querySelector('#label').textContent=names[t]||'Rifleman  /  '+(t/60).toFixed(2)+' s';
        if(playing)timer=setTimeout(()=>{i=t>=180?0:i+1;render()},t===0?500:t>=180?950:(ticks[i+1]-t)*1000/60)}
      btn.onclick=()=>{playing=!playing;render()};seek.oninput=()=>{playing=false;i=+seek.value;render()};render()
      </script>`;
    const file=join(death,'Rifleman.html');
    writeFileSync(file,film);
    await page.goto(pathToFileURL(file).href);
    await page.click('button');
    await page.locator('input').fill('10');
    await page.evaluate(()=>Promise.all([...document.images].map(img=>img.decode())));
    if((await page.locator('code').innerText())!=='0.50 s')throw Error('Death replay controls failed');
    const still=join(death,'Frames.html');
    writeFileSync(still,title+[0,6,21,30,750].map(t=>'<p>'+labels[t]+' &nbsp; / &nbsp; '+(t/60).toFixed(2)+' s</p>'+pair(t)).join('')+details);
    await page.goto(pathToFileURL(still).href);
    await page.evaluate(()=>Promise.all([...document.images].map(img=>img.decode())));
    await page.screenshot({path:join(death,'Rifleman.png'),fullPage:true});
  }
  if(existsSync(join(folder,'../GL-Yard.png'))&&existsSync(join(folder,'../Yard.png'))){
    const views=[['Yard','Container yard  /  Afternoon'],['Contact','First wave  /  Afternoon'],['Market','Market  /  Dusk']];
    const file=join(folder,'Graphics.html');
    writeFileSync(file,header('WINDOWS ARM64').replace('SALTWORKS &nbsp; · &nbsp; AFTERNOON','SALTWORKS &nbsp; · &nbsp; NATIVE RENDERERS')+
      columns('OPENGL  /  QUALITY','VULKAN  /  FORWARD+  /  QUALITY +')+
      views.map(([id,title])=>'<p>'+title+'</p><div class="pair"><img src="../GL-'+id+'.png"><img src="../'+id+'.png"></div>').join('')+
      '<footer>Actual release captures at the same scale<span>1440 × 810 per camera</span></footer></main>');
    await page.goto(pathToFileURL(file).href);
    await page.evaluate(()=>Promise.all([...document.images].map(img=>img.decode())));
    await page.screenshot({path:join(folder,'Graphics.png'),fullPage:true});
  }
  await page.goto(pathToFileURL(join(folder,'Compare.html')).href);
  await page.click('button');
  for(const action of ['fire','swap']){
    await page.selectOption('select',action);
    await page.locator('input').fill('2');
    await page.evaluate(()=>Promise.all([...document.images].map(img=>img.decode())));
    if(!await page.locator('.pair img').first().getAttribute('src').then(src=>src.includes(action)))throw Error('Wrong action');
  }
  await page.selectOption('select','pistol');
  await page.evaluate(()=>Promise.all([...document.images].map(img=>img.decode())));
  if(!await page.locator('#label').innerText().then(t=>t.includes('Sidearm'))) throw Error('Gallery did not respond');
} finally { await browser.close(); }
