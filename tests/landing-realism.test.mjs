import test from 'node:test';
import assert from 'node:assert/strict';
import { SnowPhysics } from '../physics.js';
import { SNOW_MATERIALS } from '../snow.js';

const STEP = 1 / 240;

function flatSnow(kind, landingRealism) {
  const physics = new SnowPhysics({ hazards: false, landingRealism });
  physics._height = () => 0;
  physics.snowAt = () => ({
    ...SNOW_MATERIALS[kind],
    weights: { packed: Number(kind === 'packed'), powder: Number(kind === 'powder'), ice: Number(kind === 'ice') },
  });
  physics.reset();
  return physics;
}

function descending(kind, angle, landingRealism) {
  const physics = flatSnow(kind, landingRealism);
  const { p } = physics;
  Object.assign(p, { angle, vx: 8, vy: 5, grounded: false, airPose: 1 });
  physics._refreshRiderPose();
  p.y = Math.min(physics.supportY(0, angle), physics.bodyContact(0, 0, angle).clearance - .006) - .02;
  physics.airTime = .5;
  physics.tricks.beginAir(angle);
  return physics;
}

for (const [kind, frontLimit] of [['packed', 40], ['powder', 43], ['ice', 45]]) {
  for (const [side, cause] of [[1, 'edge-catch'], [-1, 'tail-catch']]) {
    test(`${kind} ${cause} depends on landing realism and the recovered board settles`, () => {
      const angle = side * (frontLimit * (side < 0 ? 1.7 : 1) + 2) * Math.PI / 180;
      const realistic = descending(kind, angle, true);
      const forgiving = descending(kind, angle, false);

      const events = [];
      const realisticEvents = [];
      let touchdownAngle = null;
      for (let tick = 0; tick < 240; tick++) {
        if (!realistic.p.falling) {
          realistic.update(STEP);
          realisticEvents.push(...realistic.events);
        }
        forgiving.update(STEP);
        events.push(...forgiving.events);
        if (forgiving.events.some(event => event.type === 'land')) touchdownAngle = forgiving.p.angle;
        assert.ok(forgiving.p.vx <= 8 + 1e-8, 'an assisted landing should not add forward speed');
      }

      assert.equal(realisticEvents.find(event => event.type === 'edge-catch')?.cause, cause);
      assert.equal(realistic.p.falling, true);
      assert.ok(touchdownAngle !== null && Math.abs(touchdownAngle - angle) < .02, 'touchdown should preserve the board angle');
      assert.equal(events.filter(event => event.type === 'land').length, 1);
      assert.equal(events.some(event => ['edge-catch', 'crash', 'takeoff'].includes(event.type)), false);
      assert.equal(forgiving.p.grounded, true);
      assert.equal(forgiving.p.balancePivot, 0);
      assert.equal(forgiving.crashMotion, null);
      assert.ok(Math.abs(forgiving.p.angle) < .08, 'the board should settle onto the base');
    });
  }
}

test('body contact still causes a crash with landing realism disabled', () => {
  const physics = descending('packed', Math.PI, false);
  const events = [];
  for (let tick = 0; tick < 40 && !physics.p.crashed; tick++) {
    physics.update(STEP);
    events.push(...physics.events);
  }
  assert.equal(physics.p.crashed, true);
  assert.equal(events.find(event => event.type === 'crash')?.bodyPart, 'head');
  assert.equal(events.some(event => event.type === 'land' || event.type === 'edge-catch'), false);
});

test('a nose buried during a ride still catches with landing realism disabled', () => {
  const physics = flatSnow('powder', false);
  physics.p.vx = 9;
  const events = [];
  for (let tick = 0; tick < 480 && !physics.p.falling && !physics.p.crashed; tick++) {
    physics.update(STEP, { lean: 1 });
    events.push(...physics.events);
  }
  assert.equal(physics.p.falling, true);
  assert.equal(events.find(event => event.type === 'edge-catch')?.cause, 'powder-catch');
});

test('a ground manual can still overbalance with landing realism disabled', () => {
  const physics = flatSnow('packed', false);
  const events = [];
  for (let tick = 0; tick < 8 * 240 && !physics.p.crashed; tick++) {
    physics.update(STEP, { lean: -1 });
    events.push(...physics.events);
  }
  assert.equal(physics.p.crashed, true);
  assert.ok(events.find(event => event.type === 'crash')?.bodyPart);
  assert.equal(events.some(event => event.type === 'edge-catch'), false);
});

test('landing realism defaults to enabled and reset preserves the selected value', () => {
  const physics = new SnowPhysics();
  assert.equal(physics.landingRealism, true);
  physics.setLandingRealism(false);
  physics.reset(214, 'ridge');
  assert.equal(physics.landingRealism, false);
  physics.setLandingRealism(true);
  physics.reset();
  assert.equal(physics.landingRealism, true);
});
