import assert from 'node:assert/strict';
import test from 'node:test';
import {bindGameViewport} from '../viewport.js';

function setup({visual = {}, inner = {}, ratio = 3, animationFrame = true} = {}) {
  const win = Object.assign(new EventTarget(), inner, {
    document: new EventTarget(),
    devicePixelRatio: ratio,
    visualViewport: visual && Object.assign(new EventTarget(), {
      width: 390,
      height: 664,
      offsetLeft: 0,
      offsetTop: 0,
      scale: 1
    }, visual)
  });
  const frames = new Map();
  let frameId = 0;
  if (animationFrame) {
    win.requestAnimationFrame = callback => {
      const id = frameId++;
      frames.set(id, callback);
      return id;
    };
    win.cancelAnimationFrame = id => frames.delete(id);
  }

  const style = new Map();
  const element = {
    style: {setProperty: (key, value) => style.set(key, value)},
    clientWidth: 390,
    clientHeight: 664
  };
  const snapshots = [];
  const binding = bindGameViewport(element, {
    window: win,
    onResize: snapshot => snapshots.push(snapshot)
  });
  const dispatch = (target, name) => target.dispatchEvent(new Event(name));
  const flush = () => {
    for (const [id, callback] of [...frames]) {
      frames.delete(id);
      callback();
    }
  };
  return {win, element, style, snapshots, binding, frames, dispatch, flush};
}

test('uses the unzoomed visible viewport and coalesces Safari toolbar events', () => {
  const {win, style, snapshots, frames, dispatch, flush} = setup({
    visual: {offsetLeft: 0.25, offsetTop: 1.5, scale: 1.0001},
    inner: {innerWidth: 390, innerHeight: 844}
  });
  assert.deepEqual(snapshots, [{width: 390, height: 664, dpr: 2, left: 0.25, top: 1.5}]);
  assert.deepEqual(Object.fromEntries(style), {
    '--game-width': '390px',
    '--game-height': '664px',
    '--game-left': '0.25px',
    '--game-top': '1.5px'
  });

  win.visualViewport.height = 735.5;
  win.visualViewport.offsetTop = 0.25;
  dispatch(win.visualViewport, 'resize');
  dispatch(win.visualViewport, 'scroll');
  dispatch(win, 'resize');
  assert.equal(frames.size, 1);
  assert.equal(snapshots.length, 1);
  flush();
  assert.deepEqual(snapshots[1], {width: 390, height: 735.5, dpr: 2, left: 0.25, top: 0.25});
  assert.equal(style.get('--game-height'), '735.5px');

  win.visualViewport.offsetLeft = 0.5;
  dispatch(win.visualViewport, 'scroll');
  flush();
  assert.equal(snapshots[2].left, 0.5);
  assert.equal(style.get('--game-left'), '0.5px');

  dispatch(win.visualViewport, 'resize');
  flush();
  assert.equal(snapshots.length, 3);
});

test('resyncs rotation, fullscreen, and restoration in standalone mode', () => {
  const {win, binding, snapshots, dispatch, flush} = setup({
    visual: null,
    inner: {innerWidth: 390, innerHeight: 844},
    ratio: 1.5
  });
  assert.deepEqual(snapshots[0], {width: 390, height: 844, dpr: 1.5, left: 0, top: 0});

  Object.assign(win, {innerWidth: 844, innerHeight: 390});
  dispatch(win, 'orientationchange');
  flush();
  assert.deepEqual(snapshots[1], {width: 844, height: 390, dpr: 1.5, left: 0, top: 0});

  for (const event of ['fullscreenchange', 'webkitfullscreenchange']) {
    win.innerWidth++;
    dispatch(win.document, event);
    flush();
    assert.equal(snapshots.at(-1).width, win.innerWidth);
  }

  win.innerHeight = 375;
  dispatch(win, 'pageshow');
  flush();
  assert.equal(snapshots.at(-1).height, 375);

  win.devicePixelRatio = NaN;
  binding.sync();
  assert.equal(snapshots.at(-1).dpr, 1);
  assert.equal(snapshots.length, 6);
});

test('ignores pinch zoom dimensions and preserves the last usable size', () => {
  const {win, element, style, snapshots, binding} = setup({
    visual: {width: 195, height: 350, offsetLeft: 40, offsetTop: 22, scale: 2},
    inner: {innerWidth: 390, innerHeight: 700}
  });
  assert.deepEqual(snapshots[0], {width: 390, height: 700, dpr: 2, left: 0, top: 0});

  Object.assign(win.visualViewport, {scale: 1, width: 0, height: Infinity});
  binding.sync();
  assert.equal(snapshots.length, 1);

  Object.assign(win, {innerWidth: 0, innerHeight: 0});
  Object.assign(element, {clientWidth: NaN, clientHeight: 0});
  binding.sync();
  assert.equal(snapshots.length, 1);
  assert.equal(style.get('--game-height'), '700px');
});

test('can read element dimensions and respond synchronously when RAF is unavailable', () => {
  const {win, element, snapshots, dispatch} = setup({visual: null, animationFrame: false});
  assert.equal(snapshots[0].height, 664);
  element.clientHeight = 710;
  dispatch(win, 'resize');
  assert.equal(snapshots[1].height, 710);
});

test('cancels scheduled work and removes listeners when destroyed', () => {
  const {win, binding, snapshots, frames, dispatch, flush} = setup();
  win.visualViewport.height++;
  dispatch(win.visualViewport, 'resize');
  assert.equal(frames.size, 1);
  binding.destroy();
  assert.equal(frames.size, 0);

  dispatch(win, 'resize');
  dispatch(win, 'orientationchange');
  dispatch(win, 'pageshow');
  dispatch(win.document, 'fullscreenchange');
  dispatch(win.document, 'webkitfullscreenchange');
  dispatch(win.visualViewport, 'resize');
  dispatch(win.visualViewport, 'scroll');
  assert.equal(frames.size, 0);
  binding.sync();
  flush();
  assert.equal(snapshots.length, 1);
});
