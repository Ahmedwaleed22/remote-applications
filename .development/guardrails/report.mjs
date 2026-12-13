import { readFileSync, writeFileSync } from "node:fs";

const root = ".development/guardrails";
const read = (file) => readFileSync(file, "utf8");

// The guide itself supplies the fix and the quote for review comments.
function guides() {
  const rules = new Map();
  for (const area of ["application", "backend", "frontend", "infrastructure"]) {
    const file = root + "/" + area + "/README.md";
    let section;
    for (const line of read(file).split("\n")) {
      if (line.startsWith("## ")) section = line.slice(3);
      const match = /^- `([a-z-]+)` (.+)$/.exec(line);
      if (!match) continue;
      const [, rule, quote] = match;
      if (!section || rules.has(rule)) throw Error("Invalid guideline " + rule);
      rules.set(rule, {
        quote,
        section,
        path: file,
        anchor: section.toLowerCase(),
        guide: area + " guardrails",
      });
    }
  }
  return rules;
}

export function report(failures) {
  const rules = guides();
  for (const p of failures) {
    p.title = "Architecture · " + p.rule;
    if (!p.fix) {
      p.guardrail = rules.get(p.rule);
      if (!p.guardrail) throw Error("Missing guideline for " + p.rule);
      p.why = "Found " + p.code + " in " + p.file + ".";
    }
  }
  if (process.env.ARCHITECTURE_REPORT)
    writeFileSync(
      process.env.ARCHITECTURE_REPORT,
      JSON.stringify({ problems: failures }),
    );
  for (const p of failures)
    console.error(
      p.file + ":" + (p.line ?? 1),
      p.rule,
      p.code,
      "—",
      p.fix ?? p.guardrail.quote,
    );
  if (failures.length) process.exitCode = 1;
}
