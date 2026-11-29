import assert from 'node:assert/strict';
import test from 'node:test';
import { airRotationStep, riderMassProperties } from '../air-motion.js';
import { BOARD_GEOMETRY } from '../physics.js';
import { makeRiderPose } from '../rider-pose.js';

const dt = 1 / 240;
const pose = (options = {}) => makeRiderPose({ boardGeometry: BOARD_GEOMETRY, air: true, ...options });

function rotate(state, inertia, lean, steps) {
  for (let i = 0; i < steps; i++) state = airRotationStep({ ...state, inertia, lean, dt });
  return state;
}

test('the mass center moves with the rider and a grab reduces the moment of inertia', () => {
  const standing = riderMassProperties(pose());
  const crouch = riderMassProperties(pose({ crouch: 1 }));
  const grab = riderMassProperties(pose({ grab: 1 }));
  const forward = riderMassProperties(pose({ lean: 1, speed: 12 }));
  const back = riderMassProperties(pose({ lean: -1, speed: 12 }));

  for (const { x, y, inertia } of [standing, crouch, grab, forward, back]) {
    assert.ok(Math.abs(x) < BOARD_GEOMETRY.baseHalfLength);
    assert.ok(y > -1.3 && y < -.45);
    assert.ok(inertia > .08 && inertia < .4);
  }
  assert.ok(standing.y < crouch.y && crouch.y < grab.y);
  assert.ok(standing.inertia > crouch.inertia && crouch.inertia > grab.inertia);
  assert.ok(forward.x > standing.x && standing.x > back.x);
});

test('tucking changes angular speed and nearly preserves angular momentum', () => {
  const { inertia: standing } = riderMassProperties(pose());
  const { inertia: grab } = riderMassProperties(pose({ grab: 1 }));
  for (const direction of [-1, 1]) {
    const start = 3 * direction;
    const tucked = airRotationStep({ omega: start, inertia: grab, previousInertia: standing, lean: 0, dt });
    const extended = airRotationStep({ ...tucked, inertia: standing, previousInertia: grab, lean: 0, dt });
    const retained = tucked.omega * grab / (start * standing);

    assert.ok(Math.abs(tucked.omega) > Math.abs(start));
    assert.ok(retained > .999 && retained < 1);
    assert.ok(extended.omega / start > .998 && extended.omega / start < 1);
  }
});

test('constant lean reaches a bounded spin and releasing it preserves momentum', () => {
  const { inertia } = riderMassProperties(pose());
  const start = { omega: 0 };
  const held = rotate(start, inertia, 1, 240);
  const released = rotate(held, inertia, 0, 24);
  const repeated = rotate(released, inertia, 1, 24);
  const longHold = rotate(held, inertia, 1, 2400);

  assert.ok(held.omega > 3 && held.omega < 5);
  assert.ok(held.steering > .999 && held.steering <= 1);
  assert.ok(released.omega > held.omega * .99 && released.omega < held.omega);
  assert.equal(released.steering, held.steering);
  assert.ok(repeated.omega < released.omega);
  assert.ok(longHold.omega > 0 && longHold.omega < held.omega);
});

test('a countersteer progressively slows the rider and can reverse rotation', () => {
  const { inertia } = riderMassProperties(pose());
  for (const direction of [-1, 1]) {
    const start = { omega: 4 * direction, steering: .8 * direction };
    const first = rotate(start, inertia, -direction, 1);
    const slowing = rotate(first, inertia, -direction, 9);
    const reversed = rotate(slowing, inertia, -direction, 40);

    assert.ok(first.omega * direction > 3.5 && first.omega * direction < 4);
    assert.ok(first.steering * direction > .7 && first.steering * direction < .8);
    assert.ok(slowing.omega * direction > 0 && slowing.omega * direction < first.omega * direction);
    assert.ok(reversed.omega * direction < 0);
  }
});

test('subdividing a step gives the same response while the pose stays fixed', () => {
  const options = { omega: .5, inertia: .27, lean: 1 };
  const whole = airRotationStep({ ...options, dt: .07 });
  const first = airRotationStep({ ...options, dt: .04 });
  const split = airRotationStep({ ...options, ...first, dt: .03 });

  assert.ok(Math.abs(split.omega - whole.omega) < 1e-12);
  assert.ok(Math.abs(split.steering - whole.steering) < 1e-12);
});

test('invalid input and extreme angular momentum leave a finite bounded state', () => {
  const invalid = airRotationStep({ omega: Infinity, inertia: NaN, previousInertia: -Infinity, lean: NaN, steering: NaN, dt: Infinity });
  assert.deepEqual(invalid, { omega: 0, steering: 0 });

  for (const direction of [-1, 1]) {
    const extreme = airRotationStep({ omega: 14 * direction, inertia: 0, previousInertia: 1e100, lean: direction, dt });
    assert.equal(extreme.omega * direction, 14);
    assert.ok(extreme.steering * direction > 0 && extreme.steering * direction < 1);
  }
});
