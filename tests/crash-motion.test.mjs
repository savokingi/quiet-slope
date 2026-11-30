import assert from 'node:assert/strict';
import test from 'node:test';
import { createCrashMotion, stepCrashMotion } from '../crash-motion.js';
import { BOARD_GEOMETRY } from '../physics.js';
import { drawCrashSnowboarder } from '../rider.js';
import { makeRiderPose, riderCollisionShapes } from '../rider-pose.js';

const terrain = (x) => ({ y: .22 * x + .025 * Math.sin(x * 2), slope: .22 + .05 * Math.cos(x * 2) });
const course = { terrain };
const pose = makeRiderPose({ air: true, speed: 10, lean: .4, boardGeometry: BOARD_GEOMETRY });
const launch = { pose, x: 0, y: -.46, angle: .42, vx: 10, vy: 5, omega: 0, impact: 6 };
const makeCrash = (options = {}) => createCrashMotion({ ...launch, edgeCatch: true, ...options });
const verticalMomentum = (motion) => motion.joints.reduce((sum, joint) => sum + joint.mass * joint.vy, 0);
const kineticEnergy = (motion) => motion.joints.reduce((sum, joint) => sum + joint.mass * (joint.vx ** 2 + joint.vy ** 2) / 2, 0);
const mechanicalEnergy = (motion) => kineticEnergy(motion) - 13 * motion.joints.reduce((sum, joint) => sum + joint.mass * joint.point[1], 0);

test('crash starts at the ridden pose and inherits rigid point velocities', () => {
  const omega = -3.5;
  const motion = makeCrash({ edgeCatch: false, omega });
  const cos = Math.cos(launch.angle), sin = Math.sin(launch.angle);
  for (const [name, point] of Object.entries(motion.riderPose)) {
    if (!Array.isArray(pose[name])) continue;
    const [x, y] = pose[name];
    const dx = x * cos - y * sin, dy = x * sin + y * cos;
    assert.deepEqual(point, [launch.x + dx, launch.y + dy]);
    const joint = motion.joints.find((candidate) => candidate.point === point);
    assert.equal(joint.vx, launch.vx - omega * dy);
    assert.equal(joint.vy, launch.vy + omega * dx);
  }
  assert.deepEqual(motion.board, { x: launch.x, y: launch.y, angle: launch.angle, vx: launch.vx, vy: launch.vy, omega });
  assert.ok(Math.abs(motion.riderPose.headAngle - launch.angle - pose.headAngle) < 1e-12);
  assert.ok(Math.abs(motion.riderPose.frontBootAngle - launch.angle) < 1e-12);
});

test('edge catches trade forward speed for forward rotation and detach the rider before body contact', () => {
  const motion = makeCrash();
  const normal = makeCrash({ edgeCatch: false });
  assert.ok(Math.abs(verticalMomentum(motion) - verticalMomentum(normal)) < 1e-12);
  assert.ok(kineticEnergy(motion) < kineticEnergy(normal));
  const headSpeed = (crash) => crash.joints.find((joint) => joint.point === crash.riderPose.head).vx;
  assert.ok(headSpeed(motion) > headSpeed(normal));
  assert.equal(motion.firstBodyContact, false);

  const events = stepCrashMotion(motion, .1, course);
  assert.equal(motion.firstBodyContact, false);
  assert.ok(events.some(({ type }) => type === 'board-impact'));
  assert.ok(motion.focus.x - motion.board.x > .75);
  const bootAngle = motion.riderPose.frontBootAngle;
  const bodyEvents = stepCrashMotion(motion, .1, course);
  assert.equal(motion.firstBodyContact, true);
  assert.notEqual(motion.riderPose.frontBootAngle, bootAngle);
  const hit = bodyEvents.find(({ type, part }) => type === 'body-impact' && part !== 'boot');
  assert.ok(hit);
  assert.equal(hit.part, motion.firstContactPart);
  assert.ok(Math.abs(hit.y - terrain(hit.x).y) < .08);
});

test('a board buried during an edge catch settles into the powder without snapping upward', () => {
  const softDepth = .30;
  const powder = { terrain: () => ({ y: 0, slope: 0, softDepth }) };
  const motion = makeCrash({ y: .074, angle: .165, vx: 4.64, vy: 0, impact: 3 });
  const { board } = motion;
  const initialY = board.y, initialAngle = board.angle;
  stepCrashMotion(motion, 1 / 240, powder);
  assert.ok(Math.abs(board.y - initialY) < .005);
  assert.ok(Math.abs(board.angle - initialAngle) < .01);
  assert.equal(motion.firstBodyContact, false);

  while (motion.time < 5 && !motion.settled) {
    stepCrashMotion(motion, 1 / 240, powder);
    for (const [along, down] of motion.profile) {
      const bottom = board.y + along * Math.sin(board.angle) + down * Math.cos(board.angle)
        + BOARD_GEOMETRY.thickness * .5;
      assert.ok(bottom <= softDepth * .95 + .005);
    }
  }
  assert.ok(motion.firstBodyContact);
  assert.ok(motion.settled);
  assert.ok(board.y > initialY);
  assert.equal(Math.hypot(board.vx, board.vy, board.omega), 0);
});

test('articulated rider and loose board resolve snow contact without stretching or gaining energy', () => {
  for (const options of [{}, { y: -.57, angle: -.1, vy: 8, omega: 1 }, { y: -.64, angle: -.5, vx: 11, vy: 0, omega: -10 }]) {
    const motion = makeCrash(options), energy = mechanicalEnergy(motion);
    while (motion.time < 5 && !motion.settled) {
      stepCrashMotion(motion, 1 / 240, course);
      assert.ok(mechanicalEnergy(motion) < energy + .08);
      for (const { a, b, length } of motion.links) {
        assert.ok(Math.abs(Math.hypot(a.point[0] - b.point[0], a.point[1] - b.point[1]) - length) < .023);
      }
      for (const { a, b, c, side, upperLimit } of motion.bends) {
        const ux = b.point[0] - a.point[0], uy = b.point[1] - a.point[1];
        const lx = c.point[0] - b.point[0], ly = c.point[1] - b.point[1];
        const flex = side * Math.atan2(ux * ly - uy * lx, ux * lx + uy * ly);
        assert.ok(flex > -.092 && flex < upperLimit + .085);
      }
      for (const { a, b, radius } of riderCollisionShapes(motion.riderPose)) {
        for (const [x, y] of [a, b, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]]) {
          assert.ok(y + radius * Math.hypot(1, terrain(x).slope) - terrain(x).y < .02);
        }
      }
      const { board } = motion;
      for (const [along, down] of motion.profile) {
        const x = board.x + along * Math.cos(board.angle) - down * Math.sin(board.angle);
        const y = board.y + along * Math.sin(board.angle) + down * Math.cos(board.angle);
        assert.ok(y + BOARD_GEOMETRY.thickness * .5 * Math.hypot(1, terrain(x).slope) - terrain(x).y < .005);
      }
    }
    assert.ok(motion.firstBodyContact);
    assert.ok(motion.settled, JSON.stringify(options));
    assert.equal(Math.hypot(motion.board.vx, motion.board.vy, motion.board.omega), 0);
    assert.ok(motion.joints.every((joint) => joint.vx === 0 && joint.vy === 0));
  }
});

test('the same crash advances consistently at 30 and 120 frames per second', () => {
  function simulate(rate) {
    const motion = makeCrash();
    const events = [];
    for (let frame = 0; frame < rate; frame++) events.push(...stepCrashMotion(motion, 1 / rate, course));
    return { events, board: motion.board, pose: motion.riderPose, focus: motion.focus, bounds: motion.bounds };
  }
  assert.deepEqual(simulate(30), simulate(120));
});

test('a raised obstacle can make body contact while the rider is still above the snow', () => {
  const motion = makeCrash({ edgeCatch: false, y: -.3, angle: 0, vy: 0 });
  const a = [1, -.9];
  const rock = { kind: 'rock', a, b: a, left: .65, right: 1.35, radius: .35 };
  const events = stepCrashMotion(motion, .075, {
    terrain: () => ({ y: 2, slope: 0 }),
    obstacles: (left, right) => left <= rock.right && right >= rock.left ? [rock] : [],
  });
  assert.ok(motion.firstBodyContact);
  const impact = events.find(({ type, part }) => type === 'body-impact' && part === motion.firstContactPart);
  assert.ok(impact && impact.y < 0);
});

test('crash renderer keeps bindings on the mono-ink board and boots at their independent positions', () => {
  const motion = makeCrash();
  stepCrashMotion(motion, .1, course);
  const origins = [], colors = new Set();
  const ctx = {
    translate: (...point) => origins.push(point), fill() { colors.add(this.fillStyle); }, stroke() { colors.add(this.strokeStyle); },
  };
  for (const method of ['save', 'restore', 'rotate', 'scale', 'beginPath', 'closePath', 'moveTo', 'lineTo',
    'bezierCurveTo', 'quadraticCurveTo', 'roundRect']) ctx[method] = () => {};
  const ink = '#3b2b36';
  drawCrashSnowboarder(ctx, { motion, ink });
  assert.deepEqual(origins.slice(0, 5), [[motion.board.x, motion.board.y],
    motion.riderPose.bindings.back,motion.riderPose.bindings.front,
    motion.riderPose.backAnkle,[0,motion.riderPose.backBootDepth]]);
  assert.ok(origins.some(([x, y]) => x === motion.riderPose.frontAnkle[0] && y === motion.riderPose.frontAnkle[1]));
  assert.deepEqual([...colors], [ink]);
});
