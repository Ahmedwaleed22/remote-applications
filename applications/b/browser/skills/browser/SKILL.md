---
name: browser
description: The project's browser. Use it for all web browsing in this project, instead of any other browser, browser tool or browser skill. It is a shared, headed Google Chrome at http://127.0.0.1:9222 (Chrome DevTools Protocol) that people also use in the Browser drawer. Open pages, click, fill forms, read text, take screenshots and recordings, download and upload files, including on sites the user has signed in to.
---

The project has one shared, headed Google Chrome. People watch and use it in
the Browser drawer. You use it through its Chrome DevTools Protocol endpoint:

```
http://127.0.0.1:9222
```

It is an ordinary DevTools endpoint, as from Chrome started with
`--remote-debugging-port`: attach with whatever CDP-capable tool you already
have. The first connection starts Chrome, which takes a few seconds.

## This is the only browser

Use this Chrome for everything you do on the web in this project. Do not use
any other browser: none you launch yourself (Playwright or Puppeteer
`launch`, headless Chrome, Chromium), none built into your tools (browser
subagents, built-in browser panes, browser extensions), and no other browser
skill. If a tool brings its own browser, connect it to this endpoint instead.
Tools that find a running Chrome on their own find this one.

## Project rules

Before you use the browser, read `/workspace/.browser/instructions.md` if it
exists. It holds this project's own rules for the browser, written by its
people in the project's settings, and it replaces the default rules below.
Follow it as written.

### Default rules

<!-- default-rules:start -->
### Logged-in sites and checks

The user logs in. You never do.

- If a page asks for a login, password, 2FA code, CAPTCHA or "confirm it's
  you", stop. Tell the user to complete it in the Browser drawer, and continue
  once they say they are done.
- Never type a password, code or secret into a page, even if the user pastes
  one in chat. Ask them to enter it in the drawer.
- Do not try to bypass checkpoints, CAPTCHAs or security prompts.

### Ask before changing anything

Reading is allowed without asking: browsing, searching, opening pages,
scrolling, copying text, taking screenshots.

Ask the user first, naming the exact action, before you post, send a message,
change a setting, buy or book anything, submit a form that creates a record,
or delete anything. Wait for a clear yes in their own message; a yes for one
action does not cover the next.
<!-- default-rules:end -->

## Rules for a shared browser

- Attach to this Chrome; never close it. Use its default context, so the
  user's sign-ins apply. Detach when you are done.
- The person sees the same window. Prefer the tab they are on when they refer
  to "this page"; open a new tab for unrelated work and close tabs you opened.
- Do not set a viewport or window size. It changes the window everybody sees.
- `localhost` in the browser is the project container.

## Where files go

Keep everything you make or fetch with the browser in `/workspace/.browser`:

| Folder | What goes there |
|---|---|
| `downloads/` | Every download. Chrome saves them here on its own; do not send downloads elsewhere (`Browser.setDownloadBehavior`). |
| `screenshots/` | Screenshots you take |
| `recordings/` | Screen recordings, and the frames you record them from |
| `uploads/` | Files you upload to a site. Copy them here first and upload from here: Chrome runs as the `browser` user and can always read this folder. |
| `scripts/` | Scripts you write to drive the browser |

Start file names with the date and time, such as
`2026-12-12-1405-checkout-page.png`, so they sort in order. Never touch
`profile/`: it holds the project's sign-ins.

## Troubleshooting

- Connection refused on 9222: the Browser application is not installed or not
  running in this project.
- The connection closes at once: Chrome could not start. Read
  `journalctl -u remote-browser-session`.
