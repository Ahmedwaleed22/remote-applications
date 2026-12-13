# Develop on your own QA server

Edit an application locally and run `tools/qa-push <id>` from the
remote-applications root. This checks and uploads your working copy, including
uncommitted files. You can try it before publishing a release or pushing a Git
branch. Remote itself stays on the server's installed build.

**Use a dedicated test server.** A push changes the package for every project
using that application on the server. Full pushes and restores restart Remote
and can interrupt other users. A development copy persists across Remote
deployments until you restore or replace it.

## Set up once

1. Follow [local setup](../setup/README.md) to prepare a dedicated `.core`
   checkout. You also need OpenSSH (ssh and scp), tar and GNU core utilities.
2. Use an existing Remote installation with a working package store and LXD.
   Starting from an empty VM? Follow [Remote's installation guide](https://github.com/futrx-com/remote.futrx#readme)
   first. The SSH account needs direct access to Remote's data directory
   and permission to restart `remote.futrx.service`. The server needs Bash,
   jq, tar, diff, flock, curl and systemctl.
3. Verify the server's SSH host key against your provider's fingerprint and
   record it in your known_hosts file. The tool uses strict host checking and
   noninteractive key authentication.
4. Create the connection file once in **remote-applications**, beside tools/.
   Keep your private key outside the repository.

```sh
test -e .qa.env || cp .core/.qa.env.example .qa.env
chmod 600 .qa.env
```

Edit the ignored `.qa.env` file with your server settings. The tool sources
this file as Bash. Use only a configuration you trust.

| Setting | Value |
| --- | --- |
| QA_SSH_HOST | SSH hostname or IP address |
| QA_SSH_USER | Account with the permissions above, defaults to root |
| QA_SSH_KEY | Absolute path to your private key |
| QA_KNOWN_HOSTS_FILE | Absolute path to the verified known_hosts file |
| QA_PUBLIC_HOST | Browser hostname without https:// |

For multiple servers, set `QA_ENV_FILE` to an absolute path outside the repository
in your shell and use that same setting for push, status and restore.

## Edit, push and verify

The examples use Browser. Substitute your application id throughout.

```sh
tools/qa-push --status
tools/qa-push browser
tools/qa-push --status browser
```

Check the target and current package before pushing. If someone already has
a pushed copy there, coordinate with them first. The tool saves the original
release once, so another push replaces their development copy.

By default, the tool runs `tools/marketplace check browser` before uploading.
It includes architecture checks, Remote's loader and application tests.
Keep only intended package files under the application directory. The archive
includes untracked and Git-ignored files there, except for `._*` files.

The first push sets aside any stored release, stages a development version in
Remote's package store and restarts Remote. Open the URL printed by the tool.
For a new installation, select the app under **Project → Applications** in a
disposable project or **Settings → Applications** for global scope. Verify
the development version and exercise the changed behavior.

Edit locally, then repeat `tools/qa-push browser`. The tool picks the update
method from the changed files.

| Change after the first push | What to expect |
| --- | --- |
| UI only | Reload the browser to load the new files. |
| Host Go code, including backend/internal/ | The tool stops the app's host backend. The next call rebuilds it. |
| Manifest, skills or backend/container/ | A full push restarts Remote. Container source has its own build identity. |
| Infrastructure | A full push is the default. If tools/qa-sync/&lt;id&gt;.sh exists, it can update running containers in place. |

In-place updates retain the live manifest version. The development version
suffix on a full push depends on the manifest and infra files. Use status to
check the push time and source even when the version stays the same.

## Restore the server

```sh
tools/qa-push --restore browser
tools/qa-push --status browser
```

Restore restarts Remote and brings back the saved package. If the application
was new to the server, restore removes the development package. Remove any
test installations of a new application first. Restoring a package does not
undo changes to project data or settings. Verify the original behavior again.

## Troubleshooting

- If validation fails, run `tools/marketplace check browser` locally and fix the
  reported issues. The optional `--skip-check` flag bypasses all local checks.
- If SSH fails, check the selected server, key and verified host entry.
  If status reports a missing package store, check the Remote installation
  and data directory on the target.
- For a stale UI, reload the page. For a missed container sync or a forced
  restart, run `tools/qa-push --full browser`. An unchanged version alone
  does not trigger a repeat install.
- If a full push fails its restart check, the tool tries to put back the
  previous package. Check status and the Remote service logs before retrying.
- Run `tools/qa-push --help` for all options. Use Remote's separate
  [core QA workflows](https://github.com/futrx-com/remote.futrx/tree/main/.development/qa)
  when changing the platform itself.

## Runtime checklist

- Check each supported scope, permissions, settings and service readiness.
- Exercise a failure path, reopen the UI, reconnect and switch projects.
- Test upgrades with existing data, repeated provisioning and cleanup.
- Record the version, checks and skipped steps without credentials.
