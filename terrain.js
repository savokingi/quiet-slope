const TERRAIN_TYPES = ['rollers', 'kicker', 'bowl', 'table', 'double', 'drop', 'powder'];
const TERRAIN_NAMES = { rollers:'Лесные волны', kicker:'Снежный карниз', bowl:'Широкая ложбина', table:'Снежное плато', double:'Двойной перегиб', drop:'Ступень склона', powder:'Открытый пухляк', opening:'Разминка' };
function terrainSeed(value) {
  let hash=2166136261;
  for(const character of String(value))hash=Math.imul(hash^character.codePointAt(0),16777619);
  return hash>>>0;
}
function terrainNoise(seed,index) {
  let value=seed^Math.imul(index,0x9e3779b1);
  value=Math.imul(value^(value>>>16),0x21f0aaad);
  value=Math.imul(value^(value>>>15),0x735a2d97);
  return ((value^(value>>>15))>>>0)/0x100000000;
}
function terrainStep(x,start,width) {
  const t=Math.max(0,Math.min(1,(x-start)/width));
  return [t*t*t*(10+t*(-15+6*t)),30*t*t*(1-t)*(1-t)/width,60*t*(1-t)*(1-2*t)/(width*width)];
}

// Sections have different lengths and riding rhythms. Every shape meets its neighbours at C² boundaries.
export class SnowTerrain {
  constructor(seed,profile='forest',grade=.22) {
    this.seed=terrainSeed(seed);this.profile=profile;this.grade=grade;
    this.power=profile==='pass'?1.22:profile==='ridge'?1.1:1;
    this.sections=[{start:0,end:28,type:'opening',features:[{shape:'bump',center:14,width:12,height:-.22,kind:'flow'}]}];
    this.cursor=0;
  }
  random(index){return terrainNoise(this.seed,index);}
  extend(x) {
    while(this.sections.at(-1).end<=x+3){
      const index=this.sections.length,previous=this.sections.at(-1),r=n=>this.random(index*53+n);
      let type=index===1?'kicker':TERRAIN_TYPES[Math.floor(r(1)*TERRAIN_TYPES.length)];
      if(type===previous.type)type=TERRAIN_TYPES[(TERRAIN_TYPES.indexOf(type)+2)%TERRAIN_TYPES.length];
      const start=previous.end,length=type==='powder'?35+r(2)*16:36+r(2)*25;
      const features=[],power=this.power*(.88+r(3)*.22);
      const bump=(center,width,height,kind)=>features.push({shape:'bump',center:start+center,width,height:height*power,kind});
      const shelf=(left,rise,flat,fall,height,kind)=>features.push({shape:'shelf',left:start+left,rise,flat,fall,height:height*power,kind});
      switch(type){
        case 'rollers': {
          const count=2+Math.floor(r(4)*2),spacing=(length-8)/count;
          for(let n=0;n<count;n++)bump(5+spacing*(n+.5),Math.min(5.9,spacing*.43),-(1.15+r(5+n)*.7),'roller');
          break;
        }
        case 'kicker':
          shelf(6,5.5+r(4)*1.2,0,5.2,-(1.8+r(5)*.4),'kicker');
          bump(length-8,6,.35,'landing');break;
        case 'bowl':
          bump(length*.5,length*.43,2.2+r(4)*1.1,'bowl');break;
        case 'table':
          shelf(6,8,8+r(4)*6,5,-(1.1+r(5)*.6),'table');break;
        case 'double':
          bump(12,5.4,-(1.2+r(4)*.4),'roller');
          bump(25+r(5)*4,5.9,-(1.35+r(6)*.45),'roller');break;
        case 'drop':
          shelf(6,4.5,5,20,2+r(4)*.9,'drop');break;
        case 'powder':
          bump(length*.43,length*.35,-.45-r(4)*.3,'powder');break;
      }
      this.sections.push({start,end:start+length,type,features});
    }
  }
  section(x) {
    if(x<0)return this.sections[0];
    this.extend(x);
    let section=this.sections[this.cursor];
    if(x<section.start||x>=section.end){
      let low=0,high=this.sections.length-1;
      while(low<high){const mid=(low+high+1)>>1;if(this.sections[mid].start<=x)low=mid;else high=mid-1;}
      this.cursor=low;section=this.sections[low];
    }
    return section;
  }
  sample(x) {
    const section=this.section(x);
    let y=this.grade*x,slope=this.grade,second=0,kind='flow';
    for(const feature of section.features){
      if(feature.shape==='bump'){
        const u=(x-feature.center)/feature.width;
        if(Math.abs(u)>=1)continue;
        const q=1-u*u;
        y+=feature.height*q*q*q;
        slope-=6*feature.height*u*q*q/feature.width;
        second-=6*feature.height*q*(1-5*u*u)/(feature.width*feature.width);
        kind=feature.kind;
      }else{
        const a=terrainStep(x,feature.left,feature.rise),b=terrainStep(x,feature.left+feature.rise+feature.flat,feature.fall);
        y+=feature.height*a[0]*(1-b[0]);
        slope+=feature.height*(a[1]*(1-b[0])-a[0]*b[1]);
        second+=feature.height*(a[2]*(1-b[0])-2*a[1]*b[1]-a[0]*b[2]);
        if(x>feature.left&&x<feature.left+feature.rise+feature.flat+feature.fall)kind=feature.kind;
      }
    }
    return {y,slope,curvature:second/(1+slope*slope)**1.5,angle:Math.atan(slope),kind,section:section.type,label:TERRAIN_NAMES[section.type]};
  }
  height(x){
    let y=this.grade*x;
    for(const feature of this.section(x).features){
      if(feature.shape==='bump'){
        const u=(x-feature.center)/feature.width;
        if(Math.abs(u)<1){const q=1-u*u;y+=feature.height*q*q*q;}
      }else{
        const a=Math.max(0,Math.min(1,(x-feature.left)/feature.rise));
        const b=Math.max(0,Math.min(1,(x-feature.left-feature.rise-feature.flat)/feature.fall));
        y+=feature.height*(a*a*a*(10+a*(-15+6*a)))*(1-b*b*b*(10+b*(-15+6*b)));
      }
    }
    return y;
  }
}
