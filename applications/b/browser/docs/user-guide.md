# Browser

Browser gives a project one Google Chrome shared by you and the project's
agents. Use it when the work needs a real website: a login, consent, a CAPTCHA
or anything else a person has to do. To see an app running in the project,
open its preview URL instead; see
[Previews](https://github.com/futrx-com/remote.futrx/blob/main/docs/02-user-guide/06-previews.md).

## Sign in once, then let the agent work

1. Install **Browser** in the project from **Settings → Applications**. The
   first install downloads Google Chrome, so allow a few minutes.
2. Open the **Browser** drawer (globe icon) in a project chat. It starts Chrome
   and shows its whole window: tabs, address bar and page.
3. Sign in to the site yourself, and complete any consent or CAPTCHA.
4. Ask the agent for the task. It drives the same Chrome over the DevTools
   Protocol and you watch it in the drawer. Take over with mouse and keyboard
   whenever the site needs you, then tell the agent to continue.

The agent never types passwords or codes; it asks you to finish logins in the
drawer.

## Security and operating boundaries

- Everyone with access to the project, and every agent in it, uses the same
  profile and its sign-ins. There is no per-chat or incognito session. Sign in
  only to accounts all of them may use, and sign out or clear site data when
  you no longer want a login kept.
- The profile is in `/workspace/.browser/profile` and survives container
  replacement and uninstalling.
- DevTools listen only inside the container, on `127.0.0.1:9222`. The drawer
  connects through Remote's authenticated relay.
- Follow each site's terms. Taking over in the drawer is not permission to
  bypass a site's access controls.

## Feature reference

| Feature | How | Notes |
| --- | --- | --- |
| Open the browser | **Browser** drawer (globe) | Starts Chrome when needed |
| Use it on a phone | Swipe to scroll, tap to click, the drawer's keyboard button to type | The keyboard stays open while you tap the page; tap the button again to close it |
| Set rules for agents | **Project settings → Settings → Browser instructions for agents** | Replaces Browser's default rules for this project; agents read them before using the browser. **Use the defaults**, then **Save**, goes back. Browser must be running in the project |
| Find agents' files | `/workspace/.browser` in the project | `downloads/`, `screenshots/`, `recordings/`, `uploads/` and `scripts/`; every download lands in `downloads/` |
| Paste into a page | Cmd+V on a Mac, iPhone or iPad keyboard, Ctrl+V on others; on touch screens the drawer's paste button or the on-screen keyboard's paste | Pastes this device's clipboard into the focused field |
| Copy from a page | Cmd+C or Ctrl+C (X to cut), or Copy in Chrome's menu | Goes to this device's clipboard. If the device refuses, tap **Copy to this device** in the drawer's header |
| Other shortcuts on a Mac | Cmd+A, Cmd+Z, Cmd+F and the rest | Reach Chrome as Ctrl+A, Ctrl+Z, Ctrl+F |
| Automate it | CDP at `http://127.0.0.1:9222` | Inside the project container |
| Keep site sessions | Reopen the drawer later | Tabs and sign-ins stay, also across restarts |
| Low memory when idle | Close the drawer, disconnect agents | After 5 minutes Chrome's memory moves to swap; it keeps running, and the first click after takes about a second |
| Background tabs | Leave a tab in the background | Memory Saver unloads it after a while; it reloads when you open it |

The display takes the size of the drawer that connected last; other open
drawers see it scaled to fit.

## Troubleshooting

If the drawer keeps reconnecting, check that the project and the Browser
application are running, then read `journalctl -u remote-browser-session` in
the project for Chrome's start-up errors.
