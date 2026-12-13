# Infrastructure guardrails

## Scripts

- `infra-javascript` Keep JavaScript and TypeScript out of infra/, including tests, inline scripts and installer payloads. Put browser code in ui/, installer tests in tests/ and container logic in Go under backend/container/.
- `infra-payload` Rebuild infra/payload.tar.gz as a readable gzip-compressed tar archive so its contents can be checked.
- `strict-shell` Start infra shell scripts with a Bash shebang and set -euo pipefail before running commands so failures stop installation.
- `download-pipe` Avoid piping curl or wget directly into a shell. Download to a temporary file and verify its pinned checksum before running it.

Keep provisioning in Bash and defaults in data files such as JSON. Installing a
runtime is fine. Use its version flag instead of evaluating JavaScript. The
checker covers script extensions, interpreter directives, script tags and
common inline commands such as `node -e`. Review dynamic commands manually.
Remote accepts either a container Go build or an installer payload per app.

The marketplace also runs bash -n. Review downloads for pinned checksums,
including downloads spread across multiple lines. The pipe check covers direct
single-line pipelines only. Keep provisioning idempotent and cleanup safe after
a partial install. Prefer manifest services, ports and health checks where
supported. Keep credentials out of arguments, output, responses and logs.
Verify install, repeated install, upgrade and removal in a disposable project.
