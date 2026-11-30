import assert from 'node:assert/strict';
import test from 'node:test';
import { GhostRecorder, isBetterGhost, sampleGhost, validateGhost } from '../ghost.js';

const route = { seed: 214, profile: 'forest' };
const result = { distance: 8.125, score: 103 };
const standing = { x: 0, y: 5, angle: 0, visualCrouch: .2, visualLean: -.5, airPose: 0, grab: 0, tailPress: 0, grindTurn: 0 };

function exampleGhost() {
  const recorder = new GhostRecorder({ ...route, outfit: 'alpine' });
  recorder.capture(0, standing);
  recorder.capture(.05, {
    x: 8, y: 9, angle: 8, visualCrouch: .6, visualLean: .5, airPose: 1, grab: .5, tailPress: .5, grindTurn: 1,
  });
  return recorder.finish(result);
}

test('sampling interpolates the full pose and follows unwrapped rotation', () => {
  const record = exampleGhost();
  assert.deepEqual(sampleGhost(record, .025), {
    x: 4, y: 7, angle: 4, crouch: .4, lean: 0, air: .5, grab: .25, tailPress: .25, grindTurn: .5, opacity: 1,
  });
  assert.equal(sampleGhost(record, 0).visualLean, undefined);
  assert.equal(sampleGhost(record, 0).lean, -.5);
  assert.equal(sampleGhost(record, record.duration).angle, 8);
  assert.equal(sampleGhost(record, -.001), null);
  assert.equal(sampleGhost(record, .051), null);
  assert.equal(sampleGhost(record, Number.NaN), null);
  assert.equal(sampleGhost(null, 0), null);
});

test('the recorder keeps the final live frame between scheduled samples', () => {
  const recorder = new GhostRecorder(route);
  const rider = { ...standing, falling: true };
  rider.riderPose = { rider };
  recorder.capture(0, rider);
  assert.equal(recorder.finish(result), null);

  rider.falling = false;
  recorder.capture(0, rider);
  rider.x = 1.234567;
  recorder.capture(.01, rider);
  rider.x = 30;
  recorder.capture(.005, rider);
  recorder.capture(.02, { ...rider, falling: true });
  recorder.capture(.03, { ...rider, crashed: true });
  const record = recorder.finish(result);

  assert.equal(record.outfit, 'classic');
  assert.equal(record.duration, .01);
  assert.deepEqual(record.frames.map(frame => frame.slice(0, 2)), [[0, 0], [.01, 1.235]]);
  assert.equal(validateGhost(JSON.parse(JSON.stringify(record))).frames[1].length, 10);
  recorder.capture(.04, rider);
  assert.equal(record.duration, .01);
  assert.equal(recorder.finish(result).duration, .04);
});

test('single-frame records can be sampled at their timestamp', () => {
  const recorder = new GhostRecorder(route);
  recorder.capture(.01, standing);
  const record = recorder.finish(result);
  assert.equal(sampleGhost(record, 0), null);
  assert.equal(sampleGhost(record, .01).y, standing.y);
  assert.equal(sampleGhost(record, .02), null);
});

test('long recordings thin the samples across the whole ride and stay bounded', () => {
  const recorder = new GhostRecorder(route);
  for (let tick = 0; tick <= 66_037; tick++) {
    const time = tick / 60;
    recorder.capture(time, { ...standing, x: time * 8, angle: time });
    if (tick === 120) assert.equal(recorder.finish(result).frames.length, 41);
    if (tick >= 10_700 && tick <= 11_000) {
      assert.ok(recorder.finish(result).frames.length <= 3600);
    }
  }
  const record = recorder.finish(result);
  assert.ok(record.frames.length <= 3600);
  assert.ok(Buffer.byteLength(JSON.stringify(record)) < 500_000);
  assert.equal(record.frames[0][0], 0);
  assert.equal(record.frames.at(-1)[0], 1100.6167);
  assert.equal(record.duration, 1100.6167);
  for (const time of [25, 179, 180, 400, 799, 1100]) {
    assert.ok(Math.abs(sampleGhost(record, time).x - time * 8) < .002);
  }
});

test('validation bounds payloads and copies only the persisted fields', () => {
  const record = exampleGhost();
  const json = JSON.stringify(record);
  const parsed = JSON.parse(json);
  parsed.extra = true;
  const sanitized = validateGhost(parsed, route);
  assert.equal(JSON.stringify(sanitized), json);
  parsed.frames[0][1] = 20;
  assert.equal(sanitized.frames[0][1], 0);
  assert.equal(validateGhost(record, { profile: 'ridge' }), null);
  const corruptRecords = [
    null, 'bad', { ...record, version: 2 }, { ...record, seed: -1 }, { ...record, seed: 214.1 },
    { ...record, outfit: 'x'.repeat(33) }, { ...record, distance: -1 }, { ...record, score: Infinity },
    { ...record, duration: 3 }, { ...record, frames: [] }, { ...record, frames: Array(3601).fill(record.frames[0]) },
    { ...record, frames: record.frames.toReversed() }, { ...record, frames: [record.frames[0], record.frames[0]] },
    { ...record, frames: [[], record.frames[1]] }, { ...record, frames: [Array(10), record.frames[1]] },
    { ...record, frames: [[0, Infinity, 5, 0, .2, -.5, 0, 0, 0, 0], record.frames[1]] },
    { ...record, frames: [[0, 0, 5, 0, .2, -2, 0, 0, 0, 0], record.frames[1]] },
  ];
  for (const corrupt of corruptRecords) assert.equal(validateGhost(corrupt), null);
});

test('record comparison uses distance with a tenth-meter score tiebreak within the profile', () => {
  const current = { ...route, distance: 10, score: 100 };
  assert.equal(isBetterGhost(null, current), false);
  assert.equal(isBetterGhost(current, null), true);
  assert.equal(isBetterGhost({ ...current, seed: 581, distance: 10.11, score: 0 }, current), true);
  assert.equal(isBetterGhost({ ...current, distance: 9.89, score: 101 }, current), false);
  assert.equal(isBetterGhost({ ...current, distance: 9.9, score: 101 }, current), true);
  assert.equal(isBetterGhost({ ...current, distance: 10.1, score: 99 }, current), false);
  assert.equal(isBetterGhost({ ...current, distance: 10, score: 101 }, current), true);
  assert.equal(isBetterGhost(current, current), false);
  assert.equal(isBetterGhost({ ...current, profile: 'ridge', distance: 20 }, current), false);
});
