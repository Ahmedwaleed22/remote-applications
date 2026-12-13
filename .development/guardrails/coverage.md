# Test coverage

Run either command from the marketplace root with a [disposable core checkout](../setup/README.md#run-the-application-tests).
Both run the loader, tests and coverage checks for the selected application.

```sh
tools/marketplace check git-history
tools/marketplace architecture git-history --coverage
```

For a fast structural review, `tools/marketplace architecture git-history`
checks for test files without executing the application. Use a full check for
measured results. These commands also work in a sparse checkout.

## What blocks a change

Each present layer must meet **both** minimums independently.

| Layer | Required tests | Overall | New or changed code |
| --- | --- | ---: | ---: |
| Go host | `*_test.go` under `tests/backend/` outside `container/` | 50% of statements | 80% of statements in changed blocks |
| Go container | `*_test.go` under `tests/backend/container/` | 50% of statements | 80% of statements in changed blocks |
| UI | `*.test.mjs` under `tests/ui/scripts/` matching its source module | 50% of lines | 80% of changed lines |

A missing layer has no minimum. A present layer with no measurements fails.
The checker compares exact counts before rounding for display. If a layer
has no changed blocks or lines, only its overall minimum applies. The
architecture report identifies the first uncovered location for each missed
minimum. A test failure also blocks validation.

- [Go](backend/README.md#test-coverage) uses the catalog module's coverage
  profile for all application backend packages, including entry points.
  Code reached by any instrumented test binary counts once. When a changed
  line intersects a Go coverage block, all statements in that block count
  toward changed coverage. Separate, uninstrumented executables contribute
  no hits.
- [UI](frontend/README.md#test-coverage) uses Node's LCOV line hits across
  production JavaScript in `ui/scripts/`. The denominator includes every
  source line, even in a module no test imports. Tests, browser harnesses
  and third-party distributions are outside that directory. Chromium checks run separately and do not supply Node hits.
  Enable them locally with `FUTRX_BROWSER_TEST=1` and Playwright installed.

## Which changes count

Local checks compare the working tree with HEAD, including staged, unstaged
and untracked production code. A new path counts in full. Removed lines
have no coverage requirement. To check a branch including earlier commits,
set the comparison commit explicitly.

```sh
COVERAGE_BASE=$(git merge-base HEAD origin/main) tools/marketplace check git-history
```

PR validation uses the merge base for the changed application. A release
triggered by a push uses the previous tip. A manual release checks the
current checkout against HEAD. Coverage profiles live in temporary storage
and never enter the application package.
