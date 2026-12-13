# Development

Start with [local setup](setup/README.md) and the README of the application
you are changing. Read the relevant guides before editing. The [Remote
documentation](https://github.com/futrx-com/remote.futrx/tree/main/docs/dev/installable-applications)
defines the platform contract. These guides define conventions for this marketplace.

| Area | Read before changing |
| --- | --- |
| [Application](guardrails/application/README.md) | Package layout, manifest, README and capabilities |
| [Backend](guardrails/backend/README.md) | Host and container builds, private Go packages and imports |
| [Frontend](guardrails/frontend/README.md) | Extension modules, activation, disposal and styling |
| [Infrastructure](guardrails/infrastructure/README.md) | Install, upgrade and removal scripts |

## Work on one application

Use [Git sparse checkout](setup/README.md#work-on-one-application) to fetch
just your app and its development tools. Include the app id in local checks
and when pruning. PR checks select the changed application from the Git diff.

## Where tests live

Keep all tests in the application's [tests/ directory](guardrails/application/README.md#tests).
Mirror Go packages under `tests/backend/` and UI modules under `tests/ui/scripts/`.
Use `tests/ui/` for browser tests and `tests/` for catalog and installer tests.

## Before handoff

From the repository root, replace browser with your application id.

```sh
tools/marketplace architecture browser
tools/marketplace check browser
```

The first command uses Go, Node and npm, plus tar and gzip for apps with an installer
archive. It checks for test suites without executing application code. The
second validates the package with Remote, runs the tests and enforces
[coverage](guardrails/coverage.md) separately for host, container and UI.
Each needs at least 50% overall and 80% on changed code.
Omit the id in a full checkout to check the entire catalog. Use the
[QA guide](qa/README.md) for runtime changes. Report the checks you ran
and anything left unverified.

## Develop on your own server

Follow the [QA guide](qa/README.md) to configure your server. Run
`tools/qa-push browser` to check and deploy local edits. Use
`tools/qa-push --status browser` to inspect the package and
`tools/qa-push --restore browser` to restore the previous state of the package.
The first push and restore restart Remote for all users on the test server.

## Existing violations

```sh
tools/marketplace architecture browser --all
tools/marketplace architecture browser --prune
```

Every finding blocks validation, including any matching the legacy
[baseline](guardrails/architecture-baseline.json). Keep that file empty.
Use --all to identify matches when working on older branches. After fixing
one, use --prune to remove its obsolete entry. Omit the id for deleted
applications. CI also rejects additions to the baseline.

## Pull requests

The [validate workflow](../.github/workflows/validate.yml) runs for PRs targeting
`main`, including forks. Opening, updating, reopening, editing or marking a PR
ready for review starts validation. A new PR update supersedes the older run for
that PR.

The workflow checks the merged result against the base commit. To reproduce
the validation locally in a full checkout, use `tools/marketplace check-pr origin/main`
with committed changes and a [disposable Remote checkout](setup/README.md).
The merge-base diff selects the application to check. A PR changing Terminal
checks the entire Terminal package, including dependencies and required files
that a deletion could break. Findings from other apps stay out of the report.
A new app is checked in full. Tooling-only changes and complete app removals
skip application validation and still produce a report.

PRs cannot add baseline exceptions, change multiple apps or reuse published
versions. A move between applications counts as a change to both. CI runs
the loader, Go checks, UI tests with Chromium and coverage for the selected
app. The guardrail, reporter and QA workflow tests run on every PR.
Use `tools/marketplace architecture --all` for a separate catalog audit.

The [reporter](../.github/workflows/ci-report.yml) runs on a separate runner
using code from `main`. Same-repository PRs invoke it directly and use a
pinned snapshot during rollout if the base lacks the reporter. Fork PRs use
`workflow_run` after the reporter lands on `main`. Validation has read-only
access. The reporter checks
the PR is still open against `main` at the validated commit before posting.
It keeps up to 25 active inline comments, updates one summary for remaining
findings and links to the full report. Fixed threads resolve automatically
and reopen if the problem returns. Missing reports preserve existing findings.

- **architecture violation** means the report contains findings.
- **rejected** means validation failed or the report is missing. For a policy
  rejection, the summary explains which submission rule failed.
- **ready to merge** means validation passed with a clean report. This label
  comes off when validation starts. Approval and merge conflicts are separate.

### Recheck existing PRs with GitHub CLI

After both workflows land on `main`, maintainers with permission to run Actions
can queue one open PR or all open PRs targeting `main` from an authenticated
GitHub CLI session. Use one of these commands from the marketplace root.

```sh
tools/marketplace ci-pr 10
tools/marketplace ci-pr --all
```

The single-PR command dispatches
`gh workflow run validate.yml --repo futrx-com/remote-applications --ref main -F pr=10`.
The runner merges the selected head into the dispatch commit locally and
runs the same validation and feedback as an automatic PR run. No branch is
updated. A successful command means GitHub accepted the request. Follow the
[validation runs](https://github.com/futrx-com/remote-applications/actions/workflows/validate.yml)
for results. Manual runs belong to `main` in Actions and do not replace a
required PR check. The next PR update triggers the native check.

## Maintaining the checks

Each named rule in a guide supplies the quoted guidance for its PR comment.
Keep its identifier stable and its bullet on one line. The regression suite
requires a failing example for every rule in all four guides. Update the
check and its example together. The QA test uses a temporary package store
and stubbed SSH. Run these commands from the repository root.

```sh
tools/marketplace architecture
go -C .development/guardrails/backend/architecture test ./...
go -C .development/guardrails/backend/architecture vet ./...
node --test .development/guardrails/*.test.mjs .github/scripts/*.test.cjs
bash .development/qa/qa-push-test.sh
git diff --check
```
