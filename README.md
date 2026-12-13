# Remote Applications

Reviewed applications for [remote.futrx](https://github.com/futrx-com/remote.futrx).

See the [development guide](.development/README.md) for architecture rules,
local setup and QA, and [Contributing](CONTRIBUTING.md) for pull requests.

## Submit an application

1. Fork this repository.
2. Add your application to `applications/<first letter>/<id>/`, for example
   `applications/h/hello-remote/`. The format is documented in
   [installable applications](https://github.com/futrx-com/remote.futrx/tree/main/docs/dev/installable-applications).
3. Open a pull request. Change one application per pull request.

Every application here is licensed under [AGPL-3.0-or-later](LICENSE), the
license of Remote. Submitting one means you license it the same way.

## Update an application

Change its files and bump `version` in `application.json`. A published version
cannot be changed.

## Check locally (optional)

Working on one application? Follow the [sparse checkout guide](.development/setup/README.md#work-on-one-application)
to fetch only the application and tools you need. After setup, run the checks
with your application id.

```sh
tools/marketplace architecture code-server
tools/marketplace check code-server
```

## Develop on your own QA server

Follow the [QA setup guide](.development/qa/README.md) to configure SSH in
the ignored `.qa.env` file. Then try your local edits on a dedicated Remote
server without committing, publishing a release or rebuilding Remote.

```sh
tools/qa-push --status
tools/qa-push code-server
tools/qa-push --restore code-server
```

Replace `code-server` with your application id. The first push saves any existing
release and restarts Remote. Repeat the push after edits. UI and host backend
changes normally update in place. Restore when finished.

## After you submit

A reviewer reads your pull request. Once it is merged, it is published as a
release of this repository that Remote administrators can install.
