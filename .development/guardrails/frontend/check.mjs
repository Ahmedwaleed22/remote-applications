import { readFileSync } from "node:fs";
import { posix as path } from "node:path";
import { parse } from "acorn";
import { simple } from "acorn-walk";
import { isTest } from "../application/test-layout.mjs";
import { checkTest, role } from "./layout.mjs";
import { checkResponsibilities } from "./roles.mjs";
import { checkLifecycle } from "./lifecycle.mjs";
import { checkMarkup, checkTemplates } from "./markup.mjs";
import { checkStyles } from "./styles.mjs";

const read = (file) => readFileSync(file, "utf8");
const script = /\.m?js$/;

function parseModule(file, add, source = read(file)) {
  try {
    return parse(source, {
      sourceType: "module",
      ecmaVersion: "latest",
      locations: true,
    });
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    add(file, "ui-syntax", error.message, error.loc.line);
  }
}

export function checkUI(dir, id, declaration, files, add) {
  const ui = dir + "/ui/";
  const manifest = dir + "/application.json";
  const paths = new Set(
    [...files]
      .filter((file) => file.startsWith(ui))
      .map((file) => file.slice(ui.length)),
  );
  const tests = dir + "/tests/ui/";
  for (const file of files) {
    if (!file.startsWith(tests)) continue;
    const rel = file.slice(tests.length);
    if (!rel.endsWith(".mjs")) {
      add(file, "ui-test", rel);
      continue;
    }
    const tree = parseModule(file, add);
    if (tree)
      checkTest(rel, paths, tree, (node, rule, code) =>
        add(file, rule, code, node.loc.start.line),
      );
  }
  if (!paths.size && declaration == null) return;
  const entry = declaration?.entry ?? "scripts/main.js";
  if (entry !== "scripts/main.js" || !paths.has(entry))
    add(manifest, "ui-entry", String(entry));

  const graph = new Map();
  const licenses = new Set(
    [...paths]
      .filter(
        (rel) =>
          /^vendor\/(.*\/)?licen[cs]e(\.(txt|md))?$/i.test(rel) &&
          read(ui + rel).trim(),
      )
      .map((rel) => path.dirname(rel)),
  );
  for (const rel of paths) {
    const file = ui + rel;
    if (isTest(rel)) {
      add(file, "ui-test", rel);
      continue;
    }
    if (rel.startsWith("vendor/")) {
      let parent = path.dirname(rel);
      while (parent !== "vendor" && !licenses.has(parent))
        parent = path.dirname(parent);
      if (!licenses.has(parent))
        add(file, "ui-vendor", "missing vendor license");
      continue;
    }
    if (/(^|\/)vendor\//.test(rel)) {
      add(file, "ui-vendor", rel);
      continue;
    }
    if (rel.endsWith(".css")) {
      if (!rel.startsWith("style/")) add(file, "ui-style", rel);
      checkStyles(file, read(file), id, add);
      continue;
    }
    if (rel.endsWith(".html"))
      checkMarkup(read(file), 1, (rule, code, line) =>
        add(file, rule, code, line),
      );
    if (!script.test(rel)) {
      if (
        !/^(assets\/|views\/.+\.html$|config\.json$)/.test(rel) ||
        /\.[cm]?[jt]sx?$/i.test(rel)
      )
        add(file, "ui-layout", rel);
      continue;
    }
    const owner = role(rel);
    if (!owner) add(file, "ui-layout", rel);
    const report = (node, rule, code) =>
      add(file, rule, code, node.loc.start.line);
    const sourceText = read(file);
    const tree = parseModule(file, add, sourceText);
    if (!tree) continue;
    checkResponsibilities(tree, owner, report);
    checkLifecycle(tree, sourceText, report);
    checkTemplates(tree, report, (rule, code, line) =>
      add(file, rule, code, line),
    );
    const edges = [];
    graph.set(rel, edges);
    function dependency({ source }) {
      if (!source) return;
      const spec = source.value;
      let target;
      if (
        typeof spec === "string" &&
        /^\.\.?\//.test(spec) &&
        !/[\\?#]/.test(spec)
      ) {
        try {
          target = path.normalize(
            path.join(path.dirname(rel), decodeURIComponent(spec)),
          );
        } catch {
          /* malformed URL */
        }
      }
      if (target && isTest(target)) {
        report(source, "ui-test", target);
        return;
      }
      if (
        !paths.has(target) ||
        !(script.test(target) || target.endsWith(".json"))
      ) {
        report(source, "ui-import", spec ?? "computed import");
        return;
      }
      if (role(target) === "entry") report(source, "ui-wiring", target);
      if (owner === "api" && ["controller", "view"].includes(role(target)))
        report(source, "ui-api", target);
      if (owner === "view" && ["api", "controller"].includes(role(target)))
        report(source, "ui-view", target);
      if (
        owner === "state" &&
        (target.startsWith("vendor/") ||
          ["api", "controller", "view"].includes(role(target)))
      )
        report(source, "ui-state", target);
      edges.push({ target, line: source.loc.start.line });
    }
    simple(tree, {
      ImportDeclaration: dependency,
      ExportNamedDeclaration: dependency,
      ExportAllDeclaration: dependency,
      ImportExpression: dependency,
    });
  }
  checkCycles(graph, ui, add);
  // Remote discovers direct style/*.css children only if styles is omitted.
  const styles =
    declaration?.styles ??
    [...paths].filter((rel) => /^style\/[^/]+\.css$/.test(rel));
  if (!Array.isArray(styles)) {
    add(manifest, "ui-style", "ui.styles must be an array");
    return;
  }
  for (const style of styles) {
    if (!paths.has(style) || !/^(style|vendor)\/.+\.css$/.test(style))
      add(manifest, "ui-style", String(style));
  }
  for (const rel of paths) {
    if (
      rel.startsWith("style/") &&
      rel.endsWith(".css") &&
      !styles.includes(rel)
    )
      add(ui + rel, "ui-style", "stylesheet not loaded by the manifest");
  }
}

function checkCycles(graph, ui, add) {
  const visited = new Set();
  const active = new Set();
  function visit(file) {
    if (visited.has(file)) return;
    visited.add(file);
    active.add(file);
    for (const { target, line } of graph.get(file) ?? []) {
      if (active.has(target)) {
        const stack = [...active];
        add(
          ui + file,
          "ui-cycle",
          [...stack.slice(stack.indexOf(target)), target].join(" → "),
          line,
        );
      } else visit(target);
    }
    active.delete(file);
  }
  for (const file of graph.keys()) visit(file);
}
