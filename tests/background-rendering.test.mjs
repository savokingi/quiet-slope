import test from 'node:test';
import assert from 'node:assert/strict';
import {SnowScene} from '../scene.js';

class RecordedPath {
  constructor(){this.commands=[];}
  moveTo(...args){this.commands.push(['moveTo',...args]);}
  lineTo(...args){this.commands.push(['lineTo',...args]);}
  closePath(){this.commands.push(['closePath']);}
  quadraticCurveTo(...args){this.commands.push(['quadraticCurveTo',...args]);}
}
function recordingContext(){
  const ops=[];const c={ops,fillStyle:'',globalCompositeOperation:'source-over'};
  for(const method of ['save','restore','translate','scale','fill','fillRect','drawImage','clearRect','beginPath','rect','moveTo','lineTo','closePath','clip']){
    c[method]=(...args)=>ops.push({method,args,color:c.fillStyle,composite:c.globalCompositeOperation});
  }
  c.createLinearGradient=c.createRadialGradient=()=>({addColorStop(){}});
  return c;
}
function fixture(width=844,height=390){
  const made=[],context=recordingContext();
  const scene=new SnowScene(context,{Path2D:RecordedPath,createCanvas:(width,height)=>{
    const c=recordingContext(),canvas={width,height,getContext:()=>c};made.push(canvas);return canvas;
  }});scene.resize(width,height,1);scene.x=0;scene.elevation=0;
  return {scene,context,made};
}

test('neighbouring ridge tiles share the exact same world sampling grid',()=>{
  const {scene}=fixture();
  const ridge=(tile)=>{
    const path=scene.forestPath(tile,0,'forest'),end=path.commands.findIndex(c=>c[0]==='closePath');
    return new Map(path.commands.slice(1,end-1).map(([,x,y])=>[x+tile*1024,y]));
  };
  const left=ridge(0),right=ridge(1),shared=[...left.keys()].filter(x=>right.has(x));
  assert.ok(shared.length>=2);for(const x of shared)assert.equal(left.get(x),right.get(x));
});

test('a forest tile owns one bitmap and recolors in place without copying an alpha mask',()=>{
  const {scene,made}=fixture(),first=scene.forestRaster(0,2,'forest','#112233');
  assert.equal(made.length,1);assert.equal(first.mask,undefined);
  const c=first.canvas.getContext('2d');
  for(const color of ['#224466','#334455','#112233'])assert.equal(scene.forestRaster(0,2,'forest',color),first);
  assert.equal(made.length,1);assert.equal(c.ops.filter(op=>op.method==='drawImage'||op.method==='clearRect').length,0);
  assert.equal(c.ops.filter(op=>op.method==='fillRect'&&op.composite==='source-in').length,3);
  assert.equal(c.globalCompositeOperation,'source-over');
});

test('tall foreground trees use one uncropped vector span and retain their upper trunks',()=>{
  const {scene,context}=fixture(320,240);scene.elevation=-7;
  scene.drawWoodland(scene.palette(1),'pass');
  assert.ok([...scene.rasters.keys()].every(key=>key.split(':')[1]!=='4'));
  const fills=context.ops.filter(op=>op.method==='fill');assert.equal(fills.length,1);
  const path=fills[0].args[0];assert.ok(path.commands.some(c=>c[0]==='lineTo'&&c[2]<-1100));
  assert.ok(context.ops.filter(op=>op.method==='drawImage').every(op=>op.args.length===9&&op.args[1]===2&&op.args[3]===1024));
});

test('ridge fills continue below cropped tiles and overlap the next opaque layer',()=>{
  const {scene,context}=fixture(320,240);
  const palette=scene.palette(1),placement=scene.woodlandPlacement();
  scene.drawSky(palette,placement.skyBottom);
  scene.drawWoodland(palette,'pass',placement);
  const sky=context.ops.find(op=>op.method==='fillRect');
  assert.equal(sky.args[3],placement.skyBottom);
  assert.ok(placement.skyBottom<scene.height);
  for(let id=0;id<3;id++){
    const color=palette.forest[id],fill=context.ops.find(op=>op.method==='fillRect'&&op.color===color);
    const tiles=context.ops.filter(op=>op.method==='drawImage'&&op.color===color);
    assert.ok(fill);assert.equal(fill.args[0],0);assert.equal(fill.args[2],320);
    assert.ok(tiles.length);
    for(const {args} of tiles){
      assert.ok(args[6]+args[8]>=fill.args[1]);
      assert.ok(args[4]<=args[0].height);
    }
    const next=Math.min(scene.height,placement.layers[id+1].solidFrom);
    assert.ok(fill.args[1]+fill.args[3]>next);
  }
});

test('an opaque foreground bounds all deeper passes even when camera elevation changes',()=>{
  const {scene,context}=fixture(320,240);scene.elevation=15;
  const palette=scene.palette(1),placement=scene.woodlandPlacement();
  scene.drawSky(palette,placement.skyBottom);
  scene.drawWoodland(palette,'pass',placement);
  assert.deepEqual(placement.layers.slice(0,4).map(layer=>layer.bottom),[1,1,1,1]);
  const fills=context.ops.filter(op=>op.method==='fillRect');
  assert.ok(fills.some(op=>op.color===palette.forest[4]&&op.args[1]===0&&op.args[3]>=240));
  assert.ok(fills.filter(op=>palette.forest.slice(0,4).includes(op.color)).every(op=>op.args[1]+op.args[3]<=2));
  for(const {args} of context.ops.filter(op=>op.method==='drawImage')) {
    assert.ok(args[6]+args[8]<=1+scene.height/720);
  }
});

test('cropped trees preserve the five parallax speeds and aligned neighbouring tile edges',()=>{
  const {scene,context}=fixture();
  const palette=scene.palette(1);
  const offsets=[.025,.075,.18,.37,.7].map(speed=>100*speed);
  scene.drawWoodland(palette,'forest');
  const initial=context.ops.slice();
  scene.x+=100/scene.scale;scene.drawWoodland(palette,'forest');
  const moved=context.ops.slice(initial.length);
  for(let id=0;id<4;id++){
    const tiles=moved.filter(op=>op.method==='drawImage'&&op.color===palette.forest[id]);
    const origin=initial.find(op=>op.method==='drawImage'&&op.color===palette.forest[id]);
    assert.ok(origin&&tiles.length);
    assert.ok(Math.abs(origin.args[5]-tiles[0].args[5]-offsets[id])<1e-8);
  }
  const translate=ops=>ops.find(op=>op.method==='translate').args[0];
  assert.ok(Math.abs(translate(initial)-translate(moved)-offsets[4])<1e-8);
  scene.x=1020/(scene.scale*.025);context.ops.length=0;
  scene.drawWoodland(palette,'forest');
  const tiles=context.ops.filter(op=>op.method==='drawImage'&&op.color===palette.forest[0]);
  assert.equal(tiles.length,2);
  assert.equal(tiles[0].args[5]+tiles[0].args[7],tiles[1].args[5]);
  assert.equal(tiles[0].args[4],tiles[1].args[4]);
});

test('cache eviction frees cold bitmap stores and protects every currently visible tile',()=>{
  const {scene}=fixture();let visible,first;
  for(let i=0;i<32;i++){
    const value=scene.forestRaster(i,3,'forest','#112233');
    first??=value;
    visible=new Set([`forest:3:${i}`]);scene.trimForestRasters(visible);
    assert.equal(scene.rasters.get(`forest:3:${i}`),value);
  }
  const values=[...scene.rasters.values()];
  assert.ok(values.reduce((n,value)=>n+value.canvas.width*value.canvas.height,0)<=6*1024*1024);
  assert.ok(scene.rasters.size<18);
  assert.equal(first.canvas.width,1);assert.equal(first.canvas.height,1);
  // A wider active viewport may exceed the soft budget without evicting itself.
  const wide=fixture(7000,390);wide.scene.drawWoodland(wide.scene.palette(1),'forest');
  const count=wide.made.length;wide.scene.drawWoodland(wide.scene.palette(1),'forest');
  assert.equal(wide.made.length,count);
});

test('powder occlusion matches the old rectangular overlay on a crest near the viewport edge',()=>{
  const {scene,context}=fixture(320,240);
  scene.x=-.8;
  scene.y=1.1;
  const physics={p:{x:0,angle:0,grounded:true,snowSink:.12,noseSink:.15},terrain:x=>({y:2+x*x})};
  const patch=scene.snowOcclusionPatch(physics);
  assert.ok(patch);
  assert.equal(patch.left,0);
  const right=patch.left+patch.width;
  const previousOutline=Array.from({length:17},(_,index)=>{
    const x=patch.from+(patch.to-patch.from)*index/16;
    return [scene.sx(x),scene.sy(physics.terrain(x).y)];
  });
  previousOutline.push([right,patch.bottom],[patch.left,patch.bottom]);
  assert.ok(previousOutline.some(([x,y])=>x>0&&x<right&&y<patch.top));
  assert.ok(previousOutline.some(([x])=>x<0));

  scene.clipBuriedSnow(patch,physics);
  const hole=context.ops.filter(op=>op.method==='moveTo'||op.method==='lineTo').map(op=>op.args);
  assert.deepEqual(context.ops.find(op=>op.method==='clip').args,['evenodd']);
  assert.ok(hole.some(([x,y])=>x>0&&x<right&&y===patch.top));
  assert.ok(hole.every(([x,y])=>x>=patch.left&&x<=right&&y>=patch.top&&y<=patch.bottom));

  const contains=(outline,x,y)=> {
    let contained=false;
    for(let i=0;i<outline.length;i++){
      const [x0,y0]=outline[i],[x1,y1]=outline[(i+1)%outline.length];
      if((y0>y)!==(y1>y)&&x<x0+(x1-x0)*(y-y0)/(y1-y0))contained=!contained;
    }
    return contained;
  };
  for(let y=.5;y<patch.bottom+2;y++) {
    for(let x=.5;x<right+2;x++) {
      const oldOverlay=x<right&&y>=patch.top&&y<patch.bottom&&contains(previousOutline,x,y);
      assert.equal(contains(hole,x,y),oldOverlay,`visibility differs at ${x}, ${y}`);
    }
  }
});
