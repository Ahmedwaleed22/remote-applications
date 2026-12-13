# UI architecture

The host loads one entry per application. Keep registration in
`ui/scripts/main.js` and give each feature ownership of its interactions.
Every production module except the entry must use
`ui/scripts/<feature>/<role>.js`, even when the feature has only one file.
Name the feature in lowercase kebab case for the capability it provides.
Use `shell/api.js` and `terminal/view.js` instead of `shellApi.js`,
`terminalView.js` or `api/shell.js`. The scripts root contains only
`main.js`. Mirror the module paths in `tests/ui/scripts/`.

```text
ui/
  scripts/
    main.js
    editor/
      controller.js
      urls.js
      window.js
    settings/
      api.js
      controller.js
      validation.js
      view.js
  style/
    settings.css
tests/
  ui/
    scripts/
      main.test.mjs
      editor/urls.test.mjs
      settings/validation.test.mjs
    browser.test.mjs
```

| Owner | Responsibility |
| --- | --- |
| Entry | Import features, connect dependencies, register slots and delegate callbacks. Export one named `activate` function, preferably as the default. Keep other top-level declarations to literal constants. |
| Controller | Own one interaction, subscribe and dispose, order requests and update the view. |
| API | Bind calls to the current project or installation. Own paths, headers, serialization and response handling. |
| View | Render within the supplied host, accept values and report user intent through callbacks. |
| State and validation | Transform plain values. For a small popup a phase local to the controller can own the state. Extract a state module when transitions need independent tests. |

For example, the [settings controller](../../../applications/c/code-server/ui/scripts/settings/controller.js)
binds the installed instance once per popup. The view passes the edited string
to the controller, which validates it and calls the settings API. The API
owns the POST body. The view never needs an instance of the backend client.

## Allowed filenames

The table is exhaustive. Choose the files a feature actually needs.
Every filename belongs to one dependency boundary. Adding a filename requires
changing the [checker](layout.mjs), this table and the regression tests together.

| Boundary | Exact filenames |
| --- | --- |
| API | `api.js` |
| Controller | `controller.js`, `connection.js`, `service.js` |
| View and browser adapters | `view.js`, `find.js`, `input.js`, `visibility.js`, `window.js`, `urls.js` |
| State and pure operations | `state.js`, `validation.js`, `model.js`, `format.js`, `config.js`, `path.js`, `reconnect.js` |

Directories named for layers or generic helpers such as `controllers/`,
`services/`, `api/`, `presentation/`, `state/` and `utils/` fail the layout
check. See the [Terminal implementation](../../../applications/t/terminal/ui/scripts/)
for the separation between shell transport, drawer UI and workspace paths.

## Dependency checks

- Only main.js exports the activation function. No application module imports
  the entry. Unit tests may import the entry to exercise registration.
- API modules cannot render the DOM or import views and controllers.
- Keep direct fetch, socket and Remote backend operations in API modules.
  Views cannot import APIs or controllers. State and validation cannot depend
  on any of those or the DOM. Inject plain data and callbacks.
- Only use relative imports resolving to packaged JS modules and JSON.
  Literal dynamic imports and re-exports participate in the same dependency
  graph. Computed imports, cycles and production imports of tests fail.
- Put optional HTML templates in `ui/views/`, images in `ui/assets/` and
  read-only application configuration in `ui/config.json`. Treat user and
  backend data as text. Use `textContent` when rendering it.
- Keep unmodified third-party distributions in `ui/vendor/`. Include a
  nonempty LICENSE, LICENSE.txt or LICENSE.md in the distribution directory
  or a parent within vendor. Record the upstream version and update procedure
  in the application README. Review provenance and licensing separately.
