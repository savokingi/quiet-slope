import test from 'node:test';import assert from 'node:assert/strict';
import {SnowPhysics} from '../physics.js';import {SNOW_MATERIALS} from '../snow.js';
function flat(kind='packed'){
 const f=new SnowPhysics({hazards:false});f._height=()=>0;
 f.snowAt=()=>({...SNOW_MATERIALS[kind],weights:{packed:+(kind==='packed'),powder:+(kind==='powder'),ice:+(kind==='ice')}});f.reset();return f;
}
function landing({angle=.6,vx=8,vy=5,kind='packed'}={}){
 const f=flat(kind);Object.assign(f.p,{angle,vx,vy,grounded:false,airPose:1});f._refreshRiderPose();
 f.p.y=f.supportY(0,angle);f.airTime=.5;f.tricks.beginAir(angle);return f;
}

test('neutral crests no longer create a one-tick false hop before the real flight',()=>{
 for(const [seed,profile] of [[42,'forest'],[214,'forest'],[581,'ridge'],[42,'pass'],[902,'pass']]){
   const f=new SnowPhysics({hazards:false,seed,profile});let started=null,duration=null;
   for(let i=0;i<2000&&!f.p.crashed;i++){
     f.update(1/240);
     if(f.events.some(e=>e.type==='takeoff'))started??=f.time;
     if(started!==null&&(f.p.grounded||f.p.falling)){duration=f.time-started;break;}
   }
   assert.ok(duration>.12,`${profile}/${seed}: false flight lasted ${duration}`);
 }
});

test('natural detachment does not add the charged ollie spin impulse',()=>{
 const f=flat();f.p.angularVelocity=.7;f.p.spinLoad=.8;const before=f.massMotion(),momentum=.7*f.p.massProperties.inertia;f._takeOff();
 assert.ok(Math.abs(f.p.angularVelocity*f.p.massProperties.inertia-momentum)<1e-10);const after=f.massMotion();
 assert.ok(Math.abs(before.vx-after.vx)<1e-10&&Math.abs(before.vy-after.vy)<1e-10);
});

test('front edge contact separates the board but defeat waits for actual body contact',()=>{
 const f=landing();f.score=100;f._land(f.terrain(0),5);
 assert.equal(f.p.falling,true);assert.equal(f.p.crashed,false);assert.ok(f.events.some(e=>e.type==='edge-catch'));
 assert.ok(f.crashMotion);assert.equal(f.crashMotion.firstBodyContact,false);
 let crashed=null;
 for(let i=0;i<240&&!f.p.crashed;i++){f.update(1/240);crashed=f.events.find(e=>e.type==='crash')||crashed;}
 assert.equal(f.p.crashed,true);assert.ok(crashed?.bodyPart);assert.equal(crashed.cause,'edge-catch');
 assert.equal(f.score,100);assert.ok(f.crashMotion.firstBodyContact);
 const start=f.crashMotion.focus.x;
 for(let i=0;i<720;i++)f.updateCrash(1/240);
 assert.ok(f.crashMotion.focus.x>start+.1);assert.ok(f.crashMotion.settled);
 assert.ok(Math.hypot(f.crashMotion.board.x-f.crashMotion.focus.x,f.crashMotion.board.y-f.crashMotion.focus.y)>.5);
});

test('flat, tail-first, slow and non-closing contacts do not trigger a front edge fall',()=>{
 for(const params of [{angle:0},{angle:-.6},{vx:.8,vy:.5},{vy:0},{angle:.15}]){
   const f=landing(params);f._land(f.terrain(0),5);
   assert.equal(f.p.falling,false);assert.equal(f.crashMotion,null);assert.equal(f.p.crashed,false);
 }
});

test('low-grip ice permits a shallow nose skid that catches on packed snow',()=>{
 const packed=landing(),ice=landing({kind:'ice'});packed._land(packed.terrain(0),5);ice._land(ice.terrain(0),5);
 assert.equal(packed.p.falling,true);assert.equal(ice.p.falling,false);assert.equal(ice.p.crashed,false);
});

test('a normal body crash retains momentum in the detached animation and reset clears it',()=>{
 const f=flat();Object.assign(f.p,{vx:8,vy:2,angle:Math.PI,grounded:false});f._refreshRiderPose();
 f.p.y=f.bodyContact(0,0,f.p.angle).clearance-.006;f._crashBody(f.bodyContact());
 assert.equal(f.p.crashed,true);assert.ok(f.crashMotion);const initial=f.crashMotion.focus.x;
 for(let i=0;i<60;i++)f.updateCrash(1/240);
 assert.ok(f.crashMotion.focus.x>initial+.2);
 f.reset();assert.equal(f.crashMotion,null);assert.equal(f.p.falling,false);assert.equal(f.p.crashed,false);
});
