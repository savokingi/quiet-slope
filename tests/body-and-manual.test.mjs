import test from 'node:test';
import assert from 'node:assert/strict';
import {SnowPhysics} from '../physics.js';
import {spinControl,challengeControl} from './helpers/driver.mjs';

function flat(){const p=new SnowPhysics({hazards:false});p._height=()=>0;p.reset();return p;}
function advance(p,seconds,input={}){
  const events=[];for(let i=0;i<Math.round(seconds*240)&&!p.p.crashed;i++){p.update(1/240,input);events.push(...p.events);}return events;
}

test('a tail manual lifts the nose and banks after a controlled return onto the full base',()=>{
  const p=flat();advance(p,1,{lean:-1});
  assert.equal(p.p.crashed,false);assert.equal(p.p.grounded,true);assert.equal(p.p.manual,true);
  assert.ok(p.p.angle<-.2);assert.equal(p.score,0);
  assert.equal(p.tricks.preview.pending,true);assert.equal(p.tricks.preview.text,'Мануал на хвосте');
  const frontY=p.p.y+.725*Math.sin(p.p.angle)+.04;
  const rearY=p.p.y-.725*Math.sin(p.p.angle)+.04;
  assert.ok(frontY<-.3);assert.ok(Math.abs(p.p.y-p.supportY(p.p.x,p.p.angle))<1e-8);
  assert.ok(rearY<.01&&rearY>-.09);
  const event=[...advance(p,.7,{lean:1}),...advance(p,3)].find(e=>e.type==='trick');
  assert.equal(event.text,'Мануал на хвосте');assert.equal(p.score,event.points);assert.ok(p.score>15);
  assert.ok(p.bodyContact().clearance>.006);
});

test('a short lean or standing on flat snow cannot farm manuals',()=>{
  const p=flat();advance(p,.2,{lean:-1});advance(p,.2);assert.equal(p.score,0);
  p.p.vx=0;p.p.vy=0;advance(p,3,{lean:-1});advance(p,.2);
  assert.equal(p.score,0);assert.equal(p.p.manual,false);
});

test('a manual can link into an aligned ollie and raise the next different trick multiplier',()=>{
  const p=flat();advance(p,.8,{lean:-1});advance(p,.4,{lean:.7,jump:true});
  p.update(1/240);const banked=p.score;assert.ok(banked>0);assert.equal(p.p.grounded,false);
  const events=[];for(let i=0;i<360&&!p.p.crashed;i++){p.update(1/240,challengeControl(p));events.push(...p.events);}
  const landing=events.find(e=>e.type==='trick');
  assert.equal(p.p.crashed,false);assert.equal(landing.text,'Полёт');assert.equal(landing.multiplier,2);
  assert.equal(p.score,banked+landing.points);
});

test('the helmet touches snow before an inverted board lands, without any visible burial',()=>{
  const p=flat();p.p.y=-2.6;p.p.angle=Math.PI;p.p.vx=1;p.p.vy=0;p.score=75;
  p._takeOff();p._airAngularVelocity=()=>0;
  const event=advance(p,2).find(e=>e.type==='crash');
  assert.ok(event);assert.equal(event.bodyPart,'head');assert.equal(p.p.crashed,true);
  assert.ok(p.p.y<-1,'the board should still be high above snow when the head makes contact');
  assert.ok(p.bodyContact().clearance>=.006-1e-8);assert.equal(p.score,75);
  assert.equal(p.tricks.preview,null);assert.equal(p.tricks.chainState.count,0);
});

test('angle and nominal impact alone cannot cause defeat or bank an unstable landing',()=>{
  const p=flat();p.p.angle=1.2;p.airTime=.8;p.tricks.beginAir(1.2);
  p.tricks.trackAir(1.2,.8,false);p._land(p.terrain(0),20);
  assert.equal(p.p.crashed,false);assert.ok(p.bodyContact().clearance>.006);
  assert.ok(p.events.some(e=>e.type==='land'));assert.equal(p.events.some(e=>e.type==='trick'),false);assert.equal(p.score,0);
});

test('both double flip directions are achievable on a generated ramp and bank after landing',()=>{
  for(const direction of [-1,1]){
    const p=new SnowPhysics({hazards:false,seed:214});for(let ticks=0;ticks<2400&&p.p.x<32&&!p.p.crashed;ticks++)p.update(1/240);
    advance(p,.6,{jump:true});p.update(1/240);const spin={origin:p.p.angle,direction,turns:2,completed:false};let landed=false;
    for(let i=0;i<1000&&!p.p.crashed;i++){
      const before=p.score;p.update(1/240,spinControl(p,spin));
      landed=p.events.some(e=>e.type==='land');
      if(landed)break;assert.equal(p.score,before);
    }
    assert.equal(landed,true);assert.equal(p.p.crashed,false);
    assert.equal(p.comboLabel,direction>0?'Двойное переднее сальто + Грэб':'Двойное заднее сальто + Грэб');
    assert.ok(p.score>500);
  }
});

test('a body collision on descent freezes the pose before the remaining part of the step',()=>{
  const p=flat();p.time=1;
  Object.assign(p.p,{x:0,angle:2.15,vx:5,vy:25,visualLean:-1,airPose:1,grounded:false});
  p.airTime=.8;
  p._airAngularVelocity=()=>0;p._refreshRiderPose();p.tricks.beginAir(p.p.angle);
  p.p.y=p.bodyContact(0,0,p.p.angle).clearance-.0065;
  assert.ok(p.bodyContact().clearance>.006);
  const original=p._crashBody.bind(p);let frozen;
  p._crashBody=contact=>{original(contact);frozen=[p.p.x,p.p.y,p.p.angle];};
  p._moveInAir(1/240,-1,false);
  assert.equal(p.p.crashed,true);assert.deepEqual([p.p.x,p.p.y,p.p.angle],frozen);
});
