import assert from 'node:assert/strict';
import test from 'node:test';
import { BOARD_GEOMETRY } from '../physics.js';
import { makeRiderPose, riderBoardScale, riderCollisionShapes } from '../rider-pose.js';

const pose = (options = {}) => makeRiderPose({ boardGeometry: BOARD_GEOMETRY, ...options });

function bottom({ a, b, radius }, angle = 0) {
  const vertical = ([x, y]) => x * Math.sin(angle) + y * Math.cos(angle);
  return Math.max(vertical(a), vertical(b)) + radius;
}

function jointFlex(start, joint, end) {
  const upper = [joint[0] - start[0], joint[1] - start[1]];
  const lower = [end[0] - joint[0], end[1] - joint[1]];
  const dot = upper[0] * lower[0] + upper[1] * lower[1];
  const cross = upper[0] * lower[1] - upper[1] * lower[0];
  return Math.atan2(Math.abs(cross), dot);
}

test('standing, crouching and reaching for a flat board leave every body part above the snow', () => {
  const options = [
    {},
    { crouch: 1, lean: 1, impact: 1 },
    { crouch: 1, lean: -1, charge: 1 },
    { crouch: 1, air: true, grab: 1, lean: 1, speed: 12, clock: .25 },
    { crouch: 1, air: true, grab: 1, lean: -1, speed: 12, clock: .25 },
    { crouch: .65, grind: .5, lean: -.5 },
    { crouch: .65, grind: 1, lean: .5 },
  ];
  for (const input of options) {
    for (const shape of riderCollisionShapes(pose(input))) {
      assert.ok(Number.isFinite(bottom(shape)) && bottom(shape) < BOARD_GEOMETRY.baseY,
        `${shape.part} must clear the snow in ${JSON.stringify(input)}`);
    }
  }
});

test('the inverted rider collides through the helmet, backpack and torso', () => {
  const shapes = riderCollisionShapes(pose());
  const parts = new Set(shapes.map((shape) => shape.part));
  for (const part of ['head', 'torso', 'backpack', 'arm', 'hand', 'leg', 'knee']) {
    assert.ok(parts.has(part));
  }
  assert.ok(!parts.has('board') && !parts.has('boot'));
  const touching = new Set(shapes.filter((shape) => bottom(shape, Math.PI) >= BOARD_GEOMETRY.baseY)
    .map((shape) => shape.part));
  for (const part of ['head', 'backpack', 'torso']) assert.ok(touching.has(part));
});

test('tail press shifts weight over the back binding and extends the front leg', () => {
  const standing = pose({ crouch: .56, lean: -1 });
  const press = pose({ crouch: .56, lean: -1, tailPress: 1 });
  assert.deepEqual(press.backAnkle, standing.backAnkle);
  assert.deepEqual(press.frontAnkle, standing.frontAnkle);
  assert.ok(Math.abs(press.hip[0] - press.backAnkle[0]) < .05);
  assert.ok(press.hip[0] < standing.hip[0]);
  const backFlex = jointFlex(press.backHip, press.backKnee, press.backAnkle);
  const frontFlex = jointFlex(press.frontHip, press.frontKnee, press.frontAnkle);
  assert.ok(backFlex > frontFlex);
  assert.ok(frontFlex < jointFlex(standing.frontHip, standing.frontKnee, standing.frontAnkle));
  assert.ok(press.frontWrist[1] - press.frontShoulder[1] < standing.frontWrist[1] - standing.frontShoulder[1]);
  assert.ok(press.backWrist[1] - press.backShoulder[1] < standing.backWrist[1] - standing.backShoulder[1]);
  assert.ok(riderCollisionShapes(press).every((shape) => bottom(shape, -.28) < BOARD_GEOMETRY.baseY));
});

test('the boardslide projects both bindings with the board and turns the shoulders outward', () => {
  const straight = pose();
  assert.equal(riderBoardScale(-1), 1);
  assert.equal(riderBoardScale(1.5), riderBoardScale(1));
  let shoulderSpan = straight.frontShoulder[0] - straight.backShoulder[0];
  for (const [grind, scale] of [[.5, .65], [1, .3]]) {
    const turn = pose({ grind });
    assert.equal(turn.boardScale, riderBoardScale(grind));
    assert.ok(Math.abs(turn.boardScale - scale) < 1e-12);
    for (const side of ['backAnkle', 'frontAnkle']) {
      assert.equal(turn[side][0], straight[side][0] * turn.boardScale);
      assert.equal(turn[side][1], straight[side][1]);
    }
    const span = turn.frontShoulder[0] - turn.backShoulder[0];
    assert.ok(span > shoulderSpan);
    shoulderSpan = span;
  }
});

test('arms stay bent and below the shoulders as they balance, jump and grab', () => {
  for (const options of [{}, { lean: 1 }, { lean: -1 }, { air: true }, { air: true, grab: 1 }, { grind: 1 }]) {
    const rider = pose({ ...options, speed: 12, clock: .25 });
    const hands = riderCollisionShapes(rider).filter(({ part }) => part === 'hand');
    for (const [index, side] of ['back', 'front'].entries()) {
      const shoulder = rider[`${side}Shoulder`], elbow = rider[`${side}Elbow`], wrist = rider[`${side}Wrist`];
      assert.ok(wrist[1] > shoulder[1]);
      assert.ok(jointFlex(shoulder, elbow, wrist) > .4);
      assert.ok(Math.hypot(hands[index].a[0] - wrist[0], hands[index].a[1] - wrist[1]) < .02);
    }
  }
});
