const AIR_DAMPING = .065;
const STEERING_RATE = 9;
const STEERING_MOMENTUM = 1.2;
const MAX_AIR_OMEGA = 14;

function bounded(value, min, max, fallback) {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

// The fractions add up to the mass of the rider and equipment. The moment
// is divided by that same mass, so mass cancels out of the flight equations.
export function riderMassProperties(pose) {
  let x = 0, y = 0, secondMoment = 0;
  function point(px, py, fraction, intrinsicMoment = 0) {
    x += px * fraction;
    y += py * fraction;
    secondMoment += fraction * (px ** 2 + py ** 2 + intrinsicMoment);
  }
  function segment(a, b, fraction, center, radius = 0) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    point(a[0] + center * dx, a[1] + center * dy, fraction,
      (dx ** 2 + dy ** 2) / 12 + radius ** 2 / 4);
  }

  segment(pose.shoulder, pose.hip, .435, .53, .18);
  point(pose.head[0], pose.head[1], .085, .011);
  for (const side of ['back', 'front']) {
    const hip = pose[`${side}Hip`], knee = pose[`${side}Knee`], ankle = pose[`${side}Ankle`];
    const shoulder = pose[`${side}Shoulder`], elbow = pose[`${side}Elbow`], wrist = pose[`${side}Wrist`];
    segment(hip, knee, .10, .43);
    segment(knee, ankle, .047, .44);
    segment(shoulder, elbow, .027, .45);
    segment(elbow, wrist, .021, .55);
    point(ankle[0], (ankle[1] + pose.boardTop) * .5, .020, .006);
  }
  const board = pose.boardGeometry;
  const halfLength = board.halfLength * pose.boardScale;
  point(0, board.baseCenterY, .05, halfLength ** 2 / 3 + board.thickness ** 2 / 12);
  return { x, y, inertia: secondMoment - x ** 2 - y ** 2 };
}

export function airRotationStep({ omega, inertia, previousInertia, lean, steering = 0, dt }) {
  const currentInertia = bounded(inertia, .06, 1.25, .3);
  const lastInertia = bounded(previousInertia, .06, 1.25, currentInertia);
  const oldOmega = bounded(omega, -MAX_AIR_OMEGA, MAX_AIR_OMEGA, 0);
  const oldSteering = bounded(steering, -1, 1, 0);
  const time = bounded(dt, 0, Infinity, 0);
  const input = bounded(lean, -1, 1, 0);
  const displacement = input ? input - oldSteering : 0;
  const nextSteering = bounded(oldSteering - displacement * Math.expm1(-STEERING_RATE * time), -1, 1, oldSteering);
  const decay = Math.exp(-AIR_DAMPING * time);

  // Only a shift between steering positions gives a correction. Neutral holds
  // the last position so releasing a button doesn't take back that correction.
  // Integrate the decaying correction over the step along with angular drag.
  const responseRate = STEERING_RATE - AIR_DAMPING;
  const correction = -STEERING_MOMENTUM * displacement * Math.expm1(-responseRate * time)
    * decay * STEERING_RATE / responseRate;
  const momentum = oldOmega * lastInertia * decay + correction;
  return { omega: bounded(momentum / currentInertia, -MAX_AIR_OMEGA, MAX_AIR_OMEGA, 0), steering: nextSteering };
}
