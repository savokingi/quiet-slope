const obstacleFirstRock = 25.5;
const obstacleMinimumGap = 16;
const obstacleLabels = { rock: 'Валун', log: 'Бревно' };
const obstacleReservedFeatures = new Set(['kicker', 'table', 'drop']);

function obstacleMake(course, id, kind, x, size) {
  const radius = kind === 'rock' ? .46 + size * .05 : .30 + size * .075;
  const halfSpan = kind === 'rock' ? 0 : 2.2 + size * 1.2;
  const left = x - halfSpan - radius, right = x + halfSpan + radius;
  const ax = x - halfSpan, bx = x + halfSpan;
  const lift = kind === 'rock' ? 0 : radius;
  return {
    id, kind, x, left, right, radius, label: obstacleLabels[kind],
    action: 'jump', grindable: true,
    a: [ax, course.height(ax) - lift], b: [bx, course.height(bx) - lift],
  };
}

export function obstacleGrindSurface(item, x) {
  if (!item.grindable || x <= item.left || x >= item.right) return null;
  const { a, b, radius } = item;
  const span = b[0] - a[0];
  const slope = span ? (b[1] - a[1]) / span : 0;
  const normalLength = Math.hypot(1, slope);
  // Top tangent joins the caps at the axis endpoints shifted along the normal.
  const shiftX = radius * slope / normalLength;
  if (span && x >= a[0] + shiftX && x <= b[0] + shiftX) {
    if (1 / normalLength <= .45) return null;
    return { y: a[1] + slope * (x - a[0]) - radius * normalLength, slope, angle: Math.atan(slope) };
  }
  const [cx, cy] = x < a[0] + shiftX ? a : b;
  const dx = x - cx;
  const rise = Math.sqrt(radius * radius - dx * dx);
  if (!(rise > .45 * radius)) return null;
  const capSlope = dx / rise;
  return { y: cy - rise, slope: capSlope, angle: Math.atan(capSlope) };
}

function obstacleSafeWindow(course, item) {
  // Measure approach and landing room from the ends of the whole obstacle.
  for (let x = item.left - 11; x <= item.right + 9; x += .5) {
    const surface = course.sample(x);
    const near = x >= item.left - 2 && x <= item.right + 2;
    const curvatureLimit = near ? .045 : .065;
    if (surface.slope < .045 || surface.slope > .46 || Math.abs(surface.curvature) > curvatureLimit) return false;
    if (near && obstacleReservedFeatures.has(surface.kind)) return false;
  }
  if (item.kind === 'log') {
    const [ax, ay] = item.a, [bx, by] = item.b;
    for (let x = ax + .5; x < bx; x += .5) {
      const axisY = ay + (by - ay) * (x - ax) / (bx - ax);
      if (Math.abs(course.height(x) - axisY - item.radius) > .13) return false;
    }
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

  constructor(course) {
    this.course = course;
  }

  #plan(section, index) {
    if (index === 0) {
      this.#items.push(obstacleMake(this.course, '0-rock', 'rock', obstacleFirstRock, .4));
      return;
    }
    if (index === 1) {
      const logs = [];
      for (let x = 70; x <= 100; x += .5) {
        const log = obstacleMake(this.course, '1-log', 'log', x, .45);
        if (obstacleSafeWindow(this.course, log)) logs.push(log);
      }
      const log = obstacleNearest(logs, 86);
      if (log) this.#items.push(log);
      return;
    }

    const last = this.#items.at(-1);
    const length = section.end - section.start;
    const random = n => this.course.random(index * 263 + 104729 + n);
    const trickSection = section.type === 'kicker' || section.type === 'table';
    const hasLog = this.#items.some(item => item.kind === 'log');
    if (hasLog && index > 2 && trickSection && section.start - last.x < 68 && random(0) < .72) return;

    const preferred = !hasLog || random(1) < .58 ? 'log' : 'rock';
    const size = random(2);
    const target = section.start + length * (.36 + random(3) * .25);
    for (const kind of [preferred, preferred === 'log' ? 'rock' : 'log']) {
      const candidates = [];
      for (let x = Math.max(section.start + 4, last.right + obstacleMinimumGap);
        x <= section.end - 4; x += .75) {
        const item = obstacleMake(this.course, `${index}-${kind}`, kind, x, size);
        if (item.left - last.right >= obstacleMinimumGap && obstacleSafeWindow(this.course, item)) {
          candidates.push(item);
        }
      }
      const item = obstacleNearest(candidates, target);
      if (item) {
        this.#items.push(item);
        return;
      }
    }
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
  const night = (palette.night ?? 0) > .55;
  ctx.lineCap = 'round';
  ctx.strokeStyle = night ? '#22232b' : '#302824';
  ctx.lineWidth = radius * 2;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(length, 0);
  ctx.stroke();

  ctx.strokeStyle = night ? '#43404a' : '#574339';
  ctx.lineWidth = radius * .19;
  ctx.beginPath();
  ctx.moveTo(radius * .14, -.19 * radius);
  ctx.quadraticCurveTo(length * .46, -.41 * radius, length * .78, -.19 * radius);
  ctx.moveTo(length * .12, .44 * radius);
  ctx.quadraticCurveTo(length * .58, .21 * radius, length * .86, .33 * radius);
  ctx.moveTo(length + radius * .08, -.39 * radius);
  ctx.quadraticCurveTo(length + radius * .66, -.05 * radius, length + radius * .22, .48 * radius);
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

export function drawCourseObstacles(ctx, { items, sx, sy, scale, palette, physics }) {
  const snow = (palette.night ?? 0) > .55 ? '#c7ddec' : '#eff5eb';
  for (const item of items) {
    const ax = sx(item.a[0]), ay = sy(item.a[1]);
    const bx = sx(item.b[0]), by = sy(item.b[1]);
    const radius = item.radius * scale;
    ctx.save();
    if (item.kind === 'rock') {
      ctx.beginPath();
      ctx.moveTo(sx(item.left), ay - 2 * radius);
      for (let step = 0; step <= 12; step++) {
        const x = item.left + (item.right - item.left) * step / 12;
        ctx.lineTo(sx(x), sy(physics.course.height(x)));
      }
      ctx.lineTo(sx(item.right), ay - 2 * radius);
      ctx.closePath();
      ctx.clip();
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
