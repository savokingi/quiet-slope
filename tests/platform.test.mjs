import test from 'node:test';
import assert from 'node:assert/strict';
import {GamePlatform} from '../platform.js';

function fixture(mode='yandex'){
  const events=new EventTarget(),calls=[],hooks={},timers=new Map(),storage=new Map();let sequence=0,callbacks;
  const sdk={environment:{i18n:{lang:'en'}},getStorage:async()=>storage,
    on:(name,fn)=>hooks[name]=fn,
    features:{LoadingAPI:{ready:()=>calls.push('ready')},GameplayAPI:{start:()=>calls.push('start'),stop:()=>calls.push('stop')}},
    adv:{showFullscreenAdv:options=>callbacks=options.callbacks}};
  const env={window:events,document:{hidden:false,documentElement:{dataset:{}}},localStorage:storage,YaGames:{init:async()=>sdk}};
  const platform=new GamePlatform({mode,env,setTimer:fn=>{timers.set(++sequence,fn);return sequence;},clearTimer:id=>timers.delete(id)});
  const dispatch=(name,detail)=>{const event=new Event(name);event.detail=detail;events.dispatchEvent(event);};
  const qualify=()=>{platform.setGameplay(true);for(let i=0;i<4800;i++)platform.tick(.125);platform.setGameplay(false);};
  return {platform,env,sdk,calls,hooks,timers,storage,dispatch,qualify,get callbacks(){return callbacks;}};
}

test('ordinary web build never initializes the portal or shows advertising',async()=>{
  const f=fixture('web');f.env.YaGames.init=()=>assert.fail('web SDK initialization');
  await f.platform.initialize();f.qualify();f.platform.ready();
  assert.equal(f.platform.embedded,false);assert.equal(f.platform.shouldShowInterstitial(),false);
  assert.deepEqual(await f.platform.showInterstitial(),{shown:false,reason:'not-due'});assert.deepEqual(f.calls,[]);
});

test('portal obtains SDK storage and language before boot and sends loading ready once',async()=>{
  const f=fixture();await f.platform.initialize();await f.platform.initialize();
  assert.equal(f.platform.safeStorage,f.storage);assert.equal(f.platform.detectedLanguage,'en');
  assert.equal(f.env.document.documentElement.lang,'ru');assert.equal(f.env.document.documentElement.dataset.portalLanguage,'en');
  f.platform.ready();f.platform.ready();assert.deepEqual(f.calls,['ready']);
});

test('missing portal SDK rejects initialization instead of silently publishing a broken game',async()=>{
  const f=fixture();delete f.env.YaGames;await assert.rejects(f.platform.initialize(),/unavailable/);
  assert.equal(f.platform.initialized,false);
});

test('SDK storage failure falls back to local storage without blocking play',async()=>{
  const f=fixture();f.sdk.getStorage=async()=>{throw Error('offline');};
  f.env.localStorage={getItem:key=>key==='record'?'42':null};await f.platform.initialize();
  assert.equal(f.platform.storage.getItem('record'),'42');
});

test('suspension reasons compose and gameplay markers are idempotent',async()=>{
  const f=fixture();await f.platform.initialize();const states=[];f.platform.onSuspension(value=>states.push(value));
  f.platform.setGameplay(true);f.platform.setGameplay(true);f.hooks.game_api_pause();f.platform.setSuspended('visibility',true);
  f.hooks.game_api_resume();assert.equal(f.platform.blocked,true);
  f.platform.setSuspended('visibility',false);f.platform.setGameplay(false);f.platform.setGameplay(false);
  assert.deepEqual(states,[false,true,false]);assert.deepEqual(f.calls,['start','stop','start','stop']);
});

test('ads become due at 600 active seconds and wait for a break, without a ride-count requirement',async()=>{
  const f=fixture();await f.platform.initialize();assert.equal(f.platform.shouldShowInterstitial(),false);
  f.platform.setGameplay(true);for(let i=0;i<4799;i++)f.platform.tick(.125);
  f.platform.setGameplay(false);assert.equal(f.platform.shouldShowInterstitial(),false);
  f.platform.setGameplay(true);f.platform.tick(.125);
  assert.equal(f.platform.playSeconds,600);assert.equal(f.platform.shouldShowInterstitial(),false,'never interrupt an active ride');
  f.platform.setGameplay(false);assert.equal(f.platform.shouldShowInterstitial(),true);
});

test('menus, pauses, background and opened ads do not count toward the ten-minute interval',async()=>{
  const f=fixture();await f.platform.initialize();
  for(let i=0;i<4800;i++)f.platform.tick(.125);assert.equal(f.platform.playSeconds,0);
  f.platform.setGameplay(true);f.platform.setSuspended('focus',true);
  for(let i=0;i<4800;i++)f.platform.tick(.125);assert.equal(f.platform.playSeconds,0);
  f.platform.setSuspended('focus',false);f.qualify();const result=f.platform.showInterstitial();f.callbacks.onOpen();
  for(let i=0;i<4800;i++)f.platform.tick(.125);assert.equal(f.platform.playSeconds,600);
  f.callbacks.onClose(true);await result;
});

test('active play accumulates across restarts and every ad requires another full ten minutes',async()=>{
  const f=fixture();await f.platform.initialize();
  for(let ride=0;ride<10;ride++){
    f.platform.setGameplay(true);for(let i=0;i<480;i++)f.platform.tick(.125);f.platform.setGameplay(false);
  }
  assert.equal(f.platform.shouldShowInterstitial(),true);const result=f.platform.showInterstitial();f.callbacks.onClose(false);await result;
  assert.equal(f.platform.shouldShowInterstitial(),false);
  f.platform.setGameplay(true);for(let i=0;i<4799;i++)f.platform.tick(.125);f.platform.setGameplay(false);
  assert.equal(f.platform.shouldShowInterstitial(),false);
  f.platform.setGameplay(true);f.platform.tick(.125);f.platform.setGameplay(false);assert.equal(f.platform.shouldShowInterstitial(),true);
});

test('portal fullscreen ad pauses only while opened and closes once',async()=>{
  const f=fixture();await f.platform.initialize();f.qualify();const result=f.platform.showInterstitial();
  assert.equal(f.platform.blocked,false);assert.equal(f.timers.size,1);
  f.callbacks.onOpen();assert.equal(f.platform.blocked,true);assert.equal(f.timers.size,0);
  f.callbacks.onOpen();f.callbacks.onClose(true);f.callbacks.onError(Error('late callback'));
  assert.deepEqual(await result,{shown:true,reason:'closed'});assert.equal(f.platform.blocked,false);
  assert.equal(f.platform.shouldShowInterstitial(),false);assert.equal(f.platform.ad,null);
});

test('ad close cannot clear SDK suspension, and callbacks after timeout do nothing',async()=>{
  const f=fixture();await f.platform.initialize();f.qualify();let result=f.platform.showInterstitial();
  f.callbacks.onOpen();f.hooks.game_api_pause();f.callbacks.onClose(true);await result;
  assert.equal(f.platform.blocked,true);f.hooks.game_api_resume();assert.equal(f.platform.blocked,false);
  f.qualify();result=f.platform.showInterstitial();[...f.timers.values()][0]();
  assert.deepEqual(await result,{shown:false,reason:'timeout'});f.callbacks.onOpen();assert.equal(f.platform.blocked,false);
});

test('portal ad errors and exceptions release the request without freezing the game',async()=>{
  const f=fixture();await f.platform.initialize();f.qualify();let result=f.platform.showInterstitial();f.callbacks.onError(new Error('no fill'));
  assert.deepEqual(await result,{shown:false,reason:'error'});assert.equal(f.platform.blocked,false);
  f.qualify();f.sdk.adv.showFullscreenAdv=()=>{throw Error('SDK unavailable');};
  assert.deepEqual(await f.platform.showInterstitial(),{shown:false,reason:'error'});assert.equal(f.timers.size,0);
});

test('Android ignores stale ad ids and waits for both native activity and ad to return',async()=>{
  const f=fixture('android');let requestId;
  f.env.QuietSlopeAndroid={isInterstitialReady:()=>true,showInterstitial:id=>requestId=id};
  f.qualify();const result=f.platform.showInterstitial();
  f.dispatch('quiet-slope-ad',{id:'old',state:'opened'});assert.equal(f.platform.blocked,false);
  f.dispatch('quiet-slope-ad',{id:requestId,state:'opened'});f.dispatch('quiet-slope-host',{state:'pause'});
  f.dispatch('quiet-slope-ad',{id:requestId,state:'closed'});
  assert.deepEqual(await result,{shown:true,reason:'closed'});assert.equal(f.platform.blocked,true);
  f.dispatch('quiet-slope-host',{state:'resume'});assert.equal(f.platform.blocked,false);
});

test('native unavailable ad completes immediately; missing native bridge remains playable',async()=>{
  const f=fixture('android');f.qualify();assert.equal(f.platform.shouldShowInterstitial(),false);
  f.env.QuietSlopeAndroid={isInterstitialReady:()=>true,showInterstitial:id=>f.dispatch('quiet-slope-ad',{id,state:'unavailable'})};
  assert.deepEqual(await f.platform.showInterstitial(),{shown:false,reason:'unavailable'});assert.equal(f.timers.size,0);
});

test('portal fullscreen request errors never prevent starting a ride',async()=>{
  const f=fixture();await f.platform.initialize();f.sdk.screen={fullscreen:{status:'off',request:async()=>{throw Error('denied');}}};
  assert.equal(await f.platform.requestFullscreen(),false);assert.equal(f.platform.blocked,false);
});
