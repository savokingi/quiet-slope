const riderClamp = (value, min, max) => Math.min(max, Math.max(min, value));
const riderMix = (a, b, amount) => a + (b - a) * amount;

function rgb(color, fallback) {
  if (Array.isArray(color)) return color;
  const hex = /^#([\da-f]{6})$/i.exec(color);
  if (hex) return hex[1].match(/../g).map((channel) => parseInt(channel, 16));
  const css = /^rgb\(\s*(\d+)[, ]+\s*(\d+)[, ]+\s*(\d+)\s*\)$/.exec(color);
  return css ? css.slice(1).map(Number) : fallback;
}

let cachedColors;
let cachedInk;
let cachedLight;

function riderColors(ink, light) {
  const lightKey = Array.isArray(light) ? light.join(',') : light;
  if (ink === cachedInk && lightKey === cachedLight) return cachedColors;

  const shadow = rgb(ink, [25, 24, 30]);
  const reflected = rgb(light, [229, 162, 122]).map((value, index) =>
    riderMix(value, [221, 172, 141][index], .58));
  const tint = (amount) => `rgb(${shadow.map((value, index) =>
    Math.round(riderClamp(amount < 0 ? value * (1 + amount) : riderMix(value, reflected[index], amount), 0, 255))
  ).join(',')})`;

  cachedInk = ink;
  cachedLight = lightKey;
  cachedColors = {
    sole: tint(-.64), deep: tint(-.35), shadow: tint(-.13), ink: tint(0),
    cloth: tint(.038), litCloth: tint(.078), leather: tint(.11),
    seam: tint(.155), rim: tint(.24), edge: tint(.31), visor: tint(.38),
  };
  return cachedColors;
}

// The signed bend selects the side of the line between the fixed endpoints.
function bendJoint(start, end, upper, lower, bend) {
  const dx = end[0] - start[0], dy = end[1] - start[1];
  const distance = Math.hypot(dx, dy) || .0001;
  const length = riderClamp(distance, Math.abs(upper - lower) + .0001, upper + lower);
  const along = distance * (upper ** 2 - lower ** 2 + length ** 2) / (2 * length ** 2);
  const offset = bend * Math.sqrt(Math.max(0, upper ** 2 - (along * length / distance) ** 2));
  return [start[0] + (dx * along - dy * offset) / distance,
    start[1] + (dy * along + dx * offset) / distance];
}

function section(start, end) {
  const dx = end[0] - start[0], dy = end[1] - start[1];
  const length = Math.hypot(dx, dy) || .0001;
  return (along, across = 0) => [start[0] + dx * along - dy / length * across,
    start[1] + dy * along + dx / length * across];
}

function fill(c, color, path) {
  c.beginPath();
  path(c);
  c.closePath();
  c.fillStyle = color;
  c.fill();
}

function stroke(c, color, width, path) {
  c.beginPath();
  path(c);
  c.strokeStyle = color;
  c.lineWidth = width;
  c.stroke();
}

function garment(c, upper, lower, widths, color) {
  const [root, upperVolume, bend, lowerVolume, hem] = widths;
  fill(c, color, (p) => {
    p.moveTo(...upper(-.10, -root));
    p.bezierCurveTo(...upper(.04, -upperVolume), ...upper(.48, -upperVolume), ...upper(.78, -bend));
    p.bezierCurveTo(...upper(1.08, -bend), ...lower(.15, -lowerVolume), ...lower(.38, -lowerVolume));
    p.quadraticCurveTo(...lower(.77, -hem * 1.1), ...lower(1, -hem));
    p.quadraticCurveTo(...lower(1.08, 0), ...lower(1, hem));
    p.bezierCurveTo(...lower(.75, hem * 1.12), ...lower(.42, lowerVolume), ...lower(.26, bend * .86));
    p.bezierCurveTo(...lower(.06, bend * .84), ...upper(.91, bend * .73), ...upper(.70, bend * .87));
    p.bezierCurveTo(...upper(.43, upperVolume * .89), ...upper(.15, upperVolume), ...upper(-.10, root));
    p.quadraticCurveTo(...upper(-.24, 0), ...upper(-.10, -root));
  });
}

function drawBoard(c, colors, g) {
  const trace = (p, offset = 0) => {
    p.moveTo(-g.tipCenterX, g.tipCenterY + offset);
    p.quadraticCurveTo(-g.tipControlX, g.baseCenterY + offset, -g.baseHalfLength, g.baseCenterY + offset);
    p.lineTo(g.baseHalfLength, g.baseCenterY + offset);
    p.quadraticCurveTo(g.tipControlX, g.baseCenterY + offset, g.tipCenterX, g.tipCenterY + offset);
  };
  stroke(c, colors.deep, g.thickness, trace);
  stroke(c, colors.rim, .012, (p) => trace(p, -g.thickness / 2 + .015));
  stroke(c, colors.ink, .008, (p) => trace(p, g.thickness / 2 - .009));
}

function drawBoot(c, colors, x, boardTop, direction, near) {
  c.save();
  c.translate(x, boardTop);
  c.scale(direction, 1);
  fill(c, colors.deep, (p) => {
    p.moveTo(-.155, -.025);
    p.quadraticCurveTo(-.172, -.047, -.135, -.059);
    p.lineTo(.183, -.061);
    p.quadraticCurveTo(.205, -.055, .201, -.027);
    p.lineTo(.175, .004);
    p.lineTo(-.126, .004);
  });
  fill(c, near ? colors.cloth : colors.shadow, (p) => {
    p.moveTo(-.09, -.235);
    p.quadraticCurveTo(-.016, -.258, .061, -.226);
    p.bezierCurveTo(.074, -.212, .059, -.171, .099, -.145);
    p.bezierCurveTo(.119, -.131, .16, -.133, .175, -.108);
    p.quadraticCurveTo(.193, -.077, .169, -.061);
    p.quadraticCurveTo(.002, -.057, -.112, -.064);
    p.quadraticCurveTo(-.135, -.084, -.121, -.128);
    p.lineTo(-.117, -.204);
    p.quadraticCurveTo(-.121, -.23, -.09, -.235);
  });
  fill(c, colors.deep, (p) => {
    p.moveTo(-.119, -.205);
    p.quadraticCurveTo(-.094, -.21, -.087, -.178);
    p.lineTo(-.075, -.097);
    p.quadraticCurveTo(-.037, -.081, .081, -.086);
    p.quadraticCurveTo(.099, -.079, .093, -.053);
    p.quadraticCurveTo(-.045, -.036, -.12, -.057);
    p.quadraticCurveTo(-.144, -.099, -.119, -.205);
  });
  stroke(c, colors.leather, .013, (p) => {
    p.moveTo(-.067, -.153);
    p.quadraticCurveTo(.005, -.207, .068, -.173);
    p.moveTo(.037, -.097);
    p.quadraticCurveTo(.058, -.144, .111, -.139);
  });
  fill(c, colors.rim, (p) => p.roundRect(.015, -.168, .046, .023, .006));
  fill(c, colors.deep, (p) => p.roundRect(.026, -.164, .018, .014, .003));
  stroke(c, colors.leather, .009, (p) => {
    p.moveTo(-.108, -.02);
    p.lineTo(.151, -.02);
  });
  c.restore();
}

function drawLeg(c, colors, hip, knee, ankle, near) {
  const upper = section(hip, knee), lower = section(knee, ankle);
  garment(c, upper, lower, [.105, .142, .113, .096, .092], near ? colors.cloth : colors.shadow);
  fill(c, near ? colors.litCloth : colors.ink, (p) => {
    p.moveTo(...upper(.09, -.104));
    p.quadraticCurveTo(...upper(.49, -.13), ...upper(.83, -.079));
    p.quadraticCurveTo(...lower(.06, -.078), ...lower(.29, -.072));
    p.quadraticCurveTo(...lower(.65, -.069), ...lower(.91, -.055));
    p.quadraticCurveTo(...lower(.35, -.03), ...lower(.24, -.02));
    p.quadraticCurveTo(...lower(-.02, -.013), ...upper(.78, -.015));
    p.quadraticCurveTo(...upper(.42, -.06), ...upper(.09, -.104));
  });
  stroke(c, near ? colors.seam : colors.leather, .009, (p) => {
    p.moveTo(...upper(.25, -.098));
    p.quadraticCurveTo(...upper(.58, -.105), ...upper(.84, -.076));
    p.quadraticCurveTo(...lower(.13, -.076), ...lower(.40, -.068));
    p.moveTo(...upper(.31, .067));
    p.quadraticCurveTo(...upper(.47, .038), ...upper(.59, .057));
  });
  stroke(c, colors.shadow, .018, (p) => {
    p.moveTo(...upper(.82, .069));
    p.quadraticCurveTo(...upper(.93, .013), ...lower(.13, .037));
    p.moveTo(...lower(.35, .068));
    p.quadraticCurveTo(...lower(.41, .016), ...lower(.51, -.007));
    p.moveTo(...lower(.66, -.067));
    p.quadraticCurveTo(...lower(.73, -.028), ...lower(.75, .023));
  });
  fill(c, colors.ink, (p) => {
    p.moveTo(...lower(.81, -.089));
    p.quadraticCurveTo(...lower(.89, -.012), ...lower(.83, .089));
    p.lineTo(...lower(1.03, .087));
    p.quadraticCurveTo(...lower(1.1, .003), ...lower(1, -.089));
  });
}

function drawMitten(c, colors, wrist, angle, near) {
  c.save();
  c.translate(...wrist);
  c.rotate(angle);
  fill(c, near ? colors.deep : colors.shadow, (p) => {
    p.moveTo(-.041, -.056);
    p.quadraticCurveTo(.009, -.077, .057, -.063);
    p.bezierCurveTo(.117, -.054, .141, -.035, .129, .007);
    p.quadraticCurveTo(.113, .042, .066, .032);
    p.quadraticCurveTo(.075, .067, .045, .075);
    p.quadraticCurveTo(.012, .076, -.041, .039);
  });
  stroke(c, colors.leather, .011, (p) => {
    p.moveTo(.021, -.048);
    p.quadraticCurveTo(.064, -.051, .098, -.031);
    p.moveTo(.066, .027);
    p.quadraticCurveTo(.045, .017, .03, .025);
  });
  c.restore();
}

function drawArm(c, colors, shoulder, elbow, wrist, near) {
  const upper = section(shoulder, elbow), lower = section(elbow, wrist);
  const angle = Math.atan2(wrist[1] - elbow[1], wrist[0] - elbow[0]);
  drawMitten(c, colors, wrist, angle, near);
  garment(c, upper, lower, [.074, .102, .075, .069, .056], near ? colors.cloth : colors.shadow);
  fill(c, near ? colors.litCloth : colors.ink, (p) => {
    const top = near ? -1 : 1;
    p.moveTo(...upper(.02, top * .067));
    p.quadraticCurveTo(...upper(.47, top * .102), ...upper(.78, top * .059));
    p.quadraticCurveTo(...lower(.24, top * .068), ...lower(.49, top * .051));
    p.quadraticCurveTo(...lower(.68, top * .041), ...lower(.87, top * .047));
    p.quadraticCurveTo(...lower(.63, top * .012), ...lower(.23, top * .027));
    p.quadraticCurveTo(...upper(.64, top * .018), ...upper(.02, top * .067));
  });
  stroke(c, colors.shadow, .016, (p) => {
    p.moveTo(...upper(.69, .058));
    p.quadraticCurveTo(...upper(.81, .014), ...lower(.14, .027));
    p.moveTo(...lower(.57, .049));
    p.quadraticCurveTo(...lower(.64, .006), ...lower(.72, -.014));
  });
  fill(c, colors.leather, (p) => {
    p.moveTo(...lower(.86, -.054));
    p.quadraticCurveTo(...lower(.96, -.009), ...lower(.88, .054));
    p.lineTo(...lower(1.02, .055));
    p.quadraticCurveTo(...lower(1.12, 0), ...lower(1.02, -.054));
  });
}

function drawJacket(c, colors, shoulder, hip, flutter) {
  c.save();
  c.translate(...shoulder);
  c.rotate(Math.atan2(shoulder[0] - hip[0], hip[1] - shoulder[1]));
  const length = Math.hypot(hip[0] - shoulder[0], hip[1] - shoulder[1]);
  c.scale(1, length / .59);
  fill(c, colors.deep, (p) => {
    p.moveTo(-.06, .019);
    p.bezierCurveTo(-.142, -.021, -.241, .022, -.261, .116);
    p.bezierCurveTo(-.316, .171, -.321, .281, -.31, .352);
    p.bezierCurveTo(-.302, .437, -.246, .493, -.141, .458);
    p.bezierCurveTo(-.108, .451, -.102, .434, -.095, .396);
    p.lineTo(-.015, .16);
    p.quadraticCurveTo(.016, .065, -.06, .019);
  });
  fill(c, colors.cloth, (p) => {
    p.moveTo(-.095, .06);
    p.bezierCurveTo(-.177, .006, -.247, .107, -.276, .208);
    p.quadraticCurveTo(-.305, .31, -.268, .382);
    p.bezierCurveTo(-.239, .412, -.221, .368, -.209, .33);
    p.quadraticCurveTo(-.157, .143, -.095, .06);
  });
  stroke(c, colors.leather, .01, (p) => {
    p.moveTo(-.164, .066);
    p.quadraticCurveTo(-.247, .079, -.273, .217);
    p.quadraticCurveTo(-.288, .29, -.274, .326);
    p.moveTo(-.277, .359);
    p.quadraticCurveTo(-.255, .406, -.223, .408);
  });
  fill(c, colors.shadow, (p) => {
    p.moveTo(-.169, .107);
    p.bezierCurveTo(-.222, .074, -.205, .004, -.164, -.013);
    p.quadraticCurveTo(-.099, -.067, -.054, -.129);
    p.quadraticCurveTo(.046, -.145, .115, -.102);
    p.quadraticCurveTo(.15, -.06, .112, .01);
  });
  fill(c, colors.ink, (p) => {
    p.moveTo(-.145, -.042);
    p.bezierCurveTo(-.106, -.087, .045, -.09, .123, -.05);
    p.bezierCurveTo(.209, -.015, .215, .081, .203, .149);
    p.bezierCurveTo(.192, .266, .17, .38, .192, .447);
    p.quadraticCurveTo(.204, .491, .202, .554);
    p.quadraticCurveTo(.234, .596, .213, .626);
    p.bezierCurveTo(.142, .672, -.128, .67 + flutter, -.19, .631 + flutter);
    p.quadraticCurveTo(-.223, .591, -.204, .535);
    p.bezierCurveTo(-.19, .444, -.17, .364, -.183, .301);
    p.bezierCurveTo(-.2, .2, -.177, .126, -.177, .082);
    p.quadraticCurveTo(-.186, .008, -.145, -.042);
  });
  fill(c, colors.litCloth, (p) => {
    p.moveTo(-.104, -.035);
    p.bezierCurveTo(-.039, -.078, .076, -.071, .139, -.028);
    p.bezierCurveTo(.191, .009, .187, .094, .166, .148);
    p.quadraticCurveTo(.125, .173, .11, .246);
    p.quadraticCurveTo(.065, .171, .092, .066);
    p.quadraticCurveTo(.031, -.015, -.104, -.035);
  });
  fill(c, colors.cloth, (p) => {
    p.moveTo(.141, .184);
    p.bezierCurveTo(.086, .299, .059, .342, .09, .42);
    p.quadraticCurveTo(.134, .473, .138, .544);
    p.quadraticCurveTo(.179, .559, .19, .52);
    p.bezierCurveTo(.133, .355, .18, .299, .141, .184);
  });
  stroke(c, colors.deep, .032, (p) => {
    p.moveTo(-.082, .001);
    p.bezierCurveTo(-.125, .099, -.13, .213, -.095, .286);
    p.quadraticCurveTo(-.082, .31, -.071, .354);
  });
  stroke(c, colors.seam, .009, (p) => {
    p.moveTo(-.093, .009);
    p.quadraticCurveTo(-.142, .146, -.101, .264);
    p.moveTo(.152, .272);
    p.quadraticCurveTo(.133, .404, .165, .535);
    p.moveTo(.024, .386);
    p.quadraticCurveTo(-.013, .429, -.023, .482);
  });
  stroke(c, colors.rim, .011, (p) => {
    p.moveTo(.164, .4);
    p.lineTo(.169, .422);
    p.moveTo(.022, .39);
    p.lineTo(.01, .409);
  });
  stroke(c, colors.shadow, .021, (p) => {
    p.moveTo(-.166, .343);
    p.quadraticCurveTo(-.125, .384, -.075, .397);
    p.moveTo(.174, .48);
    p.quadraticCurveTo(.124, .507, .076, .481);
    p.moveTo(-.177, .514);
    p.quadraticCurveTo(-.098, .524, -.044, .55);
    p.moveTo(-.149, .613 + flutter);
    p.quadraticCurveTo(.061, .646, .179, .607);
  });
  c.restore();
}

function drawHelmet(c, colors, head, angle) {
  c.save();
  c.translate(...head);
  c.rotate(angle);
  fill(c, colors.deep, (p) => {
    p.moveTo(-.092, -.024);
    p.quadraticCurveTo(.015, -.11, .169, -.036);
    p.quadraticCurveTo(.191, .011, .168, .046);
    p.bezierCurveTo(.163, .072, .157, .118, .113, .137);
    p.quadraticCurveTo(.037, .165, .011, .114);
    p.lineTo(-.044, .196);
    p.quadraticCurveTo(-.098, .197, -.133, .141);
    p.lineTo(-.095, .034);
  });
  fill(c, colors.ink, (p) => {
    p.moveTo(-.172, .018);
    p.bezierCurveTo(-.193, -.05, -.172, -.139, -.106, -.174);
    p.bezierCurveTo(-.036, -.221, .067, -.21, .123, -.174);
    p.quadraticCurveTo(.167, -.142, .172, -.111);
    p.quadraticCurveTo(.193, -.096, .206, -.082);
    p.quadraticCurveTo(.211, -.067, .188, -.063);
    p.lineTo(.103, -.077);
    p.quadraticCurveTo(.055, -.064, .046, -.014);
    p.quadraticCurveTo(.032, .04, -.006, .066);
    p.bezierCurveTo(-.061, .087, -.149, .077, -.172, .018);
  });
  fill(c, colors.litCloth, (p) => {
    p.moveTo(-.144, -.11);
    p.bezierCurveTo(-.106, -.206, .041, -.218, .124, -.162);
    p.quadraticCurveTo(.148, -.146, .153, -.133);
    p.bezierCurveTo(.04, -.183, -.015, -.161, -.063, -.151);
    p.quadraticCurveTo(-.116, -.141, -.144, -.11);
  });
  stroke(c, colors.leather, .028, (p) => {
    p.moveTo(-.15, .007);
    p.quadraticCurveTo(-.089, .017, .005, -.025);
  });
  fill(c, colors.deep, (p) => {
    p.moveTo(-.014, -.061);
    p.bezierCurveTo(.029, -.101, .122, -.104, .177, -.08);
    p.quadraticCurveTo(.205, -.067, .198, -.023);
    p.quadraticCurveTo(.187, .014, .156, .008);
    p.quadraticCurveTo(.144, -.003, .129, .008);
    p.bezierCurveTo(.085, .036, .026, .038, -.004, .02);
    p.quadraticCurveTo(-.029, -.003, -.014, -.061);
  });
  fill(c, colors.rim, (p) => {
    p.moveTo(.001, -.051);
    p.bezierCurveTo(.052, -.081, .156, -.087, .183, -.055);
    p.quadraticCurveTo(.19, -.019, .164, -.012);
    p.quadraticCurveTo(.143, -.029, .12, -.008);
    p.bezierCurveTo(.09, .01, .028, .023, .008, .011);
    p.quadraticCurveTo(-.012, -.002, .001, -.051);
  });
  stroke(c, colors.visor, .009, (p) => {
    p.moveTo(.016, -.051);
    p.quadraticCurveTo(.081, -.079, .147, -.066);
  });
  stroke(c, colors.leather, .009, (p) => {
    p.moveTo(.098, .046);
    p.quadraticCurveTo(.115, .059, .151, .055);
    p.moveTo(.088, .074);
    p.quadraticCurveTo(.115, .088, .141, .081);
    p.moveTo(-.087, -.123);
    p.lineTo(-.035, -.143);
  });
  c.restore();
}

export function drawSnowboarder(c, {
  crouch = 0, lean = 0, air = false, speed = 0, clock = 0,
  charge = 0, grab = 0, impact = 0, ink = '#21191f', light = [229, 162, 122], boardGeometry,
}) {
  const colors = riderColors(ink, light);
  const tilt = riderClamp(lean, -1, 1);
  const tuck = riderClamp(grab, 0, 1) * Number(air);
  const flex = riderClamp(Math.max(crouch + charge * .22 + impact * .3 + tuck * .28, tuck * .91), 0, 1);
  const wind = riderClamp(Math.abs(speed) / 15, 0, 1);
  const sway = Math.sin(clock * 4.5) * (.01 + wind * .012);
  const flutter = Math.sin(clock * 13) * wind * .014;
  const hip = [-.09 + tilt * .15 - tuck * .045, -.985 + flex * .31];
  const shoulder = [hip[0] + .19 + tilt * .17 + flex * .115 + tuck * .24,
    hip[1] - .605 + flex * .125 + tuck * .17];
  const head = [shoulder[0] + .062 + flex * .064, shoulder[1] - .21 + flex * .033];
  const boardTop = boardGeometry.baseCenterY - boardGeometry.thickness / 2;
  const backAnkle = [-.335, boardTop - .185], frontAnkle = [.319, boardTop - .18];
  const backHip = [hip[0] - .1, hip[1] + .02], frontHip = [hip[0] + .098, hip[1] + .012];
  const backKnee = bendJoint(backHip, backAnkle, .409, .385, -1);
  const frontKnee = bendJoint(frontHip, frontAnkle, .443, .407, -1);
  const backShoulder = [shoulder[0] - .098, shoulder[1] + .066];
  const frontShoulder = [shoulder[0] + .072, shoulder[1] + .061];
  const backWrist = [backShoulder[0] - .49 - wind * .08, backShoulder[1] + .285 + tilt * .12 + sway - Number(air) * .13];
  const frontWrist = [riderMix(frontShoulder[0] + .5, boardGeometry.baseHalfLength - .065, tuck),
    riderMix(frontShoulder[1] + .31 - tilt * .12 - sway - Number(air) * .095, boardTop - .12, tuck)];
  const backElbow = bendJoint(backShoulder, backWrist, .34, .315, -1);
  const frontElbow = bendJoint(frontShoulder, frontWrist, .355, .332, riderMix(1, .48, tuck));

  c.save();
  c.lineCap = 'round';
  c.lineJoin = 'round';
  drawBoard(c, colors, boardGeometry);
  drawBoot(c, colors, backAnkle[0], boardTop, -1, false);
  drawLeg(c, colors, backHip, backKnee, backAnkle, false);
  drawBoot(c, colors, frontAnkle[0], boardTop, 1, true);
  drawLeg(c, colors, frontHip, frontKnee, frontAnkle, true);
  drawArm(c, colors, backShoulder, backElbow, backWrist, false);
  drawJacket(c, colors, shoulder, hip, flutter);
  drawArm(c, colors, frontShoulder, frontElbow, frontWrist, true);
  drawHelmet(c, colors, head, .06 + tilt * .09 + flex * .16);
  c.restore();
}
