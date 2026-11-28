const STEP = 1 / 240;
const GRAVITY = 13;
const JUMP_SPEED = 8.25;
const JUMP_BUFFER = 0.15;
const BOARD_CLEARANCE = 0.12;
const TURN = 2 * Math.PI;

const PROFILES = {
  forest: {
    startSpeed: 7, maxSpeed: 10.5, drag: 0.035, grade: 0.12,
    openingWave: [0.5, 16], waves: [[2.8, 24], [0.56, 11]],
    rampSpacing: 46, rampStart: 32, rampWidth: 5.1, rampHeight: 1.55,
  },
  ridge: {
    startSpeed: 7.3, maxSpeed: 11.2, drag: 0.033, grade: 0.13,
    openingWave: [0.92, 20], waves: [[4.3, 30], [0.95, 13]],
    rampSpacing: 52, rampStart: 35, rampWidth: 5.8, rampHeight: 1.88,
  },
  pass: {
    startSpeed: 7.9, maxSpeed: 12, drag: 0.029, grade: 0.15,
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
      y: start.y - BOARD_CLEARANCE,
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
    this._jumpHeld = false;
    this._bufferedJump = 0;
    this._contactGrace = 0;
    this._launchAngle = start.angle;
    this._maxRotation = 0;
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
        p.vx = clamp(p.vx + Math.sin(surface.angle) * JUMP_SPEED * 0.32, 1.8, this._profile.maxSpeed);
        p.vy = p.vx * surface.slope - JUMP_SPEED;
        p.angularVelocity *= 0.32;
        p.crouch = Math.max(p.crouch, 0.42);
        this._takeOff();
        this.events.push({ type: 'jump', text: 'Прыжок' });
      } else {
        this._moveOnSnow(dt, surface, lean, brake);
      }
    }
    if (!p.grounded) this._moveInAir(dt, lean);
    this._bufferedJump = Math.max(0, this._bufferedJump - dt);
    this.distance = Math.max(this.distance, p.x);
  }

  _moveOnSnow(dt, surface, lean, brake) {
    const p = this.p;
    const speed = p.vx;
    const drag = this._profile.drag * speed * speed;
    const braking = brake ? 1.6 + speed * 0.92 : 0;
    const glide = brake ? 0 : Math.max(0, 5.6 - speed) * 3.2;
    const acceleration = 0.85 + GRAVITY * surface.slope / (1 + surface.slope ** 2)
      + 1.05 * lean - drag - braking + glide;
    const nextSpeed = clamp(speed + acceleration * dt, 2.2, this._profile.maxSpeed);
    const nextX = p.x + (speed + nextSpeed) * 0.5 * dt;
    const nextSurface = this.terrain(nextX);
    const curvature = (nextSurface.slope - surface.slope) / (nextX - p.x);
    // A crest launches the rider only when the ballistic path clears the next part of the slope.
    if (!brake && this._contactGrace === 0 && surface.kind === 'ramp'
      && curvature * speed * speed > GRAVITY + 2.5) {
      const lookAhead = 0.24;
      const future = this.terrain(p.x + speed * lookAhead);
      const projectedY = surface.y + p.vy * lookAhead + 0.5 * GRAVITY * lookAhead ** 2;
      if (future.y - projectedY > 0.12) {
        this._takeOff();
        return;
      }
    }

    p.x = nextX;
    p.y = nextSurface.y - BOARD_CLEARANCE;
    p.vx = nextSpeed;
    p.vy = nextSpeed * nextSurface.slope;
    const weightShift = 0.16 * lean - 0.045 * p.crouch;
    const angularError = wrapAngle(nextSurface.angle + weightShift - p.angle);
    p.angularVelocity += (144 * angularError - 24 * p.angularVelocity) * dt;
    p.angle = wrapAngle(p.angle + p.angularVelocity * dt);
  }

  _takeOff() {
    this.p.grounded = false;
    this._launchAngle = this.p.angle;
    this._maxRotation = 0;
    this.airTime = 0;
  }

  _moveInAir(dt, lean) {
    const p = this.p;
    const nextX = p.x + p.vx * dt;
    const surface = this.terrain(nextX);
    const nextY = p.y + p.vy * dt + 0.5 * GRAVITY * dt * dt;
    const landingSurface = this.terrain(p.x + p.vx * 0.22);
    const angleError = wrapAngle(landingSurface.angle - p.angle);
    const assist = 1 - Math.abs(lean);
    const angularAcceleration = lean * 12 + assist * angleError * 12.5
      - p.angularVelocity * (0.55 + assist * 5.8);
    p.angularVelocity = clamp(p.angularVelocity + angularAcceleration * dt, -7.25, 7.25);
    p.angle += p.angularVelocity * dt;
    this.airTime += dt;
    this._maxRotation = Math.max(this._maxRotation, Math.abs(p.angle - this._launchAngle));

    p.x = nextX;
    p.y = nextY;
    p.vy += GRAVITY * dt;
    const towardSurface = p.vy - p.vx * surface.slope;
    if (p.y >= surface.y - BOARD_CLEARANCE && towardSurface >= -0.02) {
      const impact = Math.max(0, towardSurface * Math.cos(surface.angle));
      this._land(surface, impact);
    }
  }

  _land(surface, impact) {
    const p = this.p;
    const error = Math.abs(wrapAngle(p.angle - surface.angle));
    const beginner = this.time < 6;
    p.y = surface.y - BOARD_CLEARANCE;
    if ((error > (beginner ? 2.25 : 1.55) && impact > (beginner ? 7 : 4.5)) || impact > 16) {
      p.crashed = true;
      p.crashReason = impact > 16 ? 'Слишком жёсткое приземление' : 'Доска под углом к склону';
      p.vx = 0;
      p.vy = 0;
      p.angularVelocity = 0;
      this.events.push({ type: 'crash', text: p.crashReason, impact });
      return;
    }

    const airtime = this.airTime;
    p.grounded = true;
    p.angle = wrapAngle(surface.angle + wrapAngle(p.angle - surface.angle) * 0.46);
    p.angularVelocity *= 0.26;
    p.crouch = Math.max(p.crouch, clamp(0.34 + impact * 0.06, 0.34, 0.88));
    p.vx *= 1 - clamp(error * 0.13 + Math.max(0, impact - 8) * 0.022, 0, 0.32);
    p.vy = p.vx * surface.slope;
    this._contactGrace = 0.12;
    this.airTime = 0;

    if (airtime <= 0.14) return;
    this.events.push({ type: 'land', impact });
    const airtimePoints = Math.round(airtime * 28);
    const flips = Math.floor((this._maxRotation + 0.34) / TURN);
    const points = airtimePoints + flips * 180;
    this.comboLabel = flips ? 'Сальто' : 'Полёт';
    this.score += points;
    this.events.push({ type: 'trick', text: this.comboLabel, points });
  }
}
