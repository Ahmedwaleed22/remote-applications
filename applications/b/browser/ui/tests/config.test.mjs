import assert from 'node:assert/strict';
import test from 'node:test';
import settings from '../config.json' with { type: 'json' };
import activate from '../scripts/main.js';

test('config.json has every setting the drawer reads, with the right type', () => {
  const expected = {
    drawer: { defaultWidth: 'number', minWidth: 'number' },
    display: { resizeToDrawer: 'boolean', scaleToFit: 'boolean' },
    reconnect: { firstDelayMs: 'number', maxDelayMs: 'number' },
    touch: { wheelStepPixels: 'number', tapSlopPixels: 'number', flingFriction: 'number' },
  };
  assert.deepEqual(Object.keys(settings).sort(), Object.keys(expected).sort(), 'no unknown or missing groups');
  for (const [group, fields] of Object.entries(expected)) {
    assert.deepEqual(Object.keys(settings[group]).sort(), Object.keys(fields).sort(), `${group}: no unknown or missing settings`);
    for (const [name, type] of Object.entries(fields)) {
      assert.equal(typeof settings[group][name], type, `${group}.${name} is a ${type}`);
      if (type === 'number') assert.ok(settings[group][name] > 0, `${group}.${name} is positive`);
    }
  }
  assert.ok(settings.drawer.minWidth <= settings.drawer.defaultWidth);
  assert.ok(settings.reconnect.firstDelayMs <= settings.reconnect.maxDelayMs);
  assert.ok(settings.touch.flingFriction < 1, 'a fling must slow down');
});

test('the drawer is registered with config.json\'s widths', () => {
  let registered;
  activate({ ui: { registerDrawer: (options) => { registered = options; return () => {}; } }, install: { projectIds: ['p1'] }, application: { id: 'browser' } });
  assert.equal(registered.defaultWidth, settings.drawer.defaultWidth);
  assert.equal(registered.minWidth, settings.drawer.minWidth);
});
