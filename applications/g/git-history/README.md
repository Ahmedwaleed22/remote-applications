# Git History

Review a project's Git repositories, read any commit's patch, and switch a
repository to an earlier commit. Install **Git History** from a project's
Applications tab, or install it globally from **Settings → Applications** to add
it to every existing project. Global installs use each project's container
because `globallyInstalledInsideContainers` defaults to `true` when omitted from
the manifest. Each copy is managed from its project's Applications tab. New
projects do not inherit it; run the global install again to add missing copies.

Its **History** drawer appears beside a project chat once the copy is running
and the workspace holds at least one Git repository. Remote checks when the
chat opens and again after each agent run, so a repository an agent creates or
clones appears without a reload.

## Package

| Capability | Owner |
|---|---|
| Host backend | `backend/` registers the `repos`, `commits`, `diff` and `checkout` routes |
| Container command | `backend/container/cmd/git-history/` builds `/usr/local/bin/git-history`, run once per request |
| Browser surface | `ui/scripts/main.js` registers the History drawer and renders it in Remote's page |
| Cleanup | `infra/uninstall.sh` removes the program and its build marker |

The drawer calls its project installation's backend through `remote.backend`,
at `/api/projects/<project>/applications/<instance>/backend/<route>`, where
Remote checks the session and project membership on every request. Each route
runs `lxc exec <container> -- /usr/local/bin/git-history <command>` with the
request as JSON on stdin, so browser input never becomes a program argument or
shell text. Git itself comes from the project base image; the application
installs nothing else.

| Route | Container command | Answer |
|---|---|---|
| `GET repos` | `repos` | `{ workspaceRoot, repos }` |
| `GET commits?repo=&limit=` | `commits` | `{ repo, commits }` |
| `GET diff?repo=&sha=` | `diff` | `{ repo, commit, diff, truncated }` |
| `POST checkout` `{ repo, sha, checkpointMessage }` | `checkout` | `{ repo, output?, checkpointSha? }` |

A refused dirty switch answers `409` with `{ error, dirty: true, dirtyFiles }`.
Git refusing a checkpoint or checkout answers `409` with Git's message. A
repository or commit Git History will not act on answers `400`.

### Host backend layers

- `backend/main.go` composes the API with the container runner.
- `backend/api/` validates input sizes, runs one container command per
  request, and re-encodes the answer through typed values rather than passing
  container output through.
- `backend/containerio/` runs `lxc exec`, writes the request on stdin, bounds
  stdout at 16 MiB and stderr at 4 KiB, and maps exit statuses to errors.
- `backend/config/` holds the program path, deadlines, and input bounds.

The manifest sets `backend.background`, so Remote restores a running copy's
backend when the server starts instead of on the first call. Every project
chat asks it whether a repository exists, and that first answer should not
wait for the backend to be rebuilt. `timeoutMs` is 120 seconds to leave room
for staging, a checkpoint commit, and a checkout.

### Container application layers

- `internal/cli/` reads one JSON request from stdin, writes the JSON answer to
  stdout, and reports failures through the exit status (`3` invalid, `4` dirty
  with the dirty files on stdout, `5` conflict).
- `internal/history/` discovers repositories, lists commits, reads patches, and
  performs the checkpoint and detached checkout.
- `internal/gitcli/` runs Git with `safe.directory` set for the repository,
  because the program runs as root while the workspace may belong to another
  user.

### Remote extension layers

- `api/historyApi.js` calls the backend routes and turns a dirty refusal into a
  `DirtyWorkingTreeError` that carries the files.
- `services/repositoryAvailability.js` remembers per project whether a
  repository exists, so the drawer's `when` can answer synchronously. It starts
  the check, then calls `remote.ui.refreshVisibility()` once a repository is
  found, and checks again on `chat.run.finished` until one is.
- `services/historySession.js` holds the drawer's state without touching the
  DOM: selection, loading, the switch, and the checkpoint form. A slow answer
  for an earlier click never replaces a later one.
- `presentation/historyView.js` renders that state. Repository text, commit
  subjects, author names and patches are only ever set as text.
- `controllers/historyDrawerController.js` connects the two, owns the header
  status and the refresh action, and reloads every time the drawer reopens.

Hosts without `remote.ui.refreshVisibility()` cannot reveal the drawer later,
so on them it shows in every project chat its copy can reach.

## Use

1. Open a project chat and select **History** in the chat header.
2. Choose the workspace root or a nested repository under **Git repository**.
   The line below shows **Clean** or **Dirty** and the repository's path in the
   container; the drawer header shows its short SHA and current ref.
3. Select a commit. The right pane shows its patch: one collapsible card per
   file with addition and deletion counts, old and new line numbers, hunk
   boundaries, and badges for new, deleted, and binary files. A patch that is
   not a recognisable unified diff is shown raw.
4. Select **Switch** to place the repository at that commit in detached HEAD.
   No branch moves and no branch is created.
5. Use the header's **Refresh history** after another tool commits or changes
   the working tree. The drawer also reloads whenever it is reopened.

### Switching with uncommitted changes

When the repository is dirty, **Switch** opens a checkpoint form instead of
switching. It lists the changes and proposes a message. **Save checkpoint and
switch** runs `git add -A` (tracked changes, deletions, and untracked files
that are not ignored), commits them as `remote.futrx
<checkpoint@remote.futrx.com>`, then checks out the selected commit. The
message is normalised to one line and capped at 200 bytes. The success message
names the checkpoint's short SHA.

The checkpoint commit lands on the branch that was checked out. If the
repository was already detached, note the checkpoint SHA: after the switch it
may be reachable only through the reflog.

### Limits

| Area | Behavior |
|---|---|
| Repository discovery | `/workspace` through depth 6, without following symbolic links |
| Skipped directories | `.git`, `.agents`, `.browser`, `.cache`, `.claude`, `.codex`, `.minimax`, `.media`, `.vscode`, `node_modules`, `.next`, `dist`, `build`, `out`, `coverage`, `vendor`, `tmp`, `__pycache__` |
| Commits | All refs in date order; the drawer asks for 100, the backend allows 200 |
| Patch | 768 KiB, followed by `[diff truncated]` |
| Accepted repositories | Inside `/workspace` after resolving symbolic links |
| Checkout | A verified commit object, in detached HEAD |

## Differences from the History drawer in Remote core

This application replaces the History drawer that was built into Remote.
Everything the drawer did works the same way, with these exceptions:

- **Chats outside a project** have no History drawer. Git runs only inside
  the project container, never on the Remote server, and those chats have no
  container.
- **The checkpoint form now works.** Core's drawer detected a dirty tree but
  never rendered the form, so a dirty switch needed the Terminal.
- **Permissions** follow project membership. Remote's `workspace.git.use`
  permission does not apply to an application.
- **Audit log:** a switch is no longer recorded as a Remote audit event.
- **Repository paths** are shown as the container sees them (`/workspace/...`)
  instead of the server's path.

## What Git History does not do

It has no branch picker, merge, rebase, reset, stash, cherry-pick, or remote
synchronisation. It cannot coordinate with an agent, terminal, or editor
writing to the same repository during a switch, and it does not back up ignored
files, databases, or anything outside the repository. To keep work made after a
detached switch, create a branch first (`git switch -c recovery/my-change`); to
return, make the tree clean and `git switch main`.

## Lifecycle and verification

- **Install:** Remote builds `/usr/local/bin/git-history` in the project
  container from `backend/container/` and records a build marker at
  `/usr/local/lib/remote/git-history.build`.
- **Upgrade:** bump `version` in `application.json`; installed copies rebuild
  the program on their next start.
- **Uninstall:** removes the program and its marker. Repositories, commits, and
  checkpoint commits belong to the project and stay.

Checks:

```sh
tools/marketplace check git-history          # loader, go vet/test, node tests
FUTRX_BROWSER_TEST=1 node --test applications/g/git-history/ui/tests/browser.test.mjs
```

The browser test needs Playwright with Chromium. To check a running copy by
hand: open a project chat whose workspace has a repository, open **History**,
select an older commit, **Switch**, and confirm `git -C /workspace status`
in the Terminal reports `HEAD detached at <sha>`. Make an edit, switch again,
and confirm the checkpoint commit with `git log --oneline -2 <checkpoint-sha>`.
