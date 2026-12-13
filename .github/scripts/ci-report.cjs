// Reports a CI run on its pull request:
//   - `rejected` label while any CI job fails
//   - `architecture violation` label while the architecture report lists
//     problems
//   - `ready to merge` label once every CI job passed and the architecture
//     report lists no problems. clearReadyLabel takes it off when a new run
//     starts, so it never stays on a commit that has not been checked.
//   - bounded inline reviews on changed lines: what is wrong, why, how to
//     fix it, and the guardrails guideline it breaks. Later runs comment
//     only on new problems, and mark the comments of fixed problems as fixed
//     and resolve their threads.
//   - one summary for remaining problems or other validation failures.
// Labels come off by themselves once the checks pass.
//
// Adapted from remote.futrx. ci-report.yml handles all pull requests.
//
// The architecture report comes from the pull request's own code, which may be
// a fork's. Treat it as untrusted text: it is only parsed as JSON and escaped
// into Markdown, never executed.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const MARKER = "<!-- architecture-check -->";
// Starts every line comment, followed by the problem's key and " -->", or
// " done -->" once the problem is fixed or the comment was replaced.
const LINE_MARKER = "<!-- architecture-problem:";
// A bundled UI can produce thousands of findings. Keep a single review and
// leave room for the rest of the discussion, including on repeated runs.
const MAX_INLINE = 25;
const MAX_ROWS = 50;
// Put after @ and # in report text so they cannot mention or autolink.
const ZERO_WIDTH_SPACE = String.fromCodePoint(0x200b);
const LABELS = {
  rejected: {
    name: "rejected",
    color: "b60205",
    description: "CI failed. Removed automatically once every check passes.",
  },
  architecture: {
    name: "architecture violation",
    color: "d93f0b",
    description:
      "The application architecture check failed. See the bot comments for where.",
  },
  ready: {
    name: "ready to merge",
    color: "0e8a16",
    description:
      "Every CI check passed with no architecture problems. Removed when a new push starts CI.",
  },
};

async function reportCiResult({
  github,
  context,
  core,
  reportDir,
  headSha,
  headRepo,
  rejected,
  runId,
  prNumber,
}) {
  const { owner, repo } = context.repo;
  const number = await findPullRequest(
    github,
    context,
    headSha,
    headRepo,
    prNumber,
  );
  if (!number) {
    core.info(`No open pull request has head ${headSha}. Nothing to report.`);
    return;
  }

  // Missing reports must never resolve earlier feedback.
  const report = readReport(reportDir);
  const problems = report?.problems;
  const complete = problems !== undefined;
  await syncLabels(github, core, owner, repo, number, {
    rejected: rejected || !complete || problems.length > 0,
    architecture: complete ? problems.length > 0 : undefined,
    ready: !rejected && complete && problems.length === 0,
  });
  if (complete) {
    // If the line comments fail (for example when a newer push changed the
    // diff mid-run), every problem goes in the comment instead.
    let unplaced = problems;
    try {
      unplaced = await syncLineComments(github, core, {
        owner,
        repo,
        number,
        headSha,
        problems,
      });
    } catch (error) {
      core.warning(`Could not update the line comments: ${error.message}`);
    }
    await postUnplacedComment(github, core, {
      owner,
      repo,
      number,
      headSha,
      problems: unplaced,
      runId,
      rejection:
        rejected && !problems.length && runId
          ? report.rejection || "One or more validation steps failed."
          : undefined,
    });
  }
}

/**
 * Keeps one review comment on the line of each problem the diff shows, and
 * keeps its thread in step with the code:
 *   - a new problem gets a comment (all new ones in one review)
 *   - a problem that is still there keeps its comment open: a thread someone
 *     resolved is reopened with a reply saying why, and a comment marked
 *     fixed whose problem came back is restored
 *   - a problem that is gone has its comment marked fixed and its thread
 *     resolved. A comment GitHub marked outdated is marked moved instead, and
 *     the problem gets a fresh comment on its new line.
 * Only threads the bot started are touched. Returns the problems no line
 * comment holds.
 */
async function syncLineComments(
  github,
  core,
  { owner, repo, number, headSha, problems },
) {
  const shortSha = String(headSha).slice(0, 7);
  const blob = `https://github.com/${owner}/${repo}/blob/${headSha}`;
  const diff = await commentableLines(github, owner, repo, number);
  const ours = (
    await github.paginate(github.rest.pulls.listReviewComments, {
      owner,
      repo,
      pull_number: number,
      per_page: 100,
    })
  ).filter(
    (comment) =>
      comment.user?.type === "Bot" && comment.body?.startsWith(LINE_MARKER),
  );
  const isDone = (comment) => comment.body.includes(" done -->");
  const outdated = (comment) => comment.line == null;
  const current = new Map(
    problems.map((problem) => [problemKey(problem), problem]),
  );

  // The comment that holds each problem still in the code: one on the
  // problem's line that GitHub has not marked outdated, preferring one that
  // is not marked fixed.
  const live = new Map();
  for (const comment of ours) {
    const key = keyOf(comment);
    if (outdated(comment) || !current.has(key)) continue;
    const held = live.get(key);
    if (!held || (isDone(held) && !isDone(comment))) live.set(key, comment);
  }

  // Bring each live comment to the current text. This restores a comment
  // marked fixed whose problem came back, and applies rewording of
  // the guides. The commit in links changes on every push, so it is not
  // compared.
  const withoutCommit = (body) => body.replace(/\/blob\/[^/]+\//g, "/blob/-/");
  for (const [key, comment] of live) {
    const body = lineCommentBody(key, current.get(key), blob);
    if (withoutCommit(body) === withoutCommit(comment.body)) continue;
    await github.rest.pulls.updateReviewComment({
      owner,
      repo,
      comment_id: comment.id,
      body,
    });
    core.info(
      isDone(comment)
        ? `Restored line comment ${comment.id}: its problem came back`
        : `Updated the wording of line comment ${comment.id}`,
    );
  }

  const comments = [];
  const unplaced = [];
  for (const [key, problem] of current) {
    if (live.has(key)) continue;
    const line = problem.line ?? 1;
    if (
      live.size + comments.length >= MAX_INLINE ||
      typeof problem.file !== "string" ||
      !diff.get(problem.file)?.has(line)
    ) {
      unplaced.push(problem);
      continue;
    }
    comments.push({
      path: problem.file,
      line,
      side: "RIGHT",
      body: lineCommentBody(key, problem, blob),
    });
  }
  if (comments.length > 0) {
    const count =
      comments.length === 1 ? "1 problem" : `${comments.length} problems`;
    await github.rest.pulls.createReview({
      owner,
      repo,
      pull_number: number,
      commit_id: headSha,
      event: "COMMENT",
      body: `Architecture: ${count} marked on the lines below. Each comment says why and how to fix it.`,
      comments,
    });
    core.info(`Commented on ${comments.length} line(s) of #${number}`);
  }

  const held = new Set([...live.values()].map((comment) => comment.id));
  const closing = ours.filter(
    (comment) => !isDone(comment) && !held.has(comment.id),
  );
  for (const comment of closing) {
    const key = keyOf(comment);
    const note = current.has(key)
      ? "↪️ **Moved.** The code changed here; a newer comment marks this problem's current line."
      : `✅ **Fixed as of ${shortSha}.**`;
    await github.rest.pulls.updateReviewComment({
      owner,
      repo,
      comment_id: comment.id,
      body: comment.body.replace(
        `${LINE_MARKER}${key} -->`,
        `${LINE_MARKER}${key} done -->\n${note}\n`,
      ),
    });
  }
  if (closing.length > 0) {
    core.info(`Closed ${closing.length} line comment(s) on #${number}`);
  }

  // Threads of live comments stay open; every other thread the bot started
  // is resolved (including ones an earlier run could not resolve).
  await syncThreads(github, core, {
    owner,
    repo,
    number,
    shortSha,
    open: [...live.values()],
    resolved: ours.filter((comment) => !held.has(comment.id)),
  });
  return unplaced;
}

/** Identifies a problem across pushes: its file, rule and code, not its line. */
function problemKey(problem) {
  return crypto
    .createHash("sha1")
    .update([problem.file, problem.rule, problem.code ?? ""].join("\n"))
    .digest("hex")
    .slice(0, 12);
}

function keyOf(comment) {
  return /^<!-- architecture-problem:(\w+)/.exec(comment.body)?.[1];
}

/** The new-side lines of each file that the diff shows (review comments must be on one). */
async function commentableLines(github, owner, repo, number) {
  const files = await github.paginate(github.rest.pulls.listFiles, {
    owner,
    repo,
    pull_number: number,
    per_page: 100,
  });
  const lines = new Map();
  for (const file of files) {
    if (!file.patch) continue;
    const shown = new Set();
    let line = 0;
    for (const row of file.patch.split("\n")) {
      const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(row);
      if (hunk) {
        line = Number(hunk[1]);
        continue;
      }
      // Removed lines and "\ No newline at end of file" have no new-side line.
      if (row.startsWith("-") || row.startsWith("\\")) continue;
      shown.add(line);
      line += 1;
    }
    lines.set(file.filename, shown);
  }
  return lines;
}

function lineCommentBody(key, problem, blob) {
  const lines = [
    `${LINE_MARKER}${key} -->`,
    `**❌ ${text(problem.title || problem.rule)}**`,
    "",
    ...explanation(problem, blob),
  ];
  lines.push(
    "<sub>Architecture check. This comment is marked fixed and resolved automatically once the problem is gone; resolved while the problem remains, it is reopened on the next push.</sub>",
  );
  return lines.join("\n");
}

/**
 * Reopens the resolved threads of comments in `open`, with a reply saying the
 * problem is still there, and resolves the open threads of comments in
 * `resolved`. Threads are matched by their first comment. Best effort: a
 * failure is a warning and changes nothing else.
 */
async function syncThreads(
  github,
  core,
  { owner, repo, number, shortSha, open, resolved },
) {
  if (open.length === 0 && resolved.length === 0) return;
  const keepOpen = new Map(open.map((comment) => [comment.node_id, comment]));
  const keepResolved = new Set(resolved.map((comment) => comment.node_id));
  try {
    const threads = [];
    let after;
    do {
      const { repository } = await github.graphql(
        `query($owner: String!, $repo: String!, $number: Int!, $after: String) {
        repository(owner: $owner, name: $repo) {
          pullRequest(number: $number) {
            reviewThreads(first: 100, after: $after) {
              pageInfo { hasNextPage endCursor }
              nodes { id isResolved comments(first: 1) { nodes { id } } }
            }
          }
        }
      }`,
        { owner, repo, number, after },
      );
      const page = repository.pullRequest.reviewThreads;
      threads.push(...page.nodes);
      after = page.pageInfo?.hasNextPage && page.pageInfo.endCursor;
    } while (after);
    for (const thread of threads) {
      const first = thread.comments.nodes[0]?.id;
      if (thread.isResolved && keepOpen.has(first)) {
        await github.graphql(
          `mutation($id: ID!) { unresolveReviewThread(input: { threadId: $id }) { thread { id } } }`,
          { id: thread.id },
        );
        await github.rest.pulls.createReplyForReviewComment({
          owner,
          repo,
          pull_number: number,
          comment_id: keepOpen.get(first).id,
          body: `🔁 **Reopened.** This problem is still here as of ${shortSha}. The thread is resolved automatically once it is fixed.`,
        });
        core.info(`Reopened thread ${thread.id}: its problem is still there`);
      } else if (!thread.isResolved && keepResolved.has(first)) {
        await github.graphql(
          `mutation($id: ID!) { resolveReviewThread(input: { threadId: $id }) { thread { id } } }`,
          { id: thread.id },
        );
        core.info(`Resolved thread ${thread.id}`);
      }
    }
  } catch (error) {
    core.warning(`Could not update the comment threads: ${error.message}`);
  }
}

function readReport(reportDir) {
  const file = path.join(reportDir, "architecture.json");
  if (!fs.existsSync(file)) return;
  const report = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Array.isArray(report?.problems))
    throw Error("Invalid architecture report");
  return report;
}

/**
 * Adds the labels that apply and removes the ones that no longer do. A label
 * whose wanted value is undefined is left as it is.
 */
async function syncLabels(github, core, owner, repo, number, wanted) {
  const { data: issue } = await github.rest.issues.get({
    owner,
    repo,
    issue_number: number,
  });
  const current = new Set(
    issue.labels.map((label) =>
      typeof label === "string" ? label : label.name,
    ),
  );
  for (const [key, label] of Object.entries(LABELS)) {
    if (wanted[key] && !current.has(label.name)) {
      await ensureLabel(github, owner, repo, label);
      await github.rest.issues.addLabels({
        owner,
        repo,
        issue_number: number,
        labels: [label.name],
      });
      core.info(`Labeled #${number} "${label.name}"`);
    } else if (wanted[key] === false && current.has(label.name)) {
      await github.rest.issues.removeLabel({
        owner,
        repo,
        issue_number: number,
        name: label.name,
      });
      core.info(`Removed "${label.name}" from #${number}`);
    }
  }
}

/** Creates the label with its color and description the first time. */
async function ensureLabel(github, owner, repo, label) {
  try {
    await github.rest.issues.getLabel({ owner, repo, name: label.name });
  } catch (error) {
    if (error.status !== 404) throw error;
    try {
      await github.rest.issues.createLabel({ owner, repo, ...label });
    } catch (createError) {
      // Another run created it first.
      if (createError.status !== 422) throw createError;
    }
  }
}

/**
 * Lists the problems no line comment can hold in one comment, kept up to date,
 * and deletes it once there are none (every problem then has its own line
 * comment, or is fixed).
 */
async function postUnplacedComment(
  github,
  core,
  { owner, repo, number, headSha, problems, rejection, runId },
) {
  const existing = await findComment(github, owner, repo, number);
  if (!rejection && problems.length === 0) {
    if (existing) {
      await github.rest.issues.deleteComment({
        owner,
        repo,
        comment_id: existing.id,
      });
      core.info(`Deleted ${existing.html_url}: nothing left outside the diff.`);
    }
    return;
  }

  const shortSha = String(headSha).slice(0, 7);
  const body = rejection
    ? [
        MARKER,
        "## Validation failed",
        text(rejection),
        `[View the failed checks for ${shortSha}](https://github.com/${owner}/${repo}/actions/runs/${runId})`,
      ].join("\n\n")
    : render(problems, { owner, repo, headSha, shortSha, runId });
  if (existing) {
    await github.rest.issues.updateComment({
      owner,
      repo,
      comment_id: existing.id,
      body,
    });
    core.info(`Updated ${existing.html_url}`);
  } else {
    const { data } = await github.rest.issues.createComment({
      owner,
      repo,
      issue_number: number,
      body,
    });
    core.info(`Commented ${data.html_url}`);
  }
}

// A dispatch runs on main. Its target must come from GitHub, never a PR artifact.
async function prepareDispatch({ github, context, core }) {
  const number = Number(context.payload.inputs.pr);
  if (!Number.isSafeInteger(number) || number < 1)
    throw Error("Expected a positive pull request number");
  const { data: pull } = await github.rest.pulls.get({
    ...context.repo,
    pull_number: number,
  });
  if (pull.state !== "open" || pull.base.ref !== "main" || !pull.head.repo)
    throw Error("Expected an open pull request targeting main");
  const headSha = pull.head.sha;
  const headRepo = pull.head.repo.full_name;
  core.setOutput("head", headSha);
  core.setOutput("repo", headRepo);
  await clearReadyLabel({
    github,
    context,
    core,
    headSha,
    headRepo,
    prNumber: number,
  });
}

// Fork runs may have no linked PR in workflow_run. Never guess when a
// commit is shared by several branches, or update a closed or retargeted PR.
async function findPullRequest(github, context, headSha, headRepo, prNumber) {
  if (!headSha || !headRepo) return;
  const run = context.payload?.workflow_run;
  const matches = (pull) =>
    pull.state === "open" &&
    pull.base.ref === "main" &&
    pull.head.sha === headSha &&
    pull.head.repo?.full_name === headRepo &&
    (!run?.head_branch || pull.head.ref === run.head_branch);
  const linked = run?.pull_requests ?? [];
  const number = prNumber || (linked.length === 1 && linked[0].number);
  if (number) {
    const { data: pull } = await github.rest.pulls.get({
      ...context.repo,
      pull_number: number,
    });
    return matches(pull) ? pull.number : undefined;
  }
  const pulls = await github.paginate(github.rest.pulls.list, {
    ...context.repo,
    state: "open",
    base: "main",
    per_page: 100,
  });
  const targets = pulls.filter(matches);
  if (targets.length === 1) return targets[0].number;
}

async function findComment(github, owner, repo, number) {
  const comments = await github.paginate(github.rest.issues.listComments, {
    owner,
    repo,
    issue_number: number,
    per_page: 100,
  });
  return comments.find(
    (comment) =>
      comment.user?.type === "Bot" && comment.body?.startsWith(MARKER),
  );
}

function render(problems, { owner, repo, headSha, shortSha, runId }) {
  const blob = `https://github.com/${owner}/${repo}/blob/${headSha}`;
  const count =
    problems.length === 1 ? "1 problem" : `${problems.length} problems`;
  const sections = [];
  let length = 0;
  for (const problem of problems.slice(0, MAX_ROWS)) {
    const row = section(problem, sections.length + 1, blob);
    if (length + row.length > 58000) break;
    sections.push(row);
    length += row.length;
  }
  const more = problems.length - sections.length;
  return [
    MARKER,
    `## ❌ Architecture · ${count} without inline comments`,
    "",
    "Findings outside the diff or beyond the inline review limit appear here.",
    "",
    ...sections,
    ...(more
      ? [`…and ${more} more. See the full report in the run artifacts.`, ""]
      : []),
    ...(runId
      ? [
          `[View the validation run](https://github.com/${owner}/${repo}/actions/runs/${runId})`,
          "",
        ]
      : []),
    "---",
    `<sub>[Application guardrails](${blob}/.development/README.md) · ` +
      `Checked ${shortSha}, updated on every push.</sub>`,
  ].join("\n");
}

/** One problem: what is wrong, where (with the code), and its explanation. */
function section(problem, number, blob) {
  const lines = [`### ${number}. ${text(problem.title || problem.rule)}`, ""];
  const location = where(problem, blob);
  if (location) lines.push(location, "");
  if (typeof problem.code === "string" && problem.code) {
    lines.push(...codeBlock(problem.code, problem.file), "");
  }
  lines.push(...explanation(problem, blob));
  return lines.join("\n");
}

/** Why, how to fix, and the guideline it breaks, quoted and linked. */
function explanation(problem, blob) {
  const lines = [];
  if (problem.why) lines.push(text(problem.why), "");
  if (problem.fix) lines.push(`**How to fix:** ${text(problem.fix)}`, "");
  const guardrail = problem.guardrail;
  if (
    typeof guardrail?.quote === "string" &&
    typeof guardrail.section === "string" &&
    /^[\w-]+$/.test(guardrail.anchor ?? "")
  ) {
    const guide = /^\.development\/guardrails\/[a-z]+\/README\.md$/.test(
      guardrail.path ?? "",
    )
      ? guardrail.path
      : ".development/README.md";
    const name =
      typeof guardrail.guide === "string"
        ? guardrail.guide
        : "Application guardrails";
    lines.push(
      `> ${text(guardrail.quote)}`,
      ">",
      `> — [${text(name)} › ${text(guardrail.section)}](${blob}/${guide}#${guardrail.anchor})`,
      "",
    );
  }
  return lines;
}

/** "[`path/File.tsx`, line 7](link)", or the path when it is a whole file. */
function where({ file, line }, blob) {
  if (typeof file !== "string" || !/^[\w@+./-]+$/.test(file)) return "";
  if (Number.isInteger(line)) {
    return `[\`${file}\`, line ${line}](${blob}/${file}#L${line})`;
  }
  return `[\`${file}\`](${blob}/${file}) (whole file)`;
}

/** A fenced code block that the code cannot close early. */
function codeBlock(code, file) {
  const clean = String(code)
    .slice(0, 200)
    .replace(/[\r\n]+/g, " ");
  const longestRun = Math.max(
    0,
    ...(clean.match(/`+/g) ?? []).map((run) => run.length),
  );
  const fence = "`".repeat(Math.max(3, longestRun + 1));
  const language =
    { ".js": "js", ".sh": "bash", ".go": "go" }[path.extname(file ?? "")] ?? "";
  return [`${fence}${language}`, clean, fence];
}

/**
 * Report text as Markdown that keeps `code spans` but cannot add links,
 * images, HTML or headings, or mention people and issues (a zero-width space
 * after @ and # stops the autolink).
 */
function text(value) {
  return String(value ?? "")
    .slice(0, 500)
    .replace(/[\r\n]+/g, " ")
    .split(/(`[^`]+`)/)
    .map((part, index) =>
      index % 2 === 1
        ? part
        : part
            .replace(/[\\*_[\]|<>~]/g, (char) => `\\${char}`)
            .replace(/[@#]/g, (char) => `${char}${ZERO_WIDTH_SPACE}`),
    )
    .join("");
}

/**
 * Takes `ready to merge` off when CI starts on a new commit; reportCiResult
 * puts it back if that commit passes.
 */
async function clearReadyLabel({
  github,
  context,
  core,
  headSha,
  headRepo,
  prNumber,
}) {
  const { owner, repo } = context.repo;
  const number = await findPullRequest(
    github,
    context,
    headSha,
    headRepo,
    prNumber,
  );
  if (!number) return;
  try {
    await github.rest.issues.removeLabel({
      owner,
      repo,
      issue_number: number,
      name: LABELS.ready.name,
    });
    core.info(`Removed "${LABELS.ready.name}" from #${number} while CI runs`);
  } catch (error) {
    // 404: the pull request did not have the label.
    if (error.status !== 404) throw error;
  }
}

module.exports = { reportCiResult, clearReadyLabel, prepareDispatch };
