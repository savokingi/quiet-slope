const trickTurn = 2 * Math.PI;
const trickRotationTolerance = .08;
const trickEpsilon = 1e-9;
const trickChainWindow = 2.4;
const trickMaxMultiplier = 5;
const trickMinAirtime = .18;
const trickMinGrabTime = .22;
const trickMaxGrabTime = .9;
const trickMinManualTime = .5;
const trickMinManualDistance = 2;
const trickFlipPrefixes = { 2: 'Двойное', 3: 'Тройное', 4: 'Четверное' };

function trickFullTurns(rotation) {
  return Math.floor((rotation + trickEpsilon) / trickTurn);
}

function trickFlipItem(direction, turns) {
  const name = direction > 0 ? 'Переднее сальто' : 'Заднее сальто';
  const prefix = trickFlipPrefixes[turns] ?? `${turns}-кратное`;
  const label = turns === 1 ? name : `${prefix} ${name.toLowerCase()}`;
  return { label, points: 200 * turns + 75 * turns * (turns - 1) };
}

export class TrickScoring {
  constructor() {
    this.reset();
  }

  reset() {
    this.crash();
  }

  crash() {
    this._air = null;
    this._manual = null;
    this._grind = null;
    this._expireChain();
  }

  beginAir(angle) {
    this._air = {
      origin: angle,
      extreme: angle,
      direction: 0,
      elapsed: 0,
      grab: 0,
      longestGrab: 0,
      flips: [],
    };
  }

  cancelAir() { this._air=null; }

  trackAir(angle, elapsed, grabActive) {
    const air = this._air;
    if (!air) return;
    this._trackRotation(angle);
    air.elapsed += elapsed;
    air.grab = grabActive ? Math.min(trickMaxGrabTime, air.grab + elapsed) : 0;
    air.longestGrab = Math.max(air.longestGrab, air.grab);
  }

  _trackRotation(angle) {
    const air = this._air;
    if (!air.direction) {
      air.direction = Math.sign(angle - air.origin);
      air.extreme = angle;
      return;
    }

    const advance = (angle - air.extreme) * air.direction;
    if (advance >= 0) {
      air.extreme = angle;
    } else if (advance < -trickRotationTolerance) {
      const turns = trickFullTurns(Math.abs(air.extreme - air.origin));
      if (turns) air.flips.push(trickFlipItem(air.direction, turns));
      // Begin the reverse rotation at the actual turning point, including the dead zone.
      air.origin = air.extreme;
      air.extreme = angle;
      air.direction *= -1;
    }
  }

  _airTricks(air) {
    const items = [...air.flips];
    const turns = trickFullTurns(Math.abs(air.extreme - air.origin));
    if (turns) items.push(trickFlipItem(air.direction, turns));
    if (air.longestGrab + trickEpsilon >= trickMinGrabTime) {
      items.push({ label: 'Грэб', points: 80 + Math.round(air.longestGrab * 65) });
    }
    return items;
  }

  land({ angle, error, impact, airtime }) {
    const air = this._air;
    if (!air) return null;
    this._trackRotation(angle);
    this._air = null;
    const duration = airtime ?? air.elapsed;
    const items = this._airTricks(air);
    if (!items.length) {
      if (duration + trickEpsilon < trickMinAirtime) return null;
      items.push({ label: 'Полёт', points: Math.min(60, Math.max(15, Math.round(duration * 28))) });
    }

    if (impact > 11 || error > .55) return this._award(items, 'hard', .75);
    if (impact < 9 && error < .18) return this._award(items, 'clean', 1.25);
    return this._award(items, 'normal', 1);
  }

  manual(dt, distance) {
    this._manual ??= { duration: 0, distance: 0, moving: false };
    const manual = this._manual;
    manual.moving = distance > 0;
    if (!manual.moving) return;
    manual.duration += dt;
    manual.distance += distance;
  }

  _validManual() {
    const manual = this._manual;
    return manual && manual.duration + trickEpsilon >= trickMinManualTime
      && manual.distance + trickEpsilon >= trickMinManualDistance;
  }

  _manualItems() {
    const { duration, distance } = this._manual;
    const points = Math.min(180, duration * 42, distance * 4 + duration * 10);
    return [{ label: 'Мануал на хвосте', points: Math.round(points) }];
  }

  finishManual() {
    const items = this._validManual() ? this._manualItems() : null;
    this._manual = null;
    return items ? this._award(items, 'normal', 1) : null;
  }

  cancelManual() { this._manual = null; }

  beginGrind(kind) { this._grind={kind,duration:0,distance:0}; }

  grind(dt,distance) {
    if(!this._grind||distance<=0)return;
    this._grind.duration+=dt;this._grind.distance+=distance;
  }

  _validGrind() { return this._grind&&this._grind.duration>=.065&&this._grind.distance>=.35; }

  _grindItems() {
    const {kind,duration,distance}=this._grind;
    return [{label:`Бордслайд по ${kind==='rock'?'камню':'бревну'}`,
      points:Math.round(Math.min(250,30+distance*18+duration*35))}];
  }

  finishGrind() {
    const items=this._validGrind()?this._grindItems():null;
    this._grind=null;
    return items?this._award(items,'normal',1):null;
  }

  cancelGrind() { this._grind=null; }

  tick(dt, { linking = false } = {}) {
    if (!this._remaining) return;
    const air = this._air;
    const airTrick = air && (air.flips.length || trickFullTurns(Math.abs(air.extreme - air.origin))
      || air.longestGrab + trickEpsilon >= trickMinGrabTime);
    if (linking && (airTrick || this._validGrind() || (this._validManual() && this._manual.moving))) return;
    this._remaining -= dt;
    if (this._remaining <= trickEpsilon) this._expireChain();
  }

  _expireChain() {
    this._remaining = 0;
    this._chain = 0;
    this._signatures = new Set();
    this._last = null;
  }

  _signature(items) {
    return items.map(({ label }) => label).sort().join('|');
  }

  _multiplier(signature) {
    return Math.min(trickMaxMultiplier, this._signatures.size + Number(!this._signatures.has(signature)));
  }

  _describe(items) {
    return {
      text: items.map(({ label }) => label).join(' + '),
      base: items.reduce((total, item) => total + item.points, 0),
      items,
    };
  }

  _award(items, quality, qualityFactor) {
    const signature = this._signature(items);
    const multiplier = this._multiplier(signature);
    const description = this._describe(items);
    const points = Math.round(description.base * qualityFactor * multiplier);
    this._signatures.add(signature);
    this._remaining = trickChainWindow;
    this._last = { ...description, points, multiplier, quality, chain: ++this._chain };
    return this._last;
  }

  get chainState() {
    return { multiplier: this._last?.multiplier ?? 1, remaining: this._remaining, count: this._chain };
  }

  get preview() {
    const items = this._air ? this._airTricks(this._air) : this._validGrind() ? this._grindItems() : this._validManual() ? this._manualItems() : [];
    if (items.length) {
      const description = this._describe(items);
      const multiplier = this._multiplier(this._signature(items));
      return { ...description, multiplier, total: description.base * multiplier, remaining: this._remaining, pending: true };
    }
    if (!this._last) return null;
    const { text, base, multiplier, points, items: awardedItems } = this._last;
    return { text, base, multiplier, total: points, items: awardedItems, remaining: this._remaining, pending: false };
  }
}
