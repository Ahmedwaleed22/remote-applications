# Browser

One headed Google Chrome per project, shared by people and agents. A person
uses its real window in the **Browser drawer**, so they can sign in, pass a
CAPTCHA or take over at any point. Agents use the same Chrome over the Chrome
DevTools Protocol at `http://127.0.0.1:9222`, with any CDP client. See the
[user guide](docs/user-guide.md).

## How it works

```mermaid
flowchart LR
    Drawer["Drawer (noVNC)"] -->|"WebSocket"| Relay["Remote socket relay"]
    Relay -->|":8856"| Service["remote-browser serve"]
    Agent["CDP client"] -->|"127.0.0.1:9222"| Service
    Service -->|"vnc.sock"| Xvnc
    Service -->|"127.0.0.1:9223"| Chrome
    Chrome --- Xvnc
```

| Part | What it does |
|---|---|
| `ui/` | Registers the drawer and the rules panel on the project's settings page (`instructionsPanel.js`, styled by `style/browser.css`), and shows the display with noVNC (`ui/scripts/vendor/novnc/`). It finds the project's running Browser install through Remote's applications API, connects through Remote's socket relay, reconnects when the connection drops and disconnects while the drawer is closed. On touch screens `touchInput.js` turns a swipe into scrolling (with a fling) and a tap into a click, and `keyboardInput.js` opens the on-screen keyboard from the drawer's keyboard button through a hidden text field and types what is entered as key presses. `clipboardInput.js` connects this device's clipboard to the display's on any device: the paste shortcut (Cmd+V on Apple devices, Ctrl+V elsewhere) lets the browser paste into a hidden field, with no permission prompt, and sends the text to Chrome; what Chrome copies is written to this device's clipboard, and when the device refuses, a **Copy to this device** button appears. On Apple devices, Cmd shortcuts reach Chrome as Ctrl ones. Touch screens also get a paste button. |
| `remote-browser serve` | The manifest service (`internal/service`). Relays the drawer's WebSocket to the display's VNC socket, serves the rules panel on the project's settings page at `/instructions`, and proxies `127.0.0.1:9222` to Chrome; a DevTools connection to any `/devtools/browser/…` path reaches the running Chrome. The first connection of either kind starts the session, which then keeps running. After 5 minutes with nothing connected, and every minute after, it asks the kernel to move the session's memory to swap (`memory.reclaim` on its cgroup). |
| `remote-browser session` | The transient unit `remote-browser-session` (`internal/session`), run as the `browser` user: TigerVNC's `Xvnc` on `:99` (VNC only on a Unix socket; only copies, not every selection, reach the drawers' clipboards), `matchbox-window-manager` to keep Chrome's window filling the display as it resizes, and Chrome with its sandbox on, `--restore-last-session`, `--enable-low-end-device-mode` and DevTools on `127.0.0.1:9223`. It has no memory or CPU limit, so nothing kills Chrome for its resource use. |
| `infra/` | `install.sh` adds Google's repository after checking its key with `gpg` and installs Chrome, the display packages, a Chrome policy that turns on Memory Saver, and the `browser` user; `preinstall.sh` stops Chrome and retires versions before 0.7; `uninstall.sh` removes Chrome and its repository. |

The profile is `/workspace/.browser/profile`, so sign-ins survive container
replacement. Remote gives the workspace back to root whenever the container
starts, so each session start hands the profile to the `browser` user again.
Session logs are in `journalctl -u remote-browser-session`.

## Agents: one browser, their files, the project's rules

- **The only browser.** The skill tells agents to use this Chrome for all web
  work and no other browser, browser tool or browser skill. The service also
  writes `/root/.config/google-chrome/DevToolsActivePort`, where tools that
  find a running Chrome on their own look (Gemini's built-in browser helper
  does), naming port 9222, so those tools attach here instead of failing.
- **Their files.** Everything agents make or fetch with the browser stays in
  `/workspace/.browser`: `downloads/` (Chrome's download directory, set by
  policy, for people and agents alike), `screenshots/`, `recordings/`,
  `uploads/` (Chrome runs as `browser` and can always read it) and `scripts/`.
  The session creates the folders; the skill tells agents to use them.
- **The project's rules.** The skill carries Browser's default rules for
  sign-ins, checks and changes. People can replace them for their project in
  **Project settings → Settings → Browser instructions for agents**, which
  loads and saves them through the running Browser; the text is kept in
  `/workspace/.browser/instructions.md`, which the skill tells agents to read
  first. Clearing it, or saving the defaults, goes back to the default rules.
  Global rules, for every project, are not built yet.

## Configuration

The container program's settings are in
[`backend/container/internal/config/config.json`](backend/container/internal/config/config.json),
built into `remote-browser`; a change takes effect when Remote rebuilds it on
the next install. It holds the ports (drawer 8856, DevTools 9222, Chrome's
own 9223), the display (`:99`, 1280×800 until a drawer resizes it, depth 24),
Chrome's binary and flags, the session unit, user, profile directory, task
limit and start/stop timeouts, the idle time before memory is reclaimed, and
the largest message a drawer may send. Unknown or missing settings stop the
program at start, and the catalog tests check that `application.json`, the
skill and the install scripts agree with it.

The drawer's settings are in [`ui/config.json`](ui/config.json), which the UI
imports as a JSON module and Remote serves with it: the drawer's default and
smallest width, whether the display follows the drawer's size
(`display.resizeToDrawer`, which also decides the size agents see) and is
scaled to fit, the reconnect delays, and touch tuning (Chrome's scroll per
wheel step, how far a tap may move, the fling's friction). It is a separate
file because Remote serves the browser only what is in `ui/` and builds only
`backend/container/` into the program; the UI tests check it.

The packages, signing key and Memory Saver policy stay in `infra/install.sh`.

## Memory

Chrome is never stopped or killed to save memory. Three things keep it small:

- **Idle reclaim.** With nothing connected for 5 minutes, the session's memory
  moves to swap while Chrome keeps running; the next use pages back what it
  needs, which takes about a second. Measured with three pages open: 363 MB
  down to 22 MB. Without swap on the host, only cached files can move.
- **Low-end-device mode** uses Chrome's memory settings for small devices:
  10-15% less with pages open, with the same rendering.
- **Memory Saver** (policy `/etc/opt/chrome/policies/managed/remote-browser.json`,
  "Balanced") unloads tabs that have sat in the background for a while; they
  reload when opened. Chrome shows its settings as managed by your
  organization because of this policy.

## Chrome and its updates

`google-chrome-stable` is the Chrome people use, so sites see an ordinary
browser. The install downloads Google's signing key and refuses it unless its
primary key is `EB4C 1BFD 4F04 2F6D DDCC EC91 7721 F63B D38B 4796`; apt then
verifies Chrome like any other package. Once installed, the package keeps its
own repository entry and key. Every install and upgrade of Browser brings
Chrome to the current stable release.

## Security

Outside the container, the only way in is Remote's socket relay, which checks
the viewer's session and project membership. Nothing else can reach the
drawer's port: Remote gives every project container port isolation on the LXD
bridge (its `futrx-workspace` profile), so other projects' containers cannot
connect, and the service needs no ticket or secret of its own. Browser relies
on that: on a Remote without bridge port isolation, other project containers
could open the drawer's port directly.
Inside the container everything is trusted: any process can use the DevTools
port and the display, and with them the signed-in sites. That is what lets
agents work in the person's sessions.

## Upgrading from 0.6

The install stops the old headless Chrome and removes Chrome for Testing, the
Node service and the `browser` command; the next connection starts Google
Chrome with the same profile.
