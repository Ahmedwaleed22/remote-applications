import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { basename, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { unitOwner } from "./frontend/layout.mjs";
import { report } from "./report.mjs";

const overallMinimum = 50;
const changedMinimum = 80;

// Both the static and measured checks use the same production file inventory.
function layers(dir, files) {
  const host = { name: "host", rule: "go-coverage", sources: [] };
  const container = { name: "container", rule: "go-coverage", sources: [] };
  const ui = { name: "UI", rule: "ui-coverage", sources: [] };
  for (const file of files) {
    const path = file.slice(dir.length + 1);
    if (
      path.startsWith("backend/") &&
      path.endsWith(".go") &&
      !path.endsWith("_test.go")
    ) {
      const build = path.startsWith("backend/container/") ? container : host;
      build.sources.push(file);
    }
    if (path.startsWith("tests/backend/") && path.endsWith("_test.go")) {
      const build = path.startsWith("tests/backend/container/")
        ? container
        : host;
      build.tests = true;
    }
    if (path.startsWith("ui/scripts/") && path.endsWith(".js"))
      ui.sources.push(file);
    if (path.startsWith("tests/ui/")) {
      const owner = unitOwner(path.slice("tests/ui/".length));
      if (owner && files.has(dir + "/ui/" + owner)) ui.tests = true;
    }
  }
  return [host, container, ui].filter((layer) => layer.sources.length);
}

export function checkSuites(dir, files, add) {
  for (const layer of layers(dir, files)) {
    if (!layer.tests)
      add(layer.sources[0], layer.rule, "missing " + layer.name + " tests");
  }
}

// -coverpkg writes the same block for each test binary. Count its statements
// once, accepting a hit from any package, including integration tests.
export function goBlocks(profile, dir) {
  const prefix = "futrx.local/catalog/applications/" + basename(dir) + "/";
  const blocks = new Map();
  const lines = profile.trim().split("\n");
  if (lines.shift() !== "mode: set") throw Error("Invalid Go coverage profile");
  for (const line of lines) {
    const match = /^(.+\.go):(\d+)\.\d+,(\d+)\.\d+ (\d+) ([01])$/.exec(line);
    if (!match || !match[1].startsWith(prefix))
      throw Error("Unexpected Go coverage record: " + line);
    const [, path, start, end, size, hit] = match;
    const key = line.slice(0, -2);
    if (!blocks.has(key) || hit === "1")
      blocks.set(key, {
        file: dir + "/" + path.slice(prefix.length),
        start: Number(start),
        end: Number(end),
        size: Number(size),
        hit: hit === "1",
      });
  }
  return [...blocks.values()].filter((block) => block.size);
}

function uiLines(profile, sources) {
  const hits = new Map();
  let file;
  for (const line of profile.split(/\r?\n/)) {
    if (line.startsWith("SF:")) file = relative(".", line.slice(3));
    const match = /^DA:(\d+),(\d+)/.exec(line);
    if (file && match && Number(match[2]) > 0) {
      if (!hits.has(file)) hits.set(file, new Set());
      hits.get(file).add(Number(match[1]));
    }
  }
  // Node only lists loaded modules. An unimported file contributes zero hits.
  return sources.flatMap((file) => {
    const source = readFileSync(file, "utf8");
    if (!source) return [];
    return source
      .replace(/\n$/, "")
      .split("\n")
      .map((_, i) => ({
        file,
        start: i + 1,
        end: i + 1,
        size: 1,
        hit: hits.get(file)?.has(i + 1),
      }));
  });
}

// Compare the working tree with the PR merge base or local HEAD. Files absent
// from that tree are entirely new, even before the contributor runs git add.
function changes(dir, base) {
  // A push creating the branch uses an all-zero previous commit.
  if (/^0{40}$/.test(base)) return () => true;
  const git = (...args) =>
    execFileSync("git", args, {
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    });
  const tracked = new Set(
    git("ls-tree", "-r", "--name-only", "-z", base, "--", dir).split("\0"),
  );
  const modified = new Set(
    git("diff", "--no-renames", "--name-only", "-z", base, "--", dir).split(
      "\0",
    ),
  );
  const ranges = new Map();
  return ({ file, start, end }) => {
    if (!tracked.has(file)) return true;
    if (!modified.has(file)) return false;
    if (!ranges.has(file)) {
      const diff = git(
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--no-color",
        "--text",
        "--unified=0",
        base,
        "--",
        file,
      );
      const edits = [];
      for (const match of diff.matchAll(
        /^@@ -[\d,]+ \+(\d+)(?:,(\d+))? @@/gm,
      )) {
        const first = Number(match[1]);
        const length = Number(match[2] ?? 1);
        if (length) edits.push([first, first + length - 1]);
      }
      ranges.set(file, edits);
    }
    return ranges.get(file).some(([a, b]) => a <= end && b >= start);
  };
}

export function evaluate(layer, blocks, changed) {
  const failures = [];
  function measure(label, selection, minimum) {
    let covered = 0,
      total = 0;
    for (const block of selection) {
      total += block.size;
      if (block.hit) covered += block.size;
    }
    const ratio = total
      ? ((100 * covered) / total).toFixed(2) + "%"
      : "no data";
    const text = `${layer.name} ${label}: ${ratio} (${covered}/${total}, minimum ${minimum}%)`;
    console.log("Coverage " + text);
    if (total && 100 * covered >= minimum * total) return;
    const first = selection.find((b) => !b.hit);
    failures.push({
      file: first?.file ?? layer.sources[0],
      line: first?.start ?? 1,
      rule: layer.rule,
      code: text,
    });
  }
  measure("overall", blocks, overallMinimum);
  const added = blocks.filter(changed);
  if (added.length) measure("changed", added, changedMinimum);
  return failures;
}

function checkCoverage(dir, stage, base) {
  const files = new Set(
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.parentPath + "/" + entry.name),
  );
  const changed = changes(dir, base);
  const problems = [];
  let go;
  for (const layer of layers(dir, files)) {
    let blocks;
    if (layer.rule === "ui-coverage") {
      blocks = uiLines(readFileSync(stage + "/ui.lcov", "utf8"), layer.sources);
    } else {
      go ??= goBlocks(readFileSync(stage + "/go.cover", "utf8"), dir);
      const sources = new Set(layer.sources);
      blocks = go.filter((block) => sources.has(block.file));
    }
    problems.push(...evaluate(layer, blocks, changed));
  }
  report(problems);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href)
  checkCoverage(...process.argv.slice(2));
