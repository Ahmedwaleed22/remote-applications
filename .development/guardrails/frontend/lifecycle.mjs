import { ancestor } from "acorn-walk";

// Check observable setup/cleanup pairs in the same module. Runtime tests still
// need to verify that cleanup runs at the correct time.
export function checkLifecycle(tree, source, report) {
  const started = [];
  const stopped = new Set();
  const text = (node) => (node ? source.slice(node.start, node.end) : "");
  function resource(node, parents, cleanup) {
    const parent = parents.at(-2);
    const handle =
      parent.type === "VariableDeclarator" ? parent.id : parent.left;
    started.push({ node, key: cleanup + " " + text(handle) });
  }
  ancestor(tree, {
    Property(node) {
      if ((node.key.name ?? node.key.value) === "mount" && node.value.async)
        report(node, "ui-lifecycle", "async mount");
    },
    CallExpression(node, parents) {
      const { callee, arguments: args } = node;
      const method = callee.property?.name ?? callee.name;
      const target = text(callee.object);
      if (method === "register" && args[1]?.async)
        report(node, "ui-lifecycle", "async slot render");
      if (
        ["window", "document", "globalThis"].includes(target) &&
        ["addEventListener", "removeEventListener"].includes(method)
      ) {
        const event = args[0]?.value ?? text(args[0]);
        const key = target + " " + event + " " + text(args[1]);
        if (method === "removeEventListener") stopped.add(key);
        else if (!args[2]?.properties?.some((p) => p.key?.name === "signal"))
          started.push({ node, key });
      }
      if (method === "setInterval" || method === "setTimeout")
        resource(node, parents, method.replace("set", "clear"));
      if (method === "clearInterval" || method === "clearTimeout")
        stopped.add(method + " " + text(args[0]));
      if (method === "disconnect") stopped.add("disconnect " + target);
    },
    NewExpression(node, parents) {
      if (
        ["ResizeObserver", "MutationObserver", "IntersectionObserver"].includes(
          node.callee.name,
        )
      )
        resource(node, parents, "disconnect");
    },
  });
  for (const { node, key } of started)
    if (!stopped.has(key))
      report(node, "ui-lifecycle", "missing cleanup for " + key.trim());
}
