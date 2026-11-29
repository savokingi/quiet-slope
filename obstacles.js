const obstacleFirstRock = 25.5;
const obstacleMinimumGap = 16;
const obstacleBranchClearance = 1.74;
const obstacleLabels = { rock: 'Валун', log: 'Бревно', branch: 'Низкая ветка' };
const obstacleReservedFeatures = new Set(['kicker', 'table', 'drop']);

function obstacleMake(course, id, kind, x, size) {
  const radius = kind === 'rock' ? .46 + size * .05 : kind === 'log' ? .37 + size * .04 : .15;
  const halfSpan = kind === 'rock' ? 0 : kind === 'log' ? .48 + size * .12 : .68 + size * .17;
  const left = x - halfSpan - radius, right = x + halfSpan + radius;
  const ax = x - halfSpan, bx = x + halfSpan;
  const ay = course.height(ax), by = course.height(bx);
  const slopeScale = halfSpan ? Math.hypot(1, (by - ay) / (2 * halfSpan)) : 1;
  const lift = kind === 'branch' ? (obstacleBranchClearance + radius) * slopeScale : radius;
  const item = {
    id, kind, x, left, right, radius, label: obstacleLabels[kind],
    action: kind === 'branch' ? 'duck' : 'jump',
    a: [ax, ay - lift], b: [bx, by - lift],
  };
  if (kind === 'branch') item.support = [right + .17, course.height(right + .17) - .1];
  return item;
}

function obstacleSafeWindow(course, x, kind) {
  const duck = kind === 'branch';
  // Allow time to charge at full speed and room for the whole landing arc.
  for (let offset = duck ? -8 : -11; offset <= (duck ? 3 : 9); offset += .5) {
    const surface = course.sample(x + offset);
    const near = Math.abs(offset) <= 4;
    const curvatureLimit = near ? (duck ? .028 : .045) : .065;
    if (surface.slope < .045 || surface.slope > .46 || Math.abs(surface.curvature) > curvatureLimit) return false;
    if (near && obstacleReservedFeatures.has(surface.kind)) return false;
  }
  return true;
}

function obstacleNearest(items, x) {
  return items.reduce((best, item) =>
    !best || Math.abs(item.x - x) < Math.abs(best.x - x) ? item : best, null);
}

export class CourseObstacles {
  #items = [];
  #plannedSections = 0;

  constructor(course, profile = course.profile) {
    this.course = course;
    this.profile = profile;
  }

  #plan(section, index) {
    if (index === 0) {
      this.#items.push(obstacleMake(this.course, '0-rock', 'rock', obstacleFirstRock, .4));
      return;
    }
    if (index === 1) return;

    const last = this.#items.at(-1);
    const length = section.end - section.start;
    const random = n => this.course.random(index * 263 + 104729 + n);
    const trickSection = section.type === 'kicker' || section.type === 'table';
    if (index > 2 && trickSection && section.start - last.x < 68 && random(0) < .72) return;

    const jumps = [], ducks = [];
    const jumpKind = random(1) < .58 ? 'log' : 'rock';
    const size = random(2);
    for (let x = Math.max(section.start + 3, last.right + obstacleMinimumGap + 1.1);
      x <= section.end - 3; x += .75) {
      if (obstacleSafeWindow(this.course, x, jumpKind)) {
        jumps.push(obstacleMake(this.course, `${index}-${jumpKind}`, jumpKind, x, size));
      }
      if (obstacleSafeWindow(this.course, x, 'branch')) {
        ducks.push(obstacleMake(this.course, `${index}-branch`, 'branch', x, size));
      }
    }

    const target = section.start + length * (.36 + random(3) * .25);
    const duckChance = this.profile === 'pass' ? .65 : .48;
    if (ducks.length && (!jumps.length || index === 2 || (last.kind !== 'branch' && random(4) < duckChance))) {
      const paired = ducks.filter(duck => jumps.some(jump =>
        jump.left - duck.right >= obstacleMinimumGap && jump.x - duck.x <= 25));
      const duck = obstacleNearest(paired.length ? paired : ducks, target - 5);
      this.#items.push(duck);
      const jump = obstacleNearest(jumps.filter(item =>
        item.left - duck.right >= obstacleMinimumGap && item.x - duck.x <= 25), duck.x + 21);
      if (jump) this.#items.push(jump);
      return;
    }
    const jump = obstacleNearest(jumps, target);
    if (jump) this.#items.push(jump);
  }

  #extend(right) {
    this.course.extend(right);
    while (this.course.sections[this.#plannedSections]?.start <= right) {
      const index = this.#plannedSections++;
      this.#plan(this.course.sections[index], index);
    }
  }

  #firstTouching(left) {
    let low = 0, high = this.#items.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (this.#items[mid].right < left) low = mid + 1;
      else high = mid;
    }
    return low;
  }

  between(left, right) {
    if (right < left || !Number.isFinite(right)) return [];
    this.#extend(right);
    const first = this.#firstTouching(left);
    let end = first;
    while (end < this.#items.length && this.#items[end].left <= right) end++;
    return this.#items.slice(first, end);
  }

  ahead(x, distance = 25) {
    const right = x + distance;
    if (distance < 0 || !Number.isFinite(right)) return null;
    this.#extend(right);
    const first = this.#items[this.#firstTouching(x)];
    return first && first.left <= right ? first : null;
  }
}

function obstaclePaintRock(ctx, radius, palette, snow) {
  const edge = [[-.99, .04], [-.88, -.44], [-.53, -.83], [-.16, -.98], [.35, -.92],
    [.69, -.68], [.94, -.28], [.98, .19], [.64, .74], [.24, .97], [-.20, .98], [-.78, .60]];
  ctx.beginPath();
  for (const [x, y] of edge) ctx.lineTo(x * radius, y * radius);
  ctx.closePath();
  ctx.fillStyle = palette.rider;
  ctx.fill();
  ctx.fillStyle = palette.ground[1];
  ctx.beginPath();
  ctx.moveTo(-.88 * radius, -.44 * radius);
  ctx.lineTo(-.26 * radius, -.58 * radius);
  ctx.lineTo(.16 * radius, -.12 * radius);
  ctx.lineTo(-.29 * radius, .32 * radius);
  ctx.lineTo(-.78 * radius, .60 * radius);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = snow;
  ctx.beginPath();
  ctx.moveTo(-.83 * radius, -.47 * radius);
  ctx.lineTo(-.53 * radius, -.83 * radius);
  ctx.lineTo(-.16 * radius, -.99 * radius);
  ctx.lineTo(.35 * radius, -.93 * radius);
  ctx.lineTo(.69 * radius, -.68 * radius);
  ctx.bezierCurveTo(.34 * radius, -.56 * radius, .10 * radius, -.74 * radius, -.15 * radius, -.64 * radius);
  ctx.quadraticCurveTo(-.48 * radius, -.52 * radius, -.83 * radius, -.47 * radius);
  ctx.fill();
}

function obstaclePaintWood(ctx, length, radius, palette, snow) {
  ctx.lineCap = 'round';
  ctx.strokeStyle = palette.rider;
  ctx.lineWidth = radius * 2;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(length, 0);
  ctx.stroke();

  ctx.strokeStyle = palette.ground[1];
  ctx.lineWidth = radius * .19;
  ctx.beginPath();
  ctx.moveTo(radius * .14, -.19 * radius);
  ctx.quadraticCurveTo(length * .46, -.41 * radius, length * .78, -.19 * radius);
  ctx.moveTo(length * .12, .44 * radius);
  ctx.quadraticCurveTo(length * .58, .21 * radius, length * .86, .33 * radius);
  ctx.stroke();

  ctx.fillStyle = snow;
  ctx.beginPath();
  ctx.moveTo(-.71 * radius, -.63 * radius);
  ctx.quadraticCurveTo(-.33 * radius, -radius, 0, -radius);
  ctx.lineTo(length, -radius);
  ctx.quadraticCurveTo(length + .45 * radius, -radius, length + .71 * radius, -.69 * radius);
  ctx.bezierCurveTo(length * .75, -.54 * radius, length * .58, -.84 * radius, length * .39, -.57 * radius);
  ctx.quadraticCurveTo(length * .14, -.37 * radius, -.71 * radius, -.63 * radius);
  ctx.fill();
}

export function drawCourseObstacles(ctx, { items, sx, sy, scale, palette }) {
  const snow = (palette.night ?? 0) > .55 ? '#c7ddec' : '#eff5eb';
  for (const item of items) {
    const ax = sx(item.a[0]), ay = sy(item.a[1]);
    const bx = sx(item.b[0]), by = sy(item.b[1]);
    const radius = item.radius * scale;
    ctx.save();
    if (item.support) {
      // The decorative supporting trunk sits behind the riding line.
      const px = sx(item.support[0]), py = sy(item.support[1]);
      ctx.fillStyle = palette.forest[2];
      ctx.beginPath();
      ctx.moveTo(px - .13 * scale, py);
      ctx.lineTo(px - .07 * scale, by);
      ctx.lineTo(bx + .05 * scale, by - .50 * scale);
      ctx.lineTo(bx + .13 * scale, by - .53 * scale);
      ctx.lineTo(px + .07 * scale, by);
      ctx.lineTo(px + .10 * scale, py);
      ctx.closePath();
      ctx.fill();
    }
    ctx.translate(ax, ay);
    if (item.kind === 'rock') obstaclePaintRock(ctx, radius, palette, snow);
    else {
      ctx.rotate(Math.atan2(by - ay, bx - ax));
      obstaclePaintWood(ctx, Math.hypot(bx - ax, by - ay), radius, palette, snow);
    }
    ctx.restore();
  }
}
