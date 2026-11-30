import test from 'node:test';
import assert from 'node:assert/strict';
import { BOARD_GEOMETRY, SnowPhysics } from '../physics.js';
import {challengeControl,spinControl} from './helpers/driver.mjs';

function advance(physics, seconds, input, hz = 120) {
  const events = [];
  for (let frame = 0; frame < Math.round(seconds * hz); frame++) {
    physics.update(1 / hz, input);
    events.push(...physics.events);
  }
  return events;
}

const types = (events) => events.map((event) => event.type);

function boardPenetration(physics) {
  const { p } = physics;
  const { baseCenterY, baseHalfLength, tipCenterX, tipCenterY, tipControlX, thickness } = BOARD_GEOMETRY;
  const base = Array.from({ length: 25 }, (_, index) => [(index / 12 - 1) * baseHalfLength, baseCenterY]);
  for (const direction of [-1, 1]) {
    for (let segment = 1; segment <= 8; segment++) {
      const t = segment / 8;
      const x = (1 - t) ** 2 * baseHalfLength + 2 * (1 - t) * t * tipControlX + t ** 2 * tipCenterX;
      const y = baseCenterY + t ** 2 * (tipCenterY - baseCenterY);
      base.push([direction * x, y]);
    }
  }
  let penetration = -Infinity;
  for (const [x, y] of base) {
    const centerX = p.x + x * Math.cos(p.angle) - y * Math.sin(p.angle);
    const centerY = p.y + x * Math.sin(p.angle) + y * Math.cos(p.angle);
    for (const offset of [-0.8, -0.45, 0, 0.45, 0.8]) {
      const sampleX = centerX + offset * thickness / 2;
      const sampleY = centerY + Math.sqrt(1 - offset ** 2) * thickness / 2;
      penetration = Math.max(penetration, sampleY - physics.terrain(sampleX).y);
    }
  }
  return penetration;
}

function assertBoardOnSnow(physics) {
  const penetration = boardPenetration(physics);
  const compressedLayer=physics.p.snowSink+physics.p.noseSink;
  assert.ok(penetration < compressedLayer + .001, `board passed below the compressed layer by ${penetration-compressedLayer} m`);
  assert.ok(penetration > -0.008, `board floated by ${-penetration} m`);
}


function flatPhysics(){const p=new SnowPhysics({hazards:false});p._height=()=>0;p.reset();return p;}
function untilLanding(p,inputForFrame=()=>({}),limit=1200){
  const events=[];
  for(let i=0;i<limit&&!p.p.crashed;i++){
    p.update(1/240,inputForFrame(i));events.push(...p.events);
    if(p.events.some(e=>e.type==='land'))break;
  }
  return events;
}
function chargedRamp(){
  const p=new SnowPhysics({hazards:false,seed:214});for(let ticks=0;ticks<2400&&p.p.x<33&&!p.p.crashed;ticks++)p.update(1/240);
  advance(p,.5,{jump:true},240);assert.equal(p.p.grounded,true);
  p.update(1/240);assert.equal(p.events[0].type,'jump');return p;
}

test('active landing control reproduces minute-long descents and quick ollies on every terrain profile',()=>{
  for(const profile of ['forest','ridge','pass'])for(const jumps of [false,true]){
    const p=new SnowPhysics({hazards:false,seed:42,profile}),copy=new SnowPhysics({hazards:false,seed:42,profile});let flights=0,taps=0;
    for(let i=0;i<3600;i++){
      const input={...challengeControl(p),jumpPressed:jumps&&i%173===0};p.update(1/60,input);copy.update(1/60,input);
      for(const k of ['x','y','vx','vy','angle','angularVelocity','grab','crouch'])assert.ok(Number.isFinite(p.p[k]));
      assert.equal(p.p.crashed,false);assert.ok(p.massMotion().vx>=0&&p.massMotion().vx<=p._profile.maxSpeed+1.5);
      if(p.p.grounded&&i%31===0)assertBoardOnSnow(p);
      flights+=p.events.filter(e=>e.type==='land').length;taps+=p.events.filter(e=>e.type==='jump').length;
      assert.deepEqual(p.events,copy.events);
    }
    assert.deepEqual(p.p,copy.p);assert.ok(p.distance>350);assert.ok(flights>4);
    if(jumps)assert.ok(taps>10);
  }
});

test('long controlled trajectories preserve board contact until completion or a real body collision',()=>{
  for(const [seed,profile] of [[214,'forest'],[581,'ridge'],[902,'pass']]){
    const p=new SnowPhysics({hazards:false,seed,profile});let longest=0,landings=0;
    for(let i=0;i<5400&&!p.p.crashed;i++){
      const wasGrounded=p.p.grounded;p.update(1/60,challengeControl(p));longest=Math.max(longest,p.airTime);
      assert.ok(p.p.vx>=0);
      if(p.p.grounded&&(i%23===0||!wasGrounded))assertBoardOnSnow(p);
      landings+=p.events.filter(e=>e.type==='land').length;
    }
    assert.ok(p.distance>200);assert.ok(longest>.45);assert.ok(landings>4);
    if(p.p.crashed){assert.ok(p.events.some(e=>e.type==='crash'&&e.bodyPart));assert.ok(p.bodyContact().clearance>=.006-1e-8);}
    else assert.ok(Math.abs(p.time-90)<1e-8);
  }
});

test('an ordinary unlabelled convex hill launches a fast board without a jump button',()=>{
  function hill(speed){
    const p=new SnowPhysics({hazards:false});p._height=x=>{const u=(x-12)/5;return .1*x-(Math.abs(u)<1?1.8*(1-u*u)**3:0);};p.reset();
    p.p.vx=speed;p.p.vy=speed*.1;let longest=0,launched=false;
    for(let i=0;i<1600;i++){p.update(1/240,challengeControl(p));longest=Math.max(longest,p.airTime);launched ||= p.events.some(e=>e.type==='takeoff');assert.equal(p.p.crashed,false);}
    return {p,longest,launched};
  }
  const fast=hill(10),slow=hill(3);
  assert.equal(fast.launched,true);assert.ok(fast.longest>.5);
  assert.ok(slow.longest<fast.longest*.4,'slow riding should follow the same hill instead of receiving a scripted launch');
});

test('fixed steps preserve charge, release, flight and outcomes at 30 and 120 Hz',()=>{
  const slow=new SnowPhysics({hazards:false}),fast=new SnowPhysics({hazards:false});
  const controls=[[1,{brake:true}],[.4,{jump:true}],[.3,{lean:.4}],[1.1,{}],[4,{lean:-.2}]];
  const a=controls.flatMap(([s,c])=>advance(slow,s,c,30)),b=controls.flatMap(([s,c])=>advance(fast,s,c,120));
  assert.deepEqual(slow.p,fast.p);assert.deepEqual(a,b);assert.equal(slow.distance,fast.distance);
});

test('braking slows and crouches without snapping speed when released',()=>{
  const natural=new SnowPhysics({hazards:false}),braked=new SnowPhysics({hazards:false});advance(natural,1);advance(braked,1,{brake:true});
  assert.ok(braked.p.vx<natural.p.vx-2);assert.ok(braked.p.crouch>.4);assert.equal(braked.p.grounded,true);
  const speed=braked.p.vx;braked.update(1/120);assert.ok(braked.p.vx>speed&&braked.p.vx<speed+.2);
});

test('a substep tap gives a low ollie and holding then releasing gives a stronger single ollie',()=>{
  const heights=[];
  for(const hold of [0,.15,.6]){
    const p=flatPhysics();const events=advance(p,hold,{jump:true},240);
    assert.deepEqual(events,[]);assert.equal(p.p.grounded,true);
    const origin=p.p.y;
    p.update(1/480,hold?{}:{jumpPressed:true});assert.deepEqual(p.events,[]);
    p.update(1/480);assert.equal(p.events[0].type,'jump');
    let apex=p.p.y;const airborne=[];
    for(let i=0;i<500&&!p.p.grounded;i++){p.update(1/240);apex=Math.min(apex,p.p.y);airborne.push(...p.events);}
    assert.deepEqual(types(airborne),['land','trick']);assertBoardOnSnow(p);assert.ok(p.p.crouch>.55);
    heights.push(origin-apex);advance(p,.5);assert.ok(p.p.crouch<.04);
  }
  assert.ok(heights[0]>.65&&heights[0]<.8);assert.ok(heights[1]>heights[0]+.2);
  assert.ok(heights[2]>1.9&&heights[2]<2.2);
});

test('holding indefinitely cannot auto-jump or repeat; release makes one jump',()=>{
  const p=flatPhysics();assert.deepEqual(advance(p,2,{jump:true}),[]);assert.equal(p.jumpCharge,1);
  const events=advance(p,2);assert.deepEqual(types(events),['jump','land','trick']);assert.equal(p.p.grounded,true);
});

test('a late fresh tap buffers landing, but an early tap expires',()=>{
  const p=flatPhysics();p.update(1/240,{jumpPressed:true});advance(p,.54);p.update(1/240,{jumpPressed:true});
  assert.deepEqual(types(advance(p,.2)),['land','trick','jump']);assert.equal(p.p.grounded,false);
  const early=flatPhysics();early.update(1/240,{jumpPressed:true});advance(early,.2);early.update(1/240,{jumpPressed:true});
  assert.deepEqual(types(advance(early,.7)),['land','trick']);assert.equal(early.p.grounded,true);
});

test('release preserves rotation and a deliberate countersteer brakes a small jump',()=>{
  for(const lean of [-1,1]){
    const p=flatPhysics();p.update(1/480,{jumpPressed:true,lean});p.update(1/30,{lean});
    assert.equal(p.events[0].type,'jump');assert.ok(p.p.angularVelocity*lean>0);
    advance(p,.15,{lean});const beforeAngle=p.p.angle,beforeSpeed=Math.abs(p.p.angularVelocity);
    advance(p,.05);assert.ok(Math.abs(p.p.angularVelocity)>beforeSpeed*.95);
    assert.ok((p.p.angle-beforeAngle)*lean>0);
    const events=untilLanding(p,()=>challengeControl(p));assert.deepEqual(types(events),['land','trick']);
    assert.equal(p.p.crashed,false);assertBoardOnSnow(p);
  }
});

test('air grab tucks the rider, increases spin and scores only after landing',()=>{
  const normal=flatPhysics(),grab=flatPhysics();
  for(const p of [normal,grab]){advance(p,.6,{jump:true},240);p.update(1/240);}
  advance(normal,.4,{lean:1},240);advance(grab,.4,{lean:1,jump:true},240);
  assert.ok(grab.p.grab>.9);assert.ok(grab.p.angularVelocity>normal.p.angularVelocity+.4);assert.equal(grab.score,0);
  const p=chargedRamp(),spin={origin:p.p.angle,direction:1,turns:1,completed:false};let events=[];
  for(let i=0;i<1000&&!p.p.crashed;i++){
    p.update(1/240,spinControl(p,spin));events.push(...p.events);
    if(p.events.some(e=>e.type==='land'))break;
  }
  assert.equal(spin.completed,true);assert.equal(p.p.crashed,false);assert.ok(events.some(e=>e.type==='trick'));
  assert.equal(p.comboLabel,'Переднее сальто + Грэб');assert.ok(p.score>240);assertBoardOnSnow(p);
});

test('landing preserves angle and position continuity instead of snapping to the slope',()=>{
  const p=flatPhysics();p.update(1/240,{jumpPressed:true});let landed=false;
  for(let i=0;i<400&&!landed;i++){
    const old={...p.p};p.update(1/240,i<45?{lean:.6}:challengeControl(p));
    landed=p.events.some(e=>e.type==='land');
    if(landed){assert.ok(Math.abs(p.p.angle-old.angle)<.04);assert.ok(Math.abs(p.p.y-old.y)<Math.abs(old.vy)/240+.008);assertBoardOnSnow(p);}
  }
  assert.equal(landed,true);
});

test('an incomplete 359-degree rotation is not counted as a flip',()=>{
  const p=flatPhysics();p.p.grounded=false;p.airTime=.8;p.tricks.beginAir(0);
  p.p.angle=Math.PI*2-.01;p.tricks.trackAir(p.p.angle,.8,false);p._land(p.terrain(p.p.x),2);
  assert.equal(p.comboLabel,'Полёт');assert.ok(p.score<40);
});

test('a prepared ollie can be released just after a natural crest',()=>{
  const p=new SnowPhysics({hazards:false,seed:214});for(let ticks=0;ticks<2400&&p.p.x<36&&!p.p.crashed;ticks++)p.update(1/240);
  for(let i=0;i<400&&p.p.grounded;i++)p.update(1/240,{jump:true});
  assert.equal(p.p.grounded,false);assert.ok(p._coyote>0);assert.ok(p.jumpCharge>.1);
  const before=p.p.vy;p.update(1/240);
  assert.equal(p.events[0].type,'jump');assert.ok(p.p.vy<before-4);
});

test('an inverted rider is stopped when the body reaches the snow even at low impact',()=>{
  const p=flatPhysics();p.p.angle=Math.PI;p.p.grounded=false;p.airTime=.5;
  p._land(p.terrain(p.p.x),.2);assert.equal(p.p.crashed,true);assert.equal(p.score,0);
});

test('a shallow nose contact affects landing quality while keeping the rider on the board',()=>{
  const p=flatPhysics();advance(p,.08,{jump:true},240);
  p.update(1/240,{lean:.1});const events=untilLanding(p,()=>({lean:.1}));
  const land=events.find(e=>e.type==='land');
  assert.ok(land);assert.ok(land.impact>3);assert.equal(p.p.crashed,false);
  assert.ok(p.bodyContact().clearance>.006);
});

test('pause clears held charge and a queued landing jump without changing the pose',()=>{
  const held=flatPhysics();advance(held,.4,{jump:true});const pose={...held.p};held.clearInput();
  assert.deepEqual(held.p,pose);assert.equal(held.jumpCharge,0);assert.deepEqual(advance(held,.2),[]);
  const p=flatPhysics();p.update(1/240,{jumpPressed:true});advance(p,.54);p.update(1/240,{jumpPressed:true});p.clearInput();
  assert.deepEqual(types(advance(p,.2)),['land','trick']);assert.equal(p.p.grounded,true);
  const fresh=new SnowPhysics({hazards:false,seed:214}),ride=new SnowPhysics({hazards:false,seed:214});advance(ride,12);ride.reset();assert.deepEqual(ride.p,fresh.p);
});

test('snow supplies no hidden motor: speed decays on flat snow and a brake can stop the board',()=>{
  const p=flatPhysics(),initial=p.p.vx;let previous=initial;
  for(let i=0;i<600;i++){p.update(1/60);assert.ok(p.p.vx<=previous+1e-9);previous=p.p.vx;}
  assert.ok(p.p.vx<initial*.5);
  advance(p,2,{brake:true});assert.ok(Math.abs(p.p.vx)<.01);
  advance(p,1);assert.ok(Math.abs(p.p.vx)<.01,'releasing the brake must not create thrust');
});

test('an uphill board loses energy and rolls back rather than being driven uphill',()=>{
  const p=new SnowPhysics({hazards:false});p._height=x=>-.2*x;p.reset();p.p.vx=1.5;p.p.vy=-.3;
  const initial=.5*(p.p.vx**2+p.p.vy**2)-13*p.p.y;
  for(let i=0;i<240;i++){p.update(1/240);const energy=.5*(p.p.vx**2+p.p.vy**2)-13*p.p.y;assert.ok(energy<=initial+.03);}
  assert.ok(p.p.vx<0);assert.equal(p.p.crashed,false);assertBoardOnSnow(p);
});
