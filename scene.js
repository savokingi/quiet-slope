import { drawSnowSurface } from './snow-renderer.js';
import { BOARD_GEOMETRY } from './physics.js';
import { drawSnowboarder, drawCrashSnowboarder } from './rider.js';
import { drawCourseObstacles } from './obstacles.js';
import { makeRiderPose } from './rider-pose.js';

const sceneMix = (a, b, t) => a + (b - a) * t;
const sceneClamp = (value, min, max) => Math.max(min, Math.min(max, value));
const sceneEase = (rate, dt) => 1 - Math.exp(-rate * dt);
const sceneRandom = (seed) => { const v = Math.sin(seed * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v); };
const FOREST_TILE_SIZE=1024;
const FOREST_TILE_PADDING=2;
const FOREST_RASTER_PIXEL_BUDGET=6*1024*1024;
const FOREST_SOLID_DEPTH=148;
const FOREST_RASTER_TOPS = [170, 240, 350, 540];
const FOREST_BASELINES = [.49, .59, .73, .94, 1.13];
const FOREST_SPEEDS = [.025, .075, .18, .37, .7];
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

function clipPolygonEdge(points, axis, edge, side) {
  const inside = point => (point[axis] - edge) * side >= 0;
  if (points.every(inside)) return points;
  const clipped = [];
  let start = points.at(-1);
  for (const end of points) {
    const endInside = inside(end);
    if (inside(start) !== endInside) {
      const t = (edge - start[axis]) / (end[axis] - start[axis]);
      const intersection = [sceneMix(start[0], end[0], t), sceneMix(start[1], end[1], t)];
      intersection[axis] = edge;
      clipped.push(intersection);
    }
    if (endInside) clipped.push(end);
    start = end;
  }
  return clipped;
}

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
    this._traceBreak=true;
    this._snowEmission=0;this._snowSeed=0;
    this.shake=0;this.crashFlash=0;
  }

  resize(width, height, dpr = 1) {
    const geometryChanged=width!==this.width||height!==this.height;
    this.width = width; this.height = height; this.dpr = dpr;
    this.scale = sceneClamp(height * .091, 47, 67);
    if (width < height) this.scale = Math.min(this.scale, 62);
    if(geometryChanged)this.ready = false;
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
    if(event.type==='jump'||event.type==='takeoff')this._traceBreak=true;
    const fluff=1+(physics.p.snow?.weights.powder||0);
    if (event.type === 'jump') this.burst(physics.p, 12*fluff, .6,physics);
    if (event.type === 'grind-start') this.burst(physics.p,5,.35,physics);
    if (event.type === 'land') { this.burst(physics.p, 22*fluff, 1,physics); this.landing = .65; this._traceBreak=true; }
    if (event.type === 'crash'&&!['edge-catch','tail-catch','powder-catch'].includes(event.cause)) this.burst(physics.p, 32*fluff, 1.2,physics);
    if(event.type==='edge-catch'){
      this.burstAt(event.x,event.y,24*fluff,.8,physics.crashMotion?.board.vx||0);
      if(!this.reducedMotion)this.shake=Math.max(this.shake,3);
    }
    if(event.type==='body-impact'||event.type==='board-impact'){
      const power=sceneClamp(event.impact/6,.3,1.4);
      this.burstAt(event.x,event.y,event.type==='body-impact'?16*power:5*power,power,0);
      if(!this.reducedMotion&&event.type==='body-impact'){
        this.shake=Math.max(this.shake,Math.min(7,event.impact*.85));this.crashFlash=Math.max(this.crashFlash,.10);
      }
    }
  }

  camera(dt, physics, state) {
    const p = physics.p, w = this.width, h = this.height, s = this.scale;
    const fall=physics.crashMotion;
    const mass=fall?{...fall.focus,vx:0,vy:0}:physics.massMotion();
    const focusX = mass.x;
    const lookAhead=sceneClamp((Number(mass.vx)||7)*.65,3,8);
    const surface = physics.terrain(focusX), ahead = physics.terrain(focusX + lookAhead);
    const airborneLift = !fall&&(p.grounded||p.onObstacle) ? 0 : Math.max(-h*.13/s,Math.min(0,mass.y+.95-surface.y)*.3);
    const focusY = surface.y + airborneLift + sceneClamp(ahead.y - surface.y, -1.5, 2) * .4;
    const anchor = state === 'menu' ? .53 : fall ? .48 : .30;
    const screenGround = state === 'menu' ? .78 : w < h ? .69 : .73;
    const airborne=Boolean(fall)||!p.grounded&&!p.onObstacle;
    const bounds=fall?fall.bounds:airborne?physics.riderBounds():null;
    const targetX = focusX - w * anchor / s;
    const targetY = Math.min(focusY - h * screenGround / s,bounds?bounds.top-h*.13/s:Infinity);
    if (!this.ready) { this.x = targetX; this.y = targetY; this.ready = true; }
    else { this.x = sceneMix(this.x, targetX, sceneEase(8, dt)); this.y = sceneMix(this.y, targetY, sceneEase(airborne?7:3.2, dt)); }
    if(bounds)this.y=Math.min(this.y,bounds.top-18/s);
    this.elevation = (this.y + h * screenGround / s) - focusX * (physics.grade ?? .12);
  }

  sx(x) { return (x - this.x) * this.scale; }
  sy(y) { return (y - this.y) * this.scale; }

  draw({ physics, state, dt, clock, skyValue = 1, control = {}, route = 'forest',outfit='classic',ghost=null }) {
    const c = this.ctx, p = physics.p, running = state === 'playing';
    this.camera(dt, physics, state);
    const cameraX=this.x,cameraY=this.y;
    if(!this.reducedMotion&&this.shake>.05){
      this.x+=Math.sin(clock*91)*this.shake/this.scale;
      this.y+=Math.cos(clock*73)*this.shake*.6/this.scale;
    }
    this.shake*=Math.exp(-10*dt);this.crashFlash*=Math.exp(-15*dt);
    this.poseLean = sceneMix(this.poseLean, running ? control.lean || 0 : 0, sceneEase(8, dt));
    const crouch = .22 + .72 * Math.max(p.crouch || 0, this.landing);
    this.poseCrouch = sceneMix(this.poseCrouch, crouch, sceneEase(12, dt)); this.landing *= Math.exp(-8 * dt);
    this.updateParticles(dt, running||state==='crashed',physics);
    if (running && p.grounded&&!physics.crashMotion) {
      this.emitSurfaceSnow(dt,physics);
      const last = this.traces.at(-1);
      if (!last || p.x - last.x > .12) {this.traces.push({x:p.x,y:physics.terrain(p.x).y,life:8,kind:p.snow.kind,snowSink:p.snowSink,noseSink:p.noseSink,slip:p.edgeSlip,pressure:sceneClamp(p.pressure/2,0,1),breakBefore:this._traceBreak});this._traceBreak=false;}
    }else if(!p.grounded)this._traceBreak=true;
    if(running&&p.grinding&&sceneRandom(Math.floor(clock*1000)+17)<dt*32)this.burst(p,1,.22,physics);
    if (running) for (const t of this.traces) t.life -= dt;
    while (this.traces.length && this.traces[0].life <= 0) this.traces.shift();
    const palette = this.palette(skyValue);
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const woodland = this.woodlandPlacement();
    this.drawSky(palette, woodland.skyBottom);
    this.drawWoodland(palette, route, woodland);
    this.drawGround(palette, physics);
    this.drawLight(palette, .12);
    if(ghost)this.drawGhost(palette,physics,ghost);
    drawCourseObstacles(c,{items:physics.obstaclesBetween(this.x-5,this.x+this.width/this.scale+5),sx:x=>this.sx(x),sy:y=>this.sy(y),scale:this.scale,palette,physics});
    this.drawSnow(palette);
    this.drawRider(palette, physics, clock,outfit,this.snowOcclusionPatch(physics));
    this.drawWeather(palette, clock, physics.time, state);
    if(!this.reducedMotion&&this.crashFlash>.001){c.fillStyle=`rgba(250,245,226,${this.crashFlash})`;c.fillRect(0,0,this.width,this.height);}
    this.x=cameraX;this.y=cameraY;
    return { riderHeight: Math.round((2.085 - .4 * this.poseCrouch) * this.scale), ink: palette.ink, night: palette.night, offsets: FOREST_SPEEDS.map(speed => (this.x * this.scale * speed).toFixed(1)) };
  }

  drawSky(palette, bottom = this.height) {
    const c = this.ctx, w = this.width, h = this.height;
    if (bottom <= 0) return;
    const sky = c.createLinearGradient(0, 0, w * .15, h);
    sky.addColorStop(0, palette.sky[0]); sky.addColorStop(.5, palette.sky[1]); sky.addColorStop(1, palette.sky[2]);
    c.fillStyle = sky; c.fillRect(0, 0, w, bottom);
    if (palette.night > .02) {
      c.fillStyle = '#e8f1f7';
      for (let i = 0; i < 65; i++) {
        const y = sceneRandom(i + 18) * h * .6;
        if (y >= bottom) continue;
        c.globalAlpha = palette.night * (.25 + sceneRandom(i + 15) * .55);
        const size = .55 + sceneRandom(i + 77);
        c.fillRect(sceneRandom(i + 71) * w, y, size, size);
      }
      c.globalAlpha = 1;
    }
    const radius = Math.max(w * .6, h);
    const glow = c.createRadialGradient(w * .8, h * .5, 0, w * .8, h * .5, radius);
    glow.addColorStop(0, sceneRgba(palette.light, .88 * palette.sun));
    glow.addColorStop(.32, sceneRgba(palette.light, .31 * palette.sun)); glow.addColorStop(1, sceneRgba(palette.light, 0));
    const left = Math.floor(Math.max(0, w * .8 - radius));
    c.fillStyle = glow; c.fillRect(left, 0, w - left, bottom);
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

  forestPath(tile, id, route, span=1) {
    const key = `${route}:${id}:${tile}:${span}`;
    if (this.paths.has(key)) {const path=this.paths.get(key);this.paths.delete(key);this.paths.set(key,path);return path;}
    const path = new this.Path(), start = tile * FOREST_TILE_SIZE, width=span*FOREST_TILE_SIZE;
    const config = [
      {space:5,min:6,max:23}, {space:10,min:18,max:65}, {space:25,min:55,max:160},
      {space:85,min:130,max:390}, {space:290,min:1800,max:2600},
    ][id];
    path.moveTo(-3, 850);
    // Both neighbours interpolate the same world samples at a tile boundary.
    const ridgeFirst=Math.floor((start-3)/5)*5,ridgeLast=Math.ceil((start+width+5)/5)*5;
    for (let x = ridgeFirst; x <= ridgeLast; x += 5) path.lineTo(x-start, this.ridge(x, id, route));
    path.lineTo(width+5, 850); path.closePath();
    const first = Math.floor((start - 220) / config.space), last = Math.ceil((start + width + 220) / config.space);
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

  woodlandPlacement() {
    const h = this.height, vertical = h / 720;
    const layers = [];
    let bottom = h;
    for (let id = FOREST_SPEEDS.length - 1; id >= 0; id--) {
      const speed = FOREST_SPEEDS[id];
      const baseline = h * FOREST_BASELINES[id] - this.elevation * this.scale * speed * .8;
      const solidFrom = Math.max(0, baseline + FOREST_SOLID_DEPTH * vertical);
      layers[id] = { baseline, solidFrom, bottom };
      // Round past the antialiased edge before dropping anything it covers.
      bottom = Math.min(bottom, Math.ceil(solidFrom) + 1);
    }
    return { layers, skyBottom: bottom };
  }

  drawWoodland(palette, route, placement = this.woodlandPlacement()) {
    const c = this.ctx, w = this.width, h = this.height, vertical = h / 720;
    const hazeTop = Math.floor(h * .3);
    const visible=new Set();
    for (let id = 0; id < FOREST_SPEEDS.length; id++) {
      const { baseline, solidFrom, bottom } = placement.layers[id];
      const offset = this.x * this.scale * FOREST_SPEEDS[id], first = Math.floor(offset / FOREST_TILE_SIZE), last = Math.floor((offset + w) / FOREST_TILE_SIZE);
      c.fillStyle = palette.forest[id];
      if(id===4){
        // A few tall trunks are cheaper as one path, with no bitmap top to clip.
        c.save();c.translate(first*FOREST_TILE_SIZE-offset,baseline);c.scale(1,vertical);
        c.fill(this.forestPath(first,id,route,last-first+1));c.restore();
      } else {
        const top = baseline - FOREST_RASTER_TOPS[id] * vertical;
        const rows = Math.ceil((Math.min(bottom, Math.ceil(solidFrom) + 1) - top) / vertical);
        for (let tile = first; rows > 0 && tile <= last; tile++) {
          visible.add(`${route}:${id}:${tile}`);
          const raster = this.forestRaster(tile,id,route,palette.forest[id]);
          const height = Math.min(rows, raster.height);
          c.drawImage(raster.canvas,FOREST_TILE_PADDING,0,FOREST_TILE_SIZE,height,
            tile*FOREST_TILE_SIZE-offset,top,FOREST_TILE_SIZE,height*vertical);
        }
      }
      // The ridge is opaque here. Continue it below the cached image instead
      // of exposing its horizontal bottom edge when the camera changes height.
      if(solidFrom<bottom)c.fillRect(0,solidFrom,w,bottom-solidFrom+1);
      if (id < 4 && bottom > hazeTop) {
        const haze = c.createLinearGradient(0, h * .3, 0, h * .95);
        haze.addColorStop(0, sceneRgba(palette.mist, 0)); haze.addColorStop(.6, sceneRgba(palette.mist, .045 + id * .008)); haze.addColorStop(1, sceneRgba(palette.mist, .09));
        c.fillStyle = haze; c.fillRect(0, hazeTop, w, bottom - hazeTop);
      }
    }
    this.trimForestRasters(visible);
    this.drawLight(palette, .22);
  }

  forestRaster(tile,id,route,color){
    const key=`${route}:${id}:${tile}`;let value=this.rasters.get(key);
    if(!value){
      const top=FOREST_RASTER_TOPS[id],height=top+150;
      const canvas=this.makeCanvas(FOREST_TILE_SIZE+2*FOREST_TILE_PADDING,height),tc=canvas.getContext('2d');
      tc.save();tc.translate(FOREST_TILE_PADDING,top);tc.fillStyle=color;tc.fill(this.forestPath(tile,id,route));tc.restore();
      value={canvas,top,height,color};
    }else if(value.color!==color){
      // The tinted image already contains its own alpha mask. Recolor in place
      // without a second large canvas or an image copy on every light change.
      const tc=value.canvas.getContext('2d');
      tc.globalCompositeOperation='source-in';tc.fillStyle=color;tc.fillRect(0,0,value.canvas.width,value.height);
      tc.globalCompositeOperation='source-over';value.color=color;
    }
    this.rasters.delete(key);this.rasters.set(key,value);
    return value;
  }

  trimForestRasters(visible) {
    let pixels=0;for(const value of this.rasters.values())pixels+=value.canvas.width*value.canvas.height;
    for(const [key,value] of this.rasters){
      if(pixels<=FOREST_RASTER_PIXEL_BUDGET&&this.rasters.size<=18)break;
      if(visible.has(key))continue;
      pixels-=value.canvas.width*value.canvas.height;this.rasters.delete(key);
      // Release the backing store promptly on memory-limited phones.
      value.canvas.width=1;value.canvas.height=1;
    }
  }

  drawLight(palette, strength) {
    const c = this.ctx, w = this.width, h = this.height;
    const radius = Math.max(w * .65, h * .8);
    const halo = c.createRadialGradient(w * .83, h * .57, h * .04, w * .83, h * .57, radius);
    halo.addColorStop(0, sceneRgba(palette.light, strength * palette.sun)); halo.addColorStop(.45, sceneRgba(palette.light, strength * .45 * palette.sun)); halo.addColorStop(1, sceneRgba(palette.light, 0));
    const left = Math.floor(Math.max(0, w * .83 - radius));
    c.fillStyle = halo; c.fillRect(left, 0, w - left, h);
  }

  drawGround(palette, physics) {
    drawSnowSurface(this.ctx,{width:this.width,height:this.height,scale:this.scale,
      sx:x=>this.sx(x),sy:y=>this.sy(y),x:this.x,physics,palette,traces:this.traces});
  }

  clipAboveSnow(physics) {
    const c=this.ctx;c.beginPath();c.moveTo(0,-10);c.lineTo(this.width,-10);
    for(let x=this.width/this.scale+this.x;x>=this.x-.2;x-=.14)c.lineTo(this.sx(x),this.sy(physics.terrain(x).y));
    c.closePath();c.clip();
  }

  drawGhost(palette,physics,ghost) {
    const c=this.ctx,x=this.sx(ghost.x);
    if(x<-120||x>this.width+120)return;
    const pose=makeRiderPose({boardGeometry:BOARD_GEOMETRY,crouch:ghost.crouch,lean:ghost.lean,
      air:ghost.air,grab:ghost.grab,tailPress:ghost.tailPress,grind:ghost.grindTurn,speed:7,clock:physics.time});
    c.save();this.clipAboveSnow(physics);
    c.globalAlpha=.27*(ghost.opacity??1);c.translate(x,this.sy(ghost.y));c.rotate(ghost.angle);c.scale(this.scale,this.scale);
    drawSnowboarder(c,{pose,ink:palette.rider,outfit:ghost.outfit});c.restore();
  }

  drawRider(palette, physics, clock,outfit,snowPatch) {
    const c=this.ctx,p=physics.p;
    if(physics.crashMotion){
      c.save();this.clipAboveSnow(physics);
      c.translate(-this.x*this.scale,-this.y*this.scale);c.scale(this.scale,this.scale);
      drawCrashSnowboarder(c,{motion:physics.crashMotion,ink:palette.rider,outfit});c.restore();return;
    }
    c.save();
    if(snowPatch)this.clipBuriedSnow(snowPatch,physics);
    c.translate(this.sx(p.x),this.sy(p.y));c.rotate(p.angle);c.scale(this.scale,this.scale);
    drawSnowboarder(c,{pose:p.riderPose,crouch:this.poseCrouch,lean:this.poseLean,air:!p.grounded,speed:p.vx,clock,
      charge:physics.jumpCharge,grab:p.grab,impact:this.landing,ink:palette.rider,light:palette.light,boardGeometry:BOARD_GEOMETRY,outfit});
    c.restore();
  }

  snowOcclusionPatch(physics) {
    const p=physics.p;
    if(physics.crashMotion||!p.grounded||Math.max(p.snowSink,p.noseSink)<.003||Math.cos(p.angle)<.3)return null;
    const from=p.x+(p.snowSink>.003?-1.12:.10),to=p.x+BOARD_GEOMETRY.halfLength*Math.cos(p.angle)+.18;
    const left=Math.max(0,Math.floor(this.sx(from))),right=Math.min(this.width,Math.ceil(this.sx(to)));
    const top=Math.max(0,Math.floor(Math.min(this.sy(physics.terrain(from).y),this.sy(physics.terrain(to).y))-3));
    const bottom=Math.min(this.height,Math.ceil(Math.max(this.sy(physics.terrain(from).y),this.sy(physics.terrain(to).y))+.65*this.scale));
    const width=right-left,height=bottom-top;
    if(width<=0||height<=0)return null;
    return {from,to,left,top,width,height,bottom};
  }

  clipBuriedSnow(patch,physics) {
    const right = patch.left + patch.width;
    let hole = [];
    for (let i = 0; i <= 16; i++) {
      const x = sceneMix(patch.from, patch.to, i / 16);
      hole.push([this.sx(x), this.sy(physics.terrain(x).y)]);
    }
    hole.push([right, patch.bottom], [patch.left, patch.bottom]);
    // The old snow overlay only covered this rectangle. Terrain between the
    // endpoints can rise above its top or fall below its bottom.
    hole = clipPolygonEdge(hole, 0, patch.left, 1);
    hole = clipPolygonEdge(hole, 0, right, -1);
    hole = clipPolygonEdge(hole, 1, patch.top, 1);
    hole = clipPolygonEdge(hole, 1, patch.bottom, -1);
    if (hole.length < 3) return;

    const c = this.ctx;
    c.beginPath();
    c.rect(0, 0, this.width, this.height);
    c.moveTo(...hole[0]);
    for (let i = 1; i < hole.length; i++) c.lineTo(...hole[i]);
    c.closePath();
    c.clip('evenodd');
  }

  burst(player, count, power,physics) {
    const along=player.noseSink>.035?.7:player.balancePivot===-1?-.725:player.balancePivot===1?.725:-.4;
    const x=player.x+along*Math.cos(player.angle)*(player.riderPose?.boardScale??1);
    const y=player.grinding?player.y+.035:physics.terrain(x).y;
    for (let i = 0; i < count; i++) this.particles.push({x:x+(Math.random()-.5)*.35,y:y-.02,vx:player.vx*.13-(.5+Math.random()*2)*power,vy:-(.3+Math.random()*2.5)*power,life:.3+Math.random()*.5,r:.014+Math.random()*.034});
    if (this.particles.length > 180) this.particles.splice(0, this.particles.length - 180);
  }
  burstAt(x,y,count,power,vx=0) {
    for(let i=0;i<count;i++)this.particles.push({x:x+(Math.random()-.5)*.4,y:y-.025,
      vx:vx*.15+(Math.random()-.65)*4*power,vy:-(.8+Math.random()*3.3)*power,
      life:.35+Math.random()*.65,r:.015+Math.random()*.047});
    if(this.particles.length>180)this.particles.splice(0,this.particles.length-180);
  }
  emitSurfaceSnow(dt,physics) {
    const p=physics.p,speed=Math.abs(p.vx),weights=p.snow.weights;
    if(speed<.35){this._snowEmission=0;return;}
    const powder=weights.powder,ice=weights.ice;
    const spray=p.sprayIntensity||0;
    this._snowEmission+=Math.min(150,speed*(powder*(6+spray*9)+(1-powder)*(1+spray*5)))*Math.min(dt,.125);
    const count=Math.floor(this._snowEmission);this._snowEmission-=count;
    const direction=Math.sign(p.vx)||1;
    const random=()=>sceneRandom(++this._snowSeed+211);
    for(let i=0;i<count;i++){
      const pick=random(),kind=pick<powder?'powder':pick<powder+ice?'ice':'packed';
      const cloud=kind==='powder'&&random()<.34;
      const nose=p.noseSink>.12&&random()<.22;
      const along=(nose?.64:-.70)*direction,cos=Math.cos(p.angle),sin=Math.sin(p.angle);
      const x=p.x+along*cos,y=physics.terrain(x).y;
      const power=.35+spray*.7;
      this.particles.push({x:x+(random()-.5)*.14,y:y-.02,
        vx:p.vx*.12-direction*(.8+random()*2.1)*power,
        vy:-(cloud?.45+random()*1.2:.6+random()*2.5)*power,
        life:cloud?.55+random()*.3:.3+random()*.45,
        r:cloud?.075+random()*.10:.012+random()*(kind==='powder'?.035:.02),
        kind,cloud,age:0,spin:random()*6.28});
    }
    if(this.particles.length>220)this.particles.splice(0,this.particles.length-220);
  }
  updateParticles(dt, active,physics) {
    for(const p of this.particles)if(active){
      p.x+=p.vx*dt;p.y+=p.vy*dt;p.vy+=(p.cloud?3.2:7)*dt;p.life-=dt;p.age=(p.age||0)+dt;
      if(p.kind&&p.y>physics.terrain(p.x).y){p.life=Math.min(p.life,.07);p.vx*=Math.exp(-16*dt);}
    }
    this.particles=this.particles.filter(p=>p.life>0);
  }
  drawSnow(palette) {
    const c=this.ctx;
    for(const p of this.particles){
      const x=this.sx(p.x),y=this.sy(p.y),r=p.r*this.scale;
      c.globalAlpha=p.cloud?Math.min(.28,p.life*.65):Math.min(.8,p.life*1.8);
      c.fillStyle=p.cloud?(palette.night>.5?'#bdd8ed':'#d2e4ec'):(palette.night>.5?'#dcefff':'#fcffff');
      c.beginPath();
      if(p.cloud)c.ellipse(x,y,r*(1+(p.age||0)*2),r*.65,0,0,Math.PI*2);
      else if(p.kind==='ice'){
        c.strokeStyle=palette.night>.5?'#b5d9f3':'#b0d7e7';c.lineWidth=Math.max(.6,r*.5);
        const a=p.spin+(p.age||0)*7;c.moveTo(x-Math.cos(a)*r,y-Math.sin(a)*r);c.lineTo(x+Math.cos(a)*r,y+Math.sin(a)*r);c.stroke();continue;
      }else c.arc(x,y,r,0,Math.PI*2);
      c.fill();
    }
    c.globalAlpha=1;
  }
  drawWeather(palette, clock, time, state) {
    const amount = state === 'menu' ? .12 : Math.max(.12,Math.sin(time/35-.5)); if(this.reducedMotion)return;
    const c=this.ctx;c.fillStyle=palette.night>.5?'#cee3f2':'#f7fdff';
    for(let i=0;i<28;i++){const depth=.4+sceneRandom(i+19)*.6,x=((sceneRandom(i+70)*this.width-clock*9*depth)%(this.width+20)+this.width+20)%(this.width+20)-10,y=(sceneRandom(i+91)*this.height+clock*12*depth)%(this.height+10);c.globalAlpha=amount*depth*.3;c.fillRect(x,y,depth*1.6,depth*1.6);}c.globalAlpha=1;
  }
}
