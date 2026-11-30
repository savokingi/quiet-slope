export const SNOW_MATERIALS = Object.freeze({
  packed:Object.freeze({kind:'packed',label:'Укатанный снег',drag:.14,speedDrag:.010,grip:.95,brake:1,softness:.28,depth:.025,tipResistance:.14}),
  powder:Object.freeze({kind:'powder',label:'Пухляк',drag:.46,speedDrag:.018,grip:.68,brake:1.25,softness:.86,depth:.30,tipResistance:.9}),
  ice:Object.freeze({kind:'ice',label:'Лёд',drag:.025,speedDrag:.004,grip:.2,brake:.28,softness:.03,depth:.005,tipResistance:.025}),
});
function snowKind(course,section){
  if(section.type==='opening'||section.type==='kicker'||section.type==='table')return 'packed';
  if(section.type==='powder'||section.type==='bowl')return 'powder';
  const chance=course.profile==='pass'?.7:course.profile==='ridge'?.5:.35;
  return course.random(Math.round(section.start*37)+137)<chance?'ice':'packed';
}
function snowBlend(t){t=Math.max(0,Math.min(1,t));return t*t*(3-2*t);}

// Material changes are tied to the seeded world and blended across six metres, not switched per frame.
export function sampleSnow(course,x){
  const section=course.section(x),index=x<0?0:course.cursor;
  course.extend(x+8);
  let from=section,to=section,amount=0;
  if(index>0&&x<section.start+3){from=course.sections[index-1];amount=snowBlend((x-section.start+3)/6);}
  else if(x>section.end-3){to=course.sections[index+1];amount=snowBlend((x-section.end+3)/6);}
  const first=snowKind(course,from),second=snowKind(course,to);
  const weights={packed:0,powder:0,ice:0};weights[first]+=1-amount;weights[second]+=amount;
  const kind=Object.keys(weights).reduce((a,b)=>weights[a]>=weights[b]?a:b);
  const result={kind,label:SNOW_MATERIALS[kind].label,weights};
  for(const key of ['drag','speedDrag','grip','brake','softness','depth','tipResistance']){
    result[key]=SNOW_MATERIALS[first][key]*(1-amount)+SNOW_MATERIALS[second][key]*amount;
  }
  return result;
}

// Stateful contact with the soft top layer, edge traction and a loaded firm base.
// The outputs describe forces/penetration; they never decide whether a rider falls.
export function snowContactStep(snow,{speed,lean,brake,pressure,charge=0,compaction=0,snowSink=0,noseSink=0,edgeSlip=0,springLoad=0,dt}) {
  const limit=(value,min=0,max=1)=>Math.min(max,Math.max(min,value));
  const powder=snow.weights?.powder??Number(snow.kind==='powder');
  const ice=snow.weights?.ice??Number(snow.kind==='ice');
  const packed=snow.weights?.packed??Number(snow.kind==='packed');
  const velocity=Math.abs(speed);
  // Planing lift grows with speed; without it the rider settles into the loose layer.
  // This is damped compaction, not a spring that can launch the rider upwards.
  const planing=velocity*velocity/(velocity*velocity+25);
  const immersionTarget=powder*snow.depth*limit(.22+.18*(1-planing)+Math.max(pressure-1,0)*.07+compaction*.12,.18,.56)
    +packed*(.006+.007*limit(Math.max(pressure-1,0)+charge));
  const immersion=Math.min(powder*snow.depth*.56+packed*.013,snowSink+(immersionTarget-snowSink)*(-Math.expm1(-6*dt)));
  const sinkTarget=powder*limit(.015+Math.max(lean,0)*.26+Math.max(pressure-1,0)*.025
    -Math.max(-lean,0)*.28-velocity*.006,0,snow.depth*.70);
  const sink=Math.min(powder*snow.depth*.70,noseSink+(sinkTarget-noseSink)*(-Math.expm1(-(sinkTarget>noseSink?4:7)*dt)));
  const demand=Number(brake)*(.30+velocity*.045)+Math.abs(lean)*.25;
  const slipTarget=ice*limit(demand-.20);
  const slip=edgeSlip+(slipTarget-edgeSlip)*(-Math.expm1(-(slipTarget>edgeSlip?5:3)*dt));
  const springTarget=packed*limit(charge*.85+Math.max(pressure-1,0)*.3);
  const spring=springLoad+(springTarget-springLoad)*(-Math.expm1(-8*dt));
  const noseDrag=powder*limit(sink/.18,0,1.5)**2*(.45+velocity*velocity*.032);
  return {snowSink:immersion,noseSink:sink,edgeSlip:slip,springLoad:spring,noseDrag};
}
