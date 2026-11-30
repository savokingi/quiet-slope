import test from 'node:test';
import assert from 'node:assert/strict';
import {SnowPhysics,BOARD_GEOMETRY} from '../physics.js';
import {SNOW_MATERIALS} from '../snow.js';
import {SnowScene} from '../scene.js';

function flat(kind='powder',speed=9){
  const f=new SnowPhysics({hazards:false});f._height=()=>0;
  f.snowAt=()=>({...SNOW_MATERIALS[kind],weights:{packed:+(kind==='packed'),powder:+(kind==='powder'),ice:+(kind==='ice')}});
  f.reset();f.p.vx=speed;return f;
}
function ride(f,seconds,input={},hz=240){
  const events=[];
  for(let i=0;i<Math.round(seconds*hz)&&!f.p.crashed;i++){f.update(1/hz,input);events.push(...f.events);}
  return events;
}

test('powder allows deep immersion, packed snow a small indentation and ice none',()=>{
  for(const kind of ['powder','packed','ice']){
    const f=flat(kind),initial=f.p.y;ride(f,.8);
    assert.equal(f.p.grounded,true);assert.equal(f.p.crashed,false);assert.equal(f.p.noseSink,0);
    if(kind==='powder'){
      assert.ok(f.p.snowSink>.08&&f.p.snowSink<.14);
      assert.ok(f.p.y-initial>.08,'the rider and board must move down together');
    }else if(kind==='packed'){
      assert.ok(f.p.snowSink>.004&&f.p.snowSink<.009);
      assert.ok(f.p.y>initial&&f.p.y-initial<.01);
    }else{assert.equal(f.p.snowSink,0);assert.equal(f.p.y,initial);}
    assert.ok(f.bodyContact().clearance>.006);
  }
});

test('speed supports the board in loose snow and sinking at rest cannot cause a fall',()=>{
  const slow=flat('powder',2),fast=flat('powder',10),stopped=flat('powder',0);
  ride(slow,.8);ride(fast,.8);ride(stopped,4);
  assert.ok(slow.p.snowSink>fast.p.snowSink+.02);
  assert.equal(stopped.p.crashed,false);assert.equal(stopped.p.falling,false);assert.equal(stopped.p.vx,0);
  assert.equal(stopped.p.snowPlough,0);assert.ok(stopped.p.snowSink<stopped.p.snow.depth*.56);
});

test('a deeply loaded moving nose ploughs to a halt before the rider hits the snow',()=>{
  const f=flat();f.score=500;const events=[];
  while(f.time<2&&!f.p.falling&&!f.p.crashed){f.update(1/240,{lean:1});events.push(...f.events);}
  assert.equal(f.p.falling,true);assert.equal(f.p.crashed,false);
  const caught=events.find(e=>e.type==='edge-catch');assert.equal(caught?.cause,'powder-catch');
  assert.ok(f.time>.7&&f.time<1.7);assert.equal(f.p.snowPlough,1);
  const g=BOARD_GEOMETRY;
  const frontY=f.p.y+g.baseHalfLength*Math.sin(f.p.angle)+g.baseCenterY*Math.cos(f.p.angle)+g.thickness/2;
  assert.ok(frontY>f.p.snow.depth*.65,'the catch needs an actually submerged board, not just a lean button');
  assert.ok(f.bodyContact().clearance>.006);assert.equal(f.score,500);
  const after=ride(f,2);
  assert.equal(f.p.crashed,true);assert.equal(f.crashMotion.firstBodyContact,true);
  assert.ok(after.some(e=>e.type==='crash'&&e.cause==='powder-catch'&&e.bodyPart));
});

test('counterweight extracts the nose and clears the warning before the powder catch',()=>{
  const f=flat();ride(f,.85,{lean:1});
  assert.ok(f.p.snowPlough>.2);assert.equal(f.p.crashed,false);
  ride(f,.55,{lean:-.4});ride(f,2);
  assert.equal(f.p.snowPlough,0);assert.ok(f.p.noseSink<.005);
  assert.equal(f.p.falling,false);assert.equal(f.p.crashed,false);
});

test('slow nose loading does not manufacture a violent crash from a nearly stationary board',()=>{
  const f=flat('powder',2);const events=ride(f,5,{lean:1});
  assert.equal(f.p.crashed,false);assert.equal(f.p.falling,false);
  assert.equal(events.some(e=>e.cause==='powder-catch'),false);assert.equal(f.p.snowPlough,0);
});

test('an ollie leaves a powder depression, clears the loose layer and lands only once',()=>{
  const f=flat();ride(f,.7);assert.ok(f.p.snowSink>.08);
  f.update(1/240,{jumpPressed:true});let flights=0,landings=0,cleared=false;
  for(let i=0;i<300;i++){
    f.update(1/240);
    if(!f.p.grounded){flights++;if(f.p.snowSink===0&&f.p.noseSink===0)cleared=true;}
    landings+=f.events.filter(e=>e.type==='land').length;
  }
  assert.equal(f.p.crashed,false);assert.ok(flights>90);assert.equal(landings,1);assert.equal(cleared,true);
  assert.equal(f.p.grounded,true);assert.ok(f.p.snowSink>.05);
});

test('compacting a depression onto firm snow cannot inject an upwards jump velocity',()=>{
  for(const kind of ['packed','ice']){
    const f=flat();ride(f,.7,{lean:.6});
    f.snowAt=()=>({...SNOW_MATERIALS[kind],weights:{packed:+(kind==='packed'),powder:0,ice:+(kind==='ice')}});
    const events=ride(f,.25);
    assert.ok(f.p.snowSink<.014);assert.equal(f.p.noseSink,0);
    assert.equal(f.p.crashed,false);assert.equal(f.p.grounded,true);
    assert.ok(Math.abs(f.p.vy)<.2);assert.equal(events.some(e=>e.type==='takeoff'),false);
  }
});

test('the powder catch and recovery are deterministic across phone frame rates',()=>{
  const states=[];
  for(const hz of [30,60,120]){
    const f=flat(),events=ride(f,2,{lean:1},hz);
    states.push({caught:events.filter(e=>e.type==='edge-catch').length,crashed:f.p.crashed,sink:f.p.snowSink,x:f.p.x});
  }
  assert.ok(states.every(s=>s.caught===1&&s.crashed));
  for(const state of states){assert.ok(Math.abs(state.x-states[0].x)<1e-8);assert.ok(Math.abs(state.sink-states[0].sink)<1e-8);}
});

test('a small swell inside loose snow is not a flight and cannot award airtime points',()=>{
  const f=flat('powder',10);
  f._height=x=>{const u=(x-9)/1.5;return Math.abs(u)<1?-.3*(1-u*u)**3:0;};
  f.reset();f.p.vx=10;const events=ride(f,3);
  assert.equal(events.some(e=>e.type==='takeoff'),false);assert.equal(events.some(e=>e.type==='land'),false);
  assert.equal(f.score,0);assert.equal(f.p.crashed,false);
});

test('a substantial powder crest still launches by inertia and clears the snow surface',()=>{
  const f=flat('powder',10);
  f._height=x=>{const u=(x-9)/1.5;return Math.abs(u)<1?-1*(1-u*u)**3:0;};
  f.reset();f.p.vx=10;let launched=false,cleared=false;
  for(let i=0;i<720&&!f.p.crashed;i++){
    f.update(1/240);launched ||= f.events.some(e=>e.type==='takeoff');
    if(!f.p.grounded&&f.supportY(f.p.x,f.p.angle,{snowSink:0,noseSink:0})-f.p.y>.01)cleared=true;
  }
  assert.equal(launched,true);assert.equal(cleared,true);
});

test('powder emits a sustained tail plume while ice sheds shards, with a bounded particle budget',()=>{
  for(const kind of ['powder','packed','ice']){
    const f=flat(kind),scene=new SnowScene(null);ride(f,.6,{brake:kind==='ice'});
    for(let i=0;i<60;i++){scene.emitSurfaceSnow(1/60,f);scene.updateParticles(1/60,true,f);}
    assert.ok(scene.particles.length>0&&scene.particles.length<=220);
    assert.ok(scene.particles.every(p=>p.kind===kind));
    if(kind==='powder'){
      assert.ok(scene.particles.some(p=>p.cloud));
      assert.ok(scene.particles.some(p=>p.x<f.p.x-.7&&p.vx<f.p.vx));
    }else assert.equal(scene.particles.some(p=>p.cloud),false);
    f.p.vx=0;scene.particles.length=0;scene.emitSurfaceSnow(1,f);assert.equal(scene.particles.length,0);
  }
});
