import { SnowTerrain } from './terrain.js';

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
const TURN = 2 * Math.PI;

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
  constructor({ seed = 42, profile = 'forest' } = {}) {
    this.reset(seed, profile);
  }

  reset(seed = this.seed, profile = this.profile) {
    this.seed = seed;
    this.profile = Object.hasOwn(PROFILES, profile) ? profile : 'forest';
    this._profile = PROFILES[this.profile];
    this.course = new SnowTerrain(seed, this.profile, this._profile.grade);
    const start = this.terrain(0);
    this.p = {
      x: 0,
      y: this.supportY(0, start.angle),
      vx: this._profile.startSpeed,
      vy: this._profile.startSpeed * start.slope,
      angle: start.angle,
      angularVelocity: 0,
      grounded: true,
      crouch: 0,
      grab: 0,
      pressure: 1,
      crashed: false,
      crashReason: '',
    };
    this.distance = 0;
    this.score = 0;
    this.airTime = 0;
    this.comboLabel = '';
    this.jumpCharge = 0;
    this.events = [];
    this.time = 0;
    this._remainder = 0;
    this.clearInput();
    this._contactGrace = 0;
    this._launchAngle = start.angle;
    this._maxRotation = 0;
    this._grabTime = 0;
    this._coyote = 0;
  }

  clearInput() {
    this._jumpHeld = false;
    this._bufferedJump = 0;
    this._bufferedPower = 0;
    this._charging = false;
    this.jumpCharge = 0;
  }

  get grade() {
    return this._profile.grade;
  }

  _height(x) { return this.course.height(x); }

  terrain(x) {
    const description = this.course.sample(x);
    const y = this._height(x);
    const sample = 0.04;
    const slope = (this._height(x + sample) - this._height(x - sample)) / (2 * sample);
    const second = (this._height(x + sample) - 2*y + this._height(x - sample))/(sample*sample);
    return { ...description, y, slope, angle: Math.atan(slope), curvature:second/(1+slope*slope)**1.5 };
  }

  // The same origin and base dimensions as the rendered board.
  supportY(x, angle) {
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    const radiusX = BOARD_RADIUS * 0.6;
    const radiusY = BOARD_RADIUS * 0.8;
    let y = Infinity;
    for (const [along, down] of BOARD_PROFILE) {
      const sampleX = x + along * cosine - down * sine;
      const sampleY = along * sine + down * cosine;
      const snowY = Math.min(
        this._height(sampleX) - BOARD_RADIUS,
        this._height(sampleX - radiusX) - radiusY,
        this._height(sampleX + radiusX) - radiusY,
      );
      y = Math.min(y, snowY - sampleY);
    }
    return y - CONTACT_MARGIN;
  }

  update(dt, input = {}) {
    this.events = [];
    if (!(dt > 0) || !Number.isFinite(dt) || this.p.crashed) return;
    const jump = Boolean(input.jump);
    const pressed = (jump && !this._jumpHeld) || input.jumpPressed;
    if (pressed && jump && this.p.grounded && !this._charging) { this._charging = true; this.jumpCharge = 0; }
    if ((pressed && !jump) || (!jump && this._jumpHeld && this._charging)) {
      this._bufferedJump = JUMP_BUFFER;
      this._bufferedPower = this.jumpCharge;
      this._charging = false;
      this.jumpCharge = 0;
    }
    this._jumpHeld = jump;
    const lean = clamp(Number(input.lean) || 0, -1, 1);
    this._remainder += Math.min(dt, 0.125);
    while (this._remainder >= STEP - 1e-10 && !this.p.crashed) {
      this._remainder -= STEP;
      this._step(STEP, lean, Boolean(input.brake), jump);
    }
  }

  _step(dt, lean, brake, jump) {
    const p = this.p;
    this.time += dt;
    this._contactGrace = Math.max(0, this._contactGrace - dt);
    this._coyote = Math.max(0,this._coyote-dt);
    if(this._charging && jump){
      if(p.grounded||this._coyote>0)this.jumpCharge=Math.min(1,this.jumpCharge+dt/.6);
      else {this._charging=false;this.jumpCharge=0;}
    }
    const grabbing = !p.grounded && jump && !this._charging && this.airTime>.09;
    p.grab += (Number(grabbing)-p.grab)*(1-Math.exp(-14*dt));
    if(grabbing)this._grabTime+=dt;
    const pressureFlex = Math.min(.3,Math.max(0,p.pressure-1)*.12);
    const crouchTarget = p.grounded
      ? Math.max(brake ? .56 : Math.max(lean,0)*.28, this.jumpCharge*.92, pressureFlex)
      : .28+p.grab*.58;
    p.crouch += (crouchTarget - p.crouch) * (1 - Math.exp(-9 * dt));

    if(this._bufferedJump>0&&(p.grounded||this._coyote>0)){
      const surface = this.terrain(p.x);
      const impulse=JUMP_SPEED*(.78+this._bufferedPower*.55);
      this._bufferedJump=0;this._coyote=0;
      p.vx = clamp(p.vx+Math.sin(surface.angle)*impulse*.22,-this._profile.maxSpeed,this._profile.maxSpeed);
      p.vy = Math.min(p.vy,p.vx*surface.slope)-impulse*Math.cos(surface.angle);
      p.angularVelocity *= 0.32;
      p.crouch = Math.max(p.crouch, 0.42);
      this._takeOff();
      this.events.push({ type: 'jump', text: this._bufferedPower>.4?'Олли':'Прыжок', power:this._bufferedPower });
    } else if(p.grounded) this._moveOnSnow(dt,this.terrain(p.x),lean,brake);
    if (!p.grounded) this._moveInAir(dt, lean, brake);
    this._bufferedJump = Math.max(0, this._bufferedJump - dt);
    this.distance = Math.max(this.distance, p.x);
  }

  _moveOnSnow(dt, surface, lean, brake) {
    const p = this.p;
    const metric = Math.sqrt(1+surface.slope*surface.slope);
    const speed = p.vx*metric;
    const normal = GRAVITY/metric - speed*speed*surface.curvature;
    p.pressure=clamp(normal/GRAVITY,0,3);
    // Snow can push the base, but cannot pull it down over a convex crest.
    if(this._contactGrace===0 && Math.abs(p.vx)>1 && normal<0){
      const freeAngle=p.angle+this._airAngularVelocity(dt,p.x,p.angle,p.angularVelocity,lean)*dt;
      const freeY=p.y+p.vy*dt+.5*GRAVITY*dt*dt;
      if(this.supportY(p.x+p.vx*dt,freeAngle)-freeY>.000003){
        this._takeOff();this._coyote=.1;
        this.events.push({type:'takeoff',text:'Вылет'});
        return;
      }
    }
    const slopeForce = GRAVITY * surface.slope / metric;
    const snowDrag = surface.kind==='powder'?1.2:1;
    const resistance = 0.12 + this._profile.drag * speed * speed * (1-p.crouch*.42)*snowDrag;
    const braking = brake ? 3.8 + Math.abs(speed) * 0.18 : 0;
    const direction = Math.abs(speed) > 0.01 ? Math.sign(speed) : Math.sign(slopeForce);
    let acceleration = slopeForce - direction * (resistance + braking);
    if (Math.abs(speed) < 0.04 && Math.abs(slopeForce) <= resistance + braking) acceleration = -speed / dt;
    let nextSpeed = clamp(speed + acceleration * dt, -this._profile.maxSpeed*metric, this._profile.maxSpeed*metric);
    if (speed * nextSpeed < 0 && Math.abs(slopeForce) <= resistance + braking) nextSpeed = 0;
    const nextX = p.x + (speed + nextSpeed) * 0.5 * dt/metric;
    const nextSurface = this.terrain(nextX);
    const nextVx=clamp(nextSpeed/Math.sqrt(1+nextSurface.slope**2),-this._profile.maxSpeed,this._profile.maxSpeed);

    const targetX = nextX + nextVx * .045;
    const chord = Math.atan2(
      this._height(targetX + baseHalfLength) - this._height(targetX - baseHalfLength),
      baseHalfLength * 2,
    );
    const angularError = wrapAngle(chord + .065 * lean - p.angle);
    p.angularVelocity += (121 * angularError - 22 * p.angularVelocity) * dt;
    p.angle += p.angularVelocity * dt;
    const nextY = this.supportY(nextX, p.angle);
    p.vy = (nextY - p.y) / dt;
    p.x = nextX;
    p.y = nextY;
    p.vx = nextVx;
  }

  _takeOff() {
    this.p.grounded = false;
    this._launchAngle = this.p.angle;
    this._maxRotation = 0;
    this.airTime = 0;
    this._grabTime = 0;
  }

  _airAngularVelocity(dt, x, angle, velocity, lean) {
    const landingSurface = this.terrain(x + this.p.vx * 0.22);
    const angleError = wrapAngle(landingSurface.angle - angle);
    const assist = 1 - Math.abs(lean);
    // A released lean actively stabilises the rider; angular momentum is damped continuously.
    const acceleration = lean * (12+this.p.grab*6) + assist * angleError * 22 - velocity * (0.55 + assist * 8.8);
    return clamp(velocity + acceleration * dt, -8.5, 8.5);
  }

  _moveInAir(dt, lean, brake) {
    const p = this.p;
    const nextX = p.x + p.vx * dt;
    const nextY = p.y + p.vy * dt + 0.5 * GRAVITY * dt * dt;
    const angularVelocity = this._airAngularVelocity(dt, p.x, p.angle, p.angularVelocity, lean);
    const nextAngle = p.angle + angularVelocity * dt;
    let elapsed = dt;
    const contact = nextY >= this.supportY(nextX, nextAngle);
    if (contact) {
      // Resolve the point of first contact inside the step to avoid correcting penetration.
      let low = 0;
      let high = dt;
      for (let iteration = 0; iteration < 8; iteration++) {
        const mid = (low + high) * 0.5;
        const height = p.y + p.vy * mid + 0.5 * GRAVITY * mid ** 2;
        if (height >= this.supportY(p.x + p.vx * mid, p.angle + angularVelocity * mid)) high = mid;
        else low = mid;
      }
      elapsed = high;
    }

    p.x += p.vx * elapsed;
    p.y += p.vy * elapsed + 0.5 * GRAVITY * elapsed ** 2;
    p.vy += GRAVITY * elapsed;
    p.angle += angularVelocity * elapsed;
    p.angularVelocity = angularVelocity;
    this.airTime += elapsed;
    this._maxRotation = Math.max(this._maxRotation, Math.abs(p.angle - this._launchAngle));

    if (contact) {
      const surface = this.terrain(p.x);
      // Differentiate the whole contact envelope: a rotating nose can hit hard while the centre is still rising.
      const probe=.0005;
      const contactVelocity=(this.supportY(p.x+p.vx*probe,p.angle+p.angularVelocity*probe)-this.supportY(p.x,p.angle))/probe;
      const impact = Math.max(0,(p.vy-contactVelocity)*Math.cos(surface.angle));
      this._land(surface, impact);
      const remaining = dt - elapsed;
      if (remaining > 0 && p.grounded) this._moveOnSnow(remaining, surface, lean, brake);
    }
  }

  _land(surface, impact) {
    const p = this.p;
    const error = Math.abs(wrapAngle(p.angle - surface.angle));
    p.y = this.supportY(p.x, p.angle);
    if (error>1.65 || (error>.95 && impact>2.5) || impact>16) {
      const { vx, vy } = p;
      p.crashed = true;
      p.crashReason = impact > 16 ? 'Слишком жёсткое приземление' : 'Доска под углом к склону';
      p.vx = 0;
      p.vy = 0;
      p.angularVelocity = 0;
      this.events.push({ type: 'crash', text: p.crashReason, impact, vx, vy });
      return;
    }

    const airtime = this.airTime;
    p.grounded = true;
    p.angularVelocity *= 0.13;
    p.crouch = Math.max(p.crouch, clamp(0.34 + impact * 0.06, 0.34, 0.88));
    const tangentSpeed=p.vx*Math.cos(surface.angle)+p.vy*Math.sin(surface.angle);
    p.vx = clamp(tangentSpeed*Math.cos(surface.angle),-this._profile.maxSpeed,this._profile.maxSpeed)
      * (1-clamp(error*.09+Math.max(0,impact-8)*.022,0,.32));
    p.vy = p.vx * surface.slope;
    this._contactGrace = 0.12;
    this._coyote = 0;
    this.airTime = 0;

    if (airtime <= 0.14) return;
    this.events.push({ type: 'land', impact });
    const airtimePoints = Math.round(airtime * 28);
    const flips = Math.floor(this._maxRotation / TURN);
    const grabPoints=this._grabTime>.2?Math.round(this._grabTime*65):0;
    const points = airtimePoints + flips * 180 + grabPoints;
    this.comboLabel = grabPoints ? (flips?'Сальто + грэб':'Грэб') : flips ? 'Сальто' : 'Полёт';
    this.score += points;
    this.events.push({ type: 'trick', text: this.comboLabel, points });
  }
}
