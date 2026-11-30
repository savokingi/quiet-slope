const ghostMaxFrames = 3600;
const ghostFrameInterval = .05;
const ghostMaxTime = 10_000_000;
const ghostMaxCoordinate = 1_000_000_000;
const ghostMaxAngle = 10_000_000;
const ghostFrameNames = ['x', 'y', 'angle', 'crouch', 'lean', 'air', 'grab', 'tailPress', 'grindTurn'];
const ghostFrameLimits = [
  [0, ghostMaxTime, 10_000],
  [-ghostMaxCoordinate, ghostMaxCoordinate, 1000],
  [-ghostMaxCoordinate, ghostMaxCoordinate, 1000],
  [-ghostMaxAngle, ghostMaxAngle, 10_000],
  [0, 1, 100],
  [-1, 1, 100],
  [0, 1, 100],
  [0, 1, 100],
  [0, 1, 100],
  [0, 1, 100],
];

function ghostInRange(value, min, max) {
  return Number.isFinite(value) && value >= min && value <= max;
}

function ghostRound(value, precision) {
  return Math.round(value * precision) / precision || 0;
}

function ghostNormalizeFrame(frame) {
  if (!Array.isArray(frame) || frame.length !== ghostFrameLimits.length) return null;
  const result = new Array(frame.length);
  for (let index = 0; index < frame.length; index++) {
    const [min, max, precision] = ghostFrameLimits[index];
    if (!ghostInRange(frame[index], min, max)) return null;
    result[index] = ghostRound(frame[index], precision);
  }
  return result;
}

export class GhostRecorder {
  #frames = [];
  #latest = null;
  #interval = ghostFrameInterval;
  #nextTime = 0;
  #route;

  constructor({ seed, profile, outfit = 'classic' }) {
    this.#route = { seed, profile, outfit };
  }

  capture(time, p) {
    if (!p || p.falling || p.crashed) return;
    const frame = ghostNormalizeFrame([
      time, p.x, p.y, p.angle, p.visualCrouch, p.visualLean, p.airPose, p.grab, p.tailPress, p.grindTurn,
    ]);
    if (!frame || (this.#latest && frame[0] <= this.#latest[0])) return;
    this.#latest = frame;
    const timestamp = frame[0];
    if (timestamp < this.#nextTime) return;

    // Keep one slot for the latest pose, even when it falls between samples.
    if (this.#frames.length === ghostMaxFrames - 1) {
      this.#frames = this.#frames.filter((_, index) => index % 2 === 0);
      this.#interval *= 2;
      this.#nextTime = ghostRound(this.#frames.at(-1)[0] + this.#interval, 10_000);
      if (timestamp < this.#nextTime) return;
    }

    this.#frames.push(frame);
    if (this.#frames.length === 1) this.#nextTime = timestamp;
    const elapsedIntervals = Math.floor((timestamp - this.#nextTime + .00001) / this.#interval);
    this.#nextTime = ghostRound(this.#nextTime + (elapsedIntervals + 1) * this.#interval, 10_000);
  }

  finish({ distance, score }) {
    if (!this.#latest) return null;
    const frames = this.#frames.slice();
    if (frames.at(-1) !== this.#latest) frames.push(this.#latest);
    return validateGhost({
      version: 1,
      ...this.#route,
      distance,
      score,
      duration: this.#latest[0],
      frames,
    });
  }
}

export function validateGhost(value, { profile: expectedProfile } = {}) {
  if (!value || typeof value !== 'object' || value.version !== 1) return null;
  const { seed, profile, outfit, distance, score, duration, frames } = value;
  const routeId = /^[a-z0-9_-]{1,32}$/i;
  if (!Number.isInteger(seed) || !ghostInRange(seed, 0, 0xffffffff)
    || typeof profile !== 'string' || !routeId.test(profile)
    || (expectedProfile !== undefined && profile !== expectedProfile)
    || typeof outfit !== 'string' || !routeId.test(outfit)
    || !ghostInRange(distance, 0, ghostMaxCoordinate)
    || !ghostInRange(score, 0, Number.MAX_SAFE_INTEGER)
    || !ghostInRange(duration, 0, ghostMaxTime)
    || !Array.isArray(frames) || frames.length < 1 || frames.length > ghostMaxFrames) return null;

  const cleanFrames = [];
  let previousTime = -1;
  for (const frame of frames) {
    const cleanFrame = ghostNormalizeFrame(frame);
    if (!cleanFrame || cleanFrame[0] <= previousTime) return null;
    cleanFrames.push(cleanFrame);
    previousTime = cleanFrame[0];
  }
  if (duration !== frames.at(-1)[0]) return null;

  return { version: 1, seed, profile, outfit, distance, score, duration: previousTime, frames: cleanFrames };
}

export function sampleGhost(record, time) {
  const frames = record?.frames;
  if (!frames?.length || !ghostInRange(time, frames[0][0], frames.at(-1)[0])) return null;

  let left = 0;
  let right = frames.length - 1;
  while (right - left > 1) {
    const middle = Math.floor((left + right) / 2);
    if (frames[middle][0] <= time) left = middle;
    else right = middle;
  }
  const start = frames[left];
  const end = frames[right];
  const fraction = left === right ? 0 : (time - start[0]) / (end[0] - start[0]);
  const pose = { opacity: 1 };
  for (const [index, name] of ghostFrameNames.entries()) {
    const from = start[index + 1];
    const to = end[index + 1];
    pose[name] = fraction === 1 ? to : from + (to - from) * fraction;
  }
  return pose;
}

export function isBetterGhost(candidate, current) {
  if (!candidate) return false;
  if (!current) return true;
  if (candidate.profile !== current.profile || current.distance > candidate.distance + .1) return false;
  return candidate.distance > current.distance + .1 || candidate.score > current.score;
}
