import assert from "node:assert/strict";
import test from "node:test";

import activate from "../scripts/main.js";
import { whenShown } from "../scripts/presentation/paneVisibility.js";
import { formatDate, headerStatus, repoLabel, shortSha } from "../scripts/services/format.js";
import { inProjectWorkspace } from "../scripts/services/workspaceTarget.js";

const settle = () => new Promise((resolve) => setImmediate(resolve));
const CWD = "/var/lib/remote/projects/demo/workspace";
const TARGET = { chatId: "c1", projectId: "p1", cwd: CWD };

function fakeRemote({ refresh = true, repos = [{ id: "." }] } = {}) {
  const remote = {
    drawers: [],
    handlers: {},
    refreshes: 0,
    repoChecks: 0,
    ui: {
      registerDrawer: (options) => remote.drawers.push(options),
      ...(refresh ? { refreshVisibility: () => remote.refreshes++ } : {}),
    },
    events: { on: (name, handler) => (remote.handlers[name] = handler) },
    backend: {
      instances: [{ instanceId: "i1", scope: "project", projectId: "p1" }],
      fetch: async (path) => {
        if (path === "repos") remote.repoChecks++;
        return { ok: true, status: 200, json: async () => ({ repos }) };
      },
    },
  };
  return remote;
}

test("the drawer appears in a project chat once a repository is found", async () => {
  const remote = fakeRemote();
  activate(remote);
  const [drawer] = remote.drawers;
  assert.equal(drawer.id, "history");
  assert.equal(drawer.label, "Git history");
  assert.equal(drawer.when(TARGET), false);
  await settle();
  assert.equal(remote.refreshes, 1, "visibility is refreshed once the repository is found");
  assert.equal(drawer.when(TARGET), true);
});

test("the drawer never appears where its installation cannot reach", () => {
  const remote = fakeRemote();
  activate(remote);
  const [drawer] = remote.drawers;
  assert.equal(drawer.when({ chatId: "c1", cwd: "/root" }), false, "a chat outside a project");
  assert.equal(drawer.when({ ...TARGET, projectId: "p2" }), false, "another project's chat");
  assert.equal(drawer.when({ ...TARGET, cwd: "/home/me" }), false, "a cwd outside the workspace");
  assert.equal(remote.repoChecks, 0);
});

test("a finished run checks a project without a repository again", async () => {
  const remote = fakeRemote({ repos: [] });
  activate(remote);
  const [drawer] = remote.drawers;
  drawer.when(TARGET);
  await settle();
  assert.equal(remote.repoChecks, 1);
  remote.handlers["chat.run.finished"](TARGET);
  await settle();
  assert.equal(remote.repoChecks, 2);
  remote.handlers["chat.run.finished"]({ chatId: "c9", cwd: "/root" });
  await settle();
  assert.equal(remote.repoChecks, 2, "runs outside the installation's project are ignored");
});

test("on a host without refreshVisibility the drawer shows wherever it can work", () => {
  const remote = fakeRemote({ refresh: false, repos: [] });
  activate(remote);
  assert.equal(remote.drawers[0].when(TARGET), true);
  assert.equal(remote.repoChecks, 0);
});

test("whenShown fires on the first visible size and on every reopening", () => {
  let callback;
  class Observer {
    constructor(fn) { callback = fn; }
    observe() {}
    disconnect() { callback = null; }
  }
  let shown = 0;
  const stop = whenShown({}, () => shown++, Observer);
  const resize = (width) => callback([{ contentRect: { width } }]);
  resize(0);
  resize(300);
  resize(820);
  assert.equal(shown, 1);
  resize(0);
  resize(820);
  assert.equal(shown, 2);
  stop();
  assert.equal(callback, null);

  let immediate = 0;
  whenShown({}, () => immediate++, undefined);
  assert.equal(immediate, 1, "without ResizeObserver the drawer loads once");
});

test("labels and the header line read as core's History drawer did", () => {
  const root = { relativePath: ".", name: "workspace", currentSha: "0123456789", currentRef: "main" };
  assert.equal(repoLabel(root), "workspace / root");
  assert.equal(repoLabel({ relativePath: "packages/app" }), "packages/app");
  assert.equal(shortSha(""), "unknown");
  assert.equal(formatDate(0), "unknown");
  assert.equal(formatDate(1712345678, "en-US"), "Apr 5, 2024");
  assert.deepEqual(headerStatus({ reposLoading: false }, root), { label: "workspace / root · 0123456 · main", active: true });
  assert.deepEqual(headerStatus({ reposLoading: true }, null), { label: "Loading repos...", active: false });
  assert.deepEqual(headerStatus({ reposLoading: false }, null), { label: "No git repos", active: false });
  assert.equal(inProjectWorkspace(`${CWD}/packages/app`), true);
  assert.equal(inProjectWorkspace("/var/lib/remote/projects/demo/workspace-other"), false);
});
