import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { report } from "./report.mjs";
import { checkSuites } from "./coverage.mjs";
import { checkTestLayout } from "./application/test-layout.mjs";
import { checkUI } from "./frontend/check.mjs";
import { checkScriptBoundary } from "./script-boundaries.mjs";
import { checkScript } from "./infrastructure/check.mjs";
import { pathToFileURL } from "node:url";

const root = ".development/guardrails";
const baselineFile = root + "/architecture-baseline.json";
const idPattern = /^[a-z0-9][a-z0-9-]*$/;
const read = (file) => readFileSync(file, "utf8");

function checkApplication(dir, name, go, add) {
  const files = new Set();
  function walk(folder) {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const file = folder + "/" + entry.name;
      if (!entry.isDirectory() && !entry.isFile()) {
        add(file, "regular-files", entry.name);
        continue;
      }
      if (
        folder === dir &&
        !(
          entry.isDirectory()
            ? ["backend", "ui", "infra", "skills", "tests", "docs"]
            : ["README.md", "application.json"]
        ).includes(entry.name)
      )
        add(file, "layout", entry.name);
      if (entry.isDirectory()) walk(file);
      else files.add(file);
    }
  }
  walk(dir);
  const manifest = dir + "/application.json";
  const readme = dir + "/README.md";
  if (!files.has(readme) || !read(readme).trim())
    add(readme, "readme", "README.md");
  let app;
  if (files.has(manifest)) {
    try {
      app = JSON.parse(read(manifest));
    } catch (error) {
      add(manifest, "manifest", error.message);
    }
  }
  if (typeof app?.version !== "string" || !app.version.trim())
    add(manifest, "manifest", "version");
  if (app?.id !== name) add(manifest, "location", "id");
  checkTestLayout(dir, files, add);
  checkSuites(dir, files, add);
  checkUI(dir, name, app?.ui, files, add);
  const commands = new Set();
  let host = false,
    container = false;
  for (const file of files) {
    const rel = file.slice(dir.length + 1);
    if (rel.startsWith("infra/") || rel.startsWith("backend/"))
      checkScriptBoundary(file, rel, add);
    if (file.endsWith(".go")) {
      go.push(file);
      if (rel.startsWith("backend/container/")) {
        container = true;
        const cmd = /^backend\/container\/cmd\/([^/]+)\//.exec(rel);
        if (cmd) commands.add(cmd[1]);
      } else if (rel.startsWith("backend/")) host = true;
    }
    if (rel.startsWith("infra/") && file.endsWith(".sh"))
      checkScript(file, read(file), add);
  }
  if ((host || app?.backend) && !files.has(dir + "/backend/main.go"))
    add(manifest, "entry", "missing backend/main.go");
  if (container && !commands.size)
    add(manifest, "entry", "missing container command");
  for (const cmd of commands) {
    const main = dir + "/backend/container/cmd/" + cmd + "/main.go";
    if (!files.has(main)) add(main, "entry", "missing command main.go");
  }
}
function scan(id) {
  const problems = [];
  const go = [];
  function add(file, rule, code, line = 1) {
    problems.push({ file, rule, code, line });
  }
  let found = false;
  for (const letter of readdirSync("applications", { withFileTypes: true })) {
    if (id && letter.name !== id[0]) continue;
    const group = "applications/" + letter.name;
    if (!letter.isDirectory() || !/^[a-z0-9]$/.test(letter.name)) {
      add(group, "location", letter.name);
      continue;
    }
    for (const entry of readdirSync(group, { withFileTypes: true })) {
      if (id && entry.name !== id) continue;
      const dir = group + "/" + entry.name;
      if (
        !entry.isDirectory() ||
        !idPattern.test(entry.name) ||
        entry.name[0] !== letter.name
      ) {
        add(dir, "location", entry.name);
        continue;
      }
      found = true;
      checkApplication(dir, entry.name, go, add);
    }
  }
  if (id && !found) throw Error("Application not found: " + id);
  if (go.length) {
    const output = execFileSync("go", ["run", ".", process.cwd()], {
      cwd: root + "/backend/architecture",
      input: JSON.stringify(go),
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    });
    problems.push(...JSON.parse(output));
  }
  return problems;
}

// Use file, rule and offending declaration/import as the identity. Moving a
// line must not change its status. Consume one allowance per occurrence.
export function compare(problems, baseline, id) {
  const key = (p) => JSON.stringify([p.file, p.rule, p.code]);
  const remaining = new Map();
  for (const p of baseline) {
    const k = key(p);
    remaining.set(k, (remaining.get(k) ?? 0) + 1);
  }
  const fresh = problems.filter((p) => {
    const k = key(p);
    if (!remaining.get(k)) return true;
    remaining.set(k, remaining.get(k) - 1);
    return false;
  });
  const stale = [];
  const kept = baseline.filter((p) => {
    const k = key(p);
    if (
      (id && !p.file.startsWith("applications/" + id[0] + "/" + id + "/")) ||
      !remaining.get(k)
    )
      return true;
    remaining.set(k, remaining.get(k) - 1);
    stale.push(p);
    return false;
  });
  return { fresh, stale, kept };
}

// Keep both sides of a rename so a cross-app move still hits the PR limit.
// The entire changed package supplies context for imports, missing tests and
// deleted files. No unrelated package should contribute to a PR report.
function checkPullRequest(base) {
  const changes = execFileSync(
    "git",
    [
      "diff",
      "--no-renames",
      "--name-status",
      "-z",
      base,
      "HEAD",
      "--",
      "applications",
    ],
    { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  ).split("\0");
  const ids = new Set();
  const problems = [];
  for (let i = 0; i + 1 < changes.length; i += 2) {
    const status = changes[i],
      file = changes[i + 1];
    const [, group, id, child] = file.split("/");
    if (!child || !idPattern.test(id) || group !== id[0]) {
      if (status !== "D")
        problems.push({ file, rule: "location", line: 1, code: file });
      continue;
    }
    ids.add(id);
  }

  // A removed package has no remaining source. Multi-app submissions are
  // rejected separately by the marketplace command, before running tests.
  const [id] = ids;
  if (ids.size === 1 && existsSync(`applications/${id[0]}/${id}`)) {
    console.error(`Checking architecture for ${id}`);
    for (const problem of scan(id)) problems.push(problem);
  }

  const baseline = JSON.parse(read(baselineFile));
  // The rollout PR introduces the first baseline. All later PRs can only shrink it.
  if (
    execFileSync("git", ["ls-tree", "--name-only", base, "--", baselineFile], {
      encoding: "utf8",
    }).trim()
  ) {
    const previous = execFileSync("git", ["show", base + ":" + baselineFile], {
      encoding: "utf8",
    });
    for (const p of compare(baseline, JSON.parse(previous)).fresh)
      problems.push({
        file: baselineFile,
        rule: "baseline",
        code: p.file + " " + p.rule,
        fix: "Remove the new exception and fix the source instead.",
      });
  }
  report(problems);
  console.error("PR architecture:", problems.length, "failure(s).");
  // stdout is the package list consumed by tools/marketplace check-pr.
  for (const name of [...ids].sort()) console.log(name);
}

function main(args) {
  if (args.length === 1 && args[0] === "--pr" && process.env.ARCHITECTURE_BASE)
    return checkPullRequest(process.env.ARCHITECTURE_BASE);
  const all = args.includes("--all"),
    prune = args.includes("--prune");
  const ids = args.filter((arg) => !["--all", "--prune"].includes(arg));
  if (ids.length > 1 || ids.some((id) => !idPattern.test(id)))
    throw Error("Usage: tools/marketplace architecture [id] [--all] [--prune]");
  const id = ids[0];
  const problems = scan(id);
  const baseline = JSON.parse(read(baselineFile));
  const { fresh, stale, kept } = compare(problems, baseline, id);
  if (prune && stale.length)
    writeFileSync(baselineFile, JSON.stringify(kept, null, 2) + "\n");
  // The baseline is only for tracking removals. It cannot waive a violation.
  const failures = [...problems];
  if (!prune)
    for (const p of stale)
      failures.push({
        file: baselineFile,
        rule: "stale",
        code: p.file + " " + p.rule,
        fix: "Run tools/marketplace architecture --prune to remove this resolved exception.",
      });
  report(failures);
  if (all)
    for (const p of problems)
      if (!fresh.includes(p))
        console.log("Known", p.file + ":" + p.line, p.rule, p.code);
  console.log(
    "Static architecture:",
    failures.length,
    "failure(s),",
    problems.length - fresh.length,
    "known,",
    prune ? stale.length : 0,
    "pruned.",
  );
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
