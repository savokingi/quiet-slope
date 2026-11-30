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
  for(const method of ['save','restore','translate','scale','fill','fillRect','drawImage','clearRect']){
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

test('each ridge continues opaquely below the raster instead of exposing a horizontal cut',()=>{
  const {scene,context}=fixture(320,240);scene.elevation=15;const palette=scene.palette(1);
  scene.drawWoodland(palette,'pass');
  for(const color of palette.forest.slice(0,4)){
    const fill=context.ops.find(op=>op.method==='fillRect'&&op.color===color);
    assert.ok(fill);assert.equal(fill.args[0],0);assert.equal(fill.args[2],320);
    assert.ok(fill.args[1]+fill.args[3]>240);
  }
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
