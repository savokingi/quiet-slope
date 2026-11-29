import { BOARD_GEOMETRY } from './physics.js';

const sceneMix = (a, b, t) => a + (b - a) * t;
const sceneClamp = (value, min, max) => Math.max(min, Math.min(max, value));
const sceneEase = (rate, dt) => 1 - Math.exp(-rate * dt);
const sceneRandom = (seed) => { const v = Math.sin(seed * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v); };
const SCENE_PALETTES = {
  day: {
    sky: ['#71c5d9', '#b7e5e7', '#e4f1e4'],
    forest: ['#8db7bd', '#649aab', '#39758d', '#22586e', '#164357'],
    ground: ['#082a3b', '#123a48'], rider: '#061f2e', mist: [185, 225, 225], light: [220, 245, 222], ink: '#11394a', sun: .22,
  },
  sunset: {
    sky: ['#ff9b30', '#ffb52e', '#ffd849'],
    forest: ['#df904a', '#c16b3e', '#a34c37', '#793c35', '#593035'],
    ground: ['#251921', '#49321e'], rider: '#21191f', mist: [255, 160, 45], light: [255, 219, 26], ink: '#fff2d5', sun: 1,
  },
  night: {
    sky: ['#10243c', '#2b4562', '#667e95'],
    forest: ['#64788d', '#4d6580', '#354f6d', '#263d58', '#1c3048'],
    ground: ['#0a1b2d', '#142b3d'], rider: '#081625', mist: [104, 139, 166], light: [147, 187, 214], ink: '#e3edf8', sun: .25,
  },
};
function sceneRgb(color) { return [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16)); }
function sceneColor(a, b, t) { const x = sceneRgb(a), y = sceneRgb(b); return `rgb(${x.map((v, i) => Math.round(sceneMix(v, y[i], t))).join(',')})`; }
function sceneRgba(rgb, alpha) { return `rgba(${rgb.map(Math.round).join(',')},${alpha})`; }

export class SnowScene {
  constructor(context, { Path2D: Path = globalThis.Path2D, reducedMotion = false, createCanvas } = {}) {
    this.ctx = context; this.Path = Path; this.reducedMotion = reducedMotion;
    this.paths = new Map(); this.rasters = new Map(); this.particles = []; this.traces = [];
    this.makeCanvas = createCanvas || ((w,h)=>{if(typeof OffscreenCanvas!=='undefined')return new OffscreenCanvas(w,h);const cv=document.createElement('canvas');cv.width=w;cv.height=h;return cv;});
    this.reset();
  }

  reset() {
    this.ready = false;
    this.poseLean = 0; this.poseCrouch = .22; this.landing = 0;
    this.particles.length = 0; this.traces.length = 0;
  }

  resize(width, height, dpr = 1) {
    this.width = width; this.height = height; this.dpr = dpr;
    this.scale = sceneClamp(height * .091, 47, 67);
    if (width < height) this.scale = Math.min(this.scale, 62);
    this.ready = false;
  }

  palette(value) {
    const cycle = ((value % 3) + 3) % 3, i = Math.floor(cycle), t0 = cycle - i;
    const t = t0 * t0 * (3 - 2 * t0), names = ['day', 'sunset', 'night'];
    const a = SCENE_PALETTES[names[i]], b = SCENE_PALETTES[names[(i + 1) % 3]];
    return {
      sky: a.sky.map((c, n) => sceneColor(c, b.sky[n], t)),
      forest: a.forest.map((c, n) => sceneColor(c, b.forest[n], t)),
      ground: a.ground.map((c, n) => sceneColor(c, b.ground[n], t)),
      rider: sceneColor(a.rider, b.rider, t), ink: sceneColor(a.ink, b.ink, t),
      mist: a.mist.map((v, n) => sceneMix(v, b.mist[n], t)),
      light: a.light.map((v, n) => sceneMix(v, b.light[n], t)), sun: sceneMix(a.sun, b.sun, t),
      night: i === 2 ? 1 - t : i === 1 ? t : 0,
    };
  }

  onEvent(event, physics) {
    if (event.type === 'jump') this.burst(physics.p, 15, .6);
    if (event.type === 'land') { this.burst(physics.p, 25, 1); this.landing = .65; }
    if (event.type === 'crash') this.burst(physics.p, 38, 1.2);
  }

  camera(dt, physics, state) {
    const p = physics.p, w = this.width, h = this.height, s = this.scale;
    const focusX = p.x;
    const surface = physics.terrain(focusX), ahead = physics.terrain(focusX + 3);
    const airborneLift = p.grounded ? 0 : sceneClamp(p.y - surface.y, -2.6, 0) * .15;
    const focusY = surface.y + airborneLift + sceneClamp(ahead.y - surface.y, -.8, .8) * .18;
    const anchor = state === 'menu' ? .53 : w < h ? .37 : .34;
    const screenGround = state === 'menu' ? .78 : w < h ? .69 : .73;
    const targetX = focusX - w * anchor / s, targetY = focusY - h * screenGround / s;
    if (!this.ready) { this.x = targetX; this.y = targetY; this.ready = true; }
    else { this.x = sceneMix(this.x, targetX, sceneEase(8, dt)); this.y = sceneMix(this.y, targetY, sceneEase(3.2, dt)); }
    this.elevation = (this.y + h * screenGround / s) - focusX * (physics.grade ?? .12);
  }

  sx(x) { return (x - this.x) * this.scale; }
  sy(y) { return (y - this.y) * this.scale; }

  draw({ physics, state, dt, clock, skyValue = 1, control = {}, route = 'forest' }) {
    const c = this.ctx, p = physics.p, running = state === 'playing';
    this.camera(dt, physics, state);
    this.poseLean = sceneMix(this.poseLean, running ? control.lean || 0 : 0, sceneEase(8, dt));
    const crouch = .22 + .72 * Math.max(p.crouch || 0, this.landing);
    this.poseCrouch = sceneMix(this.poseCrouch, crouch, sceneEase(12, dt)); this.landing *= Math.exp(-8 * dt);
    this.updateParticles(dt, running);
    if (running && p.grounded) {
      if (sceneRandom(Math.floor(clock * 1000)) < dt * (control.brake ? 80 : 38)) this.burst(p, control.brake ? 3 : 1, control.brake ? 1 : .4);
      const last = this.traces.at(-1); if (!last || p.x - last.x > .12) this.traces.push({x: p.x, y: physics.terrain(p.x).y, life: 3});
    }
    if (running) for (const t of this.traces) t.life -= dt;
    while (this.traces.length && this.traces[0].life <= 0) this.traces.shift();
    const palette = this.palette(skyValue);
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.drawSky(palette, clock);
    this.drawWoodland(palette, route);
    this.drawGround(palette, physics);
    this.drawLight(palette, .12);
    this.drawSnow(palette);
    this.drawRider(palette, p.x, p.y, p.angle, this.poseCrouch, this.poseLean, !p.grounded, clock);
    this.drawWeather(palette, clock, physics.time, state);
    return { riderHeight: Math.round((2.085 - .4 * this.poseCrouch) * this.scale), ink: palette.ink, night: palette.night, offsets: [.025,.075,.18,.37,.7].map(speed => (this.x * this.scale * speed).toFixed(1)) };
  }

  drawSky(palette, clock) {
    const c = this.ctx, w = this.width, h = this.height;
    const sky = c.createLinearGradient(0, 0, w * .15, h);
    sky.addColorStop(0, palette.sky[0]); sky.addColorStop(.5, palette.sky[1]); sky.addColorStop(1, palette.sky[2]);
    c.fillStyle = sky; c.fillRect(0, 0, w, h);
    if (palette.night > .02) {
      c.fillStyle = '#e8f1f7';
      for (let i = 0; i < 65; i++) { c.globalAlpha = palette.night * (.25 + sceneRandom(i + 15) * .55); const size = .55 + sceneRandom(i + 77); c.fillRect(sceneRandom(i + 71) * w, sceneRandom(i + 18) * h * .6, size, size); }
      c.globalAlpha = 1;
    }
    const glow = c.createRadialGradient(w * .8, h * .5, 0, w * .8, h * .5, Math.max(w * .6, h));
    glow.addColorStop(0, sceneRgba(palette.light, .88 * palette.sun));
    glow.addColorStop(.32, sceneRgba(palette.light, .31 * palette.sun)); glow.addColorStop(1, sceneRgba(palette.light, 0));
    c.fillStyle = glow; c.fillRect(0, 0, w, h);
  }

  ridge(x, id, route) {
    const k = [17, 41, 73, 103, 151][id], factor = route === 'pass' ? 1.2 : 1;
    return factor * (Math.sin(x * .0043 + k) * (32 + id * 5) + Math.sin(x * .011 + k * 2) * (13 + id * 2) + Math.sin(x * .026 + k) * 5);
  }

  pine(path, x, y, h, seed, detail) {
    const lean = (sceneRandom(seed + 1) - .5) * h * .055;
    const trunk = Math.max(.65, h * (h > 1000 ? .0065 : .014));
    path.moveTo(x - trunk, y); path.lineTo(x + lean - trunk * .15, y - h); path.lineTo(x + lean + trunk * .15, y - h); path.lineTo(x + trunk, y); path.closePath();
    if(h>1000)return;
    if (detail) {
      const tiers = 14, step = h * .062;
      // A narrow crown connects separate boughs, leaving light between their tips.
      path.moveTo(x+lean,y-h);
      for(let k=1;k<=12;k++){const t=k/12*.91,yy=y-h+h*t;path.lineTo(x+lean*(1-t)+h*.045*Math.pow(t,.8),yy);}
      for(let k=12;k>=1;k--){const t=k/12*.91,yy=y-h+h*t;path.lineTo(x+lean*(1-t)-h*.045*Math.pow(t,.8),yy);}
      path.closePath();
      for(let i=1;i<=tiers;i++){
        const t=.025+i/tiers*.86,yy=y-h+h*t,cx=x+lean*(1-t);
        for(const side of [-1,1]){
          const reach=h*(.19+sceneRandom(seed+7)*.055)*Math.pow(t,.82)*(.76+sceneRandom(seed+i*13+side)*.32);
          const by=yy+(sceneRandom(seed+i*11+side)-.5)*step*.45;
          path.moveTo(cx,by-step*.48);
          path.quadraticCurveTo(cx+side*reach*.52,by-step*.08,cx+side*reach,by-step*.3);
          path.lineTo(cx+side*reach,by+step*.03);
          for(let j=0;j<=11;j++){
            const f=1-j/11,px=cx+side*reach*f;
            const needle=step*(.22+sceneRandom(seed+i*29+j*7+side)*.38)*(1-f*.45);
            path.lineTo(px+side*step*.05,by+step*.1+needle);
            path.lineTo(px-side*reach*.035,by+step*.04);
          }
          path.lineTo(cx,by+step*.27);path.closePath();
        }
      }
      return;
    }
    const tiers=detail?17:10,crownEnd=h>1000?.43:.9;
    const outline=side=>{
      const points=[];
      for(let i=1;i<=tiers;i++){
        const t=.035+i/tiers*crownEnd,yy=y-h+h*t;
        const span=h*(.18+sceneRandom(seed+7)*.045)*Math.pow(t,.8)*(.78+sceneRandom(seed+i*19+side)*.32);
        const cx=x+lean*(1-t),step=h*crownEnd/tiers,fringe=Math.min(4,step*.22);
        points.push([cx+side*span*.38,yy-step*.18],[cx+side*span,yy+step*.23]);
        for(let n=0;n<(detail?4:2);n++){
          const f=1-n*.12;
          points.push([cx+side*span*f,yy+step*.25+fringe*(.7+sceneRandom(seed+i*17+n))],[cx+side*span*(f-.07),yy+step*.25]);
        }
        points.push([cx+side*span*.42,yy+step*.5]);
      }
      return points;
    };
    path.moveTo(x+lean,y-h);
    for(const [px,py]of outline(1))path.lineTo(px,py);
    path.lineTo(x,y-h+h*(crownEnd+.05));
    for(const [px,py]of outline(-1).reverse())path.lineTo(px,py);
    path.closePath();
  }

  forestPath(tile, id, route) {
    const key = `${route}:${id}:${tile}`; if (this.paths.has(key)) return this.paths.get(key);
    const path = new this.Path(), start = tile * 1024;
    const config = [
      {space:5,min:6,max:23}, {space:10,min:18,max:65}, {space:25,min:55,max:160},
      {space:85,min:130,max:390}, {space:290,min:1800,max:2600},
    ][id];
    path.moveTo(-3, 850);
    for (let x = -3; x <= 1029; x += 5) path.lineTo(x, this.ridge(start + x, id, route));
    path.lineTo(1029, 850); path.closePath();
    const first = Math.floor((start - 220) / config.space), last = Math.ceil((start + 1244) / config.space);
    for (let i = first; i <= last; i++) {
      const seed = i * 17 + id * 197;
      if (id === 4 && sceneRandom(seed) < .32) continue;
      const wx = i * config.space + sceneRandom(seed + 31) * config.space * .85;
      const h = (config.min + sceneRandom(seed + 55) * (config.max - config.min)) * (route === 'pass' ? .76 : 1);
      const y = this.ridge(wx, id, route);
      this.pine(path, wx - start, y, h, seed, id > 1);
      if (id === 4) {
        // Uneven bark and broken low branches keep nearby trunks from looking like poles.
        const tw = h * .0065, trunkLean = (sceneRandom(seed + 1) - .5) * h * .055;
        for (let k = 1; k < 10; k++) {
          const yy = y - h * k / 12, side = k % 2 ? 1 : -1, tx = wx - start + trunkLean * k / 12;
          path.moveTo(tx, yy); path.lineTo(tx + side * tw * (2 + sceneRandom(seed + k) * 2), yy - tw * .3);
          path.lineTo(tx + side * tw * 2, yy + tw * .3); path.lineTo(tx, yy + tw * .55); path.closePath();
        }
      }
    }
    this.paths.set(key, path); if (this.paths.size > 28) this.paths.delete(this.paths.keys().next().value);
    return path;
  }

  drawWoodland(palette, route) {
    const c = this.ctx, w = this.width, h = this.height, vertical = h / 720;
    const base = [.49,.59,.73,.94,1.13], speed = [.025,.075,.18,.37,.7];
    for (let id = 0; id < 5; id++) {
      const offset = this.x * this.scale * speed[id], first = Math.floor(offset / 1024), last = Math.floor((offset + w) / 1024);
      const elevation = this.elevation * this.scale * speed[id] * .8;
      c.fillStyle = palette.forest[id];
      for (let tile = first; tile <= last; tile++) {
        const raster=this.forestRaster(tile,id,route,palette.forest[id]);
        c.drawImage(raster.canvas,tile*1024-offset-2,h*base[id]-elevation-raster.top*vertical,1028,raster.height*vertical);
      }
      if (id < 4) {
        const haze = c.createLinearGradient(0, h * .3, 0, h * .95);
        haze.addColorStop(0, sceneRgba(palette.mist, 0)); haze.addColorStop(.6, sceneRgba(palette.mist, .045 + id * .008)); haze.addColorStop(1, sceneRgba(palette.mist, .09));
        c.fillStyle = haze; c.fillRect(0, 0, w, h);
      }
    }
    this.drawLight(palette, .22);
  }

  forestRaster(tile,id,route,color){
    const key=`${route}:${id}:${tile}`;let value=this.rasters.get(key);
    if(!value){
      const top=[170,240,350,540,1100][id],bottom=150,height=top+bottom;
      const mask=this.makeCanvas(1028,height),mc=mask.getContext('2d');mc.translate(2,top);mc.fillStyle='#000';mc.fill(this.forestPath(tile,id,route));
      value={mask,canvas:this.makeCanvas(1028,height),top,height,color:null};this.rasters.set(key,value);
      if(this.rasters.size>18)this.rasters.delete(this.rasters.keys().next().value);
    }
    if(value.color!==color){const tc=value.canvas.getContext('2d');tc.clearRect(0,0,1028,value.height);tc.globalCompositeOperation='source-over';tc.drawImage(value.mask,0,0);tc.globalCompositeOperation='source-in';tc.fillStyle=color;tc.fillRect(0,0,1028,value.height);tc.globalCompositeOperation='source-over';value.color=color;}
    return value;
  }

  drawLight(palette, strength) {
    const c = this.ctx, w = this.width, h = this.height;
    const halo = c.createRadialGradient(w * .83, h * .57, h * .04, w * .83, h * .57, Math.max(w * .65, h * .8));
    halo.addColorStop(0, sceneRgba(palette.light, strength * palette.sun)); halo.addColorStop(.45, sceneRgba(palette.light, strength * .45 * palette.sun)); halo.addColorStop(1, sceneRgba(palette.light, 0));
    c.fillStyle = halo; c.fillRect(0, 0, w, h);
  }

  drawGround(palette, physics) {
    const c = this.ctx, w = this.width, h = this.height, path = new this.Path();
    path.moveTo(-5, h + 5);
    for (let px = -5; px <= w + 7; px += 4) path.lineTo(px, this.sy(physics.terrain(this.x + px / this.scale).y));
    path.lineTo(w + 7, h + 5); path.closePath();
    const fill = c.createLinearGradient(0, 0, w, 0); fill.addColorStop(0, palette.ground[0]); fill.addColorStop(1, palette.ground[1]); c.fillStyle = fill; c.fill(path);
    c.strokeStyle = palette.sky[2]; c.globalAlpha = .23; c.lineWidth = 1;
    c.beginPath(); for (let px = -5; px <= w + 7; px += 4) { const y = this.sy(physics.terrain(this.x + px / this.scale).y); if (px === -5) c.moveTo(px, y); else c.lineTo(px, y); } c.stroke(); c.globalAlpha = 1;
    c.strokeStyle = palette.ground[0]; c.lineWidth = 1;
    const first = Math.floor(this.x * this.scale / 3);
    c.beginPath();
    for (let i = first; i < first + w / 3 + 3; i++) {
      const x = i * 3 / this.scale, px = this.sx(x), yy = this.sy(physics.terrain(x).y), h0 = 1 + sceneRandom(i + 31) * 3;
      c.moveTo(px - 1, yy + 1); c.lineTo(px + .2, yy - h0); c.lineTo(px + 1.7, yy + 1);
    }
    c.stroke();
    c.strokeStyle = palette.sky[2]; c.lineWidth = 1; c.lineCap = 'round';
    for (let i = 1; i < this.traces.length; i++) { const a = this.traces[i - 1], b = this.traces[i]; if (b.x - a.x > .4) continue; c.globalAlpha = Math.min(.15, a.life * .05); c.beginPath(); c.moveTo(this.sx(a.x), this.sy(a.y) + 1); c.lineTo(this.sx(b.x), this.sy(b.y) + 1); c.stroke(); }
    c.globalAlpha = 1;
  }

  drawBoard() {
    const c = this.ctx, g = BOARD_GEOMETRY;
    c.lineWidth = g.thickness; c.lineCap = 'round'; c.beginPath();
    c.moveTo(-g.tipCenterX, g.tipCenterY); c.quadraticCurveTo(-g.tipControlX, g.baseCenterY, -g.baseHalfLength, g.baseCenterY);
    c.lineTo(g.baseHalfLength, g.baseCenterY); c.quadraticCurveTo(g.tipControlX, g.baseCenterY, g.tipCenterX, g.tipCenterY); c.stroke();
  }

  limb(points, thickness) { const c = this.ctx; c.lineWidth = thickness; c.beginPath(); points.forEach(([x,y],i) => i ? c.lineTo(x,y) : c.moveTo(x,y)); c.stroke(); }

  drawRider(palette, x, y, angle, crouch, lean, air, clock) {
    const c = this.ctx, q = sceneClamp(crouch, .15, 1);
    const hip = [-.08 + lean * .14, -.97 + q * .29];
    const shoulder = [hip[0] + .23 + lean * .21, hip[1] - .64 + q * .11];
    const head = [shoulder[0] + .075, shoulder[1] - .27];
    const sway = air ? 0 : Math.sin(clock * 4) * .012;
    c.save(); c.translate(this.sx(x), this.sy(y)); c.rotate(angle); c.scale(this.scale, this.scale);
    c.fillStyle = palette.rider; c.strokeStyle = palette.rider; c.lineCap = 'round'; c.lineJoin = 'round';
    this.limb([[hip[0]-.08,hip[1]],[-.12+q*.08,-.51+q*.13],[-.32,-.12]], .19);
    this.limb([[hip[0]+.09,hip[1]],[.37+q*.09,-.52+q*.15],[.31,-.12]], .205);
    c.beginPath(); c.roundRect(-.47,-.19,.28,.15,.045); c.roundRect(.19,-.18,.30,.15,.045); c.fill();
    c.beginPath(); c.ellipse(shoulder[0]-.19,shoulder[1]+.25,.175,.28,-.22,0,Math.PI*2); c.fill();
    c.beginPath(); c.moveTo(shoulder[0]-.12,shoulder[1]-.08);
    c.bezierCurveTo(shoulder[0]-.25,shoulder[1]+.06,hip[0]-.25,hip[1]-.08,hip[0]-.20,hip[1]+.04);
    c.quadraticCurveTo(hip[0]+.04,hip[1]+.11,hip[0]+.21,hip[1]+.03); c.lineTo(shoulder[0]+.22,shoulder[1]+.13);
    c.quadraticCurveTo(shoulder[0]+.2,shoulder[1]-.13,shoulder[0]-.12,shoulder[1]-.08); c.fill();
    const backHand = [shoulder[0]-.50, shoulder[1]+.29-lean*.16 + Number(air)*.12+sway];
    const frontHand = [shoulder[0]+.49, shoulder[1]+.33+lean*.19 + Number(air)*.12-sway];
    this.limb([[shoulder[0]-.08,shoulder[1]+.07],[shoulder[0]-.31,shoulder[1]+.25],backHand], .13);
    this.limb([[shoulder[0]+.13,shoulder[1]+.06],[shoulder[0]+.36,shoulder[1]+.25],frontHand], .14);
    for (const hand of [backHand,frontHand]) { c.beginPath(); c.ellipse(hand[0],hand[1],.085,.065,.2,0,Math.PI*2); c.fill(); }
    this.limb([[head[0]-.04,head[1]+.12],[shoulder[0]+.02,shoulder[1]+.02]], .15);
    c.beginPath(); c.ellipse(head[0],head[1],.18,.205,-.17,0,Math.PI*2); c.fill();
    c.beginPath(); c.moveTo(head[0]-.17,head[1]-.02); c.quadraticCurveTo(head[0]-.11,head[1]-.28,head[0]+.13,head[1]-.17);
    c.lineTo(head[0]+.25,head[1]-.07); c.lineTo(head[0]+.16,head[1]-.01); c.lineTo(head[0]+.20,head[1]+.06); c.lineTo(head[0]+.1,head[1]+.14); c.closePath(); c.fill();
    this.drawBoard(); c.restore();
  }

  burst(player, count, power) {
    for (let i = 0; i < count; i++) this.particles.push({x:player.x+(Math.random()-.5)*.5,y:player.y+.04,vx:player.vx*.13-(.5+Math.random()*2)*power,vy:-(.3+Math.random()*2.5)*power,life:.3+Math.random()*.5,r:.014+Math.random()*.034});
    if (this.particles.length > 180) this.particles.splice(0, this.particles.length - 180);
  }
  updateParticles(dt, active) { for (const p of this.particles) if (active) { p.x+=p.vx*dt;p.y+=p.vy*dt;p.vy+=7*dt;p.life-=dt; } this.particles = this.particles.filter(p=>p.life>0); }
  drawSnow(palette) { const c=this.ctx;c.fillStyle=palette.sky[2];for(const p of this.particles){c.globalAlpha=Math.min(.4,p.life*.6);c.beginPath();c.arc(this.sx(p.x),this.sy(p.y),p.r*this.scale,0,Math.PI*2);c.fill();}c.globalAlpha=1; }
  drawWeather(palette, clock, time, state) {
    const amount = state === 'menu' ? .12 : Math.max(.12,Math.sin(time/35-.5)); if(this.reducedMotion)return;
    const c=this.ctx;c.fillStyle=palette.sky[2];
    for(let i=0;i<28;i++){const depth=.4+sceneRandom(i+19)*.6,x=((sceneRandom(i+70)*this.width-clock*9*depth)%(this.width+20)+this.width+20)%(this.width+20)-10,y=(sceneRandom(i+91)*this.height+clock*12*depth)%(this.height+10);c.globalAlpha=amount*depth*.3;c.fillRect(x,y,depth*1.6,depth*1.6);}c.globalAlpha=1;
  }
}
