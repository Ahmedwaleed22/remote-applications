import assert from 'node:assert/strict';
import test from 'node:test';
import { ClipboardInput, applePlatform, shortcutFor } from '../scripts/clipboardInput.js';

// Just enough DOM for the clipboard's hidden field.
const element = (tagName) => ({
  tagName, style: {}, listeners: {},
  setAttribute() {}, remove() {}, append() {}, removeEventListener() {},
  addEventListener(type, listener) { this.listeners[type] = listener; },
  focus() { globalThis.document.activeElement = this; },
  blur() { globalThis.document.activeElement = null; },
});
globalThis.document = { activeElement: null, createElement: element };

// rfb records what reaches Chrome, the way noVNC's client sends it.
const fakeRfb = () => ({
  sent: [],
  clipboardPasteFrom(text) { this.sent.push(['clipboard', text]); },
  sendKey(keysym, code, down) { this.sent.push([keysym, down]); },
  focus() { globalThis.document.activeElement = 'canvas'; },
});
const CTRL = 0xffe3;

const key = (init) => ({
  key: '', code: '', ctrlKey: false, metaKey: false, altKey: false, target: { tagName: 'CANVAS' },
  stopped: false, prevented: false,
  stopPropagation() { this.stopped = true; },
  preventDefault() { this.prevented = true; },
  ...init,
});

const setup = ({ apple = false, clipboard = {}, ClipboardItem } = {}) => {
  const root = element('DIV');
  const rfb = fakeRfb();
  const offers = [];
  const input = new ClipboardInput(root, () => rfb, { apple, clipboard, ClipboardItem, onOffer: (offered) => offers.push(offered) });
  return { input, rfb, offers, keydown: (event) => root.listeners.keydown(event) };
};
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test('Apple devices are told apart from the rest', () => {
  for (const platform of ['MacIntel', 'iPhone', 'iPad']) assert.equal(applePlatform({ platform }), true, platform);
  for (const platform of ['Win32', 'Linux x86_64', 'Linux armv8l', '']) assert.equal(applePlatform({ platform }), false, platform);
  assert.equal(applePlatform({ userAgentData: { platform: 'macOS' }, platform: '' }), true);
  assert.equal(applePlatform({ userAgentData: { platform: 'Windows' }, platform: 'Win32' }), false);
});

test('shortcuts use Cmd on Apple devices and Ctrl elsewhere', () => {
  assert.equal(shortcutFor(key({ key: 'v', code: 'KeyV', ctrlKey: true }), false).action, 'paste');
  assert.equal(shortcutFor(key({ key: 'c', code: 'KeyC', ctrlKey: true }), false).action, 'copy');
  assert.equal(shortcutFor(key({ key: 'x', code: 'KeyX', ctrlKey: true }), false).action, 'copy');
  assert.equal(shortcutFor(key({ key: 'a', code: 'KeyA', ctrlKey: true }), false), null, 'other Ctrl keys go through noVNC');
  assert.equal(shortcutFor(key({ key: 'v', code: 'KeyV', metaKey: true }), false), null);
  assert.equal(shortcutFor(key({ key: 'v', code: 'KeyV', metaKey: true }), true).action, 'paste');
  assert.equal(shortcutFor(key({ key: 'v', code: 'KeyV', ctrlKey: true }), true), null, 'Ctrl+V on a Mac is a plain key press');
  assert.deepEqual(shortcutFor(key({ key: 'a', code: 'KeyA', metaKey: true }), true), { action: 'shortcut', keysym: 0x61 });
  assert.deepEqual(shortcutFor(key({ key: 'Z', code: 'KeyZ', metaKey: true }), true), { action: 'shortcut', keysym: 0x7a });
  assert.equal(shortcutFor(key({ key: 'v', code: 'KeyV', metaKey: true, altKey: true }), true), null);
  assert.equal(shortcutFor(key({ key: 'ر', code: 'KeyV', ctrlKey: true }), false).action, 'paste', 'layouts without Latin letters');
});

test('the paste shortcut lets the browser paste into the hidden field, then Chrome gets the text', () => {
  const { rfb, keydown } = setup();
  const event = key({ key: 'v', code: 'KeyV', ctrlKey: true });
  keydown(event);
  assert.equal(event.stopped, true, 'noVNC never sees it');
  assert.equal(event.prevented, false, 'the browser still pastes');
  const catcher = globalThis.document.activeElement;
  assert.equal(catcher.tagName, 'textarea');
  let pastePrevented = false;
  catcher.listeners.paste({ preventDefault() { pastePrevented = true; }, clipboardData: { getData: () => 'hello' } });
  assert.equal(pastePrevented, true);
  assert.equal(globalThis.document.activeElement, 'canvas', 'the display has the keys back');
  assert.deepEqual(rfb.sent, [['clipboard', 'hello'], [CTRL, true], [0x76, undefined]], 'the Ctrl the person holds stays down');
});

test('Cmd shortcuts reach Chrome as Ctrl ones, and Cmd alone does not', () => {
  const { rfb, keydown } = setup({ apple: true });
  const meta = key({ key: 'Meta', code: 'MetaLeft', metaKey: true });
  keydown(meta);
  assert.equal(meta.stopped, true);
  const selectAll = key({ key: 'a', code: 'KeyA', metaKey: true });
  keydown(selectAll);
  assert.equal(selectAll.prevented, true);
  assert.deepEqual(rfb.sent, [[CTRL, true], [0x61, undefined], [CTRL, false]]);
});

test('the phone keyboard\'s field keeps its own keys', () => {
  const { rfb, keydown } = setup();
  const event = key({ key: 'v', code: 'KeyV', ctrlKey: true, target: { tagName: 'TEXTAREA' } });
  keydown(event);
  assert.equal(event.stopped, false);
  assert.deepEqual(rfb.sent, []);
});

test('the paste button and the phone keyboard paste with a full Ctrl+V', () => {
  const { input, rfb } = setup();
  input.paste('hello');
  assert.deepEqual(rfb.sent, [['clipboard', 'hello'], [CTRL, true], [0x76, undefined], [CTRL, false]]);
});

test('what Chrome copies is written to this device, or offered when the device refuses', async () => {
  const written = [];
  let allow = true;
  const clipboard = { writeText: async (text) => { if (!allow) throw new Error('denied'); written.push(text); } };
  const { input, offers } = setup({ clipboard });
  input.remoteCopied('one');
  await tick();
  assert.deepEqual(written, ['one']);
  assert.equal(input.offered, false);

  allow = false;
  input.remoteCopied('two');
  await tick();
  assert.equal(input.offered, true);
  assert.deepEqual(offers, [true]);

  allow = true;
  assert.equal(await input.copyOffered(), true);
  assert.deepEqual(written, ['one', 'two']);
  assert.equal(input.offered, false);
  assert.deepEqual(offers, [true, false]);
});

test('a copy shortcut writes the clipboard item during the key press, and Chrome\'s copy fills it', async () => {
  const items = [];
  const clipboard = { write: async ([item]) => { items.push(await item.items['text/plain']); }, writeText: async () => assert.fail('no second write') };
  class ClipboardItem { constructor(items) { this.items = items; } }
  const { input, keydown, rfb } = setup({ apple: true, clipboard, ClipboardItem });
  keydown(key({ key: 'c', code: 'KeyC', metaKey: true }));
  assert.deepEqual(rfb.sent, [[CTRL, true], [0x63, undefined], [CTRL, false]]);
  input.remoteCopied('copied');
  await tick();
  await tick();
  assert.equal(await items[0].text(), 'copied');
});

test('text just pasted from this device is not offered back', async () => {
  const clipboard = { writeText: async () => { throw new Error('denied'); } };
  const { input } = setup({ clipboard });
  input.paste('mine');
  input.remoteCopied('mine');
  await tick();
  assert.equal(input.offered, false);
});
