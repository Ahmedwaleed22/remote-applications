import assert from 'node:assert/strict';
import test from 'node:test';
import activate, { BrowserExtension } from '../scripts/main.js';

const SETTINGS = 'project.settings.panel';

// host is a Remote with drawers and slots, Browser installed in project p1.
const host = () => {
  const registered = { panels: [] };
  const remote = {
    slots: { projectSettingsPanel: SETTINGS },
    ui: {
      registerDrawer: (options) => { registered.drawer = options; return () => { registered.drawerDisposed = true; }; },
      register: (slot, render, options) => { registered.panels.push({ slot, render, ...options }); return () => { registered.panelDisposed = true; }; },
    },
    install: { global: false, projectIds: ['p1'] },
    application: { id: 'browser' },
  };
  return { remote, registered };
};

test('the drawer registers for projects that have Browser installed', () => {
  const { remote, registered } = host();
  activate(remote);
  assert.equal(registered.drawer.id, 'browser');
  assert.equal(registered.drawer.when({ projectId: 'p1' }), true);
  assert.equal(registered.drawer.when({ projectId: 'p2' }), false, 'projects without Browser have no drawer');
  assert.equal(registered.drawer.when({}), false, 'chats outside a project have no Browser');
});

test('the rules for agents are a panel on the settings page of projects that have Browser', () => {
  const { remote, registered } = host();
  activate(remote);
  const [panel] = registered.panels;
  assert.equal(registered.panels.length, 1);
  assert.equal(panel.slot, SETTINGS);
  assert.equal(panel.when({ slot: SETTINGS, scope: 'project', projectId: 'p1' }), true);
  assert.equal(panel.when({ slot: SETTINGS, scope: 'project', projectId: 'p2' }), false, 'projects without Browser have no panel');
  assert.equal(panel.when({ slot: SETTINGS, scope: 'global' }), false, 'server settings have no project rules');
});

test('one disposer removes the drawer and the panel', () => {
  const { remote, registered } = host();
  activate(remote)();
  assert.equal(registered.drawerDisposed, true);
  assert.equal(registered.panelDisposed, true);
});

test('hosts with neither drawers nor slots get nothing registered', () => {
  assert.equal(activate({ ui: {}, application: { id: 'browser' } }), undefined);
});

// installs answers the project's application list the way Remote's API does.
const installs = (list) => async (path, options) => {
  assert.equal(path, '/api/projects/p1/applications');
  assert.equal(options.credentials, 'same-origin');
  return { ok: true, json: async () => list };
};

test('the display socket is Remote\'s relay for the project\'s running Browser, with no ticket', async () => {
  const fetchJSON = installs([
    { id: 'old', applicationId: 'browser', scope: 'project', status: 'stopped' },
    { id: 'mysql1', applicationId: 'mysql', scope: 'project', status: 'running' },
    { id: 'b1', applicationId: 'browser', scope: 'project', status: 'running' },
  ]);
  assert.equal(await BrowserExtension.socketUrl('browser', 'p1', 'https://remote.example', fetchJSON),
    'wss://remote.example/api/projects/p1/applications/b1/socket/ws');
  assert.match(await BrowserExtension.socketUrl('browser', 'p1', 'http://127.0.0.1:8080', fetchJSON), /^ws:\/\/127\.0\.0\.1:8080\//, 'plain HTTP pages use ws:');
});

test('without a running Browser in the project there is no socket', async () => {
  await assert.rejects(BrowserExtension.socketUrl('browser', 'p1', 'https://remote.example', installs([])), /not running/);
  const denied = async () => ({ ok: false, status: 403 });
  await assert.rejects(BrowserExtension.socketUrl('browser', 'p1', 'https://remote.example', denied), /403/);
});

test('the rules panel uses the same relay at /instructions', async () => {
  const fetchJSON = installs([{ id: 'b1', applicationId: 'browser', scope: 'project', status: 'running' }]);
  assert.equal(await BrowserExtension.socketUrl('browser', 'p1', 'https://remote.example', fetchJSON, 'instructions'),
    'wss://remote.example/api/projects/p1/applications/b1/socket/instructions');
});
