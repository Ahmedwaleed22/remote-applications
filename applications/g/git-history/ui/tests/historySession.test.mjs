import assert from "node:assert/strict";
import test from "node:test";

import { DirtyWorkingTreeError } from "../scripts/api/historyApi.js";
import { createHistorySession } from "../scripts/services/historySession.js";

const ROOT = { id: ".", name: "workspace", path: "/workspace", relativePath: ".", currentRef: "main", currentSha: "c2", dirty: false };
const NESTED = { id: "packages/app", name: "app", path: "/workspace/packages/app", relativePath: "packages/app", currentRef: "main", currentSha: "n1", dirty: true, dirtyFiles: ["M app.txt"] };
const COMMITS = [
  { sha: "c2", shortSha: "c2", subject: "second", isHead: true },
  { sha: "c1", shortSha: "c1", subject: "first", isHead: false },
];

function fakeApi(overrides = {}) {
  const calls = [];
  const api = {
    calls,
    repos: async () => (calls.push(["repos"]), { repos: [ROOT, NESTED] }),
    commits: async (repo, limit) => (calls.push(["commits", repo, limit]), { commits: repo === "." ? COMMITS : [{ sha: "n1", shortSha: "n1", isHead: true }] }),
    diff: async (repo, sha) => (calls.push(["diff", repo, sha]), { diff: `diff of ${sha}`, truncated: false }),
    checkout: async (repo, sha, message) => {
      calls.push(["checkout", repo, sha, message]);
      return { repo: { ...ROOT, currentSha: sha, currentRef: "detached" } };
    },
    ...overrides,
  };
  return api;
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test("refresh selects the first repository, its newest commit, and that patch", async () => {
  const api = fakeApi();
  const session = createHistorySession(api, () => {});
  await session.refresh();

  assert.equal(session.state.selectedRepoId, ".");
  assert.equal(session.state.selectedSha, "c2");
  assert.equal(session.state.diff, "diff of c2");
  assert.deepEqual(api.calls, [["repos"], ["commits", ".", 100], ["diff", ".", "c2"]]);
  assert.equal(session.canSwitch(), false, "the commit already checked out cannot be switched to");
});

test("a refresh keeps the selected repository and commit when they still exist", async () => {
  const api = fakeApi();
  const session = createHistorySession(api, () => {});
  await session.refresh();
  session.selectCommit("c1");
  await settle();
  await session.refresh();

  assert.equal(session.state.selectedSha, "c1");
  assert.equal(session.state.diff, "diff of c1");
  assert.equal(session.canSwitch(), true);
});

test("no repositories clears the commit and patch", async () => {
  const session = createHistorySession(fakeApi({ repos: async () => ({ repos: [] }) }), () => {});
  await session.refresh();
  assert.deepEqual([session.state.selectedRepoId, session.state.commits, session.state.diff], ["", [], ""]);
});

test("a truncated patch is announced", async () => {
  const session = createHistorySession(
    fakeApi({ diff: async () => ({ diff: "x", truncated: true }) }),
    () => {},
  );
  await session.refresh();
  assert.equal(session.state.notice, "Diff truncated at 768 KB.");
});

test("a slow patch for an earlier click does not replace the later one", async () => {
  const pending = new Map();
  const session = createHistorySession(
    fakeApi({ diff: (repo, sha) => new Promise((resolve) => pending.set(sha, resolve)) }),
    () => {},
  );
  const refreshed = session.refresh();
  await settle();
  session.selectCommit("c1");
  pending.get("c1")({ diff: "diff of c1" });
  pending.get("c2")({ diff: "diff of c2" });
  await refreshed;
  await settle();
  assert.equal(session.state.diff, "diff of c1");
});

test("a failed request is shown as the error", async () => {
  const session = createHistorySession(
    fakeApi({ repos: async () => { throw new Error("The project container took too long to answer."); } }),
    () => {},
  );
  await session.refresh();
  assert.equal(session.state.error, "The project container took too long to answer.");
  assert.deepEqual(session.state.repos, []);
});

test("switching a clean repository checks out the commit and reloads its commits", async () => {
  const api = fakeApi();
  const session = createHistorySession(api, () => {});
  await session.refresh();
  session.selectCommit("c1");
  await settle();
  api.calls.length = 0;

  session.requestSwitch();
  await settle();
  await settle();
  assert.deepEqual(api.calls[0], ["checkout", ".", "c1", ""]);
  assert.equal(session.state.notice, "Switched to c1.");
  assert.equal(session.selectedRepo().currentRef, "detached");
  assert.deepEqual(api.calls[1], ["commits", ".", 100]);
});

test("a repository known to be dirty asks for a checkpoint before switching", async () => {
  const api = fakeApi({
    commits: async () => ({ commits: [{ sha: "n1", shortSha: "n1", isHead: true }, { sha: "n0", shortSha: "n0" }] }),
  });
  const session = createHistorySession(api, () => {});
  await session.refresh();
  session.selectRepo("packages/app");
  await settle();
  session.selectCommit("n0");
  await settle();
  api.calls.length = 0;

  session.requestSwitch();
  assert.deepEqual(session.state.checkpoint, { files: ["M app.txt"], message: "Checkpoint before switching to n0" });
  assert.equal(api.calls.length, 0, "nothing is switched until the checkpoint is confirmed");

  session.setCheckpointMessage("   ");
  session.confirmCheckpoint();
  assert.equal(session.state.error, "Checkpoint message is required.");

  session.setCheckpointMessage("keep my edits");
  session.confirmCheckpoint();
  await settle();
  assert.deepEqual(api.calls[0], ["checkout", "packages/app", "n0", "keep my edits"]);
});

test("a tree that turned dirty since loading opens the checkpoint with the server's files", async () => {
  const api = fakeApi({
    checkout: async () => { throw new DirtyWorkingTreeError("dirty working tree", ["?? new.txt"]); },
  });
  const session = createHistorySession(api, () => {});
  await session.refresh();
  session.selectCommit("c1");
  await settle();

  session.requestSwitch();
  await settle();
  assert.deepEqual(session.state.checkpoint, { files: ["?? new.txt"], message: "Checkpoint before switching to c1" });
  assert.equal(session.state.error, null);
  assert.equal(session.state.checkoutLoading, false);
});

test("a saved checkpoint is reported with the switch", async () => {
  const api = fakeApi({
    checkout: async (repo, sha) => ({ repo: { ...ROOT, currentSha: sha }, checkpointSha: "0123456789abcdef" }),
  });
  const session = createHistorySession(api, () => {});
  await session.refresh();
  session.selectCommit("c1");
  await settle();
  session.requestSwitch();
  await settle();
  assert.equal(session.state.notice, "Switched to c1. Checkpoint 0123456 saved.");
});

test("nothing changes after the drawer is disposed", async () => {
  let changes = 0;
  const session = createHistorySession(fakeApi(), () => changes++);
  const refreshed = session.refresh();
  session.dispose();
  const before = changes;
  await refreshed;
  assert.equal(changes, before);
});
