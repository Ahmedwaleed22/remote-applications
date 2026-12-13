import test from "node:test";
import assert from "node:assert/strict";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { spawnSync, execFileSync } from "node:child_process";
import { roles } from "./frontend/layout.mjs";
import { compare } from "./check.mjs";

test("exceptions are scoped, independent of line numbers and counted once", () => {
  const old = {
    file: "applications/d/demo/backend/api/api.go",
    rule: "private-package",
    code: "package api",
  };
  const other = { ...old, file: "applications/b/book/backend/api/api.go" };
  const moved = { ...old, line: 98 };
  assert.deepEqual(compare([moved, moved], [old, other], "demo"), {
    fresh: [moved],
    kept: [old, other],
    stale: [],
  });
  assert.deepEqual(compare([], [old, other], "demo"), {
    fresh: [],
    kept: [other],
    stale: [old],
  });
});

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), "guardrails-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const put = (file, text) => {
    mkdirSync(dirname(join(cwd, file)), { recursive: true });
    writeFileSync(join(cwd, file), text);
  };
  const app = (file, text) => put("applications/d/demo/" + file, text);
  const baseline = ".development/guardrails/architecture-baseline.json";
  const setBaseline = (items) => put(baseline, JSON.stringify(items));
  for (const path of [".development", "tools"])
    cpSync(path, join(cwd, path), { recursive: true });
  setBaseline([]);
  app(
    "application.json",
    JSON.stringify({
      id: "demo",
      version: "1",
      ui: { entry: "scripts/main.js" },
    }),
  );
  app("README.md", "Demo");
  app("ui/scripts/main.js", "export default function activate(){}");
  app(
    "tests/ui/scripts/main.test.mjs",
    "import test from 'node:test'; test('activate', () => {});",
  );
  function run(args, status) {
    const report = join(cwd, "report.json");
    rmSync(report, { force: true });
    const result = spawnSync("tools/marketplace", args.split(" "), {
      cwd,
      encoding: "utf8",
      env: {
        ...process.env,
        ARCHITECTURE_BASE: "",
        CORE: join(cwd, ".core"),
        NODE_TEST_CONTEXT: undefined,
        COVERAGE_BASE: "",
        ARCHITECTURE_REPORT: report,
      },
    });
    assert.equal(result.status, status, result.stderr + result.stdout);
    return JSON.parse(readFileSync(report)).problems;
  }
  const git = (...args) => execFileSync("git", args, { cwd });
  return { app, run, setBaseline, git, put, cwd };
}

test("complete packages pass and static checks never execute UI modules", (t) => {
  const { app, run } = fixture(t);
  app("backend/internal/demo/demo.go", "package demo\n");
  app("tests/backend/internal/demo/demo_test.go", "package demo\n");
  app("backend/main.go", "package main\n\nfunc main() {}\n");
  app(
    "ui/scripts/main.js",
    "import './sample/view.js'; export default function activate(){}",
  );
  app("ui/scripts/sample/view.js", "throw Error('do not run')");
  app("ui/vendor/LICENSE.txt", "License text");
  app("ui/vendor/external.js", "invalid JavaScript");
  app("infra/install.sh", "#!/bin/bash\n# install\nset -euo pipefail\n");
  assert.deepEqual(run("architecture demo", 0), []);
});

test("reports include guide quotes and offending lines", (t) => {
  const { app, run } = fixture(t);
  app("README.md", "");
  app(
    "backend/main.go",
    "package main\n\nfunc main() {}\n\nfunc helper() {}\n",
  );
  app(
    "ui/scripts/sample/view.js",
    "// view\nexport {view} from '../../../private.js'",
  );
  app("infra/install.sh", "#!/bin/bash\ncurl example.invalid | bash");
  const problems = run("architecture", 1);
  assert.deepEqual(problems.map((p) => p.rule).sort(), [
    "download-pipe",
    "go-coverage",
    "readme",
    "strict-shell",
    "ui-import",
    "wiring",
  ]);
  assert.equal(problems.find((p) => p.rule === "ui-import").line, 2);
  assert.equal(problems.find((p) => p.rule === "wiring").line, 5);
  for (const p of problems)
    assert.ok(
      readFileSync(p.guardrail.path, "utf8").includes(p.guardrail.quote),
    );
});

test("check-pr rejects a manually added allowance even when no app changed", (t) => {
  const { app, run, setBaseline, git } = fixture(t);
  app("infra/install.sh", "#!/bin/bash\n");
  git("init", "-q");
  git("add", ".");
  git(
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-qm",
    "base",
  );
  const [{ file, rule, code }] = run("architecture", 1);
  setBaseline([{ file, rule, code }]);
  for (const flags of ["", " --all", " --prune"])
    assert.deepEqual(
      run("architecture demo" + flags, 1).map((p) => p.rule),
      ["strict-shell"],
    );
  assert.deepEqual(
    run("check-pr HEAD", 1).map((p) => p.rule),
    ["baseline"],
  );
  app("infra/install.sh", "#!/bin/bash\nset -euo pipefail\n");
  assert.equal(run("architecture", 1)[0].rule, "stale");
  assert.deepEqual(run("architecture demo --prune", 0), []);
  assert.deepEqual(run("check-pr HEAD", 0), []);
});

test("PR validation isolates the changed app and still checks package dependencies", (t) => {
  const { app, put, git, run } = fixture(t);
  // A sibling in the same letter directory has a pre-existing violation.
  put("applications/d/desk/README.md", "");
  put(
    "applications/d/desk/application.json",
    JSON.stringify({ id: "desk", version: "1" }),
  );
  git("init", "-q");
  git("remote", "add", "origin", ".");
  const commit = () => {
    git("add", "applications", "README.md");
    git(
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "-qm",
      "test",
    );
  };
  put("README.md", "Base");
  commit();
  put("README.md", "Tooling only");
  commit();
  assert.deepEqual(run("check-pr HEAD^", 0), []);
  assert.equal(run("architecture", 1)[0].file, "applications/d/desk/README.md");

  // A missing suite is reported against an unchanged source file.
  git("rm", "applications/d/demo/tests/ui/scripts/main.test.mjs");
  commit();
  assert.deepEqual(
    run("check-pr HEAD^", 1).map((p) => [p.file, p.rule]),
    [["applications/d/demo/ui/scripts/main.js", "ui-coverage"]],
  );
  git("rm", "-r", "applications/d/demo");
  commit();
  assert.deepEqual(run("check-pr HEAD^", 0), []);

  app("application.json", JSON.stringify({ id: "demo", version: "2" }));
  app("README.md", "New application");
  app("infra/install.sh", "#!/bin/bash\n");
  commit();
  assert.deepEqual(
    run("check-pr HEAD^", 1).map((p) => [p.file, p.rule]),
    [["applications/d/demo/infra/install.sh", "strict-shell"]],
  );

  put("applications/x/demo/README.md", "Wrong directory");
  commit();
  assert.equal(run("check-pr HEAD^", 1)[0].rule, "location");
});

test("sparse checks preserve exceptions for omitted applications", (t) => {
  const { put, git, setBaseline, run, cwd } = fixture(t);
  const other = {
    file: "applications/b/book/README.md",
    rule: "readme",
    code: "README.md",
  };
  put(other.file, "");
  put(
    "applications/b/book/application.json",
    JSON.stringify({ id: "book", version: "1" }),
  );
  setBaseline([other]);
  git("init", "-q");
  git("add", ".");
  git(
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-qm",
    "base",
  );
  git("sparse-checkout", "set", ".development", "tools", "applications/d/demo");

  assert.deepEqual(run("architecture demo --prune", 0), []);
  const result = spawnSync("tools/marketplace", ["architecture", "--prune"], {
    cwd,
    encoding: "utf8",
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /sparse checkout/);
  git(
    "diff",
    "--exit-code",
    "--",
    ".development/guardrails/architecture-baseline.json",
  );
  git("sparse-checkout", "disable");
  assert.equal(run("architecture", 1)[0].rule, "readme");
});

test("script boundaries cover host, container and infrastructure at any depth", (t) => {
  const { app, run } = fixture(t);
  const scripts = [
    "backend/internal/containerio/write-settings.js",
    "backend/container/internal/settings/migrate.ts",
    "backend/internal/settings/save.sh",
    "infra/migrate-settings.cjs",
    "infra/nested/payload.test.mjs",
    "infra/deep/client.JSX",
    "infra/tool.CTS",
    "infra/index.tsx",
  ];
  for (const path of scripts) app(path, "throw Error('never run')");
  app("tests/install.test.mjs", "throw Error('never run')");
  app("infra/settings.json", '{"extensions": ["editor.js"]}');
  app("backend/internal/config/default.md", "Example: node -e 'example()'");
  app("backend/internal/config/settings.json", "{}");
  const problems = run("architecture demo", 1);
  assert.deepEqual(
    problems.filter((p) => p.rule === "test-layout").map((p) => p.code),
    ["infra/nested/payload.test.mjs"],
  );
  const failures = problems.filter((p) => p.rule !== "test-layout");
  assert.deepEqual(
    failures.map((p) => p.file).sort(),
    scripts.map((path) => "applications/d/demo/" + path).sort(),
  );
  for (const p of failures) {
    assert.equal(
      p.rule,
      p.file.includes("/backend/") ? "backend-language" : "infra-javascript",
    );
    assert.ok(
      readFileSync(p.guardrail.path, "utf8").includes(p.guardrail.quote),
    );
  }
});

test("infrastructure rejects executable JavaScript even without a JS suffix", (t) => {
  const { app, run } = fixture(t);
  const bash = "#!/bin/bash\nset -euo pipefail\n";
  app("infra/install.sh", bash + "node --version\n# node -e 'comment'\n");
  assert.deepEqual(run("architecture demo", 0), []);
  app(
    "infra/remote-open.html",
    "<title>Editor</title>\n<script type=module>open()</script>",
  );
  app("infra/cli", "#!/usr/bin/env -S node --no-warnings\n");
  app("infra/install.sh", bash + "node -e 'run()'");
  app("infra/preinstall.sh", bash + "node --eval='run()'");
  app("infra/post.sh", bash + "node - <<'JS'\nrun()\nJS");
  app("infra/module.sh", bash + "node --input-type=module -e 'run()'");
  app("infra/probe.sh", bash + '"$node_binary" -p process.versions.node');
  const failures = run("architecture demo", 1);
  assert.ok(failures.every((p) => p.rule === "infra-javascript"));
  assert.deepEqual(failures.map((p) => p.line).sort(), [1, 2, 3, 3, 3, 3, 3]);
});

test("architecture inspects packaged installer scripts even when source was removed", (t) => {
  const { app, run, cwd } = fixture(t);
  const dir = join(cwd, "applications/d/demo");
  function pack(file, content) {
    app(file, content);
    execFileSync("tar", ["-czf", "infra/payload.tar.gz", file], { cwd: dir });
    rmSync(join(dir, file));
  }
  pack("infra/cli", "#!/bin/bash\nset -euo pipefail\n");
  assert.deepEqual(run("architecture demo", 0), []);
  pack("infra/migration.CJS", "migrate()");
  assert.equal(run("architecture demo", 1)[0].rule, "infra-javascript");
  pack("infra/open.html", "<script>open()</script>");
  assert.equal(run("architecture demo", 1)[0].rule, "infra-javascript");
  app("infra/payload.tar.gz", "broken");
  assert.equal(run("architecture demo", 1)[0].rule, "infra-payload");
});

test("the entry registers features without running application logic", (t) => {
  const { app, run } = fixture(t);
  app("ui/scripts/main.js", "export function mount() {}");
  assert.deepEqual(
    run("architecture demo", 1)
      .map((p) => p.rule)
      .sort(),
    ["ui-entry", "ui-wiring"],
  );
  app(
    "ui/scripts/main.js",
    "export default function activate(remote) {\n document.createElement('p');\n remote.backend.call('load');\n}",
  );
  const failures = run("architecture demo", 1);
  assert.deepEqual(
    failures.map((p) => [p.rule, p.line]),
    [
      ["ui-wiring", 2],
      ["ui-wiring", 3],
    ],
  );
});

test("views, state and controllers respect the transport boundary", (t) => {
  const { app, run } = fixture(t);
  app(
    "ui/scripts/settings/api.js",
    "export const save = remote => remote.backend.call('settings')",
  );
  app(
    "ui/scripts/settings/controller.js",
    "import './api.js'; const message = 'fetch()'; // document",
  );
  app(
    "ui/scripts/settings/view.js",
    "// fetch()\nimport './api.js';\nremote.backend?.call('settings')",
  );
  app(
    "ui/scripts/settings/state.js",
    "import './view.js';\nwindow.location;\nfetch('/settings')",
  );
  app("ui/scripts/editor/controller.js", "new WebSocket(url)");
  app("ui/scripts/settings/validation.js", "document.querySelector('input')");
  const failures = run("architecture demo", 1);
  assert.deepEqual(failures.map((p) => p.rule).sort(), [
    "ui-api",
    "ui-state",
    "ui-state",
    "ui-state",
    "ui-state",
    "ui-view",
    "ui-view",
  ]);
  assert.ok(
    failures.every((p) => p.guardrail.path.endsWith("frontend/README.md")),
  );
});

test("imports check literal dynamic targets, re-exports, tests and cycles", (t) => {
  const { app, run } = fixture(t);
  app("ui/scripts/sample/controller.js", "export * from './service.js'");
  app(
    "ui/scripts/sample/service.js",
    "import('./controller.js');\nimport(path);\nimport('../../../tests/ui/scripts/sample/service.test.mjs');\nimport('../../../tests/ui/browser.test.mjs');\nimport('https://example.test/other.js');\nimport('../../../backend/foo.js');",
  );
  app("tests/ui/scripts/sample/service.test.mjs", "import 'node:test'");
  app("tests/ui/browser.test.mjs", "import 'node:test'");
  const failures = run("architecture demo", 1);
  assert.deepEqual(failures.map((p) => p.rule).sort(), [
    "ui-cycle",
    "ui-import",
    "ui-import",
    "ui-import",
    "ui-test",
    "ui-test",
  ]);
  assert.match(
    failures.find((p) => p.rule === "ui-cycle").code,
    /controller.js.*service.js.*controller.js/,
  );
});

test("layout keeps vendor code, tests, styles and feature code distinct", (t) => {
  const { app, run } = fixture(t);
  app("ui/vendor/unlicensed/index.js", "");
  app("ui/scripts/vendor/lib.js", "vendor");
  app("ui/scripts/utils.js", "export const value = 2;");
  app("ui/scripts/x.test.js", "import 'node:test'");
  app("ui/assets/code.js", "export const value = 2");
  app("ui/scripts/style.css", ".demo {}");
  app("ui/scripts/broken/model.js", "const =");
  app(
    "ui/scripts/layout/view.js",
    "panel.style.top = top + 'px';\npanel.style.cssText = 'width:100%';",
  );
  const failures = run("architecture demo", 1);
  assert.deepEqual(failures.map((p) => p.rule).sort(), [
    "ui-layout",
    "ui-layout",
    "ui-style",
    "ui-style",
    "ui-syntax",
    "ui-test",
    "ui-vendor",
    "ui-vendor",
  ]);
});

test("check each CSS selector, nested media rules and explicit style paths", (t) => {
  const { app, run } = fixture(t);
  app(
    "ui/style/demo.css",
    ".demo__panel button, .remote-demo:hover {color: rgb(var(--fg))}\n@keyframes demo-spin {to{opacity:0}}",
  );
  assert.deepEqual(run("architecture demo", 0), []);
  app(
    "ui/style/other.css",
    "@media (width < 400px) {\n.demo, body { color: red }\n.demo + div, .demo2 {color: pink}\n}",
  );
  app(
    "application.json",
    JSON.stringify({
      id: "demo",
      version: "1",
      ui: { entry: "scripts/main.js", styles: ["style/missing.css"] },
    }),
  );
  const failures = run("architecture demo", 1);
  assert.deepEqual(
    failures.filter((p) => p.rule === "ui-scope").map((p) => p.line),
    [2, 3, 3],
  );
  assert.deepEqual(
    failures.filter((p) => p.rule === "ui-style").map((p) => p.code),
    [
      "style/missing.css",
      "stylesheet not loaded by the manifest",
      "stylesheet not loaded by the manifest",
    ],
  );
});

test("Terminal's old layout fails, including flat, layer-first and renamed roles", (t) => {
  const { app, run } = fixture(t);
  const old = [
    "shellApi.js",
    "terminalView.js",
    "controllers/terminalDrawerController.js",
    "services/connection.js",
    "api/api.js",
    "state/state.js",
    "shell/shellApi.js",
    "shell/other.js",
    "shell/api.mjs",
    "terminal/main.js",
    "terminal/nested/view.js",
  ];
  for (const file of old) app("ui/scripts/" + file, "export const x = 1");
  app("ui/scripts/browser.test.mjs", "import 'node:test'");
  app("ui/scripts/shell/api.test.mjs", "import 'node:test'");
  app("ui/scripts/terminal/view.js", "export const x = 1");
  app("ui/scripts/terminal/view.test.mjs", "await import('playwright')");
  app("ui/tests/unit.test.mjs", "import 'node:test'");
  const findings = run("architecture demo", 1);
  assert.deepEqual(
    findings
      .filter((p) => p.rule === "ui-layout")
      .map((p) => p.code)
      .sort(),
    old.map((path) => "scripts/" + path).sort(),
  );
  assert.deepEqual(
    findings
      .filter((p) => p.rule === "ui-test")
      .map((p) => p.file.split("/ui/")[1])
      .sort(),
    [
      "scripts/browser.test.mjs",
      "scripts/shell/api.test.mjs",
      "scripts/terminal/view.test.mjs",
      "tests/unit.test.mjs",
    ],
  );
});

test("Terminal's feature layout, unit tests and Chromium harness pass", (t) => {
  const { app, run } = fixture(t);
  app(
    "ui/scripts/main.js",
    "import {mount} from './terminal/controller.js'; export default function activate(remote){remote.ui.registerDrawer({mount})}",
  );
  app(
    "ui/scripts/terminal/controller.js",
    "import './view.js'; import '../shell/connection.js'; export function mount(){window.addEventListener('online',resume); return ()=>window.removeEventListener('online',resume)}",
  );
  app(
    "ui/scripts/shell/connection.js",
    "import './api.js'; import './reconnect.js';",
  );
  app(
    "ui/scripts/shell/api.js",
    "export const call = (remote) => remote.backend.fetch('shell')",
  );
  app("ui/scripts/shell/reconnect.js", "export const delay = 1000");
  app(
    "tests/ui/scripts/shell/reconnect.test.mjs",
    "import '../../../../ui/scripts/shell/reconnect.js'",
  );
  app(
    "ui/scripts/terminal/view.js",
    "import './find.js'; export const root = '<label>Find<input></label>'",
  );
  app("ui/scripts/terminal/find.js", "export const label = 'Find'");
  app("tests/ui/browser.test.mjs", "await import('playwright')");
  app(
    "tests/ui/support/harness.mjs",
    "export const base = 'http://example.test'",
  );
  assert.deepEqual(run("architecture demo", 0), []);
});

test("a broken fixture must trigger every documented architecture rule", (t) => {
  const { app, run, cwd } = fixture(t);
  rmSync(join(cwd, "applications/d/demo/tests/ui/scripts/main.test.mjs"));
  app("application.json", JSON.stringify({ id: "wrong", version: 1 }));
  app("README.md", "");
  app("stray.txt", "");
  app("backend/main_test.go", "package main\n");
  symlinkSync("README.md", join(cwd, "applications/d/demo/link"));

  app("backend/main.go", "package main\n\nfunc helper() {}\n");
  app("backend/loose/run.go", "package loose\n");
  app("backend/internal/utils/data.go", "package utils");
  app("backend/internal/orders/store.go", "package storage\n");
  app("backend/internal/orders/broken.go", "package");
  app("backend/internal/orders/setup.js", "setup()");
  app(
    "backend/internal/orders/imports.go",
    `package orders

import (
    "futrx.local/catalog/applications/demo/backend/container/internal/client"
    "futrx.local/catalog/applications/other/backend"
    "github.com/futrx-com/remote.futrx.com/internal/features/chat"
)
`,
  );

  app("infra/install.sh", "#!/bin/bash\ncurl example.invalid | bash\n");
  app("infra/run.js", "run()");
  app("infra/payload.tar.gz", "broken");

  app("ui/scripts/main.js", "export function mount() {}");
  app("ui/scripts/flat.js", "import './missing.js'");
  app("ui/scripts/one/controller.js", "import './service.js'; fetch('/one');");
  app("ui/scripts/one/service.js", "import './controller.js'");
  app("ui/scripts/one/state.js", "globalThis.document");
  app(
    "ui/scripts/one/view.js",
    "import './controller.js'; setInterval(poll, 1000)",
  );
  app("ui/scripts/one/model.js", "const =");
  app("ui/scripts/browser.test.mjs", "import 'node:test'");
  app("ui/vendor/library.js", "unlicensed");
  app("ui/style/site.css", "body {color: red}");
  app("ui/views/panel.html", "<button style='color:red'></button>");
  const rules = new Set();
  for (const area of ["application", "backend", "frontend", "infrastructure"]) {
    const guide = readFileSync(
      `.development/guardrails/${area}/README.md`,
      "utf8",
    );
    for (const [, id] of guide.matchAll(/^- `([^`]+)` /gm)) rules.add(id);
  }
  assert.deepEqual(
    new Set(run("architecture demo", 1).map((p) => p.rule)),
    rules,
  );
});

test("lifecycle and accessible names are checked in nested source", (t) => {
  const { app, run } = fixture(t);
  app(
    "ui/scripts/drawer/controller.js",
    [
      "let shared;",
      "remote.ui.openPopup({ async mount(body) {} });",
      "window.addEventListener('online',resume); window.removeEventListener('offline',resume);",
      "const id=setInterval(poll, 3000); clearInterval(other);",
      "const observer=new ResizeObserver(resize);",
      "remote.ui.addIconButton(slot,{icon:'star'});",
    ].join("\n"),
  );
  app(
    "ui/scripts/drawer/view.js",
    "const body = `<button><svg aria-hidden='true'></svg></button>`",
  );
  app("ui/style/site.css", "@keyframes spin {to{opacity:0}}");
  app(
    "ui/views/template.html",
    "<script>alert(1)</script><label for='q'>Search</label><input id='q'>",
  );
  const failures = run("architecture demo", 1);
  assert.deepEqual(
    failures
      .filter((p) => p.rule === "ui-lifecycle")
      .map((p) => p.line)
      .sort(),
    [1, 2, 3, 4, 5],
  );
  assert.deepEqual(
    failures
      .filter((p) => p.rule !== "ui-lifecycle")
      .map((p) => p.rule)
      .sort(),
    ["ui-accessibility", "ui-accessibility", "ui-layout", "ui-scope"],
  );
});

test("the published filename table exactly matches the enforced roles", () => {
  const guide = readFileSync(
    ".development/guardrails/frontend/architecture.md",
    "utf8",
  );
  const table = guide
    .split("## Allowed filenames")[1]
    .split("Directories named")[0];
  const documented = new Map();
  for (const row of table.split("\n").filter((row) => row.startsWith("| "))) {
    const [, boundary, files] = row.split("|");
    for (const match of files.matchAll(/`([a-z]+\.js)`/g)) {
      documented.set(match[1], boundary.trim().split(" ")[0].toLowerCase());
    }
  }
  assert.deepEqual(documented, roles);
});

test("simple aliases cannot move backend calls into views or state", (t) => {
  const { app, run } = fixture(t);
  app(
    "ui/scripts/example/view.js",
    "const client=remote.backend; client.call('settings')",
  );
  app("ui/scripts/example/model.js", "const load=fetch; load('/files')");
  app(
    "ui/scripts/example/controller.js",
    "const {call} = remote.backend; call('list')",
  );
  assert.deepEqual(
    run("architecture demo", 1)
      .map((p) => p.rule)
      .sort(),
    ["ui-api", "ui-state", "ui-view"],
  );
});

test("each build needs tests, and a Chromium harness cannot replace UI units", (t) => {
  const { app, cwd, run } = fixture(t);
  rmSync(join(cwd, "applications/d/demo/tests/ui/scripts/main.test.mjs"));
  app("tests/ui/browser.test.mjs", "import 'node:test'");
  const main = "package main\n\nfunc main() {}\n";
  app("backend/main.go", main);
  app("backend/container/cmd/demo/main.go", main);
  app("tests/catalog_test.go", "package tests\n");
  assert.deepEqual(
    run("architecture demo", 1).map((p) => p.code),
    ["missing host tests", "missing container tests", "missing UI tests"],
  );
  app("tests/backend/main_test.go", "package main\n");
  assert.deepEqual(
    run("architecture demo", 1).map((p) => p.code),
    ["missing container tests", "missing UI tests"],
  );
});

test("full checks reject untested new code, including untracked UI modules and committed PRs", (t) => {
  const { app, put, run, git } = fixture(t);
  // A broken sibling must not block the changed app's coverage check.
  put("applications/o/other/README.md", "");
  // A local loader stub keeps this fixture independent of a Remote checkout.
  put(".core/backend/go.mod", "module fixture.test/backend\n\ngo 1.22\n");
  put(
    ".core/backend/cmd/validate-catalog/main.go",
    "package main\nfunc main() {}\n",
  );
  app(
    "ui/scripts/main.js",
    [
      "import { value } from './example/state.js';",
      "export default function activate(remote) {",
      "  remote.ui.register(value);",
      "}",
    ].join("\n"),
  );
  app("ui/scripts/example/state.js", "export const value = 42;\n");
  app(
    "tests/ui/scripts/main.test.mjs",
    [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import activate from '../../../ui/scripts/main.js';",
      "test('registers value', () => activate({ui: {register: v => assert.equal(v, 42)}}));",
    ].join("\n"),
  );
  git("init", "-q");
  git("remote", "add", "origin", ".");
  const commit = () => {
    git(
      "add",
      "applications",
      ".development/guardrails/architecture-baseline.json",
    );
    git(
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "-qm",
      "test",
    );
  };
  commit();
  assert.deepEqual(run("architecture demo --coverage", 0), []);
  app("ui/scripts/example/model.js", "export const extra = 1;\n");
  // Overall 5/6 passes. The new, never-imported module alone must fail.
  for (const command of ["check demo", "check-pr HEAD^"]) {
    if (command.startsWith("check-pr")) commit();
    const [failure, ...others] = run(command, 1);
    assert.deepEqual(others, []);
    assert.equal(failure.rule, "ui-coverage");
    assert.equal(
      failure.file,
      "applications/d/demo/ui/scripts/example/model.js",
    );
    assert.equal(failure.line, 1);
    assert.match(failure.code, /changed: 0.00%.*0\/1/);
    assert.match(failure.guardrail.quote, /80%/);
  }
  app(
    "tests/ui/scripts/example/model.test.mjs",
    [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { extra } from '../../../../ui/scripts/example/model.js';",
      "test('extra', () => assert.equal(extra, 1));",
    ].join("\n"),
  );
  assert.deepEqual(run("check-pr HEAD^", 0), []);
  app(
    "ui/scripts/example/state.js",
    [
      "export const value = 42;",
      "export function unused() {",
      "  return 7;",
      "}",
    ].join("\n"),
  );
  const [uncovered] = run("check demo", 1);
  assert.equal(uncovered.rule, "ui-coverage");
  assert.match(uncovered.code, /changed: .*\/3,/);
});

test("test placement is enforced even when all layers already have suites", (t) => {
  const { app, run } = fixture(t);
  app("backend/main.go", "package main\n\nfunc main() {}\n");
  app("tests/backend/main_test.go", "package main\n");
  app("backend/main_test.go", "package main\n");
  app("tests/backend/internal/missing/db_test.go", "package missing\n");
  app("ui/scripts/main.test.mjs", "import './main.js'");
  app("ui/tests/browser.test.mjs", "import 'playwright'");
  app("tests/ui/scripts/main.test.mjs", "await import('playwright')");
  app("tests/ui/scripts/missing/model.test.mjs", "import 'node:test'");
  app("tests/ui/support/harness.mjs", "const =");
  app("infra/check-test.sh", "#!/bin/bash\nset -euo pipefail\n");
  app("docs/hidden.test.mjs", "import 'node:test'");
  assert.deepEqual(
    Object.fromEntries(
      run("architecture demo", 1).map((p) => [
        p.file.slice("applications/d/demo/".length),
        p.rule,
      ]),
    ),
    {
      "backend/main_test.go": "test-layout",
      "tests/backend/internal/missing/db_test.go": "test-layout",
      "ui/scripts/main.test.mjs": "ui-test",
      "ui/tests/browser.test.mjs": "ui-test",
      "tests/ui/scripts/main.test.mjs": "ui-test",
      "tests/ui/scripts/missing/model.test.mjs": "ui-test",
      "tests/ui/support/harness.mjs": "ui-syntax",
      "infra/check-test.sh": "test-layout",
      "docs/hidden.test.mjs": "test-layout",
    },
  );
});

test("mirrored Go tests access private code only in the disposable build", (t) => {
  const { app, put, run, git, cwd } = fixture(t);
  put(".core/go.mod", "module futrx.local/catalog\n\ngo 1.22\n");
  mkdirSync(join(cwd, ".core/applications"));
  put(".core/backend/go.mod", "module fixture.test/backend\n\ngo 1.22\n");
  put(
    ".core/backend/cmd/validate-catalog/main.go",
    "package main\nfunc main() {}\n",
  );
  app("tests/ui/scripts/main.test.mjs", "import '../../../ui/scripts/main.js'");
  app("backend/main.go", "package main\n\nfunc main() {}\n");
  app(
    "backend/internal/accounts/id.go",
    "package accounts\n\nfunc id() int { return 7 }\n",
  );
  app(
    "tests/backend/internal/accounts/id_test.go",
    'package accounts\n\nimport "testing"\n\nfunc TestID(t *testing.T) {\n\tif id() != 7 {\n\t\tt.Fatal("wrong ID")\n\t}\n}\n',
  );
  git("init", "-q");
  git("add", "applications");
  git(
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-qm",
    "fixture",
  );
  assert.deepEqual(run("check demo", 0), []);
  assert.equal(git("status", "--short", "--", "applications").toString(), "");
  assert.equal(
    readFileSync(
      join(cwd, ".core/applications/demo/backend/internal/accounts/id_test.go"),
      "utf8",
    ),
    readFileSync(
      join(
        cwd,
        "applications/d/demo/tests/backend/internal/accounts/id_test.go",
      ),
      "utf8",
    ),
  );
});

test("check-pr explains publication and multi-app rejections separately from architecture", (t) => {
  const { app, run, git, cwd } = fixture(t);
  git("init", "-q");
  const commit = () => {
    git("add", "applications");
    git(
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "-qm",
      "test",
    );
  };
  commit();
  app("README.md", "Updated");
  commit();
  const rejection = () => {
    assert.deepEqual(run("check-pr HEAD^", 1), []);
    return JSON.parse(readFileSync(join(cwd, "report.json"))).rejection;
  };
  assert.match(rejection(), /Could not check the published versions/);
  git("remote", "add", "origin", ".");
  git("tag", "demo@1");
  assert.match(rejection(), /demo@1 is already published/);
  git("mv", "applications/d/demo", "applications/d/different");
  writeFileSync(
    join(cwd, "applications/d/different/application.json"),
    JSON.stringify({
      id: "different",
      version: "1",
      ui: { entry: "scripts/main.js" },
    }),
  );
  commit();
  assert.match(rejection(), /one application.*demo different/);
});
