const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { tmpdir } = require("node:os");
const {
  reportCiResult,
  clearReadyLabel,
  prepareDispatch,
} = require("./ci-report.cjs");

test("current SHA gates feedback, labels follow validation, threads follow findings", async (t) => {
  const reportDir = fs.mkdtempSync(path.join(tmpdir(), "ci-report-"));
  t.after(() => fs.rmSync(reportDir, { recursive: true, force: true }));
  const file = "applications/d/demo/backend/main.go";
  const issue = { labels: ["ready to merge"] };
  const comments = [],
    summaries = [];
  let resolved = false,
    replies = 0;
  const pulls = {
    list: () => [
      {
        number: 1,
        state: "open",
        base: { ref: "main" },
        head: { sha: "abc", repo: { full_name: "fork/apps" } },
      },
    ],
    listFiles: () => [
      {
        filename: file,
        patch: "@@ -0,0 +1,2 @@\n+package main\n+func extra() {}",
      },
    ],
    listReviewComments: () => comments,
    createReview: (review) => {
      for (const comment of review.comments)
        comments.push({
          ...comment,
          id: 1,
          node_id: "comment",
          user: { type: "Bot" },
        });
    },
    updateReviewComment: ({ body }) => {
      comments[0].body = body;
    },
    createReplyForReviewComment: () => replies++,
  };
  const issues = {
    get: () => ({ data: issue }),
    getLabel: () => ({}),
    addLabels: ({ labels }) => issue.labels.push(...labels),
    removeLabel: ({ name }) => {
      issue.labels = issue.labels.filter((label) => label !== name);
    },
    listComments: () => summaries,
    createComment: ({ body }) => {
      summaries.push({ body, id: 2, user: { type: "Bot" } });
      return { data: {} };
    },
    updateComment: ({ body }) => {
      summaries[0].body = body;
    },
    deleteComment: () => summaries.pop(),
  };
  const github = {
    rest: { pulls, issues },
    paginate: (fn) => fn(),
    graphql: (query, variables) => {
      if (query.includes("mutation")) {
        resolved = !query.includes("unresolveReviewThread");
        return;
      }
      if (!variables.after) {
        return {
          repository: {
            pullRequest: {
              reviewThreads: {
                nodes: [],
                pageInfo: { hasNextPage: true, endCursor: "second" },
              },
            },
          },
        };
      }
      assert.equal(variables.after, "second");
      return {
        repository: {
          pullRequest: {
            reviewThreads: {
              nodes: [
                {
                  id: "thread",
                  isResolved: resolved,
                  comments: { nodes: [{ id: "comment" }] },
                },
              ],
            },
          },
        },
      };
    },
  };
  const options = {
    github,
    context: { repo: { owner: "org", repo: "apps" } },
    core: { info() {}, warning: assert.fail },
    headRepo: "fork/apps",
    headSha: "abc",
    reportDir,
    runId: 456,
  };
  const report = (problems, rejected, rejection) => {
    const filename = path.join(reportDir, "architecture.json");
    if (problems)
      fs.writeFileSync(filename, JSON.stringify({ problems, rejection }));
    else fs.rmSync(filename);
    return reportCiResult({ ...options, rejected });
  };
  await clearReadyLabel({ ...options, headSha: "old" });
  assert.deepEqual(issue.labels, ["ready to merge"]);
  await clearReadyLabel(options);
  assert.deepEqual(issue.labels, []);
  const problem = {
    rule: "wiring",
    file,
    line: 2,
    code: "extra",
    why: "@someone <script>",
    guardrail: {
      section: "Executables",
      anchor: "executables",
      path: ".development/guardrails/backend/README.md",
      quote: "Keep main small.",
    },
  };
  await report([problem, { ...problem, line: 9, code: "outside" }], true);
  assert.deepEqual(issue.labels, ["rejected", "architecture violation"]);
  assert.equal(comments.length, 1);
  assert.equal(summaries.length, 1);
  assert.match(comments[0].body, /Keep main small/);
  assert.doesNotMatch(comments[0].body, /@someone|<script>/);
  resolved = true;
  await report([problem], true);
  assert.equal(resolved, false);
  assert.equal(replies, 1);
  assert.equal(comments.length, 1);
  assert.equal(summaries.length, 0);
  await report(undefined, true);
  assert.equal(resolved, false);
  await report([], true);
  assert.equal(resolved, true);
  assert.deepEqual(issue.labels, ["rejected"]);
  assert.match(summaries[0].body, /actions\/runs\/456/);
  await report([], true, "Only one application per PR. @owner");
  assert.equal(summaries.length, 1);
  assert.match(summaries[0].body, /Only one application/);
  assert.doesNotMatch(summaries[0].body, /@owner/);
  await report([], false);
  assert.deepEqual(issue.labels, ["ready to merge"]);
  assert.equal(summaries.length, 0);
  await report(undefined, false);
  assert.deepEqual(issue.labels, ["rejected"]);

  const many = Array.from({ length: 300 }, (_, i) => ({
    ...problem,
    code: String(i),
    why: "x".repeat(500),
  }));
  await report(many, true);
  assert.equal(comments.length, 26); // one retired comment and 25 active
  assert.match(summaries[0].body, /275 problems/);
  assert.ok(summaries[0].body.length < 65536);
  await report(many, true);
  assert.equal(comments.length, 26);
  assert.equal(summaries.length, 1);
});

test("dispatch targets one open PR on main and ignores stale or ambiguous runs", async () => {
  const pull = {
    number: 10,
    state: "open",
    base: { ref: "main" },
    head: { ref: "topic", repo: { full_name: "fork/apps" }, sha: "abc" },
  };
  const outputs = {};
  const removed = [];
  const options = {
    context: {
      repo: { owner: "org", repo: "apps" },
      payload: { inputs: { pr: "10" } },
    },
    github: {
      rest: {
        pulls: {
          get: ({ pull_number }) => {
            assert.equal(pull_number, 10);
            return { data: pull };
          },
        },
        issues: {
          removeLabel: ({ issue_number }) => removed.push(issue_number),
        },
      },
      paginate: () => [
        pull,
        { ...pull, number: 11, head: { ...pull.head, ref: "other" } },
      ],
    },
    core: {
      info() {},
      setOutput(key, value) {
        outputs[key] = value;
      },
    },
  };
  await prepareDispatch(options);
  assert.deepEqual(outputs, { head: "abc", repo: "fork/apps" });
  assert.deepEqual(removed, [10]);
  const run = {
    ...options,
    prNumber: 10,
    headSha: "abc",
    headRepo: "fork/apps",
  };
  pull.head.sha = "new";
  await reportCiResult(run);
  pull.head.sha = "abc";
  pull.base.ref = "qa";
  await assert.rejects(prepareDispatch(options), /targeting main/);
  await reportCiResult(run);
  pull.base.ref = "main";
  pull.state = "closed";
  await assert.rejects(prepareDispatch(options), /open pull/);
  await reportCiResult(run);
  pull.state = "open";
  await clearReadyLabel({ ...run, prNumber: undefined });
  assert.deepEqual(removed, [10]);
  options.context.payload = {
    workflow_run: { head_branch: "other", pull_requests: [] },
  };
  await clearReadyLabel({ ...run, prNumber: undefined });
  assert.deepEqual(removed, [10, 11]);
  options.context.payload = {
    workflow_run: { head_branch: "topic", pull_requests: [{ number: 10 }] },
  };
  await clearReadyLabel({
    ...run,
    prNumber: undefined,
    headRepo: "wrong/apps",
  });
  assert.deepEqual(removed, [10, 11]);
});
