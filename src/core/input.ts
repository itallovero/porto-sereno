// Teclado + mouse com Pointer Lock. Ações mapeadas por "binds" configuráveis.
export class Input {
  keys = new Set<string>();
  pressed = new Set<string>();   // apertadas neste frame
  mouseDX = 0; mouseDY = 0; wheel = 0;
  mouse = [false, false, false];
  mousePressed = [false, false, false];
  locked = false;
  binds: Record<string, string>;
  enabled = true;
  private el: HTMLElement;
  onLockChange?: (locked: boolean) => void;

  constructor(el: HTMLElement, binds: Record<string, string>) {
    this.el = el; this.binds = binds;
    addEventListener('keydown', e => {
      if (e.code === 'Tab' || e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
      if (!e.repeat) this.pressed.add(e.code);
      this.keys.add(e.code);
    });
    addEventListener('keyup', e => this.keys.delete(e.code));
    addEventListener('blur', () => { this.keys.clear(); this.mouse = [false, false, false]; });
    el.addEventListener('mousedown', e => { this.mouse[e.button] = true; this.mousePressed[e.button] = true; });
    addEventListener('mouseup', e => { this.mouse[e.button] = false; });
    el.addEventListener('contextmenu', e => e.preventDefault());
    addEventListener('mousemove', e => { if (this.locked) { this.mouseDX += e.movementX; this.mouseDY += e.movementY; } });
    addEventListener('wheel', e => { this.wheel += Math.sign(e.deltaY); }, { passive: true });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.el;
      this.onLockChange?.(this.locked);
    });
  }
  lock() { if (!this.locked) this.el.requestPointerLock?.()?.catch?.(() => {}); }
  unlock() { if (document.pointerLockElement) document.exitPointerLock(); }
  down(action: string) { return this.enabled && this.keys.has(this.binds[action] || action); }
  hit(action: string) { return this.enabled && this.pressed.has(this.binds[action] || action); }
  key(code: string) { return this.keys.has(code); }
  keyHit(code: string) { return this.pressed.has(code); }
  axis(neg: string, pos: string) { return (this.down(pos) ? 1 : 0) - (this.down(neg) ? 1 : 0); }
  endFrame() { this.pressed.clear(); this.mouseDX = 0; this.mouseDY = 0; this.wheel = 0; this.mousePressed = [false, false, false]; }
}
