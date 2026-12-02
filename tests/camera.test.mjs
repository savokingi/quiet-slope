import test from 'node:test';
import assert from 'node:assert/strict';
import {SnowPhysics} from '../physics.js';
import {SnowScene} from '../scene.js';

test('adaptive raster density preserves the current camera position',()=>{
  const physics=new SnowPhysics({hazards:false}),camera=new SnowScene(null);
  camera.resize(844,390,2);camera.camera(1/60,physics,'playing');
  const position={x:camera.x,y:camera.y,elevation:camera.elevation};
  assert.equal(camera.ready,true);
  camera.resize(844,390,1.44);
  assert.equal(camera.ready,true);
  assert.deepEqual({x:camera.x,y:camera.y,elevation:camera.elevation},position);
  camera.resize(390,844,1.44);
  assert.equal(camera.ready,false);
});

test('the camera keeps the snow in view during an ollie',()=>{
  const p=new SnowPhysics({hazards:false,seed:214}),camera=new SnowScene(null);camera.resize(844,390,1);
  camera.camera(1/60,p,'playing');p.update(1/120,{jumpPressed:true});
  for(let i=0;i<100;i++){
    p.update(1/120);camera.camera(1/120,p,'playing');
    const snow=camera.sy(p.terrain(p.p.x).y),board=camera.sy(p.p.y);
    assert.ok(snow>390*.56&&snow<390*.88,'jump must not push the landing area out of frame');
    assert.ok(board>70&&board<390*.88,'rider must remain visible');
  }
});

test('vertical parallax removes the long descent trend instead of sending the forest off screen',()=>{
  const p={grade:.22,p:{x:0,y:0,grounded:true},massMotion(){return {...this.p,vx:7,vy:1.54};},terrain(x){return{y:this.grade*x,slope:this.grade};}};
  const camera=new SnowScene(null);camera.resize(1280,590,1);
  for(let i=0;i<3600;i++){p.p.x=i/6;p.p.y=p.grade*p.p.x;camera.camera(1/60,p,'playing');assert.ok(Math.abs(camera.elevation)<2);}
  assert.ok(Math.abs(camera.sy(p.p.y)-590*.73)<60);
});

test('a high rotating rider stays fully visible when the landing drops far below the jump',()=>{
  for(const [w,h] of [[1280,590],[844,390],[390,844],[320,568]]){
    const p=new SnowPhysics({hazards:false}),camera=new SnowScene(null);camera.resize(w,h,1);camera.camera(1/60,p,'playing');
    p.p.grounded=false;p.p.y-=8;
    for(let i=0;i<120;i++){
      p.p.angle=i*.08;p._refreshRiderPose();camera.camera(1/60,p,'playing');
      const bounds=p.riderBounds();assert.ok(camera.sy(bounds.top)>=17.99);assert.ok(camera.sy(bounds.bottom)<h*.88);
    }
  }
});
