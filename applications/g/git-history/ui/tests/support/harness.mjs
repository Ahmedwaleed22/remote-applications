import { readFile } from "node:fs/promises";

// Serves ui/ to a page whose `remote` answers the backend routes with a
// fixture workspace: a clean root repository and a dirty nested one.
export const ORIGIN = "http://remote.test";
export const CWD = "/var/lib/remote/projects/demo/workspace";

const THEME = [
  "--bg-surface-rgb: 20 21 25", "--bg-inset-rgb: 11 12 15", "--fg-bright: 244 244 246",
  "--fg: 227 227 231", "--fg-dim: 181 182 189", "--fg-muted: 142 143 153",
  "--fg-subtle: 106 107 117", "--fg-faint: 62 63 71", "--line: rgba(255, 255, 255, 0.07)",
  "--tint: rgba(255, 255, 255, 0.035)", "--tint-strong: rgba(255, 255, 255, 0.07)",
  "--accent-blue: 138 180 255", "--accent-green: 123 216 143", "--accent-red: 255 123 114",
  "--accent-yellow: 226 184 109", "--on-accent: 8 9 11",
].join(";");

export const FIXTURE = {
  repos: [
    { id: ".", name: "workspace", path: "/workspace", relativePath: ".", currentRef: "main", currentSha: "c3c3c3c3c3", dirty: false },
    { id: "packages/app", name: "app", path: "/workspace/packages/app", relativePath: "packages/app", currentRef: "main", currentSha: "a2a2a2a2a2", dirty: true, dirtyFiles: [" M src/app.ts", "?? notes.md"] },
  ],
  commits: {
    ".": [
      { sha: "c3c3c3c3c3", shortSha: "c3c3c3c", subject: "Render <img src=x onerror=window.injected=1> safely", authorName: "Ada", authorDate: 1712345678, isHead: true },
      { sha: "c2c2c2c2c2", shortSha: "c2c2c2c", subject: "Add greeting", authorName: "Grace", authorDate: 1712245678, isHead: false },
      { sha: "c1c1c1c1c1", shortSha: "c1c1c1c", subject: "Initial commit", authorName: "Grace", authorDate: 1712145678, isHead: false },
    ],
    "packages/app": [
      { sha: "a2a2a2a2a2", shortSha: "a2a2a2a", subject: "Wire the app", authorName: "Linus", authorDate: 1712345000, isHead: true },
      { sha: "a1a1a1a1a1", shortSha: "a1a1a1a", subject: "Scaffold", authorName: "Linus", authorDate: 1712000000, isHead: false },
    ],
  },
};

export function patch(sha) {
  return [
    `diff --git a/src/app.ts b/src/app.ts`,
    "index 111..222 100644",
    "--- a/src/app.ts",
    "+++ b/src/app.ts",
    "@@ -1,3 +1,4 @@",
    " const greeting = 'hi';",
    `-console.log("${sha}");`,
    "+console.log(greeting);",
    "+export { greeting };",
    " // end",
    "diff --git a/assets/logo.png b/assets/logo.png",
    "Binary files a/assets/logo.png and b/assets/logo.png differ",
    "diff --git a/NEW.md b/NEW.md",
    "new file mode 100644",
    "--- /dev/null",
    "+++ b/NEW.md",
    "@@ -0,0 +1,2 @@",
    "+# New",
    "+<script>window.injected = 2<\\/script>",
  ].join("\n");
}

function harness() {
  return `<!doctype html>
<html style="${THEME}">
<head><link rel="stylesheet" href="/style/history.css"></head>
<body style="margin:0;background:rgb(20 21 25)"><div id="drawer" style="width:820px;height:640px"></div>
<script type="module">
  import activate from '/scripts/main.js';
  const fixture = ${JSON.stringify(FIXTURE)};
  const patch = ${patch.toString()};
  window.calls = [];
  window.refreshes = 0;
  const repos = structuredClone(fixture.repos);
  function answer(path, options) {
    const query = options.query || {};
    if (path === 'repos') return [200, { workspaceRoot: '/workspace', repos }];
    if (path === 'commits') return [200, { repo: repos.find((r) => r.id === query.repo), commits: fixture.commits[query.repo] }];
    if (path === 'diff') return [200, { repo: {}, commit: {}, diff: patch(query.sha), truncated: false }];
    if (path === 'checkout') {
      const repo = repos.find((r) => r.id === options.body.repo);
      if (repo.dirty && !options.body.checkpointMessage) {
        return [409, { error: 'dirty working tree', dirty: true, dirtyFiles: repo.dirtyFiles }];
      }
      const checkpointSha = repo.dirty ? 'f00dfeed99' : undefined;
      Object.assign(repo, { currentSha: options.body.sha, currentRef: 'detached', dirty: false, dirtyFiles: undefined });
      return [200, { repo, checkpointSha }];
    }
    return [404, { error: 'not found' }];
  }
  activate({
    ui: {
      registerDrawer: (options) => { window.registeredDrawer = options; },
      refreshVisibility: () => { window.refreshes++; },
    },
    events: { on: () => {} },
    backend: {
      instances: [{ instanceId: 'i1', scope: 'project', projectId: 'p1' }],
      fetch: async (path, options) => {
        window.calls.push([path, JSON.parse(JSON.stringify(options))]);
        const [status, body] = answer(path, options);
        return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
      },
    },
  });
  window.target = { chatId: 'c1', projectId: 'p1', cwd: '${CWD}' };
  window.mountDrawer = () => {
    window.drawerStatus = null;
    window.actions = [];
    window.cleanup = window.registeredDrawer.mount(document.getElementById('drawer'), {
      ...window.target,
      setStatus: (status) => { window.drawerStatus = status; },
      setActions: (actions) => { window.actions = actions; },
    });
  };
</script></body></html>`;
}

export async function serve(page) {
  await page.route(`${ORIGIN}/**`, async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/") {
      await route.fulfill({ contentType: "text/html", body: harness() });
      return;
    }
    const type = pathname.endsWith(".css") ? "text/css" : "text/javascript";
    try {
      const body = await readFile(new URL(`../../${pathname.slice(1)}`, import.meta.url), "utf8");
      await route.fulfill({ contentType: type, body });
    } catch {
      await route.fulfill({ status: 404, body: "" });
    }
  });
}

export async function launch() {
  const { chromium } = await import("playwright");
  return chromium.launch({ headless: true, args: ["--no-sandbox"] });
}
