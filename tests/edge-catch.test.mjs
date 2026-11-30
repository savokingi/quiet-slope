import test from 'node:test';import assert from 'node:assert/strict';
import {SnowPhysics} from '../physics.js';import {SNOW_MATERIALS} from '../snow.js';
function flat(kind='packed'){
 const f=new SnowPhysics({hazards:false});f._height=()=>0;
 f.snowAt=()=>({...SNOW_MATERIALS[kind],weights:{packed:+(kind==='packed'),powder:+(kind==='powder'),ice:+(kind==='ice')}});f.reset();return f;
}
function landing({angle=.9,vx=8,vy=5,kind='packed'}={}){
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

test('flat, moderate tail-first, slow and non-closing contacts do not trigger an edge fall',()=>{
 for(const params of [{angle:0},{angle:-.6},{vx:.8,vy:.5},{vy:0},{angle:.15}]){
   const f=landing(params);f._land(f.terrain(0),5);
   assert.equal(f.p.falling,false);assert.equal(f.crashMotion,null);assert.equal(f.p.crashed,false);
 }
});

test('ice permits a nose skid inside its wider pitch allowance',()=>{
 const packed=landing({angle:.75}),ice=landing({angle:.75,kind:'ice'});packed._land(packed.terrain(0),5);ice._land(ice.terrain(0),5);
 assert.equal(packed.p.falling,true);assert.equal(ice.p.falling,false);assert.equal(ice.p.crashed,false);
});

test('tip allowances are measured against the touched slope rather than the screen horizon',()=>{
 for(const slopeAngle of [-.35,.35])for(const side of [-1,1])for(const over of [-1,1]){
   const f=flat();f._height=x=>Math.tan(slopeAngle)*x;f.reset();
   const angle=slopeAngle+side*((side<0?68:40)+over)*Math.PI/180;
   Object.assign(f.p,{angle,vx:8*Math.cos(slopeAngle)-5*Math.sin(slopeAngle),
     vy:8*Math.sin(slopeAngle)+5*Math.cos(slopeAngle),grounded:false,airPose:1});
   f._refreshRiderPose();f.p.y=f.supportY(0,angle);f.airTime=.5;f.tricks.beginAir(angle);
   f._land(f.terrain(0),5);
   assert.equal(f.p.falling,over>0,`slope ${slopeAngle}, tip ${side}, deviation ${over}`);
   assert.equal(f.p.crashed,false);
 }
});

test('small nose and tail errors settle safely after real contact at speed',()=>{
 for(const kind of ['packed','powder','ice'])for(const side of [-1,1])for(const deviation of [.1,.25,(side<0?60:35)*Math.PI/180]){
   const f=landing({kind,angle:side*deviation,vy:5});f.p.y-=.02;const events=[];
   for(let i=0;i<240;i++){f.update(1/240);events.push(...f.events);}
   assert.equal(f.p.crashed,false,`${kind}: ${side*deviation} radians`);
   assert.equal(f.p.falling,false);assert.equal(f.p.grounded,true);
   assert.ok(events.some(e=>e.type==='land'));assert.equal(events.some(e=>e.type==='edge-catch'),false);
   assert.ok(Math.abs(f.p.angle)<.08,'a small error should settle onto the whole base');
 }
});

test('the tail catch angle is exactly 1.7 times the front allowance on each material',()=>{
 for(const [kind,front] of [['packed',40],['powder',43],['ice',45]])for(const side of [-1,1]){
   const limit=front*(side<0?1.7:1);
   for(const offset of [-.1,.1]){
     const f=landing({kind,angle:side*(limit+offset)*Math.PI/180});f._land(f.terrain(0),5);
     assert.equal(f.p.falling,offset>0,`${kind} ${side}: ${limit+offset} degrees`);
     assert.equal(f.p.crashed,false);
   }
 }
});

test('a strong near-vertical impact on either tip loses support on every material',()=>{
 for(const kind of ['packed','powder','ice'])for(const side of [-1,1])for(const vx of [0,8])for(const airTime of [0,.02,.5]){
   const f=landing({kind,angle:side*1.35,vx,vy:5});f.p.y-=.02;f.score=125;let caught=null;
   f.airTime=airTime;
   for(let i=0;i<60&&!f.p.falling&&!f.p.crashed;i++){
     f.update(1/240);caught=f.events.find(e=>e.type==='edge-catch')||caught;
   }
   assert.ok(caught,`${kind}: ${side} tip at vx=${vx} must react to the actual impact`);
   assert.equal(caught.cause,side<0?'tail-catch':'edge-catch');
   assert.equal(f.p.crashed,false);assert.equal(f.p.falling,true);
   assert.equal(f.crashMotion.firstBodyContact,false);assert.equal(f.score,125);
   for(let i=0;i<480&&!f.p.crashed;i++)f.update(1/240);
   assert.equal(f.p.crashed,true);assert.equal(f.crashMotion.firstBodyContact,true);
   assert.equal(f.score,125,'a failed vertical landing must not award a trick');
 }
});

test('a slow or separating tip is not defeated by its angle alone',()=>{
 for(const side of [-1,1])for(const vy of [-1,0,1]){
   const f=landing({angle:side*1.35,vx:.5,vy});f._land(f.terrain(0),Math.max(0,vy));
   assert.equal(f.p.falling,false);assert.equal(f.p.crashed,false);assert.equal(f.crashMotion,null);
 }
});

test('a slow vertical touch cannot bank a completed flip before finding usable support',()=>{
 for(const side of [-1,1]){
   const f=landing({angle:side*1.35,vx:.5,vy:1});f.score=100;
   f.tricks.beginAir(f.p.angle-side*4*Math.PI);f.tricks.trackAir(f.p.angle,.8,false);
   f.p.y-=.002;const events=[];
   for(let i=0;i<240&&!f.p.crashed;i++){f.update(1/240);events.push(...f.events);}
   assert.ok(events.some(e=>e.type==='land'));assert.equal(events.some(e=>e.type==='trick'),false);
   assert.equal(f.score,100);
   if(f.p.crashed)assert.equal(f.crashMotion.firstBodyContact||f.bodyContact().clearance<=.006,true);
 }
});

test('landing normal and closing velocity match the support envelope on curved snow',()=>{
 const f=flat('powder');f._height=x=>.12*x+.18*Math.sin(x*4);
 for(const [x,angle] of [[3.2,.5],[7.1,-.7],[.3,.15]]){
   Object.assign(f.p,{x,angle,vx:7,vy:5,angularVelocity:2.1,snowSink:.07,noseSink:.12});
   const contact=f._landingContact();assert.equal(contact.supportY,f.supportY(x,angle));
   const h=.000001;
   const envelopeClosing=(f.p.vy-(f.supportY(x+f.p.vx*h,angle+f.p.angularVelocity*h)-contact.supportY)/h)*(-contact.ny);
   const pointClosing=-(contact.nx*(f.p.vx-f.p.angularVelocity*contact.ry)+contact.ny*(f.p.vy+f.p.angularVelocity*contact.rx));
   assert.ok(Math.abs(envelopeClosing-pointClosing)<.002,`different surface probes produced ${envelopeClosing} vs ${pointClosing}`);
 }
});

test('a tail catch follows angular momentum about the contact rather than always spinning forward',()=>{
 const f=landing({angle:-1.35,vx:2,vy:9});f._land(f.terrain(0),9);
 assert.equal(f.p.falling,true);assert.equal(f.events[0].cause,'tail-catch');
 const joints=f.crashMotion.joints,total=joints.reduce((s,j)=>s+j.mass,0);
 const cx=joints.reduce((s,j)=>s+j.mass*j.point[0],0)/total,cy=joints.reduce((s,j)=>s+j.mass*j.point[1],0)/total;
 const momentum=joints.reduce((s,j)=>s+j.mass*((j.point[0]-cx)*j.vy-(j.point[1]-cy)*j.vx),0);
 assert.ok(momentum<0,'a mostly vertical tail impact should turn the rider backwards');
});

test('a normal body crash retains momentum in the detached animation and reset clears it',()=>{
 const f=flat();Object.assign(f.p,{vx:8,vy:2,angle:Math.PI,grounded:false});f._refreshRiderPose();
 f.p.y=f.bodyContact(0,0,f.p.angle).clearance-.006;f._crashBody(f.bodyContact());
 assert.equal(f.p.crashed,true);assert.ok(f.crashMotion);const initial=f.crashMotion.focus.x;
 for(let i=0;i<60;i++)f.updateCrash(1/240);
 assert.ok(f.crashMotion.focus.x>initial+.2);
 f.reset();assert.equal(f.crashMotion,null);assert.equal(f.p.falling,false);assert.equal(f.p.crashed,false);
});
