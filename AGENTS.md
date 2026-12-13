# Agent instructions

- Before editing, read [.development/README.md](.development/README.md), the relevant guardrail guides and the affected application's README.
- Use domain packages under `backend/internal/` and keep container programs in their own build. Follow the [backend guide](.development/guardrails/backend/README.md) when older examples differ.
- Run the applicable checks before handing off. Report results and skipped checks. Never add baseline exceptions.
- For authorized application QA, follow the [QA guide](.development/qa/README.md) and use `tools/qa-push <id>` from this repository. Leave the installed Remote build in place. Only push or restore when requested.
- Follow [CONTRIBUTING.md](CONTRIBUTING.md) when submitting changes.
