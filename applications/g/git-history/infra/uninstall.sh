#!/usr/bin/env bash
set -euo pipefail
# Repositories, commits, and checkpoint commits belong to the project. Remove
# only the program Remote built for Git History and its build marker.
rm -f /usr/local/bin/git-history /usr/local/lib/remote/git-history.build
