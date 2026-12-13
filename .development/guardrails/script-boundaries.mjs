import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const javascript = /\.[cm]?[jt]sx?$/i;
const interpreter = /^#!.*\b(?:node(?:js)?|deno|bun|tsx|ts-node)\b/i;
const inline =
  /\b(?:node(?:js|_bin(?:ary)?)?|deno|bun)["']?\s+(?:--[\w-]+(?:=\S+)?\s+)*(?:--(?:eval|print)\b|-[ep]\b|eval\b|-?\s*<<)/i;

function scriptLine(source) {
  return source.split(/\r?\n/).findIndex((line) => {
    if (interpreter.test(line)) return true;
    if (/^\s*#/.test(line)) return false;
    return /<script(?:\s|>|$)/i.test(line) || inline.test(line);
  });
}

// Read the shipped payload without extracting or executing application files.
function checkPayload(file, add) {
  const tar = (flags) =>
    execFileSync("tar", [flags, file], {
      encoding: "utf8",
      maxBuffer: 192 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  try {
    const script = tar("-tzf")
      .split("\n")
      .find((name) => javascript.test(name));
    if (script) add(file, "infra-javascript", script);
    else if (scriptLine(tar("-xOzf")) >= 0)
      add(file, "infra-javascript", "embedded script in payload");
  } catch {
    add(file, "infra-payload", "unreadable payload.tar.gz");
  }
}

export function checkScriptBoundary(file, rel, add) {
  const backend = rel.startsWith("backend/");
  const rule = backend ? "backend-language" : "infra-javascript";
  if (
    javascript.test(rel) ||
    (backend && /\.(?:sh|bash|py|rb|php|pl)$/i.test(rel))
  ) {
    add(file, rule, rel);
    return;
  }
  if (rel === "infra/payload.tar.gz") return checkPayload(file, add);
  if (/\.(?:go|md|json|mod|sum)$/.test(rel)) return;
  const source = readFileSync(file, "utf8");
  if (backend && source.startsWith("#!")) {
    add(file, rule, "executable script");
    return;
  }
  const line = scriptLine(source);
  if (line >= 0) add(file, rule, "embedded script", line + 1);
}
