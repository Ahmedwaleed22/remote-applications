# Contributing

Fork the repository and branch from main. Read the [development guide](.development/README.md)
before editing. Submit one application per pull request. Keep changes to the
marketplace tooling separate from application releases.

1. Put your package under `applications/<first letter>/<id>/`. Document its
   capabilities, setup and removal. Submissions use [AGPL-3.0-or-later](LICENSE).
2. For an update, bump the version in application.json. Published versions
   are immutable. Include any upgrade steps for existing installations.
3. Run `tools/marketplace check <id>` with a [local core checkout](.development/setup/README.md).
   For runtime changes, see [testing on your own QA server](.development/qa/README.md).
   Include test results and describe any manual verification in the pull request.
4. Open a pull request against main. Fix new findings and prune resolved baseline
   entries. Automated checks supplement the marketplace reviewers' assessment
   of permissions, downloads, data handling and behavior.

For tooling or guide changes, run the [guardrail tests](.development/README.md#maintaining-the-checks).
Leave application versions alone when packages have not changed.
