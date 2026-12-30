import type { PlayerControlState } from '../shared/types';

export interface InputActionCallbacks {
  onInteract?: () => void;
  onToggleCamera?: () => void;
  onHorn?: () => void;
  onPauseToggle?: () => void;
  onMapToggle?: () => void;
  onFirstGesture?: () => void;
}

const PREVENT_DEFAULT_CODES = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
]);

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/**
 * Contrôleur d'entrées clavier (KeyboardEvent.code : ZQSD sur AZERTY et WASD sur QWERTY
 * automatiquement, + flèches) fusionné proprement avec les contrôles tactiles Mobile-First.
 */
export class InputController {
  private readonly pressed = new Set<string>();
  private readonly callbacks: InputActionCallbacks;

  private touchState: Partial<PlayerControlState> = {};
  private attached = false;

  constructor(callbacks: InputActionCallbacks = {}) {
    this.callbacks = callbacks;
    this.attach();
  }

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    if (isEditableElement(e.target)) {
      return;
    }

    this.callbacks.onFirstGesture?.();

    if (PREVENT_DEFAULT_CODES.has(e.code)) {
      e.preventDefault();
    }

    const isFreshPress = !this.pressed.has(e.code);
    this.pressed.add(e.code);

    if (!isFreshPress) {
      return;
    }

    switch (e.code) {
      case 'KeyE':
        this.callbacks.onInteract?.();
        break;
      case 'KeyC':
        this.callbacks.onToggleCamera?.();
        break;
      case 'KeyH':
        this.callbacks.onHorn?.();
        break;
      case 'Escape':
      case 'KeyP':
        this.callbacks.onPauseToggle?.();
        break;
      case 'KeyM':
        this.callbacks.onMapToggle?.();
        break;
      default:
        break;
    }
  };

  private readonly handleKeyUp = (e: KeyboardEvent): void => {
    this.pressed.delete(e.code);
  };

  private readonly handleBlur = (): void => {
    this.pressed.clear();
  };

  private readonly handlePointerDown = (): void => {
    this.callbacks.onFirstGesture?.();
  };

  public attach(): void {
    if (this.attached) {
      return;
    }
    this.attached = true;
    window.addEventListener('keydown', this.handleKeyDown, { passive: false });
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    window.addEventListener('pointerdown', this.handlePointerDown, { passive: true });
  }

  public setTouchControls(partial: Partial<PlayerControlState>): void {
    this.callbacks.onFirstGesture?.();
    this.touchState = { ...this.touchState, ...partial };
  }

  public clearTouchControls(): void {
    this.touchState = {};
  }

  public getState(): PlayerControlState {
    const keyThrottle = this.pressed.has('KeyW') || this.pressed.has('ArrowUp') ? 1 : 0;
    const keyBrake = this.pressed.has('KeyS') || this.pressed.has('ArrowDown') ? 1 : 0;
    const keyLeft = this.pressed.has('KeyA') || this.pressed.has('ArrowLeft') ? 1 : 0;
    const keyRight = this.pressed.has('KeyD') || this.pressed.has('ArrowRight') ? 1 : 0;

    // Steer convention : +1 gauche, -1 droite
    const keySteer = keyLeft - keyRight;
    const keyMoveX = keyRight - keyLeft;
    const keyMoveZ = keyThrottle - keyBrake;

    const keyBoost = this.pressed.has('ShiftLeft') || this.pressed.has('ShiftRight');
    const keyHandbrake = this.pressed.has('Space');
    const keyHorn = this.pressed.has('KeyH');
    const keyInteract = this.pressed.has('KeyE');
    const keyToggleCam = this.pressed.has('KeyC');

    const touchThrottle = this.touchState.throttle ?? 0;
    const touchBrake = this.touchState.brake ?? 0;
    const touchSteer = this.touchState.steer ?? 0;
    const touchMoveX = this.touchState.moveX ?? 0;
    const touchMoveZ = this.touchState.moveZ ?? 0;

    return {
      throttle: Math.max(keyThrottle, Math.max(0, Math.min(1, touchThrottle))),
      brake: Math.max(keyBrake, Math.max(0, Math.min(1, touchBrake))),
      steer: Math.abs(touchSteer) > 0.05 ? Math.max(-1, Math.min(1, touchSteer)) : keySteer,
      boost: keyBoost || Boolean(this.touchState.boost),
      handbrake: keyHandbrake || Boolean(this.touchState.handbrake),
      horn: keyHorn || Boolean(this.touchState.horn),
      interact: keyInteract || Boolean(this.touchState.interact),
      toggleCamera: keyToggleCam || Boolean(this.touchState.toggleCamera),
      moveX:
        Math.abs(touchMoveX) > 0.05
          ? Math.max(-1, Math.min(1, touchMoveX))
          : keyMoveX,
      moveZ:
        Math.abs(touchMoveZ) > 0.05
          ? Math.max(-1, Math.min(1, touchMoveZ))
          : keyMoveZ,
    };
  }

  public dispose(): void {
    if (!this.attached) {
      return;
    }
    this.attached = false;
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    window.removeEventListener('pointerdown', this.handlePointerDown);
    this.pressed.clear();
    this.touchState = {};
  }
}
