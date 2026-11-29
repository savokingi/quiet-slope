// A short tap survives until the next simulation frame. Fingers stay independent.
export class BoardInput {
  constructor() { this.held = new Map(); this.jumpQueued = false; }
  press(source, action) {
    if (this.held.get(source) === action) return;
    if (action === 'jump') this.jumpQueued = true;
    this.held.set(source, action);
  }
  release(source) { this.held.delete(source); }
  active(action) { return [...this.held.values()].includes(action); }
  snapshot() {
    const left = this.active('left'), right = this.active('right');
    const result = {
      lean: Number(right) - Number(left),
      brake: this.active('brake') || (left && right),
      jump: this.active('jump'),
      grind: this.active('grind'),
      jumpPressed: this.jumpQueued,
    };
    this.jumpQueued = false;
    return result;
  }
  reset() { this.held.clear(); this.jumpQueued = false; }
}
