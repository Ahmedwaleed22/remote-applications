#!/usr/bin/env bash
# Runs before every install. Stops Chrome, which the install may upgrade; the
# next connection starts it again. Browser before 0.7 ran a headless Chrome
# with DevTools on port 9222, where the service now listens, from
# /opt/remote-browser with a Node service and a `browser` command.
systemctl stop remote-browser-session.service browser-chrome.service 2>/dev/null || true
rm -rf /opt/remote-browser /usr/local/bin/browser
