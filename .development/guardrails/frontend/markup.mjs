import { parseFragment } from "parse5";
import { simple } from "acorn-walk";

function visibleText(node) {
  if (
    node.attrs?.some(
      (attr) => attr.name === "aria-hidden" && attr.value === "true",
    )
  )
    return "";
  return node.value ?? node.childNodes?.map(visibleText).join("") ?? "";
}

export function checkMarkup(source, line, report) {
  if (!/<[a-z]/i.test(source)) return;
  const elements = [];
  function collect(node) {
    if (node.tagName) elements.push(node);
    for (const child of node.childNodes ?? []) collect(child);
    if (node.content) collect(node.content);
  }
  collect(parseFragment(source, { sourceCodeLocationInfo: true }));
  const labels = new Set(
    elements
      .filter((el) => el.tagName === "label" && visibleText(el).trim())
      .map((el) => el.attrs.find((a) => a.name === "for")?.value)
      .filter(Boolean),
  );
  for (const el of elements) {
    if (!el.sourceCodeLocation) continue;
    const tag = el.tagName;
    const attrs = Object.fromEntries(
      el.attrs.map(({ name, value }) => [name, value.trim()]),
    );
    const flag = (rule, code) =>
      report(rule, code, line + el.sourceCodeLocation.startLine - 1);
    if (tag === "style" || "style" in attrs || attrs.rel === "stylesheet")
      flag("ui-style", "inline stylesheet or style attribute");
    if (
      tag === "script" ||
      Object.keys(attrs).some((key) => key.startsWith("on"))
    )
      flag("ui-layout", "executable markup");
    if (
      !["input", "button", "textarea", "select"].includes(tag) ||
      attrs.type === "hidden"
    )
      continue;
    if (
      attrs["aria-label"] ||
      attrs["aria-labelledby"] ||
      attrs.title ||
      labels.has(attrs.id)
    )
      continue;
    if (tag === "button" && visibleText(el).trim()) continue;
    let parent = el.parentNode;
    while (parent && parent.tagName !== "label") parent = parent.parentNode;
    if (!parent || !visibleText(parent).trim())
      flag("ui-accessibility", tag + " without a label");
  }
}

export function checkTemplates(tree, report, reportLine) {
  function check(node, html) {
    checkMarkup(html, node.loc.start.line, reportLine);
  }
  simple(tree, {
    Literal(node) {
      if (typeof node.value === "string") check(node, node.value);
    },
    TemplateLiteral(node) {
      check(node, node.quasis.map((q) => q.value.raw).join("expression"));
    },
    CallExpression(node) {
      if (node.callee.property?.name !== "addIconButton") return;
      const options = node.arguments[1];
      if (
        options?.type === "ObjectExpression" &&
        !options.properties.some(
          (p) =>
            (p.key?.name ?? p.key?.value) === "label" &&
            (p.value.type !== "Literal" || String(p.value.value ?? "").trim()),
        )
      )
        report(options, "ui-accessibility", "icon button without label");
    },
  });
}
