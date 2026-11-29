const riderPoseClamp = (value, min, max) => Math.min(max, Math.max(min, value));
const riderPoseMix = (a, b, amount) => a + (b - a) * amount;

// The signed bend selects the side of the line between the fixed endpoints.
function riderPoseBendJoint(start, end, upper, lower, bend) {
  const dx = end[0] - start[0], dy = end[1] - start[1];
  const distance = Math.hypot(dx, dy) || .0001;
  const length = riderPoseClamp(distance, Math.abs(upper - lower) + .0001, upper + lower);
  const along = distance * (upper ** 2 - lower ** 2 + length ** 2) / (2 * length ** 2);
  const offset = bend * Math.sqrt(Math.max(0, upper ** 2 - (along * length / distance) ** 2));
  return [start[0] + (dx * along - dy * offset) / distance,
    start[1] + (dy * along + dx * offset) / distance];
}

export function makeRiderPose({
  crouch = 0, lean = 0, air = false, speed = 0, clock = 0,
  charge = 0, grab = 0, impact = 0, tailPress = 0, boardGeometry,
}) {
  const tilt = riderPoseClamp(lean, -1, 1);
  const tuck = riderPoseClamp(grab, 0, 1) * Number(air);
  const press = riderPoseClamp(tailPress, 0, 1);
  const flex = riderPoseClamp(Math.max(crouch + charge * .22 + impact * .3 + tuck * .28, tuck * .91), 0, 1);
  const wind = riderPoseClamp(Math.abs(speed) / 15, 0, 1);
  const sway = Math.sin(clock * 4.5) * (.01 + wind * .012);
  const flutter = Math.sin(clock * 13) * wind * .014;
  const boardTop = boardGeometry.baseCenterY - boardGeometry.thickness / 2;
  const backAnkle = [-.335, boardTop - .185], frontAnkle = [.319, boardTop - .18];
  const hip = [riderPoseMix(-.09 + tilt * .15 - tuck * .045, backAnkle[0] + .035, press),
    riderPoseMix(-.985 + flex * .31, -.86 + flex * .035, press)];
  const shoulder = [hip[0] + riderPoseMix(.19 + tilt * .17 + flex * .115 + tuck * .24, .285, press),
    hip[1] - .605 + flex * .125 + tuck * .17];
  const head = [shoulder[0] + .062 + flex * .064, shoulder[1] - .21 + flex * .033];
  const headAngle = .06 + tilt * .09 + flex * .16 + press * .14;
  const backHip = [hip[0] - .1, hip[1] + .02], frontHip = [hip[0] + .098, hip[1] + .012];
  const backKnee = riderPoseBendJoint(backHip, backAnkle, .409, .385, -1);
  const frontKnee = riderPoseBendJoint(frontHip, frontAnkle, .443, .407, -1);
  const backShoulder = [shoulder[0] - .098, shoulder[1] + .066];
  const frontShoulder = [shoulder[0] + .072, shoulder[1] + .061];
  const backWrist = [backShoulder[0] - .49 - wind * .08 - press * .08,
    backShoulder[1] + .285 + tilt * .12 + sway - Number(air) * .13 - press * .13];
  const frontWrist = [riderPoseMix(frontShoulder[0] + .5 + press * .07, boardGeometry.baseHalfLength - .065, tuck),
    riderPoseMix(frontShoulder[1] + .31 - tilt * .12 - sway - Number(air) * .095 - press * .13, boardTop - .12, tuck)];
  const backElbow = riderPoseBendJoint(backShoulder, backWrist, .34, .315, -1);
  const frontElbow = riderPoseBendJoint(frontShoulder, frontWrist, .355, .332, riderPoseMix(1, .48, tuck));

  return {
    boardGeometry, boardTop, hip, shoulder, head, headAngle, flutter,
    backAnkle, frontAnkle, backHip, frontHip, backKnee, frontKnee,
    backShoulder, frontShoulder, backWrist, frontWrist, backElbow, frontElbow,
  };
}

function riderPoseAlong(a, b, amount) {
  return [riderPoseMix(a[0], b[0], amount), riderPoseMix(a[1], b[1], amount)];
}

function riderPoseLocalFrame(origin, angle, scaleY = 1) {
  const cos = Math.cos(angle), sin = Math.sin(angle);
  return ([x, y]) => [origin[0] + x * cos - y * scaleY * sin, origin[1] + x * sin + y * scaleY * cos];
}

// Each capsule follows a visible part of the clothing. The boots and board
// are handled by the board contact model. Capsules end at the trouser cuffs.
export function riderCollisionShapes(pose) {
  const { hip, shoulder, head, headAngle, flutter, backAnkle, frontAnkle,
    backHip, frontHip, backKnee, frontKnee,
    backShoulder, frontShoulder, backWrist, frontWrist, backElbow, frontElbow } = pose;
  const shapes = [];
  const capsule = (a, b, radius, part) => shapes.push({ a, b, radius, part });
  const localCapsule = (frame, a, b, radius, part) => capsule(frame(a), frame(b), radius, part);

  const helmet = riderPoseLocalFrame(head, headAngle);
  localCapsule(helmet, [-.053, -.073], [.057, -.092], .112, 'head');
  localCapsule(helmet, [-.108, -.057], [-.104, -.009], .073, 'head');
  localCapsule(helmet, [.061, -.041], [.144, -.045], .061, 'head');
  localCapsule(helmet, [.045, .062], [.103, .055], .074, 'head');
  localCapsule(helmet, [-.071, .108], [-.064, .148], .046, 'head');

  const torsoDx = hip[0] - shoulder[0], torsoDy = hip[1] - shoulder[1];
  const torso = riderPoseLocalFrame(shoulder, Math.atan2(-torsoDx, torsoDy),
    Math.hypot(torsoDx, torsoDy) / .59);
  localCapsule(torso, [.012, .101], [.002, .451], .177, 'torso');
  localCapsule(torso, [-.126, .562 + flutter], [.141, .569], .069, 'torso');
  localCapsule(torso, [-.096, -.024], [.028, -.042], .087, 'hood');
  localCapsule(torso, [-.207, .161], [-.213, .337], .101, 'backpack');

  for (const [start, knee, ankle] of [[backHip, backKnee, backAnkle], [frontHip, frontKnee, frontAnkle]]) {
    capsule(riderPoseAlong(start, knee, .10), riderPoseAlong(start, knee, .65), .125, 'leg');
    capsule(riderPoseAlong(start, knee, .75), riderPoseAlong(knee, ankle, .12), .106, 'knee');
    capsule(riderPoseAlong(knee, ankle, .14), riderPoseAlong(knee, ankle, .81), .088, 'leg');
    const cuff = riderPoseLocalFrame(ankle, Math.atan2(ankle[1] - knee[1], ankle[0] - knee[0]));
    localCapsule(cuff, [-.006, -.064], [-.006, .064], .025, 'leg');
  }

  for (const [start, elbow, wrist] of [[backShoulder, backElbow, backWrist], [frontShoulder, frontElbow, frontWrist]]) {
    capsule(riderPoseAlong(start, elbow, .08), riderPoseAlong(start, elbow, .69), .089, 'arm');
    capsule(riderPoseAlong(start, elbow, .75), riderPoseAlong(elbow, wrist, .23), .072, 'elbow');
    capsule(riderPoseAlong(elbow, wrist, .24), riderPoseAlong(elbow, wrist, .88), .063, 'arm');
    const mitten = riderPoseLocalFrame(wrist, Math.atan2(wrist[1] - elbow[1], wrist[0] - elbow[0]));
    localCapsule(mitten, [.009, .005], [.071, -.009], .061, 'hand');
  }

  return shapes;
}
