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
    openingWave: [0.5, 16], waves: [[2.8, 24], [0.56, 11]],
    rampSpacing: 46, rampStart: 32, rampWidth: 5.1, rampHeight: 1.55,
  },
  ridge: {
    startSpeed: 7.3, maxSpeed: 11.2, drag: 0.011, grade: 0.24,
    openingWave: [0.92, 20], waves: [[4.3, 30], [0.95, 13]],
    rampSpacing: 52, rampStart: 35, rampWidth: 5.8, rampHeight: 1.88,
  },
  pass: {
    startSpeed: 7.9, maxSpeed: 12, drag: 0.010, grade: 0.26,
    openingWave: [0.92, 26], waves: [[3.6, 34], [1.1, 10]],
    rampSpacing: 58, rampStart: 39, rampWidth: 6.5, rampHeight: 2.24,
  },
};

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const wrapAngle = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle));

function smoothstep(value) {
  const t = clamp(value, 0, 1);
  return t * t * t * (10 + t * (-15 + t * 6));
}

function seedHash(value) {
  let hash = 2166136261;
  for (const character of String(value)) {
    hash = Math.imul(hash ^ character.codePointAt(0), 16777619);
  }
  return hash >>> 0;
}

function terrainRandom(hash, index) {
  let value = hash ^ Math.imul(index, 0x9e3779b1);
  value = Math.imul(value ^ (value >>> 16), 0x21f0aaad);
  value = Math.imul(value ^ (value >>> 15), 0x735a2d97);
  return ((value ^ (value >>> 15)) >>> 0) / 0x100000000;
}

export class SnowPhysics {
  constructor({ seed = 42, profile = 'forest' } = {}) {
    this.reset(seed, profile);
  }

  reset(seed = this.seed, profile = this.profile) {
    this.seed = seed;
    this.profile = Object.hasOwn(PROFILES, profile) ? profile : 'forest';
    this._profile = PROFILES[this.profile];
    this._terrainSeed = seedHash(seed);
    this._phase = [1, 2].map((index) => TURN * terrainRandom(this._terrainSeed, index));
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
  }

  clearInput() {
    this._jumpHeld = false;
    this._bufferedJump = 0;
  }

  get grade() {
    return this._profile.grade;
  }

  _ramp(x) {
    const { rampSpacing, rampStart, rampWidth, rampHeight } = this._profile;
    const index = Math.floor((x - 13) / rampSpacing);
    if (index < 0) return { offset: 0, kind: 'slope' };
    const center = rampStart + index * rampSpacing + 6 * (terrainRandom(this._terrainSeed, index + 10) - 0.5);
    const width = rampWidth + 1.25 * terrainRandom(this._terrainSeed, index + 97);
    const local = (x - center) / width;
    if (Math.abs(local) >= 1) return { offset: 0, kind: 'slope' };
    const height = rampHeight + 0.45 * terrainRandom(this._terrainSeed, index + 199);
    return {
      offset: -height * (1 - local * local) ** 3,
      kind: Math.abs(local) < 0.85 ? 'ramp' : 'slope',
    };
  }

  _height(x, rampOffset = this._ramp(x).offset) {
    const { grade, openingWave: [openingAmplitude, openingRadius], waves } = this._profile;
    const [[longAmplitude, longRadius], [mediumAmplitude, mediumRadius]] = waves;
    const [long, medium] = this._phase;
    const opening = grade * x + openingAmplitude * Math.sin(x / openingRadius);
    const downhill = grade * x
      + longAmplitude * Math.sin(x / longRadius + long)
      + mediumAmplitude * Math.sin(x / mediumRadius + medium);
    return opening + (downhill - opening) * smoothstep((x - 18) / 32) + rampOffset;
  }

  terrain(x) {
    const ramp = this._ramp(x);
    const y = this._height(x, ramp.offset);
    const sample = 0.04;
    const slope = (this._height(x + sample) - this._height(x - sample)) / (2 * sample);
    return { y, slope, angle: Math.atan(slope), kind: ramp.kind };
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
    if ((jump && !this._jumpHeld) || input.jumpPressed) this._bufferedJump = JUMP_BUFFER;
    this._jumpHeld = jump;
    const lean = clamp(Number(input.lean) || 0, -1, 1);
    this._remainder += Math.min(dt, 0.125);
    while (this._remainder >= STEP - 1e-10 && !this.p.crashed) {
      this._remainder -= STEP;
      this._step(STEP, lean, Boolean(input.brake));
    }
  }

  _step(dt, lean, brake) {
    const p = this.p;
    this.time += dt;
    this._contactGrace = Math.max(0, this._contactGrace - dt);
    const crouchTarget = p.grounded ? (brake ? 0.56 : 0) : 0.6;
    p.crouch += (crouchTarget - p.crouch) * (1 - Math.exp(-9 * dt));

    if (p.grounded) {
      const surface = this.terrain(p.x);
      if (this._bufferedJump > 0) {
        this._bufferedJump = 0;
        p.vx = clamp(p.vx + Math.sin(surface.angle) * JUMP_SPEED * 0.12, -this._profile.maxSpeed, this._profile.maxSpeed);
        p.vy = p.vx * surface.slope - JUMP_SPEED;
        p.angularVelocity *= 0.32;
        p.crouch = Math.max(p.crouch, 0.42);
        this._takeOff();
        this.events.push({ type: 'jump', text: 'Прыжок' });
      } else {
        this._moveOnSnow(dt, surface, lean, brake);
      }
    }
    if (!p.grounded) this._moveInAir(dt, lean, brake);
    this._bufferedJump = Math.max(0, this._bufferedJump - dt);
    this.distance = Math.max(this.distance, p.x);
  }

  _moveOnSnow(dt, surface, lean, brake) {
    const p = this.p;
    const speed = p.vx;
    const slopeForce = GRAVITY * surface.slope / (1 + surface.slope ** 2);
    const resistance = 0.12 + this._profile.drag * speed * speed;
    const braking = brake ? 3.8 + Math.abs(speed) * 0.18 : 0;
    const direction = Math.abs(speed) > 0.01 ? Math.sign(speed) : Math.sign(slopeForce);
    let acceleration = slopeForce - direction * (resistance + braking);
    if (Math.abs(speed) < 0.04 && Math.abs(slopeForce) <= resistance + braking) acceleration = -speed / dt;
    let nextSpeed = clamp(speed + acceleration * dt, -this._profile.maxSpeed, this._profile.maxSpeed);
    if (speed * nextSpeed < 0 && Math.abs(slopeForce) <= resistance + braking) nextSpeed = 0;
    const nextX = p.x + (speed + nextSpeed) * 0.5 * dt;
    const nextSurface = this.terrain(nextX);
    const curvature = nextX === p.x ? 0 : (nextSurface.slope - surface.slope) / (nextX - p.x);
    // A crest launches the rider only when the ballistic path clears the next part of the slope.
    if (!brake && this._contactGrace === 0 && surface.kind === 'ramp'
      && curvature * speed * speed > GRAVITY + 2.5 && this._clearsCrest(lean)) {
      this._takeOff();
      return;
    }

    const targetX = nextX + nextSpeed * 0.065;
    const chord = Math.atan2(
      this._height(targetX + baseHalfLength) - this._height(targetX - baseHalfLength),
      baseHalfLength * 2,
    );
    const angularError = wrapAngle(chord + 0.035 * lean - p.angle);
    p.angularVelocity += (121 * angularError - 22 * p.angularVelocity) * dt;
    p.angle += p.angularVelocity * dt;
    const nextY = this.supportY(nextX, p.angle);
    p.vy = (nextY - p.y) / dt;
    p.x = nextX;
    p.y = nextY;
    p.vx = nextSpeed;
  }

  _takeOff() {
    this.p.grounded = false;
    this._launchAngle = this.p.angle;
    this._maxRotation = 0;
    this.airTime = 0;
  }

  _clearsCrest(lean) {
    const p = this.p;
    let angle = p.angle;
    let angularVelocity = p.angularVelocity;
    for (let tick = 1; tick <= 60; tick++) {
      const time = tick * STEP;
      angularVelocity = this._airAngularVelocity(STEP, p.x + p.vx * (time - STEP), angle, angularVelocity, lean);
      angle += angularVelocity * STEP;
      const projectedY = p.y + p.vy * time + 0.5 * GRAVITY * time ** 2;
      const clearance = this.supportY(p.x + p.vx * time, angle) - projectedY;
      if (clearance <= (tick === 60 ? 0.12 : 0)) return false;
    }
    return true;
  }

  _airAngularVelocity(dt, x, angle, velocity, lean) {
    const landingSurface = this.terrain(x + this.p.vx * 0.22);
    const angleError = wrapAngle(landingSurface.angle - angle);
    const assist = 1 - Math.abs(lean);
    // A released lean actively stabilises the rider; angular momentum is damped continuously.
    const acceleration = lean * 12 + assist * angleError * 22 - velocity * (0.55 + assist * 8.8);
    return clamp(velocity + acceleration * dt, -7.25, 7.25);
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
      const impact = Math.max(0, (p.vy - p.vx * surface.slope) * Math.cos(surface.angle));
      this._land(surface, impact);
      const remaining = dt - elapsed;
      if (remaining > 0 && p.grounded) this._moveOnSnow(remaining, surface, lean, brake);
    }
  }

  _land(surface, impact) {
    const p = this.p;
    const error = Math.abs(wrapAngle(p.angle - surface.angle));
    const beginner = this.time < 6;
    p.y = this.supportY(p.x, p.angle);
    if ((error > (beginner ? 1.5 : 1.25) && impact > 3) || impact > 16) {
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
    p.vx *= 1 - clamp(error * 0.13 + Math.max(0, impact - 8) * 0.022, 0, 0.32);
    p.vy = p.vx * surface.slope;
    this._contactGrace = 0.12;
    this.airTime = 0;

    if (airtime <= 0.14) return;
    this.events.push({ type: 'land', impact });
    const airtimePoints = Math.round(airtime * 28);
    const flips = Math.floor(this._maxRotation / TURN);
    const points = airtimePoints + flips * 180;
    this.comboLabel = flips ? 'Сальто' : 'Полёт';
    this.score += points;
    this.events.push({ type: 'trick', text: this.comboLabel, points });
  }
}
