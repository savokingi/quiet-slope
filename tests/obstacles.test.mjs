import assert from 'node:assert/strict';
import test from 'node:test';
import { capsuleSeparation } from '../collision.js';
import { CourseObstacles } from '../obstacles.js';
import { BOARD_GEOMETRY, SnowPhysics } from '../physics.js';
import { makeRiderPose, riderCollisionShapes } from '../rider-pose.js';
import { SnowTerrain } from '../terrain.js';

const routes = [[214, 'forest', .22], [581, 'ridge', .24], [902, 'pass', .26]];

test('course obstacles are stable across seeds, query order and terrain sampling', () => {
  const all = new CourseObstacles(new SnowTerrain(214));
  const shuffledTerrain = new SnowTerrain(214);
  const shuffled = new CourseObstacles(shuffledTerrain);
  shuffledTerrain.height(800);
  shuffled.ahead(950);
  shuffled.between(220, 500);
  const expected = all.between(0, 1100);
  assert.deepEqual(shuffled.between(0, 1100), expected);
  assert.deepEqual(shuffled.between(300, 452), expected.filter(item => item.right >= 300 && item.left <= 452));
  assert.equal(shuffled.between(0, 28)[0], shuffled.ahead(5));
  assert.notDeepEqual(new CourseObstacles(new SnowTerrain(213)).between(28, 1100), expected.slice(1));
});

test('obstacles keep their footprint, clearance and spacing on the authored terrain', () => {
  for (const [seed, profile, grade] of routes) {
    const terrain = new SnowTerrain(seed, profile, grade);
    const course = new CourseObstacles(terrain);
    const items = course.between(0, 1200);
    const opening = items[0];
    assert.equal(opening.kind, 'rock');
    assert.ok(opening.x > 24 && opening.x < 28);
    assert.ok(items.some(item => item.kind === 'branch'));
    assert.ok(items.some(item => item.kind === 'log'));
    assert.equal(new Set(items.map(item => item.id)).size, items.length);
    assert.deepEqual(course.between(terrain.sections[1].start, terrain.sections[1].end), []);

    for (const [index, item] of items.entries()) {
      const { a, b, left, right, radius, x, kind } = item;
      assert.ok(Math.abs(left - (a[0] - radius)) < 1e-9);
      assert.ok(Math.abs(right - (b[0] + radius)) < 1e-9);
      if (index) assert.ok(left - items[index - 1].right >= 16);
      assert.ok(x > terrain.section(x).start && x < terrain.section(x).end);
      for (let offset = -4; offset <= (kind === 'branch' ? 3 : 4); offset += .5) {
        const { kind: feature, curvature } = terrain.sample(x + offset);
        assert.ok(Math.abs(curvature) < (kind === 'branch' ? .029 : .046));
        assert.ok(!['kicker', 'table', 'drop'].includes(feature));
      }
      if (kind === 'branch') {
        const slopeScale = Math.hypot(1, (b[1] - a[1]) / (b[0] - a[0]));
        for (const point of [a, b]) {
          const clearance = (terrain.height(point[0]) - point[1]) / slopeScale - radius;
          assert.ok(clearance > 1.70 && clearance < 1.78);
        }
        assert.ok(item.support[0] > right);
      } else {
        for (const point of [a, b]) {
          assert.ok(Math.abs(terrain.height(point[0]) - point[1] - radius) < 1e-9);
        }
      }
    }
  }
});

test('preview respects the lookahead range and reports the next obstacle action', () => {
  const course = new CourseObstacles(new SnowTerrain(214));
  const [rock, branch] = course.between(0, 120);
  assert.equal(course.ahead(0, 24), null);
  assert.equal(course.ahead(0, rock.left), rock);
  assert.equal(course.ahead(rock.right, 0).action, 'jump');
  assert.equal(course.ahead(rock.right + .01), null);
  assert.equal(course.ahead(branch.x - 12)?.action, 'duck');
  assert.equal(course.ahead(branch.right + .01, 0), null);
});

function branchClearance(physics, branch, pose) {
  const shapes = riderCollisionShapes(makeRiderPose({ boardGeometry: BOARD_GEOMETRY, speed: 11, ...pose }));
  let closest = Infinity;
  for (let x = branch.left - 1; x <= branch.right + 1; x += .12) {
    const { angle } = physics.terrain(x);
    const y = physics.supportY(x, angle);
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const world = ([u, v]) => [x + u * cos - v * sin, y + u * sin + v * cos];
    for (const { a, b, radius } of shapes) {
      const gap = capsuleSeparation(world(a), world(b), radius, branch.a, branch.b, branch.radius).clearance;
      closest = Math.min(closest, gap);
    }
  }
  return closest;
}

test('branch colliders intersect the upright rider and clear the charged crouch', () => {
  for (const [seed, profile] of routes) {
    const physics = new SnowPhysics({ seed, profile });
    for (const branch of physics.obstacles.between(0, 1000).filter(item => item.action === 'duck')) {
      assert.ok(branchClearance(physics, branch, { crouch: .22 }) < -.025, 'upright body must hit the branch');
      assert.ok(branchClearance(physics, branch, { crouch: .68, charge: .85 }) > .055, 'charged crouch must have clearance');
    }
  }
});
