import assert from 'node:assert/strict';
import test from 'node:test';
import { capsuleSeparation } from '../collision.js';
import { CourseObstacles, drawCourseObstacles, obstacleGrindSurface } from '../obstacles.js';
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

test('obstacles are buried rocks and long low logs with safe spacing', () => {
  for (const [seed, profile, grade] of routes) {
    const terrain = new SnowTerrain(seed, profile, grade);
    const course = new CourseObstacles(terrain);
    const items = course.between(0, 1200);
    const opening = items[0];
    assert.equal(opening.kind, 'rock');
    assert.equal(opening.x, 25.5);
    assert.ok(items.every(item => ['rock', 'log'].includes(item.kind)));
    assert.ok(items.some(item => item.kind === 'log'));
    assert.equal(new Set(items.map(item => item.id)).size, items.length);

    for (const [index, item] of items.entries()) {
      const { a, b, left, right, radius, x, kind } = item;
      assert.ok(Math.abs(left - (a[0] - radius)) < 1e-9);
      assert.ok(Math.abs(right - (b[0] + radius)) < 1e-9);
      if (index) assert.ok(left - items[index - 1].right >= 16);
      assert.ok(x > terrain.section(x).start && x < terrain.section(x).end);
      assert.equal(item.grindable, true);
      assert.equal(item.action, 'jump');
      for (let pos = left; pos <= right; pos += .5) {
        const { kind: feature, curvature } = terrain.sample(pos);
        assert.ok(Math.abs(curvature) <= .045);
        assert.ok(!['kicker', 'table', 'drop'].includes(feature));
      }
      const exposedHeight = terrain.height(x) - obstacleGrindSurface(item, x).y;
      if (kind === 'rock') {
        assert.deepEqual(a, [x, terrain.height(x)]);
        assert.deepEqual(b, a);
        assert.ok(radius >= .46 && radius <= .51);
        assert.ok(Math.abs(exposedHeight - radius) < 1e-9);
      } else {
        assert.ok(b[0] - a[0] >= 4.4 - 1e-9 && b[0] - a[0] <= 6.8 + 1e-9);
        assert.ok(exposedHeight > .53 && exposedHeight < .86);
        for (const point of [a, b]) {
          assert.ok(Math.abs(terrain.height(point[0]) - point[1] - radius) < 1e-9);
        }
      }
    }
  }
});

test('preview respects the lookahead range and reports the next obstacle action', () => {
  const course = new CourseObstacles(new SnowTerrain(581, 'ridge', .24));
  const [rock, log] = course.between(0, 100);
  assert.equal(log.kind, 'log');
  assert.ok(log.x >= 70 && log.x <= 100);
  assert.equal(course.ahead(0, 24), null);
  assert.equal(course.ahead(0, rock.left), rock);
  assert.equal(course.ahead(rock.right, 0).action, 'jump');
  assert.equal(course.ahead(rock.right + .01), null);
  assert.equal(course.ahead(log.x - 12), log);
  assert.equal(course.ahead(log.right + .01, 0), null);
});

test('grind surface lies on the exposed capsule with the actual tangent', () => {
  for (const [seed, profile, grade] of routes) {
    const items = new CourseObstacles(new SnowTerrain(seed, profile, grade)).between(0, 1200);
    for (const item of items) {
      const { a, b, radius, left, right } = item;
      assert.equal(obstacleGrindSurface(item, left + .01), null);
      assert.equal(obstacleGrindSurface(item, right - .01), null);
      let contacts = 0, previous;
      for (let x = left; x < right; x += .04) {
        const surface = obstacleGrindSurface(item, x);
        if (!surface) continue;
        const contact = [x, surface.y];
        const { clearance, nx, ny } = capsuleSeparation(contact, contact, 0, a, b, radius);
        assert.ok(Math.abs(clearance) < 1e-9);
        assert.ok(ny < -.45);
        assert.ok(Math.abs(surface.slope + nx / ny) < 1e-9);
        assert.equal(surface.angle, Math.atan(surface.slope));
        if (previous) assert.ok(x - previous < .041, 'no gaps in the grind path');
        previous = x;
        contacts++;
      }
      assert.ok(contacts * .04 > (item.kind === 'log' ? 4.4 : .7));
    }
  }
});

test('rock drawing clips its lower portion along the sampled snow contour', () => {
  const course = new SnowTerrain(214);
  const [rock] = new CourseObstacles(course).between(0, 40);
  const noop = () => {};
  let path = [], clip;
  const ctx = {
    save: noop, restore: noop, translate: noop, fill: noop, closePath: noop,
    quadraticCurveTo: noop, bezierCurveTo: noop, moveTo: noop,
    beginPath: () => { path = []; },
    lineTo: (x, y) => path.push([x, y]),
    clip: () => { clip = path; },
  };
  const sx = x => (x - 20) * 30, sy = y => (y - 5) * 30;
  drawCourseObstacles(ctx, {
    items: [rock], sx, sy, scale: 30, physics: { course },
    palette: { rider: 'black', ground: ['black', 'gray'] },
  });
  const contour = clip.slice(0, -1);
  assert.ok(contour.length > 2);
  assert.equal(contour[0][0], sx(rock.left));
  assert.equal(contour.at(-1)[0], sx(rock.right));
  assert.ok(contour.at(-1)[1] > contour[0][1]);
  for (const [x, y] of contour) assert.equal(y, sy(course.height(x / 30 + 20)));
});
