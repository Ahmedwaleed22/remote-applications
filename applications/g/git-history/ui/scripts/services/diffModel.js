// parseUnifiedDiff turns `git show`-style unified diff text into per-file
// structures with line numbers, so the drawer can render a real diff view
// instead of a raw <pre>. Unknown or malformed sections degrade to meta lines
// rather than throwing.
export function parseUnifiedDiff(diff) {
  const files = [];
  let file = null;
  let hunk = null;
  let oldNo = 0;
  let newNo = 0;

  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      const { oldPath, newPath } = parseGitHeaderPaths(line);
      file = { oldPath, newPath, binary: false, additions: 0, deletions: 0, hunks: [] };
      hunk = null;
      files.push(file);
      continue;
    }

    // Anything before the first file entry is commit header text.
    if (!file) continue;

    if (line.startsWith("Binary files ") || line.startsWith("GIT binary patch")) {
      file.binary = true;
      continue;
    }
    if (line.startsWith("--- ")) {
      const path = stripDiffPathPrefix(line.slice(4));
      if (path) file.oldPath = path;
      continue;
    }
    if (line.startsWith("+++ ")) {
      const path = stripDiffPathPrefix(line.slice(4));
      if (path) file.newPath = path;
      continue;
    }

    const hunkHeader = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunkHeader) {
      oldNo = Number(hunkHeader[1]);
      newNo = Number(hunkHeader[2]);
      hunk = { header: line, lines: [] };
      file.hunks.push(hunk);
      continue;
    }

    // File-level metadata: mode changes, index lines, renames.
    if (!hunk) continue;

    if (line.startsWith("+")) {
      hunk.lines.push({ kind: "add", text: line.slice(1), newNo });
      newNo++;
      file.additions++;
    } else if (line.startsWith("-")) {
      hunk.lines.push({ kind: "del", text: line.slice(1), oldNo });
      oldNo++;
      file.deletions++;
    } else if (line.startsWith("\\")) {
      hunk.lines.push({ kind: "meta", text: line });
    } else {
      hunk.lines.push({ kind: "context", text: line.slice(1), oldNo, newNo });
      oldNo++;
      newNo++;
    }
  }

  return files;
}

/** The human-facing path for a file entry, marking renames. */
export function displayPath(file) {
  if (file.oldPath && file.newPath && file.oldPath !== file.newPath) {
    if (file.oldPath === "/dev/null") return file.newPath;
    if (file.newPath === "/dev/null") return file.oldPath;
    return `${file.oldPath} → ${file.newPath}`;
  }
  return file.newPath || file.oldPath;
}

export function isNewFile(file) {
  return file.oldPath === "/dev/null";
}

export function isDeletedFile(file) {
  return file.newPath === "/dev/null";
}

function parseGitHeaderPaths(line) {
  // `diff --git a/path b/path`. Paths with spaces are ambiguous in this
  // header; the ---/+++ lines that follow correct them when present.
  const rest = line.slice("diff --git ".length);
  const midpoint = rest.indexOf(" b/");
  if (midpoint < 0) return { oldPath: rest, newPath: rest };
  return {
    oldPath: rest.slice(0, midpoint).replace(/^a\//, ""),
    newPath: rest.slice(midpoint + 1).replace(/^b\//, ""),
  };
}

function stripDiffPathPrefix(raw) {
  const path = raw.trim().split("\t")[0];
  if (path === "/dev/null") return path;
  return path.replace(/^[ab]\//, "");
}
