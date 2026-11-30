const isPositive = value => Number.isFinite(value) && value > 0;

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
    const dpr = isPositive(ratio) ? Math.min(ratio, 2) : 1;
    if (lastSnapshot && width === lastSnapshot.width && height === lastSnapshot.height &&
        dpr === lastSnapshot.dpr && left === lastSnapshot.left && top === lastSnapshot.top) return;

    lastSnapshot = {width, height, dpr, left, top};
    element.style?.setProperty?.('--game-width', `${width}px`);
    element.style?.setProperty?.('--game-height', `${height}px`);
    element.style?.setProperty?.('--game-left', `${left}px`);
    element.style?.setProperty?.('--game-top', `${top}px`);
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
