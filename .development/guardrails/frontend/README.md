# Frontend guardrails

Start with the [feature layout](architecture.md) and [Code Server example](../../../applications/c/code-server/ui/scripts/).
Use the [public extension API](https://github.com/futrx-com/remote.futrx/blob/main/docs/dev/installable-applications/06-extension-api.md)
and native browser modules. The named checks below run in
`tools/marketplace architecture <id>`, local validation, PRs and releases.

Every rule below is blocking. The [regression suite](../check.test.mjs)
compares the set of rule identifiers in this guide with actual findings from
an invalid application. New rules must reject their own failing example.
Use the [filename table](architecture.md#allowed-filenames) when adding modules.

## Modules

- `ui-entry` Use ui/scripts/main.js with a single exported activate function and point ui.entry there when declared.
- `ui-layout` Use `ui/scripts/<feature>/<role>.js` with a feature name and a standard filename from architecture.md. Keep only main.js at the scripts root.
- `ui-wiring` Keep main.js focused on activation, registration and wiring. Move rendering, requests and helper declarations into feature modules.
- `ui-syntax` Fix the JavaScript module syntax so the browser can load this file.
- `ui-import` Use literal relative imports that resolve to shipped browser modules or JSON inside ui/. Remove private SPA, external URL and cross-application imports.
- `ui-cycle` Break circular imports by passing dependencies or moving shared behavior to its owner.
- `ui-test` Keep tests out of production dependencies. Mirror production modules under tests/ui/scripts/ with .test.mjs files. Put browser tests in tests/ui/ and harnesses in tests/ui/support/.
- `ui-vendor` Keep third-party code under ui/vendor/ with a LICENSE file alongside the distribution.

## Responsibilities

- `ui-api` Move backend calls and network requests into an api.js module and inject operations into the controller. Keep DOM and view imports out of the API.
- `ui-view` Keep views independent of transport and controllers. Pass data and callbacks into the view.
- `ui-state` Keep state and validation independent of DOM, storage, network, views and controllers. Pass in plain values.

## Styling

- `ui-style` Move fixed inline styles to ui/style/, fix CSS syntax and ensure every stylesheet loads through the manifest or discovery. Remove CSS imports.
- `ui-scope` Start each selector with an application class prefixed by the application id or remote- followed by the id. Keep selectors within that surface and prefix keyframe names too.

## Interaction

- `ui-lifecycle` Keep mutable state local to the mount. Mount synchronously and pair global listeners, timers and observers with cleanup in the owning module. Return cleanup to the host.
- `ui-accessibility` Give icon actions and static button, input, select and textarea elements accessible names through visible text, labels or ARIA.

## Review

Review [styling](styling.md), [accessibility](accessibility.md) and
[lifecycle](lifecycle.md). Follow the [testing guide](testing.md) for user
interactions, failure recovery and asynchronous cleanup. The checker parses
source without running it. It sees direct calls and imports. Review aliases,
computed property access, injected callbacks, generated markup and vendor code
manually. A clean static report cannot verify interaction behavior.

## Test coverage

- `ui-coverage` Include a matching unit test suite under tests/ui/scripts/ and cover at least 50% of UI script lines overall and 80% of changed lines with Node tests.

The static check requires unit test files. The full check measures
[line coverage](../coverage.md), including scripts that tests never import.
