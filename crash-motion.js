import { capsuleSeparation } from './collision.js';

const CRASH_STEP = 1 / 240;
const CRASH_GRAVITY = 13;
const CRASH_SKIN = .006;
const CRASH_SOLVER_PASSES = 8;
const CRASH_SIDES = ['back', 'front'];
const crashClamp = (x, low, high) => Math.min(high, Math.max(low, x));

const CRASH_JOINT_MASS = { hip: .24, shoulder: .23, head: .085 };
for (const side of CRASH_SIDES) {
  Object.assign(CRASH_JOINT_MASS, {
    [`${side}Hip`]: .055, [`${side}Knee`]: .065, [`${side}Ankle`]: .04,
    [`${side}Shoulder`]: .02, [`${side}Elbow`]: .024, [`${side}Wrist`]: .018,
  });
}

function crashSegmentAngle(a, b) {
  return Math.atan2(b[1] - a[1], b[0] - a[0]);
}

function crashTorsoAngle(pose) {
  return crashSegmentAngle(pose.shoulder, pose.hip) - Math.PI / 2;
}

function crashBoardProfile(g, scale) {
  const points = Array.from({ length: 9 }, (_, i) => [(i / 4 - 1) * g.baseHalfLength * scale, g.baseCenterY]);
  for (const t of [.25, .5, .75, 1]) {
    const x = ((1 - t) ** 2 * g.baseHalfLength + 2 * (1 - t) * t * g.tipControlX + t ** 2 * g.tipCenterX) * scale;
    const y = g.baseCenterY + t ** 2 * (g.tipCenterY - g.baseCenterY);
    points.push([-x, y], [x, y]);
  }
  return points;
}

function crashMakeBody(pose, joints) {
  const links = [], bends = [], circles = [];
  function link(first, second) {
    const a = joints[first], b = joints[second];
    links.push({ a, b, length: Math.hypot(a.point[0] - b.point[0], a.point[1] - b.point[1]) });
  }
  function circle(part, radius, first, second = first, along = 0, across = 0, soft = false) {
    const a = joints[first], b = joints[second];
    circles.push({ part, radius, a, b, along, across, soft, x: 0, y: 0 });
  }
  function localCircle(part, radius, joint, x, y, frame) {
    circle(part, radius, joint);
    Object.assign(circles.at(-1), { frame, offsetX: x, offsetY: y });
  }
  function bend(first, middle, last, maxFlex) {
    const a = joints[first], b = joints[middle], c = joints[last];
    const upper = crashSegmentAngle(a.point, b.point), lower = crashSegmentAngle(b.point, c.point);
    const flex = Math.atan2(Math.sin(lower - upper), Math.cos(lower - upper));
    bends.push({ a, b, c, side: Math.sign(flex) || 1, upperLimit: Math.max(maxFlex, Math.abs(flex)) });
  }

  link('hip', 'shoulder');
  link('head', 'shoulder');
  link('head', 'hip');
  localCircle('head', .118, 'head', -.06, -.073, 'headAngle');
  localCircle('head', .118, 'head', .059, -.084, 'headAngle');
  localCircle('head', .067, 'head', .14, -.053, 'headAngle');
  localCircle('head', .079, 'head', .087, .062, 'headAngle');
  localCircle('head', .055, 'head', -.074, .14, 'headAngle');
  for (const t of [.16, .36, .57, .77, .93]) circle('torso', .198 * pose.jacketScale, 'shoulder', 'hip', t);
  circle('hood', .102, 'shoulder', 'hip', -.025, -.05 * pose.jacketScale);
  for (const t of [.25, .47, .66]) circle('backpack', .109 * pose.packScale, 'shoulder', 'hip', t, -.205 * pose.jacketScale * pose.packScale);

  for (const side of CRASH_SIDES) {
    const hip = `${side}Hip`, knee = `${side}Knee`, ankle = `${side}Ankle`;
    const shoulder = `${side}Shoulder`, elbow = `${side}Elbow`, wrist = `${side}Wrist`;
    for (const joint of [hip, shoulder]) {
      link('hip', joint);
      link('shoulder', joint);
    }
    link(hip, knee);
    link(knee, ankle);
    link(shoulder, elbow);
    link(elbow, wrist);
    bend(hip, knee, ankle, 2.48);
    bend(shoulder, elbow, wrist, 2.55);
    for (const t of [.13, .38, .68]) circle('leg', .13, hip, knee, t);
    circle('knee', .109, knee);
    for (const t of [.3, .63, .92]) circle('leg', .096, knee, ankle, t, 0, t > .5);
    const direction = side === 'front' ? 1 : -1;
    const bootDepth = pose.boardTop - pose[ankle][1];
    for (const [x, radius] of [[-.107, .046], [0, .05], [.066, .049], [.158, .042]]) {
      localCircle('boot', radius, ankle, direction * x * pose.bootScale, bootDepth - radius, `${side}BootAngle`);
    }
    for (const t of [.16, .46, .78]) circle('arm', .093, shoulder, elbow, t);
    circle('elbow', .075, elbow);
    for (const t of [.36, .77]) circle('arm', .067, elbow, wrist, t);
    circle('hand', .066, elbow, wrist, 1.16);
    circle('hand', .049, elbow, wrist, 1.28);
  }
  // Keep the staggered shoulders/hips on their original sides of the torso.
  link('backHip', 'frontHip');
  link('backShoulder', 'frontShoulder');
  return { links, bends, circles };
}

function crashUpdateFrame(motion) {
  const pose = motion.riderPose;
  pose.headAngle = crashTorsoAngle(pose) + motion.headOffset;
  for (const side of CRASH_SIDES) {
    pose[`${side}BootAngle`] = crashSegmentAngle(pose[`${side}Knee`], pose[`${side}Ankle`]) + motion.bootOffsets[side];
  }
}

function crashCirclePosition(circle, pose) {
  const [ax, ay] = circle.a.point;
  if (circle.frame) {
    const angle = pose[circle.frame], cos = Math.cos(angle), sin = Math.sin(angle);
    circle.x = ax + circle.offsetX * cos - circle.offsetY * sin;
    circle.y = ay + circle.offsetX * sin + circle.offsetY * cos;
    return;
  }
  const dx = circle.b.point[0] - ax, dy = circle.b.point[1] - ay;
  const offset = circle.across / (Math.hypot(dx, dy) || 1);
  circle.x = ax + dx * circle.along + dy * offset;
  circle.y = ay + dy * circle.along - dx * offset;
}

function crashUpdateBounds(motion) {
  const { riderPose: pose, bounds, focus } = motion;
  bounds.left = bounds.top = Infinity;
  bounds.right = bounds.bottom = -Infinity;
  for (const circle of motion.circles) {
    crashCirclePosition(circle, pose);
    bounds.left = Math.min(bounds.left, circle.x - circle.radius);
    bounds.right = Math.max(bounds.right, circle.x + circle.radius);
    bounds.top = Math.min(bounds.top, circle.y - circle.radius);
    bounds.bottom = Math.max(bounds.bottom, circle.y + circle.radius);
  }
  focus.x = pose.hip[0] * .58 + pose.shoulder[0] * .42;
  focus.y = pose.hip[1] * .58 + pose.shoulder[1] * .42;
}

function crashEdgeLaunch(joints, x, y, vx, vy, omega, impact,catchDirection) {
  let totalMass = 0, cx = 0, cy = 0, inertia = 0;
  for (const joint of joints) {
    totalMass += joint.mass;
    cx += joint.mass * joint.point[0];
    cy += joint.mass * joint.point[1];
  }
  cx /= totalMass;
  cy /= totalMass;
  for (const joint of joints) inertia += joint.mass * ((joint.point[0] - cx) ** 2 + (joint.point[1] - cy) ** 2);

  const centreVX = vx - omega * (cy - y), centreVY = vy + omega * (cx - x);
  const forward = Math.sign(catchDirection) || Math.sign(vx) || 1;
  const kick = crashClamp(Math.abs(vx) * .33 + Math.max(0, impact) * .12, 0, 5.1);
  const spinLimit = Math.sqrt(omega ** 2 + totalMass * centreVX ** 2 * .45 / inertia);
  const spin = crashClamp(omega + forward * kick, -spinLimit, spinLimit);
  const remainingVX = Math.sqrt(Math.max(0, centreVX ** 2 - inertia / totalMass * Math.max(0, spin ** 2 - omega ** 2)));
  for (const joint of joints) {
    joint.vx = Math.sign(centreVX) * remainingVX * .88 - spin * (joint.point[1] - cy);
    joint.vy = centreVY + spin * (joint.point[0] - cx);
  }
}

export function createCrashMotion({ pose, x, y, angle, vx, vy, omega, boardGeometry = pose.boardGeometry,
  edgeCatch = false, impact = 0,catchDirection }) {
  const riderPose = { ...pose };
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const jointsByName = {};
  for (const [name, mass] of Object.entries(CRASH_JOINT_MASS)) {
    const [localX, localY] = pose[name];
    const dx = localX * cos - localY * sin, dy = localX * sin + localY * cos;
    const point = [x + dx, y + dy];
    riderPose[name] = point;
    jointsByName[name] = { point, mass, inverseMass: 1 / mass, vx: vx - omega * dy, vy: vy + omega * dx };
  }
  const joints = Object.values(jointsByName);
  const boardScale = pose.boardScale;
  const board = { x, y, angle, vx, vy, omega };
  if (edgeCatch) {
    crashEdgeLaunch(joints, x, y, vx, vy, omega, impact,catchDirection);
    board.vx *= .39;
    board.omega = crashClamp(omega * .5 + (Math.sign(catchDirection)||Math.sign(vx)) * Math.min(2.6, Math.abs(vx) * .20), -5, 5);
  }

  const motion = {
    time: 0, settled: false, riderPose, board, boardGeometry, boardScale,
    firstBodyContact: false, firstContactPart: null, focus: {}, bounds: {}, joints,
    ...crashMakeBody(pose, jointsByName), profile: crashBoardProfile(boardGeometry, boardScale),
    headOffset: pose.headAngle - crashTorsoAngle(pose), bootOffsets: {}, remainder: 0,
    bodyStill: 0, boardStill: 0, nextBoardImpact: 0, nextBodyImpact: 0,
  };
  for (const side of CRASH_SIDES) {
    motion.bootOffsets[side] = -crashSegmentAngle(pose[`${side}Knee`], pose[`${side}Ankle`]);
    riderPose[`${side}BootDepth`] = pose.boardTop - pose[`${side}Ankle`][1];
  }
  crashUpdateFrame(motion);
  crashUpdateBounds(motion);
  return motion;
}

function crashEnforceLength({ a, b, length }) {
  const dx = b.point[0] - a.point[0], dy = b.point[1] - a.point[1], distance = Math.hypot(dx, dy);
  if (distance < 1e-8) return;
  const correction = (distance - length) / (distance * (a.inverseMass + b.inverseMass));
  a.point[0] += dx * correction * a.inverseMass;
  a.point[1] += dy * correction * a.inverseMass;
  b.point[0] -= dx * correction * b.inverseMass;
  b.point[1] -= dy * correction * b.inverseMass;
}

function crashEnforceLinkVelocity({ a, b, length }) {
  if (length < 1e-8) return;
  const dx = b.point[0] - a.point[0], dy = b.point[1] - a.point[1];
  const distanceSquared = dx * dx + dy * dy;
  if (distanceSquared < 1e-12) return;
  const along = ((b.vx - a.vx) * dx + (b.vy - a.vy) * dy) / (distanceSquared * (a.inverseMass + b.inverseMass));
  a.vx += dx * along * a.inverseMass;
  a.vy += dy * along * a.inverseMass;
  b.vx -= dx * along * b.inverseMass;
  b.vy -= dy * along * b.inverseMass;
}

function crashLimitBend({ a, b, c, side, upperLimit }) {
  const ux = b.point[0] - a.point[0], uy = b.point[1] - a.point[1];
  const lx = c.point[0] - b.point[0], ly = c.point[1] - b.point[1];
  const bend = side * Math.atan2(ux * ly - uy * lx, ux * lx + uy * ly);
  const lowerLimit = -.045;
  if (bend > lowerLimit + .02 && bend < upperLimit - .02) return;
  const upperSquared = ux * ux + uy * uy, lowerSquared = lx * lx + ly * ly;
  if (upperSquared < 1e-10 || lowerSquared < 1e-10) return;
  const ax = -side * uy / upperSquared, ay = side * ux / upperSquared;
  const cx = -side * ly / lowerSquared, cy = side * lx / lowerSquared;
  const gradients = [[a, ax, ay], [b, -ax - cx, -ay - cy], [c, cx, cy]];
  let inverseInertia = 0, velocity = 0;
  for (const [joint, gx, gy] of gradients) {
    inverseInertia += joint.inverseMass * (gx * gx + gy * gy);
    velocity += joint.vx * gx + joint.vy * gy;
  }
  const correction = (crashClamp(bend, lowerLimit, upperLimit) - bend) / inverseInertia;
  const blocked = (bend <= lowerLimit + .02 && velocity < 0) || (bend >= upperLimit - .02 && velocity > 0);
  const impulse = blocked ? -velocity / inverseInertia : 0;
  for (const [joint, gx, gy] of gradients) {
    joint.point[0] += gx * correction * joint.inverseMass;
    joint.point[1] += gy * correction * joint.inverseMass;
    joint.vx += gx * impulse * joint.inverseMass;
    joint.vy += gy * impulse * joint.inverseMass;
  }
}

function crashSurfaceContact(x, y, radius, terrain, obstacles, softLayerFraction = 0) {
  const surface = terrain(x);
  const metric = Math.hypot(1, surface.slope);
  let nx = surface.slope / metric, ny = -1 / metric;
  const supportY = surface.y + (surface.softDepth ?? 0) * softLayerFraction;
  let depth = radius + CRASH_SKIN - (supportY - y) / metric;
  for (const item of obstacles) {
    if (x + radius < item.left || x - radius > item.right) continue;
    const point = [x, y];
    const hit = capsuleSeparation(point, point, radius, item.a, item.b, item.radius);
    if (CRASH_SKIN - hit.clearance > depth) {
      depth = CRASH_SKIN - hit.clearance;
      nx = hit.nx;
      ny = hit.ny;
    }
  }
  return { depth, nx, ny };
}

function crashBodyContact(circle, hit, report) {
  const { a, b, along, x, y, radius, part } = circle;
  const { depth, nx, ny } = hit;
  const shareB = a === b ? 0 : crashClamp(along, 0, 1), shareA = 1 - shareB;
  const aWeight = a.inverseMass * shareA, bWeight = b.inverseMass * shareB;
  const normalSpeed = (a.vx * shareA + b.vx * shareB) * nx + (a.vy * shareA + b.vy * shareB) * ny;
  const tangentSpeed = -(a.vx * shareA + b.vx * shareB) * ny + (a.vy * shareA + b.vy * shareB) * nx;
  const effectiveMass = aWeight * shareA + bWeight * shareB;
  const push = depth / effectiveMass;
  const resistance = crashClamp(tangentSpeed, -(.62 * Math.max(0, -normalSpeed) + .072), .62 * Math.max(0, -normalSpeed) + .072);
  const impulse = Math.max(0, -normalSpeed * (normalSpeed < -1.5 ? 1.09 : 1));

  for (const [joint, weight] of [[a, aWeight], [b, bWeight]]) {
    joint.point[0] += nx * push * weight;
    joint.point[1] += ny * push * weight;
    joint.vx += (nx * impulse + ny * resistance) / effectiveMass * weight;
    joint.vy += (ny * impulse - nx * resistance) / effectiveMass * weight;
    if (weight) joint.touching = true;
  }
  report({ type: 'body-impact', x: x - nx * radius, y: y - ny * radius, impact: Math.max(0, -normalSpeed), part });
}

function crashStepBody(motion, terrain, obstacles, events) {
  if (motion.bodyStill >= .3) return;
  let bodyHit, bootHit;
  function report(event) {
    if (event.part === 'boot') {
      if (!bootHit || event.impact > bootHit.impact) bootHit = event;
    } else if (!bodyHit || event.impact > bodyHit.impact) bodyHit = event;
  }
  for (const joint of motion.joints) {
    joint.touching = false;
    joint.beforeX = joint.point[0];
    joint.beforeY = joint.point[1];
    joint.vx *= .9996;
    joint.vy = joint.vy * .9996 + CRASH_GRAVITY * CRASH_STEP;
    joint.point[0] += joint.vx * CRASH_STEP;
    joint.point[1] += joint.vy * CRASH_STEP;
  }

  for (let pass = 0; pass < CRASH_SOLVER_PASSES; pass++) {
    for (const link of motion.links) crashEnforceLength(link);
    for (const link of motion.links) crashEnforceLinkVelocity(link);
    for (const bend of motion.bends) crashLimitBend(bend);
    crashUpdateFrame(motion);
    for (const circle of motion.circles) {
      crashCirclePosition(circle, motion.riderPose);
      const softLayerFraction = circle.soft || circle.part === 'boot' ? .64 : 0;
      const hit = crashSurfaceContact(circle.x, circle.y, circle.radius, terrain, obstacles, softLayerFraction);
      if (hit.depth > 0) crashBodyContact(circle, hit, report);
    }
  }

  const firstContact = bodyHit && !motion.firstBodyContact;
  if (firstContact) {
    motion.firstBodyContact = true;
    motion.firstContactPart = bodyHit.part;
  }
  const hit = firstContact || (bodyHit?.impact ?? -1) >= (bootHit?.impact ?? -1) ? bodyHit : bootHit;
  if (firstContact || (hit?.impact > 1.1 && motion.time >= motion.nextBodyImpact)) {
    events.push(hit);
    motion.nextBodyImpact = motion.time + .085;
  }

  let peakDisplacement = 0, touching = false;
  for (const joint of motion.joints) {
    const speed = Math.hypot(joint.vx, joint.vy);
    const limit = 28;
    if (speed > limit) {
      joint.vx *= limit / speed;
      joint.vy *= limit / speed;
    }
    if (joint.touching) {
      touching = true;
      joint.vx *= .957;
      joint.vy *= .957;
    }
    peakDisplacement = Math.max(peakDisplacement, Math.hypot(joint.point[0] - joint.beforeX, joint.point[1] - joint.beforeY));
  }
  crashUpdateFrame(motion);
  if (motion.firstBodyContact && touching && peakDisplacement < .24 * CRASH_STEP) motion.bodyStill += CRASH_STEP;
  else motion.bodyStill = 0;
  if (motion.bodyStill >= .3) for (const joint of motion.joints) joint.vx = joint.vy = 0;
}

function crashStepBoard(motion, terrain, obstacles, events) {
  if (motion.boardStill >= .3) return;
  const { board, boardGeometry: g } = motion;
  const radius = g.thickness * .5;
  const inertia = ((g.halfLength * motion.boardScale) ** 2 + radius ** 2) / 3;
  board.vx *= .9992;
  board.vy = board.vy * .9992 + CRASH_GRAVITY * CRASH_STEP;
  board.omega *= .998;
  board.x += board.vx * CRASH_STEP;
  board.y += board.vy * CRASH_STEP;
  board.angle += board.omega * CRASH_STEP;
  let strongest, touching = false;

  for (let pass = 0; pass < CRASH_SOLVER_PASSES; pass++) {
    const cos = Math.cos(board.angle), sin = Math.sin(board.angle);
    let deepest;
    for (const [x, y] of motion.profile) {
      const dx = x * cos - y * sin, dy = x * sin + y * cos;
      const hit = crashSurfaceContact(board.x + dx, board.y + dy, radius, terrain, obstacles, .95);
      if (hit.depth > (deepest?.depth ?? 0)) deepest = { ...hit, dx, dy };
    }
    if (!deepest) break;
    touching = true;
    const { nx, ny, dx, dy, depth } = deepest;
    const arm = dx * ny - dy * nx;
    const correction = depth / (1 + arm ** 2 / inertia);
    board.x += correction * nx;
    board.y += correction * ny;
    board.angle += correction * arm / inertia;

    const normalSpeed = (board.vx - board.omega * dy) * nx + (board.vy + board.omega * dx) * ny;
    const normalImpulse = Math.max(0, -normalSpeed * (normalSpeed < -1 ? 1.29 : 1) / (1 + arm ** 2 / inertia));
    const tangentArm = dx * nx + dy * ny;
    const tangentSpeed = -(board.vx - board.omega * dy) * ny + (board.vy + board.omega * dx) * nx;
    const friction = .49 * normalImpulse + .028;
    const tangentImpulse = crashClamp(-tangentSpeed / (1 + tangentArm ** 2 / inertia), -friction, friction);
    board.vx += nx * normalImpulse - ny * tangentImpulse;
    board.vy += ny * normalImpulse + nx * tangentImpulse;
    board.omega += (arm * normalImpulse + tangentArm * tangentImpulse) / inertia;

    if (!strongest || -normalSpeed > strongest.impact) strongest = {
      type: 'board-impact', x: board.x + dx - nx * radius, y: board.y + dy - ny * radius,
      impact: Math.max(0, -normalSpeed), part: 'board',
    };
  }

  if (strongest?.impact > .9 && motion.time >= motion.nextBoardImpact) {
    events.push(strongest);
    motion.nextBoardImpact = motion.time + .10;
  }
  if (touching) {
    board.vx *= .987;
    board.vy *= .987;
    board.omega *= .98;
  }
  if (touching && Math.hypot(board.vx, board.vy, board.omega * .5) < .13) motion.boardStill += CRASH_STEP;
  else motion.boardStill = 0;
  if (motion.boardStill >= .3) board.vx = board.vy = board.omega = 0;
}

export function stepCrashMotion(motion, dt, { terrain, obstacles = () => [] }) {
  const events = [];
  if (motion.settled || !Number.isFinite(dt) || dt <= 0) return events;
  motion.remainder += Math.min(dt, .125);
  const visibleObstacles = obstacles(Math.min(motion.bounds.left, motion.board.x) - 4,
    Math.max(motion.bounds.right, motion.board.x) + 4);
  while (motion.remainder + 1e-9 >= CRASH_STEP && !motion.settled) {
    motion.remainder -= CRASH_STEP;
    motion.time += CRASH_STEP;
    crashStepBody(motion, terrain, visibleObstacles, events);
    crashStepBoard(motion, terrain, visibleObstacles, events);
    motion.settled = motion.bodyStill >= .3 && motion.boardStill >= .3;
  }
  crashUpdateBounds(motion);
  return events;
}
