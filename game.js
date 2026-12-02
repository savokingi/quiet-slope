import { SnowPhysics,BOARD_GEOMETRY } from './physics.js';
import { BoardInput } from './input.js';
import { SnowAudio } from './audio.js';
import { SnowScene } from './scene.js';
import { bindGameViewport,CanvasRenderBudget } from './viewport.js';
import { RideProgression,RIDER_OUTFITS } from './progression.js';
import { GhostRecorder,validateGhost,sampleGhost,isBetterGhost } from './ghost.js';
import { drawSnowboarder } from './rider.js';
import { makeRiderPose } from './rider-pose.js';
import { GamePlatform } from './platform.js';

function bootQuietSlope(platform){

const $ = id => document.getElementById(id);
const scene = $('game'), canvas = $('landscape'), ctx = canvas.getContext('2d', {alpha:false});
const actionButtons=document.querySelectorAll('[data-action]');
const jumpButton=$('jump'),jumpLabel=$('jump-label'),chargeFill=$('charge-fill');
const message=$('message'),trick=$('trick'),trickName=trick.querySelector('strong');
const scaleValues=new WeakMap();
function setText(node,value){if(node.textContent!==value)node.textContent=value;}
function setHidden(node,value){if(node.hidden!==value)node.hidden=value;}
function setAttribute(node,name,value){if(node.getAttribute(name)!==value)node.setAttribute(name,value);}
function setData(node,name,value){if(node.dataset[name]!==value)node.dataset[name]=value;}
function setScale(node,value){
  if(scaleValues.get(node)===value)return;
  scaleValues.set(node,value);node.style.transform=`scaleX(${value})`;
}
const input = new BoardInput(), audio = new SnowAudio();
const storage=platform.storage;
scene.addEventListener('contextmenu',event=>event.preventDefault());
const mix = (a,b,t) => a+(b-a)*t;
const decay = (speed,dt) => 1-Math.exp(-speed*dt);
const reduceMotion = matchMedia('(prefers-reduced-motion:reduce)').matches;
const renderer = new SnowScene(ctx, {reducedMotion:reduceMotion});
const renderBudget=new CanvasRenderBudget();
const trails = [{id:'forest',seed:214,name:'Хвойный лес',unlock:0},{id:'ridge',seed:581,name:'Дальний хребет',unlock:300},{id:'pass',seed:902,name:'Ночной перевал',unlock:700}];
let route=trails[0],frameCount=0,fpsSince=null;
const menuDrawInterval=1000/30,rideDrawInterval=1000/60;
let needsDraw=true,wasFrozen=false,nextDraw=0,pendingRenderTime=0,lastDraw=null,nextDiagnostics=0;
let pendingRenderScale;
let width=1280,height=720,dpr=1;
let state='menu',lastTime=0,clock=0,hudClock=0,sky='sunset',skyCurrent=1,skyWanted=1;
let noticeUntil=0,trickUntil=0;
let crashRevealAt=0,lastCrashSound=-1;
let adBusy=false,pendingRestart=null,hostResumes=false,platformReadySent=false;
let helpResumes=false,soundOn=false,firstJump=false,firstLanding=false,firstManual=false,firstTakeoff=false,deferredInstall=null,nextChallenge=null;
let installResumes=false;
const appleTouch=/iPhone|iPad|iPod/.test(navigator.userAgent||'')||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
const fullscreenElement=()=>document.fullscreenElement||document.webkitFullscreenElement;
const isAppMode=()=>platform.embedded||navigator.standalone===true||matchMedia('(display-mode:standalone)').matches
  ||matchMedia('(display-mode:fullscreen)').matches&&!fullscreenElement();
const canFullscreen=()=>Boolean((scene.requestFullscreen&&document.fullscreenEnabled!==false)
  ||(scene.webkitRequestFullscreen&&document.webkitFullscreenEnabled!==false));
let rideNumber=0;
let record={distance:0,score:0};
try { const saved=JSON.parse(storage.getItem('quiet-slope-v2-record')||'{}'); record.distance=Number(saved.distance)||0;record.score=Number(saved.score)||0; } catch {}

function readLocal(key,fallback=null){try{const value=storage.getItem(key);return value?JSON.parse(value):fallback;}catch{return fallback;}}
let storageNoticeShown=false;
function writeLocal(key,value){
  try{storage.setItem(key,JSON.stringify(value));return true;}
  catch{if(!storageNoticeShown){storageNoticeShown=true;notify('Не удалось сохранить на устройстве. Изменения действуют в этой сессии.',5);}return false;}
}
const landingRealismKey='quiet-slope-landing-realism';
const physics=new SnowPhysics({seed:214,landingRealism:readLocal(landingRealismKey,true)!==false});
const progression=new RideProgression({...record,...readLocal('quiet-slope-progression-v1',{})});
const ghostRecords={};
const dirtyGhosts=new Set();
for(const trail of trails)ghostRecords[trail.id]=validateGhost(readLocal(`quiet-slope-ghost-v1-${trail.id}`),{profile:trail.id});
let ghostEnabled=readLocal('quiet-slope-ghost-enabled',true)!==false;
let recorder=null,ghostRun=null,rideFinished=true,rideOutfit=progression.equipped,wardrobeResumes=false;
let runUnlocks=[];
function persistProgress(){
  writeLocal('quiet-slope-progression-v1',progression.snapshot);
  for(const profile of dirtyGhosts)if(writeLocal(`quiet-slope-ghost-v1-${profile}`,ghostRecords[profile]))dirtyGhosts.delete(profile);
}
function checkpointGhost(){
  if(!recorder||rideFinished)return;
  const candidate=recorder.finish({distance:physics.distance,score:physics.score});
  if(candidate&&candidate.duration>=.3&&candidate.distance>=1&&candidate.frames.length>=2&&isBetterGhost(candidate,ghostRecords[route.id])){
    ghostRecords[route.id]=candidate;dirtyGhosts.add(route.id);
  }
  if(dirtyGhosts.has(route.id)&&writeLocal(`quiet-slope-ghost-v1-${route.id}`,ghostRecords[route.id]))dirtyGhosts.delete(route.id);
}
function finishRide(){if(rideFinished)return;checkpointGhost();persistProgress();rideFinished=true;}

function updateMissions(){
  const missions=progression.missions,list=$('ride-missions');
  if(list.children.length!==missions.length){
    list.replaceChildren(...missions.map(()=>{
      const row=document.createElement('li'),line=document.createElement('div'),title=document.createElement('span');
      line.className='mission-title';line.append(title,document.createElement('small'));
      const bar=document.createElement('i');bar.setAttribute('aria-hidden','true');bar.append(document.createElement('b'));row.append(line,bar);return row;
    }));
  }
  missions.forEach((mission,index)=>{
    const row=list.children[index];row.classList.toggle('complete',mission.complete);
    setText(row.querySelector('span'),(mission.complete?'✓ ':'')+mission.title);
    setText(row.querySelector('small'),`${Math.floor(mission.progress)}/${mission.goal}${mission.id==='distance'?' м':''}`);
    setScale(row.querySelector('i b'),mission.progress/mission.goal);
  });
  const done=missions.filter(mission=>mission.complete).length;
  setText($('mission-count'),`${done} / 3`);
  setText($('result-missions'),`Задания: ${done} из 3${runUnlocks.length?' · Открыто: '+runUnlocks.join(', '):''}`);
}

function announceProgress(notices){
  if(!notices.length)return;
  persistProgress();updateMissions();
  const unlocked=notices.filter(item=>item.type==='outfit-unlocked');
  for(const item of unlocked)runUnlocks.push(item.outfit.name);
  if(unlocked.length)notify(`Открыто снаряжение: ${unlocked.map(item=>item.outfit.name).join(', ')}. Выбери в меню.`,4);
  else if(state==='playing')notify(`Задание выполнено: ${notices.filter(item=>item.type==='mission-complete').map(item=>item.mission.title).join(' · ')}`,3);
  updateMissions();
}

function ghostFrame(){
  if(!ghostEnabled||!ghostRun||!['playing','paused'].includes(state)||physics.p.falling)return null;
  const frame=sampleGhost(ghostRun,physics.time);if(!frame)return null;
  return {...frame,outfit:RIDER_OUTFITS.some(item=>item.id===ghostRun.outfit)?ghostRun.outfit:'classic',
    opacity:Math.min(1,physics.time/.35,Math.max(0,(ghostRun.duration-physics.time)/.35))};
}

function renderWardrobe(){
  $('wardrobe-progress').textContent=`Выполнено заданий: ${progression.completedCount} · Комплекты: ${RIDER_OUTFITS.filter(item=>progression.isUnlocked(item.id)).length} / ${RIDER_OUTFITS.length}`;
  $('outfit-grid').replaceChildren(...RIDER_OUTFITS.map(outfit=>{
    const unlocked=progression.isUnlocked(outfit.id),selected=outfit.id===progression.equipped;
    const button=document.createElement('button');button.type='button';button.className='outfit-card';button.disabled=!unlocked;
    button.dataset.outfit=outfit.id;button.setAttribute('aria-pressed',String(selected));
    const preview=document.createElement('canvas');preview.className='outfit-preview';preview.setAttribute('aria-hidden','true');preview.width=240;preview.height=178;
    const c=preview.getContext('2d');if(c){c.translate(120,161);c.scale(74,74);drawSnowboarder(c,{outfit:outfit.id,ink:'#14384a',pose:makeRiderPose({boardGeometry:BOARD_GEOMETRY,crouch:.3,speed:8})});}
    const name=document.createElement('strong');name.textContent=outfit.name;
    const description=document.createElement('small');description.textContent=outfit.description;
    const condition=document.createElement('em');condition.textContent=selected?'Надето':unlocked?'Надеть':outfit.requirement;
    button.append(preview,name,description,condition);
    button.addEventListener('click',()=>{
      if(progression.equip(outfit.id)){
        needsDraw=true;
        persistProgress();renderWardrobe();updateMenu();
        $('outfit-grid').querySelector(`[data-outfit="${outfit.id}"]`).focus();
      }
    });
    return button;
  }));
}
function openWardrobe(){if(adBusy||platform.blocked)return;wardrobeResumes=state==='playing';if(wardrobeResumes)pauseRide();releaseInput();renderWardrobe();if(!$('wardrobe-dialog').open)$('wardrobe-dialog').showModal();}
for(const id of ['wardrobe','result-wardrobe'])$(id).addEventListener('click',openWardrobe);
for(const id of ['close-wardrobe','wardrobe-done'])$(id).addEventListener('click',()=>$('wardrobe-dialog').close());
$('wardrobe-dialog').addEventListener('close',()=>{if(wardrobeResumes)resumeRide();wardrobeResumes=false;});
$('ghost-toggle').addEventListener('click',()=>{ghostEnabled=!ghostEnabled;writeLocal('quiet-slope-ghost-enabled',ghostEnabled);updateMenu();});
const realismButtons=[$('realism-menu'),$('realism-pause')];
function updateRealismButtons(){
  const enabled=physics.landingRealism;
  for(const button of realismButtons){
    button.setAttribute('aria-pressed',String(enabled));
    button.textContent=`Реализм · ${enabled?'вкл':'выкл'}`;
  }
}
for(const button of realismButtons)button.addEventListener('click',()=>{
  if((state!=='menu'&&state!=='paused')||button.closest('[hidden]')||adBusy||platform.blocked)return;
  physics.setLandingRealism(!physics.landingRealism);
  updateRealismButtons();
  writeLocal(landingRealismKey,physics.landingRealism);
});
updateRealismButtons();
$('new-slope').addEventListener('click',()=>startRide({fresh:true}));
$('missions-toggle').addEventListener('click',()=>{const open=$('missions-toggle').getAttribute('aria-expanded')!=='true';$('missions-toggle').setAttribute('aria-expanded',String(open));$('ride-missions').hidden=!open;});

function saveRecord() {
  const best=physics.distance>record.distance;
  record.distance=Math.max(record.distance,Math.floor(physics.distance));record.score=Math.max(record.score,physics.score);
  try {storage.setItem('quiet-slope-v2-record',JSON.stringify(record));} catch {}
  return best;
}
function updateMenu(){
  $('record-note').textContent=`Лучший спуск: ${record.distance.toLocaleString('ru-RU')} м`;
  for(const option of $('trail').options){const trail=trails.find(t=>t.id===option.value);option.disabled=record.distance<trail.unlock;option.textContent=option.disabled?`${trail.name} · после ${trail.unlock} м`:trail.name;}
  const best=ghostRecords[route.id];
  $('start').textContent=best?'Повторить спуск':'Ехать';$('new-slope').hidden=!best;
  $('ghost-toggle').setAttribute('aria-pressed',String(ghostEnabled));$('ghost-toggle').textContent=`Призрак · ${ghostEnabled?'вкл':'выкл'}`;
  $('ghost-note').textContent=best?`Трасса рекорда · ${Math.floor(best.distance)} м. «Новый склон» создаёт другую трассу.`:'Первый спуск запишет твоего призрака. Он появится при повторе той же трассы.';
  $('wardrobe').textContent=`Снаряжение · ${RIDER_OUTFITS.find(item=>item.id===progression.equipped).name}`;
  $('progress-note').textContent=`Заданий: ${progression.completedCount} · Комплекты ${RIDER_OUTFITS.filter(item=>progression.isUnlocked(item.id)).length}/4`;
}
function resetLandscape(){renderer.reset();needsDraw=true;}
$('trail').addEventListener('change',()=>{route=trails.find(t=>t.id===$('trail').value);physics.reset(route.seed,route.id);resetLandscape();updateMenu();});
function releaseInput() {
  input.reset(); physics.clearInput();
  for(const button of actionButtons){button.classList.remove('pressed');setAttribute(button,'aria-pressed','false');}
}
function setState(next) {
  needsDraw=true;pendingRenderTime=0;
  state=next;scene.dataset.state=next;releaseInput();
  $('menu').hidden=next!=='menu';$('hud').hidden=next==='menu';$('controls').hidden=next!=='playing';
  $('pause').hidden=next!=='playing';$('pause-screen').hidden=next!=='paused';$('crash-screen').hidden=next!=='crashed';
  $('missions-panel').hidden=next!=='playing';
  message.hidden=true;trick.classList.remove('show');$('air-time').hidden=true;$('balance').hidden=true;
  audio.active(soundOn&&next==='playing');
  platform.setGameplay(next==='playing'&&!physics.p.falling);
}
function notify(text,seconds=4) {setText(message,text);setHidden(message,false);noticeUntil=clock+seconds;}
function startRide(options={}) {
  if(adBusy||platform.blocked)return;
  if(!rideFinished){saveRecord();finishRide();}
  const best=ghostRecords[route.id];
  const supplied=Number.isInteger(options.seed)&&options.seed>=0&&options.seed<=0xffffffff;
  let freshSeed=supplied?options.seed:!options.fresh&&best?best.seed:(Date.now()^Math.imul(++rideNumber,7919)^route.seed)>>>0;
  if(!supplied&&(options.fresh||!best)&&(freshSeed===best?.seed||freshSeed===physics.seed))freshSeed=(freshSeed+0x9e3779b9)>>>0;
  physics.reset(freshSeed,route.id);resetLandscape();
  rideOutfit=progression.equipped;runUnlocks=[];rideFinished=false;
  ghostRun=best?.seed===freshSeed?best:null;
  recorder=new GhostRecorder({seed:freshSeed,profile:route.id,outfit:rideOutfit});recorder.capture(0,physics.p);
  progression.startRide({seed:freshSeed,profile:route.id});updateMissions();
  firstJump=false;firstLanding=false;firstManual=false;firstTakeoff=false;setState('playing');
  notify('Впереди валун: зажми «Олли» и отпусти перед ним.',4);updateHud();
  if(soundOn)audio.init();
  if(matchMedia('(pointer:coarse)').matches&&!isAppMode()&&canFullscreen()) enterFullscreen(false);
  if(platform.embedded)platform.requestFullscreen();
}
function restartRide(){
  if(adBusy||platform.blocked)return;
  if(state==='crashed'&&platform.shouldShowInterstitial()){restartAfterAd();return;}
  startRide({seed:physics.seed});
}
async function restartAfterAd(){
  const seed=physics.seed;adBusy=true;releaseInput();audio.setBlocked(true);$('ad-status').hidden=false;
  try{await platform.showInterstitial();}finally{
    adBusy=false;$('ad-status').hidden=true;audio.setBlocked(platform.blocked);
    if(platform.blocked)pendingRestart=seed;else startRide({seed});
  }
}
function pauseRide(){if(state==='playing'){saveRecord();checkpointGhost();persistProgress();setState('paused');$('resume').focus();}}
function resumeRide(){if(state==='paused'&&!adBusy&&!platform.blocked){setState('playing');lastTime=performance.now();}}
function mainMenu(){if(adBusy)return;saveRecord();finishRide();physics.reset(route.seed,route.id);resetLandscape();setState('menu');updateMenu();}
async function enterFullscreen(manual=true){
  if(isAppMode()){gameViewport.sync();return;}
  if(!canFullscreen()){if(manual)openInstallGuide();return;}
  try {
    if(!fullscreenElement()){
      if(scene.requestFullscreen)await scene.requestFullscreen({navigationUI:'hide'});
      else await scene.webkitRequestFullscreen();
    }
    if(fullscreenElement()&&screen.orientation?.lock){try{await screen.orientation.lock('landscape');}catch{}}
    gameViewport.sync();
  }catch{if(manual){if(appleTouch)openInstallGuide();else notify('Полный экран недоступен. Попробуй установить игру через меню браузера.',5);}}
}
$('fullscreen').addEventListener('click',()=>{
  if(fullscreenElement()){
    const exit=document.exitFullscreen||document.webkitExitFullscreen;
    if(exit)Promise.resolve(exit.call(document)).catch(()=>{});
  }
  else enterFullscreen();
});
$('start').addEventListener('click',()=>startRide());
for(const id of ['restart','restart-pause'])$(id).addEventListener('click',restartRide);
$('pause').addEventListener('click',pauseRide);$('resume').addEventListener('click',resumeRide);
for(const id of ['menu-pause','menu-crash'])$(id).addEventListener('click',mainMenu);
function openHelp(){helpResumes=state==='playing';if(helpResumes)pauseRide();releaseInput();if(!$('help-dialog').open)$('help-dialog').showModal();}
for(const id of ['help','menu-help'])$(id).addEventListener('click',openHelp);
for(const id of ['close-help','help-done'])$(id).addEventListener('click',()=>$('help-dialog').close());
$('help-dialog').addEventListener('close',()=>{if(helpResumes)resumeRide();helpResumes=false;});

const keyActions={KeyA:'left',ArrowLeft:'left',KeyD:'right',ArrowRight:'right',KeyS:'brake',ArrowDown:'brake',Space:'jump',KeyG:'grind'};
for(const button of actionButtons){
  button.addEventListener('pointerdown',event=>{
    if(state!=='playing'||physics.p.falling||adBusy||platform.blocked)return;event.preventDefault();button.setPointerCapture(event.pointerId);
    input.press(`pointer:${event.pointerId}`,button.dataset.action);
  });
  for(const name of ['pointerup','pointercancel','lostpointercapture'])button.addEventListener(name,event=>input.release(`pointer:${event.pointerId}`));
  button.addEventListener('contextmenu',event=>event.preventDefault());
  button.addEventListener('keydown',event=>{if(state==='playing'&&!adBusy&&!platform.blocked&&!event.repeat&&['Enter','Space'].includes(event.code)){event.preventDefault();input.press(`button:${button.id}`,button.dataset.action);}});
  button.addEventListener('keyup',event=>{if(['Enter','Space'].includes(event.code))input.release(`button:${button.id}`);});
  button.addEventListener('blur',()=>input.release(`button:${button.id}`));
}
window.addEventListener('keydown',event=>{
  if(adBusy||platform.blocked)return;
  if($('help-dialog').open||$('install-dialog').open||$('wardrobe-dialog').open)return;
  if(event.target.closest('button')&&['Enter','Space'].includes(event.code))return;
  if(keyActions[event.code])event.preventDefault();
  if(!event.repeat&&['Escape','KeyP'].includes(event.code)){if(state==='playing')pauseRide();else if(state==='paused')resumeRide();return;}
  if(!event.repeat&&event.code==='KeyR'&&state!=='menu'){restartRide();return;}
  if(!event.repeat&&event.code==='KeyM'){toggleSound();return;}
  if(!event.repeat&&['Enter','Space'].includes(event.code)&&['menu','crashed'].includes(state)){if(state==='crashed')restartRide();else startRide();return;}
  if(state==='playing'&&!physics.p.falling&&!event.repeat&&keyActions[event.code])input.press(`key:${event.code}`,keyActions[event.code]);
});
window.addEventListener('keyup',event=>input.release(`key:${event.code}`));
window.addEventListener('blur',()=>{releaseInput();platform.setSuspended('focus',true);});
window.addEventListener('focus',()=>{if(!document.hidden)platform.setSuspended('focus',false);});
document.addEventListener('visibilitychange',()=>{
  platform.setSuspended('visibility',Boolean(document.hidden));
  if(!document.hidden)platform.setSuspended('focus',false);
});
window.addEventListener('pagehide',()=>{saveRecord();checkpointGhost();persistProgress();});
function toggleSound(){soundOn=!soundOn;if(soundOn)audio.init();audio.active(soundOn&&state==='playing');$('sound').setAttribute('aria-pressed',String(soundOn));$('sound').setAttribute('aria-label',soundOn?'Выключить звук':'Включить звук');$('sound-waves').setAttribute('d',soundOn?'M15 8c3 2 3 6 0 8m3-11c5 4 5 10 0 14':'m16 9 5 6m0-6-5 6');}
$('sound').addEventListener('click',toggleSound);
for(const button of document.querySelectorAll('[data-sky]'))button.addEventListener('click',()=>{
  sky=button.dataset.sky;skyWanted=['day','sunset','night'].indexOf(sky);
  for(const item of document.querySelectorAll('[data-sky]'))item.setAttribute('aria-pressed',String(item===button));
});

function resize(size){
  if(width===size.width&&height===size.height&&dpr===size.dpr
    &&canvas.width===Math.round(size.width*size.dpr)&&canvas.height===Math.round(size.height*size.dpr))return;
  width=size.width;height=size.height;dpr=size.dpr;
  canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);
  renderer.resize(width,height,dpr);needsDraw=true;
}
const gameViewport=bindGameViewport(scene,{onResize:resize});

function getSkyValue(dt){
  if(state==='paused')return skyCurrent;
  const target=state==='menu'?skyWanted:skyWanted+physics.time/110;
  skyCurrent=mix(skyCurrent,target,decay(state==='menu'?2:1.5,dt));
  return skyCurrent;
}

function showTrick(award,pending=false){
  const {text,items=[],base,multiplier=1,quality}=award;
  const points=pending?award.total:award.points;
  const qualityText=quality==='clean'?'ЧИСТО +25%':quality==='hard'?'ЖЁСТКО −25%':'ЗАСЧИТАНО';
  setText($('trick-status'),pending?(physics.p.grinding?'ГРИНД · ДО СОСКОКА':physics.p.grounded?'МАНУАЛ · ЛОВИ БАЛАНС':'ДО ПОСАДКИ'):`${qualityText} · ×${multiplier}`);
  setText(trickName,text);setText($('trick-points'),`+${Math.round(points)}`);
  setText($('trick-details'),items.length>1?items.map(item=>`${item.label}: ${item.points}`).join(' · '):`${Math.round(base)} × ${multiplier}`);
  setData(trick,'pending',String(pending));trick.classList.toggle('pending',pending);
  if(!trick.classList.contains('show'))trick.classList.add('show');
  trickUntil=clock+(pending ? .22 : 2.4);
  if(!pending)$('announcer').textContent=`${text}. ${points} очков. Множитель ${multiplier}.`;
}
function handleEvents(){
  for(const event of physics.events){
    renderer.onEvent(event,physics);
    if(event.type==='jump'){if(!firstJump){firstJump=true;notify('Вращение гасится встречным наклоном. В воздухе «Олли» — грэб.',4);}}
    if(event.type==='takeoff'&&!firstTakeoff){firstTakeoff=true;notify('Вылет! Гаси вращение встречным наклоном и готовь доску к посадке.',4);}
    if(event.type==='impact')audio.land();
    if(event.type==='grind-start')notify('Бордслайд! Лови баланс ←/→. Отпусти «Гринд» для соскока.',3);
    if(event.type==='platform-land')notify('На бревне. «Гринд» — разворот поперёк, «Олли» — прыжок.',3);
    if(event.type==='land'){audio.land();if(firstJump&&!firstLanding){firstLanding=true;notify('Приземление! Следи за следующим препятствием.',3);}}
    if(event.type==='trick')showTrick(event);
    if(event.type==='edge-catch'){
      releaseInput();$('controls').hidden=true;$('air-time').hidden=true;$('trick').classList.remove('show');
      notify(event.cause==='powder-catch'?'Нос зарылся! Доску остановил пухляк.':event.cause==='tail-catch'?'Жёстко на хвост! Райдер потерял опору.':'Передний кант! Доску поймало в снегу.',1.4);
    }
    if((event.type==='body-impact'||event.type==='board-impact')&&soundOn&&event.impact>2&&clock-lastCrashSound>.18){audio.crash(event.impact);lastCrashSound=clock;}
    if(event.type==='crash'){
      const best=saveRecord();finishRide();updateMissions();$('record-label').textContent=best?'НОВЫЙ РЕКОРД':'ЕЩЁ ОДИН СПУСК';
      $('result-distance').textContent=Math.floor(physics.distance);$('result-score').textContent=physics.score;
      const bodyNames={head:'Голова',torso:'Корпус',hood:'Плечо',backpack:'Спина',leg:'Нога',knee:'Колено',arm:'Рука',elbow:'Локоть',hand:'Кисть'};
      $('crash-reason').textContent=event.cause==='powder-catch'?'Нос глубоко зарылся в пухляке — доску остановило, райдер полетел вперёд.'
        :event.cause==='tail-catch'?'Хвост доски принял сильный удар — райдер потерял опору.'
        :event.cause==='edge-catch'?'Передний кант зацепился за снег — райдера выбросило вперёд.'
        :`${event.obstacle?`Удар о препятствие «${event.obstacle}»`:'Касание снега'}: ${(bodyNames[event.bodyPart]||'тело райдера').toLowerCase()}.`;
      if(soundOn&&clock-lastCrashSound>.18){audio.crash(event.impact);lastCrashSound=clock;}
      setState('crashed');crashRevealAt=clock+1.2;$('crash-screen').hidden=true;
      $('restart').textContent=platform.shouldShowInterstitial()?'Ехать снова · реклама':'Ехать снова';
      $('surface-state').textContent='Падение';
      if(event.cause==='edge-catch')notify('Зацеп переднего канта',1.2);
      if(event.cause==='tail-catch')notify('Жёсткая посадка на хвост',1.2);
      if(event.cause==='powder-catch')notify('Зарылся в пухляке',1.2);
      $('announcer').textContent='Падение. Можно начать снова.';
    }
  }
}
function updateHud(){
  const motion=physics.massMotion();
  const distanceWhole=Math.floor(physics.distance);
  setText($('distance'),distanceWhole.toLocaleString('ru-RU'));
  setText($('score'),physics.score.toLocaleString('ru-RU'));
  setText($('speed'),`${Math.round(Math.hypot(motion.vx,motion.vy)*3.6)} км/ч`);
  setText($('air-time'),`${physics.airTime.toFixed(1)} с`);
  setText($('section-name'),`${physics.terrain(physics.p.x+4).label} · ${physics.p.snow.label}`);
  setText($('surface-state'),physics.p.crashed?'Падение':physics.p.falling?'Срыв с доски':physics.p.snowPlough>.35?'Глубоко зарылся · разгрузи ←':physics.p.noseSink>.07?'Нос зарывается · разгрузи ←':physics.p.edgeSlip>.2?'Срыв канта · отпусти тормоз':physics.p.springLoad>.45?'Опора загружена · отпускай олли':physics.p.snowSink>.045?'Пухляк · держи нос свободным':'');
  const ghost=ghostRun&&ghostEnabled?sampleGhost(ghostRun,physics.time):null;
  setHidden($('ghost-status'),!ghostRun||!ghostEnabled);
  if(ghost){const gap=Math.round(ghost.x-physics.p.x);setText($('ghost-status'),Math.abs(gap)<2?'Призрак рядом':gap>0?`Призрак впереди · ${gap} м`:`Ты впереди · ${-gap} м`);}
  else if(ghostRun)setText($('ghost-status'),physics.distance>=ghostRun.distance?'Рекорд пройден':`Рекордная отметка · ${Math.floor(ghostRun.distance)} м`);
  updateMissions();
  nextChallenge=physics.hazardsEnabled&&!physics.p.falling?physics.obstacles.ahead(physics.p.x-.9,22):null;
  setHidden($('challenge'),!nextChallenge);
  setHidden($('air-time'),Boolean(nextChallenge)||physics.p.grounded||physics.p.onObstacle||physics.p.falling||state!=='playing');
  if(nextChallenge){
    const distance=Math.max(0,nextChallenge.left-physics.p.x);
    const log=nextChallenge.kind==='log';
    setText($('challenge-name'),`${nextChallenge.label} · ${log?'по желанию · ':''}${distance<1?'рядом':`${Math.ceil(distance)} м`}`);
    setText($('challenge-action'),physics.p.grinding?'Отпусти «Гринд» для соскока':physics.p.onObstacle?'«Гринд» — разворот · «Олли» — соскок':log?'Проедь мимо или прыгни на верх':distance<motion.vx*.6&&physics.jumpCharge>.5?'Отпускай «Олли»!':!physics.p.grounded?'На верх: зажми «Гринд»':'Перепрыгни или зайди на гринд');
    setData($('challenge'),'urgent',String(!log&&distance<Math.max(3,motion.vx*.75)));
  }
  const grinding=physics.p.grinding;
  const ploughing=physics.p.grounded&&physics.p.snowPlough>.05;
  const risk=grinding?Math.min(1,Math.abs(physics.p.grindBalance)/.8):ploughing?physics.p.snowPlough:physics.p.balanceRisk;
  const balancing=state==='playing'&&!physics.p.falling&&(grinding||ploughing||physics.p.grounded&&Boolean(physics.p.balancePivot));
  const balance=$('balance');
  setHidden(balance,!balancing);
  setData(balance,'danger',String(risk>.7));
  setAttribute(balance,'aria-valuenow',String(Math.round(risk*100)));
  setScale($('balance-fill'),risk);
  setText($('balance-label'),grinding?(risk>.45?(physics.p.grindBalance<0?'Баланс гринда — жми →':'Баланс гринда — жми ←'):'Гринд · держи баланс ←/→'):ploughing?(risk>.65?'Нос вязнет — жми ←':'Пухляк · разгрузи нос ←'):risk>.7?(physics.p.balancePivot<0?'Слишком назад — жми →':'Клюёшь носом — жми ←'):'Баланс · короткие нажатия');
  const chain=physics.tricks.chainState,preview=physics.tricks.preview;
  setHidden($('chain'),!chain.count);setData(scene,'chainActive',String(Boolean(chain.count)));
  setText($('chain-multiplier'),`×${chain.multiplier}`);setText($('chain-label'),`Серия · ${chain.count}`);
  setScale($('chain-progress'),Math.max(0,chain.remaining/2.4));
  if(preview?.pending&&state==='playing')showTrick(preview,true);
  setData(scene,'grounded',String(physics.p.grounded));setData(scene,'distance',String(distanceWhole));setData(scene,'score',String(physics.score));
}
function frame(now){
  const rafGap=now-lastTime;
  const dt=Math.min(.05,Math.max(0,rafGap/1000||.016));lastTime=now;
  const frozen=state==='paused'||platform.blocked||adBusy;
  if(pendingRenderScale!==undefined&&!frozen&&!document.hidden){
    // Resizing clears the Canvas, so apply the change before drawing the next frame.
    gameViewport.setRenderScale(pendingRenderScale);
    pendingRenderScale=undefined;
  }
  if(!frozen)clock+=dt;
  let control={lean:0,brake:false,jump:false};
  if(state==='playing'&&!frozen){
    platform.tick(dt);
    control=input.snapshot();physics.update(dt,control);recorder?.capture(physics.time,physics.p);
    const progressNotices=progression.update({distance:physics.distance,score:physics.score,events:physics.events,chain:physics.tricks.chainState});
    handleEvents();announceProgress(progressNotices);
    if(physics.p.falling)setHidden($('controls'),true);
    if(state==='playing'&&!firstManual&&physics.p.balancePivot===-1){firstManual=true;notify('Не держи ← постоянно. Лови баланс короткими нажатиями →.',4);}
    setScale(chargeFill,physics.jumpCharge);
    const grabMode=!physics.p.grounded&&!physics.p.onObstacle&&!control.grind&&physics.airTime>.1;
    const holdForChallenge=nextChallenge&&nextChallenge.left-physics.p.x>physics.p.vx*.6;
    setText(jumpLabel,grabMode?'Грэб':physics.jumpCharge>.05?(holdForChallenge?'Держи':'Отпусти'):'Олли');
    setAttribute(jumpButton,'aria-label',grabMode?'Удерживать: захват доски':'Удерживать: присесть. Отпустить: олли');
    jumpButton.classList.toggle('grabbing',grabMode&&control.jump);
    for(const button of actionButtons){
      const active=input.active(button.dataset.action);
      button.classList.toggle('pressed',active);setAttribute(button,'aria-pressed',String(active));
    }
    for(const trail of trails)if(physics.distance>=trail.unlock&&record.distance<trail.unlock){saveRecord();notify(`Открыт маршрут «${trail.name}»`,4);}
    audio.update(physics.massMotion().vx,physics.p.grounded||physics.p.onObstacle,control.brake,physics.p.grinding);hudClock+=dt;if(hudClock>.1){updateHud();hudClock=0;}
  }else if(state==='crashed'&&!frozen){
    physics.updateCrash(dt);handleEvents();
    if(clock>=crashRevealAt&&$('crash-screen').hidden){$('crash-screen').hidden=false;$('restart').focus();}
  }
  if(clock>noticeUntil&&!message.hidden)message.hidden=true;
  if(clock>trickUntil&&trick.classList.contains('show'))trick.classList.remove('show');
  platform.setGameplay(state==='playing'&&!physics.p.falling);
  const menu=state==='menu';
  const skyValue=frozen?skyCurrent:getSkyValue(dt);
  const forceDraw=needsDraw||frozen!==wasFrozen;
  wasFrozen=frozen;
  const drawInterval=menu?menuDrawInterval:rideDrawInterval;
  let renderMs,renderGapMs;
  // Accumulate visual time across skipped draws; simulation and input run above on every RAF.
  if(!frozen)pendingRenderTime+=dt;
  if(forceDraw||!frozen&&now+1>=nextDraw){
    const renderStart=performance.now();
    const shot=renderer.draw({physics,state,dt:frozen?0:pendingRenderTime,clock,skyValue,control,route:route.id,
      outfit:menu?progression.equipped:rideOutfit,ghost:ghostFrame()});
    renderMs=performance.now()-renderStart;
    renderGapMs=lastDraw===null?undefined:now-lastDraw;
    lastDraw=now;
    needsDraw=false;
    pendingRenderTime=0;
    nextDraw=forceDraw?now+drawInterval:Math.max(now+1,nextDraw+drawInterval);
    if(forceDraw||now>=nextDiagnostics){
      nextDiagnostics=now+250;
      setData(scene,'riderHeight',String(shot.riderHeight));
      setData(scene,'parallax',shot.offsets.join(','));
    }
    if(scene.style.getPropertyValue('--ink')!==shot.ink)scene.style.setProperty('--ink',shot.ink);
    setData(scene,'skyTheme',shot.night>.5?'night':'day');
    frameCount++;
    if(!platformReadySent){platformReadySent=true;$('host-loading').hidden=true;platform.ready();}
  }
  if(forceDraw)renderBudget.reset();
  else if(!frozen&&!document.hidden)
    pendingRenderScale=renderBudget.observe({rafMs:rafGap,renderMs,renderGapMs,drawInterval});
  if(fpsSince===null)fpsSince=now;
  if(now-fpsSince>=1000){
    setData(scene,'fps',String(Math.round(frameCount*1000/(now-fpsSince))));
    frameCount=0;fpsSince=now;
  }
  requestAnimationFrame(frame);
}
function updateDisplayControls(){
  const app=isAppMode();scene.dataset.displayMode=app?'app':fullscreenElement()?'fullscreen':'browser';
  $('install').hidden=app||(!appleTouch&&!deferredInstall);
  $('install').textContent=appleTouch?'На весь экран на iPhone':'Установить на телефон';
  $('install-note').hidden=!appleTouch||app;
  $('fullscreen').hidden=app;
  $('fullscreen').setAttribute('aria-label',appleTouch&&!canFullscreen()?'Как открыть на весь экран':'Полный экран');
}
function openInstallGuide(){
  if($('install-dialog').open)return;
  installResumes=state==='playing';if(installResumes)pauseRide();releaseInput();
  $('install-title').textContent=appleTouch?'Без панелей Safari':'Установить игру';
  $('install-description').textContent=appleTouch
    ?'На iPhone игра открывается без панелей браузера при запуске с иконки на главном экране.'
    :'Установленная игра запускается в отдельном окне и может работать без интернета после первой загрузки.';
  const steps=appleTouch?[
    'Открой эту страницу в Safari и нажми «Поделиться» в меню браузера.',
    'Выбери «На экран Домой». Если есть переключатель запуска как веб-приложения, оставь его включённым.',
    'Нажми «Добавить», затем открой Snowboard Xtreme с новой иконки.',
    'Для широкого обзора поверни iPhone горизонтально.'
  ]:['Открой меню браузера.','Выбери «Установить приложение» или «Добавить на главный экран».','Запускай игру с созданной иконки.'];
  $('install-steps').replaceChildren(...steps.map(text=>{const item=document.createElement('li');item.textContent=text;return item;}));
  if(!$('install-dialog').open)$('install-dialog').showModal();
}
for(const id of ['close-install','install-done'])$(id).addEventListener('click',()=>$('install-dialog').close());
$('install-dialog').addEventListener('close',()=>{if(installResumes)resumeRide();installResumes=false;});
$('install').addEventListener('click',async()=>{
  if(!deferredInstall){openInstallGuide();return;}
  try{await deferredInstall.prompt();await deferredInstall.userChoice;}catch{}
  deferredInstall=null;updateDisplayControls();
});
window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();deferredInstall=event;updateDisplayControls();});
window.addEventListener('appinstalled',()=>{deferredInstall=null;updateDisplayControls();});
window.addEventListener('pageshow',()=>{updateDisplayControls();gameViewport.sync();});
for(const event of ['fullscreenchange','webkitfullscreenchange'])document.addEventListener(event,updateDisplayControls);
for(const mode of ['standalone','fullscreen'])matchMedia(`(display-mode:${mode})`).addEventListener?.('change',updateDisplayControls);
updateDisplayControls();
platform.onSuspension(blocked=>{
  audio.setBlocked(blocked||adBusy);
  if(blocked){
    hostResumes=platform.mode==='yandex'&&state==='playing';releaseInput();pauseRide();
  }else{
    if(pendingRestart!==null){const seed=pendingRestart;pendingRestart=null;startRide({seed});}
    else if(hostResumes)resumeRide();
    hostResumes=false;lastTime=performance.now();
  }
});
window.addEventListener('quiet-slope-back',event=>{
  for(const id of ['wardrobe-dialog','help-dialog','install-dialog'])if($(id).open){event.preventDefault();$(id).close();return;}
  if(state==='playing'){event.preventDefault();pauseRide();}
});
if(document.hidden)platform.setSuspended('visibility',true);
if(!platform.embedded&&'serviceWorker'in navigator&&location.protocol!=='file:'){
  scene.dataset.offlineState='installing';
  navigator.serviceWorker.register('./sw.js').then(()=>navigator.serviceWorker.ready).then(()=>{scene.dataset.offlineReady='true';scene.dataset.offlineState='ready';}).catch(error=>{scene.dataset.offlineState='unavailable';scene.dataset.offlineError=error.message;});
}else scene.dataset.offlineState='unsupported';
setState('menu');updateMenu();requestAnimationFrame(frame);
}

const gamePlatform=new GamePlatform();
if(gamePlatform.mode==='yandex'){
  const loading=document.getElementById('host-loading'),retry=document.getElementById('host-retry');
  loading.hidden=false;
  const initialize=()=>{
    retry.hidden=true;document.getElementById('host-loading-text').textContent='Загружаем склон…';
    gamePlatform.initialize().then(()=>bootQuietSlope(gamePlatform)).catch(()=>{
      document.getElementById('host-loading-text').textContent='Не удалось подключиться к Яндекс Играм. Проверь соединение и повтори.';retry.hidden=false;
    });
  };
  retry.addEventListener('click',initialize);initialize();
}else bootQuietSlope(gamePlatform);
