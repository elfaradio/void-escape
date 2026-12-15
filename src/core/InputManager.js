/**
 * InputManager
 * ---------------------------------------------------------------------------
 * Tracks keyboard state using KeyboardEvent.code (layout independent) and maps
 * physical keys to game actions. Supports both "is held" queries (movement,
 * firing, boost) and "was pressed this frame" edge detection (toggles such as
 * pause, camera, shield, mute).
 */

export const BINDINGS = {
  up: ['KeyW', 'ArrowUp'],
  down: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  fire: ['Space'],
  boost: ['ShiftLeft', 'ShiftRight'],
  rollLeft: ['KeyQ'],
  rollRight: ['KeyE'],
  shield: ['KeyR'],
  ability: ['KeyF'],
  camera: ['KeyC'],
  pause: ['Escape', 'KeyP'],
  mute: ['KeyM'],
  confirm: ['Enter', 'NumpadEnter'],
};

const GAME_CODES = new Set(Object.values(BINDINGS).flat());

export class InputManager {
  constructor() {
    this.down = new Set();
    this.pressed = new Set();
    this.enabled = true;
    this._listeners = [];

    const onKeyDown = (e) => {
      const target = e.target;
      const isFormField = target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA');
      // Stop the page from scrolling with Space / arrows while flying.
      if (GAME_CODES.has(e.code) && !isFormField && (e.code === 'Space' || e.code.startsWith('Arrow'))) {
        e.preventDefault();
      }
      if (!this.down.has(e.code)) this.pressed.add(e.code);
      this.down.add(e.code);
    };
    const onKeyUp = (e) => {
      this.down.delete(e.code);
    };
    const onBlur = () => {
      this.down.clear();
    };
    this._add(window, 'keydown', onKeyDown);
    this._add(window, 'keyup', onKeyUp);
    this._add(window, 'blur', onBlur);
  }

  _add(target, type, fn) {
    target.addEventListener(type, fn);
    this._listeners.push(() => target.removeEventListener(type, fn));
  }

  /** True while any key bound to `action` is held. */
  isDown(action) {
    if (!this.enabled) return false;
    const codes = BINDINGS[action];
    for (let i = 0; i < codes.length; i++) if (this.down.has(codes[i])) return true;
    return false;
  }

  /** True only on the frame a key bound to `action` went down. */
  wasPressed(action) {
    const codes = BINDINGS[action];
    for (let i = 0; i < codes.length; i++) if (this.pressed.has(codes[i])) return true;
    return false;
  }

  /** Horizontal/vertical axes in [-1, 1]. */
  axisX() {
    return (this.isDown('right') ? 1 : 0) - (this.isDown('left') ? 1 : 0);
  }

  axisY() {
    return (this.isDown('up') ? 1 : 0) - (this.isDown('down') ? 1 : 0);
  }

  /** Must be called once at the end of every frame. */
  endFrame() {
    this.pressed.clear();
  }

  releaseAll() {
    this.down.clear();
    this.pressed.clear();
  }

  dispose() {
    for (const off of this._listeners) off();
    this._listeners.length = 0;
  }
}
