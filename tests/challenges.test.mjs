import test from 'node:test';
import assert from 'node:assert/strict';
import {SnowPhysics} from '../physics.js';
import {capsuleSeparation} from '../collision.js';
import {challengeControl} from './helpers/driver.mjs';

function run(p,seconds,control=()=>({}),hz=120){
  const events=[];for(let i=0;i<seconds*hz&&!p.p.crashed;i++){p.update(1/hz,control(p));events.push(...p.events);}return events;
}

test('idle riding and holding only crouch cannot pass the first mandatory rock',()=>{
  for(const profile of ['forest','ridge','pass'])for(const crouch of [false,true]){
    const p=new SnowPhysics({seed:214,profile});const events=run(p,8,()=>({jump:crouch}));
    assert.equal(p.p.crashed,true);assert.ok(p.distance>20&&p.distance<27);
    const crash=events.find(e=>e.type==='crash');assert.equal(crash.obstacle,'Валун');assert.ok(crash.bodyPart);
    assert.ok(p.bodyContact().clearance>=.006-1e-8);assert.equal(p.score,0);
  }
});

test('a prepared ollie and active air control clear the same rock that defeats idle riding',()=>{
  const p=new SnowPhysics({seed:214});let jumped=false;
  for(let i=0;i<1200&&p.p.x<32&&!p.p.crashed;i++){
    p.update(1/240,challengeControl(p));jumped ||= p.events.some(e=>e.type==='jump');
    assert.ok(p.boardContact().clearance>=.004-1e-6,'the board cannot tunnel into the visible rock');
  }
  assert.equal(jumped,true);assert.equal(p.p.crashed,false);assert.ok(p.p.x>=32);assert.ok(p.score>0);
});

test('a low branch requires actual crouching and lets the charged body pass',()=>{
  for(const duck of [false,true]){
    const p=new SnowPhysics({seed:214});const branch=p.obstacles.between(30,200).find(item=>item.action==='duck');
    assert.ok(branch);p.p.x=branch.left-9.5;p.p.angle=p.terrain(p.p.x).angle;
    p.p.y=p.supportY(p.p.x,p.p.angle);p.p.vx=9;p.p.vy=9*p.terrain(p.p.x).slope;p._refreshRiderPose();
    for(let i=0;i<1600&&p.p.x<branch.right+2&&!p.p.crashed;i++)p.update(1/240,{jump:duck});
    if(duck){assert.equal(p.p.crashed,false);assert.ok(p.p.x>branch.right+1.5);}
    else {assert.equal(p.p.crashed,true);assert.ok(p.events.some(e=>e.type==='crash'&&e.obstacle==='Низкая ветка'));}
  }
});

test('holding crouch through an airborne landing never forces the rider to stand up',()=>{
  const p=new SnowPhysics({hazards:false});p._height=()=>0;p.reset();
  run(p,.6,()=>({jump:true}),240);p.update(1/240);run(p,.25,()=>({}),240);
  let landed=false,minCrouch=1;
  for(let i=0;i<300;i++){
    p.update(1/240,{jump:true});
    if(p.events.some(e=>e.type==='land'))landed=true;
    if(landed)minCrouch=Math.min(minCrouch,p.p.visualCrouch);
  }
  assert.equal(landed,true);assert.equal(p.p.crashed,false);assert.ok(minCrouch>.65);assert.ok(p.jumpCharge>.9);
});

test('air inertia has no landing target and opposite lean brakes faster than release',()=>{
  const p=new SnowPhysics({hazards:false});
  assert.equal(p._airAngularVelocity(.02,0,1.3,0,0),0);
  assert.equal(p._airAngularVelocity(.02,1000,-2.2,3,0),p._airAngularVelocity(.02,0,.1,3,0));
  const release=p._airAngularVelocity(.1,0,0,4,0),counter=p._airAngularVelocity(.1,0,0,4,-1);
  assert.ok(release>3.8);assert.ok(counter<release-2);
});

test('varied active inputs can travel hundreds of metres through all three challenge profiles',()=>{
  for(const [seed,profile] of [[214,'forest'],[581,'ridge'],[902,'pass']]){
    const p=new SnowPhysics({seed,profile});let steering=0,charging=0;
    run(p,60,physics=>{const input=challengeControl(physics);steering+=Number(Boolean(input.lean));charging+=Number(Boolean(input.jump));return input;},60);
    assert.equal(p.p.crashed,false,`${profile} should have a playable line`);assert.ok(p.distance>350);
    assert.ok(p.obstacles.between(0,p.p.x).filter(item=>item.right<p.p.x).length>=3);
    assert.ok(steering>20&&charging>20);assert.ok(p.score>0);
  }
});

test('capsule contacts handle circles, crossing segments and parallel ends without NaNs',()=>{
  assert.equal(capsuleSeparation([0,0],[0,0],1,[3,0],[3,0],1).clearance,1);
  assert.equal(capsuleSeparation([0,0],[2,0],.2,[1,-1],[1,1],.3).clearance,-.5);
  const contact=capsuleSeparation([0,0],[2,0],.2,[3,1],[5,1],.3);
  assert.ok(Math.abs(contact.clearance-(Math.SQRT2-.5))<1e-12);assert.ok(Number.isFinite(contact.nx));
});

test('board impact resolves the velocity of the rotating contact point, not just its centre',()=>{
  const p=new SnowPhysics({hazards:false});Object.assign(p.p,{vx:8,vy:2,angularVelocity:-6,grounded:false});
  const hit={clearance:.004,nx:0,ny:-1,rx:-.8,ry:0,obstacle:{id:'test-log',label:'Бревно'}};
  const normal=()=>((p.p.vx-p.p.angularVelocity*hit.ry)*hit.nx+(p.p.vy+p.p.angularVelocity*hit.rx)*hit.ny);
  assert.ok(normal()<0);p._hitObstacle(hit);assert.ok(normal()>=0);
  assert.equal(p.p.crashed,false);
});

test('grazing a log cannot freeze travel while the game clock keeps advancing',()=>{
  const p=new SnowPhysics({seed:3});let impact=null;
  for(let i=0;i<1200&&!p.p.crashed&&!impact;i++){
    p.update(1/60,challengeControl(p));if(p.events.some(e=>e.type==='impact'))impact={x:p.p.x,time:p.time};
  }
  assert.ok(impact);run(p,6,challengeControl,60);
  if(p.p.crashed)assert.ok(p.events.some(e=>e.type==='crash'&&e.bodyPart));
  else assert.ok(p.p.x>impact.x+15);
});

test('releasing held ollie on the first step after landing cannot lose the release',()=>{
  const p=new SnowPhysics({hazards:false});p._height=()=>0;p.reset();
  run(p,.6,()=>({jump:true}),240);p.update(1/240);run(p,.25,()=>({}),240);
  let landed=false;
  for(let i=0;i<400&&!landed;i++){p.update(1/240,{jump:true});landed=p.events.some(e=>e.type==='land');}
  assert.equal(landed,true);assert.ok(p.jumpCharge>.5);
  p.update(1/240);assert.ok(p.events.some(e=>e.type==='jump'));assert.equal(p.p.grounded,false);
});
