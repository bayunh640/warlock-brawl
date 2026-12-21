import * as THREE from 'three';
import { DEFAULT_KEYBINDS, type KeybindMap } from '../config/settings.ts';

export class InputManager {
  private readonly pressedCodes = new Set<string>();
  private readonly mouseNdc = new THREE.Vector2(0, 0);
  private readonly raycaster = new THREE.Raycaster();
  private readonly groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly aimPoint = new THREE.Vector3(0, 0, 0);
  private readonly moveDir = new THREE.Vector3(0, 0, 0);

  private domElement: HTMLElement;
  private keybinds: KeybindMap = { ...DEFAULT_KEYBINDS };
  private gameActive = false;
  private hasPointerMoved = false;

  // 5 skill slots trigger queue (slot0..slot4) + 1 active consumable scroll slot
  private readonly slotPressed = [false, false, false, false, false];
  private readonly slotTriggered = [false, false, false, false, false];
  private consumableTriggered = false;

  private resetRequested = false;
  private volleyTestRequested = false;
  private forceShrinkRequested = false;
  private mapSwitchRequest: 'map0' | 'map1' | 'map2' | 'map3' | 'map4' | 'map5' | 'toggle' | null = null;

  constructor(domElement: HTMLElement, initialKeybinds?: KeybindMap) {
    this.domElement = domElement;
    if (initialKeybinds) {
      this.keybinds = { ...initialKeybinds };
    }
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    domElement.addEventListener('pointermove', this.onPointerMove);
    domElement.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointerup', this.onPointerUp);
    domElement.addEventListener('contextmenu', this.onContextMenu);
  }

  public setKeybinds(next: KeybindMap): void {
    this.keybinds = { ...next };
    this.clearState();
  }

  public setGameActive(active: boolean): void {
    this.gameActive = active;
    if (!active) {
      this.clearState();
    }
  }

  public clearState(): void {
    this.pressedCodes.clear();
    for (let i = 0; i < 5; i++) {
      this.slotPressed[i] = false;
      this.slotTriggered[i] = false;
    }
    this.consumableTriggered = false;
    this.resetRequested = false;
    this.volleyTestRequested = false;
    this.forceShrinkRequested = false;
    this.mapSwitchRequest = null;
  }

  public getMoveDirection(): THREE.Vector3 {
    if (!this.gameActive) {
      this.moveDir.set(0, 0, 0);
      return this.moveDir;
    }

    let x = 0;
    let z = 0;

    if (this.pressedCodes.has(this.keybinds.moveUp) || this.pressedCodes.has('ArrowUp')) z -= 1;
    if (this.pressedCodes.has(this.keybinds.moveDown) || this.pressedCodes.has('ArrowDown')) z += 1;
    if (this.pressedCodes.has(this.keybinds.moveLeft) || this.pressedCodes.has('ArrowLeft')) x -= 1;
    if (this.pressedCodes.has(this.keybinds.moveRight) || this.pressedCodes.has('ArrowRight')) x += 1;

    const len = Math.hypot(x, z);
    if (len > 0) {
      this.moveDir.set(x / len, 0, z / len);
    } else {
      this.moveDir.set(0, 0, 0);
    }
    return this.moveDir;
  }

  public updateAimPoint(camera: THREE.Camera): THREE.Vector3 {
    if (!this.hasPointerMoved) {
      return this.aimPoint;
    }
    this.raycaster.setFromCamera(this.mouseNdc, camera);
    this.raycaster.ray.intersectPlane(this.groundPlane, this.aimPoint);
    this.aimPoint.y = 0;
    return this.aimPoint;
  }

  public consumeSlotTrigger(slotIndex: number): boolean {
    if (!this.gameActive) return false;
    // Slot 0 (Fireball) also supports holding mouse/key for smooth casting
    if (slotIndex === 0 && this.slotPressed[0]) {
      this.slotTriggered[0] = false;
      return true;
    }
    if (!this.slotTriggered[slotIndex]) return false;
    this.slotTriggered[slotIndex] = false;
    return true;
  }

  public consumeConsumableTrigger(): boolean {
    if (!this.gameActive || !this.consumableTriggered) return false;
    this.consumableTriggered = false;
    return true;
  }

  public consumeResetRequest(): boolean {
    if (!this.resetRequested) return false;
    this.resetRequested = false;
    return true;
  }

  public consumeVolleyTestRequest(): boolean {
    if (!this.volleyTestRequested) return false;
    this.volleyTestRequested = false;
    return true;
  }

  public consumeForceShrinkRequest(): boolean {
    if (!this.forceShrinkRequested) return false;
    this.forceShrinkRequested = false;
    return true;
  }

  public consumeMapSwitchRequest(): 'map0' | 'map1' | 'map2' | 'map3' | 'map4' | 'map5' | 'toggle' | null {
    const req = this.mapSwitchRequest;
    this.mapSwitchRequest = null;
    return req;
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    this.domElement.removeEventListener('pointermove', this.onPointerMove);
    this.domElement.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointerup', this.onPointerUp);
    this.domElement.removeEventListener('contextmenu', this.onContextMenu);
  }

  private handleCodeDown(code: string, isRepeat: boolean): void {
    if (!this.gameActive) return;

    this.pressedCodes.add(code);
    const slotCodes = [
      this.keybinds.slot0,
      this.keybinds.slot1,
      this.keybinds.slot2,
      this.keybinds.slot3,
      this.keybinds.slot4,
    ];
    for (let i = 0; i < 5; i++) {
      if (slotCodes[i] === code) {
        this.slotPressed[i] = true;
        if (!isRepeat) {
          this.slotTriggered[i] = true;
        }
      }
    }

    if (!isRepeat && code === this.keybinds.consumable) {
      this.consumableTriggered = true;
    }

    if (!isRepeat) {
      if (code === 'KeyR') this.resetRequested = true;
      else if (code === 'KeyT') this.volleyTestRequested = true;
      else if (code === 'KeyX') this.forceShrinkRequested = true;
      else if (code === 'Digit1') this.mapSwitchRequest = 'map0';
      else if (code === 'Digit2') this.mapSwitchRequest = 'map1';
      else if (code === 'Digit3') this.mapSwitchRequest = 'map2';
      else if (code === 'Digit4') this.mapSwitchRequest = 'map3';
      else if (code === 'Digit5') this.mapSwitchRequest = 'map4';
      else if (code === 'Digit6') this.mapSwitchRequest = 'map5';
      else if (code === 'KeyM') this.mapSwitchRequest = 'toggle';
    }
  }

  private handleCodeUp(code: string): void {
    this.pressedCodes.delete(code);
    const slotCodes = [
      this.keybinds.slot0,
      this.keybinds.slot1,
      this.keybinds.slot2,
      this.keybinds.slot3,
      this.keybinds.slot4,
    ];
    for (let i = 0; i < 5; i++) {
      if (slotCodes[i] === code) {
        this.slotPressed[i] = false;
      }
    }
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (this.gameActive && event.code === 'Space') {
      event.preventDefault();
    }
    this.handleCodeDown(event.code, event.repeat);
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.handleCodeUp(event.code);
  };

  private readonly onBlur = (): void => {
    this.clearState();
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    const rect = this.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.mouseNdc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.mouseNdc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    this.hasPointerMoved = true;
  };

  private readonly onPointerDown = (event: PointerEvent): void => {
    this.onPointerMove(event);
    this.handleCodeDown(`Mouse${event.button}`, false);
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    this.handleCodeUp(`Mouse${event.button}`);
  };

  private readonly onContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
  };
}
