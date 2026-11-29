import test from 'node:test';
import assert from 'node:assert/strict';
import {SnowPhysics} from '../physics.js';
import {TrickScoring} from '../tricks.js';
import {BoardInput} from '../input.js';
import {obstacleGrindSurface} from '../obstacles.js';
import {challengeControl} from './helpers/driver.mjs';

function setupLog(){
  const physics=new SnowPhysics({seed:214});
  const log=physics.obstacles.between(0,200).find(item=>item.kind==='log');
  const p=physics.p,x=log.left-4.4;
  Object.assign(p,{x,vx:9,angle:physics.terrain(x).angle});
  p.y=physics.supportY(x,p.angle);p.vy=p.vx*physics.terrain(x).slope;physics._refreshRiderPose();
  return {physics,log};
}
function controlGrind(f){
  if(!f.p.grinding)return {...challengeControl(f),jump:false,grind:true};
  const error=-f.p.grindBalance*4-f._grindBalanceVelocity*2;
  return {grind:true,lean:error>.18?1:error<-.18?-1:0};
}
function enterLog(hz=240){
  const fixture=setupLog(),f=fixture.physics;const events=[];
  for(let i=0;i<hz*2&&!f.p.crashed&&!f.p.grinding;i++){
    const control=controlGrind(f);control.jump=i/hz<.1;f.update(1/hz,control);events.push(...f.events);
  }
  assert.equal(f.p.crashed,false);assert.equal(f.p.grinding,true);assert.equal(f.p.grounded,false);
  assert.equal(events.some(e=>e.type==='impact'),false,'a properly timed approach lands on top without a collision bounce');
  return {...fixture,events};
}

test('the grind button is independent of simultaneous lean and ollie fingers',()=>{
  const input=new BoardInput();input.press(1,'grind');input.press(2,'jump');input.press(3,'left');
  const state=input.snapshot();assert.ok(state.grind&&state.jump&&state.lean===-1);
  input.release(2);assert.ok(input.snapshot().grind);input.reset();assert.equal(input.snapshot().grind,false);
});

test('holding grind on snow cannot attract the rider onto a rock',()=>{
  const f=new SnowPhysics({seed:214});let caught=false;
  for(let i=0;i<2000&&!f.p.crashed;i++){f.update(1/240,{grind:true});caught ||= f.p.grinding;}
  assert.equal(caught,false);assert.equal(f.p.crashed,true);assert.equal(f.score,0);
});

test('a real ollie turns the board and catches the top of a long log at 30 and 120 Hz',()=>{
  for(const hz of [30,120]){
    const {physics:f,log}=enterLog(hz);assert.ok(f.p.grindTurn>.8);assert.ok(f.p.riderPose.boardScale<.45);
    const origin=f.p.x;let sliding=0;
    for(let i=0;i<hz*.3&&f.p.grinding;i++){
      f.update(1/hz,controlGrind(f));sliding+=1/hz;
      assert.equal(f.p.crashed,false);assert.ok(f.boardContact().clearance>=.002);
      assert.ok(Math.abs(f.p.y-f._grindSupport(f.p.x,f.p.angle,log).y)<.015);
    }
    assert.ok(sliding>.25);assert.ok(f.p.x>origin+2);assert.equal(f.score>0,true);
    assert.ok(f.tricks.preview.pending);assert.match(f.tricks.preview.text,/Бордслайд/);
  }
});

test('release pops out of the slide and awards its distance exactly once',()=>{
  const {physics:f}=enterLog();for(let i=0;i<65;i++)f.update(1/240,controlGrind(f));
  const prior=f.score,vy=f.p.vy;f.update(1/240,{});
  assert.equal(f.p.grinding,false);assert.equal(f.p.grounded,false);assert.ok(f.p.vy<vy-2);
  assert.ok(f.score>prior);assert.ok(f.events.some(e=>e.type==='trick'&&e.text.includes('Бордслайд')));
  const score=f.score;for(let i=0;i<5;i++)f.update(1/240,{});assert.equal(f.score,score);
});

test('charged ollie leaves a log with a stronger impulse than simply releasing grind',()=>{
  const {physics:f}=enterLog();for(let i=0;i<55;i++)f.update(1/240,{grind:true,jump:true});
  assert.ok(f.jumpCharge>.3);const vy=f.p.vy;f.update(1/240,{grind:true,jump:false});
  assert.equal(f.p.grinding,false);assert.ok(f.p.vy<vy-4);assert.ok(f._grindCooldown>0);
});

test('a steep tip impact with no forward tangent momentum cannot create a false grind and pop',()=>{
  const f=new SnowPhysics({seed:214}),rock=f.obstacles.between(0,30)[0],p=f.p;
  Object.assign(p,{x:rock.left-.11,angle:-.3,vx:2.6,vy:4,grindTurn:.95,grounded:false});
  f._refreshRiderPose();p.y=f._grindSupport(p.x,p.angle,rock).y-.045;f.tricks.beginAir(p.angle);
  const events=[];for(let i=0;i<4;i++){f.update(1/240,{grind:true});events.push(...f.events);}
  assert.ok(events.some(e=>e.type==='impact'));assert.equal(events.some(e=>e.type==='grind-start'),false);
  assert.equal(events.some(e=>e.type==='grind-end'),false);assert.equal(p.crashed,false);assert.ok(p.vy>0);
});

test('rounded ends release the board by inertia before a disappearing sample can pull it downward',()=>{
  const f=new SnowPhysics({seed:3}),item=f.obstacles.between(30,200).find(i=>i.kind==='log'),p=f.p;
  const x=86.50125,top=obstacleGrindSurface(item,x);
  Object.assign(p,{x,vx:10.5,angle:top.angle-.65,vy:4,grindTurn:.95,grounded:false});
  f._refreshRiderPose();p.y=f._grindSupport(x,p.angle,item).y-.045;f.tricks.beginAir(p.angle);
  let caught=false,ended=false;
  for(let i=0;i<100&&!p.crashed;i++){
    const oldY=p.y,oldVy=p.vy,wasGrinding=p.grinding;
    f.update(1/240,{grind:true});caught ||= p.grinding;ended ||= f.events.some(e=>e.type==='grind-end');
    if(wasGrinding&&p.grinding){
      assert.ok(p.y<=oldY+oldVy/240+6.5/240**2+.000021);
      assert.ok(f.boardContact().clearance>=-.0005);
    }
  }
  assert.ok(caught&&ended);assert.equal(p.crashed,false);
});

test('hopping repeatedly back onto the same log cannot farm flight or grind awards',()=>{
  const f=new SnowPhysics({seed:3}),item=f.obstacles.between(30,200).find(i=>i.kind==='log'),p=f.p;
  const x=item.a[0]+.2,top=obstacleGrindSurface(item,x);
  Object.assign(p,{x,vx:2.65,angle:top.angle,vy:2.65*top.slope+2,grindTurn:.95,grounded:false});
  f._refreshRiderPose();p.y=f._grindSupport(x,p.angle,item).y-.045;f.tricks.beginAir(p.angle);f.airTime=.3;
  let since=0,captures=0;const awards=[];
  for(let i=0;i<900&&!p.crashed&&p.x<item.b[0]-.1;i++){
    const release=p.grinding&&++since%30===0;
    f.update(1/240,{grind:!release});
    captures+=f.events.filter(e=>e.type==='grind-start').length;
    awards.push(...f.events.filter(e=>e.type==='trick'));
  }
  assert.ok(captures>=2);assert.ok(awards.filter(a=>a.text==='Полёт').length<=1);
  assert.ok(awards.filter(a=>a.text.includes('Бордслайд')).length<=1);
});

test('crash cancels unbanked slide points and ends the slide at the actual body contact',()=>{
  const {physics:f}=enterLog();for(let i=0;i<40;i++)f.update(1/240,controlGrind(f));
  const score=f.score;assert.ok(f.tricks.preview.pending);
  const contact=f.bodyContact();f._crashBody({...contact,clearance:.005,part:'hand'});
  assert.equal(f.p.grinding,false);assert.equal(f.score,score);assert.equal(f.tricks.preview,null);
});

test('short touches do not score and qualified slides link into trick series',()=>{
  const s=new TrickScoring();s.beginGrind('log');s.grind(.03,.3);assert.equal(s.finishGrind(),null);
  s.beginGrind('rock');s.grind(.1,.7);const first=s.finishGrind();assert.ok(first.points>0);
  s.beginGrind('log');s.grind(.5,4);s.tick(3,{linking:true});assert.ok(s.chainState.remaining>0);
  const second=s.finishGrind();assert.equal(second.multiplier,2);assert.match(second.text,/бревну/);
  s.beginGrind('log');s.grind(.4,3);s.crash();assert.equal(s.finishGrind(),null);
});
