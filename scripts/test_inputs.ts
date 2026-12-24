import assert from 'node:assert/strict';
import {
  DEFAULT_KEYBINDS,
  isBindableCode,
  loadPersistedSettings,
  savePersistedSettings,
  settingsNotice,
} from '../src/config/settings.ts';
import { InputManager } from '../src/core/InputManager.ts';

const page = new EventTarget();
Object.defineProperty(globalThis, 'window', { value: page });
let raw = '';
Object.defineProperty(page, 'localStorage', {
  configurable: true,
  value: {
    getItem: () => raw,
    setItem: (_: string, value: string) => { raw = value; },
  },
});

assert.ok(Object.values(DEFAULT_KEYBINDS).every(isBindableCode));
for (const key of ['KeyR', 'KeyM', 'KeyX', 'Digit1', 'Digit6', 'ArrowLeft', 'Escape', '', '<b>']) {
  assert.equal(isBindableCode(key), false, key);
}
raw = JSON.stringify({
  selectedHero: 'gpt_chan',
  loadout: ['flame_walk', 'blackhole', 'ice_bolt', 'reflect'],
  keybinds: { slot1: 'KeyE' },
});
const settings = loadPersistedSettings();
assert.deepEqual(settings.loadout, ['meteor', 'arcane_collapse', 'ice_bolt', 'reflect']);
assert.deepEqual(settings.keybinds, DEFAULT_KEYBINDS);
assert.equal(settings.selectedHero, 'gpt_chan');
assert.ok(settingsNotice);
settings.keybinds.slot1 = 'KeyZ';
savePersistedSettings(settings);
assert.deepEqual(loadPersistedSettings(), settings);
assert.equal(settingsNotice, '');
raw = '{';
assert.deepEqual(loadPersistedSettings().keybinds, DEFAULT_KEYBINDS);
assert.ok(settingsNotice);
Object.defineProperty(page, 'localStorage', {
  get() { throw new DOMException('disabled', 'SecurityError'); },
});
assert.deepEqual(loadPersistedSettings().keybinds, DEFAULT_KEYBINDS);
savePersistedSettings(settings);
assert.ok(settingsNotice);

const canvas = Object.assign(new EventTarget(), {
  getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 480 }),
});
const input = new InputManager(canvas as unknown as HTMLElement);
input.setGameActive(true);
function mouse(type: 'mousedown' | 'mouseup', button: number) {
  (type === 'mousedown' ? canvas : page).dispatchEvent(
    Object.assign(new Event(type), { clientX: 240, clientY: 120, button }),
  );
}
mouse('mousedown', 0);
mouse('mousedown', 2);
assert.ok(input.consumeSlotTrigger(0));
assert.ok(input.consumeSlotTrigger(3));
assert.equal(input.consumeSlotTrigger(3), false);
mouse('mouseup', 2);
assert.ok(input.consumeSlotTrigger(0));
mouse('mouseup', 0);
assert.equal(input.consumeSlotTrigger(0), false);
page.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyM', ctrlKey: true }));
assert.equal(input.consumeMapSwitchRequest(), null);
page.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyW' }));
assert.equal(input.getMoveDirection().z, -1);
page.dispatchEvent(new Event('blur'));
assert.equal(input.getMoveDirection().z, 0);
mouse('mousedown', 0);
input.setGameActive(false);
input.setGameActive(true);
assert.equal(input.consumeSlotTrigger(0), false);
input.dispose();
mouse('mousedown', 0);
assert.equal(input.consumeSlotTrigger(0), false);
console.log('✓ Settings migration, restricted storage, reserved keys, mouse chords, blur and pause');
