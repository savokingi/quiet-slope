import { SnowPhysics } from './physics.js';
import { BoardInput } from './input.js';
import { SnowAudio } from './audio.js';

const $ = id => document.getElementById(id);
const scene = $('game'), canvas = $('landscape'), ctx = canvas.getContext('2d', {alpha:false});
const physics = new SnowPhysics({seed:214}), input = new BoardInput(), audio = new SnowAudio();
const mix = (a,b,t) => a+(b-a)*t;
const decay = (speed,dt) => 1-Math.exp(-speed*dt);
const randomAt = n => { const v = Math.sin(n*127.1+311.7)*43758.5453; return v-Math.floor(v); };
const clampValue = (n,a,b) => Math.max(a,Math.min(b,n));
const reduceMotion = matchMedia('(prefers-reduced-motion:reduce)').matches;
const palettes = {
  day: ['#8bf0f8','#bcf2f2','#e5f3e8','#739dac','#437e98','#205c7a','#103f5b','#001e2d','#001b29','#002d42'],
  sunset: ['#927d9b','#efb3b3','#ffd29e','#9b8a9c','#77667e','#544a68','#3a3554','#191a30','#161729','#26233b'],
  night: ['#142b46','#2b4563','#63738a','#50617b','#354d6c','#273f5f','#1c3352','#0b1e35','#081b30','#d9eaf6'],
};
const paletteNumbers = Object.fromEntries(Object.entries(palettes).map(([key,colors])=>[key,colors.map(c=>[1,3,5].map(i=>parseInt(c.slice(i,i+2),16)))]));
const layers = [
  {base:.54,speed:.035,amp:38,spacing:6,minTree:3,maxTree:15,seed:17},
  {base:.61,speed:.10,amp:48,spacing:8,minTree:7,maxTree:30,seed:41},
  {base:.71,speed:.23,amp:57,spacing:13,minTree:18,maxTree:64,seed:73},
  {base:.84,speed:.42,amp:49,spacing:19,minTree:30,maxTree:110,seed:101},
];
const treeTiles = new Map(), particles = [], traces = [];
const trails = [{id:'forest',seed:214,name:'Хвойный лес',unlock:0},{id:'ridge',seed:581,name:'Дальний хребет',unlock:300},{id:'pass',seed:902,name:'Ночной перевал',unlock:700}];
let route=trails[0],frameCount=0,fpsSince=0;
let width=1280,height=720,scale=54,dpr=1,viewY=0,viewX=0,cameraReady=false;
let state='menu',lastTime=0,clock=0,hudClock=0,sky='day',skyCurrent=0,skyWanted=0;
let visualLean=0,visualCrouch=0,landingSquash=0,noticeUntil=0,trickUntil=0;
let helpResumes=false,soundOn=false,firstJump=false,firstLanding=false,deferredInstall=null;
let record={distance:0,score:0};
try { const saved=JSON.parse(localStorage.getItem('quiet-slope-v2-record')||'{}'); record.distance=Number(saved.distance)||0;record.score=Number(saved.score)||0; } catch {}

function saveRecord() {
  const best=physics.distance>record.distance;
  record.distance=Math.max(record.distance,Math.floor(physics.distance));record.score=Math.max(record.score,physics.score);
  try {localStorage.setItem('quiet-slope-v2-record',JSON.stringify(record));} catch {}
  return best;
}
function updateMenu(){
  $('record-note').textContent=`Лучший спуск: ${record.distance.toLocaleString('ru-RU')} м`;
  for(const option of $('trail').options){const trail=trails.find(t=>t.id===option.value);option.disabled=record.distance<trail.unlock;option.textContent=option.disabled?`${trail.name} · после ${trail.unlock} м`:trail.name;}
}
$('trail').addEventListener('change',()=>{route=trails.find(t=>t.id===$('trail').value);physics.reset(route.seed,route.id);treeTiles.clear();cameraReady=false;});
function releaseInput() {
  input.reset();
  for(const button of document.querySelectorAll('[data-action]')) {button.classList.remove('pressed');button.setAttribute('aria-pressed','false');}
}
function setState(next) {
  state=next;scene.dataset.state=next;releaseInput();
  $('menu').hidden=next!=='menu';$('hud').hidden=next==='menu';$('controls').hidden=next!=='playing';
  $('pause').hidden=next!=='playing';$('pause-screen').hidden=next!=='paused';$('crash-screen').hidden=next!=='crashed';
  $('message').hidden=true;$('trick').classList.remove('show');$('air-time').hidden=true;
  audio.active(soundOn&&next==='playing');
}
function notify(text,seconds=4) {$('message').textContent=text;$('message').hidden=false;noticeUntil=clock+seconds;}
function startRide() {
  physics.reset(route.seed,route.id);particles.length=0;traces.length=0;visualLean=0;visualCrouch=0;landingSquash=0;
  firstJump=false;firstLanding=false;cameraReady=false;setState('playing');
  notify('Нажми «Прыжок», чтобы оттолкнуться.',5);updateHud();
  if(soundOn)audio.init();
  if(matchMedia('(pointer:coarse)').matches&&!matchMedia('(display-mode:standalone)').matches) enterFullscreen();
}
function pauseRide(){if(state==='playing'){saveRecord();setState('paused');$('resume').focus();}}
function resumeRide(){if(state==='paused'){setState('playing');lastTime=performance.now();}}
function mainMenu(){saveRecord();physics.reset(route.seed,route.id);particles.length=0;traces.length=0;visualLean=0;visualCrouch=0;cameraReady=false;setState('menu');updateMenu();}
async function enterFullscreen(){
  try {if(!document.fullscreenElement&&scene.requestFullscreen)await scene.requestFullscreen({navigationUI:'hide'});if(document.fullscreenElement&&screen.orientation?.lock)await screen.orientation.lock('landscape');}catch{}
}
$('fullscreen').addEventListener('click',()=>{if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});else enterFullscreen();});
for(const id of ['start','restart','restart-pause'])$(id).addEventListener('click',startRide);
$('pause').addEventListener('click',pauseRide);$('resume').addEventListener('click',resumeRide);
for(const id of ['menu-pause','menu-crash'])$(id).addEventListener('click',mainMenu);
function openHelp(){helpResumes=state==='playing';if(helpResumes)pauseRide();releaseInput();if(!$('help-dialog').open)$('help-dialog').showModal();}
for(const id of ['help','menu-help'])$(id).addEventListener('click',openHelp);
for(const id of ['close-help','help-done'])$(id).addEventListener('click',()=>$('help-dialog').close());
$('help-dialog').addEventListener('close',()=>{if(helpResumes)resumeRide();helpResumes=false;});

const keyActions={KeyA:'left',ArrowLeft:'left',KeyD:'right',ArrowRight:'right',KeyS:'brake',ArrowDown:'brake',Space:'jump'};
for(const button of document.querySelectorAll('[data-action]')){
  button.addEventListener('pointerdown',event=>{
    if(state!=='playing')return;event.preventDefault();button.setPointerCapture(event.pointerId);
    input.press(`pointer:${event.pointerId}`,button.dataset.action);
  });
  for(const name of ['pointerup','pointercancel','lostpointercapture'])button.addEventListener(name,event=>input.release(`pointer:${event.pointerId}`));
  button.addEventListener('contextmenu',event=>event.preventDefault());
  button.addEventListener('keydown',event=>{if(state==='playing'&&['Enter','Space'].includes(event.code)){event.preventDefault();input.press(`button:${button.id}`,button.dataset.action);}});
  button.addEventListener('keyup',event=>{if(['Enter','Space'].includes(event.code))input.release(`button:${button.id}`);});
  button.addEventListener('blur',()=>input.release(`button:${button.id}`));
}
window.addEventListener('keydown',event=>{
  if($('help-dialog').open)return;
  if(event.target.closest('button')&&['Enter','Space'].includes(event.code))return;
  if(keyActions[event.code])event.preventDefault();
  if(!event.repeat&&['Escape','KeyP'].includes(event.code)){if(state==='playing')pauseRide();else if(state==='paused')resumeRide();return;}
  if(!event.repeat&&event.code==='KeyR'&&state!=='menu'){startRide();return;}
  if(!event.repeat&&event.code==='KeyM'){toggleSound();return;}
  if(!event.repeat&&['Enter','Space'].includes(event.code)&&['menu','crashed'].includes(state)){startRide();return;}
  if(state==='playing'&&keyActions[event.code])input.press(`key:${event.code}`,keyActions[event.code]);
});
window.addEventListener('keyup',event=>input.release(`key:${event.code}`));
window.addEventListener('blur',()=>{releaseInput();pauseRide();});
document.addEventListener('visibilitychange',()=>{if(document.hidden){releaseInput();pauseRide();}});
window.addEventListener('pagehide',saveRecord);
function toggleSound(){soundOn=!soundOn;if(soundOn)audio.init();audio.active(soundOn&&state==='playing');$('sound').setAttribute('aria-pressed',String(soundOn));$('sound').setAttribute('aria-label',soundOn?'Выключить звук':'Включить звук');$('sound-waves').setAttribute('d',soundOn?'M15 8c3 2 3 6 0 8m3-11c5 4 5 10 0 14':'m16 9 5 6m0-6-5 6');}
$('sound').addEventListener('click',toggleSound);
for(const button of document.querySelectorAll('[data-sky]'))button.addEventListener('click',()=>{
  sky=button.dataset.sky;skyWanted=['day','sunset','night'].indexOf(sky);
  for(const item of document.querySelectorAll('[data-sky]'))item.setAttribute('aria-pressed',String(item===button));
});

function resize(){
  width=scene.clientWidth;height=scene.clientHeight;dpr=Math.min(devicePixelRatio||1,2);
  canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);
  // The body is 2 metres tall: 88–122 visible pixels, rather than a tiny distant figure.
  scale=clampValue(height*.078,44,61);if(width<height)scale=Math.min(56,scale);
  cameraReady=false;
}
addEventListener('resize',resize);resize();

function getPalette(dt){
  const target=state==='menu'?skyWanted:skyWanted+physics.time/110;
  skyCurrent=mix(skyCurrent,target,decay(state==='menu'?2:1.5,dt));
  const cycle=((skyCurrent%3)+3)%3,index=Math.floor(cycle),fraction=cycle-index;
  const names=['day','sunset','night'],a=paletteNumbers[names[index]],b=paletteNumbers[names[(index+1)%3]];
  const t=fraction*fraction*(3-2*fraction);
  const colors=a.map((c,i)=>`rgb(${c.map((v,j)=>Math.round(mix(v,b[i][j],t))).join(',')})`);
  const night=index===2?1-t:index===1?t:0;
  scene.style.setProperty('--ink',colors[9]);scene.dataset.skyTheme=night>.5?'night':'day';
  return {colors,night};
}
function drawSky(palette){
  const c=palette.colors,gradient=ctx.createLinearGradient(0,0,0,height*.92);
  gradient.addColorStop(0,c[0]);gradient.addColorStop(.6,c[1]);gradient.addColorStop(1,c[2]);ctx.fillStyle=gradient;ctx.fillRect(0,0,width,height);
  if(palette.night>.01){
    ctx.fillStyle='#e3efff';
    for(let i=0;i<55;i++){ctx.globalAlpha=palette.night*(.25+randomAt(i+700)*.6);const r=.6+randomAt(i+11);ctx.fillRect(randomAt(i+23)*width,randomAt(i+81)*height*.56,r,r);}
    ctx.globalAlpha=1;
  }
}
function ridge(x,layer){
  const s=layer.seed;
  const heightFactor=route.id==='pass'?1.25:route.id==='ridge'?1.12:1;
  return heightFactor*(Math.sin(x*.0061+s)*layer.amp+Math.sin(x*.0133+s*2)*layer.amp*.42+Math.sin(x*.028+s)*layer.amp*.15+Math.sin(x*.049+s)*layer.amp*.035);
}
function treePath(path,x,y,h,seed){
  const w=h*(.39+randomAt(seed)*.15);
  path.moveTo(x,y-h);
  const levels=9;
  for(let i=1;i<=levels;i++){
    const t=i/levels,branch=w*t*(.8+randomAt(seed+i)*.35);
    path.lineTo(x+branch*.48,y-h+h*t*.88);
    path.lineTo(x+branch*.18,y-h+h*t*.84);
    path.lineTo(x+branch*.4,y-h+h*t*.91);
  }
  path.lineTo(x+w*.035,y);path.lineTo(x-w*.035,y);
  for(let i=levels;i>=1;i--){
    const t=i/levels,branch=w*t*(.8+randomAt(seed+i+40)*.35);
    path.lineTo(x-branch*.4,y-h+h*t*.91);
    path.lineTo(x-branch*.18,y-h+h*t*.84);
    path.lineTo(x-branch*.48,y-h+h*t*.88);
  }
  path.closePath();
}
function forestTile(index,layerId){
  const key=`${layerId}:${index}`;if(treeTiles.has(key))return treeTiles.get(key);
  const layer=layers[layerId],path=new Path2D(),left=index*1024;
  path.moveTo(-2,720);
  for(let x=-2;x<=1026;x+=4)path.lineTo(x,ridge(left+x,layer));
  path.lineTo(1026,720);path.closePath();
  const first=Math.floor((left-80)/layer.spacing),last=Math.ceil((left+1100)/layer.spacing);
  for(let i=first;i<=last;i++){
    const worldX=i*layer.spacing+randomAt(i+layer.seed)*layer.spacing*.8;
    const h=(layer.minTree+randomAt(i*7+layer.seed)*(layer.maxTree-layer.minTree))*(route.id==='pass'?.7:1);
    treePath(path,worldX-left,ridge(worldX,layer)+3,h,i+layer.seed);
  }
  treeTiles.set(key,path);if(treeTiles.size>28)treeTiles.delete(treeTiles.keys().next().value);
  return path;
}
function drawForests(palette){
  const vertical=height/720;
  for(let l=0;l<layers.length;l++){
    const layer=layers[l],offset=physics.p.x*scale*layer.speed;
    const start=Math.floor(offset/1024),end=Math.floor((offset+width)/1024);
    ctx.fillStyle=palette.colors[l+3];
    for(let tile=start;tile<=end;tile++){
      ctx.save();ctx.translate(tile*1024-offset,height*layer.base);ctx.scale(1,vertical);
      ctx.fill(forestTile(tile,l));ctx.restore();
    }
  }
}
const sx=x=>(x-viewX)*scale,sy=y=>(y-viewY)*scale;
function drawGround(palette){
  const points=[];for(let x=-5;x<=width+6;x+=5)points.push([x,sy(physics.terrain(viewX+x/scale).y)]);
  ctx.fillStyle=palette.colors[7];ctx.beginPath();ctx.moveTo(-5,height+5);for(const [x,y]of points)ctx.lineTo(x,y);ctx.lineTo(width+6,height+5);ctx.closePath();ctx.fill();
  // Snow is a fine irregular contour, not a broad bright stripe through the scene.
  ctx.strokeStyle=palette.colors[2];ctx.globalAlpha=.32;ctx.lineWidth=1.3;ctx.beginPath();
  for(let i=0;i<points.length;i++){const [x,y]=points[i];if(i)ctx.lineTo(x,y);else ctx.moveTo(x,y);}ctx.stroke();ctx.globalAlpha=1;
  const start=Math.floor(viewX*scale/3);
  ctx.strokeStyle=palette.colors[7];ctx.lineWidth=.8;ctx.beginPath();
  for(let i=start;i<start+width/3+3;i++){
    const wx=i*3/scale,x=sx(wx),y=sy(physics.terrain(wx).y),h=randomAt(i+17)*2.6;
    ctx.moveTo(x-1,y+1);ctx.lineTo(x+.4,y-h);ctx.lineTo(x+1.5,y+1);
  }
  ctx.stroke();
  ctx.strokeStyle=palette.colors[2];ctx.lineWidth=1;ctx.lineCap='round';
  for(let i=1;i<traces.length;i++){
    const a=traces[i-1],b=traces[i];if(b.x-a.x>.4)continue;
    ctx.globalAlpha=Math.min(.18,a.life*.06);ctx.beginPath();ctx.moveTo(sx(a.x),sy(a.y)+1);ctx.lineTo(sx(b.x),sy(b.y)+1);ctx.stroke();
  }
  ctx.globalAlpha=1;
}

function limb(points,thickness){
  ctx.lineWidth=thickness;ctx.beginPath();points.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));ctx.stroke();
}
function drawRider(palette){
  const p=physics.p,c=visualCrouch,lean=visualLean;
  const hip=[-.06+lean*.17,-.94+c*.3],shoulder=[hip[0]+.12+lean*.22,hip[1]-.66+c*.12];
  const head=[shoulder[0]+.035,shoulder[1]-.29];
  const rearKnee=[hip[0]-.31-c*.13,-.48+c*.13],frontKnee=[hip[0]+.35+c*.16,-.48+c*.12];
  ctx.save();ctx.translate(sx(p.x),sy(p.y));ctx.rotate(p.angle);ctx.scale(scale,scale);
  ctx.fillStyle=palette.colors[8];ctx.strokeStyle=palette.colors[8];ctx.lineCap='round';ctx.lineJoin='round';
  // Shaped snow trousers and boots: thick articulated silhouettes rather than stick limbs.
  limb([[hip[0]-.09,hip[1]],rearKnee,[-.42,-.15]],.21);
  limb([[hip[0]+.09,hip[1]],frontKnee,[.39,-.14]],.23);
  ctx.beginPath();ctx.roundRect(-.58,-.23,.35,.20,.055);ctx.roundRect(.22,-.22,.39,.19,.055);ctx.fill();
  ctx.beginPath();ctx.ellipse(shoulder[0]-.22,shoulder[1]+.26,.19,.32,-.12,0,Math.PI*2);ctx.fill();
  // The jacket has an asymmetric back, broad shoulders, sleeve and tucked waist.
  ctx.beginPath();ctx.moveTo(shoulder[0]-.13,shoulder[1]-.1);
  ctx.bezierCurveTo(shoulder[0]-.31,shoulder[1]+.04,hip[0]-.25,hip[1]-.09,hip[0]-.22,hip[1]+.04);
  ctx.quadraticCurveTo(hip[0]+.04,hip[1]+.12,hip[0]+.24,hip[1]+.04);
  ctx.lineTo(shoulder[0]+.28,shoulder[1]+.15);ctx.quadraticCurveTo(shoulder[0]+.22,shoulder[1]-.14,shoulder[0]-.13,shoulder[1]-.1);ctx.fill();
  const air=!p.grounded;
  const backHand=[shoulder[0]-.51,shoulder[1]+.22-lean*.18+Number(air)*.12];
  const frontHand=[shoulder[0]+.57,shoulder[1]+.32+lean*.16+Number(air)*.14];
  limb([[shoulder[0]-.12,shoulder[1]+.06],[shoulder[0]-.34,shoulder[1]+.31],backHand],.145);
  limb([[shoulder[0]+.15,shoulder[1]+.08],[shoulder[0]+.34,shoulder[1]+.30],frontHand],.16);
  for(const hand of [backHand,frontHand]){ctx.beginPath();ctx.ellipse(hand[0],hand[1],.095,.075,.2,0,Math.PI*2);ctx.fill();}
  // Helmet brim, nose and neck remain one solid colour, as in the reference.
  limb([[head[0]-.04,head[1]+.12],[shoulder[0]+.03,shoulder[1]+.02]],.16);
  ctx.beginPath();ctx.ellipse(head[0],head[1],.205,.22,-.12,0,Math.PI*2);ctx.fill();
  ctx.beginPath();ctx.moveTo(head[0]-.19,head[1]-.03);ctx.quadraticCurveTo(head[0]-.13,head[1]-.31,head[0]+.14,head[1]-.19);ctx.lineTo(head[0]+.28,head[1]-.07);ctx.lineTo(head[0]+.18,head[1]-.02);ctx.lineTo(head[0]+.23,head[1]+.07);ctx.lineTo(head[0]+.12,head[1]+.15);ctx.lineTo(head[0]-.05,head[1]+.15);ctx.closePath();ctx.fill();
  ctx.lineWidth=.115;ctx.beginPath();ctx.moveTo(-1.12,-.10);ctx.quadraticCurveTo(-1.04,.055,-.85,.055);ctx.lineTo(.86,.055);ctx.quadraticCurveTo(1.08,.05,1.16,-.11);ctx.stroke();
  ctx.restore();
  scene.dataset.riderHeight=String(Math.round((-head[1]+.22)*scale));
}
function snowBurst(count,power=1){
  const p=physics.p;for(let i=0;i<count;i++)particles.push({x:p.x+(Math.random()-.5)*.7,y:p.y+.1,vx:p.vx*.15-(.5+Math.random()*2)*power,vy:-(.4+Math.random()*2.7)*power,life:.25+Math.random()*.65,r:.025+Math.random()*.045});
  if(particles.length>150)particles.splice(0,particles.length-150);
}
function drawSnow(palette,dt){
  ctx.fillStyle=palette.colors[2];
  for(let i=particles.length-1;i>=0;i--){
    const p=particles[i];if(state==='playing'){p.x+=p.vx*dt;p.y+=p.vy*dt;p.vy+=7*dt;p.life-=dt;}
    if(p.life<=0){particles.splice(i,1);continue;}ctx.globalAlpha=Math.min(.65,p.life);ctx.beginPath();ctx.arc(sx(p.x),sy(p.y),p.r*scale,0,Math.PI*2);ctx.fill();
  }
  ctx.globalAlpha=1;
  const snowfall=state==='menu'?0:Math.max(0,Math.sin(physics.time/30-.8));
  if(!reduceMotion&&snowfall>.05){ctx.fillStyle=palette.colors[2];for(let i=0;i<35;i++){ctx.globalAlpha=snowfall*.35;const x=((randomAt(i+71)*width-clock*(6+randomAt(i)*12))%(width+20)+width+20)%(width+20)-10;const y=(randomAt(i+103)*height+clock*(9+randomAt(i+4)*9))%(height+10);ctx.fillRect(x,y,1.5,1.5);}ctx.globalAlpha=1;}
}
function showTrick(text,points){
  $('trick').querySelector('strong').textContent=text;$('trick').querySelector('span').textContent=`+${points}`;
  $('trick').classList.add('show');trickUntil=clock+1.7;$('announcer').textContent=`${text}. ${points} очков.`;
}
function handleEvents(){
  for(const event of physics.events){
    if(event.type==='jump'){snowBurst(12,.7);if(!firstJump){firstJump=true;notify('В полёте удерживай наклон. Отпусти перед посадкой.',4);}}
    if(event.type==='land'){snowBurst(20,1);landingSquash=.4;audio.land();if(firstJump&&!firstLanding){firstLanding=true;notify('Есть! Доска выровнена — можно прыгать снова.',3);}}
    if(event.type==='trick')showTrick(event.text,event.points);
    if(event.type==='crash'){
      const best=saveRecord();$('record-label').textContent=best?'НОВЫЙ РЕКОРД':'ЕЩЁ ОДИН СПУСК';
      $('result-distance').textContent=Math.floor(physics.distance);$('result-score').textContent=physics.score;
      $('crash-reason').textContent='Отпусти наклоны перед посадкой или направь доску вдоль склона.';
      snowBurst(30,1.6);setState('crashed');$('restart').focus();$('announcer').textContent='Падение. Можно начать снова.';
    }
  }
}
function updateHud(){
  $('distance').textContent=Math.floor(physics.distance).toLocaleString('ru-RU');$('score').textContent=physics.score.toLocaleString('ru-RU');$('speed').textContent=`${Math.round(Math.hypot(physics.p.vx,physics.p.vy)*3.6)} км/ч`;
  $('air-time').hidden=physics.p.grounded||state!=='playing';$('air-time').textContent=`${physics.airTime.toFixed(1)} с`;
  scene.dataset.grounded=String(physics.p.grounded);scene.dataset.distance=String(Math.floor(physics.distance));scene.dataset.score=String(physics.score);
  scene.dataset.parallax=layers.map(l=>(physics.p.x*scale*l.speed).toFixed(1)).join(',');
}
function frame(now){
  frameCount++;if(now-fpsSince>1000){scene.dataset.fps=String(Math.round(frameCount*1000/(now-fpsSince)));frameCount=0;fpsSince=now;}
  const dt=Math.min(.05,Math.max(0,(now-lastTime)/1000||.016));lastTime=now;clock+=dt;
  let control={lean:0,brake:false,jump:false};
  if(state==='playing'){
    control=input.snapshot();physics.update(dt,control);handleEvents();
    visualLean=mix(visualLean,control.lean,decay(10,dt));visualCrouch=mix(visualCrouch,Math.max(physics.p.crouch,landingSquash),decay(15,dt));landingSquash*=Math.exp(-10*dt);
    if(physics.p.grounded){
      if(Math.random()<dt*(control.brake?90:28))snowBurst(control.brake?4:1,control.brake?1.1:.45);
      const last=traces.at(-1);if(!last||physics.p.x-last.x>.1)traces.push({x:physics.p.x,y:physics.terrain(physics.p.x).y,life:3});
    }
    for(const t of traces)t.life-=dt;while(traces.length&&traces[0].life<=0)traces.shift();
    for(const button of document.querySelectorAll('[data-action]')){const active=input.active(button.dataset.action);button.classList.toggle('pressed',active);button.setAttribute('aria-pressed',String(active));}
    for(const trail of trails)if(physics.distance>=trail.unlock&&record.distance<trail.unlock){saveRecord();notify(`Открыт маршрут «${trail.name}»`,4);}
    audio.update(physics.p.vx,physics.p.grounded,control.brake);hudClock+=dt;if(hudClock>.1){updateHud();hudClock=0;}
    if(clock>noticeUntil)$('message').hidden=true;
  }
  if(clock>trickUntil)$('trick').classList.remove('show');
  const anchor=state==='menu'?.49:(width<height?.36:.36);
  viewX=physics.p.x-width*anchor/scale;
  const wantedY=physics.p.y-height*(state==='menu'?(width<height?.76:.72):(width<height?.65:.69))/scale;
  if(!cameraReady){viewY=wantedY;cameraReady=true;}else viewY=mix(viewY,wantedY,decay(7,dt));
  const palette=getPalette(dt);ctx.setTransform(dpr,0,0,dpr,0,0);drawSky(palette);drawForests(palette);drawGround(palette);drawRider(palette);drawSnow(palette,dt);
  requestAnimationFrame(frame);
}
window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();deferredInstall=event;$('install').hidden=false;});
$('install').addEventListener('click',async()=>{if(!deferredInstall)return;await deferredInstall.prompt();deferredInstall=null;$('install').hidden=true;});
if('serviceWorker'in navigator&&location.protocol!=='file:'){
  scene.dataset.offlineState='installing';
  navigator.serviceWorker.register('./sw.js').then(()=>navigator.serviceWorker.ready).then(()=>{scene.dataset.offlineReady='true';scene.dataset.offlineState='ready';}).catch(error=>{scene.dataset.offlineState='unavailable';scene.dataset.offlineError=error.message;});
}else scene.dataset.offlineState='unsupported';
setState('menu');updateMenu();requestAnimationFrame(frame);
