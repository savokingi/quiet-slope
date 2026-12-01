import { SnowTerrain } from './terrain.js';
import { TrickScoring } from './tricks.js';
import { makeRiderPose, riderCollisionShapes, riderBoardScale } from './rider-pose.js';
import { sampleSnow, snowContactStep } from './snow.js';
import { CourseObstacles, obstacleGrindSurface } from './obstacles.js';
import { capsuleSeparation } from './collision.js';
import { riderMassProperties, airRotationStep } from './air-motion.js';
import { createCrashMotion, stepCrashMotion } from './crash-motion.js';

const STEP = 1 / 240;
const GRAVITY = 13;
const JUMP_SPEED = 5.5;
const JUMP_BUFFER = 0.15;
const BOARD_LENGTH = 1.85;
const BOARD_THICKNESS = 0.075;
const BOARD_BOTTOM = 0.04;
const BOARD_RADIUS = BOARD_THICKNESS / 2;
export const BOARD_GEOMETRY = Object.freeze({
  halfLength: BOARD_LENGTH / 2,
  baseHalfLength: 0.725,
  baseY: BOARD_BOTTOM,
  thickness: BOARD_THICKNESS,
  baseCenterY: BOARD_BOTTOM - BOARD_RADIUS,
  tipCenterX: BOARD_LENGTH / 2 - BOARD_RADIUS,
  tipCenterY: -0.09,
  tipControlX: 0.855,
});

const { baseHalfLength, baseCenterY, tipCenterX, tipCenterY, tipControlX } = BOARD_GEOMETRY;
const boardTips = [0.25, 0.5, 0.75, 1].map((t) => [
  (1 - t) ** 2 * baseHalfLength + 2 * (1 - t) * t * tipControlX + t ** 2 * tipCenterX,
  baseCenterY + t ** 2 * (tipCenterY - baseCenterY),
]);
const BOARD_PROFILE = [
  ...boardTips.map(([x, y]) => [-x, y]),
  ...Array.from({ length: 13 }, (_, index) => [(index / 6 - 1) * baseHalfLength, baseCenterY]),
  ...boardTips,
];
const CONTACT_MARGIN = 0.004;
const BODY_SKIN = .006;
const BODY_ROUND_SAMPLES = [-.95,-.7,0,.7,.95].map(f=>[f,Math.sqrt(1-f*f)]);

const PROFILES = {
  forest: {
    startSpeed: 7, maxSpeed: 10.5, drag: 0.012, grade: 0.22,
  },
  ridge: {
    startSpeed: 7.3, maxSpeed: 11.2, drag: 0.011, grade: 0.24,
  },
  pass: {
    startSpeed: 7.9, maxSpeed: 12, drag: 0.010, grade: 0.26,
  },
};

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const wrapAngle = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle));

export class SnowPhysics {
  constructor({ seed = 42, profile = 'forest', hazards = true, landingRealism = true } = {}) {
    this.hazardsEnabled=hazards;
    this.setLandingRealism(landingRealism);
    this.reset(seed, profile);
  }

  setLandingRealism(enabled) {
    this.landingRealism = Boolean(enabled);
  }

  reset(seed = this.seed, profile = this.profile) {
    this.seed = seed;
    this.profile = Object.hasOwn(PROFILES, profile) ? profile : 'forest';
    this._profile = PROFILES[this.profile];
    this.course = new SnowTerrain(seed, this.profile, this._profile.grade);
    this.obstacles = new CourseObstacles(this.course);
    this._boardScale=1;
    this.p=null;
    const start = this.terrain(0);
    this.p = {
      x: 0,
      y: this.supportY(0, start.angle),
      vx: this._profile.startSpeed,
      vy: this._profile.startSpeed * start.slope,
      angle: start.angle,
      angularVelocity: 0,
      spinLoad: 0,
      grounded: true,
      crouch: 0,
      grab: 0,
      pressure: 1,
      tailPress: 0,
      manual: false,
      grinding: false,
      onObstacle: false,
      grindTurn: 0,
      grindBalance: 0,
      visualLean: 0,
      visualCrouch: .22,
      airPose: 0,
      balancePivot: 0,
      balanceRisk: 0,
      compaction: 0,
      snowSink: 0,
      noseSink: 0,
      snowPlough: 0,
      noseDrag: 0,
      edgeSlip: 0,
      springLoad: 0,
      sprayIntensity: 0,
      snow: this.snowAt(0),
      crashed: false,
      falling: false,
      crashReason: '',
    };
    this.distance = 0;
    this.score = 0;
    this.airTime = 0;
    this.comboLabel = '';
    this.tricks = new TrickScoring();
    this.jumpCharge = 0;
    this.events = [];
    this.time = 0;
    this._remainder = 0;
    this.clearInput();
    this._contactGrace = 0;
    this._coyote = 0;
    this._obstacleCooldown=0;
    this._grindCooldown=0;this._grindItem=null;this._grindBalanceVelocity=0;
    this._airOriginGrind=null;
    this._scoredGrinds=new Set();
    this._landableLogs=new Set();
    this._airSteering=0;
    this.crashMotion=null;this._fallCause='';this._fallKind='';this._fallSolidLogs=new Set();
    this._refreshRiderPose();
  }

  clearInput() {
    this._jumpHeld = false;
    this._grindHeld = false;
    this._bufferedJump = 0;
    this._bufferedPower = 0;
    this._charging = false;
    this.jumpCharge = 0;
  }

  get grade() {
    return this._profile.grade;
  }

  _height(x) { return this.course.height(x); }
  snowAt(x) { return sampleSnow(this.course,x); }
  obstaclesBetween(left,right) { return this.hazardsEnabled?this.obstacles.between(left,right):[]; }

  _solidObstacles(left,right) {
    return this.obstaclesBetween(left,right).filter(item=>item.kind!=='log'
      ||!this.p.grounded&&(this._grindItem?.id===item.id||this._landableLogs.has(item.id)));
  }

  _armLogLandings(x,y,angle) {
    if(this.p.grounded||this.p.onObstacle)return;
    for(const item of this.obstaclesBetween(x-1.1,x+1.1)){
      if(item.kind!=='log'||this._landableLogs.has(item.id))continue;
      const support=this._grindSupport(x,angle,item);
      if(!support||y>=support.y-.000001)continue;
      const cos=Math.cos(angle),sin=Math.sin(angle),metric=Math.hypot(1,support.slope);
      const top=this._obstacleTop(item,(item.a[0]+item.b[0])*.5);
      let clear=true;
      for(const shape of this._bodyShapes)for(const point of [shape.a,shape.b]){
        const px=x+point[0]*cos-point[1]*sin,py=y+point[0]*sin+point[1]*cos;
        if((top.y+support.slope*(px-(item.a[0]+item.b[0])*.5)-py)/metric-shape.radius<BODY_SKIN)clear=false;
      }
      if(clear)this._landableLogs.add(item.id);
    }
  }

  _obstacleTop(item,x) {
    if(item.kind==='log'){
      const slope=(item.b[1]-item.a[1])/(item.b[0]-item.a[0]),shift=item.radius*slope/Math.hypot(1,slope);
      if(x<item.a[0]+shift||x>item.b[0]+shift)return null;
    }
    return obstacleGrindSurface(item,x);
  }

  terrain(x) {
    const description = this.course.sample(x);
    const y = this._height(x);
    const sample = 0.04;
    const slope = (this._height(x + sample) - this._height(x - sample)) / (2 * sample);
    const second = (this._height(x + sample) - 2*y + this._height(x - sample))/(sample*sample);
    return { ...description, y, slope, angle: Math.atan(slope), curvature:second/(1+slope*slope)**1.5 };
  }

  // The same origin and base dimensions as the rendered board.
  supportY(x, angle, {snowSink=this.p?.snowSink||0,noseSink=this.p?.noseSink||0,contact=null}={}) {
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    const radiusX = BOARD_RADIUS * 0.6;
    const radiusY = BOARD_RADIUS * 0.8;
    let y = Infinity;
    for (const [along, down] of BOARD_PROFILE) {
      const sampleX = x + along * this._boardScale * cosine - down * sine;
      const sampleY = along * this._boardScale * sine + down * cosine;
      const burial=snowSink+noseSink*clamp((along/baseHalfLength+.3)/1.3,0,1)**2;
      let groundX=sampleX,radius=BOARD_RADIUS,floor=this._height(sampleX)-radius;
      const left=this._height(sampleX-radiusX)-radiusY,right=this._height(sampleX+radiusX)-radiusY;
      if(left<floor){floor=left;groundX=sampleX-radiusX;radius=radiusY;}
      if(right<floor){floor=right;groundX=sampleX+radiusX;radius=radiusY;}
      const candidate=floor+burial-sampleY;
      if(candidate<y){
        y=candidate;
        if(contact)Object.assign(contact,{along,rx:sampleX-x,ry:sampleY,x:groundX,y:floor+radius+burial});
      }
    }
    return y - CONTACT_MARGIN;
  }

  _refreshRiderPose(preserveCentre=false) {
    const p=this.p;
    const oldMass=p.massProperties,oldMotion=oldMass?this.massMotion():null;
    this._boardScale=riderBoardScale(p.grindTurn);
    p.riderPose=makeRiderPose({crouch:p.visualCrouch,lean:p.visualLean,air:p.airPose,
      speed:oldMotion?.vx??p.vx,clock:this.time,charge:this.jumpCharge,grab:p.grab,tailPress:p.tailPress,grind:p.grindTurn,boardGeometry:BOARD_GEOMETRY});
    this._bodyShapes=riderCollisionShapes(p.riderPose);
    p.massProperties=riderMassProperties(p.riderPose);
    if(preserveCentre&&oldMotion&&!p.grounded&&!p.onObstacle){
      p.angularVelocity=clamp(p.angularVelocity*oldMass.inertia/p.massProperties.inertia,-14,14);
      const {x,y}=this._massOffset(p.angle);
      p.x=oldMotion.x-x;p.y=oldMotion.y-y;
      p.vx=oldMotion.vx+p.angularVelocity*y;p.vy=oldMotion.vy-p.angularVelocity*x;
    }
  }

  _massOffset(angle=this.p.angle) {
    const mass=this.p.massProperties,cos=Math.cos(angle),sin=Math.sin(angle);
    return {x:mass.x*cos-mass.y*sin,y:mass.x*sin+mass.y*cos};
  }

  massMotion() {
    const p=this.p,r=this._massOffset();
    return {x:p.x+r.x,y:p.y+r.y,vx:p.vx-p.angularVelocity*r.y,vy:p.vy+p.angularVelocity*r.x};
  }

  riderBounds() {
    const p=this.p,cos=Math.cos(p.angle),sin=Math.sin(p.angle);
    let top=Infinity,bottom=-Infinity;
    for(const shape of this._bodyShapes)for(const point of [shape.a,shape.b]){
      const y=p.y+point[0]*sin+point[1]*cos;
      top=Math.min(top,y-shape.radius);bottom=Math.max(bottom,y+shape.radius);
    }
    for(const [along,down] of BOARD_PROFILE){
      const y=p.y+along*this._boardScale*sin+down*cos;
      top=Math.min(top,y-BOARD_RADIUS);bottom=Math.max(bottom,y+BOARD_RADIUS);
    }
    return {top,bottom};
  }

  projectAir(time,omega=this.p.angularVelocity) {
    const p=this.p,mass=this.massMotion(),angle=p.angle+omega*time,r=this._massOffset(angle);
    return {x:mass.x+mass.vx*time-r.x,y:mass.y+mass.vy*time+.5*GRAVITY*time*time-r.y,angle,
      vx:mass.vx+omega*r.y,vy:mass.vy+GRAVITY*time-omega*r.x};
  }

  bodyContact(x=this.p.x,y=this.p.y,angle=this.p.angle,motion=this.p) {
    const cos=Math.cos(angle),sin=Math.sin(angle);
    let clearance=Infinity,part='body',nx=0,ny=-1,obstacle=null;
    const obstacles=this._solidObstacles(x-3,x+3);
    for(const shape of this._bodyShapes){
      const ax=shape.a[0]*cos-shape.a[1]*sin,ay=shape.a[0]*sin+shape.a[1]*cos;
      const bx=shape.b[0]*cos-shape.b[1]*sin,by=shape.b[0]*sin+shape.b[1]*cos;
      const count=Math.max(1,Math.ceil(Math.hypot(bx-ax,by-ay)/.14));
      for(let i=0;i<=count;i++){
        const t=i/count,cx=x+ax+(bx-ax)*t,cy=y+ay+(by-ay)*t;
        for(const [side,bottom] of BODY_ROUND_SAMPLES){
          // Boots and the bottom of a shin can enter loose snow. Knees, hands
          // and the torso still collide with its visible upper surface.
          const softCuff=shape.part==='leg'&&shape.a[1]>-.38&&shape.b[1]>-.38
            ?(this.p.snow?.weights.powder||0)*(this.p.snow?.depth||0)*.64:0;
          const gap=this._height(cx+side*shape.radius)+softCuff-(cy+bottom*shape.radius);
          if(gap<clearance){clearance=gap;part=shape.part;nx=0;ny=-1;obstacle=null;}
        }
      }
      for(const item of obstacles){
        if(item.kind==='log'){
          for(let i=0;i<=count;i++){
            const t=i/count,rx=ax+(bx-ax)*t,ry=ay+(by-ay)*t,cx=x+rx,cy=y+ry;
            const top=this._obstacleTop(item,cx);if(!top)continue;
            const metric=Math.hypot(1,top.slope),normalX=top.slope/metric,normalY=-1/metric;
            const normalSpeed=(motion.vx-motion.angularVelocity*ry)*normalX+(motion.vy+motion.angularVelocity*rx)*normalY;
            if(!this.p.onObstacle&&normalSpeed>=0)continue;
            const gap=(top.y-cy)/metric-shape.radius;
            if(gap<clearance){clearance=gap;part=shape.part;nx=normalX;ny=normalY;obstacle=item;}
          }
          continue;
        }
        const contact=capsuleSeparation([x+ax,y+ay],[x+bx,y+by],shape.radius,item.a,item.b,item.radius);
        if(contact.clearance<clearance){clearance=contact.clearance;part=shape.part;nx=contact.nx;ny=contact.ny;obstacle=item;}
      }
    }
    return {clearance,part,nx,ny,obstacle};
  }

  boardContact(x=this.p.x,y=this.p.y,angle=this.p.angle,motion=this.p){
    const items=this._solidObstacles(x-1.1,x+1.1),cos=Math.cos(angle),sin=Math.sin(angle);
    let result={clearance:Infinity};
    for(const [along,down] of BOARD_PROFILE){
      const point=[x+along*this._boardScale*cos-down*sin,y+along*this._boardScale*sin+down*cos];
      for(const obstacle of items){
        let contact;
        if(obstacle.kind==='log'){
          const top=this._obstacleTop(obstacle,point[0]);if(!top)continue;
          const metric=Math.hypot(1,top.slope),nx=top.slope/metric,ny=-1/metric;
          const normalSpeed=(motion.vx-motion.angularVelocity*(point[1]-y))*nx+(motion.vy+motion.angularVelocity*(point[0]-x))*ny;
          if(!this.p.onObstacle&&normalSpeed>=0)continue;
          contact={clearance:(top.y-point[1])/metric-BOARD_RADIUS,nx,ny};
        }else contact=capsuleSeparation(point,point,BOARD_RADIUS,obstacle.a,obstacle.b,obstacle.radius);
        // Canvas projects the round stroke into an ellipse when the board yaws.
        const localNX=contact.nx*cos+contact.ny*sin,localNY=-contact.nx*sin+contact.ny*cos;
        contact.clearance+=BOARD_RADIUS*(1-Math.hypot(this._boardScale*localNX,localNY));
        if(contact.clearance<result.clearance)result={...contact,obstacle,rx:point[0]-x,ry:point[1]-y};
      }
    }
    return result;
  }

  _hitObstacle(contact){
    const p=this.p,cos=Math.cos(p.angle),sin=Math.sin(p.angle);
    const {x:localX,y:localY,inertia}=p.massProperties;
    const cx=localX*cos-localY*sin,cy=localX*sin+localY*cos;
    const lever=(contact.rx-cx)*contact.ny-(contact.ry-cy)*contact.nx;
    const normalSpeed=(p.vx-p.angularVelocity*contact.ry)*contact.nx+(p.vy+p.angularVelocity*contact.rx)*contact.ny;
    if(normalSpeed<0){
      const impulse=-normalSpeed*1.02/(1+lever*lever/inertia);
      const centreVX=p.vx-p.angularVelocity*cy+contact.nx*impulse;
      const centreVY=p.vy+p.angularVelocity*cx+contact.ny*impulse;
      p.angularVelocity+=lever*impulse/inertia;
      p.vx=centreVX+p.angularVelocity*cy;p.vy=centreVY-p.angularVelocity*cx;
    }
    const correction=Math.max(0,CONTACT_MARGIN+.002-contact.clearance);
    p.x+=contact.nx*correction;p.y+=contact.ny*correction;
    if(this._obstacleCooldown<=0){
      if(p.grounded)p.balancePivot=contact.rx>=0?1:-1;
      this._obstacleCooldown=.18;
      this.events.push({type:'impact',text:contact.obstacle.label,obstacle:contact.obstacle.id});
    }
  }

  _crashBody(contact) {
    if(this.p.crashed)return;
    const p=this.p,{vx,vy}=p;
    const correction=Math.max(0,BODY_SKIN-contact.clearance);
    p.x+=(contact.nx||0)*correction;p.y+=(contact.ny??-1)*correction;
    this._createFallMotion(false,Math.hypot(vx,vy));
    p.crashed=true;p.crashReason=contact.obstacle?`Удар о препятствие: ${contact.obstacle.label}`:'Райдер коснулся снега';
    p.vx=0;p.vy=0;p.angularVelocity=0;p.manual=false;p.grinding=false;p.onObstacle=false;p.falling=false;this._grindItem=null;
    this.tricks.crash();
    this.events.push({type:'crash',text:p.crashReason,bodyPart:contact.part,obstacle:contact.obstacle?.label,impact:Math.hypot(vx,vy),vx,vy});
  }

  _createFallMotion(edgeCatch,impact,catchDirection) {
    if(this.crashMotion)return;
    const p=this.p;
    this._fallSolidLogs=new Set(this._landableLogs);
    if(this._grindItem?.kind==='log')this._fallSolidLogs.add(this._grindItem.id);
    this.crashMotion=createCrashMotion({pose:p.riderPose,x:p.x,y:p.y,angle:p.angle,
      vx:p.vx,vy:p.vy,omega:p.angularVelocity,boardGeometry:BOARD_GEOMETRY,edgeCatch,impact,catchDirection});
  }

  _catchBoardEdge(contact,impact,cause='edge-catch') {
    const p=this.p;
    const mass=this.massMotion();
    const momentum=p.massProperties.inertia*p.angularVelocity
      +(mass.x-contact.x)*mass.vy-(mass.y-contact.y)*mass.vx;
    this._createFallMotion(true,impact,Math.sign(momentum)||Math.sign(contact.along)||1);this._fallKind=cause;
    this._fallCause=cause==='powder-catch'?'Нос зарылся в пухляке':cause==='tail-catch'?'Жёсткая посадка на хвост':'Зацеп переднего канта';
    p.falling=true;p.grounded=false;p.onObstacle=false;p.grinding=false;p.manual=false;p.balancePivot=0;
    p.vx=0;p.vy=0;p.angularVelocity=0;this._grindItem=null;this.clearInput();this.tricks.crash();
    this.events.push({type:'edge-catch',cause,text:this._fallCause,impact,x:contact.x,y:contact.y});
  }

  _advanceFall(dt) {
    const motion=this.crashMotion;if(!motion||motion.settled)return;
    this.time+=dt;
    const events=stepCrashMotion(motion,dt,{terrain:x=>{
      const snow=this.snowAt(x);
      return {...this.terrain(x),softDepth:snow.weights.powder*snow.depth};
    },
      obstacles:(left,right)=>this.obstaclesBetween(left,right).filter(item=>item.kind!=='log'||this._fallSolidLogs.has(item.id))});
    this.events.push(...events);
    if(motion.firstBodyContact&&!this.p.crashed){
      this.p.crashed=true;this.p.falling=false;this.p.crashReason=this._fallCause;
      this.events.push({type:'crash',text:this._fallCause,cause:this._fallKind,bodyPart:motion.firstContactPart,
        impact:Math.max(2,...events.map(event=>event.impact||0)),vx:0,vy:0});
    }
  }

  updateCrash(dt) {
    this.events=[];
    if(Number.isFinite(dt)&&dt>0)this._advanceFall(Math.min(dt,.125));
  }

  _awardTrick(award) {
    if(!award)return;
    this.score+=award.points;this.comboLabel=award.text;
    this.events.push({...award,type:'trick'});
  }

  _finishManual() {
    this._awardTrick(this.tricks.finishManual());this.p.manual=false;
  }

  _groundAngularVelocity(dt,chord,lean,brake,snow) {
    const p=this.p,relative=wrapAngle(p.angle-chord);
    if(p.balancePivot&&relative>.1)p.balancePivot=1;
    else if(p.balancePivot&&relative<-.1)p.balancePivot=-1;
    if(!p.balancePivot&&p.tailPress>.45&&lean<-.65&&relative<.08)p.balancePivot=-1;
    if(p.balancePivot===-1&&relative>-.025&&p.angularVelocity>=0&&lean>-.3)p.balancePivot=0;
    if(p.balancePivot===1&&relative<.025&&p.angularVelocity<=0)p.balancePivot=0;
    const sinkAngle=Math.atan(p.noseSink/(baseHalfLength*2));
    const baseAcceleration=(110+snow.grip*25)*(1-p.edgeSlip*.65)*wrapAngle(chord+sinkAngle+.025*lean-p.angle)
      -(13+snow.grip*8+snow.softness*3)*(1-p.edgeSlip*.5)*p.angularVelocity;
    if(!p.balancePivot){p.balanceRisk=0;return p.angularVelocity+baseAcceleration*dt;}

    const pose=p.riderPose;
    const centreX=pose.hip[0]*.45+pose.shoulder[0]*.35+pose.head[0]*.2;
    const centreY=pose.hip[1]*.45+pose.shoulder[1]*.35+pose.head[1]*.2;
    const pivot=p.balancePivot<0?-baseHalfLength:baseHalfLength;
    const lever=(centreX-pivot)*Math.cos(p.angle)-centreY*Math.sin(p.angle);
    const controlTorque=lean*(brake?6:14.5)+p.noseDrag*1.3;
    const damping=.45+snow.grip*.7+snow.softness*.8+(brake?2:0);
    // Gravity acts about the actual supporting end. Beyond the balance point it accelerates the fall.
    const acceleration=(GRAVITY*lever+controlTorque)/6.5-damping*p.angularVelocity;
    const margin=p.balancePivot<0?lever:-lever;
    p.balanceRisk=clamp(1-margin/.65+Math.abs(p.angularVelocity)*.12,0,1);
    return p.angularVelocity+acceleration*dt;
  }

  update(dt, input = {}) {
    this.events = [];
    if (!(dt > 0) || !Number.isFinite(dt)) return;
    if(this.p.falling){this._advanceFall(Math.min(dt,.125));return;}
    if(this.p.crashed)return;
    const jump = Boolean(input.jump);
    const pressed = (jump && !this._jumpHeld) || input.jumpPressed;
    if (pressed && jump && (this.p.grounded||this.p.onObstacle) && !this._charging) { this._charging = true; this.jumpCharge = 0; }
    if ((pressed && !jump) || (!jump && this._jumpHeld && this._charging)) {
      this._bufferedJump = JUMP_BUFFER;
      this._bufferedPower = this.jumpCharge;
      this._charging = false;
      this.jumpCharge = 0;
    }
    this._jumpHeld = jump;
    this._grindHeld = Boolean(input.grind);
    const lean = clamp(Number(input.lean) || 0, -1, 1);
    this._remainder += Math.min(dt, 0.125);
    while (this._remainder >= STEP - 1e-10 && !this.p.crashed&&!this.p.falling) {
      this._remainder -= STEP;
      this._step(STEP, lean, Boolean(input.brake), jump);
    }
    if(this.p.falling&&this._remainder>0){const rest=this._remainder;this._remainder=0;this._advanceFall(rest);}
  }

  _step(dt, lean, brake, jump) {
    const p = this.p;
    this.time += dt;
    this._obstacleCooldown=Math.max(0,this._obstacleCooldown-dt);
    this._grindCooldown=Math.max(0,this._grindCooldown-dt);
    p.snow=this.snowAt(p.x);
    if(!p.grounded){
      // Leave the depression before switching collision support to the unbroken
      // surface. Shrinking it during an ollie would push the board back down.
      if(p.onObstacle||p.y<=this.supportY(p.x,p.angle,{snowSink:0,noseSink:0})){
        p.snowSink=0;p.noseSink=0;
      }
      p.noseDrag=0;p.snowPlough=0;p.edgeSlip*=Math.exp(-3*dt);
    }
    this._contactGrace = Math.max(0, this._contactGrace - dt);
    this._coyote = Math.max(0,this._coyote-dt);
    if((p.grounded||p.onObstacle)&&jump&&!this._charging){this._charging=true;this.jumpCharge=clamp(Math.max(this.jumpCharge,p.crouch/.92),0,1);}
    if(this._charging && jump){
      if(p.grounded||p.onObstacle||this._coyote>0)this.jumpCharge=Math.min(1,this.jumpCharge+dt/.6);
      else {this._charging=false;this.jumpCharge=0;}
    }
    const grabbing = !p.grounded && !p.onObstacle && !this._grindHeld && jump && !this._charging && this.airTime>.09;
    p.grab += (Number(grabbing)-p.grab)*(1-Math.exp(-14*dt));
    const tailTarget=p.grounded&&!brake&&lean<-.65&&p.vx>2.5?1:0;
    p.tailPress+=(tailTarget-p.tailPress)*(1-Math.exp(-(tailTarget?7:11)*dt));
    const pressureFlex = Math.min(.3,Math.max(0,p.pressure-1)*.12);
    const crouchTarget = p.grounded||p.onObstacle
      ? Math.max(brake ? .56 : Math.max(lean,0)*.28, this.jumpCharge*.92, pressureFlex,p.tailPress*.3)
      : .28+p.grab*.58;
    p.crouch += (crouchTarget - p.crouch) * (1 - Math.exp(-9 * dt));
    p.visualLean+=(lean-p.visualLean)*(1-Math.exp(-8*dt));
    p.visualCrouch+=(.22+.72*p.crouch-p.visualCrouch)*(1-Math.exp(-12*dt));
    p.airPose+=(Number(!p.grounded&&!p.onObstacle)-p.airPose)*(1-Math.exp(-12*dt));
    const turnTarget=!p.grounded&&this._grindHeld&&this._grindCooldown===0?1:0;
    p.grindTurn+=(turnTarget-p.grindTurn)*(1-Math.exp(-11*dt));
    p.spinLoad+=((p.grounded||p.onObstacle?lean*Math.max(.25,this.jumpCharge):0)-p.spinLoad)*(1-Math.exp(-9*dt));
    this._refreshRiderPose(true);
    this._armLogLandings(p.x,p.y,p.angle);
    const touching=this.bodyContact(p.x,p.y,p.angle);
    if(touching.clearance<=BODY_SKIN){this._crashBody(touching);return;}

    let movedOnGrind=false;
    if(p.onObstacle){this._moveOnGrind(dt,lean,brake);movedOnGrind=true;}
    if(!movedOnGrind&&this._bufferedJump>0&&(p.grounded||this._coyote>0)){
      const surface = this.terrain(p.x);
      const impulse=(JUMP_SPEED*(.78+this._bufferedPower*.55)+p.springLoad*.55)
        *(1-p.snow.weights.powder*.07-clamp(p.noseSink/.22,0,1)*.25-p.edgeSlip*.1);
      this._bufferedJump=0;this._coyote=0;
      p.vx = clamp(p.vx+Math.sin(surface.angle)*impulse*.22,-this._profile.maxSpeed,this._profile.maxSpeed);
      p.vy = Math.min(p.vy,p.vx*surface.slope)-impulse*Math.cos(surface.angle);
      p.angularVelocity *= 0.32;
      p.crouch = Math.max(p.crouch, 0.42);
      this._takeOff({ollie:true});
      this.events.push({ type: 'jump', text: this._bufferedPower>.4?'Олли':'Прыжок', power:this._bufferedPower });
    } else if(!movedOnGrind&&p.grounded) this._moveOnSnow(dt,this.terrain(p.x),lean,brake);
    if (!movedOnGrind&&!p.grounded&&!p.onObstacle&&!p.falling&&!p.crashed) this._moveInAir(dt, lean, brake);
    this._bufferedJump = Math.max(0, this._bufferedJump - dt);
    this.distance = Math.max(this.distance, this.massMotion().x);
    this.tricks.tick(dt,{linking:!p.grounded||p.manual||p.grinding});
  }

  _moveOnSnow(dt, surface, lean, brake) {
    const p = this.p;
    const metric = Math.sqrt(1+surface.slope*surface.slope);
    const speed = p.vx*metric;
    const normal = GRAVITY/metric - speed*speed*surface.curvature;
    p.pressure=clamp(normal/GRAVITY,0,3);
    const snow=p.snow;
    const previousSupport=this.supportY(p.x,p.angle);
    Object.assign(p,snowContactStep(snow,{speed,lean,brake,pressure:p.pressure,charge:this.jumpCharge,
      compaction:p.compaction,snowSink:p.snowSink,noseSink:p.noseSink,edgeSlip:p.edgeSlip,springLoad:p.springLoad,dt}));
    const compactionVelocity=(this.supportY(p.x,p.angle)-previousSupport)/dt;
    p.compaction+=(snow.softness*clamp(p.pressure/1.6,0,1)-p.compaction)*(1-Math.exp(-8*dt));
    const noseLoad=clamp(.45+lean*.4+wrapAngle(p.angle-surface.angle)*.8,0,1.2);
    p.sprayIntensity=clamp(snow.weights.powder*(.15+Math.abs(speed)*.05+p.snowSink*2+p.noseSink*2)
      +Number(brake)*snow.grip*.5+p.compaction*.18,0,1);
    // Snow can push the base, but cannot pull it down over a convex crest.
    if(this._contactGrace===0 && Math.abs(p.vx)>1 && normal<0){
      // A sub-millimetre gap can disappear as the rider unweights the board.
      // Detach only when the same ballistic path stays clear beyond this tick.
      // A small swell inside powder is still snow contact, not a scored flight.
      // A real launch must clear the undisturbed top layer ahead of the board.
      const looseLayer=p.snowSink>.015;
      const probe=looseLayer?.09:STEP*6,mid=this.projectAir(probe*.5),free=this.projectAir(probe);
      const exitSupport=looseLayer?this.supportY(free.x,free.angle,{snowSink:0,noseSink:0}):this.supportY(free.x,free.angle);
      if(this.supportY(mid.x,mid.angle)-mid.y>.0001
        &&exitSupport-free.y>.001){
        this._takeOff();this._coyote=.1;
        this.events.push({type:'takeoff',text:'Вылет'});
        return;
      }
    }
    const slopeForce = GRAVITY * surface.slope / metric;
    const plough=snow.tipResistance*(.25+noseLoad)*(Math.abs(speed)/7)*(1-p.compaction*.18);
    const resistance = snow.drag + this._profile.drag*speed*speed*(snow.speedDrag/.010)*(1-p.crouch*.32)+plough+p.noseDrag;
    const braking = brake ? (3.8+Math.abs(speed)*.18)*snow.brake*(1-p.edgeSlip*.7) : 0;
    const direction = Math.abs(speed) > 0.01 ? Math.sign(speed) : Math.sign(slopeForce);
    let acceleration = slopeForce - direction * (resistance + braking);
    if (Math.abs(speed) < 0.04 && Math.abs(slopeForce) <= resistance + braking) acceleration = -speed / dt;
    let nextSpeed = clamp(speed + acceleration * dt, -this._profile.maxSpeed*metric, this._profile.maxSpeed*metric);
    if (speed * nextSpeed < 0 && Math.abs(slopeForce) <= resistance + braking) nextSpeed = 0;
    let nextX = p.x + (speed + nextSpeed) * 0.5 * dt/metric;
    const nextSurface = this.terrain(nextX);
    const nextVx=clamp(nextSpeed/Math.sqrt(1+nextSurface.slope**2),-this._profile.maxSpeed,this._profile.maxSpeed);

    const targetX = nextX + nextVx * .045;
    const chord = Math.atan2(
      this._height(targetX + baseHalfLength) - this._height(targetX - baseHalfLength),
      baseHalfLength * 2,
    );
    p.angularVelocity=this._groundAngularVelocity(dt,chord,lean,brake,snow);
    let nextAngle=p.angle+p.angularVelocity*dt;
    let nextY = this.supportY(nextX, nextAngle);
    const oldX=p.x,oldY=p.y,oldAngle=p.angle;
    const obstacleHit=this.boardContact(nextX,nextY,nextAngle).clearance<=CONTACT_MARGIN;
    if(obstacleHit){
      let low=0,high=1;
      for(let i=0;i<9;i++){
        const t=(low+high)/2;
        if(this.boardContact(oldX+(nextX-oldX)*t,oldY+(nextY-oldY)*t,oldAngle+(nextAngle-oldAngle)*t).clearance<=CONTACT_MARGIN)high=t;else low=t;
      }
      nextX=oldX+(nextX-oldX)*high;nextY=oldY+(nextY-oldY)*high;nextAngle=oldAngle+(nextAngle-oldAngle)*high;
    }
    const body=this.bodyContact(nextX,nextY,nextAngle);
    if(body.clearance<=BODY_SKIN){
      let low=0,high=1;
      for(let i=0;i<9;i++){
        const t=(low+high)/2;
        if(this.bodyContact(oldX+(nextX-oldX)*t,oldY+(nextY-oldY)*t,oldAngle+(nextAngle-oldAngle)*t).clearance<=BODY_SKIN)high=t;else low=t;
      }
      p.x=oldX+(nextX-oldX)*high;p.y=oldY+(nextY-oldY)*high;p.angle=oldAngle+(nextAngle-oldAngle)*high;
      this._crashBody(this.bodyContact(p.x,p.y,p.angle));return;
    }
    p.angle=nextAngle;
    // Displacing soft snow changes the support height, but must not store a
    // vertical launch impulse when the depression compacts or disappears.
    p.vy = (nextY - p.y) / dt-compactionVelocity;
    p.x = nextX;
    p.y = nextY;
    p.vx = nextVx;
    if(obstacleHit){this.tricks.cancelManual();p.manual=false;this._hitObstacle(this.boardContact());return;}
    if(snow.weights.powder>.45){
      const frontX=p.x+baseHalfLength*Math.cos(p.angle)-baseCenterY*Math.sin(p.angle);
      const frontY=p.y+baseHalfLength*Math.sin(p.angle)+baseCenterY*Math.cos(p.angle)+BOARD_RADIUS;
      const depth=(frontY-this._height(frontX))/Math.hypot(1,nextSurface.slope);
      const exposed=clamp((depth/Math.max(.01,snow.depth)-.57)/.25,0,1);
      p.snowPlough=clamp(p.snowPlough+(nextSpeed>3.2&&p.noseSink>.10&&exposed>.05?exposed/.4:-2.4)*dt,0,1);
      if(p.snowPlough>=1){
        this._catchBoardEdge({x:frontX,y:this._height(frontX)},Math.abs(nextSpeed)*.65,'powder-catch');return;
      }
    }else p.snowPlough=Math.max(0,p.snowPlough-3*dt);
    const cosine=Math.cos(p.angle),sine=Math.sin(p.angle);
    const gap=along=>this._height(p.x+along*cosine-baseCenterY*sine)-(p.y+along*sine+baseCenterY*cosine+BOARD_RADIUS);
    p.manual=p.balancePivot===-1&&p.vx>2.5&&gap(-baseHalfLength)<.09&&gap(baseHalfLength)>.16;
    if(p.balancePivot&&Math.abs(wrapAngle(p.angle-nextSurface.angle))>.85)this.tricks.cancelManual();
    else if(p.manual)this.tricks.manual(dt,Math.max(0,p.x-oldX));
    else if(p.balancePivot){
      this.tricks.manual(0,0);
    }
    else this._finishManual();
  }

  _takeOff({ollie=false}={}) {
    const motion=this.massMotion();
    if(this.p.balancePivot&&this.p.balanceRisk>=.95){this.tricks.cancelManual();this.p.manual=false;}
    else this._finishManual();
    this.p.grounded = false;
    this.p.balancePivot=0;this.p.balanceRisk=0;
    this.airTime = 0;
    this._airOriginGrind=null;
    this._landableLogs.clear();
    this._airSteering=0;
    if(ollie)this.p.angularVelocity+=this.p.spinLoad*2.6;
    this.p.spinLoad=0;
    const offset=this._massOffset();
    this.p.vx=motion.vx+this.p.angularVelocity*offset.y;
    this.p.vy=motion.vy-this.p.angularVelocity*offset.x;
    this.tricks.beginAir(this.p.angle);
    this._refreshRiderPose(true);
  }

  _grindSupport(x,angle,item) {
    const cos=Math.cos(angle),sin=Math.sin(angle);
    let support=null;
    for(const [along,down] of BOARD_PROFILE){
      const rx=along*this._boardScale*cos-down*sin,ry=along*this._boardScale*sin+down*cos;
      const surface=this._obstacleTop(item,x+rx);
      if(!surface)continue;
      // Offset the contact along its normal by the thickness of the deck.
      const localNX=(surface.slope*cos-sin)/Math.hypot(1,surface.slope);
      const localNY=(-surface.slope*sin-cos)/Math.hypot(1,surface.slope);
      const radius=BOARD_RADIUS*Math.hypot(this._boardScale*localNX,localNY);
      const y=surface.y-ry-radius*Math.hypot(1,surface.slope)-CONTACT_MARGIN;
      if(!support||y<support.y)support={...surface,y};
    }
    return support;
  }

  _tryBeginGrind(contact) {
    const p=this.p,item=contact.obstacle;
    const boardslide=this._grindHeld&&p.grindTurn>=.55;
    if(!item?.grindable||(item.kind!=='log'&&!boardslide)||this._grindCooldown>0
      ||contact.ny>-.5||p.vx<(item.kind==='log'?.8:2.5)||Math.abs(p.angularVelocity)>3.2)return false;
    const top=this._obstacleTop(item,p.x+contact.rx);
    if(!top||p.vy-p.vx*top.slope<-.15||Math.abs(wrapAngle(p.angle-top.angle))>.7)return false;
    const motion=this.massMotion();
    const tangentVx=(motion.vx+motion.vy*top.slope)/(1+top.slope*top.slope);
    if(tangentVx<(item.kind==='log'?.5:1.2))return false;
    const support=this._grindSupport(p.x,p.angle,item);
    // Capture only an actual descending contact. There is no attraction from the snow.
    if(!support||Math.abs(support.y-p.y)>.055)return false;
    if(this._airOriginGrind===item.id)this.tricks.cancelAir();
    else this._awardTrick(this.tricks.land({angle:p.angle,error:Math.abs(wrapAngle(p.angle-top.angle)),
      impact:Math.max(0,p.vy-p.vx*top.slope),airtime:this.airTime}));
    p.onObstacle=true;p.grinding=boardslide;p.grounded=false;p.manual=false;p.balancePivot=0;p.balanceRisk=0;
    p.grindBalance=clamp(wrapAngle(p.angle-top.angle)*.25,-.15,.15);
    this._grindBalanceVelocity=p.angularVelocity*.1;
    this._grindItem=item;p.y=support.y;p.angularVelocity*=.15;
    const offset=this._massOffset();
    p.vx=tangentVx+p.angularVelocity*offset.y;p.vy=tangentVx*top.slope-p.angularVelocity*offset.x;
    p.grab=0;this.airTime=0;
    if(this._jumpHeld){this._charging=true;this.jumpCharge=clamp(p.crouch/.92,0,1);}
    if(boardslide&&!this._scoredGrinds.has(item.id))this.tricks.beginGrind(item.kind);
    this.events.push({type:boardslide?'grind-start':'platform-land',text:boardslide?'Бордслайд':'На бревне',obstacle:item.id});
    return true;
  }

  _leaveGrind({pop=0,controlled=true,ollie=false}={}) {
    const p=this.p,item=this._grindItem;
    if(!p.onObstacle)return;
    const award=controlled?this.tricks.finishGrind():null;
    if(!controlled)this.tricks.cancelGrind();
    if(award){this._scoredGrinds.add(item.id);this._awardTrick(award);}
    p.grinding=false;p.onObstacle=false;this._grindItem=null;this._grindCooldown=.22;
    p.angularVelocity+=controlled?0:p.grindBalance*3;
    p.vy-=pop;
    this._charging=false;this.jumpCharge=0;
    this._takeOff({ollie});
    this._airOriginGrind=item.id;
    this.events.push({type:'grind-end',controlled});
  }

  _moveOnGrind(dt,lean,brake) {
    const p=this.p,item=this._grindItem;
    if(this._bufferedJump>0||p.grinding&&!this._grindHeld){
      const ollie=this._bufferedJump>0,pop=ollie?JUMP_SPEED*(.78+this._bufferedPower*.55):2.5;
      this._bufferedJump=0;this._leaveGrind({pop,ollie});this._moveInAir(dt,lean,brake);return;
    }
    const top=this._grindSupport(p.x,p.angle,item);
    if(!top){this._leaveGrind();this._moveInAir(dt,lean,brake);return;}
    const oldX=p.x,oldY=p.y,oldAngle=p.angle;
    const metric=Math.hypot(1,top.slope);
    const acceleration=GRAVITY*top.slope/(metric*metric)-(.35+(brake?3.5:0))/metric;
    const nextVx=clamp(p.vx+acceleration*dt,0,this._profile.maxSpeed);
    const nextX=p.x+(p.vx+nextVx)*.5*dt;
    if(!p.grinding&&this._grindHeld&&p.grindTurn>=.55){
      p.grinding=true;
      if(!this._scoredGrinds.has(item.id))this.tricks.beginGrind(item.kind);
      this.events.push({type:'grind-start',text:'Бордслайд',obstacle:item.id});
    }
    // A boardslide balances across the narrow contact. Straight riding follows the top.
    this._grindBalanceVelocity+=(p.grindBalance*(p.grinding?5:-10)+lean*(p.grinding?5:.6)
      -(p.grinding?.9:4)*this._grindBalanceVelocity+(p.grinding?.12:0))*dt;
    p.grindBalance+=this._grindBalanceVelocity*dt;
    const target=top.angle+p.grindBalance*.4;
    p.angularVelocity+=(65*wrapAngle(target-p.angle)-12*p.angularVelocity)*dt;
    const nextAngle=p.angle+p.angularVelocity*dt;
    const support=this._grindSupport(nextX,nextAngle,item);
    if(!support||Math.abs(p.grindBalance)>.8||nextVx<.5){
      this._leaveGrind({controlled:Math.abs(p.grindBalance)<=.8,pop:.35});
      this._moveInAir(dt,lean,brake);return;
    }
    const nextY=support.y;
    // A convex cap cannot pull the board down. Leave with its current momentum
    // before the supporting sample disappears or the envelope drops away.
    if(nextY>oldY+p.vy*dt+.5*GRAVITY*dt*dt+.00002){
      this._leaveGrind();this._moveInAir(dt,lean,brake);return;
    }
    if(this.bodyContact(nextX,nextY,nextAngle).clearance<=BODY_SKIN){
      let low=0,high=1;
      for(let i=0;i<9;i++){
        const t=(low+high)/2;
        if(this.bodyContact(oldX+(nextX-oldX)*t,oldY+(nextY-oldY)*t,oldAngle+(nextAngle-oldAngle)*t).clearance<=BODY_SKIN)high=t;else low=t;
      }
      p.x=oldX+(nextX-oldX)*high;p.y=oldY+(nextY-oldY)*high;p.angle=oldAngle+(nextAngle-oldAngle)*high;
      this._crashBody(this.bodyContact());return;
    }
    p.x=nextX;p.y=nextY;p.vx=nextVx;p.vy=(nextY-oldY)/dt;p.angle=nextAngle;
    p.pressure=1;p.sprayIntensity=0;
    this.tricks.grind(dt,Math.max(0,nextX-oldX));
  }

  _airAngularVelocity(dt, x, angle, velocity, lean) {
    const inertia=this.p.massProperties.inertia;
    return airRotationStep({omega:velocity,inertia,previousInertia:inertia,lean,steering:this._airSteering,dt}).omega;
  }

  _firstContactTime(dt,gapAt,margin,curveBound,separatingStart=false) {
    let from=0,first=gapAt(0);
    if(first<=margin){
      const probe=dt/128,next=gapAt(probe);
      if(!separatingStart||next<=first+1e-10)return 0;
      from=probe;first=next;
    }
    const search=(low,high,a,b,depth)=>{
      if(a<=margin)return low;
      // Bound the dip between the endpoints; a rotating helmet can touch and
      // separate again entirely inside one fixed step.
      if(Math.min(a,b)>margin+curveBound*(high-low)**2/8+1e-10)return null;
      if(depth>=12)return b<=margin?high:null;
      const mid=(low+high)*.5,value=gapAt(mid);
      return search(low,mid,a,value,depth+1)??search(mid,high,value,b,depth+1);
    };
    return search(from,dt,first,gapAt(dt),0);
  }

  _moveInAir(dt, lean, brake, contactDepth=0) {
    const p = this.p;
    const mass=this.massMotion(),inertia=p.massProperties.inertia,oldOmega=p.angularVelocity,steering=this._airSteering,startAngle=p.angle;
    const at=time=>{
      const rotation=airRotationStep({omega:oldOmega,inertia,previousInertia:inertia,lean,steering,dt:time});
      const angle=startAngle+(oldOmega+rotation.omega)*.5*time,r=this._massOffset(angle);
      return {x:mass.x+mass.vx*time-r.x,y:mass.y+mass.vy*time+.5*GRAVITY*time*time-r.y,angle,
        vx:mass.vx+rotation.omega*r.y,vy:mass.vy+GRAVITY*time-rotation.omega*r.x,
        angularVelocity:rotation.omega,steering:rotation.steering};
    };
    const {x:nextX,y:nextY,angle:nextAngle}=at(dt);
    this._armLogLandings(nextX,nextY,nextAngle);
    const curveBound=4000+oldOmega*oldOmega*8+(mass.vx*mass.vx+mass.vy*mass.vy)*8;
    const groundAt=time=>{const point=at(time);return this.supportY(point.x,point.angle)-point.y;};
    const groundTime=this._firstContactTime(dt,groundAt,0,curveBound,true);
    const obstacleAt=time=>{const point=at(time);return this.boardContact(point.x,point.y,point.angle,point).clearance;};
    const obstacleTime=this._firstContactTime(groundTime??dt,obstacleAt,CONTACT_MARGIN,curveBound,true);
    const boardTime=obstacleTime??groundTime??dt;
    const bodyAt=time=>{const point=at(time);return this.bodyContact(point.x,point.y,point.angle,point).clearance;};
    const bodyTime=this._firstContactTime(boardTime,bodyAt,BODY_SKIN,curveBound);
    const elapsed=bodyTime??boardTime;
    const contact=groundTime!==null&&elapsed===groundTime;
    const obstacleHit=obstacleTime!==null&&elapsed===obstacleTime;
    const bodyHit=bodyTime!==null;

    const point=at(elapsed);
    p.x=point.x;p.y=point.y;p.angle=point.angle;p.vx=point.vx;p.vy=point.vy;
    p.angularVelocity=point.angularVelocity;this._airSteering=point.steering;
    this.airTime += elapsed;
    this.tricks.trackAir(p.angle,elapsed,p.grab>.65&&this._jumpHeld);
    if(bodyHit){this._crashBody(this.bodyContact(p.x,p.y,p.angle));return;}
    if(obstacleHit){
      const caught=this._tryBeginGrind(this.boardContact());
      const remaining=dt-elapsed;
      if(caught){if(remaining>1e-7)this._moveOnGrind(remaining,lean,brake);}
      else {
        this._hitObstacle(this.boardContact());
        if(remaining>1e-7&&contactDepth<4)this._moveInAir(remaining,lean,brake,contactDepth+1);
      }
      return;
    }

    if (contact) {
      const surface = this.terrain(p.x);
      // Differentiate the whole contact envelope: a rotating nose can hit hard while the centre is still rising.
      const probe=.0005;
      const contactVelocity=(this.supportY(p.x+p.vx*probe,p.angle+p.angularVelocity*probe)-this.supportY(p.x,p.angle))/probe;
      const impact = Math.max(0,(p.vy-contactVelocity)*Math.cos(surface.angle));
      this._land(surface, impact);
      const remaining = dt - elapsed;
      if (remaining > 0 && p.grounded && !p.crashed&&!p.falling) this._moveOnSnow(remaining, surface, lean, brake);
      else if(remaining>1e-7&&!p.crashed&&!p.falling&&contactDepth<4)this._moveInAir(remaining,lean,brake,contactDepth+1);
    }
  }

  _land(surface, impact) {
    const p = this.p;
    const relative=wrapAngle(p.angle-surface.angle),error=Math.abs(relative);
    const contact=this._landingContact();
    const snow=this.snowAt(contact.x);p.snow=snow;
    p.y = contact.supportY;
    const touching=this.bodyContact();
    if(touching.clearance<=BODY_SKIN){this._crashBody(touching);return;}
    const motion=this.massMotion();
    const edgeRelative=wrapAngle(p.angle-contact.angle),edgeError=Math.abs(edgeRelative);
    const closing=contact?-(contact.nx*(p.vx-p.angularVelocity*contact.ry)+contact.ny*(p.vy+p.angularVelocity*contact.rx)):0;
    // The trailing tip has 1.7 times the pitch allowance on every material.
    // Within that allowance, contact settles onto the base instead of forcing
    // an overbalanced pivot. Angle alone still cannot trigger a detached fall.
    const frontCatchAngle=(40+3*snow.weights.powder+5*snow.weights.ice)*Math.PI/180;
    const catchAngle=frontCatchAngle*(contact.along<0?1.7:1);
    const impactFloor=2.6+snow.softness*1.5;
    const catchesEdge=Math.abs(contact.along)>.46&&closing>impactFloor&&edgeError>catchAngle;
    if(this.landingRealism&&catchesEdge){
      this._catchBoardEdge(contact,Math.max(closing,impact),contact.along<0?'tail-catch':'edge-catch');return;
    }
    const metric=Math.hypot(1,surface.slope),offset=this._massOffset();
    const height=(offset.x*surface.slope-offset.y)/metric;
    const tangent=motion.vx/metric+motion.vy*surface.slope/metric;
    const normal=GRAVITY/metric-tangent*tangent*surface.curvature/Math.max(.2,1+height*surface.curvature);
    if(normal<0&&impact<1.2){
      // A light graze on a convex lip cannot attach the board with a pulling force.
      // Use the same support envelope as the collision search. Reconstructing
      // another contact point can turn a separating graze into a false impulse.
      const base=this.supportY(p.x,p.angle),dx=(p.vx<0?-1:1)*.0001,da=(p.angularVelocity<0?-1:1)*.0001;
      const slope=(this.supportY(p.x+dx,p.angle)-base)/dx;
      const rotation=(this.supportY(p.x,p.angle+da)-base)/da;
      const contactMetric=Math.hypot(1,slope),nx=slope/contactMetric,ny=-1/contactMetric;
      const lever=(rotation+slope*offset.y+offset.x)/contactMetric;
      const closing=motion.vx*nx+motion.vy*ny+lever*p.angularVelocity;
      if(closing<0){
        const impulse=-closing/(1+lever*lever/p.massProperties.inertia);
        p.angularVelocity+=lever*impulse/p.massProperties.inertia;
        p.vx=motion.vx+nx*impulse+p.angularVelocity*offset.y;
        p.vy=motion.vy+ny*impulse-p.angularVelocity*offset.x;
      }
      p.y-=.0001;return;
    }
    const airtime = this.airTime;
    p.grounded = true;
    p.onObstacle=false;p.grinding=false;this._landableLogs.clear();
    p.angularVelocity *= clamp(.2+error*.55+(1-snow.grip)*.18-snow.softness*.1,.12,.85);
    // Let the ground suspension settle a saved impact onto the whole base.
    p.balancePivot=edgeError>catchAngle&&!catchesEdge?Math.sign(edgeRelative):0;
    p.compaction=Math.max(p.compaction,snow.softness*clamp(impact/10,0,1));
    p.crouch = Math.max(p.crouch, clamp(.34+impact*.05+snow.softness*.1,.34,.9));
    if(this._jumpHeld&&!this._charging){this._charging=true;this.jumpCharge=clamp(p.crouch/.92,0,1);}
    const tangentSpeed=motion.vx*Math.cos(surface.angle)+motion.vy*Math.sin(surface.angle);
    p.vx = clamp(tangentSpeed*Math.cos(surface.angle),-this._profile.maxSpeed,this._profile.maxSpeed)
      * (1-clamp(error*.09+Math.max(0,impact-8)*.022,0,.32));
    const tangentVx=p.vx;
    p.vx+=p.angularVelocity*offset.y;
    p.vy = tangentVx * surface.slope-p.angularVelocity*offset.x;
    this._contactGrace = 0.12;
    this._coyote = 0;
    this.airTime = 0;
    this._refreshRiderPose();
    const body=this.bodyContact(p.x,p.y,p.angle);
    if(body.clearance<=BODY_SKIN){this._crashBody(body);return;}
    if(airtime>.14)this.events.push({type:'land',impact});
    // A slow near-vertical touch may still tip over through body contact. It
    // cannot bank a flip before the rider has even found a usable support.
    if(edgeError>catchAngle)this.tricks.cancelAir();
    else this._awardTrick(this.tricks.land({angle:p.angle,error:edgeError,impact:impact*(1-.28*snow.softness),airtime}));
  }

  _landingContact() {
    const contact={};contact.supportY=this.supportY(this.p.x,this.p.angle,{contact});
    const probe=.0001,slope=(this._height(contact.x+probe)-this._height(contact.x-probe))/(2*probe),metric=Math.hypot(1,slope);
    return {...contact,angle:Math.atan(slope),nx:slope/metric,ny:-1/metric};
  }
}
