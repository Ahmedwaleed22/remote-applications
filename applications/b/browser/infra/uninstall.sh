#!/usr/bin/env bash
set -euo pipefail
# Removes what the install added, except the profile in /workspace/.browser,
# which holds the project's sign-ins.
systemctl stop remote-browser-session.service 2>/dev/null || true
DEBIAN_FRONTEND=noninteractive apt-get -o DPkg::Lock::Timeout=120 purge -y -qq google-chrome-stable || true
rm -f /etc/apt/sources.list.d/google-chrome.list /etc/apt/sources.list.d/google-chrome.sources \
  /etc/apt/keyrings/google-chrome.asc /usr/share/keyrings/google-chrome.gpg \
  /etc/opt/chrome/policies/managed/remote-browser.json /root/.config/google-chrome/DevToolsActivePort \
  /usr/local/bin/remote-browser /usr/local/lib/remote/browser.build
