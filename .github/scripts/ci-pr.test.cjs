const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { tmpdir } = require("node:os");
const { spawnSync } = require("node:child_process");

test("ci-pr queues the main workflow through gh for one or all open PRs", (t) => {
  const dir = fs.mkdtempSync(path.join(tmpdir(), "ci-pr-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const log = path.join(dir, "calls");
  fs.writeFileSync(
    path.join(dir, "gh"),
    `#!/usr/bin/env bash
set -eu
echo "$*" >>"$LOG"
case "$1" in
  api)
    if [[ $2 == --paginate ]]; then
      printf '10\\n13\\n'
    elif [[ $2 == */10 ]]; then
      echo 10
    fi ;;
  workflow) [[ $* != *"pr=$FAIL_PR" ]] ;;
  *) exit 2 ;;
esac
`,
    { mode: 0o755 },
  );
  function run(selector, status, fail = "none") {
    fs.writeFileSync(log, "");
    const result = spawnSync("tools/marketplace", ["ci-pr", selector], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: dir + ":" + process.env.PATH,
        LOG: log,
        FAIL_PR: fail,
      },
    });
    assert.equal(result.status, status, result.stderr);
    return fs.readFileSync(log, "utf8").trim().split("\n");
  }
  const dispatch =
    "workflow run validate.yml --repo futrx-com/remote-applications --ref main -F pr=";
  const [query, call] = run("10", 0);
  assert.match(query, /pulls\/10 .*open.*main/);
  assert.equal(call, dispatch + "10");
  assert.equal(run("15", 1).length, 1);
  assert.deepEqual(run("-1", 1), [""]);
  const [all, ...calls] = run("--all", 0);
  assert.match(all, /--paginate .*state=open&base=main/);
  assert.deepEqual(calls, [dispatch + "10", dispatch + "13"]);
  assert.deepEqual(run("--all", 1, "10").slice(1), calls);
});
