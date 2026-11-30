import test from 'node:test';
import assert from 'node:assert/strict';
import { RIDER_OUTFITS, RideProgression } from '../progression.js';
import { SnowPhysics } from '../physics.js';
import { TrickScoring } from '../tricks.js';
import { challengeControl } from './helpers/driver.mjs';

const manual = 'Мануал на хвосте';
const grab = 'Грэб';
const flight = 'Полёт';
const doubleFlip = 'Двойное заднее сальто';
const ride = { seed: 214, profile: 'forest' };

function trick(labels, quality = 'normal', extra = {}) {
  return { type: 'trick', items: labels.map(label => ({ label, points: 80 })), quality, ...extra };
}

test('three deterministic missions cover different goals and grow with lifetime completions', () => {
  const options = new Set();
  for (let seed = 0; seed < 20; seed++) {
    const a = new RideProgression();
    const b = new RideProgression();
    a.startRide({ seed });
    b.startRide({ seed });
    assert.deepEqual(a.missions, b.missions);
    assert.equal(a.missions.length, 3);
    assert.equal(a.missions[0].goal, 80);
    assert.equal(a.missions[1].goal, 1);
    assert.equal(a.missions[2].id, 'cleanLandings');
    assert.equal(a.missions[2].goal, 2);
    options.add(a.missions[1].id);
  }
  assert.deepEqual(options, new Set(['manual', 'grab']));
  for (const [completedCount, minimumDistance] of [[3, 140], [9, 240]]) {
    const progression = new RideProgression({ completedCount });
    progression.startRide(ride);
    assert.equal(new Set(progression.missions.map(({ id }) => id)).size, 3);
    assert.ok(progression.missions[0].goal >= minimumDistance);
  }
});

test('distance, scored tricks, and clean landings can complete in the same update', () => {
  const progression = new RideProgression();
  progression.startRide(ride);
  const notices = progression.update({
    distance: 400.1,
    score: 940,
    events: [
      trick([manual]),
      { type: 'land', impact: 1 },
      trick([grab, doubleFlip], 'clean'),
      { type: 'land', impact: 1 },
      trick([flight], 'clean'),
    ],
  });
  assert.deepEqual(notices.filter(notice => notice.type === 'mission-complete').map(({ mission }) => mission),
    progression.missions);
  assert.deepEqual(notices.filter(notice => notice.type === 'outfit-unlocked').map(({ outfit }) => outfit.id),
    ['park', 'alpine', 'north']);
  assert.equal(progression.completedCount, 3);
  assert.deepEqual(progression.update({ distance: 405, score: 1000, events: [trick([grab], 'clean')] }), []);
  assert.equal(progression.completedCount, 3);
});

test('preview, a crash, and nonclean jumps cannot count as clean lands or unlock a flip outfit', () => {
  const progression = new RideProgression();
  progression.startRide(ride);
  const notices = progression.update({
    distance: 55,
    events: [
      { type: 'jump' },
      trick([manual, grab, doubleFlip], 'clean', { pending: true }),
      { type: 'crash' },
      { type: 'land', impact: 3 },
      trick([flight], 'normal'),
      trick([flight], 'hard'),
      trick([manual], 'clean', { type: 'preview' }),
    ],
  });
  assert.deepEqual(notices, []);
  assert.deepEqual(progression.missions.map(mission => mission.progress), [55, 0, 0]);
  assert.equal(progression.isUnlocked('north'), false);
});

test('completed slots cannot be farmed and starting again clears ride progress', () => {
  const progression = new RideProgression();
  progression.startRide(ride);
  progression.update({ distance: 100, events: [trick([flight], 'clean')] });
  assert.deepEqual(progression.missions.map(mission => mission.progress), [80, 0, 1]);
  progression.update({ distance: 120, events: [{ type: 'crash' }] });
  assert.equal(progression.completedCount, 1);
  progression.startRide(ride);
  assert.deepEqual(progression.missions.map(mission => mission.progress), [0, 0, 0]);
  progression.update({ distance: 300 });
  assert.equal(progression.completedCount, 2);
  assert.equal(progression.isUnlocked('alpine'), false);
});

test('a multi-flip from the actual scoring module unlocks North regardless of awarded quality', () => {
  for (const impact of [3, 9, 12]) {
    const progression = new RideProgression();
    progression.startRide(ride);
    const scoring = new TrickScoring();
    scoring.beginAir(0);
    scoring.trackAir(4 * Math.PI, .9, false);
    const award = scoring.land({ angle: 4 * Math.PI, error: 0, impact });
    const notices = progression.update({ events: [{ ...award, type: 'trick' }] });
    assert.equal(notices.find(notice => notice.type === 'outfit-unlocked').outfit.id, 'north');
  }
});

test('events from an actual beginner ride can complete the clean-landing goal', () => {
  const progression = new RideProgression();
  const physics = new SnowPhysics(ride);
  progression.startRide(ride);
  for (let i = 0; i < 10 * 120 && !progression.missions[2].complete; i++) {
    physics.update(1 / 120, challengeControl(physics));
    progression.update(physics);
  }
  assert.equal(progression.missions[2].complete, true);
  assert.ok(physics.distance < 80);
  assert.equal(physics.p.crashed, false);
});

test('advanced missions count real landings, board slides, and peak chain size', () => {
  const landings = new RideProgression({ completedCount: 3 });
  landings.startRide({ seed: 4 });
  const land = { type: 'land', impact: 10 };
  landings.update({ events: [land, land, { type: 'grind-start' }, { type: 'jump' }] });
  assert.deepEqual(landings.missions.map(({ progress }) => progress), [0, 0, 2]);
  landings.update({ events: [land, land, trick(['Бордслайд по камню'])] });
  assert.deepEqual(landings.missions.map(({ complete }) => complete), [false, true, true]);

  const chain = new RideProgression({ completedCount: 3 });
  chain.startRide({ seed: 1 });
  chain.update({ events: [trick([flight], 'hard', { chain: 2 })], chain: { count: 0 } });
  assert.equal(chain.missions[2].progress, 2);
  chain.update({ chain: { count: 3 } });
  assert.equal(chain.missions[2].complete, true);
});

test('saved lifetime achievements restore equipment and invalid fields fall back safely', () => {
  assert.deepEqual(RIDER_OUTFITS.map(outfit => outfit.id), ['classic', 'park', 'alpine', 'north']);
  for (const saved of [null, 'broken', { completedCount: Infinity, bestDistance: -2, landedMultiFlip: 1, equipped: 'park' }]) {
    const progression = new RideProgression(saved);
    assert.equal(progression.equipped, 'classic');
    assert.equal(progression.isUnlocked('park'), false);
    assert.equal(progression.isUnlocked('alpine'), false);
    assert.equal(progression.isUnlocked('north'), false);
    assert.equal(progression.equip('missing'), false);
  }
  const progression = new RideProgression({ completedCount: 3, distance: 415, score: 330, equipped: 'park' });
  assert.equal(progression.equipped, 'park');
  assert.equal(progression.equip('alpine'), true);
  assert.equal(progression.equip('north'), false);
  const restored = new RideProgression(JSON.parse(JSON.stringify(progression.snapshot)));
  assert.deepEqual(restored.snapshot, progression.snapshot);
  assert.deepEqual(restored.missions, []);
  assert.equal(restored.equipped, 'alpine');
});
