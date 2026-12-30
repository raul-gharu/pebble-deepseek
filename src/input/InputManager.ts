/**
 * InputManager — keyboard (with remapping), gamepad (with deadzone + disconnect handling)
 * and touch (virtual joystick / d-pad, injected by the DOM touch controls).
 *
 * It produces one `InputFrame` per fixed simulation tick. Edge flags (pressed/released)
 * are derived from the previous poll so toggle-to-slide assist and jump buffering work
 * identically for every device.
 */
import type { InputFrame } from '../physics/controller';
import type { Settings } from '../systems/settings';

export type InputAction = 'left' | 'right' | 'up' | 'down' | 'jump' | 'slide' | 'pause';
export type InputDevice = 'keyboard' | 'gamepad' | 'touch';

export interface TouchState {
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  jump: boolean;
  slide: boolean;
}

const PAD_DEADZONE = 0.42;
const PAD_TRIGGER = 0.5;

/** Codes that should never scroll the page while playing. */
const SCROLL_KEYS = new Set(['Space', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Tab']);

export class InputManager {
  private held = new Set<string>();
  private touch: TouchState = {
    left: false,
    right: false,
    up: false,
    down: false,
    jump: false,
    slide: false,
  };
  private touchActive = false;
  private prevJump = false;
  private prevSlide = false;
  private slideLatched = false;
  private pauseEdge = false;
  private padPrevPause = false;
  private captureCb: ((code: string) => void) | null = null;
  private padCaptureCb: ((index: number) => void) | null = null;
  private padCaptureTimer: ReturnType<typeof setInterval> | null = null;
  private padCapturePrev = new Set<number>();
  private padCapturePrimed = false;
  private attached = false;

  lastDevice: InputDevice = 'keyboard';
  gamepadConnected = false;
  gamepadId = '';
  /** True while a remap dialog is waiting for a key press. */
  capturing = false;

  private onKeyDown = (e: KeyboardEvent): void => {
    if (this.captureCb) {
      e.preventDefault();
      e.stopPropagation();
      const cb = this.captureCb;
      this.captureCb = null;
      this.capturing = false;
      cb(e.code);
      return;
    }
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable)
    ) {
      return;
    }
    if (SCROLL_KEYS.has(e.code)) e.preventDefault();
    if (e.repeat) return;
    this.held.add(e.code);
    this.lastDevice = 'keyboard';
    if (e.code === this.getSettings().keyBindings.pause) this.pauseEdge = true;
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.held.delete(e.code);
  };

  private onBlur = (): void => {
    this.held.clear();
  };

  private onPadConnected = (e: GamepadEvent): void => {
    this.gamepadConnected = true;
    this.gamepadId = e.gamepad?.id ?? '';
  };

  private onPadDisconnected = (): void => {
    this.padPrevPause = false;
    this.gamepadConnected = this.enumeratePads().length > 0;
    if (!this.gamepadConnected) this.gamepadId = '';
  };

  constructor(private readonly getSettings: () => Settings) {}

  attach(): void {
    if (this.attached || typeof window === 'undefined') return;
    this.attached = true;
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('gamepadconnected', this.onPadConnected);
    window.addEventListener('gamepaddisconnected', this.onPadDisconnected);
    if (typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function') {
      const pads = this.enumeratePads();
      this.gamepadConnected = pads.length > 0;
      if (pads[0]) this.gamepadId = pads[0].id;
    }
  }

  detach(): void {
    if (!this.attached) return;
    this.attached = false;
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('gamepadconnected', this.onPadConnected);
    window.removeEventListener('gamepaddisconnected', this.onPadDisconnected);
  }

  /** Clear every held input (screen change, pause, visibility loss). */
  reset(): void {
    this.held.clear();
    this.clearTouch();
    this.pauseEdge = false;
    this.prevJump = false;
    this.prevSlide = false;
    this.slideLatched = false;
    this.padPrevPause = false;
  }

  /** Listen for the next key press (used by the settings remap buttons). */
  captureNextKey(cb: (code: string) => void): void {
    this.stopPadCapture();
    this.captureCb = cb;
    this.capturing = true;
  }

  /**
   * Listen for the next gamepad button press (settings remap). The pads are
   * sampled on a short timer instead of in `poll()`, because the simulation is
   * not stepping while a menu is open. Buttons already held when the capture
   * starts are ignored until they are released.
   */
  captureNextPad(cb: (index: number) => void): void {
    this.cancelCapture();
    this.padCaptureCb = cb;
    this.padCapturePrev = new Set();
    this.padCapturePrimed = false;
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return;
    this.padCaptureTimer = setInterval(() => {
      const held = new Set<number>();
      let pressed = -1;
      for (const pad of this.enumeratePads()) {
        for (let i = 0; i < pad.buttons.length; i++) {
          if (pad.buttons[i]?.pressed) {
            held.add(i);
            if (this.padCapturePrimed && !this.padCapturePrev.has(i) && pressed < 0) pressed = i;
          }
        }
      }
      this.padCapturePrev = held;
      if (!this.padCapturePrimed) {
        this.padCapturePrimed = true;
        return;
      }
      if (pressed >= 0) {
        const cb2 = this.padCaptureCb;
        this.cancelCapture();
        cb2?.(pressed);
      }
    }, 16);
  }

  private stopPadCapture(): void {
    this.padCaptureCb = null;
    if (this.padCaptureTimer !== null) {
      clearInterval(this.padCaptureTimer);
      this.padCaptureTimer = null;
    }
  }

  cancelCapture(): void {
    this.captureCb = null;
    this.capturing = false;
    this.stopPadCapture();
  }

  /** Touch controls write their held state here. */
  setTouchState(partial: Partial<TouchState>): void {
    Object.assign(this.touch, partial);
    this.touchActive = true;
    this.lastDevice = 'touch';
  }

  clearTouch(): void {
    this.touch = { left: false, right: false, up: false, down: false, jump: false, slide: false };
    this.touchActive = false;
  }

  /** True while any key is held (used by tests / debug). */
  anyHeld(): boolean {
    return this.held.size > 0 || this.touchActive;
  }

  private enumeratePads(): Gamepad[] {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return [];
    try {
      return Array.from(navigator.getGamepads()).filter((p): p is Gamepad => !!p && p.connected);
    } catch {
      return [];
    }
  }

  private padButton(pad: Gamepad, index: number): boolean {
    const b = pad.buttons[index];
    if (!b) return false;
    return typeof b === 'object' ? b.pressed || b.value > PAD_TRIGGER : b > PAD_TRIGGER;
  }

  private readPad(settings: Settings): {
    left: boolean;
    right: boolean;
    up: boolean;
    down: boolean;
    jump: boolean;
    slide: boolean;
    pause: boolean;
    analogX: number;
    analogY: number;
  } {
    const none = {
      left: false,
      right: false,
      up: false,
      down: false,
      jump: false,
      slide: false,
      pause: false,
      analogX: 0,
      analogY: 0,
    };
    const pads = this.enumeratePads();
    if (pads.length === 0) {
      this.gamepadConnected = false;
      return none;
    }
    this.gamepadConnected = true;
    this.gamepadId = pads[0].id;
    const pad = pads[0];
    const ax = Math.abs(pad.axes[0] ?? 0) > PAD_DEADZONE ? pad.axes[0] : 0;
    const ay = Math.abs(pad.axes[1] ?? 0) > PAD_DEADZONE ? pad.axes[1] : 0;
    const b = settings.padBindings;
    const left = ax < 0 || this.padButton(pad, 14);
    const right = ax > 0 || this.padButton(pad, 15);
    const up = ay < 0 || this.padButton(pad, 12);
    const down = ay > 0 || this.padButton(pad, 13);
    // Bindings are authoritative: a remapped action answers only to its button.
    // Until "slide" is remapped from its default X it also accepts B and right trigger.
    const jump = this.padButton(pad, b.jump);
    const slide =
      this.padButton(pad, b.slide) || (b.slide === 2 && (this.padButton(pad, 1) || this.padButton(pad, 7)));
    const pause = this.padButton(pad, b.pause);
    return { left, right, up, down, jump, slide, pause, analogX: ax, analogY: ay };
  }

  /**
   * Sample the merged state for one simulation tick. Returns an InputFrame with
   * press/release edges computed against the previous tick.
   */
  poll(): InputFrame {
    const s = this.getSettings();
    const kb = s.keyBindings;
    const isDown = (action: InputAction): boolean => this.held.has(kb[action]);
    let left = isDown('left');
    let right = isDown('right');
    let up = isDown('up');
    let down = isDown('down');
    let jump = isDown('jump');
    let slide = isDown('slide');
    let analogX = 0;
    let analogY = 0;

    const pad = this.readPad(s);
    if (pad.pause && !this.padPrevPause) this.pauseEdge = true;
    this.padPrevPause = pad.pause;
    if (pad.left || pad.right || pad.up || pad.down || pad.jump || pad.slide) this.lastDevice = 'gamepad';
    left = left || pad.left;
    right = right || pad.right;
    up = up || pad.up;
    down = down || pad.down;
    jump = jump || pad.jump;
    slide = slide || pad.slide;
    analogX = pad.analogX;
    analogY = pad.analogY;

    if (this.touchActive) {
      left = left || this.touch.left;
      right = right || this.touch.right;
      up = up || this.touch.up;
      down = down || this.touch.down;
      jump = jump || this.touch.jump;
      slide = slide || this.touch.slide;
    }

    let x = (right ? 1 : 0) - (left ? 1 : 0) + analogX;
    let y = (down ? 1 : 0) - (up ? 1 : 0) + analogY;
    x = Math.max(-1, Math.min(1, x));
    y = Math.max(-1, Math.min(1, y));
    if (Math.abs(x) < 0.01) x = 0;
    if (Math.abs(y) < 0.01) y = 0;

    // Toggle-to-slide assist: one tap latches sliding until tapped again.
    let slideHeld: boolean;
    let slidePressed: boolean;
    let slideReleased: boolean;
    if (s.toggleSlide) {
      const pressEdge = slide && !this.prevSlide;
      if (pressEdge) this.slideLatched = !this.slideLatched;
      slideHeld = this.slideLatched;
      slidePressed = pressEdge && this.slideLatched;
      slideReleased = pressEdge && !this.slideLatched;
    } else {
      slideHeld = slide;
      slidePressed = slide && !this.prevSlide;
      slideReleased = !slide && this.prevSlide;
    }

    const jumpPressed = jump && !this.prevJump;
    const jumpReleased = !jump && this.prevJump;
    this.prevJump = jump;
    this.prevSlide = slide;

    return {
      x,
      y,
      jumpPressed,
      jumpHeld: jump,
      jumpReleased,
      slidePressed,
      slideHeld,
      slideReleased,
    };
  }

  /** True once per pause request (keyboard binding or gamepad pause button). */
  consumePause(): boolean {
    const v = this.pauseEdge;
    this.pauseEdge = false;
    return v;
  }

  /** True when a jump press is pending (used to unlock audio / start from menus). */
  hasJumpHeld(): boolean {
    return this.held.has(this.getSettings().keyBindings.jump);
  }
}
