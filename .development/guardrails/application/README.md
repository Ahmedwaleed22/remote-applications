# Application guardrails

## Tests

- `test-layout` Keep all application tests under the top-level tests/ directory. Mirror Go packages in tests/backend/ with *_test.go files and put UI tests in tests/ui/.

Keep each application's tests together. The [Code Server tests](../../../applications/c/code-server/tests/)
illustrate the layout.

```text
tests/
  catalog_test.go
  node-runtime.test.mjs
  backend/
    internal/settings/api_test.go
    container/internal/settings/migrate_test.go
  ui/
    scripts/main.test.mjs
    scripts/settings/controller.test.mjs
    browser.test.mjs
```

Keep catalog and installer tests at the root of this tree. Use the
[Go package layout](../backend/README.md#test-coverage) for Go unit tests and the
[UI testing guide](../frontend/testing.md) for Node and Chromium tests.
Run `tools/marketplace check <id>` to execute all suites with coverage.

## Package

- `location` Put each application in `applications/<first letter>/<id>/` using lowercase letters, digits and dashes. Match the directory to the manifest id.
- `manifest` Provide a valid application.json object with a nonempty string version so Remote can identify the release.
- `readme` Add a nonempty README.md describing installation, use, verification, upgrades and removal.
- `layout` Keep only application.json, README.md and the capability directories backend, ui, infra, skills, tests and docs at the application root.
- `regular-files` Use regular files and directories only. Remove symlinks and special files from the package.

Remote's loader owns the full manifest schema. Review each declared capability
against the implementation. Only expose settings a user can actually configure,
declare the scopes the application supports and omit unused directories.
Document any persistent data and what survives removal. Never include credentials
or generated development artifacts. See the [platform contract](https://github.com/futrx-com/remote.futrx/tree/main/docs/dev/installable-applications).
