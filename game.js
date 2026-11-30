import { SnowPhysics } from './physics.js';
import { BoardInput } from './input.js';
import { SnowAudio } from './audio.js';
import { SnowScene } from './scene.js';
import { bindGameViewport } from './viewport.js';

const $ = id => document.getElementById(id);
const scene = $('game'), canvas = $('landscape'), ctx = canvas.getContext('2d', {alpha:false});
const physics = new SnowPhysics({seed:214}), input = new BoardInput(), audio = new SnowAudio();
const mix = (a,b,t) => a+(b-a)*t;
const decay = (speed,dt) => 1-Math.exp(-speed*dt);
const reduceMotion = matchMedia('(prefers-reduced-motion:reduce)').matches;
const renderer = new SnowScene(ctx, {reducedMotion:reduceMotion});
const trails = [{id:'forest',seed:214,name:'Хвойный лес',unlock:0},{id:'ridge',seed:581,name:'Дальний хребет',unlock:300},{id:'pass',seed:902,name:'Ночной перевал',unlock:700}];
let route=trails[0],frameCount=0,fpsSince=0;
let width=1280,height=720,dpr=1;
let state='menu',lastTime=0,clock=0,hudClock=0,sky='sunset',skyCurrent=1,skyWanted=1;
let noticeUntil=0,trickUntil=0;
let crashRevealAt=0,lastCrashSound=-1;
let helpResumes=false,soundOn=false,firstJump=false,firstLanding=false,firstManual=false,firstTakeoff=false,deferredInstall=null,nextChallenge=null;
let installResumes=false;
const appleTouch=/iPhone|iPad|iPod/.test(navigator.userAgent||'')||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
const fullscreenElement=()=>document.fullscreenElement||document.webkitFullscreenElement;
const isAppMode=()=>navigator.standalone===true||matchMedia('(display-mode:standalone)').matches
  ||matchMedia('(display-mode:fullscreen)').matches&&!fullscreenElement();
const canFullscreen=()=>Boolean((scene.requestFullscreen&&document.fullscreenEnabled!==false)
  ||(scene.webkitRequestFullscreen&&document.webkitFullscreenEnabled!==false));
let rideNumber=0;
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
$('trail').addEventListener('change',()=>{route=trails.find(t=>t.id===$('trail').value);physics.reset(route.seed,route.id);renderer.reset();});
function releaseInput() {
  input.reset(); physics.clearInput();
  for(const button of document.querySelectorAll('[data-action]')) {button.classList.remove('pressed');button.setAttribute('aria-pressed','false');}
}
function setState(next) {
  state=next;scene.dataset.state=next;releaseInput();
  $('menu').hidden=next!=='menu';$('hud').hidden=next==='menu';$('controls').hidden=next!=='playing';
  $('pause').hidden=next!=='playing';$('pause-screen').hidden=next!=='paused';$('crash-screen').hidden=next!=='crashed';
  $('message').hidden=true;$('trick').classList.remove('show');$('air-time').hidden=true;$('balance').hidden=true;
  audio.active(soundOn&&next==='playing');
}
function notify(text,seconds=4) {$('message').textContent=text;$('message').hidden=false;noticeUntil=clock+seconds;}
function startRide() {
  const freshSeed=(Date.now()^Math.imul(++rideNumber,7919)^route.seed)>>>0;
  physics.reset(freshSeed,route.id);renderer.reset();
  firstJump=false;firstLanding=false;firstManual=false;firstTakeoff=false;setState('playing');
  notify('Впереди валун: зажми «Олли» и отпусти перед ним.',4);updateHud();
  if(soundOn)audio.init();
  if(matchMedia('(pointer:coarse)').matches&&!isAppMode()&&canFullscreen()) enterFullscreen(false);
}
function pauseRide(){if(state==='playing'){saveRecord();setState('paused');$('resume').focus();}}
function resumeRide(){if(state==='paused'){setState('playing');lastTime=performance.now();}}
function mainMenu(){saveRecord();physics.reset(route.seed,route.id);renderer.reset();setState('menu');updateMenu();}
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
for(const id of ['start','restart','restart-pause'])$(id).addEventListener('click',startRide);
$('pause').addEventListener('click',pauseRide);$('resume').addEventListener('click',resumeRide);
for(const id of ['menu-pause','menu-crash'])$(id).addEventListener('click',mainMenu);
function openHelp(){helpResumes=state==='playing';if(helpResumes)pauseRide();releaseInput();if(!$('help-dialog').open)$('help-dialog').showModal();}
for(const id of ['help','menu-help'])$(id).addEventListener('click',openHelp);
for(const id of ['close-help','help-done'])$(id).addEventListener('click',()=>$('help-dialog').close());
$('help-dialog').addEventListener('close',()=>{if(helpResumes)resumeRide();helpResumes=false;});

const keyActions={KeyA:'left',ArrowLeft:'left',KeyD:'right',ArrowRight:'right',KeyS:'brake',ArrowDown:'brake',Space:'jump',KeyG:'grind'};
for(const button of document.querySelectorAll('[data-action]')){
  button.addEventListener('pointerdown',event=>{
    if(state!=='playing'||physics.p.falling)return;event.preventDefault();button.setPointerCapture(event.pointerId);
    input.press(`pointer:${event.pointerId}`,button.dataset.action);
  });
  for(const name of ['pointerup','pointercancel','lostpointercapture'])button.addEventListener(name,event=>input.release(`pointer:${event.pointerId}`));
  button.addEventListener('contextmenu',event=>event.preventDefault());
  button.addEventListener('keydown',event=>{if(state==='playing'&&!event.repeat&&['Enter','Space'].includes(event.code)){event.preventDefault();input.press(`button:${button.id}`,button.dataset.action);}});
  button.addEventListener('keyup',event=>{if(['Enter','Space'].includes(event.code))input.release(`button:${button.id}`);});
  button.addEventListener('blur',()=>input.release(`button:${button.id}`));
}
window.addEventListener('keydown',event=>{
  if($('help-dialog').open||$('install-dialog').open)return;
  if(event.target.closest('button')&&['Enter','Space'].includes(event.code))return;
  if(keyActions[event.code])event.preventDefault();
  if(!event.repeat&&['Escape','KeyP'].includes(event.code)){if(state==='playing')pauseRide();else if(state==='paused')resumeRide();return;}
  if(!event.repeat&&event.code==='KeyR'&&state!=='menu'){startRide();return;}
  if(!event.repeat&&event.code==='KeyM'){toggleSound();return;}
  if(!event.repeat&&['Enter','Space'].includes(event.code)&&['menu','crashed'].includes(state)){startRide();return;}
  if(state==='playing'&&!physics.p.falling&&!event.repeat&&keyActions[event.code])input.press(`key:${event.code}`,keyActions[event.code]);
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

function resize(size){
  if(width===size.width&&height===size.height&&dpr===size.dpr
    &&canvas.width===Math.round(size.width*size.dpr)&&canvas.height===Math.round(size.height*size.dpr))return;
  width=size.width;height=size.height;dpr=size.dpr;
  canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);
  renderer.resize(width,height,dpr);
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
  $('trick-status').textContent=pending?(physics.p.grinding?'ГРИНД · ДО СОСКОКА':physics.p.grounded?'МАНУАЛ · ЛОВИ БАЛАНС':'ДО ПОСАДКИ'):`${qualityText} · ×${multiplier}`;
  $('trick').querySelector('strong').textContent=text;$('trick-points').textContent=`+${Math.round(points)}`;
  $('trick-details').textContent=items.length>1?items.map(item=>`${item.label}: ${item.points}`).join(' · '):`${Math.round(base)} × ${multiplier}`;
  $('trick').dataset.pending=String(pending);$('trick').classList.toggle('pending',pending);
  $('trick').classList.add('show');trickUntil=clock+(pending ? .22 : 2.4);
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
      notify(event.cause==='powder-catch'?'Нос зарылся! Доску остановил пухляк.':'Передний кант! Доску поймало в снегу.',1.4);
    }
    if((event.type==='body-impact'||event.type==='board-impact')&&soundOn&&event.impact>2&&clock-lastCrashSound>.18){audio.crash(event.impact);lastCrashSound=clock;}
    if(event.type==='crash'){
      const best=saveRecord();$('record-label').textContent=best?'НОВЫЙ РЕКОРД':'ЕЩЁ ОДИН СПУСК';
      $('result-distance').textContent=Math.floor(physics.distance);$('result-score').textContent=physics.score;
      const bodyNames={head:'Голова',torso:'Корпус',hood:'Плечо',backpack:'Спина',leg:'Нога',knee:'Колено',arm:'Рука',elbow:'Локоть',hand:'Кисть'};
      $('crash-reason').textContent=event.cause==='powder-catch'?'Нос глубоко зарылся в пухляке — доску остановило, райдер полетел вперёд.'
        :event.cause==='edge-catch'?'Передний кант зацепился за снег — райдера выбросило вперёд.'
        :`${event.obstacle?`Удар о препятствие «${event.obstacle}»`:'Касание снега'}: ${(bodyNames[event.bodyPart]||'тело райдера').toLowerCase()}.`;
      if(soundOn&&clock-lastCrashSound>.18){audio.crash(event.impact);lastCrashSound=clock;}
      setState('crashed');crashRevealAt=clock+1.2;$('crash-screen').hidden=true;
      $('surface-state').textContent='Падение';
      if(event.cause==='edge-catch')notify('Зацеп переднего канта',1.2);
      if(event.cause==='powder-catch')notify('Зарылся в пухляке',1.2);
      $('announcer').textContent='Падение. Можно начать снова.';
    }
  }
}
function updateHud(){
  const motion=physics.massMotion();
  $('distance').textContent=Math.floor(physics.distance).toLocaleString('ru-RU');$('score').textContent=physics.score.toLocaleString('ru-RU');$('speed').textContent=`${Math.round(Math.hypot(motion.vx,motion.vy)*3.6)} км/ч`;
  $('air-time').hidden=physics.p.grounded||physics.p.onObstacle||physics.p.falling||state!=='playing';$('air-time').textContent=`${physics.airTime.toFixed(1)} с`;
  $('section-name').textContent=`${physics.terrain(physics.p.x+4).label} · ${physics.p.snow.label}`;
  $('surface-state').textContent=physics.p.crashed?'Падение':physics.p.falling?'Срыв с доски':physics.p.snowPlough>.35?'Глубоко зарылся · разгрузи ←':physics.p.noseSink>.07?'Нос зарывается · разгрузи ←':physics.p.edgeSlip>.2?'Срыв канта · отпусти тормоз':physics.p.springLoad>.45?'Опора загружена · отпускай олли':physics.p.snowSink>.045?'Пухляк · держи нос свободным':'';
  nextChallenge=physics.hazardsEnabled&&!physics.p.falling?physics.obstacles.ahead(physics.p.x-.9,22):null;
  $('challenge').hidden=!nextChallenge;
  if(nextChallenge){
    const distance=Math.max(0,nextChallenge.left-physics.p.x);
    const log=nextChallenge.kind==='log';
    $('challenge-name').textContent=`${nextChallenge.label} · ${log?'по желанию · ':''}${distance<1?'рядом':`${Math.ceil(distance)} м`}`;
    $('challenge-action').textContent=physics.p.grinding?'Отпусти «Гринд» для соскока':physics.p.onObstacle?'«Гринд» — разворот · «Олли» — соскок':log?'Проедь мимо или прыгни на верх':distance<motion.vx*.6&&physics.jumpCharge>.5?'Отпускай «Олли»!':!physics.p.grounded?'На верх: зажми «Гринд»':'Перепрыгни или зайди на гринд';
    $('challenge').dataset.urgent=String(!log&&distance<Math.max(3,motion.vx*.75));
    $('air-time').hidden=true;
  }
  const grinding=physics.p.grinding;
  const ploughing=physics.p.grounded&&physics.p.snowPlough>.05;
  const risk=grinding?Math.min(1,Math.abs(physics.p.grindBalance)/.8):ploughing?physics.p.snowPlough:physics.p.balanceRisk;
  const balancing=state==='playing'&&!physics.p.falling&&(grinding||ploughing||physics.p.grounded&&Boolean(physics.p.balancePivot));
  $('balance').hidden=!balancing;
  $('balance').dataset.danger=String(risk>.7);
  $('balance').setAttribute('aria-valuenow',String(Math.round(risk*100)));
  $('balance-fill').style.transform=`scaleX(${risk})`;
  $('balance-label').textContent=grinding?(risk>.45?(physics.p.grindBalance<0?'Баланс гринда — жми →':'Баланс гринда — жми ←'):'Гринд · держи баланс ←/→'):ploughing?(risk>.65?'Нос вязнет — жми ←':'Пухляк · разгрузи нос ←'):risk>.7?(physics.p.balancePivot<0?'Слишком назад — жми →':'Клюёшь носом — жми ←'):'Баланс · короткие нажатия';
  const chain=physics.tricks.chainState,preview=physics.tricks.preview;
  $('chain').hidden=!chain.count;scene.dataset.chainActive=String(Boolean(chain.count));
  $('chain-multiplier').textContent=`×${chain.multiplier}`;$('chain-label').textContent=`Серия · ${chain.count}`;
  $('chain-progress').style.transform=`scaleX(${Math.max(0,chain.remaining/2.4)})`;
  if(preview?.pending&&state==='playing')showTrick(preview,true);
  scene.dataset.grounded=String(physics.p.grounded);scene.dataset.distance=String(Math.floor(physics.distance));scene.dataset.score=String(physics.score);
}
function frame(now){
  frameCount++;if(now-fpsSince>1000){scene.dataset.fps=String(Math.round(frameCount*1000/(now-fpsSince)));frameCount=0;fpsSince=now;}
  const dt=Math.min(.05,Math.max(0,(now-lastTime)/1000||.016));lastTime=now;
  if(state!=='paused')clock+=dt;
  let control={lean:0,brake:false,jump:false};
  if(state==='playing'){
    control=input.snapshot();physics.update(dt,control);handleEvents();
    if(physics.p.falling)$('controls').hidden=true;
    if(state==='playing'&&!firstManual&&physics.p.balancePivot===-1){firstManual=true;notify('Не держи ← постоянно. Лови баланс короткими нажатиями →.',4);}
    $('charge-fill').style.transform=`scaleX(${physics.jumpCharge})`;
    const grabMode=!physics.p.grounded&&!physics.p.onObstacle&&!control.grind&&physics.airTime>.1;
    const holdForChallenge=nextChallenge&&nextChallenge.left-physics.p.x>physics.p.vx*.6;
    $('jump-label').textContent=grabMode?'Грэб':physics.jumpCharge>.05?(holdForChallenge?'Держи':'Отпусти'):'Олли';
    $('jump').setAttribute('aria-label',grabMode?'Удерживать: захват доски':'Удерживать: присесть. Отпустить: олли');
    $('jump').classList.toggle('grabbing',grabMode&&control.jump);
    for(const button of document.querySelectorAll('[data-action]')){const active=input.active(button.dataset.action);button.classList.toggle('pressed',active);button.setAttribute('aria-pressed',String(active));}
    for(const trail of trails)if(physics.distance>=trail.unlock&&record.distance<trail.unlock){saveRecord();notify(`Открыт маршрут «${trail.name}»`,4);}
    audio.update(physics.massMotion().vx,physics.p.grounded||physics.p.onObstacle,control.brake,physics.p.grinding);hudClock+=dt;if(hudClock>.1){updateHud();hudClock=0;}
  }else if(state==='crashed'){
    physics.updateCrash(dt);handleEvents();
    if(clock>=crashRevealAt&&$('crash-screen').hidden){$('crash-screen').hidden=false;$('restart').focus();}
  }
  if(clock>noticeUntil)$('message').hidden=true;
  if(clock>trickUntil)$('trick').classList.remove('show');
  const shot=renderer.draw({physics,state,dt:state==='paused'?0:dt,clock,skyValue:getSkyValue(dt),control,route:route.id});
  scene.dataset.riderHeight=String(shot.riderHeight);scene.dataset.parallax=shot.offsets.join(',');
  scene.style.setProperty('--ink',shot.ink);scene.dataset.skyTheme=shot.night>.5?'night':'day';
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
    'Нажми «Добавить», затем открой «Тихий склон» с новой иконки.',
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
if('serviceWorker'in navigator&&location.protocol!=='file:'){
  scene.dataset.offlineState='installing';
  navigator.serviceWorker.register('./sw.js').then(()=>navigator.serviceWorker.ready).then(()=>{scene.dataset.offlineReady='true';scene.dataset.offlineState='ready';}).catch(error=>{scene.dataset.offlineState='unavailable';scene.dataset.offlineError=error.message;});
}else scene.dataset.offlineState='unsupported';
setState('menu');updateMenu();requestAnimationFrame(frame);
