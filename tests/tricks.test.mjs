import test from 'node:test';
import assert from 'node:assert/strict';
import { TrickScoring } from '../tricks.js';

const turn = 2 * Math.PI;

function rideAir(scoring, { angles = [0], airtime = .8, error = .25, impact = 9, grab = false } = {}) {
  scoring.beginAir(0);
  for (const angle of angles) scoring.trackAir(angle, airtime / angles.length, grab);
  return scoring.land({ angle: angles.at(-1), error, impact, airtime });
}

test('uses the unwrapped angle and counts full forward and backward rotations to contact', () => {
  for (const [direction, label] of [[1, 'Переднее сальто'], [-1, 'Заднее сальто']]) {
    const scoring = new TrickScoring();
    const origin = 6.5;
    scoring.beginAir(origin);
    scoring.trackAir(origin + direction * turn * .99, .8, false);
    assert.equal(scoring.preview, null);
    const award = scoring.land({ angle: origin + direction * turn, error: .18, impact: 9 });
    assert.deepEqual(award, {
      text: label,
      points: 200,
      base: 200,
      multiplier: 1,
      items: [{ label, points: 200 }],
      quality: 'normal',
      chain: 1,
    });
    assert.equal(scoring.land({ angle: origin, error: 0, impact: 0 }), null);
  }
});

test('359 degrees and interrupted sub-turns do not add up to a flip', () => {
  for (const angles of [
    [359 / 360 * turn],
    [-359 / 360 * turn],
    [.8 * turn, .25 * turn, .85 * turn, .2 * turn, .82 * turn],
    Array.from({ length: 100 }, (_, index) => index % 2 ? .04 : -.04),
  ]) {
    const scoring = new TrickScoring();
    assert.equal(rideAir(scoring, { angles }).text, 'Полёт');
  }
});

test('uses the actual extrema on reversal and counts each full continuous segment once', () => {
  const scoring = new TrickScoring();
  const peak = turn + .03;
  const angles = [turn * .5, peak, peak - .06, peak - .02, peak - .07, peak - turn];
  const award = rideAir(scoring, { angles });
  assert.equal(award.text, 'Переднее сальто + Заднее сальто');
  assert.equal(award.base, 400);
  assert.deepEqual(award.items.map(({ points }) => points), [200, 200]);

  scoring.reset();
  const forward = rideAir(scoring, { angles: [-.04, turn - .04] });
  assert.equal(forward.text, 'Переднее сальто');

  scoring.reset();
  const interrupted = rideAir(scoring, { angles: [turn, turn - 1, 2 * turn - 1] });
  assert.equal(interrupted.text, 'Переднее сальто + Переднее сальто');
  assert.equal(interrupted.base, 400);
});

test('names continuous multiple flips and increases the value of each following turn', () => {
  const labels = [
    'Переднее сальто',
    'Двойное переднее сальто',
    'Тройное переднее сальто',
    'Четверное заднее сальто',
    '5-кратное переднее сальто',
  ];
  let previousBase = 0;
  let previousIncrement = 0;
  for (const [index, label] of labels.entries()) {
    const scoring = new TrickScoring();
    const direction = index === 3 ? -1 : 1;
    const { text, base } = rideAir(scoring, { angles: [direction * (index + 1) * turn] });
    assert.equal(text, label);
    assert.ok(base - previousBase > previousIncrement);
    if (index === 1) assert.ok(base > 2.5 * previousBase);
    previousIncrement = base - previousBase;
    previousBase = base;
  }
});

test('applies landing quality without awarding points for empty micro flights', () => {
  for (const [error, impact, quality, points] of [
    [.17, 8.99, 'clean', 250],
    [.18, 8, 'normal', 200],
    [.17, 9, 'normal', 200],
    [.55, 11, 'normal', 200],
    [.551, 8, 'hard', 150],
    [.17, 11.01, 'hard', 150],
  ]) {
    const scoring = new TrickScoring();
    const award = rideAir(scoring, { angles: [turn], error, impact });
    assert.deepEqual([award.quality, award.points, award.base], [quality, points, 200]);
  }
  const scoring = new TrickScoring();
  assert.equal(rideAir(scoring, { airtime: .179, error: 0, impact: 0 }), null);
  assert.equal(rideAir(scoring, { airtime: .18 }).base, 15);
  assert.equal(rideAir(scoring, { airtime: 12 }).base, 60);
});

test('requires a continuous grab and caps its duration bonus', () => {
  const scoring = new TrickScoring();
  scoring.beginAir(0);
  scoring.trackAir(0, .219, true);
  scoring.trackAir(0, .005, false);
  scoring.trackAir(0, .1, true);
  const flight = scoring.land({ angle: 0, error: .23, impact: 9 });
  assert.equal(flight.text, 'Полёт');

  scoring.reset();
  scoring.beginAir(0);
  scoring.trackAir(turn, .11, true);
  assert.equal(scoring.preview.text, 'Переднее сальто');
  scoring.trackAir(turn, .11, true);
  assert.equal(scoring.preview.text, 'Переднее сальто + Грэб');
  assert.equal(scoring.preview.pending, true);
  const award = scoring.land({ angle: turn, error: .25, impact: 9 });
  assert.ok(award.base > 280);
  assert.equal(scoring.preview.pending, false);
  assert.equal(scoring.preview.total, award.points);

  scoring.reset();
  const longGrab = rideAir(scoring, { airtime: .9, grab: true });
  assert.equal(rideAir(scoring, { airtime: 60, grab: true }).base, longGrab.base);
});

test('manual requires both time and progress and awards only on release', () => {
  const scoring = new TrickScoring();
  scoring.manual(.499, 3);
  assert.equal(scoring.finishManual(), null);
  scoring.manual(.6, 1.999);
  assert.equal(scoring.finishManual(), null);
  scoring.manual(10, 0);
  scoring.manual(.2, 3);
  assert.equal(scoring.finishManual(), null);
  scoring.manual(.25, 1);
  scoring.manual(.25, 1);
  const pending = scoring.preview;
  assert.equal(pending.pending, true);
  assert.equal(scoring.chainState.count, 0);
  scoring.manual(20, 0);
  const award = scoring.finishManual();
  assert.equal(award.text, 'Мануал на хвосте');
  assert.equal(award.points, pending.total);
  assert.equal(scoring.preview.pending, false);
  assert.equal(scoring.finishManual(), null);
  scoring.manual(.5, 1000);
  assert.ok(scoring.finishManual().base <= 21);
  scoring.manual(100, 1000);
  assert.ok(scoring.finishManual().base <= 180);
});

test('links new combinations up to x5 and keeps the multiplier for repeats', () => {
  const scoring = new TrickScoring();
  assert.equal(rideAir(scoring, { angles: [turn] }).multiplier, 1);
  assert.equal(rideAir(scoring, { angles: [turn] }).multiplier, 1);
  assert.equal(rideAir(scoring, { angles: [-turn] }).multiplier, 2);
  assert.equal(rideAir(scoring, { angles: [turn] }).multiplier, 2);
  assert.equal(rideAir(scoring, { angles: [turn, 0] }).multiplier, 3);
  assert.equal(rideAir(scoring, { angles: [-turn, 0] }).multiplier, 3);
  assert.equal(rideAir(scoring, { grab: true }).multiplier, 4);
  assert.equal(rideAir(scoring, { angles: [turn], grab: true }).multiplier, 5);
  assert.equal(rideAir(scoring).multiplier, 5);
  assert.deepEqual(scoring.chainState, { multiplier: 5, remaining: 2.4, count: 9 });
});

test('short attempts preserve the chain and only active valid tricks pause its window', () => {
  const scoring = new TrickScoring();
  const fullWindow = 2.4;
  rideAir(scoring, { angles: [turn] });
  scoring.tick(.4, { linking: true });
  assert.equal(scoring.chainState.remaining, 2);
  assert.equal(rideAir(scoring, { airtime: .1 }), null);
  scoring.manual(.3, 2);
  assert.equal(scoring.finishManual(), null);
  assert.equal(scoring.chainState.remaining, 2);
  scoring.manual(.5, 2);
  scoring.tick(1, { linking: true });
  assert.equal(scoring.chainState.remaining, 2);
  scoring.manual(.2, 0);
  scoring.tick(.5, { linking: true });
  assert.equal(scoring.chainState.remaining, 1.5);
  assert.equal(scoring.finishManual().multiplier, 2);
  scoring.beginAir(0);
  scoring.trackAir(-turn / 2, .4, false);
  scoring.tick(.4, { linking: true });
  assert.equal(scoring.chainState.remaining, 2);
  scoring.trackAir(-turn, .4, false);
  scoring.tick(.4, { linking: true });
  assert.equal(scoring.chainState.remaining, 2);
  scoring.land({ angle: -turn, error: .3, impact: 9 });
  assert.equal(scoring.chainState.remaining, fullWindow);
  scoring.tick(fullWindow);
  assert.deepEqual(scoring.chainState, { multiplier: 1, remaining: 0, count: 0 });
  assert.equal(scoring.preview, null);
  assert.equal(rideAir(scoring, { angles: [-turn] }).multiplier, 1);
});

test('a crash discards unsettled attempts and the series without altering awarded points', () => {
  const scoring = new TrickScoring();
  const award = rideAir(scoring, { angles: [turn] });
  scoring.manual(.6, 3);
  scoring.beginAir(0);
  scoring.trackAir(-turn, 1, true);
  assert.equal(scoring.preview.pending, true);
  scoring.crash();
  assert.equal(scoring.preview, null);
  assert.deepEqual(scoring.chainState, { multiplier: 1, remaining: 0, count: 0 });
  assert.equal(scoring.finishManual(), null);
  assert.equal(scoring.land({ angle: -turn, error: 0, impact: 0, airtime: 1 }), null);
  assert.equal(award.points, 200);
  assert.equal(rideAir(scoring, { angles: [-turn] }).multiplier, 1);
  scoring.reset();
  assert.equal(scoring.preview, null);
});
