# Backend guardrails

Remote builds the host and the container separately. Use the parts the application needs.
A container-only app such as Browser can omit the entire host implementation.

```text
backend/
  main.go
  internal/
    files/
      handler.go
      files.go
    archives/
      downloads.go
    containerio/
      client.go
  container/
    cmd/
      file-manager/
        main.go
    internal/
      workspace/
        store.go
tests/
  backend/
    internal/files/files_test.go
    container/internal/workspace/store_test.go
```

## Packages

- `backend-language` Write backend implementations in Go. Move browser code to ui/ and run container operations through a Go command under backend/container/cmd/. Keep executable scripts out of backend/, including embedded JavaScript.
- `private-package` Put implementation packages under `backend/internal/<domain>` or `backend/container/internal/<domain>` so Go keeps them private.
- `package-name` Name each internal package after its directory. External tests may append `_test`.
- `domain` Name a package for what it owns. Replace util, utils, helper, helpers, common, models and shared with a specific responsibility.
- `go-format` Run gofmt on the reported file to keep Go source consistently formatted.
- `go-syntax` Fix the Go syntax error so the checker can inspect declarations and imports.

Keep a domain's types, handlers, operations, storage and errors together.
For example, scheduled tasks might own tasks/task.go, tasks/handler.go and
tasks/store.go. Split out a scheduler when it has a distinct job. A simple package
can be one file. Keep interfaces with the consumer and methods with their type.
Use the [application test tree](../application/README.md#tests) for every test.

## Executables

- `entry` Use package main in backend/main.go for a host or `backend/container/cmd/<name>/main.go` for a container executable. Move other production files into internal packages.
- `wiring` Keep only imports and the main function in an executable. Move named helpers, types, constants and variables into the owning domain.

Container commands may declare `var version` for Remote’s build stamp.
Construct dependencies in main and pass them explicitly to constructors.
Review the body of main for business logic, including inline handlers. Publish
events from the domain that owns them and inject the runtime from main.

## Dependencies

- `other-app` Remove imports from other catalog applications. Each application ships independently.
- `build-boundary` Keep catalog imports inside the same build. Communicate across the host and container through a command or protocol.
- `sdk` Use Remote's public pkg/applications SDK on the host and pkg/applicationtest in host tests. Keep Remote imports out of container binaries.

Remote generates the host module. Import a host package as
`futrx.local/catalog/applications/<id>/backend/internal/files`, omitting the
marketplace's letter directory. The generated container module uses
`futrx.local/catalog/applications/<id>/backend/container`. Never rely on the
catalog test module making source visible across these builds. For a container
with a custom module, also run its own tests and vet from that module.

## Test coverage

- `go-coverage` Mirror each active build’s Go packages under tests/backend/ with *_test.go files. Cover at least 50% of statements overall and 80% in changed blocks, measured separately for host and container.

Each test directory mirrors an existing package. For example, tests for
`backend/internal/settings/` belong in `tests/backend/internal/settings/`.
Keep the package name and import paths of the package being tested. The
same SDK and host/container import boundaries apply to tests.

`tools/marketplace check <id>` stages the Go tests beside their owners in
the disposable core checkout before running vet and the Go test suite.
This gives tests access to private functions without changing the source
tree. Catalog tests stay in `tests/`. Use the marketplace runner to include
all suites and measure [statement coverage](../coverage.md).
