import { simple } from "acorn-walk";

// Exact filenames determine which dependency rules apply. New roles require a
// deliberate choice of boundary here and a matching test and guide entry.
export const roles = new Map(
  [
    ["api", ["api"]],
    ["controller", ["controller", "connection", "service"]],
    ["view", ["view", "find", "input", "visibility", "window", "urls"]],
    [
      "state",
      ["state", "validation", "model", "format", "config", "path", "reconnect"],
    ],
  ].flatMap(([owner, names]) => names.map((name) => [name + ".js", owner])),
);

const layers = new Set([
  "api",
  "apis",
  "app",
  "common",
  "components",
  "config",
  "controller",
  "controllers",
  "helper",
  "helpers",
  "lib",
  "model",
  "main",
  "models",
  "presentation",
  "service",
  "services",
  "shared",
  "state",
  "stores",
  "test",
  "tests",
  "transport",
  "util",
  "utils",
  "vendor",
  "view",
  "views",
]);

export function role(rel) {
  if (rel === "scripts/main.js") return "entry";
  const parts = rel.split("/");
  if (parts.length !== 3 || parts[0] !== "scripts") return;
  const feature = parts[1];
  if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(feature) || layers.has(feature))
    return;
  return roles.get(parts[2]);
}

export function unitOwner(rel) {
  if (!rel.endsWith(".test.mjs")) return;
  const owner = rel.replace(/\.test\.mjs$/, ".js");
  if (role(owner)) return owner;
}

// Test paths are relative to tests/ui/. Their owners are relative to ui/.
export function checkTest(rel, paths, tree, report) {
  if (
    /^(?:[a-z0-9-]+\.)?browser\.test\.mjs$/.test(rel) ||
    /^support\/[a-zA-Z0-9-]+\.mjs$/.test(rel)
  )
    return;
  if (!paths.has(unitOwner(rel))) {
    report(tree, "ui-test", rel);
    return;
  }
  function browserDependency({ source }) {
    if (
      /^(?:@playwright\/test|playwright(?:-core)?|puppeteer(?:-core)?)(\/|$)/.test(
        source?.value,
      )
    )
      report(source, "ui-test", "browser harness in unit test");
  }
  simple(tree, {
    ImportDeclaration: browserDependency,
    ImportExpression: browserDependency,
    CallExpression(node) {
      if (node.callee.name === "require")
        browserDependency({ source: node.arguments[0] });
    },
  });
}
