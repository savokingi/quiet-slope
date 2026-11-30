const snowRenderStep = 1 / 16;
const snowRenderMaterialStep = 1 / 4;
const snowRenderMaterials = {
  packed: { color: [249, 249, 240], night: [191, 215, 234], depth: .49, alpha: .56 },
  powder: { color: [255, 253, 248], night: [211, 231, 248], depth: .86, alpha: .82 },
  ice: { color: [163, 197, 226], night: [127, 174, 205], depth: .57, alpha: .83 },
};

function snowRenderRandom(index) {
  let value = Math.imul(index ^ 0x4f47a3b1, 0x2c1b3c6d);
  value = Math.imul(value ^ (value >>> 15), 0x297a2d39);
  return ((value ^ (value >>> 15)) >>> 0) / 0x100000000;
}

const snowRenderUnit = value => Math.max(0, Math.min(1, value));
const snowRenderBlend = (a, b, amount) => a.map((n, i) => Math.round(n + (b[i] - n) * amount));
const snowRenderInk = (rgb, alpha = 1) => `rgba(${rgb.join(',')},${alpha})`;

function snowRenderPaintMaterials(ctx, left, scale, surface, groundY, materialAt, night) {
  const rimLeft = (surface.first - left) * scale;
  const rimRight = rimLeft + (surface.heights.length - 1) * snowRenderStep * scale;
  // The caller clips the bands to the true terrain rim.
  const rimTop = Math.min(...surface.heights) - 1;
  for (const [kind, material] of Object.entries(snowRenderMaterials)) {
    if (!materialAt.some(sample => sample[kind] > 0)) continue;
    const first = materialAt[0].world, last = materialAt.at(-1).world;
    const light = snowRenderBlend(material.color, material.night, night);
    const gradient = ctx.createLinearGradient((first - left) * scale, 0, (last - left) * scale, 0);
    for (let i = 0; i < materialAt.length; i++) {
      const sample = materialAt[i];
      if (sample[kind] === materialAt[i - 1]?.[kind] && sample[kind] === materialAt[i + 1]?.[kind]) continue;
      gradient.addColorStop((sample.world - first) / (last - first), snowRenderInk(light, sample[kind] * material.alpha));
    }
    ctx.beginPath();
    ctx.moveTo(rimLeft, rimTop);
    ctx.lineTo(rimRight, rimTop);
    for (let i = surface.heights.length - 1; i >= 0; i -= 2) {
      const world = surface.first + i * snowRenderStep;
      const wave = Math.sin(world * 1.3) * .10 + Math.sin(world * 3.7) * .04;
      const powderRoll = kind === 'powder' ? Math.sin(world * 6.2) * .031 : 0;
      ctx.lineTo((world - left) * scale, groundY(world) + (material.depth + wave + powderRoll) * scale);
    }
    ctx.lineTo(rimLeft, surface.heights[0] + material.depth * scale);
    ctx.closePath();
    ctx.fillStyle = gradient;
    ctx.fill();
  }
}

// Taper each bank to the slope in world space so the forms travel with the course.
function snowRenderBanks(ctx, left, right, height, scale, groundY, night) {
  const shadow = snowRenderBlend([111, 157, 190], [70, 119, 162], night);
  const light = snowRenderBlend([251, 254, 253], [187, 216, 239], night);
  for (let row = 0; row < 3; row++) {
    const spacing = 4.85 + row * 1.65, shift = row * 2.9;
    const first = Math.floor((left - shift) / spacing) - 1;
    for (let tile = first; tile * spacing + shift <= right; tile++) {
      const seed = tile * 31 + row * 293;
      const from = tile * spacing + shift + snowRenderRandom(seed) * 1.8;
      const length = (2.85 + snowRenderRandom(seed + 1) * 3.2) * (1 + row * .15);
      const through = from + length * (.35 + snowRenderRandom(seed + 4) * .24), to = from + length;
      const depth = .74 + row * 1.4 + snowRenderRandom(seed + 2) * .83;
      const rise = (.14 + snowRenderRandom(seed + 3) * .24) * (1 + row * .16);
      const x0 = (from - left) * scale, x1 = (through - left) * scale, x2 = (to - left) * scale;
      const y0 = groundY(from) + depth * scale;
      const mid = groundY(through) + (depth - rise) * scale;
      const y2 = groundY(to) + (depth + .11) * scale;
      if (Math.min(y0, mid, y2) - rise * scale > height || x0 > (right - left) * scale || x2 < 0) continue;
      const breadth = length * scale;
      const shadowDepth = rise * scale * 1.65;
      const gradient = ctx.createLinearGradient(x1, mid, x1 - (y2 - y0) * .13, mid + shadowDepth + 8);
      gradient.addColorStop(0, snowRenderInk(shadow, .15 + row * .018));
      gradient.addColorStop(1, snowRenderInk(shadow, 0));
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.bezierCurveTo(x0 + breadth * .20, y0 - rise * scale * .23, x1 - breadth * .12, mid, x1, mid);
      ctx.bezierCurveTo(x1 + breadth * .21, mid, x2 - breadth * .18, y2, x2, y2);
      ctx.bezierCurveTo(x2 - breadth * .22, y2 + shadowDepth * .1, x1 + breadth * .15, mid + shadowDepth, x1, mid + shadowDepth);
      ctx.bezierCurveTo(x1 - breadth * .16, mid + shadowDepth, x0 + breadth * .18, y0, x0, y0);
      ctx.fillStyle = gradient;
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.bezierCurveTo(x0 + breadth * .20, y0 - rise * scale * .36, x1 - breadth * .16, mid - rise * scale * .75, x1, mid - rise * scale * .65);
      ctx.bezierCurveTo(x1 + breadth * .20, mid - rise * scale * .50, x2 - breadth * .15, y2, x2, y2);
      ctx.bezierCurveTo(x2 - breadth * .18, y2, x1 + breadth * .21, mid, x1, mid);
      ctx.bezierCurveTo(x1 - breadth * .12, mid, x0 + breadth * .20, y0 - rise * scale * .23, x0, y0);
      ctx.fillStyle = snowRenderInk(light, .15 - row * .025);
      ctx.fill();
    }
  }
}

function snowRenderGrain(ctx, left, right, scale, groundY, materialAt, night) {
  const shade = snowRenderBlend([105, 151, 184], [93, 151, 188], night);
  const glint = snowRenderBlend([255, 255, 255], [219, 243, 255], night);
  const first = Math.floor(left / .38) - 4;
  ctx.lineCap = 'butt';
  for (let tile = first; tile * .38 <= right; tile++) {
    const seed = tile * 11;
    const world = tile * .38 + snowRenderRandom(seed) * .38;
    const sample = materialAt[Math.min(materialAt.length - 1, Math.max(0, Math.round((world - materialAt[0].world) / snowRenderMaterialStep)))];
    const x = (world - left) * scale, y = groundY(world);
    const scatter = snowRenderRandom(seed + 1);
    if (sample.packed > .03) {
      const depth = (.15 + scatter * .37) * scale;
      const length = .15 + snowRenderRandom(seed + 2) * .85;
      const end = x + length * scale, bottom = groundY(world + length) + depth + length * 1.1;
      ctx.lineWidth = .72;
      ctx.beginPath();
      ctx.moveTo(x, y + depth);
      ctx.quadraticCurveTo(x + length * scale * .54, (y + depth + bottom) * .5 + 1.5, end, bottom);
      ctx.strokeStyle = snowRenderInk(shade, sample.packed * (.13 + scatter * .13));
      ctx.stroke();
    }
    if (sample.powder > .03) {
      for (let flake = 0; flake < 3; flake++) {
        const glimmer = snowRenderRandom(seed + flake * 13 + 3);
        const dx = snowRenderRandom(seed + flake * 19 + 4) * .42;
        const dy = (.035 + scatter * .68 + flake * .066) * scale;
        const fleckX = x + dx * scale, fleckY = groundY(world + dx) + dy;
        const size = (.008 + glimmer * .026) * scale;
        ctx.beginPath();
        ctx.ellipse(fleckX, fleckY, size * 1.6, size * .63, -.18, 0, Math.PI * 2);
        ctx.fillStyle = snowRenderInk(flake === 1 ? shade : glint, sample.powder * (flake === 1 ? .20 : .82));
        ctx.fill();
      }
    }
    if (sample.ice > .03 && scatter > .36) {
      const depth = (.11 + snowRenderRandom(seed + 5) * .31) * scale;
      const length = .26 + snowRenderRandom(seed + 6) * 1.06;
      const end = x + length * scale, bottom = groundY(world + length) + depth - length * 2.2;
      const thickness = (.011 + snowRenderRandom(seed + 7) * .036) * scale;
      ctx.beginPath();
      ctx.moveTo(x, y + depth);
      ctx.quadraticCurveTo((x + end) * .5, (y + depth + bottom) * .5 - thickness, end, bottom);
      ctx.quadraticCurveTo((x + end) * .5, (y + depth + bottom) * .5 + thickness, x, y + depth);
      ctx.fillStyle = snowRenderInk(glint, sample.ice * (.31 + scatter * .40));
      ctx.fill();
    }
  }
}

function snowRenderTraces(ctx, sx, sy, width, scale, traces, physics, night) {
  const shade = snowRenderBlend([90, 135, 166], [66, 103, 146], night);
  const light = snowRenderBlend([255, 254, 246], [221, 243, 255], night);
  ctx.lineCap = 'round';
  for (let i = 1; i < traces.length; i++) {
    const a = traces[i - 1], b = traces[i];
    if (b.breakBefore || b.x <= a.x || b.x - a.x > .68 || Math.abs(b.y - a.y) > .70) continue;
    const x0 = sx(a.x), x1 = sx(b.x);
    if (x1 < -3 || x0 > width + 3) continue;
    const life = snowRenderUnit(Math.min(a.life, b.life) * .70);
    if (!life) continue;
    const kind = b.kind ?? physics.snowAt(b.x).kind;
    const pressure = snowRenderUnit(((a.pressure ?? .5) + (b.pressure ?? .5)) * .5);
    const powder = kind === 'powder';
    const icy=kind==='ice';
    const immersion=((a.snowSink||0)+(b.snowSink||0))*.5;
    const strokeWidth = scale * (powder ? .045 + pressure * .024 + immersion*.24 + (b.noseSink||0)*.10 : icy?.008+.012*(b.slip||0):.015 + pressure * .012);
    const depth = scale * (powder ? .018+immersion*.35+(b.noseSink||0)*.08 : icy?.018:.035);
    const y0 = sy(a.y) + depth, y1 = sy(b.y) + depth;
    ctx.lineWidth = strokeWidth;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.strokeStyle = snowRenderInk(shade, life * (powder ? .42 : icy?.20:.33));
    ctx.stroke();
    ctx.lineWidth = Math.max(.65, strokeWidth * .36);
    ctx.beginPath();
    ctx.moveTo(x0, y0 + strokeWidth * .54);
    ctx.lineTo(x1, y1 + strokeWidth * .54);
    ctx.strokeStyle = snowRenderInk(light, life * .72);
    ctx.stroke();
    if(powder){
      // The displaced snow forms a light lip above the shaded trench.
      ctx.lineWidth=Math.max(.7,strokeWidth*.5);
      ctx.beginPath();ctx.moveTo(x0,sy(a.y)-strokeWidth*.18);ctx.lineTo(x1,sy(b.y)-strokeWidth*.18);
      ctx.strokeStyle=snowRenderInk(light,life*.90);ctx.stroke();
    }
  }
}

export function drawSnowSurface(ctx, { width, height, scale, sx, sy, x, physics, palette, traces = [] }) {
  const right = x + width / scale, night = palette.night ?? 0;
  const first = Math.floor((x - .12) / snowRenderStep) * snowRenderStep;
  const count = Math.ceil((right + .12 - first) / snowRenderStep) + 1;
  const surface = { first, heights: Array.from({ length: count }, (_, i) => sy(physics.terrain(first + i * snowRenderStep).y)) };
  const groundY = world => {
    const at = (world - first) / snowRenderStep, i = Math.floor(at);
    if (i < 0 || i >= surface.heights.length - 1) return sy(physics.terrain(world).y);
    return surface.heights[i] + (surface.heights[i + 1] - surface.heights[i]) * (at - i);
  };
  const materialFirst = Math.floor(x / snowRenderMaterialStep) - 7;
  const materialCount = Math.ceil(right / snowRenderMaterialStep) - materialFirst + 12;
  const materialAt = Array.from({ length: materialCount }, (_, index) => {
    const world = (materialFirst + index) * snowRenderMaterialStep;
    const { kind, weights } = physics.snowAt(world);
    return { world, packed: 0, powder: 0, ice: 0, ...(weights ?? { [kind]: 1 }) };
  });

  ctx.save();
  ctx.beginPath();
  ctx.moveTo((first - x) * scale, height + 5);
  for (let i = 0; i < count; i++) ctx.lineTo((first + i * snowRenderStep - x) * scale, surface.heights[i]);
  ctx.lineTo((first + (count - 1) * snowRenderStep - x) * scale, height + 5);
  ctx.closePath();
  ctx.clip();

  const bright = snowRenderBlend([241, 247, 250], [168, 196, 223], night);
  const shade = snowRenderBlend([184, 209, 230], [110, 148, 187], night);
  const warm = snowRenderBlend(bright, palette.light, (palette.sun ?? 0) * .06);
  const fill = ctx.createLinearGradient(width * .70, height * .37, width * .34, height * 1.15);
  fill.addColorStop(0, snowRenderInk(warm));
  fill.addColorStop(.46, snowRenderInk(bright));
  fill.addColorStop(1, snowRenderInk(shade));
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, width, height);

  snowRenderBanks(ctx, x, right, height, scale, groundY, night);
  snowRenderPaintMaterials(ctx, x, scale, surface, groundY, materialAt, night);
  snowRenderGrain(ctx, x, right, scale, groundY, materialAt, night);

  ctx.beginPath();
  ctx.moveTo((first - x) * scale, surface.heights[0] + .9);
  for (let i = 1; i < count; i++) ctx.lineTo((first + i * snowRenderStep - x) * scale, surface.heights[i] + .9);
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = snowRenderInk(snowRenderBlend([255, 251, 239], [214, 234, 251], night), .82);
  ctx.stroke();
  snowRenderTraces(ctx, sx, sy, width, scale, traces, physics, night);
  ctx.restore();
}
