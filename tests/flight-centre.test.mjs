import test from 'node:test';
import assert from 'node:assert/strict';
import {SnowPhysics} from '../physics.js';
import {airRotationStep} from '../air-motion.js';

function flying(){
  const f=new SnowPhysics({hazards:false});f._height=()=>0;f.reset();
  Object.assign(f.p,{x:0,y:-30,vx:7,vy:-1,angularVelocity:4,grounded:false,airPose:1});f._refreshRiderPose();f.tricks.beginAir(f.p.angle);
  return f;
}

test('the mass center stays ballistic throughout a flip while the board orbits it',()=>{
  const f=flying(),start=f.massMotion();let boardAbove=false;
  for(let i=0;i<120;i++){
    f.update(1/120);const mass=f.massMotion(),time=f.time;
    assert.ok(Math.abs(mass.x-(start.x+start.vx*time))<1e-9);
    assert.ok(Math.abs(mass.y-(start.y+start.vy*time+6.5*time*time))<1e-9);
    assert.ok(Math.abs(mass.vx-start.vx)<1e-9);assert.ok(Math.abs(mass.vy-start.vy-13*time)<1e-9);
    boardAbove ||= f.p.y<mass.y-.4;
  }
  assert.ok(boardAbove);assert.equal(f.p.crashed,false);
});

test('tucking preserves the center trajectory and angular momentum in the integrated rider',()=>{
  const f=flying(),before=f.massMotion(),momentum=f.p.angularVelocity*f.p.massProperties.inertia;
  f.p.grab=1;f.p.visualCrouch=.9;f._refreshRiderPose(true);
  const after=f.massMotion();for(const key of ['x','y','vx','vy'])assert.ok(Math.abs(before[key]-after[key])<1e-10);
  assert.ok(f.p.angularVelocity>4);assert.ok(Math.abs(momentum-f.p.angularVelocity*f.p.massProperties.inertia)<1e-10);
});

test('new center rotation still stops an inverted rider at the first real body contact',()=>{
  const f=flying();f.p.y=-3;f.p.vy=4;let contact=null;
  for(let i=0;i<500&&!f.p.crashed;i++){f.update(1/240);contact=f.events.find(e=>e.type==='crash')||contact;}
  assert.equal(f.p.crashed,true);assert.ok(contact?.bodyPart);assert.ok(f.bodyContact().clearance>=.006-1e-8);
});

test('snow and log landing do not add energy by confusing origin velocity with mass velocity',()=>{
  for(const target of ['snow','log']){
    const f=new SnowPhysics({seed:214,hazards:target==='log'}),p=f.p;
    let log=null;
    if(target==='snow'){f._height=()=>0;p.x=0;p.angle=0;}
    else {log=f.obstacles.between(30,200).find(i=>i.kind==='log');p.x=log.x;p.angle=Math.atan2(log.b[1]-log.a[1],log.b[0]-log.a[0]);}
    p.grounded=false;p.airPose=1;p.visualCrouch=.3;p.angularVelocity=target==='snow'?1:-2;f._refreshRiderPose();
    p.y=log?f._grindSupport(p.x,p.angle,log).y:f.supportY(p.x,p.angle);
    const offset=f._massOffset();p.vx=5+p.angularVelocity*offset.y;p.vy=(target==='snow'?.05:2)-p.angularVelocity*offset.x;
    const kinetic=()=>{const m=f.massMotion();return .5*(m.vx*m.vx+m.vy*m.vy+p.massProperties.inertia*p.angularVelocity*p.angularVelocity);};
    const before=kinetic();
    if(log){f._landableLogs.add(log.id);assert.equal(f._tryBeginGrind(f.boardContact()),true);}
    else f._land(f.terrain(0),.05);
    assert.ok(kinetic()<=before+1e-6,`${target}: contact must dissipate energy`);
  }
});

test('a head that grazes snow only inside a substep cannot tunnel through it',()=>{
  const f=new SnowPhysics({hazards:false});f._height=()=>0;
  const p=f.p,dt=1/240;
  Object.assign(p,{x:0,y:-2,grounded:false,airPose:1,visualCrouch:.3,angle:Math.PI-.4,angularVelocity:10});f._refreshRiderPose();
  const offset=f._massOffset();p.vx=2+10*offset.y;p.vy=-.79-10*offset.x;
  const gapAt=time=>{
    const m=f.massMotion(),r=airRotationStep({omega:10,inertia:p.massProperties.inertia,previousInertia:p.massProperties.inertia,lean:0,steering:0,dt:time});
    const angle=p.angle+(10+r.omega)*.5*time,arm=f._massOffset(angle);
    return f.bodyContact(m.x+m.vx*time-arm.x,m.y+m.vy*time+6.5*time*time-arm.y,angle).clearance;
  };
  p.vy+=(gapAt(dt)-gapAt(0))/dt;
  p.y+=gapAt(dt/2)-.00598;
  assert.ok(gapAt(0)>.006&&gapAt(dt)>.006);assert.ok(gapAt(dt/2)<.006);
  f._moveInAir(dt,0,false);
  assert.equal(p.crashed,true);assert.ok(f.events.some(e=>e.type==='crash'&&e.bodyPart==='head'));
  assert.ok(f.bodyContact().clearance>=.006-1e-8);
});
