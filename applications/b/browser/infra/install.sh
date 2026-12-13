#!/usr/bin/env bash
set -euo pipefail
# Installs Google Chrome, the display it runs headed on and the unprivileged
# user it runs as. Remote has built /usr/local/bin/remote-browser first and
# starts the service after this.

export DEBIAN_FRONTEND=noninteractive
apt=(apt-get -o DPkg::Lock::Timeout=300 -qq)
sources=/etc/apt/sources.list.d/google-chrome.sources

# Until Chrome is installed and keeps its own repository entry, add Google's
# repository with Google's signing key, refused unless its primary key is the
# one Google publishes. apt then verifies Chrome like any other package.
if [ ! -f "$sources" ]; then
  key=$(curl -fsSL https://dl.google.com/linux/linux_signing_key.pub)
  gnupg=$(mktemp -d)
  fingerprint=$(GNUPGHOME=$gnupg gpg --show-keys --with-colons <<<"$key" 2>/dev/null | awk -F: '$1 == "fpr" { print $10; exit }')
  rm -rf "$gnupg"
  if [ "$fingerprint" != EB4C1BFD4F042F6DDDCCEC917721F63BD38B4796 ]; then
    echo "refusing Google's signing key: its fingerprint is '$fingerprint'" >&2
    exit 1
  fi
  install -d /etc/apt/keyrings
  printf '%s\n' "$key" > /etc/apt/keyrings/google-chrome.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/google-chrome.asc] https://dl.google.com/linux/chrome/deb/ stable main" \
    > /etc/apt/sources.list.d/google-chrome.list
fi
"${apt[@]}" update
# Also brings Chrome to the current stable release on every install.
"${apt[@]}" install -y google-chrome-stable tigervnc-standalone-server matchbox-window-manager \
  fonts-noto-core fonts-noto-color-emoji
if [ -f "$sources" ]; then
  rm -f /etc/apt/sources.list.d/google-chrome.list /etc/apt/keyrings/google-chrome.asc
fi

# Chrome policy. Memory Saver unloads tabs that have been in the background
# for a while and reloads them when they are opened again. Every download,
# by a person or an agent, goes to /workspace/.browser/downloads without
# asking, beside the other files agents keep there.
install -d /etc/opt/chrome/policies/managed
cat > /etc/opt/chrome/policies/managed/remote-browser.json <<'POLICY'
{
  "HighEfficiencyModeEnabled": true,
  "MemorySaverModeSavings": 1,
  "DownloadDirectory": "/workspace/.browser/downloads",
  "PromptForDownloadLocation": false
}
POLICY

id browser >/dev/null 2>&1 || useradd --system --shell /usr/sbin/nologin browser
