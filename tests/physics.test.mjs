import test from 'node:test';
import assert from 'node:assert/strict';
import { SnowPhysics } from '../physics.js';

function advance(physics, seconds, input, hz = 120) {
  const events = [];
  for (let frame = 0; frame < Math.round(seconds * hz); frame++) {
    physics.update(1 / hz, input);
    events.push(...physics.events);
  }
  return events;
}

const types = (events) => events.map((event) => event.type);

test('terrain is continuous, seeded, and has distinct, well-spaced ramps', () => {
  const first = new SnowPhysics({ seed: 'ridge' });
  const same = new SnowPhysics({ seed: 'ridge' });
  const other = new SnowPhysics({ seed: 'glacier' });
  const ramps = [];
  let previousKind = 'slope';

  for (let x = -40; x < 220; x += 0.25) {
    const sample = first.terrain(x);
    const next = first.terrain(x + 0.001);
    assert.deepEqual(sample, same.terrain(x));
    assert.ok(Math.abs(next.y - sample.y) < 0.001);
    assert.ok(Math.abs(next.slope - sample.slope) < 0.001);
    assert.ok(Math.abs(Math.tan(sample.angle) - sample.slope) < 1e-12);
    if (sample.kind === 'ramp' && previousKind === 'slope') ramps.push(x);
    previousKind = sample.kind;
  }

  assert.ok(ramps[0] > 20 && ramps[0] < 35);
  assert.ok(ramps.length >= 4);
  assert.ok(ramps.slice(1).every((x, index) => x - ramps[index] > 35));
  assert.notDeepEqual(first.terrain(100), other.terrain(100));
  assert.ok(first.terrain(200).y > first.terrain(0).y + 15);
});

test('route profiles change heights, slopes, and ramp shapes for the same seed', () => {
  const profiles = ['forest', 'ridge', 'pass'];
  const routes = profiles.map((profile) => new SnowPhysics({ seed: 123, profile }));
  const summaries = routes.map((route) => {
    const samples = Array.from({ length: 360 }, (_, index) => route.terrain(index * 0.25));
    return {
      heights: samples.map((sample) => sample.y.toFixed(4)).join(','),
      slopes: samples.map((sample) => sample.slope.toFixed(4)).join(','),
      firstRampStart: samples.findIndex((sample) => sample.kind === 'ramp'),
      firstRampLength: samples.slice(0, 200).filter((sample) => sample.kind === 'ramp').length,
    };
  });
  for (const key of ['heights', 'slopes']) {
    assert.equal(new Set(summaries.map((summary) => summary[key])).size, profiles.length);
  }
  for (const key of ['firstRampStart', 'firstRampLength']) {
    assert.ok(summaries[0][key] < summaries[1][key] && summaries[1][key] < summaries[2][key]);
  }
  assert.deepEqual(new SnowPhysics({ seed: 123 }).terrain(71), routes[0].terrain(71));
  assert.deepEqual(new SnowPhysics({ seed: 123, profile: 'unknown' }).terrain(71), routes[0].terrain(71));
});

test('all routes support reproducible minute-long descents with and without jumping', () => {
  const limits = { forest: 10.5, ridge: 11.2, pass: 12 };
  for (const [profile, limit] of Object.entries(limits)) {
    const route = new SnowPhysics({ seed: 42, profile });
    const repeat = new SnowPhysics({ seed: 42, profile: 'forest' });
    repeat.reset(42, profile);

    for (const useJump of [false, true]) {
      let naturalLaunches = 0;
      let jumpEvents = 0;
      for (let i = 0; i < 60 * 60; i++) {
        const input = { jump: useJump && i % 173 === 0 };
        const grounded = route.p.grounded;
        route.update(1 / 60, input);
        repeat.update(1 / 60, input);

        for (const key of ['x', 'y', 'vx', 'vy', 'angle', 'angularVelocity', 'crouch']) {
          assert.ok(Number.isFinite(route.p[key]));
        }
        assert.ok(route.p.vx <= limit);
        assert.equal(route.p.crashed, false);
        if (!useJump && grounded && !route.p.grounded) naturalLaunches++;
        jumpEvents += route.events.filter((event) => event.type === 'jump').length;
        assert.deepEqual(route.events, repeat.events);
      }

      assert.deepEqual(route.p, repeat.p);
      assert.equal(route.distance, repeat.distance);
      assert.equal(route.score, repeat.score);
      assert.ok(route.distance > 350);
      if (useJump) {
        assert.ok(jumpEvents > 10);
      } else {
        assert.ok(naturalLaunches > 0);
      }

      const terrainSample = route.terrain(100);
      route.reset();
      repeat.reset(42);
      assert.equal(route.profile, profile);
      assert.equal(repeat.profile, profile);
      assert.deepEqual(route.terrain(100), terrainSample);
      assert.equal(route.distance, 0);
      assert.equal(route.score, 0);
    }
  }
});

test('a long neutral descent remains stable with meaningful ramp airtime', () => {
  for (const seed of [42, 1, 'ridge']) {
    const physics = new SnowPhysics({ seed });
    let takeoffs = 0;
    let landings = 0;
    for (let frame = 0; frame < 60 * 90; frame++) {
      const { grounded, x } = physics.p;
      physics.update(1 / 60);
      const { p } = physics;
      for (const value of [p.x, p.y, p.vx, p.vy, p.angle, p.angularVelocity]) {
        assert.ok(Number.isFinite(value));
      }
      assert.ok(p.vx >= 0 && p.vx <= 10.5);
      assert.ok(p.x > x);
      assert.equal(p.crashed, false);
      if (p.grounded) {
        assert.ok(Math.abs(p.y - physics.terrain(p.x).y + 0.12) < 1e-9);
      } else if (grounded) {
        takeoffs++;
        assert.equal(physics.terrain(x).kind, 'ramp');
      }
      landings += physics.events.filter((event) => event.type === 'land').length;
    }
    assert.ok(physics.distance > 550 && physics.distance < 850);
    assert.ok(landings > 0);
    assert.equal(takeoffs, landings + Number(!physics.p.grounded));
    assert.equal(physics.p.x, physics.distance);
    assert.ok(Math.abs(physics.time - 90) < 1e-8);
  }
});

test('fixed steps give the same outcome at 30 Hz and 120 Hz', () => {
  const slow = new SnowPhysics();
  const fast = new SnowPhysics();
  const controls = [
    [1, { brake: true }],
    [0.1, { jump: true }],
    [0.3, { lean: 0.4 }],
    [1.1, {}],
    [4, { lean: -0.2 }],
  ];

  const slowEvents = controls.flatMap(([seconds, input]) => advance(slow, seconds, input, 30));
  const fastEvents = controls.flatMap(([seconds, input]) => advance(fast, seconds, input, 120));
  assert.deepEqual(slow.p, fast.p);
  assert.deepEqual(slowEvents, fastEvents);
  assert.equal(slow.score, fast.score);
  assert.equal(slow.distance, fast.distance);
});

test('braking reduces speed and crouches without a speed snap on release', () => {
  const natural = new SnowPhysics();
  const braked = new SnowPhysics();
  advance(natural, 1);
  advance(braked, 1, { brake: true });
  assert.ok(braked.p.vx < natural.p.vx - 2);
  assert.ok(braked.distance < natural.distance);
  assert.ok(braked.p.crouch > 0.4);
  assert.equal(braked.p.grounded, true);

  const speed = braked.p.vx;
  braked.update(1 / 120);
  assert.ok(braked.p.vx > speed && braked.p.vx < speed + 0.2);
});

test('a substep-length tap launches once and lands with automatic leg compression', () => {
  const physics = new SnowPhysics();
  physics.update(1 / 480, { jump: true });
  assert.deepEqual(physics.events, []);
  assert.equal(physics.p.grounded, true);

  physics.update(1 / 480, { jump: false });
  assert.deepEqual(types(physics.events), ['jump']);
  assert.equal(physics.p.grounded, false);
  assert.ok(physics.p.vy < -6.5);
  assert.equal(physics.jumpCharge, 0);

  let events = [];
  while (!physics.p.grounded && physics.time < 1.5) {
    physics.update(1 / 120);
    events.push(...physics.events);
  }
  assert.ok(physics.time > 1.15 && physics.time < 1.35);
  assert.deepEqual(types(events), ['land', 'trick']);
  assert.equal(physics.airTime, 0);
  assert.ok(physics.p.crouch > 0.7);
  assert.equal(physics.score, events[1].points);
  assert.equal(physics.comboLabel, 'Полёт');
  advance(physics, 0.3);
  assert.ok(physics.p.crouch < 0.09);
});

test('holding jump does not repeat and a new tap near landing survives the buffer', () => {
  const held = new SnowPhysics();
  assert.deepEqual(types(advance(held, 2.6, { jump: true })), ['jump', 'land', 'trick']);
  assert.equal(held.p.grounded, true);
  held.update(1 / 120);
  held.update(1 / 120, { jump: true });
  assert.deepEqual(types(held.events), ['jump']);

  const buffered = new SnowPhysics();
  buffered.update(1 / 120, { jump: true });
  advance(buffered, 1.15);
  assert.equal(buffered.p.grounded, false);
  buffered.update(1 / 120, { jump: true });
  assert.deepEqual(buffered.events, []);
  assert.deepEqual(types(advance(buffered, 0.24)), ['land', 'trick', 'jump']);
  assert.equal(buffered.p.grounded, false);

  const singleFrame = new SnowPhysics();
  singleFrame.update(1 / 120, { jump: true });
  advance(singleFrame, 1.15);
  singleFrame.update(0.125, { jump: true });
  assert.deepEqual(types(singleFrame.events), ['land', 'trick', 'jump']);

  const early = new SnowPhysics();
  early.update(1 / 120, { jump: true });
  advance(early, 0.5);
  early.update(1 / 120, { jump: true });
  assert.deepEqual(types(advance(early, 1)), ['land', 'trick']);
  assert.equal(early.p.grounded, true);
});

test('jump events survive simultaneous changes of lean across substeps', () => {
  const physics = new SnowPhysics();
  advance(physics, 0.25, { lean: -1 });
  const startingAngle = physics.p.angle;
  physics.update(1 / 480, { lean: 1, jumpPressed: true });
  assert.deepEqual(physics.events, []);
  physics.update(1 / 30, { lean: 1 });

  assert.deepEqual(types(physics.events), ['jump']);
  assert.equal(physics.p.grounded, false);
  assert.ok(physics.p.angle > startingAngle);
  assert.ok(physics.p.angularVelocity > 0);
  physics.update(1 / 120, { lean: -1 });
  assert.deepEqual(physics.events, []);
});

test('lean rotates the board at a controllable rate and release levels it before landing', () => {
  const left = new SnowPhysics();
  const right = new SnowPhysics();
  for (const [physics, lean] of [[left, -1], [right, 1]]) {
    physics.update(1 / 120, { jump: true, lean });
    advance(physics, 0.38, { lean });
    assert.ok(physics.p.angularVelocity * lean > 2.5);
    assert.ok(Math.abs(physics.p.angularVelocity) < 5);
    const error = Math.abs(physics.p.angle - physics.terrain(physics.p.x).angle);
    advance(physics, 0.72);
    assert.equal(physics.p.grounded, false);
    assert.ok(Math.abs(physics.p.angle - physics.terrain(physics.p.x).angle) < error);
    assert.deepEqual(types(advance(physics, 0.3)), ['land', 'trick']);
    assert.equal(physics.p.crashed, false);
  }
});

test('a sustained lean can complete a flip and a badly aligned late lean causes a crash', () => {
  const flipped = new SnowPhysics();
  const flipEvents = advance(flipped, 1.4, { jump: true, lean: 1 });
  assert.deepEqual(types(flipEvents), ['jump', 'land', 'trick']);
  assert.equal(flipped.comboLabel, 'Сальто');
  assert.ok(flipped.score > 200);

  const physics = new SnowPhysics();
  advance(physics, 7);
  physics.update(1 / 120, { jump: true });
  advance(physics, 0.54);
  assert.deepEqual(types(advance(physics, 0.9, { lean: 1 })), ['crash']);
  assert.equal(physics.p.crashed, true);
  assert.ok(physics.p.crashReason);
  assert.equal(physics.p.vx, 0);

  physics.reset();
  const fresh = new SnowPhysics();
  assert.deepEqual(physics.p, fresh.p);
  for (const property of ['time', 'distance', 'score', 'airTime', 'jumpCharge', 'comboLabel', 'events']) {
    assert.deepEqual(physics[property], fresh[property]);
  }
  advance(physics, 5);
  advance(fresh, 5);
  assert.deepEqual(physics.p, fresh.p);
});
