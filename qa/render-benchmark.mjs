import {createRequire} from 'node:module';
import {mkdirSync,writeFileSync} from 'node:fs';
import {SnowPhysics} from '../physics.js';
import {SnowScene} from '../scene.js';

const require=createRequire(import.meta.url);
const {createCanvas,Path2D}=require(process.env.CANVAS_MODULE||'C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1123-915-0_26.1123.915.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/@napi-rs/canvas');
const tag=process.argv[2]||'current',frames=Number(process.env.BENCH_FRAMES)||60;
const directory=new URL(`../.deploy/perf-${tag}/`,import.meta.url);mkdirSync(directory,{recursive:true});
const percentile=(values,p)=>[...values].sort((a,b)=>a-b)[Math.min(values.length-1,Math.floor(values.length*p))];
const cases=[];
for(const [name,width,height,dpr,changing] of [
  ['phone',844,390,1.5,false],['laptop',1366,768,1,false],['retina',1440,900,2,false],['changing-light',844,390,1.5,true],
]){
  const canvas=createCanvas(Math.round(width*dpr),Math.round(height*dpr)),ctx=canvas.getContext('2d');
  const scene=new SnowScene(ctx,{createCanvas,Path2D}),physics=new SnowPhysics({seed:214,hazards:false});scene.resize(width,height,dpr);
  const stages={};
  for(const key of ['camera','drawSky','drawWoodland','drawGround','drawLight','snowOcclusionPatch','clipBuriedSnow','drawRider','drawSnow']){
    const raw=scene[key].bind(scene);scene[key]=(...args)=>{const start=performance.now();const result=raw(...args);(stages[key]??=[]).push(performance.now()-start);return result;};
  }
  const samples=[];
  for(let i=0;i<frames+8;i++){
    physics.update(1/60,{lean:0,brake:false,jumpPressed:false});
    const start=performance.now();
    scene.draw({physics,state:'playing',dt:1/60,clock:i/60,skyValue:changing?1.35+i/600:1});
    ctx.getImageData(0,0,1,1); // Drain queued raster work identically in both runs.
    const elapsed=performance.now()-start;if(i>=8)samples.push(elapsed);
  }
  const result={name,width,height,dpr,frames,median:percentile(samples,.5),p95:percentile(samples,.95),mean:samples.reduce((a,b)=>a+b)/samples.length,
    stages:Object.fromEntries(Object.entries(stages).map(([k,v])=>[k,{median:percentile(v.slice(8),.5),p95:percentile(v.slice(8),.95)}]))};
  cases.push(result);writeFileSync(new URL(`${name}.png`,directory),canvas.toBuffer('image/png'));
  console.log(JSON.stringify(result));
}
// Static reference: no random snow emission, identical camera and rider pose.
const canvas=createCanvas(1366,768),scene=new SnowScene(canvas.getContext('2d'),{createCanvas,Path2D});scene.resize(1366,768,1);
scene.draw({physics:new SnowPhysics({seed:214,hazards:false}),state:'menu',dt:0,clock:2.5,skyValue:1.35});
writeFileSync(new URL('reference.png',directory),canvas.toBuffer('image/png'));
writeFileSync(new URL('results.json',directory),JSON.stringify({backend:'napi-rs Canvas CPU; comparative workload, not browser FPS',cases},null,2));
