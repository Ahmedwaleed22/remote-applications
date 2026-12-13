import { simple } from "acorn-walk";

function checkEntry(tree, report) {
  let count = 0;
  for (const item of tree.body) {
    const node = item.declaration ?? item;
    if (item.type === "ImportDeclaration") continue;
    if (
      item.type === "VariableDeclaration" &&
      item.kind === "const" &&
      item.declarations.every(({ init }) => init?.type === "Literal")
    )
      continue;
    if (
      node.type === "FunctionDeclaration" &&
      node.id?.name === "activate" &&
      !node.generator &&
      ["ExportDefaultDeclaration", "ExportNamedDeclaration"].includes(item.type)
    ) {
      count++;
      continue;
    }
    report(item, "ui-wiring", node.id?.name ?? node.type);
  }
  if (count !== 1)
    report(tree, "ui-entry", "expected one exported activate function");
}

function name(node) {
  if (!node) return;
  if (node.type === "Identifier") return node.name;
  if (node.type === "MemberExpression")
    return node.computed ? node.property.value : node.property.name;
}

function fixed(node) {
  return (
    node?.type === "Literal" ||
    (node?.type === "TemplateLiteral" && node.expressions.length === 0) ||
    (node?.type === "BinaryExpression" &&
      node.operator === "+" &&
      fixed(node.left) &&
      fixed(node.right))
  );
}

export function checkResponsibilities(tree, owner, report) {
  if (owner === "entry") checkEntry(tree, report);
  const restricted = { entry: "ui-wiring", view: "ui-view", state: "ui-state" }[
    owner
  ];
  for (const item of tree.body) {
    const declaration = item.declaration ?? item;
    if (
      declaration.type === "VariableDeclaration" &&
      declaration.kind !== "const" &&
      owner !== "entry"
    )
      report(item, "ui-lifecycle", "mutable module state");
    if (
      owner !== "entry" &&
      ["ExportNamedDeclaration", "ExportDefaultDeclaration"].includes(
        item.type,
      ) &&
      (declaration.id?.name === "activate" ||
        declaration.declarations?.some((d) => d.id.name === "activate") ||
        item.specifiers?.some((spec) => spec.exported.name === "activate"))
    )
      report(item, "ui-entry", "activate outside main.js");
  }
  const browserGlobals = [
    "document",
    "window",
    "navigator",
    "localStorage",
    "sessionStorage",
    "location",
  ];
  const network = new Set([
    "fetch",
    "WebSocket",
    "EventSource",
    "XMLHttpRequest",
  ]);
  const backendNames = new Set(["backend"]);
  const operations = new Set(["call", "describe", "url", "fetch"]);
  function checkRequest(node) {
    const callee = node.callee;
    const method = name(callee);
    if (
      (method === "createElement" && node.arguments[0]?.value === "style") ||
      (method === "setAttribute" &&
        node.arguments[0]?.value === "style" &&
        fixed(node.arguments[1]))
    )
      report(node, "ui-style", "inline style");
    if (
      network.has(method) ||
      (operations.has(method) && backendNames.has(name(callee.object)))
    ) {
      if (owner !== "api") report(node, restricted ?? "ui-api", method);
    }
  }
  simple(tree, {
    VariableDeclarator({ id, init }) {
      if (owner === "api" || !init) return;
      const source = name(init);
      if (id.type === "Identifier") {
        if (backendNames.has(source)) backendNames.add(id.name);
        if (
          network.has(source) ||
          (operations.has(source) && backendNames.has(name(init.object)))
        )
          report(init, restricted ?? "ui-api", source);
      }
      if (id.type === "ObjectPattern") {
        for (const property of id.properties) {
          const key = property.key?.name ?? property.key?.value;
          if (key === "backend" && property.value.name)
            backendNames.add(property.value.name);
          if (
            network.has(key) ||
            (backendNames.has(source) && operations.has(key))
          )
            report(property, restricted ?? "ui-api", key);
        }
      }
    },
    CallExpression: checkRequest,
    NewExpression: checkRequest,
    AssignmentExpression(node) {
      if (
        node.left.type === "MemberExpression" &&
        (name(node.left) === "style" || name(node.left.object) === "style") &&
        fixed(node.right)
      )
        report(node, "ui-style", "inline style");
    },
    Identifier(node) {
      if (owner === "state" && browserGlobals.includes(node.name))
        report(node, "ui-state", node.name);
      if (["entry", "api"].includes(owner) && node.name === "document")
        report(node, restricted ?? "ui-api", "document");
    },
    MemberExpression(node) {
      const key = name(node);
      if (
        owner === "state" &&
        name(node.object) === "globalThis" &&
        browserGlobals.includes(key)
      )
        report(node, "ui-state", key);
      if (
        ["entry", "state", "api"].includes(owner) &&
        name(node.object) !== "document" &&
        [
          "innerHTML",
          "textContent",
          "append",
          "prepend",
          "appendChild",
          "querySelectorAll",
          "insertAdjacentHTML",
          "createElementNS",
          "replaceChildren",
          "querySelector",
          "createElement",
        ].includes(key)
      )
        report(node, restricted ?? "ui-api", key);
    },
  });
}
