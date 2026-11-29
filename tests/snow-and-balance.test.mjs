import test from 'node:test';
import assert from 'node:assert/strict';
import {SnowPhysics} from '../physics.js';
import {SNOW_MATERIALS,sampleSnow} from '../snow.js';
import {SnowTerrain} from '../terrain.js';
import {TrickScoring} from '../tricks.js';

function flat(kind='packed'){
  const p=new SnowPhysics({hazards:false});p._height=()=>0;
  p.snowAt=()=>({...SNOW_MATERIALS[kind],weights:{packed:Number(kind==='packed'),powder:Number(kind==='powder'),ice:Number(kind==='ice')}});
  p.reset();return p;
}
function go(p,seconds,input={}){
  const events=[];for(let i=0;i<Math.round(seconds*240)&&!p.p.crashed;i++){p.update(1/240,input);events.push(...p.events);}return events;
}

test('snow is seeded, has all three materials and blends continuously at boundaries',()=>{
  const a=new SnowTerrain(214),b=new SnowTerrain(214),kinds=new Set();
  for(let x=-8;x<1400;x+=.7){
    const sample=sampleSnow(a,x);assert.deepEqual(sample,sampleSnow(b,x));kinds.add(sample.kind);
    assert.ok(Math.abs(Object.values(sample.weights).reduce((s,w)=>s+w,0)-1)<1e-12);
  }
  assert.equal(kinds.size,3);
  for(const section of a.sections.slice(1,-1)){
    const before=sampleSnow(a,section.start-.001),after=sampleSnow(a,section.start+.001);
    for(const field of ['grip','brake','drag','softness','speedDrag'])assert.ok(Math.abs(before[field]-after[field])<.002);
  }
  assert.equal(sampleSnow(a,-5).kind,'packed','query order must not change negative opening coordinates');
});

test('powder loses more glide speed, ice less, and none of the materials provide thrust',()=>{
  const speeds=[];
  for(const kind of ['powder','packed','ice']){
    const p=flat(kind);let previous=p.p.vx;
    for(let i=0;i<480;i++){p.update(1/240);assert.ok(p.p.vx<=previous+1e-9);previous=p.p.vx;}
    speeds.push(p.p.vx);assert.equal(p.p.crashed,false);
  }
  assert.ok(speeds[0]<speeds[1]-.5);assert.ok(speeds[1]<speeds[2]-.5);
});

test('the same brake needs a much longer distance on ice than on packed snow',()=>{
  const distances=[];
  for(const kind of ['packed','ice']){
    const p=flat(kind);for(let i=0;i<2400&&p.p.vx>.01;i++)p.update(1/240,{brake:true});
    assert.ok(p.p.vx<.01);distances.push(p.p.x);
  }
  assert.ok(distances[1]>distances[0]*2.5);
});

test('powder nose loading ploughs more snow and its softness absorbs more landing load',()=>{
  const neutral=flat('powder'),forward=flat('powder');go(neutral,.4);go(forward,.4,{lean:1});
  assert.ok(forward.p.vx<neutral.p.vx-.08);
  const retained=[],compression=[];
  for(const kind of ['powder','packed','ice']){
    const p=flat(kind);p.p.angle=.3;p.p.angularVelocity=4;p.airTime=.8;p.tricks.beginAir(.3);
    p._land(p.terrain(0),10);retained.push(p.p.angularVelocity);compression.push(p.p.compaction);
    assert.equal(p.p.crashed,false);assert.ok(Math.abs(p.p.y-p.supportY(p.p.x,p.p.angle))<1e-10);
  }
  assert.ok(retained[0]<retained[1]&&retained[1]<retained[2]);
  assert.ok(compression[0]>compression[1]&&compression[1]>compression[2]);
});

test('permanent backward lean overbalances on every material and fails only on body contact',()=>{
  for(const kind of ['packed','powder','ice']){
    const p=flat(kind),events=go(p,8,{lean:-1});
    assert.equal(p.p.crashed,true);assert.ok(p.time>.8&&p.time<7);
    assert.equal(p.score,0,'an overbalanced manual must not bank itself');
    const crash=events.find(e=>e.type==='crash');assert.ok(crash.bodyPart);
    assert.ok(p.bodyContact().clearance>=.006-1e-8);
  }
});

test('countersteering saves a manual while a late release cannot erase its momentum',()=>{
  const controlled=flat();go(controlled,1,{lean:-1});assert.equal(controlled.score,0);
  go(controlled,.7,{lean:1});const events=go(controlled,3);
  assert.equal(controlled.p.crashed,false);assert.equal(controlled.p.balancePivot,0);
  assert.ok(controlled.score>0||events.some(e=>e.type==='trick'));
  const late=flat();while(late.p.angle>-.9&&!late.p.crashed)late.update(1/240,{lean:-1});
  assert.equal(late.p.crashed,false);go(late,4);assert.equal(late.p.crashed,true);
});

test('losing balance discards the pending manual without erasing a previous safe series',()=>{
  const score=new TrickScoring();score.manual(1,6);const banked=score.finishManual();
  score.manual(1,6);assert.equal(score.preview.pending,true);score.cancelManual();
  assert.equal(score.preview.pending,false);assert.equal(score.preview.total,banked.points);
  assert.equal(score.chainState.count,1);
});

test('an emergency jump cannot bank an already overbalanced manual',()=>{
  const p=flat();while(p.p.angle>-.7&&!p.p.crashed)p.update(1/240,{lean:-1});
  assert.equal(p.p.crashed,false);assert.ok(p.p.balanceRisk>=.95);assert.equal(p.score,0);
  p.update(1/240,{jumpPressed:true,lean:-1});
  assert.equal(p.score,0);assert.equal(p.events.some(e=>e.type==='trick'),false);
  assert.equal(p.tricks.chainState.count,0);
});

test('loading the nose buries it in powder, adds drag, and counterweight extracts it',()=>{
  const f=flat('powder'),free=flat('powder');f.p.vx=9;free.p.vx=9;
  go(f,.5,{lean:1});go(free,.5);
  assert.equal(f.p.crashed,false);assert.ok(f.p.noseSink>.12);assert.ok(f.p.noseDrag>1);
  const g=.725,tipY=f.p.y+g*Math.sin(f.p.angle)+.0025*Math.cos(f.p.angle)+.0375;
  assert.ok(tipY>.05,'the loaded nose must actually enter the soft top layer');
  assert.ok(f.p.vx<free.p.vx-.35);
  const sink=f.p.noseSink;go(f,.5,{lean:-.4});assert.ok(f.p.noseSink<sink*.2);assert.equal(f.p.crashed,false);
  const held=flat('powder');held.p.vx=9;const events=go(held,3,{lean:1});
  assert.equal(held.p.crashed,true);assert.ok(events.some(e=>e.type==='crash'&&e.bodyPart));
  assert.ok(held.bodyContact().clearance>=.006-1e-8);
});

test('ice edge breaks progressively under braking and recovers after unloading',()=>{
  const ice=flat('ice'),packed=flat('packed');go(ice,.5,{brake:true});go(packed,.5,{brake:true});
  assert.ok(ice.p.edgeSlip>.3);assert.equal(packed.p.edgeSlip,0);assert.ok(ice.p.vx>packed.p.vx+1.5);
  const slip=ice.p.edgeSlip;go(ice,.7);assert.ok(ice.p.edgeSlip<slip*.15);assert.equal(ice.p.crashed,false);
});

test('a charged packed base loads spring support while powder and ice cannot store the same pop',()=>{
  const values=[];
  for(const kind of ['packed','powder','ice']){const f=flat(kind);go(f,.6,{jump:true});values.push(f.p.springLoad);}
  assert.ok(values[0]>.6);assert.equal(values[1],0);assert.equal(values[2],0);
});

test('a buried nose is pushed out by a hard surface instead of carrying penetration onto ice',()=>{
  for(const kind of ['ice','packed']){
    const f=flat('powder');f.p.vx=9;go(f,.5,{lean:1});assert.ok(f.p.noseSink>.1);
    f.snowAt=()=>({...SNOW_MATERIALS[kind],weights:{packed:Number(kind==='packed'),powder:0,ice:Number(kind==='ice')}});
    f.update(1/240,{lean:1});assert.equal(f.p.noseSink,0);assert.equal(f.p.crashed,false);
    assert.ok(Math.abs(f.p.y-f.supportY(f.p.x,f.p.angle))<1e-10);
  }
});
