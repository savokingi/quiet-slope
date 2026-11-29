import test from 'node:test';
import assert from 'node:assert/strict';
import {SnowPhysics} from '../physics.js';

function logStart({inside=false,speed=9,hazards=true}={}){
  const f=new SnowPhysics({seed:214,hazards}),log=f.obstacles.between(0,200).find(item=>item.kind==='log');
  const x=inside?log.a[0]+.3:log.left-4.4;
  Object.assign(f.p,{x,vx:speed,angle:f.terrain(x).angle});f.p.y=f.supportY(x,f.p.angle);f.p.vy=speed*f.terrain(x).slope;f._refreshRiderPose();
  return {f,log};
}

test('ordinary riding passes beside a log with exactly the unobstructed snow trajectory',()=>{
  const {f,log}=logStart(),{f:free}=logStart({hazards:false});let ticks=0;
  for(;ticks<800&&f.p.x<log.right+2;ticks++){
    f.update(1/240);free.update(1/240);
    assert.equal(f.p.crashed,false);assert.equal(f.p.onObstacle,false);
    assert.equal(f.events.some(e=>['impact','platform-land','grind-start'].includes(e.type)),false);
    for(const key of ['x','y','vx','vy','angle'])assert.ok(Math.abs(f.p[key]-free.p[key])<1e-9);
  }
  assert.ok(f.p.x>log.right+1.5);assert.ok(ticks<800);
});

test('jumping while alongside a log passes through its underside then lands on its top without G',()=>{
  const {f,log}=logStart({inside:true,speed:3});let ascending=false,caught=false;
  for(let i=0;i<400&&!f.p.crashed&&!caught;i++){
    f.update(1/240,{jump:i<24});ascending ||= !f.p.grounded&&f.massMotion().vy<0;
    assert.equal(f.events.some(e=>e.type==='impact'),false);
    caught=f.events.some(e=>e.type==='platform-land');
  }
  assert.ok(ascending&&caught);assert.equal(f.p.onObstacle,true);assert.equal(f.p.grinding,false);
  assert.ok(f.p.x>log.a[0]&&f.p.x<log.b[0]);assert.equal(f.p.crashed,false);
  for(let i=0;i<40;i++)f.update(1/240);
  assert.equal(f.p.onObstacle,true,'release of G is not required for ordinary straight riding');
  assert.ok(f.boardContact().clearance>.002);
  for(let i=0;i<45;i++)f.update(1/240,{grind:true});
  assert.equal(f.p.grinding,true);assert.ok(f.p.grindTurn>.8);
  const score=f.score;f.update(1/240);assert.equal(f.p.onObstacle,false);assert.ok(f.score>score);
});

test('a hop that never gets the deck above the log cannot catch a hidden side wall',()=>{
  const {f}=logStart({inside:true,speed:3});f.p.grounded=false;f.p.vy=-.8;f.tricks.beginAir(f.p.angle);
  for(let i=0;i<30&&!f.p.crashed;i++){
    f.update(1/240,{grind:true});
    assert.equal(f.p.onObstacle,false);assert.equal(f.events.some(e=>e.type==='impact'),false);
  }
  assert.equal(f.p.crashed,false);
});

test('a shallow approach still catches the top when clearance is less than the old 25 mm threshold',()=>{
  const {f,log}=logStart({inside:true,speed:4});
  f.p.x=log.x;f.p.grounded=false;f.p.vy=2;
  f.p.y=f._grindSupport(f.p.x,f.p.angle,log).y-.015;f.tricks.beginAir(f.p.angle);
  let landed=false;
  for(let i=0;i<30&&!landed&&!f.p.crashed;i++){f.update(1/240);landed=f.p.onObstacle;}
  assert.ok(landed);assert.equal(f.p.crashed,false);
});

test('one-way activation never turns a log cap into an ascending side wall',()=>{
  const {f,log}=logStart();
  Object.assign(f.p,{x:log.left+.044,angle:-.6,grounded:false,vx:9,vy:-.35,angularVelocity:0});f._refreshRiderPose();
  const support=f._grindSupport(f.p.x,f.p.angle,log);
  f.p.y=(support?.y??f.terrain(f.p.x).y-.9)-.08;f.tricks.beginAir(f.p.angle);
  for(let i=0;i<16&&!f.p.crashed;i++){
    f.update(1/240);assert.equal(f.events.some(e=>e.type==='impact'),false);
  }
  assert.equal(f.p.crashed,false);
});
