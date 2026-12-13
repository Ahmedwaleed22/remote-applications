# Local setup

Use Linux with a recent Git, Bash, jq, GNU core utilities, tar, gzip, Node.js 22, npm and Go.
The architecture checker needs Go 1.22 or later. For application checks
use the Go version requested by Remote's backend/go.mod.
On the first architecture check and after the lockfile changes, the marketplace
runs `npm ci --ignore-scripts` in `.development/guardrails/` to install
the JavaScript and CSS parsers and the jsdom test environment. Allow registry
access or prime the npm cache first. Applications load directly as browser
modules and need no package installation or bundler.

## Work on one application

You can develop, test and push one application to QA without downloading
the other applications. For example, to work on Code Server, run these
commands from the parent directory where you want the checkout. Use your
fork's URL if you plan to submit changes.

```sh
git clone --filter=blob:none --sparse https://github.com/futrx-com/remote-applications.git
cd remote-applications
git sparse-checkout set .development tools applications/c/code-server
tools/marketplace architecture code-server
```

The partial clone fetches file contents on demand when the Git server supports
filtering. Sparse checkout keeps root files, the development guides, the tools
and your selected application in the working tree. For another application,
replace `applications/c/code-server` with `applications/<first letter>/<id>`
and use that id in the commands below.

## Run the application tests

The architecture check works without Remote. For the loader, Go and Node
tests, prepare a dedicated Remote checkout once. Only its catalog and backend
are needed. Run these commands from the remote-applications root.

```sh
git clone --filter=blob:none --sparse --depth 1 --branch main https://github.com/futrx-com/remote.futrx.git .core
git -C .core sparse-checkout set applications backend
tools/marketplace check code-server
```

Keep editing in `applications/c/code-server/`. Repeat the last command after
edits, including uncommitted changes. The check copies Go applications into
`.core/applications/<id>/`, replacing any previous copy there. Use a disposable
checkout. Set `CORE` to an alternate checkout if needed. Keep it up to date
with main to match CI.

The full check prints [coverage](../guardrails/coverage.md) for each build
and the UI. To include committed edits on a local branch, use
`COVERAGE_BASE=$(git merge-base HEAD origin/main) tools/marketplace check code-server`.
This also works in a single-app sparse checkout.

For live testing, follow [Develop on your own QA server](../qa/README.md).
Keep the connection file in the remote-applications root and run
`tools/qa-push code-server`. The push uses the same scoped checks.

## Change the selection

In an existing clone, save any work first. Use the same `git sparse-checkout set`
command above to select one application. Use `add` to keep your current apps
and include another one.

```sh
git sparse-checkout add applications/b/browser
git sparse-checkout list
tools/marketplace check browser
```

Always pass the application id for scoped checks and pruning, for example
`tools/marketplace architecture code-server --prune`. For catalog-wide checks,
restore the full marketplace working tree with `git sparse-checkout disable`.
You can leave `.core` sparse.

## Check a pull request

CI checks the application touched by the PR. To reproduce it in a full marketplace
checkout, fetch the base branch and run `tools/marketplace check-pr origin/main`.
In a fork, use the upstream base ref and remember that published version tags
are queried on origin. Use `tools/marketplace check <id>` for uncommitted changes.
