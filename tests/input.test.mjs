import test from 'node:test';
import assert from 'node:assert/strict';
import { BoardInput } from '../input.js';
test('a tap shorter than one frame is retained as exactly one jump', () => {
  const input = new BoardInput(); input.press('finger:1', 'jump'); input.release('finger:1');
  assert.equal(input.snapshot().jump, true); assert.equal(input.snapshot().jump, false);
});
test('concurrent fingers release independently and both lean buttons brake', () => {
  const input = new BoardInput(); input.press('finger:1', 'left'); input.press('finger:2', 'right');
  assert.deepEqual(input.snapshot(), {lean:0,brake:true,jump:false});
  input.release('finger:1'); assert.equal(input.snapshot().lean, 1);
  input.press('keyboard:a', 'left'); input.release('finger:2'); assert.equal(input.snapshot().lean, -1);
});
test('pause reset clears held controls and queued taps', () => {
  const input = new BoardInput(); input.press(1, 'jump'); input.press(2, 'left'); input.reset();
  assert.deepEqual(input.snapshot(), {lean:0,brake:false,jump:false});
});
