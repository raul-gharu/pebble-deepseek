/**
 * UIController — all DOM overlays: HUD, title, intro captions, pause, settings,
 * results, game over and the touch controls. Kept in the DOM (not the canvas) so
 * text scales, focus rings, high-contrast mode and screen readers work naturally.
 */
import { DIFFICULTIES, type DifficultyId } from '../config/difficulty';
import type { InputManager, InputAction } from '../input/InputManager';
import { BASE } from '../rendering/assets';
import type { Settings } from '../systems/settings';
import { DEFAULT_SETTINGS, sanitizeSettings } from '../systems/settings';
import type { RunSummary } from '../sim/world';

export type ScreenName = 'none' | 'title' | 'howto' | 'settings' | 'pause' | 'results' | 'gameover' | 'intro';

export interface HUDState {
  hearts: number;
  maxHearts: number;
  lives: number;
  difficulty: DifficultyId;
  pebbles: number;
  pebblesTotal: number;
  score: number;
  time: number;
  bossHp: number;
  bossMax: number;
  bossActive: boolean;
}

export interface UIHandlers {
  newGame(d: DifficultyId): void;
  continueRun(): void;
  restart(): void;
  title(): void;
  resume(): void;
  quitToTitle(): void;
  settingsChanged(s: Settings): void;
  skipIntro(): void;
  pauseRequested(): void;
}

const KEY_LABELS: Record<InputAction, string> = {
  left: 'Move left',
  right: 'Move right',
  up: 'Up / swim up',
  down: 'Down / swim down',
  jump: 'Jump / leap',
  slide: 'Slide / dive',
  pause: 'Pause',
};
const KEY_ACTIONS: InputAction[] = ['left', 'right', 'up', 'down', 'jump', 'slide', 'pause'];

/** Gamepad actions that can be rebound (movement always uses stick + d-pad). */
type PadAction = keyof Settings['padBindings'];
const PAD_ACTIONS: PadAction[] = ['jump', 'slide', 'pause'];
const PAD_LABELS: Record<PadAction, string> = {
  jump: 'Jump / leap',
  slide: 'Slide / dive',
  pause: 'Pause',
};
/** Names for the W3C "standard" gamepad button indices. */
const PAD_BUTTON_NAMES = [
  'A',
  'B',
  'X',
  'Y',
  'LB',
  'RB',
  'LT',
  'RT',
  'Back',
  'Start',
  'L3',
  'R3',
  'D-pad ↑',
  'D-pad ↓',
  'D-pad ←',
  'D-pad →',
];
function prettyPad(index: number): string {
  return PAD_BUTTON_NAMES[index] ?? `Button ${index}`;
}

const ARROW_LABELS: Record<string, string> = {
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
};

function prettyCode(code: string): string {
  if (ARROW_LABELS[code]) return ARROW_LABELS[code];
  return code
    .replace('Key', '')
    .replace('Digit', '')
    .replace('ShiftLeft', 'Shift')
    .replace('ShiftRight', 'Shift R')
    .replace('ControlLeft', 'Ctrl')
    .replace('ControlRight', 'Ctrl R')
    .replace('Escape', 'Esc')
    .replace('Backspace', 'Bksp')
    .replace('Numpad', 'Num ');
}

function fmtTime(t: number): string {
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  const d = Math.floor((t * 10) % 10);
  return `${m}:${s.toString().padStart(2, '0')}.${d}`;
}

export class UIController {
  readonly root: HTMLElement;
  private hud: HTMLElement;
  private screen: HTMLElement;
  private touch: HTMLElement;
  private settings: Settings;
  private screenName: ScreenName = 'none';
  private settingsReturn: 'title' | 'pause' = 'title';
  private handlers: UIHandlers;
  private hudCache = '';
  private toastTimer: number | null = null;
  private bannerTimer: number | null = null;
  private hasRun = false;
  private lastSummary: RunSummary | null = null;
  private touchCapable = false;
  private touchWanted = false;
  private listeningKey: InputAction | null = null;
  private listeningPad: PadAction | null = null;
  // Gamepad menu navigation (polled: the simulation is not stepping while menus are open)
  private padNavPrev = new Set<number>();
  private padNavStick: 'left' | 'right' | 'up' | 'down' | null = null;

  // touch runtime
  private stickPointer: number | null = null;
  private dpadPointers = new Map<number, InputAction>();
  private jumpPointer: number | null = null;
  private slidePointer: number | null = null;

  constructor(
    root: HTMLElement,
    private readonly input: InputManager,
    initialSettings: Settings,
    handlers: UIHandlers,
  ) {
    this.root = root;
    this.handlers = handlers;
    this.settings = initialSettings;
    this.touchCapable =
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(pointer: coarse)').matches ||
        navigator.maxTouchPoints > 0 ||
        'ontouchstart' in window);

    this.hud = document.createElement('div');
    this.hud.id = 'hud';
    this.hud.className = 'hidden';
    this.screen = document.createElement('div');
    this.screen.id = 'screen-root';
    this.touch = document.createElement('div');
    this.touch.id = 'touch';
    this.touch.className = 'hidden';
    root.append(this.hud, this.screen, this.touch);

    this.buildHud();
    this.root.addEventListener('click', this.onClick);
    this.root.addEventListener('input', this.onInput);
    this.root.addEventListener('change', this.onInput);
    this.root.addEventListener('pointerdown', this.onPointerDown);
    this.root.addEventListener('pointermove', this.onPointerMove);
    this.root.addEventListener('pointerup', this.onPointerUp);
    this.root.addEventListener('pointercancel', this.onPointerUp);
    this.applySettings(initialSettings);
    if (typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function') {
      setInterval(() => this.pollPadNav(), 50);
    }
  }

  // ---------------------------------------------------------------------------
  // Gamepad menu navigation
  // ---------------------------------------------------------------------------

  /**
   * Menus are ordinary DOM controls, so a gamepad drives them the way a keyboard does:
   * D-pad (or a left-stick flick) moves focus, the south face button (A / Cross) activates
   * the focused button or checkbox, the east face button (B / Circle) activates "Back",
   * and left/right on a focused slider or drop-down changes its value.
   */
  private pollPadNav(): void {
    let pad: Gamepad | null = null;
    try {
      pad = Array.from(navigator.getGamepads()).find((p): p is Gamepad => !!p && p.connected) ?? null;
    } catch {
      pad = null;
    }
    const down = new Set<number>();
    if (pad) {
      for (let i = 0; i < pad.buttons.length; i++) if (pad.buttons[i]?.pressed) down.add(i);
    }
    const prev = this.padNavPrev;
    const fresh = (i: number): boolean => down.has(i) && !prev.has(i);
    const ax = pad?.axes[0] ?? 0;
    const ay = pad?.axes[1] ?? 0;
    const stick: 'left' | 'right' | 'up' | 'down' | null =
      ax < -0.6 ? 'left' : ax > 0.6 ? 'right' : ay < -0.6 ? 'up' : ay > 0.6 ? 'down' : null;
    const stickFresh = stick !== null && stick !== this.padNavStick;
    this.padNavStick = stick;
    this.padNavPrev = down;
    if (!pad || this.screenName === 'none') return;
    // A remap capture owns the next button press; do not also treat it as menu input.
    if (this.listeningKey !== null || this.listeningPad !== null || this.input.capturing) return;

    const active = document.activeElement as HTMLElement | null;
    const inMenu = !!active && active !== document.body && this.screen.contains(active);
    const dir: 'left' | 'right' | 'up' | 'down' | null =
      fresh(12) || (stickFresh && stick === 'up')
        ? 'up'
        : fresh(13) || (stickFresh && stick === 'down')
          ? 'down'
          : fresh(14) || (stickFresh && stick === 'left')
            ? 'left'
            : fresh(15) || (stickFresh && stick === 'right')
              ? 'right'
              : null;
    if (dir) {
      if (!this.adjustControl(active, inMenu, dir)) this.moveMenuFocus(dir);
      return;
    }
    if (fresh(0)) {
      if (
        active &&
        inMenu &&
        (active.tagName === 'BUTTON' ||
          (active instanceof HTMLInputElement && (active.type === 'checkbox' || active.type === 'radio')))
      ) {
        active.click();
      } else if (!inMenu) {
        this.moveMenuFocus('down');
      }
      return;
    }
    if (fresh(1)) {
      const back = this.screen.querySelector<HTMLElement>('[data-action="back"]');
      if (back && back.getClientRects().length > 0) back.click();
    }
  }

  /** Left/right on a focused range slider or select changes it instead of moving focus. */
  private adjustControl(
    el: HTMLElement | null,
    inMenu: boolean,
    dir: 'left' | 'right' | 'up' | 'down',
  ): boolean {
    if (!el || !inMenu || (dir !== 'left' && dir !== 'right')) return false;
    if (el instanceof HTMLInputElement && el.type === 'range') {
      const step = Number(el.step) || 1;
      const min = Number(el.min);
      const max = Number(el.max);
      const val = Math.min(max, Math.max(min, Number(el.value) + (dir === 'right' ? step : -step)));
      if (val === Number(el.value)) return true;
      el.value = String(val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }
    if (el instanceof HTMLSelectElement) {
      const idx = Math.min(el.options.length - 1, Math.max(0, el.selectedIndex + (dir === 'right' ? 1 : -1)));
      if (idx === el.selectedIndex) return true;
      el.selectedIndex = idx;
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }
    return false;
  }

  /** Moves focus to the next/previous visible, enabled control in the current screen (wrapping). */
  private moveMenuFocus(dir: 'left' | 'right' | 'up' | 'down'): void {
    const items = Array.from(this.screen.querySelectorAll<HTMLElement>('button, input, select')).filter(
      (el) =>
        !(el as HTMLButtonElement).disabled &&
        el.getClientRects().length > 0 &&
        !el.classList.contains('hidden') &&
        el.tabIndex >= 0,
    );
    if (items.length === 0) return;
    const active = document.activeElement as HTMLElement | null;
    const cur = active ? items.indexOf(active) : -1;
    const delta = dir === 'right' || dir === 'down' ? 1 : -1;
    const next = cur < 0 ? 0 : (cur + delta + items.length) % items.length;
    items[next].focus();
  }

  // ---------------------------------------------------------------------------
  // Settings → CSS + touch layout
  // ---------------------------------------------------------------------------
  setSettings(s: Settings): void {
    this.settings = s;
    this.applySettings(s);
  }

  private applySettings(s: Settings): void {
    const style = document.documentElement.style;
    style.setProperty('--text-scale', String(s.textScale));
    style.setProperty('--touch-scale', String(s.touchScale));
    style.setProperty('--touch-opacity', String(s.touchOpacity));
    const app = document.getElementById('app');
    if (app) {
      app.classList.toggle('hc', s.highContrast);
      app.classList.toggle('reduced-motion', s.reducedMotion);
    }
    this.touch.classList.toggle('right-hand', s.touchLeftHanded);
    this.touch.style.setProperty('--touch-scale', String(s.touchScale));
    this.renderTouch();
  }

  /** Called by the app when touch-capable or touchAlways; visible only during play. */
  setTouchVisible(v: boolean): void {
    this.touchWanted = v;
    this.updateTouchVisibility();
  }

  private updateTouchVisibility(): void {
    const show =
      this.touchWanted && this.screenName === 'none' && (this.settings.touchAlways || this.touchCapable);
    this.touch.classList.toggle('hidden', !show);
    if (!show) this.releaseTouch();
  }

  private releaseTouch(): void {
    this.stickPointer = null;
    this.dpadPointers.clear();
    this.jumpPointer = null;
    this.slidePointer = null;
    this.input.clearTouch();
  }

  private renderTouch(): void {
    const s = this.settings;
    const wasHidden = this.touch.classList.contains('hidden');
    let html = '';
    if (s.touchLayout === 'dpad') {
      html += `<div class="pad-zone" style="transform:scale(var(--touch-scale));transform-origin:bottom left"><div class="dpad">
        <button class="tbtn up" data-touch="up" aria-label="Up">▲</button>
        <button class="tbtn down" data-touch="down" aria-label="Down">▼</button>
        <button class="tbtn left" data-touch="left" aria-label="Left">◀</button>
        <button class="tbtn right" data-touch="right" aria-label="Right">▶</button>
      </div></div>`;
    } else {
      html += `<div class="pad-zone" style="transform:scale(var(--touch-scale));transform-origin:bottom left"><div class="joystick" data-touch="stick"><div class="knob"></div></div></div>`;
    }
    html += `<div class="btns-zone" style="transform:scale(var(--touch-scale))">
      <button class="tbtn slide" data-touch="slide" aria-label="Slide">SLIDE</button>
      <button class="tbtn jump" data-touch="jump" aria-label="Jump">JUMP</button>
    </div>`;
    this.touch.innerHTML = html;
    this.touch.classList.toggle('hidden', wasHidden);
  }

  // ---------------------------------------------------------------------------
  // Touch pointer handling
  // ---------------------------------------------------------------------------
  private touchTarget(e: PointerEvent): HTMLElement | null {
    const t = e.target as HTMLElement | null;
    return t ? t.closest('[data-touch]') : null;
  }

  private onPointerDown = (e: PointerEvent): void => {
    const btn = this.touchTarget(e);
    if (!btn || !this.touch.contains(btn)) return;
    e.preventDefault();
    const kind = btn.dataset.touch!;
    const touch = this.touch;
    if (kind === 'stick') {
      this.stickPointer = e.pointerId;
      try {
        (btn as HTMLElement).setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
      this.updateStick(btn as HTMLElement, e);
      return;
    }
    try {
      (btn as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    btn.classList.add('active');
    if (kind === 'jump') {
      this.jumpPointer = e.pointerId;
      this.input.setTouchState({ jump: true });
    } else if (kind === 'slide') {
      this.slidePointer = e.pointerId;
      this.input.setTouchState({ slide: true });
    } else {
      this.dpadPointers.set(e.pointerId, kind as InputAction);
      this.syncDpad();
    }
    void touch;
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (this.stickPointer !== e.pointerId) return;
    const stick = this.touch.querySelector('[data-touch="stick"]') as HTMLElement | null;
    if (stick) this.updateStick(stick, e);
  };

  private onPointerUp = (e: PointerEvent): void => {
    const id = e.pointerId;
    if (this.stickPointer === id) {
      this.stickPointer = null;
      const stick = this.touch.querySelector('[data-touch="stick"]') as HTMLElement | null;
      if (stick) (stick.querySelector('.knob') as HTMLElement).style.transform = '';
      this.input.setTouchState({ left: false, right: false, up: false, down: false });
    }
    if (this.jumpPointer === id) {
      this.jumpPointer = null;
      this.input.setTouchState({ jump: false });
      this.touch.querySelector('[data-touch="jump"]')?.classList.remove('active');
    }
    if (this.slidePointer === id) {
      this.slidePointer = null;
      this.input.setTouchState({ slide: false });
      this.touch.querySelector('[data-touch="slide"]')?.classList.remove('active');
    }
    if (this.dpadPointers.delete(id)) {
      this.syncDpad();
    }
  };

  private syncDpad(): void {
    const held = new Set(this.dpadPointers.values());
    this.input.setTouchState({
      left: held.has('left'),
      right: held.has('right'),
      up: held.has('up'),
      down: held.has('down'),
    });
    for (const dir of ['left', 'right', 'up', 'down'] as const) {
      this.touch.querySelector(`[data-touch="${dir}"]`)?.classList.toggle('active', held.has(dir));
    }
  }

  private updateStick(stick: HTMLElement, e: PointerEvent): void {
    const r = stick.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const max = r.width / 2;
    let dx = (e.clientX - cx) / max;
    let dy = (e.clientY - cy) / max;
    const len = Math.hypot(dx, dy);
    if (len > 1) {
      dx /= len;
      dy /= len;
    }
    const knob = stick.querySelector('.knob') as HTMLElement;
    knob.style.transform = `translate(${(dx * max * 0.55).toFixed(1)}px, ${(dy * max * 0.55).toFixed(1)}px)`;
    const dead = 0.3;
    this.input.setTouchState({ left: dx < -dead, right: dx > dead, up: dy < -dead, down: dy > dead });
  }

  // ---------------------------------------------------------------------------
  // HUD
  // ---------------------------------------------------------------------------
  private buildHud(): void {
    const hearts = BASE + 'ui/hearts.png';
    const icons = BASE + 'ui/icons.png';
    this.hud.innerHTML = `
      <div class="hud-top">
        <div class="hud-left">
          <div class="hearts" data-ref="hearts" style="--heart-url:url('${hearts}')"></div>
          <div class="lives" title="Lives"><span class="icon life" style="background-image:url('${icons}')"></span><span data-ref="lives">5</span></div>
          <span class="hud-diff" data-ref="diff">Standard</span>
        </div>
        <div class="hud-centre">
          <div class="hud-timer"><span class="icon clock" style="background-image:url('${icons}')"></span><span data-ref="time">0:00.0</span></div>
          <div class="boss-bar hidden" data-ref="bossbar">
            <div class="label">Captain Blubber</div>
            <div class="track" data-ref="bosspips"></div>
          </div>
        </div>
        <div class="hud-right">
          <div class="hud-chip" title="Pebble-gems"><span class="icon pebble" style="background-image:url('${icons}')"></span><span data-ref="pebbles">0</span><span class="sub">/ <span data-ref="pebblesTotal">0</span></span></div>
          <div class="hud-chip" title="Score"><span class="icon star" style="background-image:url('${icons}')"></span><span data-ref="score">0</span></div>
          <button class="icon-btn" data-action="pause" aria-label="Pause" title="Pause (Esc)">II</button>
        </div>
      </div>
      <div class="hud-banner" data-ref="banner"></div>
      <div class="hud-toast" data-ref="toast"></div>`;
  }

  private ref<T extends HTMLElement = HTMLElement>(name: string): T {
    return this.hud.querySelector(`[data-ref="${name}"]`) as T;
  }

  setHudVisible(v: boolean): void {
    this.hud.classList.toggle('hidden', !v);
  }

  updateHud(s: HUDState): void {
    const key = `${s.hearts}|${s.maxHearts}|${s.lives}|${s.difficulty}|${s.pebbles}|${s.pebblesTotal}|${s.score}|${Math.floor(s.time * 10)}|${s.bossHp}|${s.bossMax}|${s.bossActive}`;
    if (key === this.hudCache) return;
    this.hudCache = key;
    const hearts = this.ref('hearts');
    if (hearts.dataset.key !== `${s.hearts}|${s.maxHearts}`) {
      hearts.dataset.key = `${s.hearts}|${s.maxHearts}`;
      let h = '';
      for (let i = 0; i < s.maxHearts; i++)
        h += `<span class="heart ${i < s.hearts ? 'full' : 'empty'}"></span>`;
      hearts.innerHTML = h;
    }
    this.ref('lives').textContent = s.lives < 0 ? '∞' : String(s.lives);
    const diff = this.ref('diff');
    diff.textContent = DIFFICULTIES[s.difficulty].label;
    diff.classList.toggle('easy', s.difficulty === 'easy');
    this.ref('time').textContent = fmtTime(s.time);
    this.ref('pebbles').textContent = String(s.pebbles);
    this.ref('pebblesTotal').textContent = String(s.pebblesTotal);
    this.ref('score').textContent = String(s.score);
    const bar = this.ref('bossbar');
    bar.classList.toggle('hidden', !s.bossActive);
    if (s.bossActive) {
      const pips = this.ref('bosspips');
      if (pips.dataset.k !== `${s.bossHp}|${s.bossMax}`) {
        pips.dataset.k = `${s.bossHp}|${s.bossMax}`;
        let h = '';
        for (let i = 0; i < s.bossMax; i++) h += `<span class="pip ${i < s.bossHp ? 'on' : ''}"></span>`;
        pips.innerHTML = h;
      }
    }
  }

  toast(text: string, ms = 3800): void {
    const t = this.ref('toast');
    t.textContent = text;
    t.classList.add('show');
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => t.classList.remove('show'), ms);
  }

  banner(text: string, ms = 2000, danger = false): void {
    const b = this.ref('banner');
    b.textContent = text;
    b.classList.toggle('danger', danger);
    b.classList.add('show');
    if (this.bannerTimer !== null) window.clearTimeout(this.bannerTimer);
    this.bannerTimer = window.setTimeout(() => b.classList.remove('show'), ms);
  }

  setIntroCaption(text: string, index: number, total: number, canSkip: boolean): void {
    const cap = this.screen.querySelector('[data-ref="introCaption"]');
    if (cap) cap.textContent = text;
    const dots = this.screen.querySelector('[data-ref="introDots"]');
    if (dots) {
      dots.innerHTML = Array.from(
        { length: total },
        (_, i) => `<span class="intro-dot ${i === index ? 'on' : ''}"></span>`,
      ).join('');
    }
    const skip = this.screen.querySelector('[data-action="skipIntro"]') as HTMLElement | null;
    if (skip) skip.classList.toggle('hidden', !canSkip);
  }

  // ---------------------------------------------------------------------------
  // Screens
  // ---------------------------------------------------------------------------
  get currentScreen(): ScreenName {
    return this.screenName;
  }

  setHasRun(v: boolean): void {
    this.hasRun = v;
  }

  showScreen(name: ScreenName): void {
    this.screenName = name;
    this.screen.innerHTML = '';
    this.screen.className = '';
    switch (name) {
      case 'none':
        break;
      case 'title':
        this.renderTitle();
        break;
      case 'howto':
        this.renderHowTo();
        break;
      case 'settings':
        this.renderSettings();
        break;
      case 'pause':
        this.renderPause();
        break;
      case 'results':
        if (this.lastSummary) this.showResults(this.lastSummary);
        break;
      case 'gameover':
        if (this.lastSummary) this.showGameOver(this.lastSummary);
        break;
      case 'intro':
        this.renderIntro();
        break;
    }
    this.updateTouchVisibility();
    // Move focus to the first button for keyboard users
    const first = this.screen.querySelector('button') as HTMLButtonElement | null;
    if (first) window.setTimeout(() => first.focus({ preventScroll: true }), 0);
  }

  private keyLine(): string {
    const kb = this.settings.keyBindings;
    return `<kbd>${prettyCode(kb.left)}</kbd> <kbd>${prettyCode(kb.right)}</kbd> move · <kbd>${prettyCode(kb.jump)}</kbd> jump / leap · <kbd>${prettyCode(kb.slide)}</kbd> slide · <kbd>${prettyCode(kb.pause)}</kbd> pause`;
  }

  private renderTitle(): void {
    this.screen.className = 'screen clear';
    this.screen.innerHTML = `<div id="screen-title" class="screen clear" style="position:absolute;inset:0">
      <div class="title-wrap">
        <img class="title-logo" src="${BASE}ui/logo.png" alt="Pebble the Penguin — Frostfall Coast">
        <div class="title-menu">
          ${this.hasRun ? '<button class="btn primary" data-action="continue">Continue</button>' : ''}
          <button class="btn ${this.hasRun ? '' : 'primary'}" data-action="new-standard">New Game · Standard</button>
          <button class="btn" data-action="new-easy">New Game · Easy</button>
          <button class="btn" data-action="howto">How to Play</button>
          <button class="btn" data-action="settings">Settings</button>
        </div>
        <div class="title-foot">${this.keyLine()}<br>Standard: 3 hearts, 5 lives · Easy: 5 hearts, checkpoint rollback · Gamepad &amp; touch ready</div>
      </div>
    </div>`;
  }

  private renderHowTo(): void {
    const kb = this.settings.keyBindings;
    this.screen.innerHTML = `<div class="panel" role="dialog" aria-label="How to play">
      <button class="btn small overlay-close" data-action="back">✕</button>
      <h2>How to Play</h2>
      <p><b>Move</b> with <kbd>${prettyCode(kb.left)}</kbd> / <kbd>${prettyCode(kb.right)}</kbd>. Pebble builds momentum on slopes — tuck into a <b>slide</b> (<kbd>${prettyCode(kb.slide)}</kbd>) for extra speed and to smash Frostbots, Snowhoppers and dazed Aqua Bots.</p>
      <p><b>Jump</b> with <kbd>${prettyCode(kb.jump)}</kbd> (hold for height). In the air press <b>Slide</b> (<kbd>${prettyCode(kb.slide)}</kbd>) again to <b>dive</b> — dive onto enemies or into water. Diving is one per jump.</p>
      <p><b>Water:</b> swim with the direction keys — <kbd>${prettyCode(kb.up)}</kbd> lifts you to the surface. Press <kbd>${prettyCode(kb.jump)}</kbd> at the surface to <b>leap out</b> of a bay onto the ledge. There is no oxygen limit.</p>
      <p><b>Loops &amp; halfpipes</b> need speed: slide down, carry momentum through the bowl and pop out the other side.</p>
      <p><b>Routes:</b> Frostfall Express (main), Glacier Heights (upper) and Sapphire Depths (lower) weave together at two checkpoints, then meet for the Harbour Chase and the boss: Captain Blubber's ice-drilling hovercraft.</p>
      <p><b>Boss:</b> dodge the sweep, snowball volley and drill shockwaves — when the machine is dazed and smoking (recovery), touch it to land a hit. Only one hit per window, five hits to win.</p>
      <div class="btn-row"><button class="btn primary" data-action="back">Got it</button></div>
    </div>`;
  }

  private setRow(key: string, label: string, control: string): string {
    return `<div class="set-row"><label for="set-${key}">${label}</label>${control}</div>`;
  }

  private renderSettings(): void {
    const s = this.settings;
    const range = (key: keyof Settings, min: number, max: number, step: number): string =>
      `<input id="set-${key}" type="range" data-setting="${key}" min="${min}" max="${max}" step="${step}" value="${s[key] as number}">`;
    const check = (key: keyof Settings): string =>
      `<input id="set-${key}" type="checkbox" data-setting="${key}" ${s[key] ? 'checked' : ''}>`;
    const select = (key: keyof Settings, opts: [string, string][]): string =>
      `<select id="set-${key}" data-setting="${key}">${opts.map(([v, l]) => `<option value="${v}" ${s[key] === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
    const keys = KEY_ACTIONS.map(
      (a) =>
        `<button class="btn small key-btn ${this.listeningKey === a ? 'listening' : ''}" data-action="rebind" data-key="${a}" aria-label="Keyboard ${KEY_LABELS[a]}: ${prettyCode(s.keyBindings[a])}">${this.listeningKey === a ? 'Press…' : prettyCode(s.keyBindings[a])}</button>`,
    ).join('');
    const pads = PAD_ACTIONS.map(
      (a) =>
        `<button class="btn small key-btn ${this.listeningPad === a ? 'listening' : ''}" data-action="rebindPad" data-pad="${a}" aria-label="Gamepad ${PAD_LABELS[a]}: ${prettyPad(s.padBindings[a])}">${this.listeningPad === a ? 'Press…' : prettyPad(s.padBindings[a])}</button>`,
    ).join('');
    this.screen.innerHTML = `<div class="panel settings" role="dialog" aria-label="Settings">
      <button class="btn small overlay-close" data-action="back">✕</button>
      <h2>Settings</h2>
      <div class="set-grid">
        <div>
          <h3>Display</h3>
          ${this.setRow(
            'renderQuality',
            'Render quality',
            select('renderQuality', [
              ['auto', 'Auto'],
              ['low', 'Low'],
              ['medium', 'Medium'],
              ['high', 'High'],
            ]),
          )}
          ${this.setRow('textScale', 'Text size', range('textScale', 0.85, 1.6, 0.05))}
          ${this.setRow('reducedMotion', 'Reduced motion', check('reducedMotion'))}
          ${this.setRow('screenShake', 'Screen shake', check('screenShake'))}
          ${this.setRow('highContrast', 'High contrast UI', check('highContrast'))}
          <h3>Audio</h3>
          ${this.setRow('muted', 'Mute all', check('muted'))}
          ${this.setRow('masterVolume', 'Master volume', range('masterVolume', 0, 1, 0.05))}
          ${this.setRow('musicVolume', 'Music volume', range('musicVolume', 0, 1, 0.05))}
          ${this.setRow('sfxVolume', 'SFX volume', range('sfxVolume', 0, 1, 0.05))}
        </div>
        <div>
          <h3>Controls</h3>
          ${this.setRow('toggleSlide', 'Toggle-to-slide assist', check('toggleSlide'))}
          <div class="set-note">Keyboard: click a key, then press the new key. Gamepad: left stick / d-pad always move; click a pad button, then press a button on the pad (if it was already in use, the two swap).</div>
          <div class="key-grid">${keys}</div>
          <div class="key-grid pad-grid">${pads}</div>
          <h3>Touch controls</h3>
          ${this.setRow(
            'touchLayout',
            'Layout',
            select('touchLayout', [
              ['joystick', 'Joystick'],
              ['dpad', 'D-pad'],
            ]),
          )}
          ${this.setRow('touchLeftHanded', 'Left-handed swap', check('touchLeftHanded'))}
          ${this.setRow('touchAlways', 'Always show', check('touchAlways'))}
          ${this.setRow('touchScale', 'Button size', range('touchScale', 0.7, 1.5, 0.05))}
          ${this.setRow('touchOpacity', 'Opacity', range('touchOpacity', 0.25, 1, 0.05))}
        </div>
      </div>
      <div class="btn-row">
        <button class="btn primary" data-action="back">Back</button>
        <button class="btn small" data-action="reset-settings">Reset defaults</button>
      </div>
    </div>`;
  }

  private renderPause(): void {
    this.screen.className = 'screen';
    this.screen.innerHTML = `<div class="panel" role="dialog" aria-label="Paused">
      <h2>Paused</h2>
      <p>The timer and the world are frozen.</p>
      <div style="display:flex;flex-direction:column;gap:0.1em">
        <button class="btn primary wide" data-action="resume">Resume</button>
        <button class="btn wide" data-action="settings">Settings</button>
        <button class="btn wide" data-action="restart">Restart Level</button>
        <button class="btn wide danger" data-action="quit">Quit to Title</button>
      </div>
    </div>`;
  }

  private renderIntro(): void {
    this.screen.className = 'screen clear';
    this.screen.innerHTML = `<div id="screen-intro" class="screen clear" style="position:absolute;inset:0">
      <div class="intro-box">
        <div class="intro-caption" data-ref="introCaption">…</div>
        <div class="intro-row">
          <div class="intro-dots" data-ref="introDots"></div>
          <button class="btn small hidden" data-action="skipIntro">Skip Intro »</button>
        </div>
      </div>
    </div>`;
  }

  showResults(summary: RunSummary): void {
    this.lastSummary = summary;
    this.screenName = 'results';
    const d = DIFFICULTIES[summary.difficulty];
    const pct = summary.pebblesTotal ? Math.round((summary.pebbles / summary.pebblesTotal) * 100) : 0;
    this.screen.className = 'screen';
    this.screen.innerHTML = `<div class="panel" role="dialog" aria-label="Results">
      <h2>Frostfall Coast Cleared!</h2>
      <p><span class="ribbon">${d.label}</span> &nbsp; Captain Blubber's hovercraft is scrap. Frostfall Coast is free.</p>
      <dl class="stats">
        <dt>Time</dt><dd>${fmtTime(summary.time)}</dd>
        <dt>Pebble-gems</dt><dd>${summary.pebbles} / ${summary.pebblesTotal} (${pct}%)</dd>
        <dt>Score</dt><dd>${summary.score}</dd>
        <dt>Hearts left</dt><dd>${summary.hearts} / ${summary.maxHearts}</dd>
        <dt>Lives left</dt><dd>${summary.lives < 0 ? '∞' : summary.lives}</dd>
        <dt>Falls &amp; knockouts</dt><dd>${summary.deaths}</dd>
        <dt>Boss health left</dt><dd>${summary.bossHp} / 5</dd>
      </dl>
      <div class="btn-row">
        <button class="btn primary" data-action="new-again">Play Again</button>
        <button class="btn" data-action="title">Return to Title</button>
      </div>
    </div>`;
    this.updateTouchVisibility();
  }

  showGameOver(summary: RunSummary): void {
    this.lastSummary = summary;
    this.screenName = 'gameover';
    this.screen.className = 'screen';
    this.screen.innerHTML = `<div class="panel" role="dialog" aria-label="Game over">
      <h2 class="gameover-title">Game Over — Slippery Situation</h2>
      <p>Pebble is out of lives for this attempt. Captain Blubber keeps the pebbles… for now.</p>
      <dl class="stats">
        <dt>Time</dt><dd>${fmtTime(summary.time)}</dd>
        <dt>Pebble-gems</dt><dd>${summary.pebbles} / ${summary.pebblesTotal}</dd>
        <dt>Score</dt><dd>${summary.score}</dd>
        <dt>Difficulty</dt><dd>${DIFFICULTIES[summary.difficulty].label}</dd>
      </dl>
      <div class="btn-row">
        <button class="btn primary" data-action="new-again">Try Again</button>
        <button class="btn" data-action="new-easy">Try Easy Mode</button>
        <button class="btn" data-action="title">Title</button>
      </div>
    </div>`;
    this.updateTouchVisibility();
  }

  private emitSettings(next: Settings): void {
    this.settings = next;
    this.applySettings(next);
    this.handlers.settingsChanged(next);
  }

  private mutate(fn: (s: Settings) => void): void {
    const clone: Settings = JSON.parse(JSON.stringify(this.settings));
    fn(clone);
    this.emitSettings(sanitizeSettings(clone));
  }

  private onClick = (e: Event): void => {
    const target = (e.target as HTMLElement).closest('[data-action]') as HTMLElement | null;
    if (!target) return;
    const action = target.dataset.action;
    switch (action) {
      case 'new-standard':
        this.handlers.newGame('standard');
        break;
      case 'new-easy':
        this.handlers.newGame('easy');
        break;
      case 'continue':
        this.handlers.continueRun();
        break;
      case 'howto':
        this.showScreen('howto');
        break;
      case 'settings':
        this.settingsReturn = this.screenName === 'pause' ? 'pause' : 'title';
        this.showScreen('settings');
        break;
      case 'back':
        this.input.cancelCapture();
        this.listeningKey = null;
        this.listeningPad = null;
        if (this.settingsReturn === 'pause' && this.screenName === 'settings') this.showScreen('pause');
        else this.showScreen(this.handlers ? 'title' : 'title');
        break;
      case 'reset-settings':
        this.input.cancelCapture();
        this.listeningKey = null;
        this.listeningPad = null;
        this.emitSettings(sanitizeSettings(JSON.parse(JSON.stringify(DEFAULT_SETTINGS))));
        this.renderSettings();
        break;
      case 'rebindPad': {
        const which = target.dataset.pad as PadAction;
        this.listeningKey = null;
        this.listeningPad = which;
        this.input.captureNextPad((btn) => {
          this.listeningPad = null;
          this.mutate((st) => {
            const pb = st.padBindings;
            const prev = pb[which];
            for (const a of PAD_ACTIONS) {
              if (a !== which && pb[a] === btn) pb[a] = prev;
            }
            pb[which] = btn;
          });
          if (this.screenName === 'settings') this.renderSettings();
        });
        this.renderSettings();
        break;
      }
      case 'rebind': {
        const key = target.dataset.key as InputAction;
        this.listeningKey = key;
        this.listeningPad = null;
        this.input.captureNextKey((code) => {
          this.listeningKey = null;
          this.mutate((s) => {
            const kb = s.keyBindings;
            const prev = kb[key];
            for (const a of KEY_ACTIONS) {
              if (a !== key && kb[a] === code) kb[a] = prev;
            }
            kb[key] = code;
          });
          if (this.screenName === 'settings') this.renderSettings();
        });
        this.renderSettings();
        break;
      }
      case 'resume':
        this.handlers.resume();
        break;
      case 'restart':
        this.handlers.restart();
        break;
      case 'quit':
        this.handlers.quitToTitle();
        break;
      case 'title':
        this.handlers.title();
        break;
      case 'new-again':
        this.handlers.newGame(this.lastSummary?.difficulty ?? 'standard');
        break;
      case 'skipIntro':
        this.handlers.skipIntro();
        break;
      case 'pause':
        this.handlers.pauseRequested();
        break;
      default:
        break;
    }
  };

  private onInput = (e: Event): void => {
    const t = e.target as HTMLInputElement | HTMLSelectElement | null;
    if (!t || !t.dataset || !t.dataset.setting) return;
    const key = t.dataset.setting as keyof Settings;
    if (t instanceof HTMLInputElement && t.type === 'checkbox') {
      const v = t.checked;
      this.mutate((s) => {
        (s[key] as unknown as boolean) = v;
      });
    } else if (t instanceof HTMLInputElement && t.type === 'range') {
      const v = Number(t.value);
      this.mutate((s) => {
        (s[key] as unknown as number) = v;
      });
    } else if (t instanceof HTMLSelectElement) {
      const v = t.value;
      this.mutate((s) => {
        (s[key] as unknown as string) = v;
      });
    }
  };
}

export { KEY_LABELS };
