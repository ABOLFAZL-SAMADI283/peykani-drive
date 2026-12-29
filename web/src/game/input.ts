/** Merges keyboard, touch HUD and gamepad into one control state. */
export interface Controls {
  steer: number; // -1 left .. 1 right
  throttle: boolean;
  brake: boolean;
  nitro: boolean;
}

export class Input {
  private keys = new Set<string>();
  touch: Controls = { steer: 0, throttle: false, brake: false, nitro: false };
  private state: Controls = { steer: 0, throttle: false, brake: false, nitro: false };
  onPause: () => void = () => {};
  /** false while a menu is open, so sliders keep their arrow keys */
  enabled = true;
  onMusic: (cmd: 'toggle' | 'next' | 'prev') => void = () => {};

  private down = (e: KeyboardEvent) => {
    if (e.code === 'Escape' || e.code === 'KeyP') {
      if (!e.repeat) this.onPause();
      return;
    }
    if (e.code === 'KeyM' && !e.repeat) this.onMusic('toggle');
    if (e.code === 'Period' && !e.repeat) this.onMusic('next');
    if (e.code === 'Comma' && !e.repeat) this.onMusic('prev');
    if (!this.enabled) return;
    if (e.code.startsWith('Arrow') || e.code === 'Space') {
      // driving keys must never move a focused slider or press a focused button
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      e.preventDefault();
    }
    this.keys.add(e.code);
  };
  private up = (e: KeyboardEvent) => this.keys.delete(e.code);
  private blur = () => this.reset();

  attach() {
    window.addEventListener('keydown', this.down);
    window.addEventListener('keyup', this.up);
    window.addEventListener('blur', this.blur);
  }
  detach() {
    window.removeEventListener('keydown', this.down);
    window.removeEventListener('keyup', this.up);
    window.removeEventListener('blur', this.blur);
  }
  reset() {
    this.keys.clear();
    Object.assign(this.touch, { steer: 0, throttle: false, brake: false, nitro: false });
  }

  read(): Controls {
    const k = (...c: string[]) => c.some((x) => this.keys.has(x));
    let steer = (k('ArrowRight', 'KeyD') ? 1 : 0) - (k('ArrowLeft', 'KeyA') ? 1 : 0);
    let throttle = k('ArrowUp', 'KeyW');
    let brake = k('ArrowDown', 'KeyS');
    let nitro = k('ShiftLeft', 'ShiftRight', 'Space', 'KeyN');
    if (Math.abs(this.touch.steer) > 0.02) steer = this.touch.steer;
    throttle ||= this.touch.throttle;
    brake ||= this.touch.brake;
    nitro ||= this.touch.nitro;
    for (const p of navigator.getGamepads?.() ?? []) {
      if (!p) continue;
      if (Math.abs(p.axes[0]) > 0.12) steer = p.axes[0];
      throttle ||= !!p.buttons[7]?.pressed;
      brake ||= !!p.buttons[6]?.pressed;
      nitro ||= !!p.buttons[0]?.pressed;
    }
    const s = this.state;
    s.steer = steer;
    s.throttle = throttle;
    s.brake = brake;
    s.nitro = nitro;
    return s;
  }
}
