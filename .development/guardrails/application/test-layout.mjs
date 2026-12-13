import { dirname } from "node:path";

export function isTest(path) {
  return /(^|\/)(tests?|__tests__)\/|_test\.go$|\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)(test[-_].*|.*[-_.]test)\.(sh|bash|py)$/i.test(
    path,
  );
}

export function checkTestLayout(dir, files, add) {
  const packages = new Set();
  for (const file of files) {
    if (
      file.startsWith(dir + "/backend/") &&
      file.endsWith(".go") &&
      !file.endsWith("_test.go")
    )
      packages.add(dirname(file));
  }
  for (const file of files) {
    const rel = file.slice(dir.length + 1);
    // The UI checker reports misplaced UI tests and validates their owners.
    if (rel.startsWith("ui/")) continue;
    if (!rel.startsWith("tests/")) {
      if (isTest(rel)) add(file, "test-layout", rel);
      continue;
    }
    if (rel.startsWith("tests/backend/")) {
      const owner = dirname(dir + "/" + rel.slice("tests/".length));
      if (!rel.endsWith("_test.go") || !packages.has(owner))
        add(
          file,
          "test-layout",
          "expected a Go test for an existing backend package",
        );
    }
  }
}
