import test from 'node:test';
import assert from 'node:assert/strict';
import { BOARD_GEOMETRY, SnowPhysics } from '../physics.js';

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
  assert.ok(penetration < 0.001, `board penetrated by ${penetration} m`);
  assert.ok(penetration > -0.008, `board floated by ${-penetration} m`);
}

test('terrain is continuous, seeded, and has distinct, well-spaced ramps', () => {
  const first = new SnowPhysics({ seed: 'ridge' });
  const same = new SnowPhysics({ seed: 'ridge' });
  const other = new SnowPhysics({ seed: 'glacier' });
  const ramps = [];
  let previousKind = 'slope';

  for (let x = -40; x < 220; x += 0.25) {
    const sample = first.terrain(x);
    const next = first.terrain(x + 0.001);
    assert.deepEqual(sample, same.terrain(x));
    assert.ok(Math.abs(next.y - sample.y) < 0.001);
    assert.ok(Math.abs(next.slope - sample.slope) < 0.001);
    assert.ok(Math.abs(Math.tan(sample.angle) - sample.slope) < 1e-12);
    if (sample.kind === 'ramp' && previousKind === 'slope') ramps.push(x);
    previousKind = sample.kind;
  }

  assert.ok(ramps[0] > 20 && ramps[0] < 35);
  assert.ok(ramps.length >= 4);
  assert.ok(ramps.slice(1).every((x, index) => x - ramps[index] > 35));
  assert.notDeepEqual(first.terrain(100), other.terrain(100));
  assert.ok(first.terrain(200).y > first.terrain(0).y + 15);
});

test('route profiles change heights, slopes, and ramp shapes for the same seed', () => {
  const profiles = ['forest', 'ridge', 'pass'];
  const routes = profiles.map((profile) => new SnowPhysics({ seed: 123, profile }));
  assert.deepEqual(routes.map((route) => route.grade), [0.22, 0.24, 0.26]);
  const summaries = routes.map((route) => {
    const samples = Array.from({ length: 360 }, (_, index) => route.terrain(index * 0.25));
    return {
      heights: samples.map((sample) => sample.y.toFixed(4)).join(','),
      slopes: samples.map((sample) => sample.slope.toFixed(4)).join(','),
      firstRampStart: samples.findIndex((sample) => sample.kind === 'ramp'),
      firstRampLength: samples.slice(0, 200).filter((sample) => sample.kind === 'ramp').length,
    };
  });
  for (const key of ['heights', 'slopes']) {
    assert.equal(new Set(summaries.map((summary) => summary[key])).size, profiles.length);
  }
  for (const key of ['firstRampStart', 'firstRampLength']) {
    assert.ok(summaries[0][key] < summaries[1][key] && summaries[1][key] < summaries[2][key]);
  }
  assert.deepEqual(new SnowPhysics({ seed: 123 }).terrain(71), routes[0].terrain(71));
  assert.deepEqual(new SnowPhysics({ seed: 123, profile: 'unknown' }).terrain(71), routes[0].terrain(71));
});

test('all routes support reproducible minute-long descents with and without jumping', () => {
  const limits = { forest: 10.5, ridge: 11.2, pass: 12 };
  for (const [profile, limit] of Object.entries(limits)) {
    const route = new SnowPhysics({ seed: 42, profile });
    const repeat = new SnowPhysics({ seed: 42, profile: 'forest' });
    repeat.reset(42, profile);

    for (const useJump of [false, true]) {
      let naturalLaunches = 0;
      let jumpEvents = 0;
      for (let i = 0; i < 60 * 60; i++) {
        const input = { jump: useJump && i % 173 === 0 };
        const grounded = route.p.grounded;
        route.update(1 / 60, input);
        repeat.update(1 / 60, input);

        for (const key of ['x', 'y', 'vx', 'vy', 'angle', 'angularVelocity', 'crouch']) {
          assert.ok(Number.isFinite(route.p[key]));
        }
        assert.ok(route.p.vx <= limit);
        assert.equal(route.p.crashed, false);
        if (route.p.grounded && (i % 31 === 0 || !grounded)) assertBoardOnSnow(route);
        if (!useJump && grounded && !route.p.grounded) naturalLaunches++;
        jumpEvents += route.events.filter((event) => event.type === 'jump').length;
        assert.deepEqual(route.events, repeat.events);
      }

      assert.deepEqual(route.p, repeat.p);
      assert.equal(route.distance, repeat.distance);
      assert.equal(route.score, repeat.score);
      assert.ok(route.distance > 350);
      if (useJump) {
        assert.ok(jumpEvents > 10);
      } else {
        assert.ok(naturalLaunches > 0);
      }

      const terrainSample = route.terrain(100);
      route.reset();
      repeat.reset(42);
      assert.equal(route.profile, profile);
      assert.equal(repeat.profile, profile);
      assert.deepEqual(route.terrain(100), terrainSample);
      assert.equal(route.distance, 0);
      assert.equal(route.score, 0);
    }
  }
});

test('a long neutral descent supports the whole board and leaves the snow only for meaningful ramp airtime', () => {
  for (const [seed, profile] of [[214, 'forest'], [581, 'ridge'], [902, 'pass']]) {
    const physics = new SnowPhysics({ seed, profile });
    let takeoffs = 0;
    let landings = 0;
    for (let frame = 0; frame < 60 * 90; frame++) {
      const { grounded, x } = physics.p;
      physics.update(1 / 60);
      const { p } = physics;
      for (const value of [p.x, p.y, p.vx, p.vy, p.angle, p.angularVelocity]) {
        assert.ok(Number.isFinite(value));
      }
      assert.ok(p.vx >= 0 && p.vx <= 12);
      assert.ok(p.x > x);
      assert.equal(p.crashed, false);
      if (p.grounded) {
        if (frame % 23 === 0 || !grounded) assertBoardOnSnow(physics);
      } else if (grounded) {
        takeoffs++;
        assert.equal(physics.terrain(x).kind, 'ramp');
      }
      landings += physics.events.filter((event) => event.type === 'land').length;
    }
    assert.ok(physics.distance > 550 && physics.distance <= 12 * 90);
    assert.ok(landings > 0);
    assert.equal(takeoffs, landings + Number(!physics.p.grounded));
    assert.equal(physics.p.x, physics.distance);
    assert.ok(Math.abs(physics.time - 90) < 1e-8);
  }
});

test('fixed steps give the same outcome at 30 Hz and 120 Hz', () => {
  const slow = new SnowPhysics();
  const fast = new SnowPhysics();
  const controls = [
    [1, { brake: true }],
    [0.1, { jump: true }],
    [0.3, { lean: 0.4 }],
    [1.1, {}],
    [4, { lean: -0.2 }],
  ];

  const slowEvents = controls.flatMap(([seconds, input]) => advance(slow, seconds, input, 30));
  const fastEvents = controls.flatMap(([seconds, input]) => advance(fast, seconds, input, 120));
  assert.deepEqual(slow.p, fast.p);
  assert.deepEqual(slowEvents, fastEvents);
  assert.equal(slow.score, fast.score);
  assert.equal(slow.distance, fast.distance);
});

test('braking reduces speed and crouches without a speed snap on release', () => {
  const natural = new SnowPhysics();
  const braked = new SnowPhysics();
  advance(natural, 1);
  advance(braked, 1, { brake: true });
  assert.ok(braked.p.vx < natural.p.vx - 2);
  assert.ok(braked.distance < natural.distance);
  assert.ok(braked.p.crouch > 0.4);
  assert.equal(braked.p.grounded, true);

  const speed = braked.p.vx;
  braked.update(1 / 120);
  assert.ok(braked.p.vx > speed && braked.p.vx < speed + 0.2);
});

function flatPhysics(){
  const p=new SnowPhysics();p._height=()=>0;p.reset();return p;
}
function untilLanding(p,inputForFrame=()=>({}),limit=600){
  const events=[];
  for(let i=0;i<limit&&!p.p.crashed;i++){
    p.update(1/240,inputForFrame(i));events.push(...p.events);
    if(p.events.some(e=>e.type==='land'))break;
  }
  return events;
}
function atRamp(){
  const p=new SnowPhysics({seed:214});while(p.p.x<26.5)p.update(1/120);
  assert.equal(p.p.grounded,true);return p;
}

test('a substep tap produces a modest ollie, one landing, and leg compression',()=>{
  const p=flatPhysics(),originY=p.p.y;
  p.update(1/480,{jumpPressed:true});assert.deepEqual(p.events,[]);
  p.update(1/480);assert.deepEqual(types(p.events),['jump']);
  assert.equal(p.p.grounded,false);assert.ok(p.p.vy < -5.4 && p.p.vy > -5.6);
  let apex=p.p.y;const events=[];
  for(let i=0;i<300&&!p.p.grounded;i++){p.update(1/240);apex=Math.min(apex,p.p.y);events.push(...p.events);}
  assert.deepEqual(types(events),['land','trick']);
  assert.ok(originY-apex>.95&&originY-apex<1.25,'flat ollie should not launch several metres');
  assert.ok(p.time>.8&&p.time<.9);assert.ok(p.p.crouch>.6);assertBoardOnSnow(p);
  advance(p,.4);assert.ok(p.p.crouch<.04);
});

test('holding jump does not repeat; a fresh tap in the landing window is buffered',()=>{
  const held=flatPhysics();assert.deepEqual(types(advance(held,1.8,{jump:true})),['jump','land','trick']);
  const p=flatPhysics();p.update(1/120,{jumpPressed:true});advance(p,.75);
  assert.equal(p.p.grounded,false);p.update(1/120,{jumpPressed:true});
  assert.deepEqual(types(advance(p,.2)),['land','trick','jump']);
  assert.equal(p.p.grounded,false);
  const early=flatPhysics();early.update(1/120,{jumpPressed:true});advance(early,.3);early.update(1/120,{jumpPressed:true});
  assert.deepEqual(types(advance(early,.7)),['land','trick']);assert.equal(early.p.grounded,true);
});

test('jump survives simultaneous lean changes and the direction of rotation is controllable',()=>{
  for(const lean of [-1,1]){
    const p=flatPhysics();p.update(1/480,{jumpPressed:true,lean});p.update(1/30,{lean});
    assert.deepEqual(types(p.events),['jump']);assert.ok(p.p.angularVelocity*lean>0);
    advance(p,.18,{lean});const before=Math.abs(p.p.angle);
    assert.ok(Math.abs(p.p.angularVelocity)<3.5);
    const events=untilLanding(p);assert.deepEqual(types(events),['land','trick']);
    assert.ok(Math.abs(p.p.angle)<before);assert.equal(p.p.crashed,false);assertBoardOnSnow(p);
  }
});

test('a short flat jump cannot complete a flip; a ramp provides the necessary airtime',()=>{
  const flat=flatPhysics();const bad=untilLanding(flat,i=>({jumpPressed:i===0,lean:1}));
  assert.ok(bad.some(e=>e.type==='crash'));assert.equal(flat.score,0);
  const ramp=atRamp();const events=untilLanding(ramp,i=>({jumpPressed:i===0,lean:1}));
  assert.deepEqual(types(events),['jump','land','trick']);assert.equal(ramp.comboLabel,'Сальто');
  assert.ok(ramp.score>=180);assert.ok(ramp._maxRotation>=Math.PI*2);assertBoardOnSnow(ramp);
});

test('landing does not snap the angle or position, and reversing a partial turn is not a flip',()=>{
  const p=atRamp();let landed=false,start=p.p.angle,peak=0;
  for(let i=0;i<500&&!p.p.crashed&&!landed;i++){
    const old={...p.p};p.update(1/240,{jumpPressed:i===0,lean:i<220?1:-1});
    peak=Math.max(peak,Math.abs(p.p.angle-start));landed=p.events.some(e=>e.type==='land');
    if(landed){assert.ok(Math.abs(p.p.angle-old.angle)<.04);assert.ok(Math.abs(p.p.y-old.y)<Math.abs(old.vy)/240+.008);assertBoardOnSnow(p);}
  }
  assert.ok(landed);assert.ok(peak>5.6&&peak<Math.PI*2);assert.equal(p.comboLabel,'Полёт');assert.ok(p.score<60);
});

test('pause discards a pending jump and reset preserves deterministic initial state',()=>{
  const p=flatPhysics();p.update(1/120,{jumpPressed:true});advance(p,.75);p.update(1/120,{jumpPressed:true});
  const old={...p.p};p.clearInput();assert.deepEqual(p.p,old);
  assert.deepEqual(types(advance(p,.2)),['land','trick']);assert.equal(p.p.grounded,true);
  const fresh=new SnowPhysics({seed:214});const ride=new SnowPhysics({seed:214});advance(ride,12);ride.reset();assert.deepEqual(ride.p,fresh.p);
});

test('snow supplies no hidden motor: speed decays on flat snow and a brake can stop the board',()=>{
  const p=flatPhysics(),initial=p.p.vx;let previous=initial;
  for(let i=0;i<600;i++){p.update(1/60);assert.ok(p.p.vx<=previous+1e-9);previous=p.p.vx;}
  assert.ok(p.p.vx<initial*.5);
  advance(p,2,{brake:true});assert.ok(Math.abs(p.p.vx)<.01);
  advance(p,1);assert.ok(Math.abs(p.p.vx)<.01,'releasing the brake must not create thrust');
});

test('an uphill board loses energy and rolls back rather than being driven uphill',()=>{
  const p=new SnowPhysics();p._height=x=>-.2*x;p.reset();p.p.vx=1.5;p.p.vy=-.3;
  const initial=.5*(p.p.vx**2+p.p.vy**2)-13*p.p.y;
  for(let i=0;i<240;i++){p.update(1/240);const energy=.5*(p.p.vx**2+p.p.vy**2)-13*p.p.y;assert.ok(energy<=initial+.03);}
  assert.ok(p.p.vx<0);assert.equal(p.p.crashed,false);assertBoardOnSnow(p);
});
