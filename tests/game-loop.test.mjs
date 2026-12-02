import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { SnowPhysics } from '../physics.js';
import { BoardInput } from '../input.js';
import { CanvasRenderBudget } from '../viewport.js';
import { RideProgression, RIDER_OUTFITS } from '../progression.js';
import { GhostRecorder, validateGhost, sampleGhost, isBetterGhost } from '../ghost.js';

const gameSource = readFileSync(new URL('../game.js', import.meta.url), 'utf8').replace(/^import .*$/gm, '');

class ElementStub {
  constructor() {
    this.children = [];
    this.attributes = new Map();
    this.attributeWrites = new Map();
    this.dataset = {};
    this.hidden = false;
    this.listeners = new Map();
    this.selectors = new Map();
    const classes = new Set();
    this.classList = {
      add: key => classes.add(key),
      remove: key => classes.delete(key),
      contains: key => classes.has(key),
      toggle: (key, active) => active ? classes.add(key) : classes.delete(key),
    };
    const properties = new Map();
    this.style = {
      getPropertyValue: key => properties.get(key),
      setProperty: (key, value) => properties.set(key, value),
    };
  }

  querySelector(name) {
    if (!this.selectors.has(name)) this.selectors.set(name, new ElementStub());
    return this.selectors.get(name);
  }

  getContext() { return {}; }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  setAttribute(name, value) {
    this.attributes.set(name, value);
    this.attributeWrites.set(name, (this.attributeWrites.get(name) ?? 0) + 1);
  }
  addEventListener(event, callback) { this.listeners.set(event, callback); }
  dispatch(event, data) { this.listeners.get(event)(data); }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  focus() {}
  setPointerCapture() {}
}

// Runs the production game loop and physics against DOM and renderer stubs.
// Synthetic RAF callbacks verify scheduling and input, not browser FPS.
function setup({ hz = 120, renderCost = 0 } = {}) {
  const frameDuration = 1000 / hz;
  const elements = new Map();
  const draws = [];
  const controls = [];
  const scaleChanges = [];
  let actionQueries = 0;
  let frameNumber = 0;
  let nextFrame;
  let resize;
  let platform;
  let spentOnDraw = 0;

  function element(id) {
    if (!elements.has(id)) elements.set(id, new ElementStub());
    return elements.get(id);
  }

  const actionButtons = ['lean-left', 'lean-right', 'jump', 'grind'].map(element);
  actionButtons.forEach((button, index) => {
    button.dataset.action = ['left', 'right', 'jump', 'grind'][index];
  });
  const skyButtons = ['day', 'sunset', 'night'].map(element);
  skyButtons.forEach((button, index) => {
    button.dataset.sky = ['day', 'sunset', 'night'][index];
  });
  element('trail').options = [];
  const document = {
    getElementById: element,
    querySelectorAll(selector) {
      if (selector === '[data-action]') {
        actionQueries++;
        return actionButtons;
      }
      assert.equal(selector, '[data-sky]');
      return skyButtons;
    },
    addEventListener() {},
    createElement() { return new ElementStub(); },
  };

  class PlatformStub {
    constructor() {
      platform = this;
      this.storage = { getItem() {}, setItem() {} };
      this.mode = 'web';
      this.readyCalls = 0;
      this.ticks = 0;
      this.blocked = false;
    }
    onSuspension(callback) {
      this.onBlock = callback;
      callback(this.blocked);
    }
    setGameplay() {}
    tick() { this.ticks++; }
    ready() { this.readyCalls++; }
    suspend() {
      this.blocked = true;
      this.onBlock(true);
    }
  }

  class TrackedPhysics extends SnowPhysics {
    update(dt, control) {
      controls.push(control);
      return super.update(dt, control);
    }
  }

  class SceneStub {
    resize(_width, _height, dpr) { this.dpr = dpr; }
    reset() {}
    onEvent() {}
    draw({ state, dt, clock, skyValue }) {
      spentOnDraw = renderCost;
      draws.push({ state, dt, clock, skyValue, dpr: this.dpr });
      return { riderHeight: 12, offsets: [1, 2], ink: '#111', night: skyValue > 1.5 };
    }
  }

  class AudioStub {
    active() {}
    setBlocked() {}
    update() {}
    land() {}
  }

  runInNewContext(gameSource, {
    SnowPhysics: TrackedPhysics,
    SnowScene: SceneStub,
    SnowAudio: AudioStub,
    GamePlatform: PlatformStub,
    BoardInput, RideProgression, RIDER_OUTFITS, CanvasRenderBudget,
    GhostRecorder, validateGhost, sampleGhost, isBetterGhost,
    Date: { now: () => 44000 },
    document,
    window: { addEventListener() {} },
    navigator: {},
    performance: { now: () => frameNumber * frameDuration + spentOnDraw },
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: callback => { nextFrame = callback; },
    bindGameViewport(_scene, { onResize }) {
      resize = onResize;
      resize({ width: 800, height: 450, dpr: 1 });
      return {
        sync() {},
        setRenderScale(scale) {
          scaleChanges.push({ scale, frame: frameNumber, draws: draws.length });
          resize({ width: 800, height: 450, dpr: scale });
        },
      };
    },
  }, { filename: 'game.js' });

  function advance(frames = 1) {
    for (let frame = 0; frame < frames; frame++) {
      const callback = nextFrame;
      nextFrame = null;
      spentOnDraw = 0;
      assert.equal(typeof callback, 'function');
      callback(++frameNumber * frameDuration);
    }
  }

  return { element, draws, controls, platform, resize, advance, scaleChanges, get actionQueries() { return actionQueries; } };
}

test('the first menu frame draws immediately, then 120 RAF callbacks draw 30 frames with continuous sky animation', () => {
  const { element, draws, controls, platform, advance } = setup();
  advance();
  assert.equal(draws.length, 1);
  assert.equal(element('game').dataset.parallax, '1,2');
  assert.equal(element('game').dataset.riderHeight, '12');
  assert.equal(platform.readyCalls, 1);

  element('night').dispatch('click');
  advance(120);
  assert.equal(draws.length, 31);
  assert.equal(controls.length, 0);
  assert(draws.at(-1).skyValue > 1.8);
  const sceneTime = draws.reduce((elapsed, frame) => elapsed + frame.dt, 0);
  assert(Math.abs(draws.at(-1).clock - sceneTime) < 1e-10);
});

test('120 gameplay callbacks run 120 input, physics and ad ticks while drawing 60 frames', () => {
  const game = setup();
  const { element, draws, controls, advance } = game;
  advance();
  const clockBeforeRide = draws.at(-1).clock;
  element('start').dispatch('click');
  advance();
  assert.equal(draws.at(-1).state, 'playing');
  assert.equal(controls.length, 1);

  const jump = element('jump');
  const pressedWrites = jump.attributeWrites.get('aria-pressed');
  jump.dispatch('pointerdown', { preventDefault() {}, pointerId: 1 });
  jump.dispatch('pointerup', { pointerId: 1 });
  advance();
  assert.equal(draws.length, 2);
  assert.equal(controls.at(-1).jumpPressed, true);
  assert.equal(controls.at(-1).jump, false);
  advance(10);
  assert.equal(jump.attributeWrites.get('aria-label'), 1);
  advance(108);
  assert.equal(controls.length, 120);
  assert.equal(game.platform.ticks, 120);
  const rideDraws = draws.filter(frame => frame.state === 'playing');
  assert.equal(rideDraws.length, 60);
  const sceneTime = rideDraws.reduce((elapsed, frame) => elapsed + frame.dt, 0);
  assert(Math.abs(rideDraws.at(-1).clock - clockBeforeRide - sceneTime) < 1e-10);
  assert.equal(jump.attributeWrites.get('aria-pressed'), pressedWrites);
  assert.equal(game.actionQueries, 1);
});

test('144 Hz and 240 Hz displays retain all gameplay updates with a 60 Hz render budget', () => {
  for (const hz of [144, 240]) {
    const { element, draws, controls, platform, advance } = setup({ hz });
    advance();
    element('start').dispatch('click');
    advance(hz);
    assert.equal(controls.length, hz);
    assert.equal(platform.ticks, hz);
    assert.equal(draws.filter(frame => frame.state === 'playing').length, 60);
  }
});

test('a budget change resizes and redraws together on the next animation frame', () => {
  const { draws, scaleChanges, advance } = setup({ renderCost: 26 });
  advance(230);
  assert.equal(scaleChanges.length, 1);
  const change = scaleChanges[0];
  assert.equal(change.scale, .85);
  assert.equal(draws[change.draws - 1].dpr, 1);
  assert.equal(draws[change.draws].dpr, .85);
  assert(Math.abs(draws[change.draws].clock - change.frame / 120) < 1e-10);
});

test('menu resolution stays at full quality when the intentional 30 Hz cap is met', () => {
  const { draws, scaleChanges, advance } = setup({ renderCost: 10 });
  advance();
  advance(360);
  assert.equal(draws.length, 91);
  assert.deepEqual(scaleChanges, []);
});

test('a menu running at 10 Hz lowers DPR after sustained lag, while a blocked menu keeps its quality', () => {
  const slowMenu = setup({ hz: 10, renderCost: 2 });
  slowMenu.advance(18);
  assert.deepEqual(slowMenu.scaleChanges, []);
  slowMenu.advance(2);
  assert.deepEqual(slowMenu.scaleChanges.map(change => change.scale), [.85]);

  const blockedMenu = setup({ hz: 10, renderCost: 2 });
  blockedMenu.advance(12);
  blockedMenu.platform.suspend();
  blockedMenu.advance(30);
  assert.equal(blockedMenu.draws.length, 13);
  assert.deepEqual(blockedMenu.scaleChanges, []);
});

test('pause and host blocking draw once, resize redraws the frozen frame, and resume draws immediately', () => {
  const { element, draws, controls, platform, resize, advance } = setup();
  advance();
  element('start').dispatch('click');
  advance();
  element('pause').dispatch('click');
  advance();
  assert.equal(draws.at(-1).state, 'paused');
  assert.equal(draws.at(-1).dt, 0);
  const beforePause = draws.length;

  advance(120);
  assert.equal(draws.length, beforePause);
  assert.equal(controls.length, 1);
  resize({ width: 840, height: 460, dpr: 1 });
  advance(2);
  assert.equal(draws.length, beforePause + 1);

  element('resume').dispatch('click');
  advance();
  assert.equal(draws.length, beforePause + 2);
  assert.equal(controls.length, 2);
  platform.suspend();
  advance();
  assert.equal(draws.at(-1).state, 'paused');
  assert.equal(draws.at(-1).dt, 0);
  advance(120);
  assert.equal(draws.length, beforePause + 3);
  assert.equal(controls.length, 2);
});
