const isPositive = value => Number.isFinite(value) && value > 0;
const viewportMaxCanvasPixels = 3_000_000;
const viewportMinCanvasDpr = .5;
const renderBudgetLevels = [1, .85, .72, .61, .52];
const renderBudgetWindowMs = 1800;
const renderBudgetRecoveryMs = 8000;

export class CanvasRenderBudget {
  constructor() {
    this.level = 0;
    this.reset();
  }

  reset() {
    this.stableMs = 0;
    this.longGap = false;
    this.clearWindow();
  }

  clearWindow() {
    this.windowMs = 0;
    this.fastRafs = 0;
    this.draws = 0;
    this.drawMs = 0;
    this.drawGapMs = 0;
    this.lateAt60 = 0;
    this.lateAt30 = 0;
  }

  observe({rafMs, renderMs, renderGapMs, drawInterval}) {
    if (!isPositive(rafMs)) {
      this.reset();
      return;
    }
    if (rafMs > 250 && !this.longGap) {
      this.reset();
      this.longGap = true;
      return;
    }
    this.longGap = rafMs > 250;

    this.windowMs += Math.min(rafMs, 250);
    if (rafMs <= 24) this.fastRafs++;
    if (Number.isFinite(renderMs) && isPositive(renderGapMs)) {
      this.draws++;
      this.drawMs += renderMs;
      this.drawGapMs += renderGapMs;
      if (renderGapMs > 25) this.lateAt60++;
      if (renderGapMs > 37.5) this.lateAt30++;
    }
    if (this.windowMs < renderBudgetWindowMs || this.draws < 8) return;

    // A few fast callbacks establish that the display can update faster than 30 Hz.
    const fast = this.fastRafs >= 3 && drawInterval < 25;
    const expected = fast ? 1000 / 60 : 1000 / 30;
    const late = (fast ? this.lateAt60 : this.lateAt30) / this.draws;
    const cost = this.drawMs / this.draws;
    const expensive = cost >= expected * .42;
    const gap = this.drawGapMs / this.draws;
    const saturated = cost > 23 && gap > 25;
    // Submission time can stay low when Canvas is bottlenecked on the GPU.
    const severelyLate = late >= .8 && gap > 45;
    const strained = late >= .45 && expensive || saturated || severelyLate;
    this.stableMs = late <= .1 && cost <= expected * .35 ? this.stableMs + this.windowMs : 0;
    this.clearWindow();

    if (strained && this.level < renderBudgetLevels.length - 1) this.level++;
    else if (this.stableMs >= renderBudgetRecoveryMs && this.level > 0) this.level--;
    else return;

    // Any further change needs a full window at the new level.
    this.reset();
    return renderBudgetLevels[this.level];
  }
}

export function bindGameViewport(element, {window: win = globalThis.window, onResize = () => {}} = {}) {
  const visualViewport = win?.visualViewport;
  const document = win?.document ?? element.ownerDocument;
  const subscriptions = [
    [win, ['resize', 'orientationchange', 'pageshow']],
    [document, ['fullscreenchange', 'webkitfullscreenchange']],
    [visualViewport, ['resize', 'scroll']]
  ];
  let lastSnapshot;
  let frame = null;
  let destroyed = false;
  let renderScale = 1;

  function sync() {
    if (destroyed) return;

    let left = 0;
    let top = 0;
    let width = win?.innerWidth;
    let height = win?.innerHeight;
    if (visualViewport && Math.abs(visualViewport.scale - 1) < 0.001 &&
        isPositive(visualViewport.width) && isPositive(visualViewport.height)) {
      width = visualViewport.width;
      height = visualViewport.height;
      left = Number.isFinite(visualViewport.offsetLeft) ? visualViewport.offsetLeft : 0;
      top = Number.isFinite(visualViewport.offsetTop) ? visualViewport.offsetTop : 0;
    } else if (!isPositive(width) || !isPositive(height)) {
      width = element.clientWidth;
      height = element.clientHeight;
    }
    if (!isPositive(width) || !isPositive(height)) return;

    const ratio = win?.devicePixelRatio;
    const deviceDpr = isPositive(ratio) ? ratio : 1;
    const baseDpr = Math.min(deviceDpr, 2, Math.sqrt(viewportMaxCanvasPixels / (width * height)));
    const dpr = Math.max(Math.min(viewportMinCanvasDpr, baseDpr), baseDpr * renderScale);
    const layoutChanged = !lastSnapshot || width !== lastSnapshot.width || height !== lastSnapshot.height ||
      left !== lastSnapshot.left || top !== lastSnapshot.top;
    if (!layoutChanged && dpr === lastSnapshot.dpr) return;

    lastSnapshot = {width, height, dpr, left, top};
    if (layoutChanged) {
      element.style?.setProperty?.('--game-width', `${width}px`);
      element.style?.setProperty?.('--game-height', `${height}px`);
      element.style?.setProperty?.('--game-left', `${left}px`);
      element.style?.setProperty?.('--game-top', `${top}px`);
    }
    onResize(lastSnapshot);
  }

  function scheduleSync() {
    if (frame !== null) return;
    if (win?.requestAnimationFrame) {
      frame = win.requestAnimationFrame(() => {
        frame = null;
        sync();
      });
    } else {
      sync();
    }
  }

  for (const [target, events] of subscriptions) {
    for (const event of events) target?.addEventListener?.(event, scheduleSync);
  }
  sync();

  return {
    sync,
    setRenderScale(scale) {
      if (!isPositive(scale)) return;
      const bounded = Math.max(.5, Math.min(1, scale));
      if (renderScale === bounded) return;
      renderScale = bounded;
      sync();
    },
    destroy() {
      destroyed = true;
      if (frame !== null) {
        win.cancelAnimationFrame?.(frame);
        frame = null;
      }
      for (const [target, events] of subscriptions) {
        for (const event of events) target?.removeEventListener?.(event, scheduleSync);
      }
    }
  };
}
