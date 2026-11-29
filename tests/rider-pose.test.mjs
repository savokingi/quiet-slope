import assert from 'node:assert/strict';
import test from 'node:test';
import { BOARD_GEOMETRY } from '../physics.js';
import { makeRiderPose, riderCollisionShapes } from '../rider-pose.js';

const pose = (options = {}) => makeRiderPose({ boardGeometry: BOARD_GEOMETRY, ...options });

function bottom({ a, b, radius }, angle = 0) {
  const vertical = ([x, y]) => x * Math.sin(angle) + y * Math.cos(angle);
  return Math.max(vertical(a), vertical(b)) + radius;
}

function kneeFlex(hip, knee, ankle) {
  const thigh = [knee[0] - hip[0], knee[1] - hip[1]];
  const shin = [ankle[0] - knee[0], ankle[1] - knee[1]];
  const dot = thigh[0] * shin[0] + thigh[1] * shin[1];
  const cross = thigh[0] * shin[1] - thigh[1] * shin[0];
  return Math.atan2(Math.abs(cross), dot);
}

test('standing, crouching and reaching for a flat board leave every body part above the snow', () => {
  const options = [
    {},
    { crouch: 1, lean: 1, impact: 1 },
    { crouch: 1, lean: -1, charge: 1 },
    { crouch: 1, air: true, grab: 1, lean: 1, speed: 12, clock: .25 },
    { crouch: 1, air: true, grab: 1, lean: -1, speed: 12, clock: .25 },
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
  const backFlex = kneeFlex(press.backHip, press.backKnee, press.backAnkle);
  const frontFlex = kneeFlex(press.frontHip, press.frontKnee, press.frontAnkle);
  assert.ok(backFlex > frontFlex);
  assert.ok(frontFlex < kneeFlex(standing.frontHip, standing.frontKnee, standing.frontAnkle));
  assert.ok(press.frontWrist[1] - press.frontShoulder[1] < standing.frontWrist[1] - standing.frontShoulder[1]);
  assert.ok(press.backWrist[1] - press.backShoulder[1] < standing.backWrist[1] - standing.backShoulder[1]);
  assert.ok(riderCollisionShapes(press).every((shape) => bottom(shape, -.28) < BOARD_GEOMETRY.baseY));
});
