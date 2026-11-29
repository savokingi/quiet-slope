import test from 'node:test';
import assert from 'node:assert/strict';
import { BoardInput } from '../input.js';
import { SnowPhysics } from '../physics.js';

test('a tap shorter than one frame is retained as exactly one jump', () => {
  const input = new BoardInput(); input.press('finger:1', 'jump'); input.release('finger:1');
  assert.deepEqual(input.snapshot(), {lean:0,brake:false,grind:false,jump:false,jumpPressed:true});
  assert.equal(input.snapshot().jumpPressed, false);
});

test('a jump hold is reported separately from its initial press', () => {
  const input = new BoardInput();
  input.press('keyboard:Space', 'jump');
  assert.deepEqual(input.snapshot(), {lean:0,brake:false,grind:false,jump:true,jumpPressed:true});
  input.press('keyboard:Space', 'jump');
  assert.deepEqual(input.snapshot(), {lean:0,brake:false,grind:false,jump:true,jumpPressed:false});
  input.press('finger:1', 'jump');
  input.release('finger:1');
  assert.deepEqual(input.snapshot(), {lean:0,brake:false,grind:false,jump:true,jumpPressed:true});
});

test('concurrent fingers release independently and both lean buttons brake', () => {
  const input = new BoardInput(); input.press('finger:1', 'left'); input.press('finger:2', 'right');
  assert.deepEqual(input.snapshot(), {lean:0,brake:true,grind:false,jump:false,jumpPressed:false});
  input.release('finger:1'); assert.equal(input.snapshot().lean, 1);
  input.press('keyboard:a', 'left'); input.release('finger:2'); assert.equal(input.snapshot().lean, -1);
});
test('pause reset clears held controls and queued taps', () => {
  const input = new BoardInput(); input.press(1, 'jump'); input.press(2, 'left'); input.reset();
  assert.deepEqual(input.snapshot(), {lean:0,brake:false,grind:false,jump:false,jumpPressed:false});
});

test('separate taps in adjacent frames refresh the landing buffer', () => {
  const step = 1 / 240;
  const input = new BoardInput();
  const physics = new SnowPhysics({hazards:false});
  function tap() {
    input.press(1, 'jump');
    input.release(1);
    const control = input.snapshot();
    assert.equal(control.jumpPressed, true);
    assert.equal(control.jump, false);
    physics.update(step, control);
  }

  tap();
  assert.equal(physics.events[0].type, 'jump');
  const probe = new SnowPhysics({hazards:false});
  probe.update(step, { jumpPressed: true });
  let landingStep = 1;
  while (!probe.p.grounded && landingStep < 360) {
    probe.update(step);
    landingStep++;
  }
  assert.ok(probe.p.grounded);
  for (let frame = 1; frame < landingStep - 36; frame++) physics.update(step);
  tap();
  tap();

  const events = [];
  for (let frame = 0; frame < 42; frame++) {
    physics.update(step, input.snapshot());
    events.push(...physics.events);
  }
  assert.deepEqual(events.map((event) => event.type), ['land', 'trick', 'jump']);
});
