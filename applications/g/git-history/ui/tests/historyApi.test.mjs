import assert from "node:assert/strict";
import test from "node:test";

import { createHistoryApi, DirtyWorkingTreeError, hasRepositories } from "../scripts/api/historyApi.js";

function fakeRemote(status, body) {
  const calls = [];
  return {
    calls,
    backend: {
      fetch: async (path, options) => {
        calls.push([path, options]);
        return { ok: status < 400, status, json: async () => body };
      },
    },
  };
}

test("calls reach the drawer's own project installation", async () => {
  const remote = fakeRemote(200, { commits: [] });
  await createHistoryApi(remote, "p1").commits("packages/app", 100);
  assert.deepEqual(remote.calls, [["commits", { method: "GET", query: { repo: "packages/app", limit: 100 }, projectId: "p1" }]]);
});

test("a checkout posts the repository, commit, and checkpoint message", async () => {
  const remote = fakeRemote(200, { repo: {} });
  await createHistoryApi(remote, "p1").checkout(".", "abc1234", "keep");
  assert.deepEqual(remote.calls, [["checkout", { method: "POST", body: { repo: ".", sha: "abc1234", checkpointMessage: "keep" }, projectId: "p1" }]]);
});

test("a dirty switch becomes a DirtyWorkingTreeError carrying the files", async () => {
  const remote = fakeRemote(409, { error: "dirty working tree", dirty: true, dirtyFiles: ["M a.txt"] });
  await assert.rejects(createHistoryApi(remote, "p1").checkout(".", "abc1234", ""), (error) => {
    assert.ok(error instanceof DirtyWorkingTreeError);
    assert.deepEqual(error.dirtyFiles, ["M a.txt"]);
    return true;
  });
});

test("other failures carry the backend's reason, or the status", async () => {
  await assert.rejects(
    createHistoryApi(fakeRemote(409, { error: "Your local changes would be overwritten" }), "p1").checkout(".", "a", ""),
    { message: "Your local changes would be overwritten" },
  );
  const remote = fakeRemote(502, null);
  remote.backend.fetch = async () => ({ ok: false, status: 502, json: async () => { throw new SyntaxError("not json"); } });
  await assert.rejects(createHistoryApi(remote, "p1").repos(), { message: "History request failed (502)." });
});

test("hasRepositories reports whether the workspace has any", async () => {
  assert.equal(await hasRepositories({ repos: async () => ({ repos: [{ id: "." }] }) }), true);
  assert.equal(await hasRepositories({ repos: async () => ({ repos: [] }) }), false);
});
