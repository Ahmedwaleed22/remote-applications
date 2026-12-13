For tooling changes, list the checks run and omit the application checklist below.

Application: `<id>` · version: `<version>`

- [ ] This pull request changes one application only.
- [ ] I ran `tools/marketplace check <id>` and pruned any resolved architecture exceptions.
- [ ] `version` is bumped if anything under `applications/` changed.
- [ ] I license this application under AGPL-3.0-or-later, the license of this repository.

Reviewer:

- [ ] Read every changed file under `infra/`, `backend/` and `ui/`.
- [ ] Downloads are pinned by checksum; no secrets in files or logs.
- [ ] The README describes what the application installs and runs.
