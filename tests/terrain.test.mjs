import test from 'node:test';
import assert from 'node:assert/strict';
import {SnowTerrain} from '../terrain.js';
import {SnowPhysics} from '../physics.js';

test('terrain sections vary in rhythm, length and shape, with no adjacent repeats',()=>{
  const a=new SnowTerrain(214),b=new SnowTerrain(214),other=new SnowTerrain(581);
  for(let x=-10;x<1600;x+=.7){
    assert.deepEqual(a.sample(x),b.sample(x));
    assert.ok(Math.abs(a.height(x)-a.sample(x).y)<1e-10,'the collision height path must match the analytic terrain');
  }
  assert.notDeepEqual(a.sample(240),other.sample(240));
  const sections=a.sections.slice(1,-1);
  assert.equal(new Set(sections.map(s=>s.type)).size,7);
  assert.ok(new Set(sections.map(s=>Math.round(s.end-s.start))).size>12);
  for(let i=1;i<sections.length;i++)assert.notEqual(sections[i].type,sections[i-1].type);
  const samples=[-10,0,39,240,1200,38,900,3];
  for(const x of samples)assert.deepEqual(a.sample(x),new SnowTerrain(214).sample(x));
});

test('all section seams and internal feature transitions preserve height, slope and curvature',()=>{
  const terrain=new SnowTerrain('seams');terrain.extend(1800);
  const points=terrain.sections.flatMap(s=>[s.start,s.end,...s.features.flatMap(f=>f.shape==='bump'?[f.center-f.width,f.center+f.width]:[f.left,f.left+f.rise,f.left+f.rise+f.flat,f.left+f.rise+f.flat+f.fall])]);
  for(const x of points){
    const before=terrain.sample(x-.00001),after=terrain.sample(x+.00001);
    assert.ok(Math.abs(after.y-before.y)<.0001);
    assert.ok(Math.abs(after.slope-before.slope)<.0001);
    assert.ok(Math.abs(after.curvature-before.curvature)<.0001);
  }
});

test('route profiles preserve descent and increase feature height for the same seed',()=>{
  const profiles=['forest','ridge','pass'],routes=profiles.map(profile=>new SnowPhysics({seed:123,profile}));
  assert.deepEqual(routes.map(p=>p.grade),[.22,.24,.26]);
  const heights=routes.map(p=>Math.max(...Array.from({length:120},(_,i)=>{const x=34+i*.1;return p.grade*x-p.terrain(x).y;})));
  assert.ok(heights[0]<heights[1]&&heights[1]<heights[2]);
  for(const p of routes)assert.ok(p.terrain(1200).y-p.terrain(0).y>250);
  assert.deepEqual(new SnowPhysics({seed:123,profile:'invalid'}).terrain(39),routes[0].terrain(39));
});
