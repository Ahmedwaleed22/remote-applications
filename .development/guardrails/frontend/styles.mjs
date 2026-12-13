import { parse, walk, generate } from "css-tree";

export function checkStyles(file, source, id, add) {
  const syntax = (error) => add(file, "ui-style", error.message, error.line);
  let tree;
  try {
    tree = parse(source, { positions: true, onParseError: syntax });
  } catch (error) {
    syntax(error);
    return;
  }
  const prefix = new RegExp("^(?:remote-)?" + id + "(?:$|[-_])");
  walk(tree, {
    enter(node) {
      if (node.type === "Atrule") {
        if (/^(-[a-z]+-)?keyframes$/i.test(node.name)) {
          const key = node.prelude?.children?.first;
          if (!prefix.test(key?.name ?? key?.value ?? ""))
            add(file, "ui-scope", "unscoped keyframes", node.loc.start.line);
          return walk.skip;
        }
        if (node.name.toLowerCase() === "import")
          add(file, "ui-style", "@import", node.loc.start.line);
      }
      if (node.type !== "Rule" || node.prelude.type !== "SelectorList") return;
      // Inspect every selector, including those nested inside media queries.
      for (const selector of node.prelude.children) {
        const root = selector.children.first;
        const combinator = selector.children
          .toArray()
          .find((n) => n.type === "Combinator");
        if (
          root.type !== "ClassSelector" ||
          !prefix.test(root.name) ||
          ["+", "~"].includes(combinator?.name)
        )
          add(file, "ui-scope", generate(selector), selector.loc.start.line);
      }
    },
  });
}
